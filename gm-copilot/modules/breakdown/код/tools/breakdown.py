# -*- coding: utf-8 -*-
"""Поломка оборудования — программа модуля breakdown. Только стандартная библиотека, в сеть не ходит, в ТОиР, MES и
1С ничего не пишет.

    python breakdown.py event asset=… started=… symptom=@symptom safety=@safety [ended=…] [codes=…]
                        [reason_code=…] [wo=…] [ppr=@ppr]      событие: станок, время, симптом, безопасность
    python breakdown.py history <разбор> [ppr=@ppr]           два запроса истории, шаблоны, свежесть, датчики;
                                                              начало разбора — часть программы
    python breakdown.py check <разбор>                        проверка разбора, который дописала модель
    python breakdown.py record <разбор> [technician=pending|confirmed|skipped] [cause=@cause] [ended=…]
                        [maintenance_wo=…] [supersede=@supersede]   запись простоя для утреннего отчёта цеха;
                                                              повторный разбор той же остановки заменяет прежний
    python breakdown.py fleet [from=ГГГГ-ММ-ДД] [to=ГГГГ-ММ-ДД] худшее оборудование: два рейтинга
    python breakdown.py profile [set ключ=значение …]         профиль площадки, пока его не ведёт отчёт цеха
    python breakdown.py demo                                  учебное предприятие в пустую папку данных

Запуск в GM Copilot: {{python}} "{{tools}}/run.py" breakdown tools/breakdown.py <команда> …
Ответ — строка `BD <код> <слово> <файл>`, подробности — в файле .breakdown/otvet.md. Коды: 0 — готово; 10 — нужен
ответ человека или вход не прошёл; 11 — неверный вызов; 12 — папка или файл недоступны; 14 — сбой или самопроверка.

Слова человека передаются файлом: ключ=@ключ — текст из .backlog/vvod/<ключ>.txt.
Логика — по образцу открытого набора навыков для производства (Apache 2.0).
"""
import datetime
import os
import re
import sys

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from bdlib import logic  # noqa: E402
from bdlib import sources as S  # noqa: E402
from bdlib.common import (Refusal, answer, arg, ask, data_dir, ensure, fmt_num, fmt_ts, launcher, parse_dt,  # noqa: E402,E501
                          parse_kv, parse_ts, read_json, records_dir, safe_name, say, show, work, write_json,
                          write_text)

VERSION = '0.1'
CMD = 'breakdown.py'
TECH_WORDS = {'pending': 'ждёт', 'skipped': 'пропущен', 'confirmed': 'подтверждён'}


def case_dir(case, make=False):
    c = str(case or '').strip()
    if not c or not re.match(r'^[\w.-]+$', c) or re.search(r'^\.|\.\.', c):
        raise Refusal(11, 'USAGE', work('Укажи разбор — имя папки из ответа команды event, например ИНВ-0007-20261204-1840.'))
    p = os.path.join(data_dir(), c)
    if make:
        return ensure(p)
    if not os.path.isdir(p):
        raise Refusal(10, 'NOCASE', work('Разбора «%s» нет (%s). Начни с команды event.' % (c, show(p))))
    return p


def site_and_rules(kv, command):
    pr, path, whose = S.load_profile()
    site = S.site_name(pr, kv.get('site'))
    gap = S.missing(pr, site)
    if gap:
        key, q = gap
        if whose in ('enterprise', 'shop'):
            run = launcher('enterprise', 'profile.py') if whose == 'enterprise' else launcher('shop-floor', 'shop.py')
            if run:
                raise Refusal(10, 'ASK', ask(q, key, run + (' set' if whose == 'enterprise' else ' profile set')) +
                              'Потом повтори: %s\n' % command)
            raise Refusal(10, 'ASK', 'СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением, без своих добавлений:\n«%s»\n\n%s' % (
                q, work('Ответ — в профиль %s (ключ «%s»), но программы, которая его пишет, в этой папке набора нет: '
                        'покажи человеку этот вопрос и путь к профилю, своей командой не подменяй.' % (
                            show(path), key))))
        raise Refusal(10, 'ASK', ask(q, key, '%s profile set' % CMD) + 'Потом повтори: %s\n' % command)
    return pr, S.site_rules(pr, site)


def need(kv, key, question, command):
    if not kv.get(key):
        raise Refusal(10, 'ASK', ask(question, key, command))
    return kv[key]


def minutes(start, end):
    return int(round((end - start).total_seconds() / 60.0))


# ---------------------------------------------------------------- команды

def cmd_profile(args):
    kv, pos = parse_kv(args)
    pr, path, whose = S.load_profile()
    if pos[:1] == ['set']:
        if not kv:
            raise Refusal(11, 'USAGE', work('profile set site=… tz=… day_start=ЧЧ:ММ shifts=ЧЧ:ММ,ЧЧ:ММ '
                                            'night_shift=начала|окончания clock.downtime=local …'))
        if not kv.get('site') and not pr.get('default_site'):
            return answer(10, 'ASK', ask(S.QUESTIONS['site'], 'site', '%s profile set %s' % (CMD, ' '.join(map(arg, args[1:])))))
        p, changed = S.apply_set(kv)
        return answer(0, 'OK', work('Профиль площадки записан (%s): %s. Если сюда привёл вопрос человеку — повтори '
                                    'прежнюю команду.' % (show(p), '; '.join(changed))))
    if not pr:
        return answer(0, 'OK', work('Профиля площадки нет (%s). Его спросит первая же команда event.' % show(path)))
    lines = ['Профиль площадки: %s (%s).' % (show(path), S.WHOSE_TEXT[whose])]
    for name, s in (pr.get('sites') or {}).items():
        lines.append('Площадка «%s»: пояс %s; сутки с %s; смены %s; %s; часы выгрузок: %s.' % (
            name, s.get('time_zone') or 'НЕ ЗАДАН', s.get('day_start') or 'НЕ ЗАДАНО',
            ', '.join(s.get('shifts') or []) or 'не заданы', S.NIGHT_TEXT.get(s.get('night_shift') or 'start'),
            ', '.join('%s — %s' % kv for kv in (s.get('source_clocks') or {}).items()) or 'не объявлены'))
    return answer(0, 'OK', say('\n'.join(lines)))


def cmd_event(args):
    kv, _ = parse_kv(args)
    command = '%s event %s' % (CMD, ' '.join(map(arg, args)))
    # Угроза людям — первый вопрос, до площадки и пояса (экзамен слабой моделью 05.12).
    said = need(kv, 'safety', logic.SAFETY_QUESTION, command)
    pr, rules = site_and_rules(kv, command)
    now = S.now_local(kv, rules['tz'])
    raw_asset = need(kv, 'asset', 'Какой станок встал? Назовите инвентарный номер.', command)
    started = need(kv, 'started', 'Когда станок встал? Дата и время, например: 04.12.2026 18:40.', command)
    symptom = need(kv, 'symptom', 'Что видно и слышно у станка — словами наладчика? Коды ошибок на пульте, если есть.',
                   command)
    s, had_zone = parse_ts(started, rules['tz'])
    if s is None:
        raise Refusal(10, 'ASK', ask('Не понял время «%s». Когда станок встал? Например, 04.12.2026 18:40.' % started,
                                     'started', command))
    if s > now + datetime.timedelta(minutes=5):
        raise Refusal(10, 'ASK', ask('Время %s ещё не наступило. Когда станок встал на самом деле?' % fmt_ts(
            s.astimezone(rules['tz'])), 'started', command))
    e = None
    if kv.get('ended'):
        e, _ = parse_ts(kv['ended'], rules['tz'])
        if e is None or e < s:
            raise Refusal(10, 'ASK', ask('Время пуска «%s» не читается или раньше остановки. Когда станок снова '
                                         'заработал?' % kv['ended'], 'ended', command))
    src = S.find_sources(kv)
    asset, how = logic.asset_match(raw_asset, src.assets)
    flagged, reason = logic.safety_from_words(symptom, kv.get('codes', ''), said)
    s_loc = s.astimezone(rules['tz'])
    # имя разбора идёт в путь и в следующую команду — только безопасные знаки (проверка Fable 05.12: номер
    # «ИНВ-0007;echo PWNED&calc» доходил до «Следующая команда: …»)
    case = '%s-%s' % (safe_name(asset), s_loc.strftime('%Y%m%d-%H%M'))
    folder = case_dir(case, make=True)
    event = {
        'case': case, 'site': rules['site'], 'asset_id': asset, 'asset_id_verbatim': raw_asset, 'asset_note': how,
        'started_at': s_loc.isoformat(), 'time_note': None if had_zone else 'время прочитано как местное время '
                                                                          'площадки (%s)' % rules['tzname'],
        'ended_at': e.astimezone(rules['tz']).isoformat() if e else None,
        'duration_minutes': minutes(s, e) if e else None, 'symptom': symptom, 'codes': kv.get('codes') or '',
        'reason_code': kv.get('reason_code') or '', 'production_wo': kv.get('wo') or '',
        'ppr_interval': kv.get('ppr') or '', 'safety_answer': said, 'safety': [flagged, reason],
        'written_at': now.isoformat()}
    write_json(os.path.join(folder, 'событие.json'), event)
    for stale in ('проверка.json',):
        if os.path.exists(os.path.join(folder, stale)):
            os.remove(os.path.join(folder, stale))
    line2 = ('Безопасность: угроза есть — %s. Работы только по наряду-допуску, после снятия энергии и вывешивания '
             'бирок.' % reason) if flagged else 'Безопасность: %s.' % reason
    notes = [x for x in (event['time_note'], ('станок: %s' % how) if how else None) if x]
    return answer(0, 'OK', say('%s\n%s' % (logic.SAFETY_LINE, line2), work(
        'Разбор заведён: %s (папка %s).%s Следующая команда: %s history %s' % (
            case, show(folder), (' Заметь: %s.' % '; '.join(notes)) if notes else '', CMD, case))))


def cmd_history(args):
    kv, pos = parse_kv(args)
    folder = case_dir(pos[0] if pos else None)
    event = read_json(os.path.join(folder, 'событие.json'))
    command = '%s history %s' % (CMD, ' '.join(map(arg, args)))
    pr, rules = site_and_rules(dict(kv, site=event['site']), command)
    now = S.now_local(kv, rules['tz'])
    if kv.get('ppr'):
        event['ppr_interval'] = kv['ppr']
        write_json(os.path.join(folder, 'событие.json'), event)
    src = S.find_sources(kv)
    h, F = logic.history(event, src, rules, pr, now)
    flagged, reason = event['safety']
    newly = bool(h['safety_extra']) and not flagged
    if h['safety_extra']:
        flagged = True
        reason = '; '.join(([reason] if event['safety'][0] else []) + h['safety_extra'])
    h['safety'] = [flagged, reason]
    h['figure_values'] = sorted(F.values())
    head = logic.header(event, h, F, (flagged, reason))
    h['header'] = head
    p = os.path.join(folder, 'разбор.md')
    mine = logic.SKELETON
    if os.path.exists(p):
        with open(p, encoding='utf-8') as f:
            _, old = logic.split(f.read())
        if old.strip():
            mine = old.lstrip('\n')
    write_text(p, head + '\n' + mine)
    write_json(os.path.join(folder, 'история.json'), h)
    F.write(os.path.join(folder, 'числа.csv'))
    if os.path.exists(os.path.join(folder, 'проверка.json')):
        os.remove(os.path.join(folder, 'проверка.json'))
    cit = ', '.join(h['citable']) or 'нет — каждая причина будет «догадкой»'
    tpl = '; '.join('«%s» (%s)' % (t['text'], ', '.join(t['tickets'])) for t in h['templates_shown']) or 'нет'
    todo = work(
        'Разбор начат: %s. Выше метки — часть программы, её не правь. Ниже метки допиши:\n'
        '1) «## Причины»: каждая причина — заголовок «### Причина N: название — уверенность: высокая, средняя или '
        'низкая» и четыре строки ровно в таком порядке: **Доводы за:**, **Доводы против:**, **Первая проверка:**, '
        '**Ожидаемый ремонт:**. Первая проверка — самая дешёвая и быстрая, которая отличит эту причину от следующей.\n'
        '2) Ссылайся только на эти заявки: %s. Шаблоны не цитируй: %s. Нет номера заявки — напиши «догадка».\n'
        '3) «## Предложение по ППР — черновик для планировщика»: что поменять в интервале или в работах ППР для '
        'этого узла.%s\n'
        'Числа — только из таблицы чисел разбора. Потом: %s check %s' % (
            show(p), cit, tpl, '' if event.get('ppr_interval') else ' Интервала не знаем — первой строкой раздела '
            'вопрос дословно: «%s»' % logic.ppr_question(event['asset_id']), CMD, event['case']))
    if newly:
        return answer(0, 'OK', say('%s\nБезопасность: угроза есть — %s. Работы только по наряду-допуску, после снятия '
                                   'энергии и вывешивания бирок.' % (logic.SAFETY_LINE, reason), todo))
    return answer(0, 'OK', todo)


def load_case(case):
    folder = case_dir(case)
    hp = os.path.join(folder, 'история.json')
    if not os.path.exists(hp):
        raise Refusal(10, 'NOHISTORY', work('Истории ещё нет: сначала %s history %s.' % (CMD, case)))
    p = os.path.join(folder, 'разбор.md')
    with open(p, encoding='utf-8') as f:
        text = f.read().replace('\r\n', '\n')
    return folder, read_json(os.path.join(folder, 'событие.json')), read_json(hp), p, text


def verify(event, h, p, text):
    head, mine = logic.split(text)
    want = logic.split(h['header'])[0]
    if head is None or [x.rstrip() for x in head.split('\n')] != [x.rstrip() for x in want.split('\n')]:
        raise Refusal(10, 'HEADER', work('Часть программы в %s изменена или потеряна (строка безопасности и запросы '
                                         'истории — первыми, как их написала программа). Запусти %s history %s — твоя '
                                         'часть ниже метки сохранится.' % (show(p), CMD, event['case'])))
    return logic.check_part(mine, h, event)


def cmd_check(args):
    _, pos = parse_kv(args)
    folder, event, h, p, text = load_case(pos[0] if pos else None)
    cands, errs = verify(event, h, p, text)
    if errs:
        return answer(10, 'CHECK', work('Разбор %s не прошёл проверку:\n%s\nИсправь свою часть и повтори %s check %s. '
                                        'Не больше трёх попыток; потом покажи этот список человеку.' % (
                                            show(p), '\n'.join('- ' + e for e in errs), CMD, event['case'])))
    write_json(os.path.join(folder, 'проверка.json'), {'digest': logic.digest(text), 'candidates': len(cands)})
    return answer(0, 'OK', work('Разбор %s прошёл проверку (причин: %d). Следующая команда: %s record %s' % (
        show(p), len(cands), CMD, event['case'])))


def cmd_record(args):
    kv, pos = parse_kv(args)
    folder, event, h, p, text = load_case(pos[0] if pos else None)
    command = '%s record %s' % (CMD, ' '.join(map(arg, args)))
    ok = os.path.join(folder, 'проверка.json')
    if not os.path.exists(ok) or read_json(ok).get('digest') != logic.digest(text):
        raise Refusal(10, 'NOCHECK', work('Разбор не проверен или изменён после проверки: сначала %s check %s.' % (
            CMD, event['case'])))
    tech = kv.get('technician') or 'pending'
    if tech not in TECH_WORDS:
        raise Refusal(11, 'USAGE', work('technician — pending (ждём наладчика), confirmed (наладчик подтвердил) или '
                                        'skipped (в отчёт без наладчика).'))
    kv['technician'] = tech
    if tech == 'confirmed':
        need(kv, 'cause', 'Что подтвердил наладчик у станка? Причина его словами.', command)
    pr, rules = site_and_rules(dict(kv, site=event['site']), command)
    now = S.now_local(kv, rules['tz'])
    if kv.get('ended'):
        s = parse_dt(event['started_at'])
        e, _ = parse_ts(kv['ended'], rules['tz'])
        if e is None or e < s or e > now + datetime.timedelta(minutes=5):
            raise Refusal(10, 'ASK', ask('Время пуска «%s» не читается, раньше остановки или ещё не наступило. Когда '
                                         'станок снова заработал?' % kv['ended'], 'ended', command))
        event['ended_at'] = e.astimezone(rules['tz']).isoformat()
        event['duration_minutes'] = minutes(s, e)
        write_json(os.path.join(folder, 'событие.json'), event)
    cands, errs = verify(event, h, p, text)
    if errs:
        raise Refusal(10, 'CHECK', work('Разбор не проходит проверку: %s check %s.' % (CMD, event['case'])))
    rec = logic.build_record(event['case'], event, h, cands, kv, rules)
    bad = logic.validate_record(rec)
    if bad:
        raise Refusal(14, 'SELFCHECK', say('Запись простоя не прошла проверку формы и не записана: %s. Покажите это тому, кто '
                                           'ведёт модуль.' % '; '.join(bad)))
    out_dir = ensure(records_dir())
    name = '%s.json' % event['case']
    other = logic.same_stoppage(rec, out_dir, name, rules)
    replaced = threat_note = None
    if other:
        words = (kv.get('supersede') or '').strip()
        # угроза прежней записи не пропадает молча: новый разбор без угрозы заменяет её только по прямому слову
        threat = None if rec['safety_flagged'] else logic.stoppage_threat(rec, out_dir, other, rules)
        question = ('В папке записей поломок уже есть запись этого станка в ту же смену тех же суток: %s. Утренний '
                    'отчёт считает это одной остановкой. Это та же остановка и новый разбор заменяет прежний? Прежняя '
                    'запись останется в папке с пометкой «заменено» и в отчёт не пойдёт. ' % other)
        if threat:
            question += ('В прежней записи отмечена угроза людям: %s. В новом разборе угрозы нет. Если остановка та же, '
                         'скажите про эту угрозу: «та же, угроза снята» или «та же, угроза остаётся». Если остановки '
                         'разные — «разные».' % threat)
        else:
            question += 'Ответьте «та же, заменить» или «разные».'
        if not words:
            raise Refusal(10, 'DOUBLE', ask(question, 'supersede', command))
        verdict = logic.supersede_answer(words, threat)
        if verdict == 'different':
            raise Refusal(10, 'DOUBLE', say(
                'Не заменяю: «%s» — не «та же, заменить». Запись не сделана: две действующие записи одной остановки (тот же '
                'станок, та же смена тех же суток) утренний отчёт свёл бы в одну строку и потерял бы одну причину. '
                'Прежняя запись — %s.' % (words, other)))
        if verdict is None:
            raise Refusal(10, 'DOUBLE', ask('«%s» — не ответ на этот вопрос. %s' % (words, question), 'supersede',
                                            command))
        if verdict == 'threat_stays':
            rec['safety_flagged'] = True
            rec['safety_reason'] = 'угроза из прежнего разбора остаётся (со слов человека «%s»): %s' % (words, threat)
            threat_note = 'Угроза из прежнего разбора перенесена в новую запись: %s.' % threat
        elif verdict == 'threat_cleared':
            rec['safety_reason'] = '%s; угроза прежнего разбора (%s) снята — со слов человека: «%s»' % (
                rec['safety_reason'], threat, words)
            threat_note = 'Угроза прежнего разбора записана снятой с ваших слов: «%s».' % words
        replaced = logic.supersede(rec, out_dir, other, rules)
    src = S.find_sources(kv)
    row, pair = logic.mes_pair(rec, src, rules, now)
    if row is not None and not rec['reason_code'] and row.get('reason'):
        rec['reason_code'] = row['reason']      # код причины предприятия как есть — из той же остановки в MES
        pair += ' Код причины — %s, из этой строки MES.' % row['reason']
    out = os.path.join(out_dir, name)
    write_json(out, rec)
    from bdlib import vid as V
    dok = V.slovami(*V.vypustit(V.razbor(event, h, text, rec), 'Разбор %s' % event['case']), chto='Разбор поломки')
    if tech == 'confirmed':
        cause = '%s — подтвердил наладчик' % V.prichina_slovami(rec['leading_cause'])
    else:
        cause = {'pending': '«%s» — предположение, наладчик ещё не смотрел',
                 'skipped': '«%s» — предположение, в отчёт без наладчика'}.get(tech, '«%s»') % rec['leading_cause']
    mins = 'простой %s мин' % rec['duration_minutes'] if rec['duration_minutes'] is not None else \
        'станок стоит, минуты простоя не считаем, пока он не заработает (это не ноль)'
    text_h = ('Простой записан для утреннего отчёта цеха. Причина: %s. %s. %s Разбор и запись — черновик: в ТОиР, MES '
              'и 1С ничего не записано.' % (cause, mins[:1].upper() + mins[1:],
                                            pair if pair.endswith('.') else pair + '.'))
    if replaced:
        text_h += ' Прежний разбор этой остановки (%s) помечен «заменено» и в отчёт не пойдёт.' % replaced
    if threat_note:
        text_h = threat_note + ' ' + text_h
    text_h += ' %s.' % dok
    # Строки безопасности — первыми и в этом тексте (экзамен 6.1 07.12: event … record модель прогоняет за один ход,
    # и первым человеку уходил текст record — без строки про наряд-допуск). Берутся из шапки разбора: verify выше
    # сверил её с частью программы.
    head = logic.split(text)[0].split('\n\n')[0].strip()
    text_h = head + '\n\n' + text_h
    then = work('Затем покажи человеку разбор целиком (%s).%s' % (show(p), (
        ' Цепочка ждёт наладчика у станка. Скажет человек, что подтвердилось, — запиши его слова в '
        '.backlog/vvod/cause.txt и запусти %s record %s technician=confirmed cause=@cause. Скажет «в отчёт как есть» '
        '— %s record %s technician=skipped. Станок заработал — добавь ended=@ended (время пуска словами человека).' % (
            CMD, event['case'], CMD, event['case'])) if tech == 'pending' else ' Больше ничего не делай.'))
    return answer(0, 'OK', say(text_h, then))


def cmd_fleet(args):
    kv, _ = parse_kv(args)
    command = '%s fleet %s' % (CMD, ' '.join(map(arg, args)))
    pr, rules = site_and_rules(kv, command)
    now = S.now_local(kv, rules['tz'])
    src = S.find_sources(kv)
    if not src.maintenance:
        raise Refusal(10, 'NOHISTORY', say(
            'Рейтинг худшего оборудования не построить: выгрузки ремонтов нет (%s). Журнал простоев описывает '
            'остановки, а не станки: он не видит поломок, пойманных до остановки. Нужна выгрузка заявок на ремонт из '
            'ТОиР: заявка, инвентарный номер, вид, открыта, закрыта, причина, что сделано.' % src.origin))
    for k in ('from', 'to'):
        if kv.get(k) and not re.match(r'^\d{4}-\d{2}-\d{2}$', kv[k]):
            raise Refusal(11, 'USAGE', work('%s= — дата ГГГГ-ММ-ДД.' % k))
    m, F = logic.fleet(src, rules, pr, now, kv.get('from'), kv.get('to'))
    if not m['rows']:
        raise Refusal(10, 'EMPTY', say('В окне %s событий нет — рейтинг пуст. Это не значит, что станки надёжны.' %
                                       m['period']))
    folder = ensure(os.path.join(data_dir(), 'худшее'))
    page = os.path.join(folder, 'рейтинг.md')
    write_text(page, logic.fleet_page(m, F))
    write_json(os.path.join(folder, 'рейтинг.json'), m)
    F.write(os.path.join(folder, 'числа.csv'))
    tops = [a for a in m['by_events'] if m['rows'][a]['rank_events'] == 1]
    mtops = [a for a in m['by_minutes'] if m['rows'][a]['rank_minutes'] == 1]
    parts = ['Худшее оборудование за %s.' % m['period']]
    if m['uncoded_share'] is not None and m['uncoded_share'] >= 0.2:
        parts.append('Причина не записана или «прочее» у %s %% событий — рейтинг по причинам ненадёжен.' %
                     fmt_num(m['uncoded_share'] * 100, 1))
    parts.append('По минутам первым — %s; по частоте — %s (событий: %d).' % (
        '%s (%s мин)' % (', '.join(mtops), fmt_num(m['rows'][mtops[0]]['minutes'], 1)) if mtops else
        'никто: доверенных минут нет', ', '.join(tops), m['rows'][tops[0]]['events']))
    if m['ongoing']:
        parts.append('Стоит сейчас, вне минут: %s.' % ', '.join(m['ongoing']))
    if m['no_history']:
        parts.append('Без истории ремонтов: %s — это не значит, что надёжны.' % ', '.join(m['no_history']))
    from bdlib import vid as V
    parts.append(V.slovami(*V.vypustit(V.reyting(m, F), 'Худшее оборудование %s' % m['to']),
                           chto='Рейтинг с таблицами') + '.')
    return answer(0, 'OK', say(' '.join(parts), work('Покажи человеку таблицы из %s как есть; своих чисел не '
                                                     'добавляй.' % show(page))))


def cmd_demo(args):
    from bdlib import uchebnoe
    own = os.path.join(data_dir(), 'выгрузки')
    if os.path.isdir(own) and os.listdir(own):
        raise Refusal(10, 'DEMO', say('В папке выгрузок поломки уже есть файлы (%s) — учебное предприятие кладётся '
                                      'только в пустую папку, чтобы не смешать его с вашими данными.' % show(own)))
    path, whose = S.profile_where()
    ex = uchebnoe.write(data_dir(), profile=None if os.path.exists(path) else path)
    return answer(0, 'OK', work(
        'Учебное предприятие положено: выгрузки — %s, профиль площадки — %s. Учебный прогон: запиши в .backlog/vvod/ '
        'started.txt «%s», symptom.txt «%s» и ответ человека на вопрос о безопасности в safety.txt, затем %s event '
        'asset=%s started=@started symptom=@symptom safety=@safety now=%s' % (
            show(ex), show(path), uchebnoe.EVENT['started'], uchebnoe.EVENT['symptom'], CMD, uchebnoe.EVENT['asset'],
            uchebnoe.NOW)))


COMMANDS = {'event': cmd_event, 'history': cmd_history, 'check': cmd_check, 'record': cmd_record, 'fleet': cmd_fleet,
            'profile': cmd_profile, 'demo': cmd_demo}


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    if not argv or argv[0] not in COMMANDS:
        return answer(11, 'USAGE', work('Команды: %s. Описание — в начале breakdown.py и в README модуля.' %
                                        ', '.join(COMMANDS)))
    try:
        return COMMANDS[argv[0]](argv[1:])
    except Refusal as e:
        return answer(e.code, e.word, e.text)
    except Exception as e:  # noqa: BLE001 — сбой строкой, а не трассой в чат
        return answer(14, 'CRASH', say('Программа разбора поломки остановилась на сбое (%s: %s). Ничего не записано. '
                                       'Покажите это сообщение тому, кто ведёт модуль.' % (type(e).__name__, e)))


if __name__ == '__main__':
    main()
    sys.exit(0)  # итог — в строке BD; так run.py не прячет ответ за кодом выхода
