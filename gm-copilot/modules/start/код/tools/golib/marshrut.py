# -*- coding: utf-8 -*-
"""Маршрут по словам человека: словарь производства и компании → дело, вопрос с вариантами или «не про дела набора».

Без модели: только основы слов из karta.SLOVAR. Решение — функция reshit(): её же зовёт стенд выбора навыка, чтобы
замерить маршрут на тех же фразах, что и выбор моделью.
"""
import re

from . import karta as K

_RX = {delo: [(re.compile(p), v) for p, v in spisok] for delo, spisok in K.SLOVAR.items()}


def norm(t):
    t = (t or '').lower().replace('ё', 'е')
    t = re.sub(r'[«»"“”„()\[\],.!?;—–…/\\]+', ' ', t)
    return ' %s ' % re.sub(r'\s+', ' ', t).strip()


def ochki(slova):
    """{дело: сумма весов} — каждая основа считается один раз."""
    t = norm(slova)
    out = {}
    for delo, spisok in _RX.items():
        s = sum(v for rx, v in spisok if rx.search(t))
        if s:
            out[delo] = s
    return out


def reshit(slova):
    """→ ('go', дело) | ('ask', [дела]) | ('none', [дела со слабыми признаками]).
    'go' с делом 'menu' — вход с онбордингом, 'next' — «что дальше» по записям."""
    o = ochki(slova)
    rang = sorted(o.items(), key=lambda kv: -kv[1])
    if not rang or rang[0][1] < K.POROG:
        return 'none', [d for d, _v in rang[:3]]
    top = rang[0][1]
    blizko = [d for d, v in rang if v >= K.POROG and top - v < K.RAZRYV]
    # вход и «что дальше» уступают делу: «я финдиректор, с чего начать» — финансы, а не общее меню
    dela = [d for d in blizko if d not in K.HODY]
    if dela and len(dela) < len(blizko):
        blizko = dela
    # только ходы («с чего начнём? что дальше?») — не вопрос между ними: сильнейший ход (вопрос знает только дела)
    if not dela:
        return 'go', blizko[0]
    # одно и то же навыковое дело двумя словами (профиль и «Предприятие сегодня» — один навык) — не вопрос
    navyki = []
    for d in blizko:
        n = K.DELA[d][0] if d in K.DELA else d
        if n not in [K.DELA[x][0] if x in K.DELA else x for x in navyki]:
            navyki.append(d)
    if len(navyki) == 1:
        return 'go', navyki[0]
    return 'ask', navyki[:3]


def navyk(delo):
    return K.DELA[delo][0] if delo in K.DELA else None
