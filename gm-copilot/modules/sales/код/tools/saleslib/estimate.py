# -*- coding: utf-8 -*-
"""Оценка операций без САПР (договор geometry-estimate 1+ru.1): перечень элементов и операций, введённый с чертежа
вручную, или операции техпроцесса текущего изменения. Часов в оценке нет никогда."""
import re

from saleslib.common import refuse, num, norm_key, fmt

CONTRACT_VERSION = '1+ru.1'
RX_TIME = re.compile(r'\d\s*(?:ч\b|час|мин\b|минут|н\.?\s?/?ч)|\bтпз\b|\bтшт\b|нормо', re.I)
KINDS = ('заготовка', 'норма', 'база', 'элемент', 'операция', 'нечитаемо', 'вопрос', 'удешевление')


def path_for(form_path):
    """Путь, который реально пройдёт без САПР: B → C2 (сказать), C1 → none (3D без САПР не читаем)."""
    if form_path == 'B':
        return 'C2', 'образец назван, но без САПР его модель не открыть — оценка с чертежа, как C2'
    if form_path == 'C1':
        return 'none', 'есть только 3D-модель, без САПР её не прочитать — оценка не строится'
    return form_path, None


def template(line, form):
    """Заготовка оценки с чертежа: элементы — из допусков формы, как прочитаны, с источниками."""
    out = ['# Оценка операций позиции %d (%s). Строки:' % (line['line_no'], line.get('description') or ''),
           '# заготовка | вид, размер мм, материал | источник',
           '# норма | материал как в документе цены | норма на штуку | ед. | источник',
           '# база | метка | элемент | указана или назначена | источник',
           '# элемент | тип | кол-во | размер | допуск | ведущий допуск да/нет | шероховатость | основа | источник',
           '# операция | номер | описание | класс станка | сторонняя да/нет | D=…; L=…; z=…; passes=… | допущения | '
           'источник',
           '# нечитаемо | что и где · вопрос | текст · удешевление | идея (только внутри)',
           '# Часов и минут здесь нет: их выводит калькуляция после подтверждения.', '']
    for s in line.get('specs', []):
        out.append('элемент | %s | 1 | %s | %s | нет |  | %s | %s' % (
            s.get('kind') or 'прочее', fmt(s.get('nominal_mm'), 3) if s.get('nominal_mm') is not None else '',
            s.get('as_written') or ('по примечанию' if s['reading_basis'] == 'общее_примечание' else ''),
            s['reading_basis'], s['source_ref']))
    out += ['заготовка |  | ', 'норма |  |  |  | ', 'операция | 010 |  |  | нет |  |  | ']
    return '\n'.join(out) + '\n'


def _yes(v):
    return norm_key(v) in ('да', 'yes', 'истина', '1')


def _mode(text):
    out = {}
    for k, v in re.findall(r'([^\W\d_]+)\s*=\s*([\d.,]+)', text or ''):
        key = {'d': 'D', 'l': 'L', 'z': 'z', 'passes': 'passes', 'проходов': 'passes'}.get(k.lower())
        if key:
            out[key] = num(v)
    return out or None


def parse(text, line, form, site):
    errors = []
    est = {'contract': 'geometry-estimate', 'contract_version': CONTRACT_VERSION, 'site': site,
           'inquiry_ref': form['ref'], 'line_no': line['line_no'], 'origin': 'с_чертежа' if line[
               'geometry_path'] != 'A' else 'из_текста', 'stock': None, 'material_norm': None, 'datums': [],
           'features': [], 'operations': [], 'unreadables': [], 'questions': [], 'cost_down': [],
           'approval': {'status': 'draft', 'by': None, 'at': None}}
    path, note = path_for(line['geometry_path'])
    est['geometry_path'], est['note'] = path, note
    est['drawing_revision_priced_to'] = line.get('revision') if path != 'A' else None
    for i, raw in enumerate(text.splitlines(), start=1):
        s = raw.strip()
        if not s or s.startswith('#'):
            continue
        p = [x.strip() for x in s.split('|')]
        kind = norm_key(p[0])
        if kind not in KINDS:
            errors.append('строка %d: вид строки «%s» не из оценки (%s)' % (i, p[0], ', '.join(KINDS)))
            continue
        if kind != 'норма' and RX_TIME.search(' '.join(p[1:])):
            errors.append('строка %d: в оценке операций нет часов и минут — их выводит калькуляция после точки 3' % i)
            continue
        p += [''] * 9
        if kind == 'заготовка' and p[1]:
            if not p[2]:
                errors.append('строка %d: у заготовки нет источника' % i)
            est['stock'] = {'text': p[1], 'source_ref': p[2]}
        elif kind == 'норма' and p[1]:
            q = num(p[2])
            if q is None or not p[3] or not p[4]:
                errors.append('строка %d: норма — «норма | материал | число | ед. | источник»' % i)
                continue
            est['material_norm'] = {'material': p[1], 'qty': q, 'uom': p[3], 'source_ref': p[4]}
        elif kind == 'база' and p[1]:
            if norm_key(p[3]) not in ('указана', 'назначена') or not p[4]:
                errors.append('строка %d: база — «база | метка | элемент | указана или назначена | источник»' % i)
                continue
            est['datums'].append({'label': p[1], 'feature': p[2], 'basis': norm_key(p[3]), 'source_ref': p[4]})
            if norm_key(p[3]) == 'назначена':
                est['questions'].append('база %s (%s) назначена по схеме размеров — подтвердите' % (p[1], p[2]))
        elif kind == 'элемент' and p[1]:
            if not p[8]:
                errors.append('строка %d: элемент без источника не принимается' % i)
                continue
            f = {'type': p[1], 'count': int(num(p[2]) or 1), 'dimension': p[3], 'tolerance': p[4] or None,
                 'tolerance_driver': _yes(p[5]), 'surface': p[6] or None, 'reading_basis': p[7], 'source_ref': p[8]}
            if not f['tolerance']:
                est['unreadables'].append('%s %s — допуск не прочитан (%s)' % (p[1], p[3], p[8]))
            est['features'].append(f)
        elif kind == 'операция' and p[2]:
            if not p[3] or not p[7]:
                errors.append('строка %d: у операции нужны класс станка и источник' % i)
                continue
            est['operations'].append({'op': p[1], 'description': p[2], 'machine_class': p[3],
                                      'outside': _yes(p[4]), 'mode': _mode(p[5]), 'work_center': None,
                                      'assumptions': [a for a in [p[6]] if a], 'source_ref': p[7]})
        elif kind == 'нечитаемо' and p[1]:
            est['unreadables'].append(p[1] + (' (%s)' % p[2] if p[2] else ''))
        elif kind == 'вопрос' and p[1]:
            est['questions'].append(p[1])
        elif kind == 'удешевление' and p[1]:
            est['cost_down'].append(p[1])
    if not est['operations'] and not errors:
        errors.append('нет ни одной операции: «операция | 010 | Токарная | токарный | нет | … | … | источник»')
    if errors:
        raise refuse('оценка операций не принята:\n- ' + '\n- '.join(errors) + '\nИсправь файл и повтори.')
    return est


def from_routing(line, form, site, routing, norms):
    """Оценка из техпроцесса текущего изменения: шаг 7 пропускается, точка 3 — по операциям техпроцесса."""
    rows = current_routing(line, routing)['current']
    est = {'contract': 'geometry-estimate', 'contract_version': CONTRACT_VERSION, 'site': site,
           'inquiry_ref': form['ref'], 'line_no': line['line_no'], 'geometry_path': path_for(line['geometry_path'])[0],
           'drawing_revision_priced_to': line.get('revision'), 'origin': 'по_техпроцессу',
           'note': 'операции из техпроцесса %s' % routing['file'], 'stock': None, 'material_norm': None,
           'datums': [], 'features': [], 'operations': [], 'unreadables': [], 'questions': [], 'cost_down': [],
           'approval': {'status': 'draft', 'by': None, 'at': None}}
    for r in rows:
        outside = norm_key(r.get('рц')) in ('сторонняя', 'сторонний') or norm_key(r.get('класс')) == 'сторонняя'
        est['operations'].append({'op': r.get('оп'), 'description': r.get('наименование') or r.get('оп'),
                                  'machine_class': r.get('класс') or r.get('рц'), 'outside': outside,
                                  'mode': None, 'work_center': r.get('рц'), 'assumptions': [],
                                  'source_ref': '%s:строка %d' % (routing['file'], r['_row'])})
    if norms:
        for r in norms['rows']:
            if norm_key(r.get('деталь')) == norm_key(line.get('part_number')) and \
                    (not r.get('изм') or norm_key(r.get('изм')) == norm_key(line.get('revision'))):
                est['material_norm'] = {'material': r.get('материал'), 'qty': num(r.get('норма')),
                                        'uom': r.get('ед') or r.get('ед_нормы'),
                                        'source_ref': '%s:строка %d' % (norms['file'], r['_row'])}
                break
    return est


def current_routing(line, routing):
    """Строки техпроцесса детали: текущее изменение, без записанного изменения, заменённые."""
    out = {'current': [], 'unrecorded': [], 'superseded': []}
    if not routing:
        return out
    rev = norm_key(line.get('revision'))
    for r in routing['rows']:
        if norm_key(r.get('деталь')) != norm_key(line.get('part_number')):
            continue
        rr = norm_key(r.get('изм'))
        if not rr:
            out['unrecorded'].append(r)
        elif rr == rev:
            out['current'].append(r)
        else:
            out['superseded'].append(r)
    if not out['current'] and out['unrecorded']:
        out['current'] = out['unrecorded']
    return out


def show(est):
    """Оценка словами — для показа человеку перед точкой 3."""
    t = ['Оценка операций, позиция %d, путь %s, изменение чертежа %s (%s).' % (
        est['line_no'], est['geometry_path'], est.get('drawing_revision_priced_to') or 'нет', est['origin'])]
    if est.get('note'):
        t.append(est['note'] + '.')
    if est.get('stock'):
        t.append('Заготовка: %s (%s).' % (est['stock']['text'], est['stock']['source_ref']))
    mn = est.get('material_norm')
    t.append('Норма расхода: %s' % ('%s — %s %s на шт (%s).' % (mn['material'], fmt(mn['qty'], 4), mn['uom'],
                                                                mn['source_ref']) if mn else 'не задана.'))
    for d in est['datums']:
        t.append('База %s — %s, %s (%s).' % (d['label'], d['feature'], d['basis'], d['source_ref']))
    for f in est['features']:
        t.append('Элемент: %s ×%d, %s, допуск %s, %s (%s).' % (f['type'], f['count'], f['dimension'],
                                                              f['tolerance'] or 'не прочитан', f['reading_basis'],
                                                              f['source_ref']))
    for o in est['operations']:
        t.append('Операция %s %s — %s%s%s.' % (o['op'], o['description'], o['machine_class'],
                                              ', сторонняя' if o['outside'] else '',
                                              (', допущения: ' + '; '.join(o['assumptions'])) if o['assumptions']
                                              else ''))
    t.append('Не прочитано: %s.' % ('; '.join(est['unreadables']) if est['unreadables'] else 'прочитано всё'))
    if est['questions']:
        t.append('Вопросы к вам: %s.' % '; '.join(est['questions']))
    return '\n'.join(t)
