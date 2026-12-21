'use strict';
// Допуски по ГОСТ — перенос tolerances.py (эталон — он, рядом): квалитеты ГОСТ 25346-2013 и общие допуски ГОСТ
// 30893.1-2002. Полный перенос с теми же именами и тем же итогом: модуль «Качество» берёт его по относительному пути
// (sales/код/tools/saleslib/tolerances.cjs), как akt.py берёт tolerances.py. Числа — number JS (у Python всё float).
const C = require('./common.cjs');

const { PyError, re, str, pyStr } = C._sovm;
const { num, fmt, T, N, g, I, pct, srez } = C;

const E = module.exports;

// верхние границы интервалов номинальных размеров, мм
E.IT_STEPS = [3, 6, 10, 18, 30, 50, 80, 120, 180, 250, 315, 400, 500];
// значения допусков, мкм, ГОСТ 25346-2013, табл. 1
E.IT = {
  5: [4, 5, 6, 8, 9, 11, 13, 15, 18, 20, 23, 25, 27],
  6: [6, 8, 9, 11, 13, 16, 19, 22, 25, 29, 32, 36, 40],
  7: [10, 12, 15, 18, 21, 25, 30, 35, 40, 46, 52, 57, 63],
  8: [14, 18, 22, 27, 33, 39, 46, 54, 63, 72, 81, 89, 97],
  9: [25, 30, 36, 43, 52, 62, 74, 87, 100, 115, 130, 140, 155],
  10: [40, 48, 58, 70, 84, 100, 120, 140, 160, 185, 210, 230, 250],
  11: [60, 75, 90, 110, 130, 160, 190, 220, 250, 290, 320, 360, 400],
  12: [100, 120, 150, 180, 210, 250, 300, 350, 400, 460, 520, 570, 630],
  13: [140, 180, 220, 270, 330, 390, 460, 540, 630, 720, 810, 890, 970],
  14: [250, 300, 360, 430, 520, 620, 740, 870, 1000, 1150, 1300, 1400, 1550],
  15: [400, 480, 580, 700, 840, 1000, 1200, 1400, 1600, 1850, 2100, 2300, 2500],
  16: [600, 750, 900, 1100, 1300, 1600, 1900, 2200, 2500, 2900, 3200, 3600, 4000],
  17: [1000, 1200, 1500, 1800, 2100, 2500, 3000, 3500, 4000, 4600, 5200, 5700, 6300],
};
// общие допуски линейных размеров, ±мм, ГОСТ 30893.1-2002, табл. 1
E.GEN_STEPS = [3, 6, 30, 120, 400, 1000, 2000, 4000];
E.GEN = {
  f: [0.05, 0.05, 0.1, 0.15, 0.2, 0.3, 0.5, null],
  m: [0.1, 0.1, 0.2, 0.3, 0.5, 0.8, 1.2, 2.0],
  c: [0.2, 0.3, 0.5, 0.8, 1.2, 2.0, 3.0, 4.0],
  v: [null, 0.5, 1.0, 1.5, 2.5, 4.0, 6.0, 8.0],
};

const grades = () => Object.keys(E.IT).map(Number).sort((a, b) => a - b);
const est = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

/** Допуск квалитета, мм, или None. */
function it_mm(grade, size) {
  size = N(size);
  if (!est(E.IT, grade) || size === null || size === undefined || size <= 0 || size > E.IT_STEPS[E.IT_STEPS.length - 1]) {
    return null;
  }
  for (let i = 0; i < E.IT_STEPS.length; i++) {
    if (size <= E.IT_STEPS[i]) return E.IT[grade][i] / 1000.0;
  }
  return null;
}

/** Самый грубый квалитет, допуск которого не больше поля. */
function grade_of_band(band, size) {
  band = N(band);
  let best = null;
  for (const gr of grades()) {
    const t = it_mm(gr, size);
    if (t !== null && t <= band + 1e-9) best = gr;
  }
  return best;
}

const RX_FIT = re.compile('^(H|h|JS|js|Js)(\\d{1,2})$');

/** «H7», «h11», «js9», «JS9» → [нижнее, верхнее] отклонение, мм; другие буквы → None. */
function fit(code, size) {
  const m = RX_FIT.match(str.strip(code));
  if (!m) return null;
  const t = it_mm(Number(m.group(2)), size);
  if (t === null) return null;
  const letter = m.group(1);
  if (letter === 'H') return [0.0, t];
  if (letter === 'h') return [-t, 0.0];
  return [-t / 2, t / 2];
}

const RX_PLUSMINUS = re.compile('^±(\\d+(?:[.,]\\d+)?)$');
const RX_CHASTI = re.compile('[+-]\\d+(?:[.,]\\d+)?');
const tipF = (x) => (x === null ? 'NoneType' : 'float');
const menshe = (a, b) => {   // a < b у Python: с None — TypeError
  if (a === null || b === null) {
    throw new PyError('TypeError', "'<' not supported between instances of '" + tipF(a) + "' and '" + tipF(b) + "'");
  }
  return a < b;
};

/** «±0,1», «+0,021», «-0,1», «+0,1 -0,05», «+0,1/-0,05» → [нижнее, верхнее], мм. */
function explicit(text) {
  const s = text.split(' ').join('').split('−').join('-').split('–').join('-');
  let m = RX_PLUSMINUS.match(s);
  if (m) {
    const v = num(m.group(1));
    if (v === null) throw new PyError('TypeError', "bad operand type for unary -: 'NoneType'");
    return [-v, v];
  }
  const parts = RX_CHASTI.findall(s);
  if (parts.length && parts.join('') === s.split('/').join('')) {
    const vals = parts.map(num);
    if (vals.length === 1) {
      if (vals[0] === null) throw new PyError('TypeError', "'>=' not supported between instances of 'NoneType' and 'int'");
      return vals[0] >= 0 ? [0.0, vals[0]] : [vals[0], 0.0];
    }
    if (vals.length === 2) {
      const lo = menshe(vals[1], vals[0]) ? vals[1] : vals[0];
      const hi = (vals[1] === null || vals[0] === null) ? null : (vals[1] > vals[0] ? vals[1] : vals[0]);
      return [lo, hi];
    }
  }
  return null;
}

const RX_IT = re.compile('H(\\d{1,2}),h(\\d{1,2}),±IT(\\d{1,2})/2');
const RX_GOST = re.compile('30893\\.1-?([fmcv])\\b|30893\\.1-(?:\\d{4})?-?([fmcv])\\b');
const RX_KLASS = re.compile('-([fmcv])$');

/** Общее примечание → [нижнее, верхнее] для элемента вида kind или None. */
function general(note, kind, size) {
  const s = note.split(' ').join('');
  let m = RX_IT.search(s);
  if (m) {
    let r;
    if (kind === 'отверстие') r = fit('H' + m.group(1), size);
    else if (kind === 'вал') r = fit('h' + m.group(2), size);
    else {
      const t = it_mm(Number(m.group(3)), size);
      r = t !== null ? [-t / 2, t / 2] : null;
    }
    return r;
  }
  m = RX_GOST.search(s) || RX_KLASS.search(s);
  if (m) {
    const cls = m.groups().find((x) => T(x));
    size = N(size);
    if (size === null || size === undefined || size < 0.5 || size > E.GEN_STEPS[E.GEN_STEPS.length - 1]) return null;
    for (let i = 0; i < E.GEN_STEPS.length; i++) {
      if (size <= E.GEN_STEPS[i]) {
        const v = E.GEN[cls][i];
        return v !== null ? [-v, v] : null;
      }
    }
  }
  return null;
}

function plus(a, b) {   // a + b у Python: None — TypeError
  if (a === null || a === undefined) {
    throw new PyError('TypeError', "unsupported operand type(s) for +: 'NoneType' and '" + tipF(b) + "'");
  }
  return N(a) + N(b);
}

/** «45 ±0,31 мм» или «20 +0,021/0 мм». */
function show(nominal, lo, hi) {
  if (lo === null || hi === null || lo === undefined || hi === undefined) return pct('%s мм', [fmt(nominal, 3)]);
  lo = N(lo); hi = N(hi);
  if (Math.abs(lo + hi) < 1e-9) return pct('%s ±%s мм', [fmt(nominal, 3), fmt(hi, 3)]);
  const sig = (x) => (x > 0 ? '+' : '') + fmt(x, 3);
  return pct('%s %s/%s мм (от %s до %s)', [fmt(nominal, 3), sig(hi), sig(lo), fmt(plus(nominal, lo), 3),
    fmt(plus(nominal, hi), 3)]);
}

/** Допуск из извлечения → [lower_mm, upper_mm, as_read]. */
function read_spec(spec, notes) {
  const basis = I(spec, 'reading_basis');
  const written = g(spec, 'as_written') || '';
  const size = g(spec, 'nominal_mm');
  const kind = g(spec, 'kind') || 'прочее';
  let lo = null, hi = null, how = '';
  if (basis === 'нечитаемо') return [null, null, 'не прочитано — на проверку человеку'];
  if (written) {
    const r = fit(written, size) || explicit(written);
    if (r) {
      [lo, hi] = r;
      how = basis === 'надпись' ? pct('надпись «%s»', [written]) : pct('текст «%s»', [written]);
    } else {
      return [null, null, pct('%s %s — как написано, числа по таблицам не вычислены', [fmt(size, 3), written])];
    }
  } else if (basis === 'общее_примечание') {
    for (const n of notes) {
      const r = general(I(n, 'text'), kind, size);
      if (r) {
        [lo, hi] = r;
        how = pct('по общему примечанию «%s»', [n.text]);
        break;
      }
    }
    if (lo === null) return [null, null, pct('%s — общее примечание не переведено в числа, как написано', [fmt(size, 3)])];
  } else {
    return [null, null, pct('%s — допуск не указан', [fmt(size, 3)])];
  }
  return [lo, hi, pct('%s (%s)', [show(size, lo, hi), how])];
}

const _otkl = (x) => (x > 0 ? '+' : '−') + fmt(Math.abs(x), 3);

const RX_VIN = re.compile('[А-ЯЁа-яё]+[ая]');

/** «Длина» → «Длину»: винительный падеж однословной характеристики женского рода; остальное — как есть. */
function _vin(ch) {
  if (RX_VIN.fullmatch(ch || '')) {
    const a = Array.from(ch);
    return srez(ch, 0, -1) + (a[a.length - 1] === 'а' ? 'у' : 'ю');
  }
  return ch;
}

const RX_KAVYCHKI = re.compile('«([^»]+)»');

/** Допуск словами для заказчика: «Наружный диаметр 32 h9 читаем как 32−0,062 мм: от 31,938 до 32.» */
function kak_chitaem(s) {
  const ch = g(s, 'characteristic') || 'Размер';
  const nom = g(s, 'nominal_mm'), lo0 = g(s, 'lower_mm'), hi0 = g(s, 'upper_mm');
  if (nom === null || lo0 === null || hi0 === null) {
    const parts = str.split(g(s, 'as_read') || '', ' — ', 1);
    return pct('%s: %s.', [ch, parts[parts.length - 1]]);
  }
  const lo = N(lo0), hi = N(hi0);
  const n = fmt(nom, 3);
  let kak;
  if (Math.abs(lo + hi) < 1e-9) kak = pct('%s ±%s мм', [n, fmt(hi, 3)]);
  else if (Math.abs(lo) < 1e-9 || Math.abs(hi) < 1e-9) kak = pct('%s%s мм', [n, _otkl(Math.abs(lo) < 1e-9 ? hi : lo)]);
  else kak = pct('%s %s/%s мм', [n, _otkl(hi), _otkl(lo)]);
  if (Math.abs(lo + hi) >= 1e-9) kak += pct(': от %s до %s', [fmt(N(nom) + lo, 3), fmt(N(nom) + hi, 3)]);
  const pis = str.strip(g(s, 'as_written') || '');
  if (g(s, 'reading_basis') === 'общее_примечание') {
    const prim = RX_KAVYCHKI.search(g(s, 'as_read') || '');
    return pct('%s %s читаем как %s — по общему примечанию%s.', [_vin(ch), n, kak,
      prim ? pct(' «%s»', [prim.group(1)]) : '']);
  }
  return pct('%s %s%s читаем как %s.', [_vin(ch), n, pis ? ' ' + pis : '', kak]);
}

Object.assign(E, { it_mm, grade_of_band, fit, explicit, general, show, read_spec, _otkl, _vin, kak_chitaem });
void pyStr;
