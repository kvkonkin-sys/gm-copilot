'use strict';
// Разбор запроса заказчика — перенос intake.py (эталон — он, рядом): извлечение модели → форма по договору
// intake-form 7+ru.1; «не сказано» и «сказано по-разному»; проверка возможностей только по сказанному;
// «браться/нет» по строке; письмо с вопросами — черновик. Правила — в шапке intake.py.
const fs = require('fs');
const C = require('./common.cjs');
const T_ = require('./tolerances.cjs');

const { PyError, re, str, ospath, pyStr } = C._sovm;
const { refuse, num, date, norm_key, fmt, add_workdays, T, N, fl, g, G, I, D, pct, keys, pset, sorted, sortedSet,
  splitlines, cmpVal, own } = C;

const E = module.exports;
E.T = T_;

E.CONTRACT_VERSION = '7+ru.1';
E.BASES = ['надпись', 'общее_примечание', 'из_текста', 'нечитаемо'];
E.GEOMETRY = ['чертёж', '3d', 'текст', 'образец', 'обозначение'];
E.MARKINGS = { 'нет': 'нет', 'дсп': 'ДСП', 'гостайна': 'гостайна', 'секретно': 'гостайна' };
E.RX_MARKING = re.compile(String.raw`\bДСП\b|[Дд]ля служебного пользования|\b[Сс]екретно\b|[Сс]овершенно секретно|`
  + String.raw`[Оо]собой важности|[Гг]ос(?:ударственн\w+\s+)?тайн`);
E.HEAD = D([['заказчик', 'customer'], ['инн', 'customer_inn'], ['контакт', 'contact'], ['номер запроса', 'rfq_reference'],
  ['срок ответа', 'response_deadline'], ['процедура', 'procedure'], ['нмц', 'nmc'], ['гриф', 'security_marking'],
  ['оплата', 'payment'], ['доставка', 'freight'], ['упаковка', 'packaging'], ['ответственность', 'liability'],
  ['общее примечание', 'general_notes']]);
E.LINE = D([['обозначение', 'part_number'], ['наименование', 'description'], ['изм', 'revision'],
  ['количество', 'quantities'], ['материал', 'material'], ['габарит', 'envelope_mm'], ['процесс', 'processes'],
  ['сертификат', 'certifications_required'], ['покрытие', 'finish'], ['срок поставки', 'required_delivery'],
  ['допуск', 'specs'], ['геометрия', 'geometry_inputs'], ['риск', 'risks']]);
E.ALIASES = { 'срок отгрузки': 'срок поставки', 'изменение': 'изм', 'марка': 'материал' };
E.LISTS = new Set(['general_notes', 'processes', 'certifications_required', 'specs', 'geometry_inputs', 'risks']);
E.TITLE = { customer: 'заказчик', customer_inn: 'ИНН', rfq_reference: 'номер запроса', response_deadline: 'срок ответа',
  procedure: 'процедура', nmc: 'НМЦ', payment: 'оплата', freight: 'доставка', packaging: 'упаковка',
  liability: 'ответственность', part_number: 'обозначение', description: 'наименование', revision: 'изменение чертежа',
  quantities: 'количество', material: 'материал', envelope_mm: 'габарит', finish: 'покрытие',
  required_delivery: 'срок поставки', revision_risk: 'будущее изменение чертежа', contact: 'контакт',
  security_marking: 'гриф' };
E.MISSING = {
  payment: ['условия оплаты меняют цену денег и график поступлений', 'письмо или проект договора',
    'Уточните, пожалуйста, условия оплаты.'],
  freight: ['доставка входит в цену или нет', 'письмо или ТЗ, условия поставки',
    'Уточните, пожалуйста, условия доставки: самовывоз или доставка, и куда.'],
  packaging: ['упаковка входит в цену', 'письмо или ТЗ, условия поставки',
    'Есть ли требования к упаковке, или упаковать по нашему стандарту?'],
  liability: ['ответственность сторон меняет риск сделки', 'проект договора',
    'Уточните, пожалуйста, условия ответственности сторон.'],
  quantities: ['без количества нет ни наладки на штуку, ни цены', 'письмо или спецификация', 'Какое количество считать {po}?'],
  material: ['без материала нет ни цены материала, ни режимов обработки', 'чертёж (графа «Материал») или ТЗ',
    'Какой материал {po} — марка и стандарт?'],
  revision: ['КП называет изменение чертежа, по которому оно посчитано', 'чертёж, графа «Изм.»',
    'По какому изменению чертежа считать {chto}?'],
  required_delivery: ['от срока зависит, выдержит ли загрузка цеха', 'письмо или ТЗ', 'Какой срок поставки {po}?'],
  envelope_mm: ['без габарита нельзя проверить, войдёт ли деталь в станок', 'чертёж или ТЗ',
    'Какой наибольший габарит детали {po}, мм?'],
};
E.ROD = { customer_inn: 'м', nmc: 'ж', payment: 'ж', freight: 'ж', packaging: 'ж', liability: 'ж', procedure: 'ж',
  part_number: 'с', description: 'с', revision: 'с', quantities: 'с', finish: 'с', revision_risk: 'с' };
E.UKAZAN = { 'м': ['указан', 'Какой верный'], 'ж': ['указана', 'Какая верная'], 'с': ['указано', 'Какое верное'] };
E.AMBIG_WHY = { required_delivery: 'от срока зависит, выдержит ли загрузка цеха',
  quantities: 'от количества зависят наладка на штуку и цена', material: 'материал меняет цену и режимы обработки' };
E.NO_MONEY = ['nmc', 'payment', 'liability', 'contact'];
E.RX_HOURS = re.compile(String.raw`\d\s*(?:н\.?\s?/?ч\b|нормо|час|ч\b|мин\b)|₽|\bруб`, re.I);

const dget = (o, k, d = null) => (own(o, k) ? o[k] : d);   // dict.get у словарей программы

function split_row(line) {
  const parts = line.split('|').map((p) => str.strip(p));
  while (parts.length < 4) parts.push('');
  return [parts[0], parts[1], parts[2], parts[3]];
}

/** Заготовка извлечения. */
function template(lines_count = 1) {
  const out = ['# Извлечение запроса. Строка: поле | значение | файл:место | основа.',
    '# Не нашёл в документах — оставь значение пустым, не угадывай. Одно поле нашлось в двух местах —',
    '# напиши две строки, каждую со своим источником. Часов, норм и цен здесь нет.',
    '# Допуск: значение «характеристика; вид (отверстие|вал|прочее); номинал мм; как написано», основа —',
    '# надпись | общее_примечание | из_текста | нечитаемо. Геометрия: значение — имя файла, основа —',
    '# чертёж | 3d | текст | образец | обозначение. Риск: значение — слова заказчика дословно.', ''];
  for (const label of keys(E.HEAD)) out.push(pct('%s |  |  | ', [label]));
  for (let n = 1; n <= lines_count; n++) {
    out.push('');
    for (const label of keys(E.LINE)) out.push(pct('%d.%s |  |  | ', [n, label]));
  }
  return out.join('\n') + '\n';
}

let CP1251 = null;
function cp1251(b) {
  if (!CP1251) {
    CP1251 = [];
    for (let x = 0x80; x <= 0xff; x++) {
      try {
        CP1251.push(C.Z.dekodirovat(Buffer.from([0xc0, x]))[0].slice(1));
      } catch (e) {
        CP1251.push(null);
      }
    }
  }
  let out = '';
  for (const x of b) {
    if (x < 0x80) out += String.fromCharCode(x);
    else if (CP1251[x - 0x80] === null) return null;
    else out += CP1251[x - 0x80];
  }
  return out;
}

/** Текст документа: UTF-8 (с меткой или без) или Windows-1251; не читается — None. */
function read_text(p) {
  let raw;
  try {
    raw = fs.readFileSync(p);
  } catch (e) {
    return null;
  }
  let b = raw;
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) b = b.subarray(3);
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(b);
  } catch (e) { /* дальше — Windows-1251 */ }
  return cp1251(raw);
}

/** Гриф в текстовых документах запроса: [[файл, найденное]]. */
function scan_marking(folder, names) {
  const hits = [];
  for (const n of names) {
    const ln = str.lower(n);
    if (['.txt', '.md', '.csv'].some((x) => ln.endsWith(x))) {
      const t = read_text(ospath.join(folder, n)) || '';
      const m = E.RX_MARKING.search(t);
      if (m) hits.push([n, m.group(0)]);
    }
  }
  return hits;
}

function parse_source(src, docs) {
  const s = str.strip(src);
  if (!s) return null;
  if (norm_key(s) === 'все документы') return s;
  const f = str.split(s, ':', 1);
  if (f.length < 2 || !str.strip(f[1]) || !own(docs, str.strip(f[0]))) return null;
  return s;
}

const RX_DIAPAZON = re.compile(String.raw`^\s*(\d[\d ]*)\s*(?:[-–—]|до)\s*(\d[\d ]*)\s*([^\d\s].*)?$`);
const RX_KOL = re.compile(String.raw`^\s*(\d[\d ]*(?:[.,]\d+)?)\s*([^\d\s].*)?$`);

/** «100 шт» → {qty, uom}; «100–500 шт» → {min, max, uom}; без единицы → None. */
function quantity(value) {
  const s = value.split(' ').join(' ');
  let m = RX_DIAPAZON.match(s);
  if (m && m.group(3)) return D([['min', fl(num(m.group(1)))], ['max', fl(num(m.group(2)))], ['uom', str.strip(m.group(3))]]);
  m = RX_KOL.match(s);
  if (m && m.group(2)) return D([['qty', fl(num(m.group(1)))], ['uom', str.strip(m.group(2))]]);
  return null;
}

function compare_value(field, value) {
  if (field === 'response_deadline' || field === 'required_delivery') {
    const d = date(value);
    return d ? d.isoformat() : norm_key(value);
  }
  if (field === 'envelope_mm' || field === 'nmc') return num(value);
  return norm_key(value);
}

const RX_SM = re.compile(String.raw`\d\s*см\b`);
const RX_M = re.compile(String.raw`\d\s*м\b`);
const RX_BEZ_NDS = re.compile(String.raw`без\s+НДС`, re.I);

function clean_value(field, value) {
  if (field === 'response_deadline' || field === 'required_delivery') {
    const d = date(value);
    return d ? d.isoformat() : value;
  }
  if (field === 'envelope_mm') {
    let v = num(value);
    if (v !== null && RX_SM.search(value)) v *= 10;
    else if (v !== null && RX_M.search(value)) v *= 1000;
    return fl(v);
  }
  if (field === 'nmc') {
    const vat = RX_BEZ_NDS.search(value) ? 'без НДС' : (str.upper(value).includes('НДС') ? 'с НДС' : null);
    return D([['amount', fl(num(value))], ['currency', 'RUB'], ['vat', vat]]);
  }
  if (field === 'procedure') {
    const v = norm_key(value);
    return v.includes('223') ? '223' : (v.includes('44') ? '44' : 'свободная');
  }
  if (field === 'security_marking') return dget(E.MARKINGS, norm_key(value), value);
  return value;
}

const RX_NOMER_POLYA = re.compile(String.raw`^(\d+)\.(.+)$`);

/** Строки извлечения → [rows, ошибки]. rows: [[line_no|None, field, value, src, basis, из ответа]]. */
function parse(text, docs, answers, folder) {
  const rows = [], errors = [];
  splitlines(text).forEach((raw, k) => {
    const i = k + 1;
    const s = str.strip(raw);
    if (!s || s.startsWith('#')) return;
    const [label, value, src, basis] = split_row(s);
    const m = RX_NOMER_POLYA.match(label);
    const [line_no, lab] = m ? [Number(m.group(1)), str.strip(m.group(2))] : [null, label];
    const table = line_no ? E.LINE : E.HEAD;
    const nk = norm_key(lab);
    const field = dget(table, dget(E.ALIASES, nk, nk));
    if (!field) {
      errors.push(pct('строка %d: поле «%s» не из формы запроса (поля — в заготовке; часов, норм и цен в форме нет)', [i, label]));
      return;
    }
    if (!value) return;
    const source = parse_source(src, docs);
    if (!source) {
      errors.push(pct('строка %d (%s): у значения нет источника «файл:место» из документов запроса', [i, label]));
      return;
    }
    if (!E.NO_MONEY.includes(field) && field !== 'specs' && E.RX_HOURS.search(value)) {
      errors.push(pct('строка %d (%s): в форме запроса нет часов, норм и цен — «%s» убери', [i, label, value]));
      return;
    }
    if (field === 'specs' && !E.BASES.includes(basis)) {
      errors.push(pct('строка %d: у допуска основа — одно из: %s', [i, E.BASES.join(', ')]));
      return;
    }
    if (field === 'geometry_inputs' && !E.GEOMETRY.includes(basis)) {
      errors.push(pct('строка %d: у геометрии основа — одно из: %s', [i, E.GEOMETRY.join(', ')]));
      return;
    }
    if (field === 'quantities' && !quantity(value)) {
      errors.push(pct('строка %d: количество «%s» — нужно число и единица («100 шт»); диапазон — «100–500 шт»', [i, value]));
      return;
    }
    if (field === 'quantities' && C.items(quantity(value)).some(([kk, x]) => kk !== 'uom' && x !== null && N(x) <= 0)) {
      errors.push(pct('строка %d: количество «%s» — не больше нуля, считать нечего. Прочитано неверно — исправь '
        + 'по документу; в документе так и написано — оставь значение пустым: тогда вопрос «Какое '
        + 'количество рассчитать по позиции %s?» уйдёт заказчику в письме с вопросами', [i, value, line_no || '—']));
      return;
    }
    if (field === 'risks') {
      const fname = str.split(source, ':', 1)[0];
      const body = folder ? read_text(ospath.join(folder, fname)) : null;
      const quote = str.strip(value, '«»"');
      if (body !== null && !norm_key(body).includes(norm_key(quote))) {
        errors.push(pct('строка %d: слов «%s» нет в %s дословно — перепиши цитату слово в слово', [i, quote, fname]));
        return;
      }
    }
    rows.push([line_no, field, value, source, basis, answers.has(str.split(source, ':', 1)[0])]);
  });
  return [rows, errors];
}

function spec_from(value, src, basis, notes) {
  const parts = value.split(';').map((x) => str.strip(x));
  while (parts.length < 4) parts.push('');
  let kind = norm_key(parts[1]) || 'прочее';
  if (!['отверстие', 'вал', 'прочее'].includes(kind)) kind = 'прочее';
  const spec = D([['characteristic', parts[0]], ['kind', kind], ['nominal_mm', fl(num(parts[2]))],
    ['as_written', parts[3]], ['reading_basis', basis], ['source_ref', src]]);
  if (basis === 'общее_примечание' && notes.length) spec.source_ref = pct('%s; %s', [src, I(notes[0], 'source_ref')]);
  const [lo, hi, as_read] = T_.read_spec(spec, notes);
  Object.assign(spec, { lower_mm: fl(lo), upper_mm: fl(hi), as_read: pct('%s — %s', [parts[0], as_read]), confirmed: null });
  return spec;
}

/** Значения одного поля: ответы заказчика главнее; разные значения из разных мест → «по-разному». */
function pick(field, items) {
  if (items.some((x) => x[2])) items = items.filter((x) => x[2]);
  const seen = new Map();
  for (const [value, src] of items) {
    const k = compare_value(field, value);
    if (!seen.has(k)) seen.set(k, [value, []]);
    seen.get(k)[1].push(src);
  }
  if (seen.size === 1) {
    const [value, srcs] = [...seen.values()][0];
    return [clean_value(field, value), srcs.join('; '), null];
  }
  return [null, null, [...seen.values()].map(([v, s]) => D([['value', field !== 'nmc' ? clean_value(field, v) : v],
    ['source_ref', s.join('; ')]]))];
}

const qk = (q) => (T(G(q, 'qty')) ? q.qty : G(q, 'min'));

/** Количества по источникам: один набор у всех — список; разные наборы — «по-разному». */
function quantities_by_source(items) {
  if (items.some((x) => x[2])) items = items.filter((x) => x[2]);
  const sets = D([]);
  for (const [value, src] of items) C.setdefault(sets, str.split(src, ':', 1)[0], []).push(quantity(value));
  const kl = new Map();
  for (const f of keys(sets)) {
    const qs = sets[f];
    const t = sorted(qs.map((q) => [N(qk(q)), N(G(q, 'max')), I(q, 'uom')]));
    const k = JSON.stringify(t);
    if (!kl.has(k)) kl.set(k, [qs, []]);
    kl.get(k)[1].push(f);
  }
  if (kl.size === 1) {
    const qs = [...kl.values()][0][0];
    return [sorted(qs, (q) => N(qk(q))), null];
  }
  return [null, [...kl.values()].map(([qs, fs]) => D([['value', qs.map((q) => pct('%s %s', [fmt(qk(q)), q.uom])).join(', ')],
    ['source_ref', fs.join(', ')]]))];
}

const fmtPo = (t, po, chto) => t.split('{po}').join(po).split('{chto}').join(chto);

/** Данные формы из строк. prior — прежняя форма: состояние переносится. */
function build(rows, prior) {
  const head = D([]), lines = new Map();
  for (const [line_no, field, value, src, basis, ans] of rows) {
    if (line_no === null) C.setdefault(head, field, []).push([value, src, basis, ans]);
    else {
      if (!lines.has(line_no)) lines.set(line_no, D([]));
      C.setdefault(lines.get(line_no), field, []).push([value, src, basis, ans]);
    }
  }
  const form = D([['field_sources', D([])], ['general_notes', []], ['missing_register', []], ['ambiguous_register', []]]);
  const ambiguous = [], missing = [];
  for (const field of C.values(E.HEAD)) {
    const items = dget(head, field, []);
    if (field === 'general_notes') {
      form.general_notes = items.map(([v, s]) => D([['text', v], ['source_ref', s]]));
      continue;
    }
    if (!items.length) {
      pset(form, field, null);
      if (own(E.MISSING, field)) missing.push([null, field]);
      continue;
    }
    const [value, src, found] = pick(field, items.map(([v, s, , a]) => [v, s, a]));
    pset(form, field, value);
    if (found) ambiguous.push([null, field, found]);
    else pset(form.field_sources, field, src);
  }
  if (form.procedure === null) {
    form.procedure_note = 'процедура не названа — считаю свободной';
    form.procedure = 'свободная';
  }
  const prior_lines = new Map();
  for (const ln of g(T(prior) ? prior : {}, 'line_items', [])) prior_lines.set(N(I(ln, 'line_no')), ln);
  form.line_items = [];
  for (const n of [...lines.keys()].sort((a, b) => a - b)) {
    const f = lines.get(n);
    const ln = D([['line_no', n], ['field_sources', D([])]]);
    for (const field of C.values(E.LINE)) {
      const items = dget(f, field, []);
      if (field === 'specs') {
        ln.specs = items.map(([v, s, b]) => spec_from(v, s, b, form.general_notes));
        continue;
      }
      if (field === 'geometry_inputs') {
        ln.geometry_inputs = items.map(([v, s, b]) => D([['name', v], ['type', b], ['source_ref', s]]));
        continue;
      }
      if (field === 'risks') {
        const closed = items.some(([, , b, a]) => a && norm_key(b) === 'снят');
        ln.risks = closed ? [] : items.map(([v, s]) => D([['text', str.strip(v, '«»"')], ['source_ref', s]]));
        continue;
      }
      if (E.LISTS.has(field)) {
        pset(ln, field, sortedSet(items.map((x) => x[0])));
        if (items.length) pset(ln.field_sources, field, sortedSet(items.map((x) => x[1])).join('; '));
        continue;
      }
      if (field === 'quantities') {
        const [qs, found] = items.length ? quantities_by_source(items.map(([v, s, , a]) => [v, s, a])) : [null, null];
        ln.quantities = qs || [];
        if (found) ambiguous.push([n, field, found]);
        else if (items.length) pset(ln.field_sources, field, sortedSet(items.map((x) => x[1])).join('; '));
        else missing.push([n, field]);
        continue;
      }
      if (!items.length) {
        pset(ln, field, null);
        if (own(E.MISSING, field) && field !== 'revision') missing.push([n, field]);
        continue;
      }
      const [value, src, found] = pick(field, items.map(([v, s, , a]) => [v, s, a]));
      pset(ln, field, value);
      if (found) ambiguous.push([n, field, found]);
      else pset(ln.field_sources, field, src);
    }
    ln.geometry_path = geometry_path(ln.geometry_inputs);
    if (ln.revision === null && ['C2', 'B'].includes(ln.geometry_path)
        && !ambiguous.some((a) => a[0] === n && a[1] === 'revision')) missing.push([n, 'revision']);
    for (const r of ln.risks) missing.push([n, 'revision_risk', r]);
    const old = prior_lines.get(n) || {};
    ln.line_recommendation = dget(old, 'line_recommendation');
    ln.line_bid_decision = dget(old, 'line_bid_decision', 'draft');
    carry_confirmations(ln.specs, dget(old, 'specs', []));
    form.line_items.push(ln);
  }
  let no = 0;
  for (const s of form.line_items) for (const sp of s.specs) { no += 1; sp.no = no; }
  let q = 0;
  for (const item of missing) {
    q += 1;
    const [line_no, field] = item;
    if (field === 'revision_risk') {
      const r = item[2];
      form.missing_register.push(D([['no', q], ['line_no', line_no], ['field', field],
        ['why_it_matters', 'КП, посчитанное по изменению, которое скоро заменят, посчитано не на ту деталь'],
        ['should_have_come_from', pct('слова заказчика: «%s» (%s)', [r.text, r.source_ref])],
        ['question', pct('%s: «%s». Считать по нынешнему изменению чертежа или дождаться нового?', [
          form.line_items.length < 2 ? 'В запросе сказано' : pct('По %s в запросе сказано', [oboznachenie(form, line_no)]),
          r.text])]]));
      continue;
    }
    const [why, where, question] = E.MISSING[field];
    form.missing_register.push(D([['no', q], ['line_no', line_no], ['field', field], ['why_it_matters', why],
      ['should_have_come_from', where],
      ['question', fmtPo(question, 'по ' + oboznachenie(form, line_no), oboznachenie(form, line_no, 'вин'))]]));
  }
  for (const [line_no, field, found] of ambiguous) {
    q += 1;
    form.ambiguous_register.push(D([['no', q], ['line_no', line_no], ['field', field], ['values_found', found],
      ['why_it_matters', dget(E.AMBIG_WHY, field, 'значение войдёт в КП, выбирать за заказчика нельзя')],
      ['question', vopros_raznoe(form, line_no, field, found)],
      ['question_kp', vopros_raznoe(form, line_no, field, found, true)]]));
  }
  return form;
}

/** Как назвать позицию в вопросе заказчику: обозначением детали, без него — номером. */
function oboznachenie(form, line_no, padezh = 'дат') {
  for (const ln of g(form, 'line_items') || []) {
    if (C.ravno(g(ln, 'line_no'), line_no) && T(g(ln, 'part_number'))) return ln.part_number;
  }
  return pct(padezh === 'дат' ? 'позиции %s' : 'позицию %s', [line_no]);
}

function i_spisok(vals) {
  vals = vals.map((v) => pyStr(v));
  return vals.length > 1 ? vals.slice(0, -1).join(', ') + ' и ' + vals[vals.length - 1] : vals.join('');
}

function vopros_raznoe(form, line_no, field, found, kp = false) {
  const [ukazan, kakoy] = E.UKAZAN[dget(E.ROD, field, 'м')];
  const skolko = dget({ 2: 'дважды', 3: 'трижды' }, found.length, 'по-разному');
  const chto = dget(E.TITLE, field, field) + (line_no !== null && T(line_no) ? pct(' по %s', [oboznachenie(form, line_no)]) : '');
  const vals = i_spisok(found.map((x) => shown(x.value)));
  if (kp) return pct('%s в запросе %s %s (%s) — ждём, %s', [chto, ukazan, skolko, vals, str.lower(kakoy)]);
  return pct('%s в запросе %s %s — %s. %s?', [str.upper(C.srez(chto, 0, 1)) + C.srez(chto, 1), ukazan, skolko, vals, kakoy]);
}

const RX_ISO = re.compile(String.raw`^\d{4}-\d{2}-\d{2}$`);

/** Значение для письма человеку: дата — «15.03.2027», деньги — сумма. */
function shown(value) {
  if (C.isDict(value)) return fmt(G(value, 'amount'));
  if (typeof value === 'string' && RX_ISO.match(value)) return date(value).strftime('%d.%m.%Y');
  return value;
}

/** Подтверждение допуска переносится, только если допуск прочитан так же и из того же места. */
function carry_confirmations(specs, old_specs) {
  const key = (s) => JSON.stringify(['characteristic', 'nominal_mm', 'as_written', 'reading_basis', 'source_ref',
    'lower_mm', 'upper_mm'].map((k) => { const x = N(G(s, k)); return x === 0 ? 0 : x; }));
  const old = new Map();
  for (const s of old_specs) old.set(key(s), G(s, 'confirmed'));
  for (const s of specs) if (T(old.get(key(s)))) s.confirmed = old.get(key(s));
}

function geometry_path(inputs) {
  const types = new Set(inputs.map((x) => I(x, 'type')));
  if (types.has('чертёж')) return types.has('образец') ? 'B' : 'C2';
  if (types.has('3d')) return 'C1';
  if (types.has('текст')) return 'A';
  return 'none';
}

function validate(form) {
  const errors = [];
  if (!T(g(form, 'customer'))) errors.push('заказчик не найден ни в одном документе — без него форма не пишется');
  if (!T(g(form, 'security_marking'))) {
    errors.push('нет строки «гриф»: посмотри первые листы каждого документа; грифа нет — «гриф | нет | все '
      + 'документы | просмотрено»');
  }
  if (!form.line_items.length) errors.push('нет ни одной строки детали (поля «1.наименование», «1.количество» …)');
  for (const ln of form.line_items) if (!T(g(ln, 'description'))) errors.push(pct('у позиции %d нет наименования', [ln.line_no]));
  return errors;
}

// ---------------------------------------------------------------- возможности и «браться/нет»

const pobhod = (x) => (C.isDict(x) ? keys(x) : (Array.isArray(x) ? x : (typeof x === 'string' ? Array.from(x) : [])));

/** Совпадение словом целиком: «45» не находится внутри «ГОСТ 4543-2016». */
function _match(value, names) {
  const v = norm_key(value);
  for (const n of pobhod(names)) {
    const k = norm_key(n);
    if (k && (re.search(String.raw`(?<![\w.-])` + re.escape(k) + String.raw`(?![\w.-])`, v)
        || re.search(String.raw`(?<![\w.-])` + re.escape(v) + String.raw`(?![\w.-])`, k))) return n;
  }
  return null;
}

const narush = (constraint, requested, capability, source, hard, field) => D([['constraint', constraint],
  ['requested', requested], ['capability', capability], ['source', source], ['hard', hard], ['field', field]]);

/** Строка против возможностей площадки. → [рекомендация, нарушения, зависит_от]. */
function evaluate(ln, profile, received, override = null) {
  const get = C.kopiya(ln, override || {});
  const viol = [], depends = [];
  if (!T(profile)) return ['bid', [], []];
  const procs = G(profile, 'processes') || {};
  const best = [];
  if (T(g(get, 'processes'))) {
    for (const p of get.processes) {
      const hit = _match(p, procs);
      if (hit === null) viol.push(narush(pct('процесс «%s»', [p]), p, 'на площадке нет', 'профиль: processes', true, 'processes'));
      else if (T(G(procs[hit], 'best_it'))) best.push(procs[hit].best_it);
    }
  } else depends.push('processes');
  const env = g(get, 'envelope_mm'), top = G(profile, 'max_envelope_mm');
  if (env === null) depends.push('envelope_mm');
  else if (top !== null && N(env) > N(top)) {
    viol.push(narush('наибольший габарит', pct('%s мм', [fmt(env)]), pct('до %s мм', [fmt(top)]), 'профиль: max_envelope_mm',
      true, 'envelope_mm'));
  }
  const held = G(profile, 'certifications') || [];
  for (const c of g(get, 'certifications_required') || []) {
    if (_match(c, held) === null) {
      viol.push(narush(pct('сертификат или допуск «%s»', [c]), c, 'нет', 'профиль: certifications', true,
        'certifications_required'));
    }
  }
  const mats = G(profile, 'materials');
  if (g(get, 'material') === null) depends.push('material');
  else if (T(mats) && _match(get.material, mats) === null) {
    viol.push(narush('материал', get.material, 'не обрабатывали', 'профиль: materials', false, 'material'));
  }
  if (best.length) {
    const top_it = best.reduce((a, b) => (C.cmpVal(b, a) < 0 ? b : a));
    for (const s of g(ln, 'specs', [])) {
      if (G(s, 'lower_mm') === null || G(s, 'nominal_mm') === null) continue;
      const need = T_.grade_of_band(N(I(s, 'upper_mm')) - N(s.lower_mm), s.nominal_mm);
      if (need === null || need < N(top_it)) {
        viol.push(narush(pct('допуск: %s', [I(s, 'as_read')]), pct('квалитет %s', [T(need) ? need : 'точнее 5']),
          pct('достигнуто IT%d', [top_it]), 'профиль: processes.best_it', false, 'specs'));
      }
    }
  }
  const lead = G(profile, 'min_lead_workdays');
  const rd = T(g(get, 'required_delivery')) ? date(get.required_delivery) : null;
  if (rd === null) depends.push('required_delivery');
  else if (T(lead) && T(received)) {
    const earliest = add_workdays(received, Math.trunc(N(lead)), new Set(G(profile, 'holidays') || []));
    if (+rd < +earliest) {
      viol.push(narush('срок поставки', rd.isoformat(), pct('не раньше %s (%d раб. дн.)', [earliest.isoformat(), lead]),
        'профиль: min_lead_workdays', false, 'required_delivery'));
    }
  }
  return [viol.some((x) => x.hard) ? 'no_bid' : 'bid', viol, depends];
}

function _short(rec, viol) {
  const soft = viol.filter((x) => !x.hard).map((x) => x.constraint);
  const hard = viol.filter((x) => x.hard).map((x) => x.constraint);
  if (hard.length) return pct('no_bid (%s)', [hard.join('; ')]);
  return 'bid' + (soft.length ? pct(' с оговоркой: %s', [soft.join('; ')]) : '');
}

/** Рекомендация по строкам и запросу, нарушения, «что изменит». */
function score(form, profile, received, history, where = null) {
  where = where || {};
  const viol_all = [], reasoning = [], would = [];
  const questions = form.missing_register.concat(form.ambiguous_register);
  const recs = [];
  for (const ln of form.line_items) {
    const [rec, viol, depends] = evaluate(ln, profile, received);
    ln.line_recommendation = rec;
    recs.push(rec);
    for (const x of viol) viol_all.push(C.kopiya(x, D([['line_no', ln.line_no]])));
    for (const q of questions) {
      if (q.line_no !== null && !C.ravno(q.line_no, ln.line_no)) continue;
      would.push(D([['question', q.no], ['line', T(q.line_no) ? ln.line_no : 'все'],
        ['becomes', _becomes(q, ln, profile, received)]]));
    }
    for (const x of viol) {
      if (x.hard) {
        would.push(D([['question', pct('условие строки %d', [ln.line_no])], ['line', ln.line_no],
          ['becomes', pct('bid, если %s в пределах «%s»', [x.constraint, x.capability])]]));
      }
    }
    for (const f of depends) {
      if (!questions.some((q) => C.ravno(q.line_no, ln.line_no) && q.field === f) && f === 'processes') {
        reasoning.push(pct('Позиция %d: виды обработки не названы — процесс не проверялся.', [ln.line_no]));
      }
    }
  }
  if (!T(profile)) {
    reasoning.push(pct('Возможности цеха не проверялись: %s.', [g(where, 'caps') || 'возможностей цеха (виды обработки, '
      + 'наибольший габарит, материалы, сроки) нет']));
  }
  if (!T(g(where, 'history'))) {
    reasoning.push(pct('Историю закрытых заказов не смотрел: %s — рекомендация только по возможностям и срокам.', [
      g(where, 'history_none') || 'выгрузки факта закрытых заказов не переданы']));
  } else {
    for (const ln of form.line_items) {
      const same = history.filter((h) => norm_key(h.part) === norm_key(g(ln, 'part_number')));
      if (same.length) {
        reasoning.push(pct('Позиция %d: аналоги — %s.', [ln.line_no, same.map((h) => pct('%s, закрыт %s (%s мес. назад)',
          [h.order, h.closed, h.age_months])).join('; ')]));
      } else {
        reasoning.push(pct('Позиция %d: аналоги — в %s закрытых заказов по детали %s нет.', [ln.line_no, where.history,
          g(ln, 'part_number') || '—']));
      }
    }
  }
  let overall;
  if (recs.every((r) => r === 'bid')) overall = 'bid';
  else if (recs.every((r) => r === 'no_bid')) overall = 'no_bid';
  else overall = 'partial';
  for (const ln of form.line_items) {
    reasoning.push(pct('Позиция %d: %s.', [ln.line_no, _short(ln.line_recommendation,
      viol_all.filter((x) => C.ravno(x.line_no, ln.line_no)))]));
  }
  Object.assign(form, { recommendation: overall, recommendation_reasoning: reasoning, constraint_violations: viol_all,
    recommendation_provisional: questions.length > 0, would_change_recommendation: would,
    hard_disqualifier_stopped: recs.every((r) => r === 'no_bid') });
  return form;
}

function _becomes(q, ln, profile, received) {
  const f = q.field;
  if (T(g(q, 'values_found'))) {
    const outs = [];
    for (const x of q.values_found) {
      const val = x.value;
      if (f === 'quantities') {
        outs.push(pct('при «%s» — рекомендация не меняется, меняется цена', [val]));
        continue;
      }
      const [rec, viol] = evaluate(ln, profile, received, D([[f, val]]));
      outs.push(pct('при «%s» — %s', [shown(val), _short(rec, viol)]));
    }
    return outs.join('; ');
  }
  if (f === 'envelope_mm' && T(profile) && G(profile, 'max_envelope_mm') !== null) {
    return pct('no_bid, если габарит больше %s мм; иначе bid', [fmt(profile.max_envelope_mm)]);
  }
  if (f === 'material' && T(profile) && T(G(profile, 'materials'))) {
    return pct('bid, если материал из обрабатываемых (%s); иначе bid с оговоркой «не обрабатывали»', [
      C.pjoin(', ', profile.materials)]);
  }
  if (f === 'required_delivery' && T(profile) && T(G(profile, 'min_lead_workdays')) && T(received)) {
    const earliest = add_workdays(received, Math.trunc(N(profile.min_lead_workdays)), new Set(G(profile, 'holidays') || []));
    return pct('bid; срок раньше %s — оговорка «тесный срок»', [earliest.isoformat()]);
  }
  if (f === 'revision_risk') return 'рекомендация не меняется; если чертёж изменят — КП пересчитывается по новому изменению';
  return 'рекомендация не меняется; ответ войдёт в КП (в цену или в исключения)';
}

function term_clashes(form, profile) {
  const std = G(T(profile) ? profile : {}, 'standard_terms') || {};
  const out = [];
  for (const t of ['payment', 'freight', 'packaging', 'liability']) {
    if (T(g(form, t)) && T(G(std, t)) && norm_key(form[t]) !== norm_key(std[t])) {
      out.push(D([['term', t], ['customer', form[t]], ['standard', std[t]]]));
    }
  }
  return out;
}

/** Письмо с вопросами — черновик: по номерам, оба списка. */
function letter(form) {
  const qs = sorted(form.missing_register.concat(form.ambiguous_register), (q) => q.no);
  if (!qs.length) return '';
  const head = pct('Здравствуйте!\n\nСпасибо за запрос%s. Чтобы рассчитать точно, просим уточнить:\n\n', [
    T(g(form, 'rfq_reference')) ? pct(' № %s', [form.rfq_reference]) : '']);
  const body = qs.map((q) => pct('%d. %s', [q.no, q.question])).join('\n');
  let tail = '\n\nПосле ответа подготовим коммерческое предложение.\n';
  if (['223', '44'].includes(g(form, 'procedure'))) {
    tail += pct('\n(Закупка по %s-ФЗ: вопросы направляются запросом разъяснений через электронную площадку.)\n', [form.procedure]);
  }
  return head + body + tail;
}

Object.assign(E, { split_row, template, read_text, scan_marking, parse_source, quantity, compare_value, clean_value, parse,
  spec_from, pick, quantities_by_source, build, oboznachenie, i_spisok, vopros_raznoe, shown, carry_confirmations,
  geometry_path, validate, _match, evaluate, _short, score, _becomes, term_clashes, letter });
void PyError; void sortedSet; void cmpVal;
