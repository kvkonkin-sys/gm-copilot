# -*- coding: utf-8 -*-
"""Поиск повтора при записи акта: четыре поиска и четыре исхода.

Поиски: та же деталь; та же характеристика (код дефекта) на любой детали; та же операция или станок; тот же
поставщик или партия. Прежний акт, у которого деталь не совпадает с деталью его заказа или дата раньше заказа, —
«ненадёжно» и не считается.

Исходы:
- библиотеки нет → no_searchable_history, прежних 0;
- совпадений нет → first_occurrence (с текстом запроса);
- совпадения есть, ни у одного нет 8D → no_searchable_history, prior_ncrs_found > 0: удержалась ли мера, судить нечем;
- та же характеристика (на той же детали или операции) и по ней был 8D → recurrence_prior_capa_failed: мера не
  удержалась или не была внедрена (8D закрыт раньше находки или так и не закрыт);
- иначе → recurrence_prior_capa_held (ставка модуля: прежняя мера касалась другого, это новое).
"""
import datetime

from qualitylib import tablica


def _n(s):
    return tablica.norm(str(s or '')).replace(' ', '')


def _data(s):
    s = (s or '').strip()
    if not s:
        return None
    try:
        dt = tablica.vremya_yacheyki(s)
    except Exception:
        return None
    return dt.date() if dt else None


def iz_tablicy(t):
    """Строки библиотеки прежних актов → единый вид."""
    k = {x: t.kolonka(x) for x in ('akt', 'vremya', 'detal', 'harakteristika', 'operaciya', 'stanok',
                                   'postavshchik', 'partiya', 'vosmd', 'vosmd_zakryt', 'detal_zakaza',
                                   'data_zakaza', 'zakaz')}
    if not k['akt']:
        return None, 'в библиотеке «%s» нет столбца с номером акта (акт, номер акта)' % t.put
    out = []
    for i, s in enumerate(t.stroki, 2):
        g = {x: (s.get(k[x], '') if k[x] else '') for x in k}
        g['istochnik'] = '%s, строка %d' % (t.put, i)
        out.append(g)
    return out, ''


def iz_aktov(akty):
    """Акты, записанные модулем раньше, — тоже библиотека (акты, прошедшие через набор)."""
    out = []
    for a in akty:
        harakt = [m.get('characteristic') for m in a.get('measurements') or []]
        rc = a.get('requirement_cited') or {}
        if rc.get('characteristic'):
            harakt.append(rc['characteristic'])
        out.append({'akt': a.get('ncr_ref'), 'vremya': (a.get('found_at') or '')[:10],
                    'detal': a.get('part_number'), 'harakteristika': harakt[0] if harakt else '',
                    'operaciya': a.get('operation') or '', 'stanok': a.get('machine') or '',
                    'postavshchik': a.get('supplier') or '', 'partiya': a.get('lot_number') or '',
                    'vosmd': a.get('capa_ref') or '', 'vosmd_zakryt': a.get('capa_closed_at') or '',
                    'detal_zakaza': '', 'data_zakaza': '', 'zakaz': a.get('production_wo') or '',
                    'istochnik': 'акт набора %s' % a.get('ncr_ref')})
    return out


def iskat(akt, biblioteka, est_biblioteka):
    """akt — запись акта; biblioteka — строки iz_tablicy/iz_aktov. Возвращает поля акта о повторе."""
    harakt = set(_n(m.get('characteristic')) for m in akt.get('measurements') or [] if m.get('characteristic'))
    rc = akt.get('requirement_cited') or {}
    if rc.get('characteristic'):
        harakt.add(_n(rc['characteristic']))
    detal = _n(akt.get('part_number'))
    oper = _n(akt.get('operation'))
    stanok = _n(akt.get('machine'))
    post = _n(akt.get('supplier'))
    partiya = _n(akt.get('lot_number'))
    nayden = datetime.date.fromisoformat(akt['found_at'][:10])
    har_sl = ', '.join(sorted({m.get('characteristic') for m in akt.get('measurements') or []
                               if m.get('characteristic')})) or rc.get('characteristic')
    zapros = '; '.join('%s %s' % (k, v) for k, v in (
        ('деталь', akt.get('part_number')), ('характеристика', har_sl), ('операция', akt.get('operation')),
        ('станок', akt.get('machine')), ('поставщик', akt.get('supplier')), ('партия', akt.get('lot_number'))) if v) \
        or 'признаков для поиска нет'
    if not est_biblioteka:
        return {'recurrence': 'no_searchable_history', 'prior_ncrs_found': 0, 'related_records': [],
                'unreliable_records': [], 'history_query': zapros + ' — библиотеки прежних актов нет'}
    svyazannye, nenadezhnye = [], []
    for g in biblioteka:
        if _n(g['akt']) == _n(akt['ncr_ref']):
            continue
        chto = []
        if detal and _n(g['detal']) == detal:
            chto.append('та же деталь')
        if harakt and _n(g['harakteristika']) in harakt:
            chto.append('та же характеристика')
        if (oper and _n(g['operaciya']) == oper) or (stanok and _n(g['stanok']) == stanok):
            chto.append('та же операция или станок')
        if (post and _n(g['postavshchik']) == post) or (partiya and _n(g['partiya']) == partiya):
            chto.append('тот же поставщик или партия')
        if not chto:
            continue
        d = _data(g['vremya'])
        zapis = {'ref': g['akt'], 'date': d.isoformat() if d else None, 'what_matched': ', '.join(chto),
                 'capa_ref': g['vosmd'] or None, 'capa_closed_at': g['vosmd_zakryt'] or None,
                 'source_ref': g['istochnik'], 'reliable': True, 'fix_held': None}
        prichina = ''
        if g['detal_zakaza'] and _n(g['detal_zakaza']) != _n(g['detal']):
            prichina = 'деталь акта «%s» не совпадает с деталью заказа «%s»' % (g['detal'], g['detal_zakaza'])
        dz = _data(g['data_zakaza'])
        if d and dz and d < dz:
            prichina = 'акт от %s раньше заказа от %s' % (d.isoformat(), dz.isoformat())
        if prichina:
            zapis['reliable'] = False
            zapis['unreliable_reason'] = prichina + '; решит сверка заказа в 1С'
            nenadezhnye.append(zapis)
            continue
        if d and d > nayden:
            continue
        svyazannye.append(zapis)
    if not svyazannye:
        return {'recurrence': 'first_occurrence', 'prior_ncrs_found': 0, 'related_records': [],
                'unreliable_records': nenadezhnye, 'history_query': zapros}
    s_8d = [z for z in svyazannye if z['capa_ref']]
    if not s_8d:
        return {'recurrence': 'no_searchable_history', 'prior_ncrs_found': len(svyazannye),
                'related_records': svyazannye, 'unreliable_records': nenadezhnye, 'history_query': zapros}
    ishod = 'recurrence_prior_capa_held'
    for z in s_8d:
        ta_zhe = 'та же характеристика' in z['what_matched'] and (
            'та же деталь' in z['what_matched'] or 'та же операция или станок' in z['what_matched'])
        z['fix_held'] = not ta_zhe
        if ta_zhe:
            ishod = 'recurrence_prior_capa_failed'
    return {'recurrence': ishod, 'prior_ncrs_found': len(svyazannye), 'related_records': svyazannye,
            'unreliable_records': nenadezhnye, 'history_query': zapros}


SLOVA = {
    'first_occurrence': 'впервые: поиск по библиотеке прежних актов совпадений не дал',
    'recurrence_prior_capa_held': 'было раньше, прежняя мера удержалась — это новое несоответствие',
    'recurrence_prior_capa_failed': 'ПОВТОР ПОСЛЕ 8D: прежняя мера не удержалась или не была внедрена',
    'no_searchable_history': 'история не найдена для поиска — это не «впервые»',
}
