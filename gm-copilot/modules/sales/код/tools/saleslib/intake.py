# -*- coding: utf-8 -*-
"""Разбор запроса заказчика: извлечение модели → форма по договору intake-form 7+ru.1; два списка («не сказано»,
«сказано по-разному»); проверка возможностей только по сказанному; «браться/нет» по строке с условием, которое его
поменяет; письмо с вопросами — черновик, отправляет человек."""
import os
import re

from saleslib import tolerances as T
from saleslib.common import refuse, num, date, norm_key, fmt, add_workdays

CONTRACT_VERSION = '7+ru.1'
BASES = ('надпись', 'общее_примечание', 'из_текста', 'нечитаемо')
GEOMETRY = ('чертёж', '3d', 'текст', 'образец', 'обозначение')
MARKINGS = {'нет': 'нет', 'дсп': 'ДСП', 'гостайна': 'гостайна', 'секретно': 'гостайна'}
RX_MARKING = re.compile(r'\bДСП\b|[Дд]ля служебного пользования|\b[Сс]екретно\b|[Сс]овершенно секретно|'
                        r'[Оо]собой важности|[Гг]ос(?:ударственн\w+\s+)?тайн')

HEAD = {'заказчик': 'customer', 'инн': 'customer_inn', 'контакт': 'contact', 'номер запроса': 'rfq_reference',
        'срок ответа': 'response_deadline', 'процедура': 'procedure', 'нмц': 'nmc', 'гриф': 'security_marking',
        'оплата': 'payment', 'доставка': 'freight', 'упаковка': 'packaging', 'ответственность': 'liability',
        'общее примечание': 'general_notes'}
LINE = {'обозначение': 'part_number', 'наименование': 'description', 'изм': 'revision', 'количество': 'quantities',
        'материал': 'material', 'габарит': 'envelope_mm', 'процесс': 'processes', 'сертификат': 'certifications_required',
        'покрытие': 'finish', 'срок поставки': 'required_delivery', 'допуск': 'specs', 'геометрия': 'geometry_inputs',
        'риск': 'risks'}
ALIASES = {'срок отгрузки': 'срок поставки', 'изменение': 'изм', 'марка': 'материал'}
LISTS = {'general_notes', 'processes', 'certifications_required', 'specs', 'geometry_inputs', 'risks'}
TITLE = {'customer': 'заказчик', 'customer_inn': 'ИНН', 'rfq_reference': 'номер запроса', 'response_deadline':
         'срок ответа', 'procedure': 'процедура', 'nmc': 'НМЦ', 'payment': 'оплата', 'freight': 'доставка',
         'packaging': 'упаковка', 'liability': 'ответственность', 'part_number': 'обозначение', 'description':
         'наименование', 'revision': 'изменение чертежа', 'quantities': 'количество', 'material': 'материал',
         'envelope_mm': 'габарит', 'finish': 'покрытие', 'required_delivery': 'срок поставки',
         'revision_risk': 'будущее изменение чертежа', 'contact': 'контакт', 'security_marking': 'гриф'}
MISSING = {
    'payment': ('условия оплаты меняют цену денег и график поступлений', 'письмо или проект договора',
                'Уточните, пожалуйста, условия оплаты.'),
    'freight': ('доставка входит в цену или нет', 'письмо или ТЗ, условия поставки',
                'Уточните, пожалуйста, условия доставки: самовывоз или доставка, и куда.'),
    'packaging': ('упаковка входит в цену', 'письмо или ТЗ, условия поставки',
                  'Есть ли требования к упаковке, или упаковать по нашему стандарту?'),
    'liability': ('ответственность сторон меняет риск сделки', 'проект договора',
                  'Уточните, пожалуйста, условия ответственности сторон.'),
    'quantities': ('без количества нет ни наладки на штуку, ни цены', 'письмо или спецификация',
                   'Какое количество считать {po}?'),
    'material': ('без материала нет ни цены материала, ни режимов обработки', 'чертёж (графа «Материал») или ТЗ',
                 'Какой материал {po} — марка и стандарт?'),
    'revision': ('КП называет изменение чертежа, по которому оно посчитано', 'чертёж, графа «Изм.»',
                 'По какому изменению чертежа считать {chto}?'),
    'required_delivery': ('от срока зависит, выдержит ли загрузка цеха', 'письмо или ТЗ',
                          'Какой срок поставки {po}?'),
    'envelope_mm': ('без габарита нельзя проверить, войдёт ли деталь в станок', 'чертёж или ТЗ',
                    'Какой наибольший габарит детали {po}, мм?'),
}
# род названия поля — чтобы вопрос заказчику согласовался: «срок указан», «оплата указана», «количество указано»
ROD = {'customer_inn': 'м', 'nmc': 'ж', 'payment': 'ж', 'freight': 'ж', 'packaging': 'ж', 'liability': 'ж',
       'procedure': 'ж', 'part_number': 'с', 'description': 'с', 'revision': 'с', 'quantities': 'с', 'finish': 'с',
       'revision_risk': 'с'}
UKAZAN = {'м': ('указан', 'Какой верный'), 'ж': ('указана', 'Какая верная'), 'с': ('указано', 'Какое верное')}
AMBIG_WHY = {'required_delivery': 'от срока зависит, выдержит ли загрузка цеха',
             'quantities': 'от количества зависят наладка на штуку и цена',
             'material': 'материал меняет цену и режимы обработки'}
NO_MONEY = ('nmc', 'payment', 'liability', 'contact')
RX_HOURS = re.compile(r'\d\s*(?:н\.?\s?/?ч\b|нормо|час|ч\b|мин\b)|₽|\bруб', re.I)


def split_row(line):
    parts = [p.strip() for p in line.split('|')]
    while len(parts) < 4:
        parts.append('')
    return parts[0], parts[1], parts[2], parts[3]


def template(lines_count=1):
    """Заготовка извлечения: модель заполняет значение, источник «файл:место» и основу."""
    out = ['# Извлечение запроса. Строка: поле | значение | файл:место | основа.',
           '# Не нашёл в документах — оставь значение пустым, не угадывай. Одно поле нашлось в двух местах —',
           '# напиши две строки, каждую со своим источником. Часов, норм и цен здесь нет.',
           '# Допуск: значение «характеристика; вид (отверстие|вал|прочее); номинал мм; как написано», основа —',
           '# надпись | общее_примечание | из_текста | нечитаемо. Геометрия: значение — имя файла, основа —',
           '# чертёж | 3d | текст | образец | обозначение. Риск: значение — слова заказчика дословно.', '']
    for label in HEAD:
        out.append('%s |  |  | ' % label)
    for n in range(1, lines_count + 1):
        out.append('')
        for label in LINE:
            out.append('%d.%s |  |  | ' % (n, label))
    return '\n'.join(out) + '\n'


def read_text(path):
    try:
        with open(path, 'rb') as f:
            raw = f.read()
    except OSError:
        return None
    for enc in ('utf-8-sig', 'cp1251'):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    return None


def scan_marking(folder, names):
    """Гриф в текстовых документах запроса: [(файл, найденное)]."""
    hits = []
    for n in names:
        if n.lower().endswith(('.txt', '.md', '.csv')):
            t = read_text(os.path.join(folder, n)) or ''
            m = RX_MARKING.search(t)
            if m:
                hits.append((n, m.group(0)))
    return hits


def parse_source(src, docs):
    s = src.strip()
    if not s:
        return None
    if norm_key(s) == 'все документы':
        return s
    f = s.split(':', 1)
    if len(f) < 2 or not f[1].strip() or f[0].strip() not in docs:
        return None
    return s


def quantity(value):
    """«100 шт» → {qty, uom}; «100–500 шт» → {min, max, uom}; без единицы → None."""
    s = value.replace(' ', ' ')
    m = re.match(r'^\s*(\d[\d ]*)\s*(?:[-–—]|до)\s*(\d[\d ]*)\s*([^\d\s].*)?$', s)
    if m and m.group(3):
        return {'min': num(m.group(1)), 'max': num(m.group(2)), 'uom': m.group(3).strip()}
    m = re.match(r'^\s*(\d[\d ]*(?:[.,]\d+)?)\s*([^\d\s].*)?$', s)
    if m and m.group(2):
        return {'qty': num(m.group(1)), 'uom': m.group(2).strip()}
    return None


def compare_value(field, value):
    if field in ('response_deadline', 'required_delivery'):
        d = date(value)
        return d.isoformat() if d else norm_key(value)
    if field in ('envelope_mm',):
        return num(value)
    if field == 'nmc':
        return num(value)
    return norm_key(value)


def clean_value(field, value):
    if field in ('response_deadline', 'required_delivery'):
        d = date(value)
        return d.isoformat() if d else value
    if field == 'envelope_mm':
        v = num(value)
        if v is not None and re.search(r'\d\s*см\b', value):
            v *= 10
        elif v is not None and re.search(r'\d\s*м\b', value):
            v *= 1000
        return v
    if field == 'nmc':
        vat = 'без НДС' if re.search(r'без\s+НДС', value, re.I) else ('с НДС' if 'НДС' in value.upper() else None)
        return {'amount': num(value), 'currency': 'RUB', 'vat': vat}
    if field == 'procedure':
        v = norm_key(value)
        return '223' if '223' in v else ('44' if '44' in v else 'свободная')
    if field == 'security_marking':
        return MARKINGS.get(norm_key(value), value)
    return value


def parse(text, docs, answers, folder):
    """Строки извлечения → (rows, ошибки). rows: [(line_no|None, field, value, src, basis)]."""
    rows, errors = [], []
    for i, raw in enumerate(text.splitlines(), start=1):
        s = raw.strip()
        if not s or s.startswith('#'):
            continue
        label, value, src, basis = split_row(s)
        m = re.match(r'^(\d+)\.(.+)$', label)
        line_no, lab = (int(m.group(1)), m.group(2).strip()) if m else (None, label)
        table = LINE if line_no else HEAD
        field = table.get(ALIASES.get(norm_key(lab), norm_key(lab)))
        if not field:
            errors.append('строка %d: поле «%s» не из формы запроса (поля — в заготовке; часов, норм и цен в форме нет)'
                          % (i, label))
            continue
        if not value:
            continue
        source = parse_source(src, docs)
        if not source:
            errors.append('строка %d (%s): у значения нет источника «файл:место» из документов запроса' % (i, label))
            continue
        if field not in NO_MONEY and field != 'specs' and RX_HOURS.search(value):
            errors.append('строка %d (%s): в форме запроса нет часов, норм и цен — «%s» убери' % (i, label, value))
            continue
        if field == 'specs' and basis not in BASES:
            errors.append('строка %d: у допуска основа — одно из: %s' % (i, ', '.join(BASES)))
            continue
        if field == 'geometry_inputs' and basis not in GEOMETRY:
            errors.append('строка %d: у геометрии основа — одно из: %s' % (i, ', '.join(GEOMETRY)))
            continue
        if field == 'quantities' and not quantity(value):
            errors.append('строка %d: количество «%s» — нужно число и единица («100 шт»); диапазон — «100–500 шт»'
                          % (i, value))
            continue
        if field == 'quantities' and any(x is not None and x <= 0 for k, x in quantity(value).items() if k != 'uom'):
            errors.append('строка %d: количество «%s» — не больше нуля, считать нечего. Прочитано неверно — исправь '
                          'по документу; в документе так и написано — оставь значение пустым: тогда вопрос «Какое '
                          'количество рассчитать по позиции %s?» уйдёт заказчику в письме с вопросами'
                          % (i, value, line_no or '—'))
            continue
        if field == 'risks':
            fname = source.split(':', 1)[0]
            body = read_text(os.path.join(folder, fname)) if folder else None
            quote = value.strip('«»"')
            if body is not None and norm_key(quote) not in norm_key(body):
                errors.append('строка %d: слов «%s» нет в %s дословно — перепиши цитату слово в слово'
                              % (i, quote, fname))
                continue
        rows.append((line_no, field, value, source, basis, source.split(':', 1)[0] in answers))
    return rows, errors


def spec_from(value, src, basis, notes):
    parts = [p.strip() for p in value.split(';')]
    while len(parts) < 4:
        parts.append('')
    kind = norm_key(parts[1]) or 'прочее'
    if kind not in ('отверстие', 'вал', 'прочее'):
        kind = 'прочее'
    spec = {'characteristic': parts[0], 'kind': kind, 'nominal_mm': num(parts[2]),
            'as_written': parts[3], 'reading_basis': basis, 'source_ref': src}
    if basis == 'общее_примечание' and notes:
        spec['source_ref'] = '%s; %s' % (src, notes[0]['source_ref'])
    lo, hi, as_read = T.read_spec(spec, notes)
    spec.update({'lower_mm': lo, 'upper_mm': hi, 'as_read': '%s — %s' % (parts[0], as_read), 'confirmed': None})
    return spec


def pick(field, items):
    """Значения одного поля: ответы заказчика главнее; разные значения из разных мест → «по-разному»."""
    if any(a for _, _, a in items):
        items = [x for x in items if x[2]]
    seen = {}
    for value, src, _ in items:
        k = compare_value(field, value)
        seen.setdefault(k, (value, [])).__getitem__(1).append(src)
    if len(seen) == 1:
        value, srcs = list(seen.values())[0]
        return clean_value(field, value), '; '.join(srcs), None
    return None, None, [{'value': clean_value(field, v) if field != 'nmc' else v, 'source_ref': '; '.join(s)}
                        for v, s in seen.values()]


def quantities_by_source(items):
    """Количества по источникам: один набор у всех — список; разные наборы — «по-разному»."""
    if any(a for _, _, a in items):
        items = [x for x in items if x[2]]
    sets = {}
    for value, src, _ in items:
        sets.setdefault(src.split(':', 1)[0], []).append(quantity(value))
    keys = {}
    for f, qs in sets.items():
        k = tuple(sorted((q.get('qty') or q.get('min'), q.get('max'), q['uom']) for q in qs))
        keys.setdefault(k, (qs, []))[1].append(f)
    if len(keys) == 1:
        qs = list(keys.values())[0][0]
        return sorted(qs, key=lambda q: q.get('qty') or q.get('min')), None
    return None, [{'value': ', '.join('%s %s' % (fmt(q.get('qty') or q.get('min')), q['uom']) for q in qs),
                   'source_ref': ', '.join(fs)} for qs, fs in keys.values()]


def build(rows, prior):
    """Данные формы из строк. prior — прежняя форма: состояние (точки, решения, подтверждения) переносится."""
    head, lines = {}, {}
    for line_no, field, value, src, basis, ans in rows:
        if line_no is None:
            head.setdefault(field, []).append((value, src, basis, ans))
        else:
            lines.setdefault(line_no, {}).setdefault(field, []).append((value, src, basis, ans))
    form = {'field_sources': {}, 'general_notes': [], 'missing_register': [], 'ambiguous_register': []}
    ambiguous, missing = [], []
    for field in HEAD.values():
        items = head.get(field, [])
        if field == 'general_notes':
            form['general_notes'] = [{'text': v, 'source_ref': s} for v, s, _, _ in items]
            continue
        if not items:
            form[field] = None
            if field in MISSING:
                missing.append((None, field))
            continue
        value, src, found = pick(field, [(v, s, a) for v, s, _, a in items])
        form[field] = value
        if found:
            ambiguous.append((None, field, found))
        else:
            form['field_sources'][field] = src
    if form.get('procedure') is None:
        form['procedure_note'] = 'процедура не названа — считаю свободной'
        form['procedure'] = 'свободная'
    prior_lines = {ln['line_no']: ln for ln in (prior or {}).get('line_items', [])}
    form['line_items'] = []
    for n in sorted(lines):
        f = lines[n]
        ln = {'line_no': n, 'field_sources': {}}
        for field in LINE.values():
            items = f.get(field, [])
            if field == 'specs':
                ln['specs'] = [spec_from(v, s, b, form['general_notes']) for v, s, b, _ in items]
                continue
            if field == 'geometry_inputs':
                ln['geometry_inputs'] = [{'name': v, 'type': b, 'source_ref': s} for v, s, b, _ in items]
                continue
            if field == 'risks':
                # ответ заказчика с основой «снят» закрывает риск будущего изменения
                closed = any(a and norm_key(b) == 'снят' for _, _, b, a in items)
                ln['risks'] = [] if closed else [{'text': v.strip('«»"'), 'source_ref': s} for v, s, _, _ in items]
                continue
            if field in LISTS:
                ln[field] = sorted(set(v for v, _, _, _ in items))
                if items:
                    ln['field_sources'][field] = '; '.join(sorted(set(s for _, s, _, _ in items)))
                continue
            if field == 'quantities':
                qs, found = quantities_by_source([(v, s, a) for v, s, _, a in items]) if items else (None, None)
                ln['quantities'] = qs or []
                if found:
                    ambiguous.append((n, field, found))
                elif items:
                    ln['field_sources'][field] = '; '.join(sorted(set(s for _, s, _, _ in items)))
                else:
                    missing.append((n, field))
                continue
            if not items:
                ln[field] = None
                if field in MISSING and field != 'revision':
                    missing.append((n, field))
                continue
            value, src, found = pick(field, [(v, s, a) for v, s, _, a in items])
            ln[field] = value
            if found:
                ambiguous.append((n, field, found))
            else:
                ln['field_sources'][field] = src
        ln['geometry_path'] = geometry_path(ln['geometry_inputs'])
        if ln['revision'] is None and ln['geometry_path'] in ('C2', 'B') and \
                not any(a[0] == n and a[1] == 'revision' for a in ambiguous):
            missing.append((n, 'revision'))
        for r in ln['risks']:
            missing.append((n, 'revision_risk', r))
        old = prior_lines.get(n, {})
        ln['line_recommendation'] = old.get('line_recommendation')
        ln['line_bid_decision'] = old.get('line_bid_decision', 'draft')
        carry_confirmations(ln['specs'], old.get('specs', []))
        form['line_items'].append(ln)
    no = 0
    for s in form['line_items']:
        for sp in s['specs']:
            no += 1
            sp['no'] = no
    q = 0
    for item in missing:
        q += 1
        line_no, field = item[0], item[1]
        if field == 'revision_risk':
            r = item[2]
            form['missing_register'].append({
                'no': q, 'line_no': line_no, 'field': field,
                'why_it_matters': 'КП, посчитанное по изменению, которое скоро заменят, посчитано не на ту деталь',
                'should_have_come_from': 'слова заказчика: «%s» (%s)' % (r['text'], r['source_ref']),
                'question': '%s: «%s». Считать по нынешнему изменению чертежа или дождаться нового?' % (
                    'В запросе сказано' if len(form['line_items']) < 2 else
                    'По %s в запросе сказано' % oboznachenie(form, line_no), r['text'])})
            continue
        why, where, question = MISSING[field]
        form['missing_register'].append({'no': q, 'line_no': line_no, 'field': field, 'why_it_matters': why,
                                         'should_have_come_from': where,
                                         'question': question.format(po='по %s' % oboznachenie(form, line_no),
                                                                     chto=oboznachenie(form, line_no, 'вин'))})
    for line_no, field, found in ambiguous:
        q += 1
        form['ambiguous_register'].append({
            'no': q, 'line_no': line_no, 'field': field, 'values_found': found,
            'why_it_matters': AMBIG_WHY.get(field, 'значение войдёт в КП, выбирать за заказчика нельзя'),
            'question': vopros_raznoe(form, line_no, field, found),
            'question_kp': vopros_raznoe(form, line_no, field, found, kp=True)})
    return form


def oboznachenie(form, line_no, padezh='дат'):
    """Как назвать позицию в вопросе заказчику: обозначением детали («по ВА.301.015»), без него — номером."""
    for ln in form.get('line_items') or []:
        if ln.get('line_no') == line_no and ln.get('part_number'):
            return ln['part_number']
    return ('позиции %s' if padezh == 'дат' else 'позицию %s') % line_no


def i_spisok(vals):
    vals = [str(v) for v in vals]
    return ', '.join(vals[:-1]) + ' и ' + vals[-1] if len(vals) > 1 else ''.join(vals)


def vopros_raznoe(form, line_no, field, found, kp=False):
    """«Срок поставки по ВА.301.015 в запросе указан дважды — 28.02.2027 и 15.03.2027. Какой верный?» Откуда каждое
    значение (файл и место) — в форме, у значений; заказчику наши файлы не называются."""
    ukazan, kakoy = UKAZAN[ROD.get(field, 'м')]
    skolko = {2: 'дважды', 3: 'трижды'}.get(len(found), 'по-разному')
    chto = TITLE.get(field, field) + (' по %s' % oboznachenie(form, line_no) if line_no else '')
    vals = i_spisok(shown(v['value']) for v in found)
    if kp:
        return '%s в запросе %s %s (%s) — ждём, %s' % (chto, ukazan, skolko, vals, kakoy.lower())
    return '%s в запросе %s %s — %s. %s?' % (chto[:1].upper() + chto[1:], ukazan, skolko, vals, kakoy)


    return form


def shown(value):
    """Значение для письма человеку: дата — «15.03.2027», деньги — сумма."""
    if isinstance(value, dict):
        return fmt(value.get('amount'))
    if isinstance(value, str) and re.match(r'^\d{4}-\d{2}-\d{2}$', value):
        return date(value).strftime('%d.%m.%Y')
    return value


def carry_confirmations(specs, old_specs):
    """Подтверждение допуска переносится, только если допуск прочитан так же и из того же места."""
    def key(s):
        return (s.get('characteristic'), s.get('nominal_mm'), s.get('as_written'), s.get('reading_basis'),
                s.get('source_ref'), s.get('lower_mm'), s.get('upper_mm'))
    old = {key(s): s.get('confirmed') for s in old_specs}
    for s in specs:
        if old.get(key(s)):
            s['confirmed'] = old[key(s)]


def geometry_path(inputs):
    types = {g['type'] for g in inputs}
    if 'чертёж' in types:
        return 'B' if 'образец' in types else 'C2'
    if '3d' in types:
        return 'C1'
    if 'текст' in types:
        return 'A'
    return 'none'


def validate(form):
    errors = []
    if not form.get('customer'):
        errors.append('заказчик не найден ни в одном документе — без него форма не пишется')
    if not form.get('security_marking'):
        errors.append('нет строки «гриф»: посмотри первые листы каждого документа; грифа нет — «гриф | нет | все '
                      'документы | просмотрено»')
    if not form['line_items']:
        errors.append('нет ни одной строки детали (поля «1.наименование», «1.количество» …)')
    for ln in form['line_items']:
        if not ln.get('description'):
            errors.append('у позиции %d нет наименования' % ln['line_no'])
    return errors


# ---------------------------------------------------------------- возможности и «браться/нет»

def _match(value, names):
    """Совпадение словом целиком: «45» не находится внутри «ГОСТ 4543-2016»."""
    v = norm_key(value)
    for n in names:
        k = norm_key(n)
        if k and (re.search(r'(?<![\w.-])%s(?![\w.-])' % re.escape(k), v) or
                  re.search(r'(?<![\w.-])%s(?![\w.-])' % re.escape(v), k)):
            return n
    return None


def evaluate(ln, profile, received, override=None):
    """Строка против возможностей площадки. Только по сказанному: пустое поле — «зависит от вопроса», не стоп.
    → (рекомендация, нарушения, зависит_от[поле])."""
    get = dict(ln)
    get.update(override or {})
    viol, depends = [], []
    if not profile:
        return 'bid', [], []
    procs = profile.get('processes') or {}
    best = []
    if get.get('processes'):
        for p in get['processes']:
            hit = _match(p, procs)
            if hit is None:
                viol.append({'constraint': 'процесс «%s»' % p, 'requested': p, 'capability': 'на площадке нет',
                             'source': 'профиль: processes', 'hard': True, 'field': 'processes'})
            elif procs[hit].get('best_it'):
                best.append(procs[hit]['best_it'])
    else:
        depends.append('processes')
    env, top = get.get('envelope_mm'), profile.get('max_envelope_mm')
    if env is None:
        depends.append('envelope_mm')
    elif top is not None and env > top:
        viol.append({'constraint': 'наибольший габарит', 'requested': '%s мм' % fmt(env),
                     'capability': 'до %s мм' % fmt(top), 'source': 'профиль: max_envelope_mm', 'hard': True,
                     'field': 'envelope_mm'})
    held = profile.get('certifications') or []
    for c in get.get('certifications_required') or []:
        if not _match(c, held):
            viol.append({'constraint': 'сертификат или допуск «%s»' % c, 'requested': c, 'capability': 'нет',
                         'source': 'профиль: certifications', 'hard': True, 'field': 'certifications_required'})
    mats = profile.get('materials')
    if get.get('material') is None:
        depends.append('material')
    elif mats and not _match(get['material'], mats):
        viol.append({'constraint': 'материал', 'requested': get['material'], 'capability': 'не обрабатывали',
                     'source': 'профиль: materials', 'hard': False, 'field': 'material'})
    if best:
        top_it = min(best)
        for s in ln.get('specs', []):
            if s.get('lower_mm') is None or s.get('nominal_mm') is None:
                continue
            need = T.grade_of_band(s['upper_mm'] - s['lower_mm'], s['nominal_mm'])
            if need is None or need < top_it:
                viol.append({'constraint': 'допуск: %s' % s['as_read'], 'requested': 'квалитет %s' % (
                    need if need else 'точнее 5'), 'capability': 'достигнуто IT%d' % top_it,
                    'source': 'профиль: processes.best_it', 'hard': False, 'field': 'specs'})
    lead = profile.get('min_lead_workdays')
    rd = date(get.get('required_delivery')) if get.get('required_delivery') else None
    if rd is None:
        depends.append('required_delivery')
    elif lead and received:
        earliest = add_workdays(received, int(lead), set(profile.get('holidays') or []))
        if rd < earliest:
            viol.append({'constraint': 'срок поставки', 'requested': rd.isoformat(),
                         'capability': 'не раньше %s (%d раб. дн.)' % (earliest.isoformat(), lead),
                         'source': 'профиль: min_lead_workdays', 'hard': False, 'field': 'required_delivery'})
    rec = 'no_bid' if any(v['hard'] for v in viol) else 'bid'
    return rec, viol, depends


def _short(rec, viol):
    soft = [v['constraint'] for v in viol if not v['hard']]
    hard = [v['constraint'] for v in viol if v['hard']]
    if hard:
        return 'no_bid (%s)' % '; '.join(hard)
    return 'bid' + (' с оговоркой: %s' % '; '.join(soft) if soft else '')


def score(form, profile, received, history, where=None):
    """Рекомендация по строкам и запросу, нарушения, «что изменит». profile — возможности цеха (None — не заданы).
    where — где искали: {'caps': почему возможностей нет, 'history': где искали историю (None — не искали),
    'history_none': почему не искали}. Отрицание без места поиска не пишется."""
    where = where or {}
    viol_all, reasoning, would = [], [], []
    questions = form['missing_register'] + form['ambiguous_register']
    recs = []
    for ln in form['line_items']:
        rec, viol, depends = evaluate(ln, profile, received)
        ln['line_recommendation'] = rec
        recs.append(rec)
        for v in viol:
            viol_all.append(dict(v, line_no=ln['line_no']))
        for q in questions:
            if q['line_no'] not in (None, ln['line_no']):
                continue
            would.append({'question': q['no'], 'line': ln['line_no'] if q['line_no'] else 'все',
                          'becomes': _becomes(q, ln, profile, received)})
        for v in viol:
            if v['hard']:
                would.append({'question': 'условие строки %d' % ln['line_no'], 'line': ln['line_no'],
                              'becomes': 'bid, если %s в пределах «%s»' % (v['constraint'], v['capability'])})
        for f in depends:
            if not any(q['line_no'] == ln['line_no'] and q['field'] == f for q in questions) and f == 'processes':
                reasoning.append('Позиция %d: виды обработки не названы — процесс не проверялся.' % ln['line_no'])
    if not profile:
        reasoning.append('Возможности цеха не проверялись: %s.' % (
            where.get('caps') or 'возможностей цеха (виды обработки, наибольший габарит, материалы, сроки) нет'))
    if not where.get('history'):
        reasoning.append('Историю закрытых заказов не смотрел: %s — рекомендация только по возможностям и '
                         'срокам.' % (where.get('history_none') or 'выгрузки факта закрытых заказов не переданы'))
    else:
        for ln in form['line_items']:
            same = [h for h in history if norm_key(h['part']) == norm_key(ln.get('part_number'))]
            if same:
                reasoning.append('Позиция %d: аналоги — %s.' % (ln['line_no'], '; '.join(
                    '%s, закрыт %s (%s мес. назад)' % (h['order'], h['closed'], h['age_months']) for h in same)))
            else:
                reasoning.append('Позиция %d: аналоги — в %s закрытых заказов по детали %s нет.' % (
                    ln['line_no'], where['history'], ln.get('part_number') or '—'))
    if all(r == 'bid' for r in recs):
        overall = 'bid'
    elif all(r == 'no_bid' for r in recs):
        overall = 'no_bid'
    else:
        overall = 'partial'
    for ln in form['line_items']:
        reasoning.append('Позиция %d: %s.' % (ln['line_no'], _short(ln['line_recommendation'], [
            v for v in viol_all if v['line_no'] == ln['line_no']])))
    form.update({'recommendation': overall, 'recommendation_reasoning': reasoning,
                 'constraint_violations': viol_all, 'recommendation_provisional': bool(questions),
                 'would_change_recommendation': would,
                 'hard_disqualifier_stopped': all(r == 'no_bid' for r in recs)})
    return form


def _becomes(q, ln, profile, received):
    f = q['field']
    if q.get('values_found'):
        outs = []
        for v in q['values_found']:
            val = v['value']
            if f == 'quantities':
                outs.append('при «%s» — рекомендация не меняется, меняется цена' % val)
                continue
            rec, viol, _ = evaluate(ln, profile, received, {f: val})
            outs.append('при «%s» — %s' % (shown(val), _short(rec, viol)))
        return '; '.join(outs)
    if f == 'envelope_mm' and profile and profile.get('max_envelope_mm') is not None:
        return 'no_bid, если габарит больше %s мм; иначе bid' % fmt(profile['max_envelope_mm'])
    if f == 'material' and profile and profile.get('materials'):
        return 'bid, если материал из обрабатываемых (%s); иначе bid с оговоркой «не обрабатывали»' % ', '.join(
            profile['materials'])
    if f == 'required_delivery' and profile and profile.get('min_lead_workdays') and received:
        earliest = add_workdays(received, int(profile['min_lead_workdays']), set(profile.get('holidays') or []))
        return 'bid; срок раньше %s — оговорка «тесный срок»' % earliest.isoformat()
    if f == 'revision_risk':
        return 'рекомендация не меняется; если чертёж изменят — КП пересчитывается по новому изменению'
    return 'рекомендация не меняется; ответ войдёт в КП (в цену или в исключения)'


def term_clashes(form, profile):
    std = (profile or {}).get('standard_terms') or {}
    out = []
    for t in ('payment', 'freight', 'packaging', 'liability'):
        if form.get(t) and std.get(t) and norm_key(form[t]) != norm_key(std[t]):
            out.append({'term': t, 'customer': form[t], 'standard': std[t]})
    return out


def letter(form):
    """Письмо с вопросами — черновик: по номерам, оба списка. Хранится дословно."""
    qs = sorted(form['missing_register'] + form['ambiguous_register'], key=lambda q: q['no'])
    if not qs:
        return ''
    head = 'Здравствуйте!\n\nСпасибо за запрос%s. Чтобы рассчитать точно, просим уточнить:\n\n' % (
        ' № %s' % form['rfq_reference'] if form.get('rfq_reference') else '')
    body = '\n'.join('%d. %s' % (q['no'], q['question']) for q in qs)
    tail = '\n\nПосле ответа подготовим коммерческое предложение.\n'
    if form.get('procedure') in ('223', '44'):
        tail += ('\n(Закупка по %s-ФЗ: вопросы направляются запросом разъяснений через электронную площадку.)\n'
                 % form['procedure'])
    return head + body + tail
