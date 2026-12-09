# -*- coding: utf-8 -*-
"""Реестр качества: строка на акт (договор quality-register-record), реестр собирается заново из всех строк.

Каждая сторона пишет только свои поля и переносит чужие: акт не стирает поля 8D, разбор не стирает срок уведомления.
"""
import os
import re

from qualitylib import obshchee as o
from qualitylib.recurrence import SLOVA

POLYA_AKTA = ('record_key', 'ncr_ref', 'site', 'part_number', 'part_number_verbatim', 'lot_number',
              'lot_number_verbatim', 'found_at', 'qty_found', 'uom', 'requirement_cited', 'disposition_pending',
              'summary', 'customers', 'approval_state', 'containment_summary', 'escape_clock', 'escape_clock_unknown',
              'recurrence', 'prior_ncr_refs', 'previous_fix_held', 'closed_at', 'closed_by', 'first_recorded_at',
              'notified_at', 'notified_by')
POLYA_8D = ('eight_d_step', 'leading_cause', 'supplier_caused', 'effectiveness_check_due', 'effekt_ref')
OBSHCHIE = ('status', 'owner', 'due_date')
VERSIYA = 2   # договор quality-register-record: 2 — отметка «уведомление отправлено» (notified_at, notified_by)
MESTA = {'installed_at_customer': 'установлено у заказчика', 'at_customer': 'у заказчика',
         'in_transit': 'в пути', 'wip_at_machine': 'НЗП у станка', 'finished_goods': 'склад готовой продукции'}


def klyuch(akt):
    return '%s_%s' % (akt['site'], akt['ncr_ref'])


def put_stroki(k):
    """Файл строки — ключ строки; пробел и знаки, которым не место в имени файла, — «_» («Площадка Северная» —
    обычное имя площадки, а не ошибка ввода)."""
    imya = re.sub(r'[^\w.-]+', '_', k).strip('._')
    if not imya or len(imya) > 150:
        raise o.vhod('ключ строки реестра «%s» не годится для имени файла: пустой или длиннее 150 знаков — '
                     'сократи имя площадки в файле находки.' % k)
    return os.path.join(o.papka('реестр'), imya + '.json')


def prochitat(k):
    p = put_stroki(k)
    return o.chitat_json(p, 'строка реестра') if os.path.isfile(p) else None


def svodka_izolyacii(akt):
    mesta = akt.get('containment') or []
    est = set(m['location'] for m in mesta)
    neprov = sorted(set(MESTA[m['location']] for m in mesta if not m.get('checked')))
    t = '%d из 5 мест' % len(est & set(MESTA))
    return t + ('; не проверено: ' + ', '.join(neprov) if neprov else '; все проверены')


def status_akta(akt, prezhniy=None):
    if prezhniy == 'closed':
        return 'closed'
    if akt.get('requirement_not_locatable') or not akt.get('requirement_cited'):
        return 'blocked'
    if akt.get('approval_state') != 'approved':
        return 'awaiting_approval'
    return 'open'


def zapisat_iz_akta(akt):
    k = klyuch(akt)
    st = prochitat(k) or {}
    rc = akt.get('requirement_cited')
    mezhd = [r['ref'] for r in akt.get('related_records') or []]
    fix = None
    if akt.get('recurrence') == 'recurrence_prior_capa_failed':
        fix = False
    elif akt.get('recurrence') == 'recurrence_prior_capa_held':
        fix = True
    zakazchiki = []
    for m in akt.get('containment') or []:
        if m.get('customer') and m['customer'] not in zakazchiki and m['location'] in (
                'at_customer', 'installed_at_customer') and m.get('checked') and (m.get('qty') or 0) > 0:
            zakazchiki.append(m['customer'])
    otpr = akt.get('notification_sent') or {}
    nov = {
        'contract_version': VERSIYA, 'record_key': k, 'ncr_ref': akt['ncr_ref'], 'site': akt['site'],
        'part_number': akt['part_number'], 'part_number_verbatim': akt.get('part_number_verbatim'),
        'lot_number': akt.get('lot_number'), 'lot_number_verbatim': akt.get('lot_number_verbatim'),
        'found_at': akt['found_at'], 'qty_found': akt.get('qty_found'), 'uom': akt['uom'],
        'requirement_cited': ('%s, %s: %s %s' % (rc['document'], rc['locator'], rc['characteristic'],
                                                 rc['stated_value'])) if rc else None,
        'disposition_pending': akt.get('disposition_pending', True),
        'summary': akt['condition_found'].split('\n')[0][:200], 'customers': zakazchiki,
        'approval_state': akt.get('approval_state', 'draft'), 'containment_summary': svodka_izolyacii(akt),
        'escape_clock': akt.get('notification_deadline'),
        'escape_clock_unknown': bool(akt.get('escape_clock_unknown')),
        'notified_at': otpr.get('at'), 'notified_by': otpr.get('by'),
        'recurrence': akt.get('recurrence'), 'prior_ncr_refs': mezhd, 'previous_fix_held': fix,
        'closed_at': st.get('closed_at'), 'closed_by': st.get('closed_by'),
        'first_recorded_at': st.get('first_recorded_at') or o.iso(o.seychas()),
    }
    for p in POLYA_8D:
        nov[p] = st.get(p)
    nov['owner'] = st.get('owner')
    nov['status'] = status_akta(akt, st.get('status'))
    srok_uv = (akt.get('notification_deadline') or '')[:10]
    if otpr.get('at'):   # уведомление ушло — его день больше не срок; другой срок (8D от заказчика) остаётся
        nov['due_date'] = st.get('due_date') if st.get('due_date') and st.get('due_date') != srok_uv else None
    else:
        nov['due_date'] = srok_uv or st.get('due_date')
    nov['last_written_by'] = 'ncr'
    nov['last_written_at'] = o.iso(o.seychas())
    o.pisat_json(put_stroki(k), nov)
    sobrat()
    return nov


def zapisat_iz_8d(akt, polya):
    k = klyuch(akt)
    st = prochitat(k)
    if st is None:
        st = zapisat_iz_akta(akt)
    for p, v in polya.items():
        if p in POLYA_8D:
            st[p] = v
    st['contract_version'] = VERSIYA
    st.setdefault('notified_at', None)
    st.setdefault('notified_by', None)
    st['last_written_by'] = 'capa'
    st['last_written_at'] = o.iso(o.seychas())
    o.pisat_json(put_stroki(k), st)
    sobrat()
    return st


def zakryt(akt, kto):
    k = klyuch(akt)
    st = prochitat(k)
    if st is None:
        raise o.vhod('строки реестра по акту %s нет — сначала запиши акт (ncr write).' % akt['ncr_ref'])
    st['status'] = 'closed'
    st['closed_at'] = o.iso(o.seychas())
    st['closed_by'] = kto
    st['last_written_by'] = 'ncr'
    st['last_written_at'] = o.iso(o.seychas())
    o.pisat_json(put_stroki(k), st)
    sobrat()
    return st


def _yacheyka_istorii(s):
    if s.get('previous_fix_held') is True:
        return 'прежняя мера удержалась'
    if s.get('previous_fix_held') is False:
        return 'прежняя мера НЕ удержалась'
    if s.get('recurrence') == 'no_searchable_history':
        return 'история не найдена'
    return 'прежней меры нет'


def sobrat():
    """РЕЕСТР.md из всех строк: сначала сроки уведомлений (неизвестные — вверху), закрытые — отдельно."""
    papka = o.papka('реестр')
    stroki = []
    for f in sorted(os.listdir(papka)):
        if f.endswith('.json'):
            try:
                stroki.append(o.chitat_json(os.path.join(papka, f), 'строка реестра'))
            except o.Otkaz:
                continue
    if not stroki:
        return None
    s_daty = min(s.get('first_recorded_at') or '9999' for s in stroki)[:10]
    otkr = [s for s in stroki if s.get('status') != 'closed']
    zakr = [s for s in stroki if s.get('status') == 'closed']
    otkr.sort(key=lambda s: (2 if s.get('notified_at') else 0 if s.get('escape_clock_unknown') else
                             (1 if s.get('escape_clock') else 2),
                             s.get('escape_clock') or '', s.get('ncr_ref')))
    zhdut = sum(1 for s in otkr if s.get('status') == 'awaiting_approval')
    stoyat = sum(1 for s in otkr if s.get('status') == 'blocked')
    t = ['# Реестр качества', '',
         'Здесь только акты, прошедшие через набор, с %s. Это не вся система качества предприятия. Реестр '
         'внутренний: в нём имена заказчиков и сроки уведомлений.' % s_daty, '',
         'Открыто: %d (из них стоят без требования: %d). Ждут подтверждения: %d. Закрыто: %d.' % (
             len(otkr) - zhdut, stoyat, zhdut, len(zakr)), '',
         '| Акт | Состояние | Срок уведомления | Деталь, партия | Что нашли | Изоляция | Повтор | Прежняя мера | 8D | '
         'Ответственный | Срок |', '|---|---|---|---|---|---|---|---|---|---|---|']
    imena_st = {'blocked': 'стоит: нет требования', 'awaiting_approval': 'ждёт подтверждения', 'open': 'открыт',
                'closed': 'закрыт'}
    for s in otkr:
        srok = 'окно неизвестно' if s.get('escape_clock_unknown') else (o.kratko(s['escape_clock'])
                                                                       if s.get('escape_clock') else '—')
        if s.get('notified_at'):
            srok = 'уведомлено %s, %s' % (o.kratko(s['notified_at']), s.get('notified_by') or 'кто — не записано')
        t.append('| %s | %s | %s | %s, %s | %s | %s | %s | %s | %s | %s | %s |' % (
            s['ncr_ref'], imena_st.get(s.get('status'), s.get('status')), srok, s['part_number'],
            s.get('lot_number') or 'партии нет', s.get('summary'), s.get('containment_summary'),
            SLOVA.get(s.get('recurrence'), '—').split(':')[0], _yacheyka_istorii(s), s.get('eight_d_step') or 'не разбиралось',
            s.get('owner') or 'не назначен', s.get('due_date') or 'срока нет'))
    if zakr:
        t += ['', '## Закрытые', '', '| Акт | Закрыт | Кто закрыл |', '|---|---|---|']
        for s in zakr:
            t.append('| %s | %s | %s |' % (s['ncr_ref'], o.kratko(s.get('closed_at')), s.get('closed_by')))
    put = os.path.join(o.papka(), 'РЕЕСТР.md')
    o.pisat_tekst(put, '\n'.join(t))
    return put
