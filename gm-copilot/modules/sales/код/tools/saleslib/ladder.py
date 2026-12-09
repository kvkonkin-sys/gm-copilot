# -*- coding: utf-8 -*-
"""Лестница нормо-часов по операции. Основа — высшая ступень, которая есть; остальные — сверка с расхождением.
1 — техпроцесс той же детали и того же изменения; 2 — факт закрытых заказов; 3 — расчёт по подтверждённой оценке
операций и режимам из профиля; ниже 3 — факт, похожий на норматив под видом факта; 4 — оценка человека с тем, кто
её уточнит. Наладка (Тпз, ч на партию) всегда отдельно от штучного (Тшт, мин/шт)."""
import math
import statistics

from saleslib import tables as TB
from saleslib.common import num, norm_key, fmt
from saleslib.estimate import current_routing

DEFAULT_THRESHOLD = 15.0
RANK = {'1': 1, '2': 2, '3': 3, '2н': 4, '4': 5}
RUNG_TITLE = {'1': 'техпроцесс', '2': 'факт закрытых заказов', '3': 'расчёт по оценке операций',
              '2н': 'факт, похожий на норматив', '4': 'оценка человека'}


def _time(row, col, unit, want):
    v = num(row.get(col)) if col else None
    if v is None:
        return None
    if unit == want:
        return v
    return v * 60 if (unit, want) == ('ч', 'мин') else v / 60


def _same_op(a, b):
    return norm_key(a).lstrip('0') == norm_key(b).lstrip('0')


def routing_rung(line, op, routing):
    notes = []
    if not routing:
        return None, notes
    sets = current_routing(line, routing)
    for r in sets['superseded']:
        if _same_op(r.get('оп'), op['op']):
            notes.append('техпроцесс изм. %s — заменён, не используется (%s:строка %d)' % (
                r.get('изм'), routing['file'], r['_row']))
    tpz_c, tpz_u = TB.unit_col(routing['header'], 'тпз')
    tsh_c, tsh_u = TB.unit_col(routing['header'], 'тшт')
    for r in sets['current']:
        if not _same_op(r.get('оп'), op['op']):
            continue
        if (tpz_c and not tpz_u) or (tsh_c and not tsh_u):
            notes.append('в техпроцессе единица времени не объявлена (столбец без «_ч» или «_мин») — не используется')
            return None, notes
        tpz, tsh = _time(r, tpz_c, tpz_u, 'ч'), _time(r, tsh_c, tsh_u, 'мин')
        if r in sets['unrecorded']:
            notes.append('изменение в техпроцессе не записано — подтвердите, что он для изм. %s' % line.get('revision'))
        if tpz is None or tsh is None:
            notes.append('в техпроцессе у операции нет Тпз или Тшт (%s:строка %d)' % (routing['file'], r['_row']))
            return None, notes
        return {'rung': '1', 'tpz_h': tpz, 'tsht_min': tsh, 'spread': 'норма техпроцесса, разброса нет',
                'sources': ['%s:строка %d' % (routing['file'], r['_row'])]}, notes
    return None, notes


def actuals_rung(line, op, actuals, routing_tsht):
    """→ (ступень 2, ступень «2н», заметки)."""
    notes = []
    if not actuals:
        return None, None, notes
    h = actuals['header']
    pz_c, pz_u = TB.unit_col(h, 'факт_пз')
    sh_c, sh_u = TB.unit_col(h, 'факт_шт')
    tot_c, tot_u = TB.unit_col(h, 'факт_всего')
    rev = norm_key(line.get('revision'))
    split = []
    for r in actuals['rows']:
        if norm_key(r.get('деталь')) != norm_key(line.get('part_number')) or not _same_op(r.get('оп'), op['op']):
            continue
        src = '%s:строка %d (заказ %s)' % (actuals['file'], r['_row'], r.get('заказ'))
        if r.get('изм') and norm_key(r.get('изм')) != rev:
            notes.append('факт заказа %s — прежнее изменение %s, только для сверки' % (r.get('заказ'), r.get('изм')))
            continue
        qty = num(r.get('кол_во'))
        pz = _time(r, pz_c, pz_u, 'ч') if pz_u else None
        sh_total = _time(r, sh_c, sh_u, 'ч') if sh_u else None
        if pz is None or sh_total is None or not qty:
            tot = _time(r, tot_c, tot_u, 'ч') if tot_u else None
            if tot is not None:
                notes.append('заказ %s: только общий итог %s ч на %s шт — разделение на наладку и штучное неизвестно, '
                             'на штуку не делится' % (r.get('заказ'), fmt(tot), fmt(qty)))
            continue
        split.append({'order': r.get('заказ'), 'tpz': pz, 'tsht': sh_total * 60 / qty, 'src': src})
    if not split:
        return None, None, notes
    for s in split:
        s['probable'] = routing_tsht is not None and abs(s['tsht'] - routing_tsht) <= 0.01 * routing_tsht
    for a in split:
        for b in split:
            if a is not b and abs(a['tsht'] - b['tsht']) <= 0.01 * max(a['tsht'], b['tsht']):
                a['probable'] = b['probable'] = True
    out = {}
    for flag, key in ((False, '2'), (True, '2н')):
        grp = [s for s in split if s['probable'] == flag]
        if not grp:
            continue
        ts = [s['tsht'] for s in grp]
        out[key] = {'rung': key, 'tpz_h': statistics.median(s['tpz'] for s in grp), 'tsht_min': statistics.median(ts),
                    'spread': 'мин %s · медиана %s · макс %s мин/шт по %d заказам' % (
                        fmt(min(ts)), fmt(statistics.median(ts)), fmt(max(ts)), len(grp)),
                    'sources': [s['src'] for s in grp]}
        if flag:
            notes.append('факт заказов %s совпадает с нормой или между собой в пределах 1 %% — похоже на норматив под '
                         'видом факта, ниже расчёта' % ', '.join(s['order'] for s in grp))
    return out.get('2'), out.get('2н'), notes


def calc_rung(line, op, est, profile):
    notes = []
    if not est or est['approval']['status'] != 'confirmed':
        return None, ['оценка операций не подтверждена на точке 3 — расчёта нет'] if est and op.get('mode') else []
    mode = op.get('mode') or {}
    if not all(mode.get(k) for k in ('D', 'L')):
        return None, notes
    setup = (profile.get('setup_hours_by_class') or {}).get(op['machine_class'])
    cut = None
    for mat, by_class in (profile.get('cutting') or {}).items():
        if norm_key(mat) in norm_key(line.get('material')):
            cut = by_class.get(op['machine_class'])
    if setup is None or not cut or not cut.get('V') or not cut.get('Sz'):
        notes.append('для операции %s нет режимов резания или Тпз класса «%s» в профиле — расчёта нет' % (
            op['op'], op['machine_class']))
        return None, notes
    n = 1000.0 * cut['V'] / (math.pi * mode['D'])
    feed = n * cut['Sz'] * (mode.get('z') or 1)
    tsht = (mode.get('passes') or 1) * mode['L'] / feed
    return {'rung': '3', 'tpz_h': float(setup), 'tsht_min': tsht,
            'spread': 'расчёт: n = 1000·%s/(π·%s) = %s об/мин, F = n·%s·%s = %s мм/мин, t = %s·%s/F' % (
                fmt(cut['V']), fmt(mode['D']), fmt(n, 1), fmt(cut['Sz'], 3), fmt(mode.get('z') or 1),
                fmt(feed, 1), fmt(mode.get('passes') or 1), fmt(mode['L'])),
            'sources': ['оценка операций (точка 3)', 'профиль: режимы резания и Тпз по классам станков']}, notes


def hand_rung(op, hand):
    h = (hand or {}).get(op['op'])
    if not h:
        return None
    return {'rung': '4', 'tpz_h': h['tpz_h'], 'tsht_min': h['tsht_min'],
            'spread': 'от допущений оценщика, разброса нет',
            'sources': ['оценка: %s, %s; уточнит: %s' % (h['by'], h['at'][:10], h['refine'])]}


def work_center(line, op, routing, named):
    """Рабочий центр операции — тот, по которому выгружена загрузка цеха. → (центр или None, откуда словами).
    Оценка с чертежа знает только класс станка; центр — из названного человеком, из техпроцесса той же операции
    той же детали (другое изменение) или единственный центр этого класса в техпроцессе. Иначе — не угадывается."""
    if op.get('work_center'):
        return op['work_center'], None
    cls = op.get('machine_class')
    n = (named or {}).get(norm_key(cls))
    if n:
        return n['center'], 'рабочий центр %s для класса «%s» назван человеком (%s, %s)' % (
            n['center'], cls, n['by'], n['at'][:10])
    if routing:
        def ok(r):
            rc = norm_key(r.get('рц'))
            return rc and rc != 'сторонняя' and (not r.get('класс') or norm_key(r['класс']) == norm_key(cls))
        same = [r for r in routing['rows'] if ok(r) and norm_key(r.get('деталь')) == norm_key(line.get('part_number'))
                and _same_op(r.get('оп'), op['op'])]
        if len({norm_key(r['рц']) for r in same}) == 1:
            r = same[0]
            return r['рц'], 'рабочий центр %s — по техпроцессу той же операции, изм. %s (%s:строка %d)' % (
                r['рц'], r.get('изм') or 'не записано', routing['file'], r['_row'])
        by_cls = [r for r in routing['rows'] if ok(r) and r.get('класс')]
        cs = sorted({r['рц'] for r in by_cls})
        if len(cs) == 1:
            return cs[0], 'рабочий центр %s — единственный центр класса «%s» в техпроцессе (%s:строка %d)' % (
                cs[0], cls, routing['file'], by_cls[0]['_row'])
        if len(cs) > 1:
            return None, 'класс «%s» в техпроцессе %s — на центрах %s: какой взять, не угадываю' % (
                cls, routing['file'], ', '.join(cs))
        return None, 'класса «%s» в техпроцессе %s нет — рабочий центр не назван' % (cls, routing['file'])
    return None, 'техпроцесса в выгрузках нет — рабочий центр для класса «%s» не назван' % cls


def searched(line, op, routing, actuals, notes):
    """Где искали нормы времени операции и что нашли — для отрицания «нет ни техпроцесса, ни факта»."""
    part, rev = line.get('part_number') or '—', line.get('revision') or 'не указано'
    out = []
    if not routing:
        out.append('техпроцесса в выгрузках нет')
    elif not any(norm_key(r.get('деталь')) == norm_key(line.get('part_number')) for r in routing['rows']):
        out.append('в техпроцессе %s детали %s нет (строк %d)' % (routing['file'], part, len(routing['rows'])))
    else:
        out.append('в техпроцессе %s у детали %s нет операции %s изменения %s' % (routing['file'], part, op['op'], rev))
    if not actuals:
        out.append('факта закрытых заказов в выгрузках нет')
    else:
        out.append('в факте закрытых заказов %s по детали %s, операции %s, изменению %s заказов нет' % (
            actuals['file'], part, op['op'], rev))
    return out + [n for n in notes if n not in out]


def ladder(line, est, inputs, profile, hand):
    """Записи операций для калькуляции (договор quote, запись операций)."""
    profile = profile or {}
    threshold = profile.get('variance_threshold_pct')
    th_note = None
    if threshold is None:
        threshold, th_note = DEFAULT_THRESHOLD, '15 % — порог по умолчанию, не задан предприятием'
    routing, actuals = inputs.get('routing'), inputs.get('actuals')
    ops = []
    for op in est['operations']:
        rec = {'op': op['op'], 'description': op['description'], 'machine_class': op['machine_class'],
               'work_center': None, 'outside': op['outside'], 'notes': []}
        if op['outside']:
            rec.update({'rung': None, 'tpz_h': None, 'tsht_min': None})
            ops.append(rec)
            continue
        rec['work_center'], wc_note = work_center(line, op, routing, inputs.get('centers'))
        if wc_note:
            rec['notes'].append(wc_note)
            if not rec['work_center']:
                rec['work_center_missing'] = wc_note
        found = []
        r1, n1 = routing_rung(line, op, routing)
        rec['notes'] += n1
        r2, r2n, n2 = actuals_rung(line, op, actuals, r1['tsht_min'] if r1 else None)
        rec['notes'] += n2
        r3, n3 = calc_rung(line, op, est, profile)
        rec['notes'] += n3
        r4 = hand_rung(op, hand)
        found = sorted([r for r in (r1, r2, r3, r2n, r4) if r], key=lambda r: RANK[r['rung']])
        if not found:
            rec.update({'rung': None, 'tpz_h': None, 'tsht_min': None,
                        'searched': searched(line, op, routing, actuals, n1 + n2 + n3),
                        'blocked': 'для операции %s нет ни техпроцесса, ни факта, ни расчёта — нужна оценка человека '
                                   'и кто её уточнит' % op['op']})
            ops.append(rec)
            continue
        base = found[0]
        rec.update({'rung': base['rung'], 'rung_title': RUNG_TITLE[base['rung']], 'tpz_h': base['tpz_h'],
                    'tsht_min': base['tsht_min'], 'spread': base['spread'], 'sources': base['sources'], 'checks': []})
        if base['rung'] != '1':
            why = []
            if not r1:
                why.append('техпроцесса текущего изменения нет')
            if base['rung'] in ('2н', '4') and not r3:
                why.append('расчёта нет')
            if r2n and base['rung'] == '2н':
                why.append('факт похож на норматив')
            rec['rung_note'] = '; '.join(why)
        for other in found[1:]:
            d_tpz = _div(other['tpz_h'], base['tpz_h'])
            d_tsh = _div(other['tsht_min'], base['tsht_min'])
            over = any(d is not None and abs(d) > threshold for d in (d_tpz, d_tsh))
            rec['checks'].append({'rung': other['rung'], 'title': RUNG_TITLE[other['rung']], 'tpz_h': other['tpz_h'],
                                  'tsht_min': other['tsht_min'], 'div_tpz_pct': d_tpz, 'div_tsht_pct': d_tsh,
                                  'over_threshold': over, 'sources': other['sources']})
        if th_note and rec['checks']:
            rec['notes'].append(th_note)
        ops.append(rec)
    return ops, threshold


def _div(other, base):
    if other is None or not base:
        return None
    return round((other - base) / base * 100, 1)
