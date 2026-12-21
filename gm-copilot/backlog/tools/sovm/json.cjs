'use strict';
// json.dumps / json.loads как у Python 3.13.
// Порядок ключей: объект JS ставит ключи-числа («1», «2026») вперёд, Python хранит порядок вставки.
// Поэтому: Map хранит порядок всегда; loads() кладёт на объект скрытый порядок (символ ORDER),
// dumps() его соблюдает. Ключи, добавленные после loads, идут в конец — в порядке Object.keys.

const { PyFloat, PyError, floatRepr, intStr, kakInt } = require('./chisla.cjs');

const ORDER = Symbol.for('sovm.json.order');

function kluchi(obj) {
  const vse = Object.keys(obj);
  const por = obj[ORDER];
  if (!por) return vse;
  const est = new Set(vse);
  const out = por.filter((k) => est.has(k));
  const byli = new Set(out);
  for (const k of vse) if (!byli.has(k)) out.push(k);
  return out;
}

// Задать порядок ключей объекта (как вставка в dict Python)
function setOrder(obj, keys) {
  Object.defineProperty(obj, ORDER, { value: keys.slice(), enumerable: false, configurable: true, writable: true });
  return obj;
}

// Сравнение строк по кодовым точкам (как Python), а не по UTF-16
function cmpCodepoints(a, b) {
  const ia = a[Symbol.iterator](), ib = b[Symbol.iterator]();
  for (;;) {
    const x = ia.next(), y = ib.next();
    if (x.done || y.done) return x.done === y.done ? 0 : (x.done ? -1 : 1);
    const cx = x.value.codePointAt(0), cy = y.value.codePointAt(0);
    if (cx !== cy) return cx < cy ? -1 : 1;
  }
}

const ESC = { '"': '\\"', '\\': '\\\\', '\n': '\\n', '\r': '\\r', '\t': '\\t', '\b': '\\b', '\f': '\\f' };
const hex4 = (c) => '\\u' + c.toString(16).padStart(4, '0');

function strokaJson(s, ensureAscii) {
  let out = '"';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    const c = s.charCodeAt(i);
    if (ESC[ch]) out += ESC[ch];
    else if (c < 0x20) out += hex4(c);
    else if (ensureAscii && (c < 0x20 || c > 0x7e)) out += hex4(c); // суррогаты идут по одному — пара, как у Python
    else out += ch;
  }
  return out + '"';
}

function chisloJson(x, isF) {
  if (Number.isNaN(x)) return 'NaN';
  if (x === Infinity) return 'Infinity';
  if (x === -Infinity) return '-Infinity';
  if (!isF && kakInt(x)) return intStr(x);
  return floatRepr(x);
}

// sort_keys: Python сортирует ключи до перевода в строки — str с int не сравнить (TypeError)
function sortirovat(pary, v) {
  if (!(v instanceof Map)) return pary.slice().sort((a, b) => cmpCodepoints(a[0], b[0]));
  const syrye = [...v.keys()];
  const vid = (k) => (typeof k === 'string' ? 's' : k === null ? 'n' : 'c');
  const vidy = new Set(syrye.map(vid));
  if (syrye.length > 1 && (vidy.size > 1 || vidy.has('n')))
    throw new PyError('TypeError', "'<' not supported between instances of mixed key types");
  const idx = pary.map((p, j) => j);
  if (vidy.has('c')) idx.sort((a, b) => Number(syrye[a]) - Number(syrye[b]));
  else idx.sort((a, b) => cmpCodepoints(pary[a][0], pary[b][0]));
  return idx.map((j) => pary[j]);
}

function kluchJson(k) {
  // Python: str — как есть; int/float/bool/None — превращаются в строку
  if (typeof k === 'string') return k;
  if (k === true) return 'true';
  if (k === false) return 'false';
  if (k === null) return 'null';
  if (k instanceof PyFloat) return chisloJson(k.v, true);
  if (typeof k === 'number' || typeof k === 'bigint') return chisloJson(k, false);
  throw new PyError('TypeError', 'keys must be str, int, float, bool or None, not ' + typeof k);
}

// Имя типа Python для текста TypeError: классы sovm — по метке, Set — set
const IMENA = [['PyDateTime', 'datetime'], ['PyDate', 'date'], ['PyTimedelta', 'timedelta'], ['PyTimezone', 'timezone'],
  ['PyZoneInfo', 'ZoneInfo'], ['PyPattern', 'Pattern'], ['PyMatch', 'Match']];
function imyaTipa(v) {
  if (typeof v === 'function') return 'function';
  for (const [k, imya] of IMENA) if (v[Symbol.for('sovm.' + k)] === true) return imya;
  if (v instanceof Set) return 'set';
  return v.constructor ? v.constructor.name : typeof v;
}

/**
 * json.dumps(value, ensure_ascii, indent, separators, sort_keys, default)
 * opts: { ensureAscii = true, indent = null, separators = null, sortKeys = false, default: fn }
 */
function dumps(value, opts = {}) {
  const ensureAscii = opts.ensureAscii !== undefined ? opts.ensureAscii : true;
  const indent = opts.indent === undefined ? null : opts.indent;
  const sortKeys = !!opts.sortKeys;
  const def = opts.default || null;
  let itemSep, keySep;
  if (opts.separators) [itemSep, keySep] = opts.separators;
  else { itemSep = indent !== null ? ',' : ', '; keySep = ': '; }
  const shag = indent === null ? null : (typeof indent === 'string' ? indent : ' '.repeat(indent));
  const vidim = new Set();

  function enc(v, uroven) {
    if (v === null) return 'null';
    if (v === true) return 'true';
    if (v === false) return 'false';
    if (typeof v === 'string') return strokaJson(v, ensureAscii);
    if (v instanceof PyFloat) return chisloJson(v.v, true);
    if (typeof v === 'number' || typeof v === 'bigint') return chisloJson(v, false);
    if (v === undefined) throw new PyError('TypeError', 'Object of type undefined is not JSON serializable');
    let pary = null, spisok = null;
    if (Array.isArray(v)) spisok = v;
    else if (v instanceof Map) pary = [...v.entries()].map(([k, x]) => [kluchJson(k), x]);
    else if (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null)
      pary = kluchi(v).map((k) => [k, v[k]]);
    else {
      if (!def) throw new PyError('TypeError', 'Object of type ' + imyaTipa(v) + ' is not JSON serializable');
      return enc(def(v), uroven);
    }
    if (vidim.has(v)) throw new PyError('ValueError', 'Circular reference detected');
    vidim.add(v);
    let out;
    const nl = shag === null ? '' : '\n' + shag.repeat(uroven + 1);
    const nlEnd = shag === null ? '' : '\n' + shag.repeat(uroven);
    if (spisok) {
      if (spisok.length === 0) out = '[]';
      else out = '[' + nl + spisok.map((x) => enc(x, uroven + 1)).join(itemSep + nl) + nlEnd + ']';
    } else {
      if (sortKeys) pary = sortirovat(pary, v);
      if (pary.length === 0) out = '{}';
      else out = '{' + nl + pary.map(([k, x]) => strokaJson(k, ensureAscii) + keySep + enc(x, uroven + 1)).join(itemSep + nl) + nlEnd + '}';
    }
    vidim.delete(v);
    return out;
  }
  return enc(value, 0);
}

// str(JSONDecodeError) Python: «: line N column M (char K)» — строки по «\n», колонка с 1, K — номер знака
function mesto(s, i) {
  const do_ = s.slice(0, i);
  const k = [...do_].length;  // Python считает знаки по кодовым точкам, JS — по UTF-16
  return ': line ' + do_.split('\n').length + ' column ' + (k - [...do_.slice(0, do_.lastIndexOf('\n') + 1)].length + 1) +
    ' (char ' + k + ')';
}

/**
 * json.loads(text). opts.polnyy = true — текст ошибки целиком как str(JSONDecodeError) Python («…: line 1 column 7
 * (char 6)») и отказ на BOM в начале строки, как у json.loads(str); без него — «…: char 6» (так ждут прежние вызовы).
 * opts.floats: 'number' (по умолчанию) — дробные как число JS;
 * 'tag' — числа с точкой или показателем становятся PyFloat, чтобы dumps снова написал «1.0».
 * Объекты — обычные, с порядком ключей в ORDER; opts.maps = true — Map вместо объектов.
 */
function loads(text, opts = {}) {
  const tag = opts.floats === 'tag';
  const maps = !!opts.maps;
  const polnyy = !!opts.polnyy;
  let i = 0;
  const s = String(text);
  const err = (msg) => { throw new PyError('JSONDecodeError', msg + (polnyy ? mesto(s, i) : ': char ' + i)); };
  const ws = () => { while (i < s.length && ' \t\n\r'.includes(s[i])) i++; };
  // Python 3.13: запятая перед «}» или «]» — своя ошибка, с местом самой запятой
  const zapyataya = (konec, chto) => {
    const z = i;
    i++; ws();
    if (s[i] === konec) { i = z; err('Illegal trailing comma before end of ' + chto); }
  };
  function val() {
    ws();
    const ch = s[i];
    if (ch === '{') {
      i++; ws();
      const obj = maps ? new Map() : {};
      const por = [];
      if (s[i] === '}') { i++; return maps ? obj : setOrder(obj, por); }
      for (;;) {
        ws(); if (s[i] !== '"') err('Expecting property name enclosed in double quotes');
        const k = str();
        ws(); if (s[i] !== ':') err("Expecting ':' delimiter"); i++;
        const v = val();
        if (maps) obj.set(k, v);   // Python: повтор ключа — значение последнее, место первое (как и Map)
        else {
          // Python: повтор ключа — значение последнее, место первое
          if (!Object.prototype.hasOwnProperty.call(obj, k)) por.push(k);
          if (k === '__proto__') Object.defineProperty(obj, k, { value: v, enumerable: true, writable: true, configurable: true });
          else obj[k] = v;
        }
        ws();
        if (s[i] === ',') { zapyataya('}', 'object'); continue; }
        if (s[i] === '}') { i++; break; }
        err("Expecting ',' delimiter");
      }
      return maps ? obj : setOrder(obj, por);
    }
    if (ch === '[') {
      i++; ws();
      const arr = [];
      if (s[i] === ']') { i++; return arr; }
      for (;;) {
        arr.push(val()); ws();
        if (s[i] === ',') { zapyataya(']', 'array'); continue; }
        if (s[i] === ']') { i++; break; }
        err("Expecting ',' delimiter");
      }
      return arr;
    }
    if (ch === '"') return str();
    if (s.startsWith('true', i)) { i += 4; return true; }
    if (s.startsWith('false', i)) { i += 5; return false; }
    if (s.startsWith('null', i)) { i += 4; return null; }
    if (s.startsWith('NaN', i)) { i += 3; return tag ? new PyFloat(NaN) : NaN; }
    if (s.startsWith('Infinity', i)) { i += 8; return tag ? new PyFloat(Infinity) : Infinity; }
    if (s.startsWith('-Infinity', i)) { i += 9; return tag ? new PyFloat(-Infinity) : -Infinity; }
    const m = /^-?(?:0|[1-9]\d*)(\.\d+)?([eE][-+]?\d+)?/.exec(s.slice(i, i + 400));
    if (!m) err('Expecting value');
    i += m[0].length;
    const x = Number(m[0]);
    if (m[1] || m[2]) return tag ? new PyFloat(x) : x;
    if (!Number.isSafeInteger(x)) return BigInt(m[0]);
    return x === 0 ? 0 : x;
  }
  // Место ошибки — как у сканера Python: незакрытая строка — её открывающая кавычка, управляющий знак — он сам,
  // неверная escape-последовательность — обратная косая черта, неверная \uXXXX — буква u
  function str() {
    const nachalo = i;
    i++;
    let out = '';
    for (;;) {
      let j = i;
      while (j < s.length) {
        const c = s.charCodeAt(j);
        if (c === 34 || c === 92 || c < 0x20) break;
        j++;
      }
      if (j >= s.length) { i = nachalo; err('Unterminated string starting at'); }
      out += s.slice(i, j);
      const c = s.charCodeAt(j);
      if (c < 0x20) { i = j; err('Invalid control character at'); }
      if (c === 34) { i = j + 1; return out; }
      i = j + 1;
      if (i >= s.length) { i = nachalo; err('Unterminated string starting at'); }
      const e = s[i];
      const prostye = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };
      if (Object.prototype.hasOwnProperty.call(prostye, e)) { out += prostye[e]; i++; }
      else if (e === 'u') {
        const h = s.slice(i + 1, i + 5);
        if (!/^[0-9a-fA-F]{4}$/.test(h)) err('Invalid \\uXXXX escape');
        out += String.fromCharCode(parseInt(h, 16)); i += 5;
      } else { i = j; err('Invalid \\escape'); }
    }
  }
  if (polnyy && s.startsWith('\ufeff')) err('Unexpected UTF-8 BOM (decode using utf-8-sig)');
  const v = val();
  ws();
  if (i < s.length) err('Extra data');
  return v;
}

module.exports = { dumps, loads, ORDER, setOrder, orderedKeys: kluchi, cmpCodepoints };
