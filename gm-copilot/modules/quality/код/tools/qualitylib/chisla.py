# -*- coding: utf-8 -*-
"""Таблица чисел акта — одна на акт (`числа/<акт>.json`): каждое число, которое печатается в выводах, 8D и пакете,
берётся отсюда. Разделы пишут команды разбора; раздел переписывается целиком при повторном расчёте."""
import os
import re

from qualitylib import obshchee as o


def put(ref):
    return os.path.join(o.papka('числа'), o.imya_fayla(ref) + '.json')


def zagruzit(ref):
    p = put(ref)
    if os.path.isfile(p):
        return o.chitat_json(p, 'таблица чисел')
    return {'ncr_ref': ref, 'razdely': {}, 'svezhest': {}, 'ne_zapushcheny': {}, 'chistye': {}}


def zapisat(ref, razdel, stroki, svezhest=None, ne_zapushchen=None, chistye=None):
    """stroki — [(название, текст значения)]."""
    t = zagruzit(ref)
    t['razdely'][razdel] = [{'name': n, 'value': v} for n, v in stroki]
    if svezhest is not None:
        t['svezhest'][razdel] = svezhest
    if ne_zapushchen:
        t['ne_zapushcheny'][razdel] = ne_zapushchen
    else:
        t['ne_zapushcheny'].pop(razdel, None)
    t['chistye'][razdel] = chistye or []
    o.pisat_json(put(ref), t)
    return t


def tablica_md(t):
    out = ['| Раздел | Число | Значение |', '|---|---|---|']
    for razdel, stroki in t['razdely'].items():
        for s in stroki:
            out.append('| %s | %s | %s |' % (razdel, s['name'], s['value']))
    return '\n'.join(out)


CHISLO = re.compile(r'(?<![\w.,/№-])(\d+(?:[.,]\d+)?)(?![\w/-]|[.,]\d)')


def chisla_v_tekste(s):
    out = []
    for m in CHISLO.finditer(s.replace(' ', ' ')):
        t = m.group(1)
        try:
            out.append((t, float(t.replace(',', '.'))))
        except ValueError:
            continue
    return out


def dopustimye(t, akt):
    """Все числа таблицы и акта — чем сверять числа в выводах модели."""
    vse = set()
    for stroki in t['razdely'].values():
        for s in stroki:
            for _, x in chisla_v_tekste(s['name'] + ' ' + s['value']):
                vse.add(x)
    for k in ('qty_found', 'qty_suspect', 'prior_ncrs_found'):
        if isinstance(akt.get(k), (int, float)):
            vse.add(float(akt[k]))
    for m in akt.get('measurements') or []:
        for k in ('measured', 'lower', 'upper'):
            if isinstance(m.get(k), (int, float)):
                vse.add(float(m[k]))
    for m in akt.get('containment') or []:
        if isinstance(m.get('qty'), (int, float)):
            vse.add(float(m['qty']))
    return vse


def est(tekst_chisla, x, vse):
    """Число из текста есть в таблице: с той точностью, с какой оно напечатано."""
    znakov = len(tekst_chisla.replace(',', '.').split('.')[1]) if ('.' in tekst_chisla or ',' in tekst_chisla) else 0
    for v in vse:
        if round(v, znakov) == round(x, znakov) or abs(v - x) < 1e-12:
            return True
        if abs(v * 100 - x) < 0.5 * 10 ** -znakov + 1e-9:  # доля, напечатанная процентом
            return True
    return False
