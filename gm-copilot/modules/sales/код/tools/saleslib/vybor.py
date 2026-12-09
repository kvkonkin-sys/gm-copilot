# -*- coding: utf-8 -*-
"""Сторонняя операция по выбору закупщика — договор `supplier-bid` (пишет модуль «Запрос поставщикам»).

Читаются записи выбора `выбор.json` событий закупки, заведённых от КП (`triggered_by.kind = quote`, `inquiry_ref` —
номер запроса, `line_no` — позиция, `operation` — операция). Из записи — цена выбранного разрыва; из предложения того
же `bid_ref` (та же папка события) — дата получения и минимальная партия. Правила чтения — в договоре:
количество КП не совпало с разрывом — пробел, между разрывами не интерполировать; минимальная партия больше
количества — пометка; цена просрочена к дате КП — цены нет; `no_award` и `rebid` — строки нет, событие открыто;
событие без записи выбора — «выбор не сделан», цена берётся из документов закупки, как без события."""
import json
import os
import re

from saleslib.common import date, fmt, norm_key

PAPKI = (os.path.join('База-знаний-продукта', '_Моды', 'supply'), '.supply')
ISTOCHNIK = 'выбор закупщика'


def _json(p):
    try:
        with open(p, encoding='utf-8-sig') as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def sobytiya(ref):
    """События закупки от КП `ref`: [{'event': номер, 'folder': папка, 'trigger': triggered_by, 'choice': запись
    выбора или None}]. Папки данных модуля закупки — в рабочей папке, как у всех модулей."""
    out = []
    for koren in PAPKI:
        if not os.path.isdir(koren):
            continue
        for ev in sorted(os.listdir(koren)):
            P = os.path.join(koren, ev)
            z = _json(os.path.join(P, 'zapros.json')) if os.path.isdir(P) else None
            t = (z or {}).get('triggered_by') or {}
            if t.get('kind') != 'quote' or norm_key(t.get('inquiry_ref')) != norm_key(ref):
                continue
            out.append({'event': ev, 'folder': P, 'trigger': t, 'choice': _json(os.path.join(P, 'выбор.json'))})
    return out


def _predlozhenie(P, bid_ref):
    for fn in sorted(os.listdir(P)):
        if fn.startswith('предложение-') and fn.endswith('.json'):
            b = _json(os.path.join(P, fn))
            if b and b.get('bid_ref') == bid_ref:
                return b
    return None


def _ta_operaciya(t, line_no, op):
    if t.get('line_no') is not None and str(t.get('line_no')) != str(line_no):
        return False
    return norm_key(t.get('operation')) in (norm_key(op.get('description')), norm_key(op.get('op')))


def _rabochie_dni(s):
    m = re.search(r'(\d+)\s*(?:рабоч|р\.\s*д)', str(s or ''), re.I)
    return int(m.group(1)) if m else None


def cena(events, line_no, op, q, today):
    """Цена сторонней операции по записи выбора. → (строка `outside[]` или None, почему нет цены или None, пометки).
    (None, None, пометки) — события с выбором нет: цену берут из документов закупки."""
    notes = []
    mine = [e for e in events or [] if _ta_operaciya(e['trigger'], line_no, op)]
    for e in mine:
        if not e['choice']:
            notes.append('по закупке %s выбор поставщика не сделан — цена из документов закупки' % e['event'])
    done = [e for e in mine if e['choice']]
    if not done:
        return None, None, notes
    e = max(done, key=lambda x: x['choice'].get('decided_at') or '')
    ch = e['choice']
    if ch.get('decision') in ('no_award', 'rebid') or not ch.get('awarded'):
        return None, ('сторонняя операция %s «%s»: по закупке %s решено «%s» (%s, %s) — цены нет, событие открыто' % (
            op['op'], op['description'], e['event'], {'no_award': 'никого', 'rebid': 'запросить заново'}.get(
                ch.get('decision'), ch.get('decision')), ch.get('decided_by'), str(ch.get('decided_at'))[:10])), notes
    for a in ch['awarded']:
        br = next((x for x in a.get('breaks') or [] if x.get('quantity') == q), None)
        if br:
            break
    else:
        est = sorted({x.get('quantity') for a in ch['awarded'] for x in a.get('breaks') or []})
        return None, ('сторонняя операция %s: у выбранного по закупке %s поставщика нет цены на %s шт (ступени цены: %s) — '
                      'между ступенями цену не угадываю' % (op['op'], e['event'], fmt(q),
                                                          ', '.join(fmt(x) for x in est))), notes
    if br.get('unit_price') is None:
        return None, 'сторонняя операция %s: в выбранном предложении цена на %s шт не за единицу («%s»)' % (
            op['op'], fmt(q), br.get('as_quoted')), notes
    if br.get('currency') != 'RUB':
        return None, 'сторонняя операция %s: цена поставщика в %s — калькуляция в рублях, пересчёт не делаю' % (
            op['op'], br.get('currency') or 'неизвестной валюте'), notes
    do = date(a.get('validity_until'))
    if do and do < today:
        return None, 'сторонняя операция %s: цена %s действовала до %s — просрочена к дате КП' % (
            op['op'], a.get('supplier_name'), do.isoformat()), notes
    if not do:
        notes.append('срок действия цены %s не указан' % a.get('supplier_name'))
    bid = _predlozhenie(e['folder'], a.get('bid_ref')) or {}
    if bid.get('moq') is not None and bid['moq'] > q:
        notes.append('минимальная партия %s — %s %s, больше количества %s шт' % (
            a.get('supplier_name'), fmt(bid['moq']), bid.get('moq_uom') or '', fmt(q)))
    tooling = a.get('tooling_price')
    if tooling is None:
        notes.append('оснастка у %s не указана — в цене не учтена' % a.get('supplier_name'))
    elif tooling:
        notes.append('оснастка %s — %s ₽ разово, в этой партии' % (a.get('supplier_name'), fmt(tooling)))
    received = bid.get('received_at') or 'дата получения не указана'
    line = {'op': op['op'], 'price': br['unit_price'], 'supplier': a.get('supplier_name'),
            'lead': _rabochie_dni(a.get('lead_time_production')), 'tooling_rub': tooling or 0,
            'doc': '%s по закупке %s: %s, ИНН %s, %s, получено %s; решение — %s, %s; НДС поставщика: %s' % (
                ISTOCHNIK, e['event'], a.get('bid_ref'), a.get('supplier_inn'), br.get('as_quoted'), received,
                ch.get('decided_by'), str(ch.get('decided_at'))[:10], br.get('vat_status') or 'не указан'),
            'source': ISTOCHNIK, 'event_ref': e['event'], 'bid_ref': a.get('bid_ref'),
            'supplier_inn': a.get('supplier_inn'), 'received_at': bid.get('received_at'),
            'decided_by': ch.get('decided_by'), 'decided_at': ch.get('decided_at'), 'vat_status': br.get('vat_status')}
    return line, None, notes


def imena(events):
    """Имена поставщиков из записей выбора — в КП заказчику не попадают."""
    return sorted({a.get('supplier_name') for e in events or [] if e['choice']
                   for a in e['choice'].get('awarded') or [] if a.get('supplier_name')})
