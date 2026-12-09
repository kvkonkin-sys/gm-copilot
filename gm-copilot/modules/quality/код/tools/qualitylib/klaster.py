# -*- coding: utf-8 -*-
"""Группировка отказов против доли выпуска: точный критерий Фишера «группа против остальных» через math.comb.

Скопление признаётся только при F ≥ 5 отказах всего, f ≥ 3 в группе и p < 0,05 (ставка модуля); иначе — «мало
случаев, не закономерность» или «скопления нет». Доля выпуска печатается рядом всегда: одиннадцать отказов из
четырнадцати в ночную смену ничего не значат, если ночная смена дала восемьдесят процентов деталей.
"""
import math

MIN_F = 5
MIN_F_GRUPPY = 3
POROG_P = 0.05
KORZINA = 10  # деталь после смены инструмента — корзины по 10 (ставка модуля)


def _ver(a, r1, c1, n):
    """Вероятность таблицы с левой верхней клеткой a при заданных итогах строк и столбцов (гипергеометрия)."""
    return math.comb(c1, a) * math.comb(n - c1, r1 - a) / math.comb(n, r1)


def fisher(a, b, c, d):
    """Таблица [[a, b], [c, d]]. Возвращает (p двусторонний, p односторонний «больше»).
    Двусторонний — сумма вероятностей всех таблиц с теми же итогами, не более вероятных, чем наблюдённая."""
    r1, c1, n = a + b, a + c, a + b + c + d
    lo, hi = max(0, r1 + c1 - n), min(r1, c1)
    p_obs = _ver(a, r1, c1, n)
    dvu = 0.0
    bolshe = 0.0
    for x in range(lo, hi + 1):
        p = _ver(x, r1, c1, n)
        if p <= p_obs * (1 + 1e-7):
            dvu += p
        if x >= a:
            bolshe += p
    return min(1.0, dvu), min(1.0, bolshe)


def korzina(znach):
    """Номер детали после смены инструмента → корзина «1–10», «11–20»…"""
    try:
        k = int(float(str(znach).replace(',', '.')))
    except ValueError:
        return None
    if k < 1:
        return None
    nach = (k - 1) // KORZINA * KORZINA + 1
    return '%d–%d' % (nach, nach + KORZINA - 1)


def po_priznaku(stroki, klyuch, otkaz):
    """stroki — список словарей; klyuch(stroka) → значение группы или None; otkaz(stroka) → да/нет.
    Возвращает итог по группам с долями, подъёмом, p и вердиктом."""
    gruppy = {}
    poryadok = []
    N = F = 0
    bez_znacheniya = 0
    for s in stroki:
        g = klyuch(s)
        if g in (None, ''):
            bez_znacheniya += 1
            continue
        if g not in gruppy:
            gruppy[g] = [0, 0]
            poryadok.append(g)
        gruppy[g][1] += 1
        N += 1
        if otkaz(s):
            gruppy[g][0] += 1
            F += 1
    itog = []
    for g in poryadok:
        f, n = gruppy[g]
        a, b, c, d = f, n - f, F - f, (N - n) - (F - f)
        p2, p1 = fisher(a, b, c, d) if N else (1.0, 1.0)
        podem = (f / n) / (F / N) if n and F and N else None
        if F < MIN_F or f < MIN_F_GRUPPY:
            verdikt = 'мало случаев, не закономерность'
        elif p2 < POROG_P and podem and podem > 1:
            verdikt = 'скопление'
        else:
            verdikt = 'скопления нет'
        itog.append({'gruppa': g, 'f': f, 'n': n, 'dolya_otkazov': f / F if F else None,
                     'dolya_vypuska': n / N if N else None, 'podem': podem, 'p': p2, 'p_bolshe': p1,
                     'verdikt': verdikt})
    return {'N': N, 'F': F, 'gruppy': itog, 'bez_znacheniya': bez_znacheniya,
            'skoplenie': [x['gruppa'] for x in itog if x['verdikt'] == 'скопление']}
