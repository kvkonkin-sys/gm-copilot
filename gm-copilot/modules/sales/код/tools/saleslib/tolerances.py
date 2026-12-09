# -*- coding: utf-8 -*-
"""Допуски по ГОСТ: квалитеты ГОСТ 25346-2013 (основные отклонения H, h, JS, js) и общие допуски линейных размеров
ГОСТ 30893.1-2002 (классы f, m, c, v). Перевести надпись или общее примечание в числа — это чтение чертежа, а не
вывод: источник — надпись или примечание. Чего таблица не знает, то остаётся «как написано», без чисел."""
import re

from saleslib.common import num, fmt

# верхние границы интервалов номинальных размеров, мм (интервал «свыше … до …» включает верхнюю границу)
IT_STEPS = [3, 6, 10, 18, 30, 50, 80, 120, 180, 250, 315, 400, 500]
# значения допусков, мкм, ГОСТ 25346-2013, табл. 1
IT = {
    5: [4, 5, 6, 8, 9, 11, 13, 15, 18, 20, 23, 25, 27],
    6: [6, 8, 9, 11, 13, 16, 19, 22, 25, 29, 32, 36, 40],
    7: [10, 12, 15, 18, 21, 25, 30, 35, 40, 46, 52, 57, 63],
    8: [14, 18, 22, 27, 33, 39, 46, 54, 63, 72, 81, 89, 97],
    9: [25, 30, 36, 43, 52, 62, 74, 87, 100, 115, 130, 140, 155],
    10: [40, 48, 58, 70, 84, 100, 120, 140, 160, 185, 210, 230, 250],
    11: [60, 75, 90, 110, 130, 160, 190, 220, 250, 290, 320, 360, 400],
    12: [100, 120, 150, 180, 210, 250, 300, 350, 400, 460, 520, 570, 630],
    13: [140, 180, 220, 270, 330, 390, 460, 540, 630, 720, 810, 890, 970],
    14: [250, 300, 360, 430, 520, 620, 740, 870, 1000, 1150, 1300, 1400, 1550],
    15: [400, 480, 580, 700, 840, 1000, 1200, 1400, 1600, 1850, 2100, 2300, 2500],
    16: [600, 750, 900, 1100, 1300, 1600, 1900, 2200, 2500, 2900, 3200, 3600, 4000],
    17: [1000, 1200, 1500, 1800, 2100, 2500, 3000, 3500, 4000, 4600, 5200, 5700, 6300],
}
# общие допуски линейных размеров, ±мм, ГОСТ 30893.1-2002, табл. 1; верхние границы интервалов
GEN_STEPS = [3, 6, 30, 120, 400, 1000, 2000, 4000]
GEN = {
    'f': [0.05, 0.05, 0.1, 0.15, 0.2, 0.3, 0.5, None],
    'm': [0.1, 0.1, 0.2, 0.3, 0.5, 0.8, 1.2, 2.0],
    'c': [0.2, 0.3, 0.5, 0.8, 1.2, 2.0, 3.0, 4.0],
    'v': [None, 0.5, 1.0, 1.5, 2.5, 4.0, 6.0, 8.0],
}


def it_mm(grade, size):
    """Допуск квалитета, мм, или None, если размер или квалитет вне таблицы."""
    if grade not in IT or size is None or size <= 0 or size > IT_STEPS[-1]:
        return None
    for i, top in enumerate(IT_STEPS):
        if size <= top:
            return IT[grade][i] / 1000.0
    return None


def grade_of_band(band, size):
    """Самый грубый квалитет, допуск которого не больше поля: «какой точности это требует»."""
    best = None
    for g in sorted(IT):
        t = it_mm(g, size)
        if t is not None and t <= band + 1e-9:
            best = g
    return best


def fit(code, size):
    """«H7», «h11», «js9», «JS9» → (нижнее, верхнее) отклонение, мм; другие буквы → None."""
    m = re.match(r'^(H|h|JS|js|Js)(\d{1,2})$', code.strip())
    if not m:
        return None
    t = it_mm(int(m.group(2)), size)
    if t is None:
        return None
    letter = m.group(1)
    if letter == 'H':
        return 0.0, t
    if letter == 'h':
        return -t, 0.0
    return -t / 2, t / 2


def explicit(text):
    """«±0,1», «+0,021», «-0,1», «+0,1 -0,05», «+0,1/-0,05» → (нижнее, верхнее), мм."""
    s = text.replace(' ', '').replace('−', '-').replace('–', '-')
    m = re.match(r'^±(\d+(?:[.,]\d+)?)$', s)
    if m:
        v = num(m.group(1))
        return -v, v
    parts = re.findall(r'[+-]\d+(?:[.,]\d+)?', s)
    if parts and ''.join(parts) == s.replace('/', ''):
        vals = [num(p) for p in parts]
        if len(vals) == 1:
            return (0.0, vals[0]) if vals[0] >= 0 else (vals[0], 0.0)
        if len(vals) == 2:
            return min(vals), max(vals)
    return None


def general(note, kind, size):
    """Общее примечание → (нижнее, верхнее, как прочитано) для элемента вида kind или None.
    «H14, h14, ±IT14/2» — отверстия H14, валы h14, прочие ±IT14/2; «ГОСТ 30893.1-m» или «-m» — класс m."""
    s = note.replace(' ', '')
    m = re.search(r'H(\d{1,2}),h(\d{1,2}),±IT(\d{1,2})/2', s)
    if m:
        if kind == 'отверстие':
            r = fit('H' + m.group(1), size)
        elif kind == 'вал':
            r = fit('h' + m.group(2), size)
        else:
            t = it_mm(int(m.group(3)), size)
            r = (-t / 2, t / 2) if t is not None else None
        return r
    m = re.search(r'30893\.1-?([fmcv])\b|30893\.1-(?:\d{4})?-?([fmcv])\b', s) or re.search(r'-([fmcv])$', s)
    if m:
        cls = next(g for g in m.groups() if g)
        if size is None or size < 0.5 or size > GEN_STEPS[-1]:
            return None
        for i, top in enumerate(GEN_STEPS):
            if size <= top:
                v = GEN[cls][i]
                return (-v, v) if v is not None else None
    return None


def show(nominal, lo, hi):
    """«45 ±0,31 мм» или «20 +0,021/0 мм»."""
    if lo is None or hi is None:
        return '%s мм' % fmt(nominal, 3)
    if abs(lo + hi) < 1e-9:
        return '%s ±%s мм' % (fmt(nominal, 3), fmt(hi, 3))

    def sig(x):
        return ('+' if x > 0 else '') + fmt(x, 3)
    return '%s %s/%s мм (от %s до %s)' % (fmt(nominal, 3), sig(hi), sig(lo), fmt(nominal + lo, 3),
                                           fmt(nominal + hi, 3))


def read_spec(spec, notes):
    """Допуск из извлечения → поля формы: lower_mm, upper_mm, as_read. Ничего не выводит сверх таблиц."""
    basis, written, size, kind = spec['reading_basis'], spec.get('as_written') or '', spec.get('nominal_mm'), \
        spec.get('kind') or 'прочее'
    lo = hi = None
    how = ''
    if basis == 'нечитаемо':
        return None, None, 'не прочитано — на проверку человеку'
    if written:
        r = fit(written, size) or explicit(written)
        if r:
            lo, hi = r
            how = 'надпись «%s»' % written if basis == 'надпись' else 'текст «%s»' % written
        else:
            return None, None, '%s %s — как написано, числа по таблицам не вычислены' % (fmt(size, 3), written)
    elif basis == 'общее_примечание':
        for n in notes:
            r = general(n['text'], kind, size)
            if r:
                lo, hi = r
                how = 'по общему примечанию «%s»' % n['text']
                break
        if lo is None:
            return None, None, '%s — общее примечание не переведено в числа, как написано' % fmt(size, 3)
    else:
        return None, None, '%s — допуск не указан' % fmt(size, 3)
    return lo, hi, '%s (%s)' % (show(size, lo, hi), how)


def _otkl(x):
    return ('+' if x > 0 else '−') + fmt(abs(x), 3)


def _vin(ch):
    """«Длина» → «Длину»: винительный падеж однословной характеристики женского рода; остальное — как есть."""
    if re.fullmatch(r'[А-ЯЁа-яё]+[ая]', ch or ''):
        return ch[:-1] + ('у' if ch[-1] == 'а' else 'ю')
    return ch


def kak_chitaem(s):
    """Допуск словами для заказчика: «Наружный диаметр 32 h9 читаем как 32−0,062 мм: от 31,938 до 32.»
    Источник надписи (файл, лист) — в форме, заказчику не называется."""
    ch, nom, lo, hi = s.get('characteristic') or 'Размер', s.get('nominal_mm'), s.get('lower_mm'), s.get('upper_mm')
    if nom is None or lo is None or hi is None:
        return '%s: %s.' % (ch, (s.get('as_read') or '').split(' — ', 1)[-1])
    n = fmt(nom, 3)
    if abs(lo + hi) < 1e-9:
        kak = '%s ±%s мм' % (n, fmt(hi, 3))
    elif abs(lo) < 1e-9 or abs(hi) < 1e-9:
        kak = '%s%s мм' % (n, _otkl(hi if abs(lo) < 1e-9 else lo))
    else:
        kak = '%s %s/%s мм' % (n, _otkl(hi), _otkl(lo))
    if abs(lo + hi) >= 1e-9:
        kak += ': от %s до %s' % (fmt(nom + lo, 3), fmt(nom + hi, 3))
    pis = (s.get('as_written') or '').strip()
    if s.get('reading_basis') == 'общее_примечание':
        prim = re.search(r'«([^»]+)»', s.get('as_read') or '')
        return '%s %s читаем как %s — по общему примечанию%s.' % (_vin(ch), n, kak, ' «%s»' % prim.group(1) if prim
                                                                   else '')
    return '%s %s%s читаем как %s.' % (_vin(ch), n, ' ' + pis if pis else '', kak)
