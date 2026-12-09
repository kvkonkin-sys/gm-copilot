# -*- coding: utf-8 -*-
"""Профиль предприятия — один на предприятие, его читают навыки производства (договор enterprise-profile).
Только стандартная библиотека, в сеть не ходит, в учётные системы ничего не пишет.

    python profile.py [show]                       профиль словами: что задано, чего нет
    python profile.py next                         следующий шаг: значение из файла на «да» или вопрос человеку
    python profile.py set ключ=значение … [by=@kto] записать слова человека (ключи — в README модуля)
    python profile.py scan [<папка> …]             вывести значения из файлов и прежних настроек модулей —
                                                   предложениями «выведено из файла — подтвердите»
    python profile.py confirm <номер> [value=@value] [by=@kto]   «да» на показанное предложение (одно за раз)
    python profile.py reject <номер> [by=@kto]     «нет» на показанное предложение
    python profile.py gaps [entry]                 карта пробелов: чего нет → какие навыки ограничены и чем;
                                                   entry — короткий ответ для входа, без профиля — молчание
    python profile.py today                        страница «Предприятие сегодня»: модель из записей модулей производства
                                                   (договор factory-today) и её вид — HTML рядом

Запуск в GM Copilot: {{python}} "{{tools}}/run.py" enterprise tools/profile.py <команда> …
Ответ — строка `EP <код> <слово> <файл>`, подробности — в файле .enterprise/otvet.md. Коды: 0 — готово или вопрос
человеку; 10 — вход не прошёл или нужен ответ человека, ничего не записано; 11 — неверный вызов; 12 — папка или файл
недоступны; 14 — сбой.

Слова человека передаются файлом: ключ=@ключ — текст из .backlog/vvod/<ключ>.txt.
"""
import datetime
import os
import sys
import traceback

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from eplib import gaps as G  # noqa: E402
from eplib import interview as I  # noqa: E402
from eplib import model as M  # noqa: E402
from eplib import scan as S  # noqa: E402
from eplib import zavod as Z  # noqa: E402
from eplib import zavod_vid as ZV  # noqa: E402
from eplib.common import (GAPS_FILE, Refusal, answer, ask, data_dir, imya, parse_kv, plural,  # noqa: E402
                          profile_path, say, show, soglasie, today, work, write_json)

VERSION = '0.1'
NEXT = 'Потом: profile.py next'
ASK_NAME = M.ASK_NAME


def who(pr, kv, need=False):
    """Кто ответил: by= (проверяется как имя: фамилия и имя или инициалы) или тот, кто заполняет профиль. Названо не
    имя — отказ с вопросом; имени нет — None (или отказ, если need)."""
    said = (kv.get('by') or '').strip()
    if said and not imya(said):
        raise M.name_refusal(said)
    by = said or (pr.get('filled_by') if imya(pr.get('filled_by')) else None)
    if need and not by:
        raise Refusal(10, 'BY', ask(ASK_NAME, 'Ответ запиши как есть в .backlog/vvod/kto.txt своим инструментом '
                                              'записи файла и повтори команду, добавив by=@kto.\n'))
    return by


def cmd_show(args):
    return answer(0, 'OK', say(M.summary(M.load())))


def cmd_set(args):
    kv, pos = parse_kv(args)
    if pos or not [k for k in kv if k != 'by']:
        raise Refusal(11, 'USAGE', work('set ключ=значение … — ключи в README модуля; слова человека — файлом: '
                                        'ключ=@ключ.'))
    pr = M.load()
    by = who(pr, kv) or (kv.get('filled_by') if imya(kv.get('filled_by')) else None)
    changed = M.apply_set(pr, kv, by)
    p = M.save(pr)
    then = ('Если сюда привёл вопрос другого навыка — повтори его прежнюю команду; иначе выполни profile.py next.\n')
    if any(k.split('.')[0] in ('rate', 'margin') for k in kv):
        # число из слов человека — назад ему: что именно записано
        return answer(0, 'OK', say('Записал: %s. Если не так — поправьте.' % '; '.join(changed), then))
    return answer(0, 'OK', work('Записано в профиль (%s): %s.\n%s' % (show(p), '; '.join(changed), then)))


def cmd_next(args):
    pr = M.load()
    props = pr.get('proposed') or []
    cur = next((p for p in props if p.get('state') == 'shown'), None) or next(
        (p for p in props if p.get('state') == 'pending'), None)
    qs = I.questions(pr)
    if qs and qs[0][0] == 'filled_by':  # имя — первым: без него «да» не записать
        cur = None
    elif cur and cur['key'] in M.SITE_KEYS and not (cur.get('site') or M.site_name(pr)):
        qs, cur = [q for q in qs if q[0] == 'site'], None
    if cur:
        cur['state'] = 'shown'
        cur['shown_at'] = datetime.datetime.now().astimezone().replace(microsecond=0).isoformat()
        M.save(pr)
        q, then = I.proposal_question(pr, cur)
        return answer(0, 'ASK', ask(q, then))
    if not qs:
        return answer(0, 'DONE', work('Вопросов к человеку больше нет. Выполни profile.py gaps и передай его ответ.'))
    key, f, q = qs[0]
    if key == 'filled_by':
        then = ('Его ответ запиши как есть в .backlog/vvod/kto.txt своим инструментом записи файла и выполни '
                'profile.py set filled_by=@kto\n%s\n' % NEXT)
    else:
        then = ('Его ответ запиши как есть в .backlog/vvod/%s.txt своим инструментом записи файла (без кавычек) и '
                'выполни profile.py set %s=@%s\nОтвет «не знаю» или «нет» тоже запиши как есть — программа поймёт и '
                'больше не спросит.\n%s\n' % (f, key, f, NEXT))
    return answer(0, 'ASK', ask(q, then))


def cmd_scan(args):
    kv, folders = parse_kv(args)
    for d in folders:
        if not os.path.isdir(d):
            raise Refusal(12, 'FOLDER', work('Папки %s нет. Спроси человека, где лежат выгрузки, и повтори scan.' % d))
    pr = M.load()
    files, skipped = [], []
    for d in folders:
        f, s = S.scan_folder(d)
        files += f
        skipped += s
    if files:      # где лежат выгрузки, которые scan прочитал: их видит карта пробелов
        S.remember(folders, files)
    props = S.derive(files) + S.from_modules(pr)
    old = pr.get('proposed') or []
    decided = {(p['key'], str(p.get('value')), p.get('site')) for p in old if p.get('state') in ('confirmed',
                                                                                                  'rejected')}
    keep = [p for p in old if p.get('state') in ('confirmed', 'rejected')]
    nid = max([p['id'] for p in old] or [0])
    seen, new = set(), []
    for p in props:
        sig = (p['key'], str(p.get('value')), p.get('site'))
        if sig in seen or sig in decided or S.already(pr, p):
            continue
        seen.add(sig)
        nid += 1
        p = dict(p, id=nid, state='pending')
        new.append(p)
    pr['proposed'] = keep + new
    path = M.save(pr)
    lines = []
    if files:
        lines.append('Прочитал шапки файлов:')
        lines += ['- %s — %s' % (f['name'], f['title']) for f in files]
    for n, why in skipped:
        lines.append('- не прочитал %s: %s' % (n, why))
    if new:
        lines.append('Вывел из файлов и прежних настроек %s. Покажу по одному — подтвердите каждое или '
                     'поправьте; до вашего «да» навыки их не используют.' % plural(len(new), 'значение', 'значения',
                                                                                  'значений'))
    else:
        lines.append('Нового для профиля в файлах не нашёл: то, что в них есть, уже задано или вы на это уже '
                     'ответили.')
    return answer(0, 'OK', say('\n'.join(lines), work('Профиль: %s. Дальше выполни profile.py next.' % show(path))))


def _proposal(pr, args, verb):
    kv, pos = parse_kv(args)
    if len(pos) != 1 or not pos[0].isdigit():
        raise Refusal(11, 'USAGE', work('%s <номер предложения> — номер из вопроса программы.' % verb))
    n = int(pos[0])
    p = next((x for x in pr.get('proposed') or [] if x['id'] == n), None)
    if not p:
        raise Refusal(10, 'NOPROPOSAL', work('Предложения %d нет. Выполни profile.py next.' % n))
    if p['state'] in ('confirmed', 'rejected'):
        raise Refusal(10, 'DECIDED', work('На предложение %d человек уже ответил. Выполни profile.py next.' % n))
    if p['state'] != 'shown':
        raise Refusal(10, 'NOTSHOWN', work('Предложение %d человеку ещё не показано, а подтверждать можно только '
                                           'показанное — по одному. Выполни profile.py next и передай вопрос.' % n))
    return kv, p


def cmd_confirm(args):
    pr = M.load()
    kv, p = _proposal(pr, args, 'confirm')
    by = who(pr, kv, need=True)
    value = (kv.get('value') or '').strip()
    if p.get('ask') and not value:
        q, then = I.proposal_question(pr, p)
        raise Refusal(10, 'ASK', ask(q, then))
    if not value:
        # «да» — только словами человека и только голое (общее правило набора); «нет» — отклонить; иное — переспросить
        if 'answer' not in kv:
            raise Refusal(10, 'ANSWER', work('Нет ответа человека: его слова как есть — в .backlog/vvod/otvet.txt и '
                                             'profile.py confirm %d answer=@otvet. «Да» за человека не пиши.' % p['id']))
        v = soglasie(kv['answer'])
        if v == 'no':
            return cmd_reject([str(p['id'])] + (['by=%s' % kv['by']] if kv.get('by') else []))
        if v != 'yes':
            raise Refusal(10, 'ASK', ask('Ответьте «да» или «нет».', 'Ответ «%s» — не «да» и не «нет»: согласие — только '
                                     '«да» без оговорок. Ничего не записано. Если человек поправил значение — его '
                                     'слова в .backlog/vvod/value.txt и profile.py confirm %d value=@value; иначе '
                                     'его новый ответ — в otvet.txt и снова profile.py confirm %d answer=@otvet.\n' % (
                                         kv['answer'], p['id'], p['id'])))
    files = ', '.join(p.get('files') or [])
    raw = p.get('value')
    raw = ', '.join(raw) if isinstance(raw, list) else ('' if raw is None else str(raw))
    corrected = bool(value) and value != raw and not p.get('ask')
    how = ('поправил вывод из %s' if corrected else
           ('назвал по выгрузке %s' if p.get('ask') else 'выведено из %s, подтвердил')) % files
    kvset = {p['key']: value or raw}
    if p.get('site'):
        kvset['site'] = p['site']
    changed = M.apply_set(pr, kvset, by, how)
    meta = p.get('rate')
    if meta and not corrected:
        path = 'rates.%s' % p['key'][5:] if p['key'].startswith('rate.') else 'margin'
        r = M._get_path(pr, path)
        for k, v in meta.items():
            if v is not None and k != 'by':
                r[k] = v
        if meta.get('date') and not meta.get('valid_until'):
            d = M.parse_date(meta['date'])
            if d:
                r['valid_until'] = (d + datetime.timedelta(days=M.RATE_DAYS)).isoformat()
        r['by'], r['state'] = by, 'confirmed'
    p.update(state='confirmed', by=by, at=today().isoformat())
    if corrected:
        p['corrected_to'] = value
    path = M.save(pr)
    return answer(0, 'OK', work('Записано в профиль (%s): %s — %s.\nВыполни profile.py next.' % (
        show(path), '; '.join(changed), how)))


def cmd_reject(args):
    pr = M.load()
    kv, p = _proposal(pr, args, 'reject')
    by = who(pr, kv, need=True)
    p.update(state='rejected', by=by, at=today().isoformat())
    if p['key'].startswith('system.') and p.get('ask'):
        M.apply_set(pr, {p['key']: 'нет'}, by, 'системы нет')
    M.history('proposed.%d' % p['id'], p.get('value'), 'отклонено', by, 'нет')
    M.save(pr)
    return answer(0, 'OK', work('Предложение %d отклонено (%s) — в профиль не идёт и больше не предлагается.\n'
                                'Выполни profile.py next.' % (p['id'], by)))


def cmd_gaps(args):
    entry = args[:1] == ['entry']
    if args and not entry:
        raise Refusal(11, 'USAGE', work('gaps или gaps entry.'))
    if entry and not M.exists():
        return answer(0, 'NOPROFILE', work('Профиля предприятия ещё нет — человеку об этом ничего не говори и '
                                           'продолжай вход: задай вопрос «С чего начнём?».'))
    pr = M.load()
    g = G.compute(pr)
    p = os.path.join(data_dir(), GAPS_FILE)
    os.makedirs(data_dir(), exist_ok=True)
    full = G.text_full(pr, g, profile_path(), M.exists())
    with open(p, 'w', encoding='utf-8', newline='\n') as f:
        f.write(full)
    if entry:
        return answer(0, 'OK', say(G.text_short(pr, g, p), 'Потом продолжай вход: задай вопрос «С чего начнём?».\n'))
    # предложение заполнить пробелы — словами человека в самом тексте, команда — работа модели с меткой (экзамен 6.1
    # 07.12: строка без метки уходила человеку как есть — «заполнить пробелы: profile.py next»)
    return answer(0, 'OK', say(full.replace('# Карта пробелов профиля предприятия\n\n', '').rstrip() + '\n\n'
                               'Заполним пробелы? Буду спрашивать по одному вопросу.',
                               work('Согласится человек — выполни profile.py next и передай вопрос.')))


# Страница звалась «Завод сегодня» (кандидаты 6.1): у того, кто их ставил, модели и страницы лежат в прежних папках.
# Прежняя папка переезжает под новое имя; не вышло (папка открыта) — пишем в прежнюю: записи человека не теряются.
PAPKA_MODELI = 'предприятие-сегодня'
PREZHNYAYA_PAPKA_MODELI = 'завод'
PREZHNYAYA_PAPKA_STRANICY = 'Завод сегодня'


def papka_s_prezhney(novaya, prezhnyaya):
    """Папка под новым именем; прежняя — переименовать в новую, а если нельзя — писать в прежнюю."""
    if os.path.isdir(novaya) or not os.path.isdir(prezhnyaya):
        return novaya
    try:
        os.rename(prezhnyaya, novaya)
    except OSError:
        return prezhnyaya
    return novaya


def cmd_today(args):
    """Страница «Предприятие сегодня»: модель (eplib/zavod.py) отдельно, вид (eplib/zavod_vid.py) отдельно. Модель — в папке
    данных профиля; страница — в видимой папке «Документы/Предприятие сегодня»: HTML и PDF печатью браузера (альбом A4)."""
    if args:
        raise Refusal(11, 'USAGE', work('today — без аргументов.'))
    m = Z.build()
    d = papka_s_prezhney(os.path.join(data_dir(), PAPKA_MODELI), os.path.join(data_dir(), PREZHNYAYA_PAPKA_MODELI))
    os.makedirs(d, exist_ok=True)
    mp = os.path.join(d, 'модель-%s.json' % m['day'])
    write_json(mp, m)
    imya_str = 'Предприятие-сегодня-%s' % m['day']
    papka = papka_s_prezhney(ZV.OF.papka_dokumentov(os.getcwd(), 'Предприятие сегодня'),
                             ZV.OF.papka_dokumentov(os.getcwd(), PREZHNYAYA_PAPKA_STRANICY))
    gotovo, net = ZV.OF.vypustit(ZV.dokument(m), papka, imya_str)
    return answer(0, 'OK', say('%s\nСтраница «Предприятие сегодня» — в папке «Документы», раздел «Предприятие сегодня», файл «%s»: %s.' % (
        ZV.kratko(m), imya_str, ZV.OF.itog_vypuska(gotovo, net)), work(
        'Умеет среда открыть файл — открой страницу «%s» из папки «Документы», раздел «Предприятие сегодня»; путь человеку не '
        'называй. Больше ничего не делай.' % imya_str)))


COMMANDS = {'show': cmd_show, 'next': cmd_next, 'set': cmd_set, 'scan': cmd_scan, 'confirm': cmd_confirm,
            'reject': cmd_reject, 'gaps': cmd_gaps, 'today': cmd_today}


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    cmd = argv[0] if argv else 'show'
    try:
        if cmd not in COMMANDS:
            raise Refusal(11, 'USAGE', work('Команды: %s.' % ', '.join(sorted(COMMANDS))))
        return COMMANDS[cmd](argv[1:])
    except Refusal as e:
        return answer(e.code, e.word, e.text)
    except OSError as e:
        return answer(12, 'ENV', say('Файл или папка недоступны: %s. Ничего не записано.' % e))
    except Exception:  # noqa: BLE001 — сбой программы: человеку как есть
        return answer(14, 'CRASH', say('Сбой программы профиля:\n%s' % traceback.format_exc(limit=3)))


if __name__ == '__main__':
    sys.exit(main())
