# -*- coding: utf-8 -*-
"""Контрольные карты и правила Нельсона — кодом.

Карты Шухарта: индивидуальные значения и скользящий размах (I-MR) для одного измерения на деталь; средние и
размахи (X̄-R) для подгрупп n = 2…10. Константы — стандартная таблица коэффициентов карт Шухарта (ГОСТ Р ИСО 7870-2).
Пределы считаются по базе (партии до события) и прикладываются к исследуемому прогону.

Правила Нельсона — его номерами: 1 — точка за 3σ; 2 — девять подряд по одну сторону средней линии; 3 — шесть подряд
растут или падают; 5 — две из трёх за 2σ по одну сторону; 6 — четыре из пяти за 1σ по одну сторону.
"""
import math

# n → (A2, D3, D4, d2)
KONSTANTY = {
    2: (1.880, 0.0, 3.267, 1.128),
    3: (1.023, 0.0, 2.574, 1.693),
    4: (0.729, 0.0, 2.282, 2.059),
    5: (0.577, 0.0, 2.114, 2.326),
    6: (0.483, 0.0, 2.004, 2.534),
    7: (0.419, 0.076, 1.924, 2.704),
    8: (0.373, 0.136, 1.864, 2.847),
    9: (0.337, 0.184, 1.816, 2.970),
    10: (0.308, 0.223, 1.777, 3.078),
}
E2 = 2.66            # 3 / d2 при n = 2: пределы карты индивидуальных значений CL ± 2,66·MR̄
D4_MR = 3.267        # верхний предел скользящего размаха
D2_MR = 1.128
MIN_BAZA = 8         # меньше — карта не строится
POLNAYA_BAZA = 20    # меньше — «предварительные пределы»
PRAVILA = (1, 2, 3, 5, 6)
OPISANIE = {
    1: 'точка за пределом 3σ',
    2: 'девять точек подряд по одну сторону средней линии',
    3: 'шесть точек подряд растут или падают',
    5: 'две из трёх точек за 2σ по одну сторону',
    6: 'четыре из пяти точек за 1σ по одну сторону',
}


def _sred(x):
    return sum(x) / len(x)


def predely_i_mr(baza):
    """Карта индивидуальных значений по базе: CL, UCL, LCL, σ̂, MR̄, UCL размаха."""
    if len(baza) < 2:
        raise ValueError('для карты нужно хотя бы две точки базы')
    cl = _sred(baza)
    mr = [abs(baza[i] - baza[i - 1]) for i in range(1, len(baza))]
    mrs = _sred(mr)
    return {'karta': 'I-MR', 'n': 1, 'cl': cl, 'ucl': cl + E2 * mrs, 'lcl': cl - E2 * mrs, 'sigma': mrs / D2_MR,
            'sigma_tochki': mrs / D2_MR, 'r_sred': mrs, 'r_ucl': D4_MR * mrs, 'r_lcl': 0.0, 'tochek': len(baza)}


def predely_xr(xbarbar, rbar, n):
    """Пределы карты X̄-R по средней средних и среднему размаху подгрупп размера n."""
    if n not in KONSTANTY:
        raise ValueError('размер подгруппы — от 2 до 10')
    a2, d3, d4, d2 = KONSTANTY[n]
    return {'karta': 'X̄-R', 'n': n, 'cl': xbarbar, 'ucl': xbarbar + a2 * rbar, 'lcl': xbarbar - a2 * rbar,
            'sigma': rbar / d2, 'sigma_tochki': a2 * rbar / 3.0, 'r_sred': rbar, 'r_ucl': d4 * rbar,
            'r_lcl': d3 * rbar}


def podgruppy(x, n):
    """Подряд идущие подгруппы по n; неполный хвост отбрасывается (вызывающий говорит, сколько)."""
    return [x[i:i + n] for i in range(0, len(x) - n + 1, n)]


def predely_xr_po_baze(baza, n):
    gr = podgruppy(baza, n)
    if len(gr) < 2:
        raise ValueError('для карты X̄-R нужно хотя бы две подгруппы базы')
    p = predely_xr(_sred([_sred(g) for g in gr]), _sred([max(g) - min(g) for g in gr]), n)
    p['tochek'] = len(gr)
    return p


def razmahi(x, n):
    """Ряд размахов: скользящие при n = 1, размахи подгрупп при n ≥ 2."""
    if n == 1:
        return [abs(x[i] - x[i - 1]) for i in range(1, len(x))]
    return [max(g) - min(g) for g in podgruppy(x, n)]


def tochki(x, n):
    """Ряд точек карты: сами значения при n = 1, средние подгрупп при n ≥ 2."""
    if n == 1:
        return list(x)
    return [_sred(g) for g in podgruppy(x, n)]


def _storona(v, cl):
    return 1 if v > cl else (-1 if v < cl else 0)


def nelson(ryad, cl, sigma, ucl=None, lcl=None):
    """{правило: [номера точек (с 1), на которых правило сработало]} для правил 1, 2, 3, 5, 6.
    Номер — точка, на которой картина замкнулась. Правило 1 — по пределам карты, если они даны (у карты
    индивидуальных значений предел 2,66·MR̄ чуть шире 3σ̂), иначе по 3σ."""
    out = {k: [] for k in PRAVILA}
    if sigma <= 0:
        return out
    z = [(v - cl) / sigma for v in ryad]
    for i, zi in enumerate(z):
        za = (ryad[i] > ucl or ryad[i] < lcl) if ucl is not None else abs(zi) > 3
        if za:
            out[1].append(i + 1)
        if i >= 8:
            s = [_storona(v, cl) for v in ryad[i - 8:i + 1]]
            if s[0] != 0 and all(t == s[0] for t in s):
                out[2].append(i + 1)
        if i >= 5:
            okno = ryad[i - 5:i + 1]
            rost = all(okno[j] < okno[j + 1] for j in range(5))
            pad = all(okno[j] > okno[j + 1] for j in range(5))
            if rost or pad:
                out[3].append(i + 1)
        if i >= 2:
            okno = z[i - 2:i + 1]
            if sum(1 for t in okno if t > 2) >= 2 or sum(1 for t in okno if t < -2) >= 2:
                out[5].append(i + 1)
        if i >= 4:
            okno = z[i - 4:i + 1]
            if sum(1 for t in okno if t > 1) >= 4 or sum(1 for t in okno if t < -1) >= 4:
                out[6].append(i + 1)
    return out


def za_predelami(ryad, ucl, lcl):
    """Номера точек (с 1) за пределами — правило 1 для карты размахов."""
    return [i + 1 for i, v in enumerate(ryad) if v > ucl or (lcl > 0 and v < lcl)]


def karta(baza, issl, n=1):
    """Полный расчёт: пределы по базе, правила на исследуемом прогоне, размахи — правило 1.
    Возвращает словарь или {'ne_zapushchena': причина}."""
    if n == 1:
        tochek_bazy = len(baza)
    else:
        tochek_bazy = len(podgruppy(baza, n))
    if tochek_bazy < MIN_BAZA:
        return {'ne_zapushchena': 'в базе %d точек карты, нужно не меньше %d' % (tochek_bazy, MIN_BAZA)}
    p = predely_i_mr(baza) if n == 1 else predely_xr_po_baze(baza, n)
    if p['sigma_tochki'] <= 0:
        return {'ne_zapushchena': 'у базы нет разброса — все её точки одинаковы, пределы карты сжались в одну линию; '
                                  'по такой базе правила не судят: сработали они или нет, сказать нельзя (это не '
                                  '«правила не сработали»). Нужна база с живым разбросом — другие партии или больше '
                                  'знаков в выгрузке'}
    ryad = tochki(issl, n)
    if not ryad:
        return {'ne_zapushchena': 'в исследуемых партиях нет точек карты'}
    p['predvaritelnye'] = tochek_bazy < POLNAYA_BAZA
    p['nelson'] = nelson(ryad, p['cl'], p['sigma_tochki'], p['ucl'], p['lcl'])
    r_ryad = razmahi(issl, n)
    p['razmahi_za_predelom'] = za_predelami(r_ryad, p['r_ucl'], p['r_lcl'])
    p['ryad'] = ryad
    p['tochek_issl'] = len(ryad)
    p['otbrosheno'] = (len(baza) % n + len(issl) % n) if n > 1 else 0
    p['sred_issl'] = _sred(ryad)
    p['sdvig'] = p['sred_issl'] - p['cl']
    p['sdvig_sigm'] = p['sdvig'] / p['sigma_tochki'] if p['sigma_tochki'] > 0 else None
    otkl = max(ryad, key=lambda v: abs(v - p['cl']))
    p['naibolshee'] = otkl
    p['naibolshee_sigm'] = (otkl - p['cl']) / p['sigma_tochki'] if p['sigma_tochki'] > 0 else None
    return p


def znakov(*chisla):
    """Сколько знаков после запятой печатать пределы: на два больше, чем в исходных данных, не меньше 3."""
    z = 0
    for c in chisla:
        t = repr(float(c))
        if 'e' not in t and '.' in t:
            z = max(z, len(t.split('.')[1].rstrip('0')))
    return max(3, min(z + 1, 6))


def okruglit(x, z):
    return math.floor(x * 10 ** z + 0.5) / 10 ** z
