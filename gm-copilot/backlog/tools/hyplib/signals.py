# -*- coding: utf-8 -*-
"""Сигналы и гипотезы: модель собирает сигналы по фактам базы и предлагает 0–3 гипотезы, код их проверяет.

Шаги: work (модель пишет сигналы.md) → write_ok (человек: записать в журнал?) → decide … (решение по каждой) → done.
Что держит код: у сигнала — улики из файлов базы, контур совпадает с разделом (обращения — только 08, исследования —
только 13, внешний — 10–12); сегмент гипотезы — цитатой из 02, метрика — из 04; числа формулировки — только из целей
и метрик базы, иначе заглушка «назначит владелец»; дубль журнала — отказ (повтор отклонённой — всегда); статус
«требует проверки» и блок «РЕЗУЛЬТАТ · сигналы» ставит код после «да» человека.
Файлы модулей набора, объявленные источниками сигналов (vklady), — улики своего раздела: программа называет их
модели, строка улики несёт адрес и дату чтения, устаревшее значение помечается и основанием гипотезы не бывает.
"""
import os
import re

from kblib import base
from hyplib import common as c
from hyplib import journal as jr
from hyplib import vklady

CONTOURS = {'внутренний': ('01', '02', '03', '04', '05', '06', '07', '09'), 'внешний': ('10', '11', '12'),
            'обращения': ('08',), 'исследования': ('13',)}
BASIS = {'03': 'стратегия', '04': 'метрики', '08': 'потребности и обращения', '10': 'конкуренты', '11': 'рынок',
         '12': 'рынок', '13': 'исследования'}
RX_SIGNAL = re.compile(r'^(\d{1,2})\.\s+(.+?)\s+·\s+(\S+)\s+·\s+(\S+)\s*$')
DECISIONS = {1: 'взята в бэклог', 2: 'на подумать', 3: 'отклонена', 4: 'реализована', 5: 'не разобрана'}
MAX_HYPS = 3


def start(rab, for_hyp=None):
    r = c.new_run(rab, 'signals')
    net = c.base_ready(rab)
    if net:
        r['step'] = 'done'
        return r, (0, 'gotovo', c.say(net))
    if for_hyp:
        j = jr.load(base.root(rab))
        e = j.get(for_hyp)
        if not e or j.kind(e) != 'проблема' or j.closed(e):
            r['step'] = 'done'
            return r, (0, 'gotovo', c.say('Решения предлагаются к гипотезе о проблеме, которая не отклонена и не '
                                          'опровергнута. Г%d %s.' % (for_hyp, 'в журнале нет' if not e else
                                                                     'такой не подходит: %s, %s' % (j.kind(e),
                                                                                                    j.status(e)))))
    r.update({'step': 'work', 'for': for_hyp, 'signals': [], 'conclusion': '', 'hyps': [], 'queue': [], 'written': []})
    return r, None


def work_file(rab, r):
    return c.draft(rab, r, 'сигналы.md')


def work_text(rab, r):
    fakty = c.rel(rab, os.path.join(base.root(rab), base.REPORTS, 'ФАКТЫ.md'))
    zhurnal = c.rel(rab, jr.path(base.root(rab)))
    s = ['ТВОЯ РАБОТА, человека не спрашивай. Разбери, что происходит с продуктом, по фактам базы знаний: прочитай %s; '
         'отчёты %s/%s/СВЯЗНОСТЬ.md и ИТОГ.md, журнал гипотез %s — если они есть. Свои знания о продукте и рынке '
         'сигналом не считаются.' % (fakty, base.ROOT, base.REPORTS, zhurnal), '']
    s += moduli_text(rab)
    if r.get('for'):
        s += ['Режим: решения к проблеме Г%d. Гипотезы — только о решении, у каждой «Решает: Г%d».' % (r['for'],
                                                                                                        r['for']), '']
    s += ['Запиши своим инструментом записи файла в %s:' % c.rel(rab, work_file(rab, r)), '',
          '## Сигналы', '1. <тезис одной фразой> · <сильный или слабый> · <внутренний, внешний, обращения или '
          'исследования>', '   > <цитата слово в слово> — <файл от корня базы, как в ФАКТЫ.md>', '',
          '## Главный вывод', '<одно предложение>', '',
          '## Гипотеза: <короткое название>', 'Тип: <проблема или решение>', 'Решает: <Г<номер> или —>',
          'Сегмент: <сегмент словами базы>', '> <цитата из раздела 02> — <файл>',
          'Метрика: <метрика словами базы>', '> <цитата из раздела 04> — <файл>',
          'Формулировка: <по формуле ниже>', 'Основание: <номера сигналов через запятую>', '',
          'Правила, их проверит программа:',
          '- контур сигнала — по разделу файла: обращения — только 08, исследования — только 13 (помечай: внешнее '
          'исследование, не наш замер), внешний — 10, 11, 12, внутренний — остальные; у сигнала хотя бы одна улика;',
          ('- гипотез от 0 до 3, все — о решении проблемы Г%d;' % r['for']) if r.get('for') else
          '- гипотез от 0 до 3, по умолчанию — о проблеме; о решении — только если решение уже есть в сигнале;',
          '- формула проблемы: «Мы верим, что у <сегмент> есть <боль>, потому что <основание>. Мы поймём, что правы, '
          'если <метрика> изменится на <величина> за <период>»; решения: «Мы верим, что <изменение> для <сегмент> '
          'приведёт к <эффект>, потому что <основание>. Мы поймём, что правы, если …»;',
          '- сегмент — словами из цитаты раздела 02, метрика — словами из цитаты раздела 04; нет сегмента или '
          'метрики в базе — гипотезу не пиши, скажи об этой дыре в главном выводе;',
          '- величина и период — только числа из целей и метрик базы (разделы 03, 04); оснований нет — вместо них '
          'дословно «изменится на величину и за период, %s»;' % jr.PLACEHOLDER,
          '- похожая гипотеза уже есть в журнале — не повторяй; если твоя всё же другая, добавь строку «Не дубль: '
          '<чем отличается от Г<номер>>».', '',
          'Затем выполни: %s next id=%s' % (c.KOM, r['id'])]
    return '\n'.join(s) + '\n'


def kontur(razdel):
    return next((k for k, v in CONTOURS.items() if razdel in v), '')


def moduli_text(rab):
    """Файлы модулей набора, объявленные источниками сигналов (vklady), — списком: какие есть сейчас."""
    ist = vklady.istochniki(rab)
    if not ist:
        return []
    s = ['Файлы модулей набора — тоже источники сигналов, прочитай и их:']
    for rel, v in sorted(ist.items()):
        s.append('- %s — %s; контур «%s», в улике путь от корня базы: %s' % (
            c.rel(rab, v['put']), v['chto'] or 'данные модуля %s' % v['modul'], kontur(v['razdel']), rel))
    s.append('Значения из них переноси как в файле, ничего не пересчитывай.')
    if any(v['data_i_adres'] for v in ist.values()):
        s.append('Строка с цитатой должна нести адрес страницы и дату чтения — без них значение в сигнал не берётся.')
    sroki = sorted({v['srok'] for v in ist.values() if v['srok']})
    if sroki:
        s.append('Значение, прочитанное больше %s дней назад, — устарело: в тезисе такого сигнала напиши «устарело», '
                 'основанием гипотезы его не бери.' % ' или '.join(str(x) for x in sroki))
    return s + ['']


def check_work(rab, r):
    t = c.read_draft(work_file(rab, r))
    if not t:
        return [c.net_fayla(rab, work_file(rab, r))]
    ev = c.Evidence(rab)
    j = jr.load(base.root(rab))
    osh, signals, hyps, conclusion = [], [], [], ''
    for head, lines in c.parse_blocks(t):
        low = head.lower()
        if low.startswith('сигналы'):
            tek = None
            for s in lines:
                m = RX_SIGNAL.match(s.strip())
                if not m and re.match(r'^\d{1,2}\.\s', s.strip()):
                    osh.append('строка сигнала не по форме «N. тезис · сильный или слабый · контур»: %s — контур '
                               'одним словом, без пояснений в скобках' % s.strip()[:100])
                    tek = None
                    continue
                if m:
                    tek = {'n': int(m.group(1)), 'text': m.group(2).strip(), 'strength': m.group(3).lower(),
                           'contour': m.group(4).lower().strip('.,'), 'ev': []}
                    signals.append(tek)
                    if tek['strength'] not in ('сильный', 'слабый'):
                        osh.append('сигнал %d: сила — «сильный» или «слабый»' % tek['n'])
                    if tek['contour'] not in CONTOURS:
                        osh.append('сигнал %d: контур — %s' % (tek['n'], ', '.join(CONTOURS)))
                elif s.strip().startswith('>') and tek:
                    f, q, e = ev.check(s, CONTOURS.get(tek['contour']), 'сигнал %d' % tek['n'])
                    if not e:
                        e, ustarelo = ev.modul(f, q)  # файл модуля: адрес и дата чтения в строке, срок годности
                        e = e and 'сигнал %d: «%s» (%s): %s' % (tek['n'], q[:60], f, e)
                        if ustarelo:
                            tek['ustarelo'] = max(tek.get('ustarelo', ''), ustarelo)
                    if e:
                        osh.append(e)
                    else:
                        tek['ev'].append({'file': f, 'quote': q})
        elif low.startswith('главный вывод'):
            conclusion = ' '.join(x.strip() for x in lines if x.strip())
        elif low.startswith('гипотеза'):
            pole, ul = c.fields(lines)
            hyps.append({'title': head.split(':', 1)[1].strip() if ':' in head else head, 'f': pole, 'ul': ul})
    nomera = [x['n'] for x in signals]
    if not signals:
        osh.append('нет ни одного сигнала в разделе «## Сигналы»')
    if len(set(nomera)) != len(nomera):
        osh.append('номера сигналов повторяются')
    for x in signals:
        if x.get('ustarelo') and 'устарел' not in x['text'].lower():
            osh.append('сигнал %d: значение прочитано %s — устарело; допиши в тезис «устарело»' % (x['n'],
                                                                                                  x['ustarelo']))
        if not x['ev'] and not any(('сигнал %d:' % x['n']) in o for o in osh):
            osh.append('сигнал %d: нет улики «> цитата — файл»' % x['n'])
        elif x['ev']:
            lishnie = base.numbers_ok(x['text'], ' '.join(u['quote'] for u in x['ev']))
            if lishnie:
                osh.append('сигнал %d: в тезисе числа %s, которых нет в его уликах' % (x['n'], ', '.join(lishnie)))
    if not conclusion:
        osh.append('нет главного вывода')
    if len(hyps) > MAX_HYPS:
        osh.append('гипотез %d — не больше %d' % (len(hyps), MAX_HYPS))
    known = ev.numbers_in_sections({'03', '04'})
    vse_uliki = known | {n for x in signals for u in x['ev'] for n in base.numbers(u['quote'])}
    for chto, tekst in [('главном выводе', conclusion)] + [('названии «%s»' % h['title'][:40], h['title'])
                                                            for h in hyps]:
        lishnie = c.unknown_numbers(tekst, vse_uliki)
        if lishnie:
            osh.append('в %s числа %s, которых нет в уликах и целях базы' % (chto, ', '.join(lishnie)))
    ustarevshie = {x['n']: x['ustarelo'] for x in signals if x.get('ustarelo')}
    for i, h in enumerate(hyps, 1):
        osh += check_hyp(rab, r, j, ev, h, i, set(nomera), known, ustarevshie)
    if not osh:
        r['signals'], r['conclusion'], r['hyps'] = signals, conclusion, hyps
    return osh


def check_hyp(rab, r, j, ev, h, i, nomera, known, ustarevshie=None):
    f, ul, osh = h['f'], h['ul'], []
    kto = 'гипотеза %d «%s»' % (i, h['title'][:40])
    if not h['title']:
        osh.append('гипотеза %d: нет названия после «## Гипотеза:»' % i)
    tip = (f.get('тип') or '').lower()
    if tip not in jr.TYPES:
        osh.append('%s: «Тип:» — проблема или решение' % kto)
    reshaet = c.hyp_number(f.get('решает') or '')
    if tip == 'решение' and reshaet:
        e = j.get(reshaet)
        if not e or j.kind(e) != 'проблема' or j.closed(e):
            osh.append('%s: «Решает: Г%d» — нужна гипотеза о проблеме, не отклонённая' % (kto, reshaet))
    if r.get('for') and (tip != 'решение' or reshaet != r['for']):
        osh.append('%s: в этом режиме — только решение с «Решает: Г%d»' % (kto, r['for']))
    if tip == 'проблема' and reshaet:
        osh.append('%s: у гипотезы о проблеме «Решает:» — «—»' % kto)
    for pole, razdel in (('сегмент', '02'), ('метрика', '04')):
        if not f.get(pole):
            osh.append('%s: нет поля «%s:»' % (kto, pole.capitalize()))
            continue
        uliki = ul.get(pole, [])
        if not uliki:
            osh.append('%s: под «%s:» нужна улика из раздела %s; её нет в базе — гипотезу не пиши' %
                       (kto, pole.capitalize(), razdel))
            continue
        ff, q, e = ev.check(uliki[0], (razdel,), '%s, %s' % (kto, pole))
        if e:
            osh.append(e)
        elif base.norm(f[pole]) not in base.norm(q):
            osh.append('%s: «%s» назови словами цитаты — «%s» в ней нет' % (kto, pole, f[pole][:40]))
    form = f.get('формулировка') or ''
    osh += ['%s: %s' % (kto, x) for x in c.check_formulation(form, tip, f.get('сегмент'), f.get('метрика'), known)]
    osn = [int(x) for x in re.findall(r'\d+', f.get('основание') or '')]
    if not osn or not set(osn) <= nomera:
        osh.append('%s: «Основание:» — номера сигналов из раздела «Сигналы»' % kto)
    for n in osn:
        if (ustarevshie or {}).get(n):
            osh.append('%s: сигнал %d устарел (значение прочитано %s) — основанием гипотезы его не бери' % (
                kto, n, ustarevshie[n]))
    osh += dubli(j, h, kto)
    return osh


def dubli(j, h, kto, skip=None):
    """Повтор закрытой гипотезы — всегда отказ (смотрим все похожие, не только первую); похожая открытая — отказ,
    пока нет «Не дубль»."""
    f, osh = h['f'], []
    hits = jr.similar(j, h['title'] + ' ' + (f.get('формулировка') or ''), skip=skip,
                      obshchee=(f.get('сегмент') or '', f.get('метрика') or ''))
    for s, n, zakryta in hits:
        if zakryta:
            osh.append('%s: это уже было и закрыто — Г%d; заново не заводим. Причина: %s' % (
                kto, n, j.why_closed(j.get(n))[:200]))
    otkrytye = [n for s, n, zakryta in hits if not zakryta]
    if otkrytye and not f.get('не дубль') and not osh:
        osh.append('%s: похожа на Г%d — не повторяй её или добавь «Не дубль: <чем отличается>»' % (kto, otkrytye[0]))
    return osh


def write_ok_question(r):
    s = ['Гипотезы по сигналам базы:', '']
    for i, h in enumerate(r['hyps'], 1):
        s.append('%d. %s (%s) — %s' % (i, h['title'], h['f']['тип'], h['f']['формулировка']))
    s += ['', 'Главный вывод: %s' % r['conclusion'], '',
          'Записать их в журнал гипотез со статусом «требует проверки»? «Да» — все; номера через запятую — только эти; '
          '«нет» — не записывать.']
    return '\n'.join(s)


def write(rab, r, chosen, words):
    """→ '' или почему не записано: журнал перечитан, дубли проверены заново — между разбором и «да» журнал мог
    измениться, а другой прогон — записать ту же гипотезу (проверка Fable 04.12)."""
    b = base.root(rab)
    j = jr.load(b)
    osh = []
    for i in chosen:
        osh += dubli(j, r['hyps'][i - 1], 'гипотеза %d «%s»' % (i, r['hyps'][i - 1]['title'][:40]))
    if osh:
        return '; '.join(osh)
    po_n = {x['n']: x for x in r['signals']}
    ev = c.Evidence(rab)  # раздел улики: файл базы — по папке, файл модуля — как объявил модуль
    nomera = []
    for i in chosen:
        h = r['hyps'][i - 1]
        f = h['f']
        osn = [po_n[int(x)] for x in re.findall(r'\d+', f['основание']) if int(x) in po_n]
        uliki = [u for s in osn for u in s['ev']]
        n = j.add({'название': h['title'], 'тип': f['тип'].lower(),
                   'решает': ('Г%d' % c.hyp_number(f['решает'])) if c.hyp_number(f.get('решает') or '') else '—',
                   'формулировка': f['формулировка'], 'сегмент': '%s (%s)' % (f['сегмент'], h['seg_file']),
                   'метрика': '%s (%s)' % (f['метрика'], h['met_file']),
                   'основание': '; '.join(sorted({u['file'] for u in uliki})),
                   'основа': BASIS.get(ev.razdel(uliki[0]['file']), 'стратегия') if uliki else 'нет',
                   'источники': '; '.join('%s «%s»' % (u['file'], u['quote']) for u in uliki)},
                  'требует проверки', 'signals')
        if f.get('не дубль'):
            e = j.get(n)
            j.set_field(e, 'Основание', '%s; не дубль: %s' % (j.field(e, 'Основание'), f['не дубль']))
        nomera.append(n)
    po = {k: sum(1 for x in r['signals'] if x['contour'] in v) for k, v in
          (('вн', ('внутренний',)), ('внеш', ('внешний', 'исследования')), ('обр', ('обращения',)))}
    dyry = [base.FOLDERS[k] for k in ('02', '04', '08') if not c.section_has_facts(rab, k)]
    if any(jr.PLACEHOLDER in r['hyps'][i - 1]['f']['формулировка'] for i in chosen):
        dyry.append('порог и период гипотез не назначены — ' + ('в целях базы не нашлось величины' if
                                                                c.section_has_facts(rab, '03') else
                                                                'целей периода в базе нет'))
    blok = {'главный_вывод': r['conclusion'], 'сигналы_внутренние': po['вн'], 'сигналы_внешние': po['внеш'],
            'сигналы_обращения': po['обр'], 'гипотезы': ', '.join('Г%d' % n for n in nomera) or '—',
            'дыры_базы': '; '.join(dyry) or '—', 'дата_базы': c.base_date(rab)}
    blok = {k: str(v) for k, v in blok.items()}
    for n in nomera:
        j.set_section(j.get(n), 'РЕЗУЛЬТАТ · сигналы', blok)
    jr.save(b, j)
    r['written'] = nomera
    r['queue'] = list(nomera)
    r['confirmations'].append({'gate': 'запись гипотез', 'words': words, 'time': c.now()})
    write_report(rab, r, blok)
    return ''


def write_report(rab, r, blok):
    s = ['# Сигналы о продукте', '', '> Пишет программа hyp.py, %s. Каждый сигнал сверен: цитата есть в файле базы.'
         % c.now(), '', '## Главный вывод', '', r['conclusion'], '']
    for k in CONTOURS:
        xs = [x for x in r['signals'] if x['contour'] == k]
        s += ['## Вид сигналов: %s (%d)' % (k, len(xs)), '']
        if not xs:
            s += ['сигналов нет' + (' — раздел 08 пуст' if k == 'обращения' else ''), '']
        for x in xs:
            s.append('- %s · %s' % (x['text'], x['strength']))
            s += ['  - «%s» (%s)' % (u['quote'], u['file']) for u in x['ev']]
        s.append('')
    s += ['## Гипотезы', '', blok['гипотезы'], '', '## Дыры базы', '', blok['дыры_базы'], '']
    p = os.path.join(base.root(rab), base.REPORTS, 'СИГНАЛЫ.md')
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, 'w', encoding='utf-8', newline='\n') as f:
        f.write('\n'.join(s))


def ubrat_propavshie(rab, r):
    """Гипотезы очереди, которых в журнале уже нет (удалили руками посреди прогона), — из очереди вон, с пометкой для
    человека; очередь кончилась — прогон закончен (проверка Кими, круг 6: решение по удалённой падало сбоем)."""
    if r['step'] not in ('decide', 'reason'):
        return
    j = jr.load(base.root(rab))
    while r['queue'] and j.get(r['queue'][0]) is None:
        r.setdefault('propali', []).append(r['queue'].pop(0))
        r['step'] = 'decide'
    if not r['queue']:
        r['step'] = 'done'


def propali_text(r):
    p = r.get('propali') or []
    return ('Гипотез %s в журнале больше нет — решение по ним не записано. ' % ', '.join('Г%d' % n for n in p)) if p \
        else ''


def decide_question(rab, r):
    n = r['queue'][0]
    j = jr.load(base.root(rab))
    e = j.get(n)
    return ('Г%d «%s». Что с ней? 1 — взять в бэклог · 2 — на подумать · 3 — отклонить (номер и причина, например '
            '«3 — дорого») · 4 — уже реализована · 5 — разберу позже.' % (n, e.title if e else ''))


def instruction(rab, r):
    ubrat_propavshie(rab, r)
    st = r['step']
    if st == 'work':
        return 0, 'rabota', work_text(rab, r)
    if st == 'write_ok':
        return 0, 'vopros', c.ask(r, write_ok_question(r), '«да», номера или «нет» — словами человека')
    if st == 'decide':
        return 0, 'vopros', c.ask(r, decide_question(rab, r), 'номер и, если отклонить, причина')
    if st == 'reason':
        return 0, 'vopros', c.ask(r, 'Почему отклоняем Г%d? Запишу вашими словами.' % r['queue'][0])
    return 0, 'gotovo', c.say(done_text(r))


def done_text(r):
    return propali_text(r) + _done_text(r)


def _done_text(r):
    if not r.get('written'):
        return 'Гипотезы в журнал не записаны. Сигналы — %s/%s/СИГНАЛЫ.md.' % (base.ROOT, base.REPORTS) if r.get(
            'signals') else 'Готово.'
    g = ', '.join('Г%d' % n for n in r['written'])
    return ('Записал в журнал гипотез: %s, статус «требует проверки». Сигналы — %s/%s/СИГНАЛЫ.md. Дальше — проверка '
            'гипотезы: скажите «проверь гипотезу Г%d».' % (g, base.ROOT, base.REPORTS, r['written'][0]))


def next_step(rab, r):
    if r['step'] != 'work':
        return 10, 'vhod', c.error('сейчас шаг «%s» — next не нужен' % r['step'], c.where_cmd(r))
    osh = check_work(rab, r)
    if osh:
        return c.failed(r, 'разбор сигналов', osh, work_file(rab, r), rab)
    for h in r['hyps']:  # файлы улик сегмента и метрики — в поле записи
        ev = c.Evidence(rab)
        h['seg_file'] = ev.check(h['ul']['сегмент'][0])[0]
        h['met_file'] = ev.check(h['ul']['метрика'][0])[0]
    if not r['hyps']:
        write_report(rab, r, {'гипотезы': '—', 'дыры_базы': 'гипотез нет — %s' % r['conclusion']})
        r['step'] = 'done'
        return 0, 'gotovo', c.say('Гипотез по базе не выходит. Главный вывод: %s Сигналы — %s/%s/СИГНАЛЫ.md.' % (
            r['conclusion'], base.ROOT, base.REPORTS))
    r['step'] = 'write_ok'
    return None


def answer(rab, r, t):
    st = r['step']
    if st == 'write_ok':
        if c.NO.match(t):
            write_report(rab, r, {'гипотезы': 'не записаны по слову владельца', 'дыры_базы': '—'})
            r['step'] = 'done'
            return None
        nomera = list(range(1, len(r['hyps']) + 1)) if c.YES.match(t) else c.nomera_spiskom(t)
        if not nomera or not set(nomera) <= set(range(1, len(r['hyps']) + 1)):  # «все, кроме 2» — переспросить
            return 10, 'vhod', c.ask(r, 'Ответьте «да» — записать все, номерами через запятую — только эти (например '
                                        '«1, 3»), или «нет».')
        ne = write(rab, r, sorted(set(nomera)), t)
        if ne:
            r['step'] = 'done'
            return 0, 'gotovo', c.say('Не записал: журнал изменился, пока шёл разбор — %s. Начните заново: «что '
                                      'происходит с продуктом».' % ne)
        r['step'] = 'decide'
        return None
    if st in ('decide', 'reason'):
        bylo = len(r.get('propali') or [])
        ubrat_propavshie(rab, r)
        if len(r.get('propali') or []) > bylo:  # ответ был о пропавшей гипотезе — к следующей его не применять
            if r['step'] == 'done':
                return None
            return 10, 'vhod', c.ask(r, propali_text(r) + decide_question(rab, r), 'номер и, если отклонить, причина')
        n = r['queue'][0]
        b = base.root(rab)
        j = jr.load(b)
        e = j.get(n)
        if st == 'reason':
            k, prichina = 3, t
        else:
            k, prichina = c.nomer_s_prichinoy(t)
            if prichina and k != 3:  # оговорка при «взять», «подумать» — переспросить с объяснением, не молча (Кими, 6)
                return 10, 'vhod', c.ask(r, 'Вы ответили: «%s». Оговорку к решению я не записываю — выберите вариант '
                                            'одним номером, без слов; слова нужны только к «3 — отклонить».\n\n%s'
                                         % (t, decide_question(rab, r)), 'номер и, если отклонить, причина')
        if k not in DECISIONS:
            return 10, 'vhod', c.ask(r, decide_question(rab, r), 'номер и, если отклонить, причина')
        if k == 3 and len(prichina) < 3:
            r['step'] = 'reason'
            return None
        j.set_field(e, 'Решение', DECISIONS[k])
        if k != 5:
            j.set_field(e, 'Ответ владельца', '%s: «%s»' % (c.now()[:10], t))
        jr.save(b, j)
        r['queue'].pop(0)
        r['step'] = 'decide' if r['queue'] else 'done'
        return None
    return 10, 'vhod', c.error('сейчас шаг «%s» — ответа человека он не ждёт' % st, c.where_cmd(r))
