# -*- coding: utf-8 -*-
"""Наружная проверка КП: читается только блок «КП ЗАКАЗЧИКУ — МОЖНО ОТПРАВЛЯТЬ». Отказ, если в нём внутреннее:
часы и нормы, себестоимость и её статьи, ставки и числа «ставка × часы», прибыль и правило цены, другие заказчики
и поставщики; нет строки редакции; бюджетная оценка без своего заголовка. И если цена или сумма КП не та, что
в калькуляции этой редакции: каждая строка таблицы цен сверяется с разрывом количества, рубли в тексте — с числами
калькуляции. Свои цены и суммы КП и номера вопросов, позиций, пунктов с внутренними числами не сравниваются;
внутреннее число узнаётся с той точностью, с какой оно написано в КП («355» — это 354,91 округлённое, «355,76» — нет)."""
import re

from saleslib.common import num, norm_key, fmt, rub
from saleslib.documents import KP_OPEN, END

WORDS = [
    ('прибыль и правило цены', r'марж|наценк|рентабельн|прибыл|по умолчанию|правил[оау]\b|скидк\w* для'),
    ('себестоимость и её статьи', r'себестоим|накладн|зарплат|\bОПР\b|\bОХР\b|ставк\w* труда|машино-?час'),
    ('часы и нормы', r'нормо-?час|трудо[её]мк|техпроцесс|норматив|ступен|расхожден|\bТпз\b|\bТшт\b|наладк'),
    ('идеи удешевления', r'удешевл'),
]
RX_HOURS = re.compile(r'\d+(?:[.,]\d+)?\s*(?:ч\b|час|мин\b|минут|н\.?\s?/?ч\b)', re.I)
# число-деньги: не часть даты, номера или обозначения; за ним не единица количества; точка в конце фразы — не помеха
RX_MONEY = re.compile(r'(?<![\w.,/-])(\d{1,3}(?:[  ]\d{3})+(?:,\d+)?|\d+(?:,\d+)?)(?![\w,/-]|\.\w|\s*(?:шт|мм|кг|м\b|%|дн|'
                      r'календ|раб|г\.|год))')
RX_PCT = re.compile(r'(?<![\w.,])(\d+(?:,\d+)?)\s*%')
ORG = re.compile(r'\b(?:ООО|ОАО|ЗАО|ПАО|АО|ИП|ФГУП|МУП)\b', re.I)
RX_POS = re.compile(r'^Позиция\s+(\d+)\.')
RX_ROW = re.compile(r'^\|\s*(\d[\d  ]*(?:,\d+)?)\s+([^|]*?)\s*\|(.*)\|\s*$')
RX_RUB = re.compile(r'(?<![\w.,/-])(\d{1,3}(?:[  ]\d{3})+(?:,\d+)?|\d+(?:,\d+)?)\s*(?:₽|руб)', re.I)
# номер вопроса, позиции, редакции, пункта — не деньги: «вопрос 2», «вопросы 1, 2 и 3», «п. 4», «№ 7»
RX_ORDINAL = re.compile(r'(?:позици|редакци|изменени|вопрос|пункт)\w*\s*(?:№\s*)?(?:\d+\s*(?:,|и)\s*)*$|№\s*$|'
                        r'\bп\.\s*$', re.I)
CELLS = (('price_unit_rub', 'цена за единицу'), ('price_total_rub', 'сумма без НДС'), ('vat_rub', 'НДС'),
         ('total_with_vat_rub', 'сумма с НДС'))


def _flat(s):
    return re.sub(r'[\s  ]', '', str(s))


def _same(raw, v, iv):
    """Внутреннее число iv записано в КП как raw (v — его значение) с точностью записи."""
    d = len(raw.split(',')[1]) if ',' in raw else 0
    return abs(round(iv, d) - v) < 0.5 * 10 ** -d


def own_figures(rev):
    """Цены и суммы калькуляции, как они печатаются в КП."""
    out = set()
    for ln in rev['lines']:
        for b in ln.get('breaks') or []:
            for k, _ in CELLS:
                if b.get(k) is not None:
                    out.add(_flat(rub(b[k])))
    return out


def prices(body, rev):
    """Цены и суммы КП против калькуляции этой редакции → находки."""
    found = []
    by_line = {ln['line_no']: {b['qty']: b for b in ln.get('breaks') or []} for ln in rev['lines']}
    seen, line = set(), None
    own = own_figures(rev)
    for s in body.splitlines():
        s = s.strip()
        m = RX_POS.match(s)
        if m:
            line = int(m.group(1))
            continue
        m = RX_ROW.match(s)
        if not m:
            for r in RX_RUB.finditer(s):
                if _flat(r.group(1)) not in own:
                    found.append('сумма «%s» в тексте КП не из калькуляции' % r.group(0).strip())
            continue
        qty = num(m.group(1))
        where = 'позиция %s, %s %s' % (line if line is not None else '?', m.group(1).strip(), m.group(2))
        b = by_line.get(line, {}).get(qty)
        if b is None:
            found.append('%s: такого количества в калькуляции нет' % where)
            continue
        seen.add((line, qty))
        cells = [c.strip() for c in m.group(3).split('|')]
        want = ['по запросу', '—', '—', '—'] if b.get('price_unit_rub') is None else [rub(b[k]) for k, _ in CELLS]
        for i, (w, (_, title)) in enumerate(zip(want, CELLS)):
            got = cells[i] if i < len(cells) else ''
            if _flat(got) != _flat(w):
                found.append('%s, %s: в КП «%s», в калькуляции %s' % (where, title, got, w))
    for ln_no, bs in sorted(by_line.items()):
        for q, b in sorted(bs.items()):
            if b.get('price_unit_rub') is not None and (ln_no, q) not in seen:
                found.append('позиция %d, %s %s: цена из калькуляции в КП не показана' % (ln_no, fmt(q), b['uom']))
    return found


def block(text):
    i = text.find(KP_OPEN)
    if i < 0:
        return None
    j = text.find(END, i)
    if j < 0:
        return None
    return text[i + len(KP_OPEN):j]


def core(name):
    s = ORG.sub(' ', str(name or ''))
    return norm_key(s).strip(' -')


def internal_numbers(rev, rates):
    """Внутренние числа редакции: ставки, часы, ставка × часы, статьи и прибыль."""
    out = []
    lab = ((rates or {}).get('labor') or {}).get('value')
    ov = ((rates or {}).get('overhead') or {}).get('value')
    for v, what in ((lab, 'ставка труда'), (ov, 'ставка накладных')):
        if v:
            out.append((float(v), what))
    for ln in rev['lines']:
        for o in ln.get('ops', []):
            for h, what in ((o.get('tpz_h'), 'Тпз'), (o.get('tsht_min'), 'Тшт')):
                if h:
                    out.append((h, '%s оп %s' % (what, o['op'])))
                    for v, rw in ((lab, 'ставка труда'), (ov, 'ставка накладных')):
                        if v:
                            out.append((h * v, '%s × %s оп %s' % (rw, what, o['op'])))
        for b in ln.get('breaks') or []:
            for k, what in (('material_rub', 'материал'), ('labor_rub', 'зарплата'), ('overhead_rub', 'накладные'),
                            ('outside_rub', 'сторонние'), ('cost_rub', 'себестоимость'), ('margin_rub', 'прибыль'),
                            ('setup_rub', 'наладка'), ('setup_per_unit_rub', 'наладка на штуку'),
                            ('hours', 'часы партии')):
                if b.get(k):
                    out.append((b[k], '%s, %s шт' % (what, fmt(b['qty']))))
            if b.get('cost_rub'):
                out.append((b['cost_rub'] / b['qty'], 'себестоимость на штуку, %s шт' % fmt(b['qty'])))
            for x in b.get('outside', []):
                out.append((x['price'], 'цена поставщика оп %s' % x['op']))
                out.append((x['price'] * b['qty'], 'сторонние оп %s, %s шт' % (x['op'], fmt(b['qty']))))
            if lab and b.get('hours'):
                out.append((b['hours'] * lab, 'ставка труда × часы, %s шт' % fmt(b['qty'])))
    return [(v, w) for v, w in out if v and v >= 1]


def check(text, rev, rates, addressee, others, path_a, own=None):
    """→ список находок; пусто — можно показывать на точке 4."""
    body = block(text)
    if body is None:
        return ['нет блока «%s» … «%s» — наружу уходит только он' % (KP_OPEN, END)]
    found = []
    for title, rx in WORDS:
        m = re.search(rx, body, re.I)
        if m:
            found.append('%s: «%s»' % (title, m.group(0)))
    m = RX_HOURS.search(body)
    if m:
        found.append('часы или минуты: «%s»' % m.group(0))
    margin = [b.get('margin_pct') for ln in rev['lines'] for b in ln.get('breaks') or [] if b.get('margin_pct')]
    vat = [b.get('vat_rate') for ln in rev['lines'] for b in ln.get('breaks') or []]
    for m in RX_PCT.finditer(body):
        v = num(m.group(1))
        ctx = body[max(0, m.start() - 6):m.start()]
        if v in margin and not ('НДС' in ctx and v in vat):
            found.append('процент прибыли: «%s»' % m.group(0))
    found += prices(body, rev)
    nums = internal_numbers(rev, rates)
    own = own_figures(rev)
    seen = set()
    for m in RX_MONEY.finditer(body):
        v = num(m.group(1))
        if v is None or v < 1 or _flat(m.group(1)) in own:   # своя цена или сумма — из калькуляции, сверена выше
            continue
        ctx = body[max(0, m.start() - 24):m.start()]
        if RX_ORDINAL.search(ctx):
            continue
        for iv, what in nums:
            if _same(m.group(1), v, iv) and (m.group(1), what) not in seen:
                seen.add((m.group(1), what))
                found.append('внутреннее число «%s» = %s' % (m.group(1), what))
                break
    low = norm_key(body)
    mine = {core(addressee)} | ({core(own)} if own else set())
    for name in others:
        c = core(name)
        if len(c) >= 3 and c not in mine and re.search(r'(?<![\w-])%s(?![\w-])' % re.escape(c), low):
            found.append('чужое имя: «%s»' % name)
    if not re.search(r'редакция\s+\d+', body, re.I):
        found.append('нет строки «редакция N»')
    if path_a and 'Бюджетная оценка' not in body:
        found.append('путь A без заголовка «Бюджетная оценка»')
    return found
