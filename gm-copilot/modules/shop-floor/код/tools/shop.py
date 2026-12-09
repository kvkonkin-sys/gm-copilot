# -*- coding: utf-8 -*-
"""Утренний отчёт цеха — программа модуля shop-floor. Только стандартная библиотека, в сеть не ходит, в 1С и MES
ничего не пишет.

    python shop.py profile                         профиль цеха словами: что задано, чего нет
    python shop.py profile set ключ=значение …      записать в профиль (site, tz, day_start, shifts, night_shift,
                                                   clock.<выгрузка>, rate, rate_date, rate_source, rate_kind,
                                                   rate_days, rate_by, ppr_codes, uncoded_codes, company)
    python shop.py profile approve from=… to=… answer=… by=…  одобрить приведение номенклатуры (одно голое «да» —
                                                   одна пара; answer — слова человека, by — его фамилия и имя)
    python shop.py day [day=ГГГГ-ММ-ДД] [site=…] [exports=папка]   счёт: модель и таблица чисел
    python shop.py render                          страница отчёта из модели; проверяется сразу
    python shop.py check [страница.html]           проверка страницы: каждое число — из таблицы чисел
    python shop.py store                           записи дней по ключу «площадка_сутки»; повтор перезаписывает
    python shop.py demo                            учебное предприятие в пустую папку данных

Запуск в GM Copilot: {{python}} "{{tools}}/run.py" shop-floor tools/shop.py <команда> …
Ответ — строка `SF <код> <слово> <файл>`, подробности — в файле .shop-floor/otvet.md. Коды: 0 — готово; 10 — вход не
прошёл или нужен ответ человека, ничего не посчитано; 11 — неверный вызов; 12 — папка или файл недоступны;
14 — сбой или самопроверка программы не прошла.

Слова человека передаются файлом: ключ=@ключ — текст из .backlog/vvod/<ключ>.txt.
"""
import csv
import os
import sys

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from shoplib import check as checker  # noqa: E402
from shoplib import dataset  # noqa: E402
from shoplib import profile as prof  # noqa: E402
from shoplib import records as recs  # noqa: E402
from shoplib.common import (Refusal, answer, data_dir, fmt_day, fmt_num, parse_kv, path_in, read_json, say,  # noqa: E402
                            show, work, write_json)
from shoplib.compute import Engine, read_figures, save_model  # noqa: E402
from shoplib.readers import ROLE_ROD, load_exports  # noqa: E402
from shoplib.render import Page  # noqa: E402
from shoplib import oformlenie as OF  # noqa: E402

VERSION = '0.1'
NEXT_DAY = 'повтори shop.py day'


def shop_file(name):
    return path_in('цех', name)


def cmd_profile(args):
    pr = prof.load()
    kv, pos = parse_kv(args)
    if not pos and not kv:
        return answer(0, 'OK', say(prof.summary(pr)))
    if pos[:1] == ['set']:
        if not kv:
            raise Refusal(11, 'USAGE', work('profile set ключ=значение …: ключи — в README модуля.'))
        redirect = prof.enterprise_redirect(args[1:]) if prof.uses_enterprise(pr) else None
        if redirect:
            raise Refusal(10, 'ENTERPRISE', work(redirect))
        pr, changed = prof.apply_set(pr, kv)
        p = prof.save(pr)
        done = 'Профиль записан (%s): %s.' % (show(p), '; '.join(changed) or 'без изменений')
        q = prof.rate_name_question(pr, kv)
        if q:
            return answer(10, 'ASK', done + '\n\n' + q)
        return answer(0, 'OK', work('%s\nЕсли тебя сюда привёл вопрос человеку — %s.' % (done, NEXT_DAY)))
    if pos[:1] == ['approve']:
        new, verdict = prof.approve(pr, kv)
        if verdict == 'no':
            return answer(0, 'OK', work('Человек ответил «нет»: приведение «%s» → «%s» не одобрено, ничего не '
                                        'записано. %s.' % (kv['from'], kv['to'], NEXT_DAY.capitalize())))
        p = prof.save(new)
        return answer(0, 'OK', work('Приведение «%s» → «%s» одобрено (%s), записано в %s. %s.' % (
            kv['from'], kv['to'], kv['by'], show(p), NEXT_DAY.capitalize())))
    raise Refusal(11, 'USAGE', work('profile | profile set ключ=значение … | profile approve from=… to=… '
                                    'answer=… by=…'))


def output_shift_hint(tables):
    out = tables.get('output') if tables else None
    if not out or not out.has('shift'):
        return None
    from shoplib.common import norm_hm, valid_hm, hm
    return sorted({norm_hm(r['shift']) for r in out.rows if valid_hm(r.get('shift'))}, key=hm) or None


def has_files(folder):
    return os.path.isdir(folder) and any(not n.startswith('.') for n in os.listdir(folder))


def pick_source(kv):
    """Откуда выгрузки — по порядку: exports=; своя папка выгрузок, если в ней есть файлы; набор данных компании.
    → (папка или None, путь набора или None)."""
    if kv.get('exports'):
        if not os.path.isdir(kv['exports']):
            raise Refusal(12, 'ENV', say('Папки с выгрузками нет: %s.' % show(kv['exports'])))
        return kv['exports'], None
    own = os.path.join(data_dir(), 'выгрузки')
    if has_files(own):
        return own, None
    if os.path.isfile(dataset.dataset_path()):
        return None, dataset.dataset_path()
    if os.path.isdir(own):
        return own, None
    raise Refusal(12, 'ENV', say('Выгрузок нет: ни набора данных компании, ни папки %s. Проще всего — собрать данные '
                                 'компании: тогда отчёт возьмёт выгрузки оттуда. Или положите в эту папку выгрузки 1С '
                                 'и MES (CSV или XLSX): план, выпуск по сменам, простои; по возможности — '
                                 'номенклатуру, заказы на производство, техпроцесс, оборудование, ремонты, акты о '
                                 'несоответствии и манифест выгрузок. Потом скажите мне.' % show(own)))


def cmd_day(args):
    kv, _ = parse_kv(args)
    pr = prof.load()
    exports, ds = pick_source(kv)
    site = prof.site_name(pr, kv.get('site'))
    tables, origin = None, None
    if ds and site:
        t, skipped, origin = dataset.load(ds, site)
        tables = (t, skipped)
    hint = output_shift_hint(tables[0] if tables else (load_exports(exports)[0] if exports else None))
    q = prof.missing_question(pr, site, NEXT_DAY, hint)
    if q:
        return answer(10, 'ASK', q)
    eng = Engine(exports or ds, pr, site, day=kv.get('day'), run_time=kv.get('run_time'),
                 breakdowns=path_in('цех', 'поломки'), tables=tables, origin=origin)
    model = eng.run()
    if not checker.has_production(model):
        d = fmt_day(model['freshness']['production_day'])
        plan = model['meta']['files_used'].get('plan') if (model.get('today') or {}).get('planned_qty') else None
        raise Refusal(10, 'EMPTYDAY', say('За сутки %s в выгрузках нет ни выпуска, ни простоев — отчёт о пустом дне не '
                                          'строю%s. Если сутки не те, назовите нужные; если выгрузки выпуска и '
                                          'простоев старые — выгрузите свежие и скажите мне.' % (
                                              d, ('; план на эти сутки — из «%s»' % plan) if plan else '')))
    failed = model['checks']['failed']
    if failed:
        raise Refusal(14, 'SELFCHECK', say('Самопроверка счёта не прошла — отчёт не построен: %s. Это ошибка '
                                           'программы или выгрузок; покажите это сообщение тому, кто ведёт модуль.' %
                                           '; '.join(failed[:5])))
    save_model(model, shop_file('модель.json'))
    eng.F.write(shop_file('числа.csv'))
    write_json(shop_file('записи-прогона.json'), eng.records)
    return answer(0, 'OK', work('Счёт готов: %s и %s (сутки %s; данные: %s). Числа сам не пересчитывай и не пиши. '
                                'Следующая команда: shop.py render' % (
                                    show(shop_file('модель.json')), show(shop_file('числа.csv')),
                                    fmt_day(model['freshness']['production_day']), model['meta']['origin'])))


MODEL_PARTS = ('meta', 'freshness', 'breakdowns', 'data_problems', 'exceptions', 'decisions', 'checks')


def broken_state(p, why):
    """Файл счёта испорчен (похоже, поверх него записан чужой файл): понятный отказ вместо сбоя. Счёт — производная
    выгрузок, его переписывает day; записи дней и профиль не трогаются."""
    return Refusal(10, 'STATE', work('Счёт в папке данных цеха испорчен: %s %s — похоже, поверх него записан другой '
                                     'файл. Свои файлы в папку цеха не клади: там записи программы. Запусти shop.py '
                                     'day заново (с теми же сутками) — он перепишет счёт; потом shop.py render.' % (
                                         show(p), why)))


def load_run():
    mp, fp = shop_file('модель.json'), shop_file('числа.csv')
    if not (os.path.exists(mp) and os.path.exists(fp)):
        raise Refusal(10, 'NORUN', work('Счёта ещё нет: сначала shop.py day.'))
    try:
        model = read_json(mp)
    except (OSError, ValueError):
        raise broken_state(mp, 'не читается')
    if not isinstance(model, dict) or not all(isinstance(model.get(k), dict) for k in MODEL_PARTS) or not (
            model['meta'].get('site') and model['freshness'].get('production_day')):
        raise broken_state(mp, 'не похож на счёт программы')
    try:
        figs = read_figures(fp)
    except (OSError, ValueError, KeyError, csv.Error):
        raise broken_state(fp, 'не читается')
    if not figs or not all(isinstance(r, dict) and 'value' in r for r in figs.values()):
        raise broken_state(fp, 'не похожа на таблицу чисел программы')
    return model, figs


def page_path(model):
    safe = ''.join(c if c.isalnum() or c in '-_' else '-' for c in model['meta']['site'])
    return shop_file('%s-%s.html' % (safe, model['freshness']['production_day']))


def cmd_render(args):
    model, figs = load_run()
    html_text = Page(model, figs).render()
    errs = checker.check_page(html_text, figs, model)
    if errs:
        raise Refusal(14, 'CHECK', say('Страница отчёта не прошла собственную проверку — не записана: %s. Это ошибка '
                                       'программы; покажите сообщение тому, кто ведёт модуль.' % '; '.join(errs[:5])))
    p = page_path(model)
    with open(p, 'w', encoding='utf-8', newline='\n') as f:
        f.write(html_text)
    return answer(0, 'OK', work('Страница отчёта собрана и прошла проверку. Следующая команда: shop.py store — она '
                                'запишет записи дней и выпустит отчёт в папку «Документы», раздел «Цех».'))


def cmd_check(args):
    model, figs = load_run()
    _, pos = parse_kv(args)
    p = pos[0] if pos else page_path(model)
    if not os.path.exists(p):
        raise Refusal(12, 'ENV', work('Страницы %s нет: сначала shop.py render.' % show(p)))
    with open(p, encoding='utf-8') as f:
        errs = checker.check_page(f.read(), figs, model)
    if errs:
        return answer(10, 'CHECK', work('Страница %s не прошла проверку:\n%s\nПравь текст, а не числа: число — только '
                                        'из таблицы чисел со своим data-fig. Не больше двух попыток; потом покажи '
                                        'этот список человеку.' % (show(p), '\n'.join('- ' + e for e in errs))))
    return answer(0, 'OK', work('Страница %s прошла проверку.' % show(p)))


def safety_line(b):
    """Строка безопасности сообщения — всегда, первой после заголовка; «не видно» — только когда ни одна запись не
    отклонена и не заблокирована."""
    out = []
    if b['safety_flagged']:
        out.append('есть угроза по записи поломки (%s) — смотрите первой' % '; '.join(
            '%s: %s' % (x.get('asset'), x.get('safety_reason') or 'причина не записана') for x in b['safety_flagged']))
    if b['blocked_safety_unknown']:
        out.append('записи поломок без отметки о безопасности (%d) заблокированы — смотрите их первыми' %
                   len(b['blocked_safety_unknown']))
    if b['rejected']:
        out.append('записи поломок не учтены (%d): в них не хватает данных — проверьте их' % len(b['rejected']))
    if out:
        return 'Безопасность: %s.' % '; '.join(out)
    if not b['records']:
        return 'Безопасность: не оценивалась (записей поломок нет).'
    return 'Безопасность: в записях о поломках признаков угрозы нет.'


def vypustit_otchet(model, p):
    """Проверенная страница → видимая папка «Документы/Цех»: HTML как есть и PDF печатью браузера.
    Возвращает строку для человека: какие форматы вышли и чего нет — словами, без путей."""
    papka = OF.papka_dokumentov(os.getcwd(), 'Цех')
    imya = OF.imya_fayla('Утро-цеха-%s-%s' % (model['meta']['site'], model['freshness']['production_day']))
    os.makedirs(papka, exist_ok=True)
    ph = os.path.join(papka, imya + '.html')
    with open(p, encoding='utf-8') as f, open(ph, 'w', encoding='utf-8', newline='\n') as g:
        g.write(f.read())
    gotovo, net = [('html', ph)], []
    beda = OF.pdf(ph, os.path.join(papka, imya + '.pdf'))
    (net if beda else gotovo).append(('pdf', beda or imya + '.pdf'))
    return 'Отчёт — в папке «Документы», раздел «Цех»: %s.' % OF.itog_vypuska(gotovo, net)


def chat_text(model, figs, page, written, vypusk=''):
    """Сообщение человеку — числа из таблицы чисел, слова кода. ≤ 150 слов."""
    def v(fid, scale=1, digits=None):
        x = figs.get(fid, {}).get('value')
        if x in (None, '', 'не вычисляется'):
            return None
        return fmt_num(float(x) * scale, digits if digits is not None else (1 if scale != 1 else None))
    fr, d, meta = model['freshness'], model['freshness']['production_day'], model['meta']
    parts = ['%s, сутки %s.' % (meta['site'], fmt_day(d))]
    parts.append(safety_line(model['breakdowns']))
    head, stale = [], {}
    for kind, ref in fr['headline']:
        if kind in ('missing', 'untrusted', 'gap'):
            x = figs[ref]['value']
            head.append(x[:1].lower() + x[1:])
        elif kind == 'stale':
            s = next(x for x in fr['sources'] if x['role'] == ref)
            stale.setdefault(v('fresh.age.%s' % ref), []).append(ROLE_ROD.get(ref, '«%s»' % s['name']))
        elif kind == 'old':
            head.append('новейшие сутки в выгрузках — %s дн. назад' % v('fresh.days_old'))
    for age, kakie in stale.items():
        kakie = kakie[0] if len(kakie) == 1 else ', '.join(kakie[:-1]) + ' и ' + kakie[-1]
        head.insert(0, '%s %s сформированы %s дн. назад' % ('выгрузки' if ' и ' in kakie else 'выгрузка', kakie, age)
                    if ' и ' in kakie else 'выгрузка %s сформирована %s дн. назад' % (kakie, age))
    parts.append('Свежесть: %s.' % ('; '.join(head) if head else 'выгрузки свежие'))
    t = model.get('today') or {}
    if t:
        plan = ', '.join('%s %s' % (v('total.%s.planned.%s' % (d, u)), u) for u in t['planned_qty']) or 'нет'
        good = ', '.join('%s %s' % (v('total.%s.good.%s' % (d, u)), u) for u in t['actual_qty']) or 'нет'
        parts.append('Годные: %s%s%s.' % (good, ' при плане %s' % plan if plan != 'нет' else ', плана нет',
                                          ' (предварительно)' if t['output_provisional'] else ''))
        oee = v('oee.%s.oee' % d, 100)
        parts.append('OEE площадки: %s.' % ('%s %%' % oee if oee else 'не посчитана — причины в отчёте'))
        if t.get('events') is None:
            parts.append('Простои: не посчитаны — %s.' % ('выгрузки простоев нет' if 'downtime' not in
                                                          meta['files_used'] else 'выгрузка простоев не покрывает сутки'))
        else:
            down = v('dt.open.%s' % d)
            if (v('dt.record_down') or '0') != '0':
                down = 'по MES %s, по записи о поломке ещё %s — записи расходятся, уточните у мастера' % (
                    down, v('dt.record_down'))
            parts.append('Простои: %s мин, событий %s, без причины — %s %% событий; стоят сейчас: %s.' % (
                v('dt.%s.minutes' % d), v('dt.%s.events' % d), v('dt.%s.uncoded_share' % d, 100) or '—', down))
    dec = []
    for x in model['decisions']['shown']:
        if x['kind'] == 'export':
            dec.append('проверить задание выгрузки в 1С и MES')
        elif x['kind'] == 'machine':
            s = '%s%s: %s %% минут простоя за месяц' % (x['asset'], (' стоит с %s' % x['down_since'])
                                                        if x.get('down_since') else '', v('decision.machine.share', 100))
            if x.get('has_cause'):
                c = figs['cause.%s' % x['asset']]['value']
                s += '; %s' % (c[:1].lower() + c[1:] if not c[1:2].isupper() else c)
            if not x['assessed'] and not x['safety']:
                s += ', безопасность не оценивалась'
            if x['precaution']:
                s += '; предосторожность, не вывод: работы только по наряду-допуску'
            dec.append(s)
        elif x['kind'] == 'quality_hold':
            dec.append('партия %s задержана по акту %s, заказчик %s' % (x['lot'], x['ncr'], x['customer']))
        elif x['kind'] == 'late_orders':
            dec.append('опаздывают заказы: %s' % v('decision.late.count'))
    if dec:
        parts.append('Решить на планёрке: %s.' % '; '.join('%d) %s' % (i, s) for i, s in enumerate(dec, 1)))
    origin = meta.get('origin') or ''
    if origin and not origin.startswith('выгрузки из папки'):
        parts.append('Данные: %s.' % origin)
    parts.append(vypusk or 'Отчёт собран.')
    return ' '.join(parts)


def cmd_store(args):
    model, figs = load_run()
    p = page_path(model)
    if not os.path.exists(p):
        raise Refusal(10, 'NOPAGE', work('Страницы отчёта нет: сначала shop.py render.'))
    with open(p, encoding='utf-8') as f:
        errs = checker.check_page(f.read(), figs, model)
    if errs:
        raise Refusal(10, 'CHECK', work('Страница %s не проходит проверку — записи дней не пишу. Запусти shop.py '
                                        'check и исправь по списку.' % show(p)))
    pending = shop_file('записи-прогона.json')
    if not os.path.exists(pending):
        raise Refusal(10, 'NORUN', work('Записей прогона нет: сначала shop.py day.'))
    try:
        day_records = read_json(pending)
    except (OSError, ValueError):
        raise broken_state(pending, 'не читается')
    if not isinstance(day_records, list) or not all(isinstance(r, dict) for r in day_records):
        raise broken_state(pending, 'не похож на записи прогона')
    written, bad, doubles, kept = recs.store(day_records, path_in('цех', 'дни'))
    text = chat_text(model, figs, p, written, vypustit_otchet(model, p))
    if kept:
        text += ' Записи суток %s не заменены: новые неполные, а прежние полнее — оставлены прежние.' % ', '.join(
            fmt_day(k.rsplit('_', 1)[-1]) for k, _ in kept)
    if bad:     # отчёт человек получает всё равно; сбойная запись названа, а не молча пропущена
        text += ' Записи суток %s не записаны: они не прошли проверку формы — это сбой программы, покажите это ' \
                'сообщение тому, кто ведёт модуль.' % ', '.join(fmt_day(b.split(':', 1)[0].rsplit('_', 1)[-1])
                                                               for b in bad)
    if doubles:
        text += ' Внимание: в папке записей дней два файла за одни и те же сутки площадки (%s) — ни один не берётся, ' \
                'пока лишний не убран.' % '; '.join('%s: %s и %s' % x for x in doubles)
    then = 'Больше ничего не делай. В мессенджеры и почту сам не отправляй: если человек попросит, дай ему этот текст.\n'
    if bad:
        then += 'Для того, кто ведёт модуль (человеку не пересказывай): %s\n' % '; '.join(bad[:3])
    return answer(0, 'OK', say(text, then))


def cmd_demo(args):
    from shoplib import uchebnoe
    if os.path.exists(prof.profile_path()):
        raise Refusal(10, 'DEMO', say('В папке данных цеха уже есть профиль (%s) — учебное предприятие кладётся '
                                      'только в пустую рабочую папку, чтобы не смешать его с вашими данными.' %
                                      show(prof.profile_path())))
    ex, br = uchebnoe.write(data_dir(), breakdowns=path_in('цех', 'поломки'), profile=prof.profile_path())
    return answer(0, 'OK', work('Учебное предприятие положено: выгрузки — %s, профиль — %s. Прогон учебный: '
                                'shop.py day run_time=%s' % (show(ex), show(prof.profile_path()), uchebnoe.RUN_TIME)))


COMMANDS = {'profile': cmd_profile, 'day': cmd_day, 'render': cmd_render, 'check': cmd_check, 'store': cmd_store,
            'demo': cmd_demo}


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    if not argv or argv[0] not in COMMANDS:
        return answer(11, 'USAGE', work('Команды: %s. Описание — в начале shop.py и в README модуля.' %
                                        ', '.join(COMMANDS)))
    try:
        return COMMANDS[argv[0]](argv[1:])
    except Refusal as e:
        return answer(e.code, e.word, e.text)
    except Exception as e:  # noqa: BLE001 — сбой строкой, а не трассой в чат
        return answer(14, 'CRASH', say('Программа отчёта цеха остановилась на сбое (%s: %s). Ничего не записано. '
                                       'Покажите это сообщение тому, кто ведёт модуль.' % (type(e).__name__, e)))


if __name__ == '__main__':
    main()
    sys.exit(0)  # итог — в строке SF; так run.py не прячет ответ за кодом выхода
