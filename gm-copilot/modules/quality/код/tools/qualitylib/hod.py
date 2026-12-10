# -*- coding: utf-8 -*-
"""Ход цепочки «акт → 8D»: где стоим, что дальше, слова человека на точках подтверждения, закрытие в реестре.

Шаги: 1 находка → 2 акт (требование, круг, пять мест, выход к заказчику) → 3 поиск повтора (при записи, до точки 1)
→ ТОЧКА 1 → 4 шкала времени → 5 карта, группировка, ремонты, кандидаты → 6 8D (и отметка «вина поставщика») → 7 пакет для
заказчика → ТОЧКА 2.
"""
import datetime
import os
import re

from qualitylib import akt as A
from qualitylib import capa as K
from qualitylib import obshchee as o, reestr, vorota

TOCHKI = ('Точки подтверждения цепочки «акт → 8D»: 1 — после шага 2: находка, требование, количество под '
          'подозрением, изоляция; 2 — после шага 7: разница между внутренним 8D и пакетом для заказчика.')
STOIT_TREBOVANIE = ('цепочка стоит на шаге 2: требование не найдено. Найдётся — пришлите его, акт запишется и '
                    'подтвердится заново')


def dlya_modeli(akt):
    """Команда, которую человеку не показывают: она нужна модели, когда цепочка стоит."""
    if reestr.status_akta(akt) == 'blocked':
        return o.rabota('Найдётся требование — %s, затем %s.' % (
            o.kom('ncr requirement', akt['ncr_ref'], '-'), o.kom('ncr write', akt['ncr_ref'])))
    return ''


def sleduyushchee(akt):
    """(команда-строка, пояснение) следующего шага или (None, почему стоим)."""
    ref = akt['ncr_ref']
    ch = akt['chain']
    done = akt.get('done', {})
    for k, kom, chto in A.SHAGI_AKTA:
        if not done.get(k):
            return o.kom(kom, ref, '<файл|нет>' if k == 'history' else '-'), 'шаг 2 — %s' % chto
    if not done.get('write'):
        return o.kom('ncr write', ref), 'записать акт'
    if reestr.status_akta(akt) == 'blocked':
        return None, STOIT_TREBOVANIE
    if ch.get('gate') or ch.get('pending_gate'):
        return o.kom('next', ref), 'ждём подтверждения — %s' % vorota.IMENA[(ch.get('gate') or ch.get('pending_gate'))['name']]
    if 1 not in ch['gates_passed']:
        return o.kom('ncr write', ref), 'акт изменился — записать заново и подтвердить'
    c = K.zagruzit(ref)
    cd = c.get('done', {})
    for k, kom, arg, chto in (('timeline', 'capa timeline', '-', 'шаг 4 — шкала времени'),
                              ('spc', 'capa spc', '<выгрузка ОТК>', 'шаг 5 — контрольная карта'),
                              ('cluster', 'capa cluster', '<выгрузка ОТК>', 'шаг 5 — группировка отказов'),
                              ('maint', 'capa maint', '<выгрузка ремонтов|нет>', 'шаг 5 — ремонты'),
                              ('candidates', 'capa candidates', '-', 'шаг 5 — кандидаты'),
                              ('8d', 'capa 8d', '-', 'шаг 6 — 8D')):
        if not cd.get(k):
            return o.kom(kom, ref, arg), chto
    kand = c['candidates']['list']
    lider = [k for k in kand if k['rank'] == kand[0]['rank']]
    if len(lider) == 1 and lider[0].get('material') and not c.get('flag'):
        return o.kom('capa flag', ref, '-'), 'шаг 6 — отметка «вина поставщика»'
    if not cd.get('redact'):
        return o.kom('capa redact', ref), 'шаг 7 — пакет для заказчика'
    if 2 not in ch['gates_passed']:
        return o.kom('capa redact', ref), 'пакет изменился — собрать заново и утвердить разницу'
    return None, 'цепочка дошла до конца: точка 2 пройдена, пакет для заказчика утверждён'


def gde(akt):
    ch = akt['chain']
    proshli = ', '.join('точка %d' % g for g in sorted(ch['gates_passed'])) or 'ни одной'
    stoim = ch.get('waiting_on')
    return 'Акт %s. Шаг цепочки: %d. %s Пройдено: %s.' % (
        akt['ncr_ref'], ch.get('step', 2), ('Стоим: %s.' % stoim) if stoim else 'Не стоим ни у одной точки.',
        proshli)


def status(argv):
    if not argv:
        akty = A.vse_akty()
        if not akty:
            return 0, 'OK', o.skazhi('Актов ещё нет. Первый — с находки: что нашли, против какого требования.')
        t = [gde(a) for a in akty]
        return 0, 'OK', o.skazhi('\n'.join(t) + '\n' + TOCHKI)
    akt = A.zagruzit(argv[0])
    kom, chto = sleduyushchee(akt)
    t = gde(akt) + '\n' + TOCHKI + '\n' + ('Дальше: %s.' % chto if kom else o.zaglavnaya(chto) + '.')
    return 0, 'OK', o.skazhi(t, ('Затем выполни: %s\n' % kom) if kom else dlya_modeli(akt))


def next_(argv):
    if not argv:
        raise o.Otkaz(11, 'USAGE', o.ne_proshla('нужно: next <акт>.', o.kom('status') + ' — список актов.'))
    akt = A.zagruzit(argv[0])
    ch = akt['chain']
    if ch.get('gate'):
        return 0, 'vopros', vorota.vopros(akt, 'Повторяю вопрос.')
    pg = ch.get('pending_gate')
    if pg:
        if pg['name'] == 'gate1':
            if reestr.status_akta(akt) == 'blocked':
                raise o.vhod('требование не найдено — точка 1 не открывается. %s' % o.kom(
                    'ncr requirement', akt['ncr_ref'], '-'))
            punkty = A.punkty_tochki_1(akt)
        else:
            punkty = [tuple(p) for p in pg['items']]
        ch['pending_gate'] = None
        v = vorota.otkryt(akt, pg['name'], punkty)
        A.sohranit(akt)
        return 0, 'vopros', v
    kom, chto = sleduyushchee(akt)
    if not kom:
        return 0, 'OK', o.skazhi(chto[0].upper() + chto[1:] + '.', dlya_modeli(akt))
    return 0, 'OK', o.rabota('Дальше: %s. Команда: %s.' % (chto, kom))


def answer(argv):
    if len(argv) < 2:
        raise o.Otkaz(11, 'USAGE', o.ne_proshla('нужно: answer <акт> otvet=- — ответ человека стандартным вводом.',
                                                ''))
    akt = A.zagruzit(argv[0])
    klyuch = o.klyuch_otveta(argv[1:], akt['ncr_ref'])
    g = akt['chain'].get('gate')
    if not g:
        raise o.vhod('по акту %s сейчас ничего не спрошено — ответ не к чему приложить. Где стоим: %s.' % (
            akt['ncr_ref'], o.kom('status', akt['ncr_ref'])))
    slova = o.slova_iz_fayla(klyuch, akt['ncr_ref'])
    imya = g['name']
    ishod, znach = vorota.otvet(akt, slova)
    ref = akt['ncr_ref']
    if ishod == 'dalshe':
        A.sohranit(akt)
        return 0, 'vopros', znach
    if ishod in ('zamechanie', 'otkloneno'):
        if ishod == 'otkloneno':
            if imya == 'gate1':
                akt['approval_state'] = 'rejected'
            elif imya in ('gate2', 'flag'):
                c = K.zagruzit(ref)
                (c['pack'] if imya == 'gate2' else c['flag'])['approval_state'] = 'rejected'
                K.sohranit(c)
        akt['chain']['waiting_on'] = 'поправка после замечания'
        A.sohranit(akt)
        punkt = akt['chain']['remarks'][-1]['item']
        if imya == 'gate1':
            komanda = {'находка': o.kom('ncr new', '--popravka', '-'),
                       'требование': o.kom('ncr requirement', ref, '-'),
                       'количество под подозрением': o.kom('ncr scope', ref, '-'),
                       'изоляция': o.kom('ncr locate', ref, '-')}.get(punkt, o.kom('status', ref))
            popr = 'Поправь пункт «%s» по словам человека: %s, затем %s — подтверждение начнётся заново.' % (
                punkt, komanda, o.kom('ncr write', ref))
        elif imya == 'gate2':
            popr = ('Поправь по словам человека: просьбы убрать — файлом в %s; поправки 8D — %s. Повтор убрать '
                    'нельзя.' % (o.kom('capa redact', ref, '-'), o.kom('capa 8d', ref, '-')))
        elif imya == 'flag':
            popr = 'Поправь отметку по словам человека: %s.' % o.kom('capa flag', ref, '-')
        else:
            popr = 'Акт остаётся открытым в реестре.'
        return 0, 'OK', o.skazhi('Записал ваши слова: «%s». %s не пройдена — %s.' % (
            znach, vorota.IMENA[imya][0].upper() + vorota.IMENA[imya][1:],
            'отклонено' if ishod == 'otkloneno' else 'это замечание, а не подтверждение'),
            o.rabota(popr) if imya != 'close' else '')
    kto = znach
    seychas = o.iso(o.seychas_v(akt))
    akt['chain'].setdefault('passed_log', []).append({'gate': imya, 'by': kto, 'at': seychas,
                                                      'confirmed': g['confirmed']})
    akt['chain']['gate'] = None
    akt['chain']['paused_at_step'] = akt['chain']['waiting_on'] = None
    if imya == 'gate1':
        akt['approval_state'] = 'approved'
        akt['approved_by'], akt['approved_at'] = kto, seychas
        akt['chain']['gates_passed'] = sorted(set(akt['chain']['gates_passed'] + [1]))
        akt['chain']['step'] = max(akt['chain'].get('step', 2), 3)
        A.sohranit(akt)
        reestr.zapisat_iz_akta(akt)
        o.pisat_tekst(os.path.join(A.papka_dokumentov(ref), 'акт.md'), A.dokument_akta(akt))
        from qualitylib import vid as V
        V.vypustit(V.akt_doc(akt), 'Акт %s' % ref, ('html', 'pdf'))
        return 0, 'OK', o.skazhi('Точка 1 пройдена: акт %s подтверждён — %s. Дальше — разбор причин.' % (ref, kto),
                                 o.rabota('Дальше — шаг 4, шкала времени: источники, их пояса, опорное событие в двух '
                                          'системах. Образец: %s. Затем: %s.' % (
                                              o.kom('example timeline'), o.kom('capa timeline', ref, '-'))))
    c = K.zagruzit(ref)
    if imya == 'gate2':
        c['pack'].update({'approval_state': 'approved', 'approved_by': kto, 'approved_at': seychas})
        K.sohranit(c)
        akt['chain']['gates_passed'] = sorted(set(akt['chain']['gates_passed'] + [2]))
        A.sohranit(akt)
        vypusk = K.vypustit_paket(akt, c)
        return 0, 'OK', o.skazhi('Точка 2 пройдена: разница утверждена — %s. %s. Отправляете вы '
                                 'сами; программа ничего не отправляла. D6 и D8 заполняются, когда сделают, с вашей '
                                 'подписью.' % (kto, o.zaglavnaya(vypusk)))
    if imya == 'flag':
        c['flag'].update({'approval_state': 'approved', 'approved_by': kto, 'approved_at': seychas})
        o.pisat_json(c['flag_file'], c['flag'])
        K.sohranit(c)
        A.sohranit(akt)
        dalshe = ('Запрос другим поставщикам готовит закупка: модуль «Запрос поставщикам» заводит его по файлу отметки '
                  '%s.' % c['flag_file']) if kto != 'не назвал' else (
            'Подтверждение без имени: закупка по такой отметке действовать не будет — ей нужно имя того, кто '
            'подтвердил.')
        return 0, 'OK', o.skazhi('Отметка «вина поставщика» подтверждена — %s. %s Программа ничего не отправляла.' % (
            kto, dalshe),
                                 o.rabota('Дальше — пакет для заказчика: %s.' % o.kom('capa redact', ref)))
    reestr.zakryt(akt, kto)
    A.sohranit(akt)
    return 0, 'OK', o.skazhi('Акт %s закрыт в реестре набора — %s. В системе качества предприятия его закрывает '
                             'владелец.' % (ref, kto))


NE_OTPRAVIL = re.compile(r'^\s*(?:нет|не\s|ещё не|еще не|пока не)', re.I)


def notified(argv):
    """Уведомление заказчику отправлено — со слов человека: его слова стандартным вводом (words=-), имя — как он его
    назвал (by="Фамилия Имя"), время — названное или «сейчас». Прежние ключи файлов (words=@slova by=@kto)
    программа понимает. Программа ничего не отправляет: она записывает, что отправил человек, — и шаг «уведомить
    заказчика» закрывается."""
    kv = {}
    for a in argv[1:]:
        k, _, v = a.partition('=')
        kv[k] = v
    slova_ok = kv.get('words', '') == '-' or kv.get('words', '').startswith('@')
    if not argv or set(kv) - {'words', 'by', 'at'} or not slova_ok or not kv.get('by', '').strip() or \
            kv.get('by') == '-':
        raise o.Otkaz(11, 'USAGE', o.ne_proshla(
            'нужно: ncr notified <акт> words=- by="<фамилия и имя>" [at=<время отправки>].',
            'Слова человека об отправке — дословно стандартным вводом: %s; имя — как он его назвал.' % o.kak_vvod(
                o.kom('ncr notified', argv[0] if argv else '<акт>', 'words=-', 'by=<фамилия и имя>'),
                o.METKA_OTVETA, 'его слова')))
    akt = A.zagruzit(argv[0])
    ref = akt['ncr_ref']
    if not reestr.prochitat(reestr.klyuch(akt)):
        raise o.vhod('акт %s ещё не записан — сначала %s.' % (ref, o.kom('ncr write', ref)))
    if not (akt.get('notification_drafted') or akt.get('escape_clock_unknown')):
        raise o.vhod('по акту %s уведомление заказчику не нужно: детали до заказчика не дошли по проверенным '
                     'данным. Отмечать нечего.' % ref)
    slova = o.slova_iz_fayla('-' if kv['words'] == '-' else kv['words'][1:], ref)
    kto = o.imya_cheloveka(o.slova_iz_fayla(kv['by'][1:], ref) if kv['by'].startswith('@') else
                           kv['by'].strip('"«»').strip())
    if not slova or o.DALSHE.match(slova) or o.NEYASNO.match(slova) or NE_OTPRAVIL.match(slova):
        raise o.vhod('«%s» — не слова об отправленном уведомлении. Спроси человека: «Уведомление заказчику по акту '
                     '%s отправлено? Когда?» Его ответ — стандартным вводом, затем команда снова.' % (slova, ref))
    if not kto:
        raise o.vhod('нет имени того, кто отправил: фамилия и имя (или фамилия с инициалами) со слов человека — '
                     'by="<фамилия и имя>". Имя из учётной записи не бери.')
    sejchas = o.seychas_v(akt)
    kogda = o.vremya(kv['at'], 'at') if kv.get('at') else sejchas
    if kogda > sejchas + datetime.timedelta(minutes=5):
        raise o.vhod('время отправки %s ещё не наступило. Спроси человека, когда уведомление ушло.' % o.kratko(kogda))
    akt['notification_sent'] = {'at': o.iso(kogda), 'by': kto, 'words': slova, 'recorded_at': o.iso(sejchas)}
    A.sohranit(akt)
    reestr.zapisat_iz_akta(akt)
    srok = akt.get('notification_deadline')
    pozdno = srok and kogda > datetime.datetime.fromisoformat(srok)
    return 0, 'OK', o.skazhi('Записал: уведомление заказчику по акту %s отправлено %s — %s%s. Программа ничего не '
                             'отправляла.' % (ref, o.kratko(kogda), kto, (', позже срока (%s)' % o.kratko(srok))
                                              if pozdno else ''))


def close(argv):
    if not argv:
        raise o.Otkaz(11, 'USAGE', o.ne_proshla('нужно: ncr close <акт>.', ''))
    akt = A.zagruzit(argv[0])
    if not reestr.prochitat(reestr.klyuch(akt)):
        raise o.vhod('строки реестра по акту %s нет — закрывать нечего. Сначала %s.' % (
            akt['ncr_ref'], o.kom('ncr write', akt['ncr_ref'])))
    if akt['chain'].get('gate'):
        raise o.vhod('по акту открыт вопрос (%s) — сначала ответ на него: %s.' % (
            vorota.IMENA[akt['chain']['gate']['name']], o.kom('next', akt['ncr_ref'])))
    v = vorota.otkryt(akt, 'close', [('закрытие', 'Закрыть акт %s в реестре набора. Это решение человека; в системе '
                                                  'качества предприятия акт закрывает его владелец.' % akt['ncr_ref'])])
    A.sohranit(akt)
    return 0, 'vopros', v
