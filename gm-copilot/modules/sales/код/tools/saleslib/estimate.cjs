'use strict';
// Оценка операций без САПР — перенос estimate.py (эталон — он, рядом): договор geometry-estimate 1+ru.1. Перечень
// элементов и операций с чертежа вручную или операции техпроцесса текущего изменения. Часов в оценке нет никогда.
const C = require('./common.cjs');

const { re, str } = C._sovm;
const { refuse, num, norm_key, fmt, T, g, I, D, fl, pct, splitlines } = C;

const E = module.exports;

E.CONTRACT_VERSION = '1+ru.1';
E.RX_TIME = re.compile(String.raw`\d\s*(?:ч\b|час|мин\b|минут|н\.?\s?/?ч)|\bтпз\b|\bтшт\b|нормо`, re.I);
E.KINDS = ['заготовка', 'норма', 'база', 'элемент', 'операция', 'нечитаемо', 'вопрос', 'удешевление'];

/** Путь, который реально пройдёт без САПР: B → C2 (сказать), C1 → none. */
function path_for(form_path) {
  if (form_path === 'B') return ['C2', 'образец назван, но без САПР его модель не открыть — оценка с чертежа, как C2'];
  if (form_path === 'C1') return ['none', 'есть только 3D-модель, без САПР её не прочитать — оценка не строится'];
  return [form_path, null];
}

/** Заготовка оценки с чертежа: элементы — из допусков формы. */
function template(line, form) {
  const out = [pct('# Оценка операций позиции %d (%s). Строки:', [I(line, 'line_no'), g(line, 'description') || '']),
    '# заготовка | вид, размер мм, материал | источник',
    '# норма | материал как в документе цены | норма на штуку | ед. | источник',
    '# база | метка | элемент | указана или назначена | источник',
    '# элемент | тип | кол-во | размер | допуск | ведущий допуск да/нет | шероховатость | основа | источник',
    '# операция | номер | описание | класс станка | сторонняя да/нет | D=…; L=…; z=…; passes=… | допущения | '
    + 'источник',
    '# нечитаемо | что и где · вопрос | текст · удешевление | идея (только внутри)',
    '# Часов и минут здесь нет: их выводит калькуляция после подтверждения.', ''];
  for (const s of g(line, 'specs', [])) {
    out.push(pct('элемент | %s | 1 | %s | %s | нет |  | %s | %s', [g(s, 'kind') || 'прочее',
      g(s, 'nominal_mm') !== null ? fmt(s.nominal_mm, 3) : '',
      g(s, 'as_written') || (I(s, 'reading_basis') === 'общее_примечание' ? 'по примечанию' : ''),
      I(s, 'reading_basis'), I(s, 'source_ref')]));
  }
  out.push('заготовка |  | ', 'норма |  |  |  | ', 'операция | 010 |  |  | нет |  |  | ');
  return out.join('\n') + '\n';
}

const _yes = (v) => ['да', 'yes', 'истина', '1'].includes(norm_key(v));

const RX_MODE = re.compile(String.raw`([^\W\d_]+)\s*=\s*([\d.,]+)`);
const MODE_KEYS = { d: 'D', l: 'L', z: 'z', passes: 'passes', 'проходов': 'passes' };

function _mode(text) {
  const out = D([]);
  for (const [k, v] of RX_MODE.findall(text || '')) {
    const lk = str.lower(k);
    const key = Object.prototype.hasOwnProperty.call(MODE_KEYS, lk) ? MODE_KEYS[lk] : null;
    if (key) C.pset(out, key, fl(num(v)));
  }
  return T(out) ? out : null;
}

function novaya(site, form, line) {
  return D([['contract', 'geometry-estimate'], ['contract_version', E.CONTRACT_VERSION], ['site', site],
    ['inquiry_ref', I(form, 'ref')], ['line_no', I(line, 'line_no')]]);
}

function parse(text, line, form, site) {
  const errors = [];
  const est = novaya(site, form, line);
  Object.assign(est, { origin: I(line, 'geometry_path') !== 'A' ? 'с_чертежа' : 'из_текста', stock: null,
    material_norm: null, datums: [], features: [], operations: [], unreadables: [], questions: [], cost_down: [],
    approval: D([['status', 'draft'], ['by', null], ['at', null]]) });
  const [p_, note] = path_for(line.geometry_path);
  est.geometry_path = p_;
  est.note = note;
  est.drawing_revision_priced_to = p_ !== 'A' ? g(line, 'revision') : null;
  splitlines(text).forEach((raw, k) => {
    const i = k + 1;
    const s = str.strip(raw);
    if (!s || s.startsWith('#')) return;
    const p = s.split('|').map((x) => str.strip(x));
    const kind = norm_key(p[0]);
    if (!E.KINDS.includes(kind)) {
      errors.push(pct('строка %d: вид строки «%s» не из оценки (%s)', [i, p[0], E.KINDS.join(', ')]));
      return;
    }
    if (kind !== 'норма' && E.RX_TIME.search(p.slice(1).join(' '))) {
      errors.push(pct('строка %d: в оценке операций нет часов и минут — их выводит калькуляция после точки 3', [i]));
      return;
    }
    for (let x = 0; x < 9; x++) p.push('');
    if (kind === 'заготовка' && p[1]) {
      if (!p[2]) errors.push(pct('строка %d: у заготовки нет источника', [i]));
      est.stock = D([['text', p[1]], ['source_ref', p[2]]]);
    } else if (kind === 'норма' && p[1]) {
      const q = num(p[2]);
      if (q === null || !p[3] || !p[4]) {
        errors.push(pct('строка %d: норма — «норма | материал | число | ед. | источник»', [i]));
        return;
      }
      est.material_norm = D([['material', p[1]], ['qty', fl(q)], ['uom', p[3]], ['source_ref', p[4]]]);
    } else if (kind === 'база' && p[1]) {
      if (!['указана', 'назначена'].includes(norm_key(p[3])) || !p[4]) {
        errors.push(pct('строка %d: база — «база | метка | элемент | указана или назначена | источник»', [i]));
        return;
      }
      est.datums.push(D([['label', p[1]], ['feature', p[2]], ['basis', norm_key(p[3])], ['source_ref', p[4]]]));
      if (norm_key(p[3]) === 'назначена') {
        est.questions.push(pct('база %s (%s) назначена по схеме размеров — подтвердите', [p[1], p[2]]));
      }
    } else if (kind === 'элемент' && p[1]) {
      if (!p[8]) {
        errors.push(pct('строка %d: элемент без источника не принимается', [i]));
        return;
      }
      const f = D([['type', p[1]], ['count', Math.trunc(T(num(p[2])) ? num(p[2]) : 1)], ['dimension', p[3]],
        ['tolerance', p[4] || null], ['tolerance_driver', _yes(p[5])], ['surface', p[6] || null],
        ['reading_basis', p[7]], ['source_ref', p[8]]]);
      if (!f.tolerance) est.unreadables.push(pct('%s %s — допуск не прочитан (%s)', [p[1], p[3], p[8]]));
      est.features.push(f);
    } else if (kind === 'операция' && p[2]) {
      if (!p[3] || !p[7]) {
        errors.push(pct('строка %d: у операции нужны класс станка и источник', [i]));
        return;
      }
      est.operations.push(D([['op', p[1]], ['description', p[2]], ['machine_class', p[3]], ['outside', _yes(p[4])],
        ['mode', _mode(p[5])], ['work_center', null], ['assumptions', [p[6]].filter((a) => a)], ['source_ref', p[7]]]));
    } else if (kind === 'нечитаемо' && p[1]) {
      est.unreadables.push(p[1] + (p[2] ? pct(' (%s)', [p[2]]) : ''));
    } else if (kind === 'вопрос' && p[1]) {
      est.questions.push(p[1]);
    } else if (kind === 'удешевление' && p[1]) {
      est.cost_down.push(p[1]);
    }
  });
  if (!est.operations.length && !errors.length) {
    errors.push('нет ни одной операции: «операция | 010 | Токарная | токарный | нет | … | … | источник»');
  }
  if (errors.length) {
    throw refuse('оценка операций не принята:\n- ' + errors.join('\n- ') + '\nИсправь файл и повтори.');
  }
  return est;
}

/** Строки техпроцесса детали: текущее изменение, без записанного изменения, заменённые. */
function current_routing(line, routing) {
  const out = { current: [], unrecorded: [], superseded: [] };
  if (!T(routing)) return out;
  const rev = norm_key(g(line, 'revision'));
  for (const r of I(routing, 'rows')) {
    if (norm_key(g(r, 'деталь')) !== norm_key(g(line, 'part_number'))) continue;
    const rr = norm_key(g(r, 'изм'));
    if (!rr) out.unrecorded.push(r);
    else if (rr === rev) out.current.push(r);
    else out.superseded.push(r);
  }
  if (!out.current.length && out.unrecorded.length) out.current = out.unrecorded;
  return out;
}

/** Оценка из техпроцесса текущего изменения. */
function from_routing(line, form, site, routing, norms) {
  const rows = current_routing(line, routing).current;
  const est = novaya(site, form, line);
  Object.assign(est, { geometry_path: path_for(I(line, 'geometry_path'))[0],
    drawing_revision_priced_to: g(line, 'revision'), origin: 'по_техпроцессу',
    note: pct('операции из техпроцесса %s', [I(routing, 'file')]), stock: null, material_norm: null,
    datums: [], features: [], operations: [], unreadables: [], questions: [], cost_down: [],
    approval: D([['status', 'draft'], ['by', null], ['at', null]]) });
  for (const r of rows) {
    const outside = ['сторонняя', 'сторонний'].includes(norm_key(g(r, 'рц'))) || norm_key(g(r, 'класс')) === 'сторонняя';
    est.operations.push(D([['op', g(r, 'оп')], ['description', g(r, 'наименование') || g(r, 'оп')],
      ['machine_class', g(r, 'класс') || g(r, 'рц')], ['outside', outside], ['mode', null],
      ['work_center', g(r, 'рц')], ['assumptions', []], ['source_ref', pct('%s:строка %d', [routing.file, r._row])]]));
  }
  if (T(norms)) {
    for (const r of I(norms, 'rows')) {
      if (norm_key(g(r, 'деталь')) === norm_key(g(line, 'part_number'))
          && (!g(r, 'изм') || norm_key(g(r, 'изм')) === norm_key(g(line, 'revision')))) {
        est.material_norm = D([['material', g(r, 'материал')], ['qty', fl(num(g(r, 'норма')))],
          ['uom', g(r, 'ед') || g(r, 'ед_нормы')], ['source_ref', pct('%s:строка %d', [norms.file, r._row])]]);
        break;
      }
    }
  }
  return est;
}

/** Оценка словами — для показа человеку перед точкой 3. */
function show(est) {
  const t = [pct('Оценка операций, позиция %d, путь %s, изменение чертежа %s (%s).', [I(est, 'line_no'),
    I(est, 'geometry_path'), g(est, 'drawing_revision_priced_to') || 'нет', I(est, 'origin')])];
  if (T(g(est, 'note'))) t.push(est.note + '.');
  if (T(g(est, 'stock'))) t.push(pct('Заготовка: %s (%s).', [I(est.stock, 'text'), I(est.stock, 'source_ref')]));
  const mn = g(est, 'material_norm');
  t.push('Норма расхода: ' + (T(mn) ? pct('%s — %s %s на шт (%s).', [I(mn, 'material'), fmt(I(mn, 'qty'), 4),
    I(mn, 'uom'), I(mn, 'source_ref')]) : 'не задана.'));
  for (const d of I(est, 'datums')) {
    t.push(pct('База %s — %s, %s (%s).', [I(d, 'label'), I(d, 'feature'), I(d, 'basis'), I(d, 'source_ref')]));
  }
  for (const f of I(est, 'features')) {
    t.push(pct('Элемент: %s ×%d, %s, допуск %s, %s (%s).', [I(f, 'type'), I(f, 'count'), I(f, 'dimension'),
      I(f, 'tolerance') || 'не прочитан', I(f, 'reading_basis'), I(f, 'source_ref')]));
  }
  for (const o of I(est, 'operations')) {
    const a = I(o, 'assumptions');
    t.push(pct('Операция %s %s — %s%s%s.', [I(o, 'op'), I(o, 'description'), I(o, 'machine_class'),
      T(I(o, 'outside')) ? ', сторонняя' : '', T(a) ? ', допущения: ' + a.join('; ') : '']));
  }
  const un = I(est, 'unreadables');
  t.push(pct('Не прочитано: %s.', [T(un) ? un.join('; ') : 'прочитано всё']));
  if (T(I(est, 'questions'))) t.push(pct('Вопросы к вам: %s.', [est.questions.join('; ')]));
  return t.join('\n');
}

Object.assign(E, { path_for, template, _yes, _mode, parse, current_routing, from_routing, show });
