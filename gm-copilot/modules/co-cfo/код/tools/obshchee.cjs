'use strict';
// Общее для программ Co-CFO на JS (fincalc.cjs, normalizer.cjs, cfo.cjs): как JS держит поведение Python. Эталон —
// fincalc.py, normalizer.py, cfo.py рядом; правила мода — там, здесь только поведение языка. Node 18+, CommonJS, без
// пакетов. Копия company-data/код/tools/datalib/obshchee.cjs (то же поведение языка, sum() Python 3.12+ — pySum, sumF,
// ключ кортежа kluch); своё — в конце файла: арифметика int и float Python (pa, ps, pm, pd…) и запись текста, как
// open(…, 'w') Python (концы строк системы).
//
// Как JS держит поведение Python:
// - Словари — обычные объекты JS. Записи читаются sovm.json.loads с порядком ключей (ORDER) и PyFloat для чисел
//   с точкой, поэтому записанное снова ложится тем же порядком и с «1.0». Новый ключ — pset (порядок вставки dict):
//   ключ вида «1» объект JS иначе поставил бы вперёд.
// - float Python, который уходит в запись или в str(), — PyFloat (fl); для счёта — N(x).
// - Кортеж Python — массив JS; словарь или множество с ключом-кортежем — Map или Set по kluch(x).
// - g(d, k) — d.get(k) по своим ключам; I(d, k) — d[k] с KeyError, как у Python.
// - int Python — целое число JS, float Python — всегда PyFloat (fl): арифметика — pa, ps, pm, pd, как у Python.
const fs = require('fs');
const path = require('path');

// sovm: в исходниках — co-cpo/backlog/js/sovm/, в пакете — backlog/tools/sovm/ или рядом (как razbor.cjs).
function najtiSovm() {
  let d = __dirname;
  for (;;) {
    for (const k of [['sovm'], ['backlog', 'tools', 'sovm'], ['js', 'sovm'], ['tools', 'sovm']]) {
      const p = path.join(d, ...k, 'sovm.cjs');
      if (fs.existsSync(p)) return p;
    }
    const v = path.dirname(d);
    if (v === d) throw new Error('obshchee.cjs: не найден модуль совместимости sovm (sovm/sovm.cjs)');
    d = v;
  }
}
const sovm = require(najtiSovm());
const { PyError, PyFloat, pyPercent, pyStr, pyRepr, json, dt } = sovm;

const E = module.exports;
E._sovm = sovm;
E.M = {};

// ---------------------------------------------------------------- как у Python: истинность, числа, словари

const isDict = (x) => x !== null && typeof x === 'object' && !Array.isArray(x)
  && (Object.getPrototypeOf(x) === Object.prototype || Object.getPrototypeOf(x) === null);
const isNum = (x) => typeof x === 'number' || x instanceof PyFloat || typeof x === 'boolean' || typeof x === 'bigint';
/** isinstance(x, (int, float)) and not isinstance(x, bool) */
const jeChislo = (x) => typeof x === 'number' || x instanceof PyFloat || typeof x === 'bigint';

/** Истинность Python. */
function T(x) {
  if (x === null || x === undefined || x === false) return false;
  if (typeof x === 'number') return x !== 0;
  if (x instanceof PyFloat) return x.v !== 0;
  if (typeof x === 'string' || Array.isArray(x)) return x.length > 0;
  if (x instanceof Map || x instanceof Set) return x.size > 0;
  if (typeof x === 'bigint') return x !== 0n;
  if (isDict(x)) return Object.keys(x).length > 0;
  return true;
}
/** a or b */
const or = (a, b) => (T(a) ? a : b);

/** Число для счёта: PyFloat → значение, bool → 0/1. */
function N(x) {
  if (x instanceof PyFloat) return x.v;
  if (x === true) return 1;
  if (x === false) return 0;
  if (typeof x === 'bigint') return Number(x);
  return x;
}

/** float Python для записи: число → PyFloat; None — None. */
function fl(x) {
  if (x === null || x === undefined) return null;
  if (x instanceof PyFloat) return x;
  return new PyFloat(N(x));
}

/** Тип Python для текста ошибок. */
function tipPy(x) {
  if (x === null || x === undefined) return 'NoneType';
  if (typeof x === 'boolean') return 'bool';
  if (typeof x === 'string') return 'str';
  if (x instanceof PyFloat) return 'float';
  if (typeof x === 'number') return Number.isInteger(x) ? 'int' : 'float';
  if (typeof x === 'bigint') return 'int';
  if (Array.isArray(x)) return 'list';
  if (isDict(x)) return 'dict';
  if (typeof x === 'function') return 'function';
  return 'object';
}

const own = (o, k) => typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k) && o[k] !== undefined;

/** d.get(k, d) мягко: не словарь — по умолчанию. */
function g(o, k, d = null) {
  if (!isDict(o)) return d;
  return own(o, k) ? o[k] : d;
}

/** x.get(k, d) Python: не словарь — AttributeError. */
function G(o, k, d = null) {
  if (!isDict(o)) throw new PyError('AttributeError', "'" + tipPy(o) + "' object has no attribute 'get'");
  return own(o, k) ? o[k] : d;
}

/** x[k] Python для словаря, списка и строки: нет ключа — KeyError, не то — TypeError. */
function I(o, k) {
  if (isDict(o)) {
    if (typeof k !== 'string') throw new PyError('KeyError', pyRepr(k));
    if (!own(o, k)) throw new PyError('KeyError', pyRepr(k));
    return o[k];
  }
  if (Array.isArray(o) || typeof o === 'string') {
    const imya = Array.isArray(o) ? 'list' : 'string';
    if (typeof k !== 'number') throw new PyError('TypeError', imya + ' indices must be integers' + (Array.isArray(o) ? ' or slices, not ' + tipPy(k) : ', not \'' + tipPy(k) + "'"));
    const a = Array.isArray(o) ? o : Array.from(o);
    const i = k < 0 ? a.length + k : k;
    if (i < 0 || i >= a.length) throw new PyError('IndexError', imya + ' index out of range');
    return a[i];
  }
  throw new PyError('TypeError', "'" + tipPy(o) + "' object is not subscriptable");
}

const keys = (o) => json.orderedKeys(o);
const items = (o) => keys(o).map((k) => [k, o[k]]);
const values = (o) => keys(o).map((k) => o[k]);

/** d[k] = v с порядком вставки Python. */
function pset(o, k, v) {
  if (!own(o, k)) {
    const por = keys(o);
    por.push(k);
    json.setOrder(o, por);
  }
  o[k] = v;
  return v;
}

/** d.pop(k, None) */
function pdel(o, k) {
  if (!own(o, k)) return null;
  const v = o[k];
  const por = keys(o).filter((x) => x !== k);
  delete o[k];
  json.setOrder(o, por);
  return v;
}

/** d.update(b): старые ключи — на месте, новые — в конец. */
function update(o, b) {
  for (const k of keys(b)) pset(o, k, b[k]);
  return o;
}

/** Словарь из пар в порядке пар. */
function D(pary) {
  const out = {};
  json.setOrder(out, []);
  for (const [k, v] of pary) pset(out, k, v);
  return out;
}

/** dict(a, **b) */
const kopiya = (a, b = null) => update(update(D([]), a || {}), b || {});

/** d.setdefault(k, v) */
function setdefault(o, k, v) {
  if (!own(o, k)) pset(o, k, v);
  return o[k];
}

/** json.loads(json.dumps(x)) — глубокая копия записи с порядком ключей. */
const glubokaya = (x) => json.loads(json.dumps(x), { floats: 'tag' });

/** == Python для значений записей. */
function ravno(a, b) {
  if (a === undefined) a = null;
  if (b === undefined) b = null;
  if (isNum(a) || isNum(b)) return isNum(a) && isNum(b) && N(a) === N(b);
  if (a === null || b === null) return a === b;
  if (typeof a === 'string' || typeof b === 'string') return a === b;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => ravno(v, b[i]));
  }
  if (isDict(a) && isDict(b)) {
    const ka = Object.keys(a), kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    return ka.every((k) => own(b, k) && ravno(a[k], b[k]));
  }
  if (a instanceof dt.PyDate && b instanceof dt.PyDate) return a.equals(b);
  return a === b;
}
/** x in sp */
const vIn = (x, sp) => sp.some((v) => ravno(v, x));

/** str(x) Python для фраз: список и словарь — их repr, как у Python. */
function strPy(v) {
  if (Array.isArray(v)) return '[' + v.map(reprPy).join(', ') + ']';
  if (isDict(v)) return '{' + items(v).map(([k, x]) => reprPy(k) + ': ' + reprPy(x)).join(', ') + '}';
  return pyStr(v);
}
function reprPy(v) {
  if (typeof v === 'string') return pyRepr(v);
  return strPy(v);
}

/** '…' % (…) Python; список и словарь в %s — их repr. */
const pct = (fmt, args) => pyPercent(fmt, (Array.isArray(args) ? args : [args])
  .map((a) => (Array.isArray(a) || isDict(a) ? strPy(a) : a)));

const cmpPy = json.cmpCodepoints;
function cmpVal(a, b) {
  if (isNum(a) && isNum(b)) return N(a) < N(b) ? -1 : N(a) > N(b) ? 1 : 0;
  if (typeof a === 'string' && typeof b === 'string') return cmpPy(a, b);
  if (Array.isArray(a) && Array.isArray(b)) {
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      if (!ravno(a[i], b[i])) return cmpVal(a[i], b[i]);
    }
    return a.length - b.length;
  }
  if (a instanceof dt.PyDate && b instanceof dt.PyDate) return +a < +b ? -1 : +a > +b ? 1 : 0;
  throw new PyError('TypeError', "'<' not supported between instances of '" + tipPy(a) + "' and '" + tipPy(b) + "'");
}
/** sorted(sp, key=…) — устойчиво, как у Python. */
const sorted = (sp, key = (x) => x) => sp.map((x, i) => [key(x), i, x])
  .sort((a, b) => cmpVal(a[0], b[0]) || a[1] - b[1]).map((x) => x[2]);
/** Уникальные в порядке первого появления. */
function unikalnye(sp) {
  const out = [];
  for (const x of sp) if (!out.some((y) => ravno(y, x))) out.push(x);
  return out;
}
/** sorted(set(sp)) */
const sortedSet = (sp) => sorted(unikalnye(sp));
/** min(sp) — первый наименьший. */
function minKey(sp, key = (x) => x) {
  if (!sp.length) throw new PyError('ValueError', 'min() iterable argument is empty');
  let best = sp[0], bk = key(sp[0]);
  for (const x of sp.slice(1)) {
    const k = key(x);
    if (cmpVal(k, bk) < 0) { best = x; bk = k; }
  }
  return best;
}

/** s[a:b] Python — по кодовым точкам. */
const srez = (s, a, b) => Array.from(s).slice(a, b).join('');
const dlina = (s) => Array.from(s).length;

Object.assign(E, { isDict, isNum, jeChislo, T, or, N, fl, tipPy, own, g, G, I, keys, items, values, pset, pdel, update, D,
  kopiya, setdefault, glubokaya, ravno, vIn, strPy, reprPy, pct, cmpPy, cmpVal, sorted, unikalnye, sortedSet, minKey,
  srez, dlina });

// ---------------------------------------------------------------- ошибки ОС, UTF-8 и JSON — как у Python

const WIN = process.platform === 'win32';
const ERRNO = { EPERM: [1, 'Operation not permitted'], ENOENT: [2, 'No such file or directory'],
  EACCES: [13, 'Permission denied'], EEXIST: [17, 'File exists'], ENOTDIR: [20, 'Not a directory'],
  EISDIR: [21, 'Is a directory'], EINVAL: [22, 'Invalid argument'] };

const kodOs = (e) => (e.code === 'EISDIR' && WIN ? 'EACCES' : e.code);

/** e.strerror Python: «No such file or directory». */
function strerror(e) {
  const z = ERRNO[kodOs(e)];
  return z ? z[1] : String(e.message);
}

/** str(OSError) Python: «[Errno N] текст: 'путь'». */
function strOs(e) {
  const z = ERRNO[kodOs(e)];
  if (!z) return String(e.message);
  const f = e instanceof PyError ? e.filename : e.path;
  let s = '[Errno ' + z[0] + '] ' + z[1];
  if (typeof f === 'string') s += ': ' + pyRepr(f);
  return s;
}

/** type(e).__name__ ошибки ОС у Python */
function imyaOs(e) {
  const k = e && e.code;
  if (k === 'ENOENT') return 'FileNotFoundError';
  if (k === 'EACCES' || k === 'EPERM') return 'PermissionError';
  if (k === 'EISDIR') return WIN ? 'PermissionError' : 'IsADirectoryError';
  if (k === 'ENOTDIR') return 'NotADirectoryError';
  if (k === 'EEXIST') return 'FileExistsError';
  return 'OSError';
}
const oshibkaOs = (e) => !!e && typeof e.code === 'string' && typeof e.syscall === 'string';
const jeOs = (e) => oshibkaOs(e) || (e instanceof PyError && e.osError === true);

/** Ошибка fs → PyError с именем класса Python и str(), как у OSError. */
function osErr(e, put) {
  if (!oshibkaOs(e)) return e;
  const o = new PyError(imyaOs(e), '');
  o.osError = true; o.code = e.code; o.filename = put === undefined ? e.path : put;
  o.message = strOs(o);
  return o;
}

/** Байты → текст UTF-8 строго; ошибка — UnicodeDecodeError с фразой Python. sdvig — позиция начала (после BOM). */
function utf8Strogo(b, sdvig = 0) {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(b);
  } catch (e) { /* ниже — место и причина, как у Python */ }
  const cont = (x) => x !== undefined && x >= 0x80 && x <= 0xbf;
  let i = 0;
  for (;;) {
    const c = b[i];
    if (c < 0x80) { i++; continue; }
    let n = 0, lo = 0x80, hi = 0xbf;
    if (c >= 0xc2 && c < 0xe0) n = 1;
    else if (c >= 0xe0 && c < 0xf0) { n = 2; if (c === 0xe0) lo = 0xa0; if (c === 0xed) hi = 0x9f; }
    else if (c >= 0xf0 && c < 0xf5) { n = 3; if (c === 0xf0) lo = 0x90; if (c === 0xf4) hi = 0x8f; }
    let dl = 1, prichina = 'invalid start byte';
    if (n) {
      let ok = 0;
      for (let j = 1; j <= n; j++) {
        const x = b[i + j];
        if (x === undefined) { prichina = 'unexpected end of data'; break; }
        const v = j === 1 ? x >= lo && x <= hi : cont(x);
        if (!v) { prichina = 'invalid continuation byte'; break; }
        ok++;
      }
      if (ok === n) { i += n + 1; continue; }
      dl = ok + 1;
    }
    const nach = i + sdvig;
    const t = dl === 1 ? pct("'utf-8' codec can't decode byte 0x%s in position %d: %s", [c.toString(16).padStart(2, '0'), nach, prichina])
      : pct("'utf-8' codec can't decode bytes in position %d-%d: %s", [nach, nach + dl - 1, prichina]);
    throw new PyError('UnicodeDecodeError', t);
  }
}

/** Фраза ошибки json.loads Python из ошибки sovm: «…: line L column C (char N)». */
function jsonOshibka(e, t) {
  const m = /^([\s\S]*): char (\d+)$/.exec(e.message || '');
  if (!m) return e.message;
  let pos = Number(m[2]);
  let msg = m[1];
  if (msg === 'Unterminated string starting at' || msg === 'Invalid control character at') {
    // Python идёт по строке знак за знаком: первый управляющий знак до конца строки — его место
    // sovm даёт место кавычки незакрытой строки (как Python) — поиск управляющего знака идёт со знака после неё
    let k = msg === 'Unterminated string starting at' ? pos + 1 : pos;
    while (k < t.length && t[k] !== '"' && !/[\x00-\x1f]/.test(t[k])) k += t[k] === '\\' ? 2 : 1;
    if (k < t.length && /[\x00-\x1f]/.test(t[k])) {
      msg = 'Invalid control character at';
      pos = k;
    }
  }
  // Python 3.13: запятая перед «}» или «]» — своя фраза, место — запятая
  const zakr = /^[ \t\n\r]*/.exec(t.slice(pos))[0].length + pos;
  const pered = t.slice(0, pos).replace(/[ \t\n\r]*$/, '');
  if ((msg === 'Expecting property name enclosed in double quotes' && t[zakr] === '}' && pered.endsWith(',')) ||
      (msg === 'Expecting value' && t[zakr] === ']' && pered.endsWith(','))) {
    msg = 'Illegal trailing comma before end of ' + (t[zakr] === '}' ? 'object' : 'array');
    pos = pered.length - 1;
  }
  const do_ = t.slice(0, pos);
  const stroka = do_.split('\n').length;
  const kol = pos - do_.lastIndexOf('\n');
  return msg + ': line ' + stroka + ' column ' + kol + ' (char ' + pos + ')';
}

/** json.loads Python: числа с точкой — PyFloat, порядок ключей — как в тексте; ошибка — ValueError с фразой Python. */
function jsonLoads(t) {
  try {
    return json.loads(t, { floats: 'tag' });
  } catch (e) {
    if (e instanceof PyError && e.pyType === 'JSONDecodeError') throw new PyError('JSONDecodeError', jsonOshibka(e, t));
    throw e;
  }
}

/** Текст файла как open(…, encoding='utf-8-sig').read() Python: BOM снимается, концы строк — \n; ошибка ОС — PyError. */
function chitatTekst(put) {
  let b;
  try {
    b = fs.readFileSync(put);
  } catch (e) {
    throw osErr(e, put);
  }
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) b = b.subarray(3);   // место ошибки — от конца BOM, как у Python
  return utf8Strogo(b).replace(/\r\n?/g, '\n');
}

/** os.listdir */
function listdir(p) {
  try {
    return fs.readdirSync(p);
  } catch (e) {
    throw osErr(e, p);
  }
}

/** os.makedirs(p, exist_ok=True): путь занят файлом — FileExistsError, как у Python. */
function makedirs(p) {
  if (sovm.ospath.isdir(p)) return;
  try {
    fs.mkdirSync(p, { recursive: true });
  } catch (e) {
    throw osErr(e, p);
  }
  if (!sovm.ospath.isdir(p)) throw osErr({ code: 'EEXIST', syscall: 'mkdir', message: 'EEXIST', path: p }, p);
}

Object.assign(E, { WIN, strerror, strOs, imyaOs, oshibkaOs, jeOs, osErr, utf8Strogo, jsonOshibka, jsonLoads, chitatTekst,
  listdir, makedirs });

/** for x in v — как обходит Python: список — элементы, строка — знаки, словарь — ключи; иначе TypeError. */
function seq(v) {
  if (Array.isArray(v)) return v;
  if (typeof v === 'string') return Array.from(v);
  if (isDict(v)) return keys(v);
  throw new PyError('TypeError', "'" + tipPy(v) + "' object is not iterable");
}

/** x in d (ключи словаря): список и словарь — TypeError unhashable, как у Python. */
function dictIn(x, d) {
  if (Array.isArray(x) || isDict(x)) throw new PyError('TypeError', "unhashable type: '" + tipPy(x) + "'");
  return typeof x === 'string' && own(d, x);
}

Object.assign(E, { seq, dictIn });

// ---------------------------------------------------------------- sum() Python 3.12+

/** sum() Python 3.12+: целые — точно; с первого float — сумма Ноймайера (компенсация), как в CPython. Значение float —
 *  PyFloat или дробное число; целое число JS — int Python. → [сумма, float ли]. */
function pySum(sp) {
  let i = 0, k = 0;
  while (k < sp.length && !(sp[k] instanceof PyFloat) && Number.isInteger(N(sp[k]))) i += N(sp[k++]);
  if (k === sp.length) return [i, false];
  let f = i + N(sp[k++]), c = 0.0;
  for (; k < sp.length; k++) {
    const v = sp[k];
    if (v instanceof PyFloat || !Number.isInteger(N(v))) {
      const x = N(v);
      const t = f + x;
      if (Math.abs(f) >= Math.abs(x)) c += (f - t) + x;
      else c += (x - t) + f;
      f = t;
    } else f += N(v);
  }
  if (c && Number.isFinite(c)) f += c;
  return [f, true];
}

/** sum() Python 3.12+ по списку float (каждое слагаемое — float, даже целое по значению): первое — к 0 просто, дальше —
 *  Ноймайер, как в CPython. Пустой список — 0 (int у Python: где это важно, смотрит вызывающий). */
function sumF(sp) {
  if (!sp.length) return 0;
  let f = 0 + N(sp[0]), c = 0.0;
  for (let k = 1; k < sp.length; k++) {
    const x = N(sp[k]);
    const t = f + x;
    if (Math.abs(f) >= Math.abs(x)) c += (f - t) + x;
    else c += (x - t) + f;
    f = t;
  }
  if (c && Number.isFinite(c)) f += c;
  return f;
}

Object.assign(E, { pySum, sumF });

// ---------------------------------------------------------------- ключ кортежа

/** Ключ значения Python для Map и Set: строка, число, None, дата и кортеж (массив) различаются, как у hash()/==.
 *  1 и 1.0 — один ключ, как у Python. */
function kluch(x) {
  if (x === null || x === undefined) return 'N';
  if (typeof x === 'string') return 's' + x;
  if (typeof x === 'boolean') return 'n' + (x ? 1 : 0);
  if (isNum(x)) return 'n' + String(N(x));
  if (Array.isArray(x)) return 't[' + x.map((v) => JSON.stringify(kluch(v))).join(',') + ']';
  if (x instanceof dt.PyDateTime) return 'T' + x.isoformat();
  if (x instanceof dt.PyDate) return 'd' + x.isoformat();
  throw new PyError('TypeError', "unhashable type: '" + tipPy(x) + "'");
}

Object.assign(E, { kluch });

// ---------------------------------------------------------------- int() строки цифр Юникода

// Цифра Юникода (Nd) → ASCII: цифры идут подряд десятками от нуля, поэтому значение — шаг от начала серии (как в razbor).
const RX_ND = /^\p{Nd}$/u;
function cifraAscii(ch) {
  const c = ch.codePointAt(0);
  if (c >= 0x30 && c <= 0x39) return ch;
  let n = c;
  while (n > 0 && RX_ND.test(String.fromCodePoint(n - 1))) n--;
  return String((c - n) % 10);
}
/** int(s) Python для строки, которую регулярка \d уже признала числом. */
function intPy(s) {
  let out = '';
  for (const ch of s) out += RX_ND.test(ch) ? cifraAscii(ch) : ch;
  return Number(out);
}

Object.assign(E, { intPy });

// ================================================================ своё Co-CFO

// ---------------------------------------------------------------- int и float Python

/** float ли число Python: PyFloat (или дробное число JS — его даёт только счёт, который забыли обернуть). */
const jeFloat = (x) => x instanceof PyFloat || (typeof x === 'number' && !Number.isInteger(x));
const _vy = (f, v) => (f ? new PyFloat(v) : v === 0 ? 0 : v);
/** a + b, a - b, a * b — int, если оба int; иначе float. */
const pa = (a, b) => _vy(jeFloat(a) || jeFloat(b), N(a) + N(b));
const ps = (a, b) => _vy(jeFloat(a) || jeFloat(b), N(a) - N(b));
const pm = (a, b) => _vy(jeFloat(a) || jeFloat(b), N(a) * N(b));
/** a / b — всегда float; деление на ноль — ZeroDivisionError с фразой Python 3.13. */
function pd(a, b) {
  if (N(b) === 0) throw new PyError('ZeroDivisionError', jeFloat(a) || jeFloat(b) ? 'float division by zero' : 'division by zero');
  return new PyFloat(N(a) / N(b));
}
/** a ** b: int ** int (b ≥ 0) — int; иначе float. */
function pp(a, b) {
  if (!jeFloat(a) && !jeFloat(b) && N(b) >= 0) return N(a) ** N(b);
  if (N(a) === 0 && N(b) < 0) throw new PyError('ZeroDivisionError', 'zero to a negative power');
  return new PyFloat(N(a) ** N(b));
}
/** -a, abs(a) — тип тот же. */
const pneg = (a) => _vy(jeFloat(a), -N(a));
const pabs = (a) => _vy(jeFloat(a), Math.abs(N(a)));
/** max(…), min(…) Python: при равенстве — первый (его тип и остаётся). */
function pmax(...xs) {
  if (xs.length === 1 && Array.isArray(xs[0])) xs = xs[0];
  if (!xs.length) throw new PyError('ValueError', 'max() iterable argument is empty');
  let b = xs[0];
  for (const x of xs.slice(1)) if (N(x) > N(b)) b = x;
  return b;
}
function pmin(...xs) {
  if (xs.length === 1 && Array.isArray(xs[0])) xs = xs[0];
  if (!xs.length) throw new PyError('ValueError', 'min() iterable argument is empty');
  let b = xs[0];
  for (const x of xs.slice(1)) if (N(x) < N(b)) b = x;
  return b;
}
/** sum(sp) Python 3.12+: int или float, как у Python. */
function psum(sp, start = 0) {
  const [v, f] = pySum([start].concat(sp));
  return _vy(f, v);
}
/** int(x) для float — отсечение к нулю. */
const pint = (x) => { const v = Math.trunc(N(x)); return v === 0 ? 0 : v; };
/** isinstance(x, (int, float)) and not isinstance(x, bool) */
const chisloLi = (x) => typeof x === 'number' || x instanceof PyFloat || typeof x === 'bigint';
/** math.isfinite */
const konechno = (x) => Number.isFinite(N(x));

Object.assign(E, { jeFloat, pa, ps, pm, pd, pp, pneg, pabs, pmax, pmin, psum, pint, chisloLi, konechno });

// ---------------------------------------------------------------- исключения Python: имя и род

// Родители классов исключений Python, которые встречаются в коде мода (except ValueError ловит и разбор JSON, и
// UnicodeDecodeError; except OSError — все ошибки файлов).
const ROD = { JSONDecodeError: 'ValueError', UnicodeDecodeError: 'ValueError', UnicodeError: 'ValueError',
  ValueError: 'Exception', TypeError: 'Exception', AttributeError: 'Exception', KeyError: 'LookupError',
  IndexError: 'LookupError', LookupError: 'Exception', ZeroDivisionError: 'ArithmeticError',
  OverflowError: 'ArithmeticError', ArithmeticError: 'Exception', FileNotFoundError: 'OSError',
  PermissionError: 'OSError', IsADirectoryError: 'OSError', NotADirectoryError: 'OSError', FileExistsError: 'OSError',
  OSError: 'Exception', Otkaz: 'ValueError' };
/** type(e).__name__ ошибки, как у Python (ошибки fs — по коду). */
function imyaOshibki(e) {
  if (e instanceof PyError) return e.osError ? imyaOs(e) : e.pyType;
  if (oshibkaOs(e)) return imyaOs(e);
  return (e && e.name) || 'Error';
}
/** isinstance(e, tip) по роду классов Python. */
function jeTip(e, ...tipy) {
  let n = imyaOshibki(e);
  while (n) {
    if (tipy.includes(n)) return true;
    n = ROD[n];
  }
  return false;
}
/** str(e) ошибки, как у Python. */
function strOshibki(e) {
  if (e instanceof PyError) return e.osError ? strOs(e) : e.message;
  if (oshibkaOs(e)) return strOs(e);
  return String(e && e.message);
}

Object.assign(E, { imyaOshibki, jeTip, strOshibki });

// ---------------------------------------------------------------- файлы, как open() Python

/** open(put, 'w', encoding='utf-8'[, newline=…]).write(tekst): newline null — текстовый режим Python, каждый '\n' —
 *  конец строки системы (на Windows — '\r\n'); '' или '\n' — как есть. Ошибка ОС — PyError с фразой Python. */
function pisat(put, tekst, newline = null) {
  const t = newline === null && WIN ? tekst.split('\n').join('\r\n') : tekst;
  try {
    fs.writeFileSync(put, t, 'utf8');
  } catch (e) {
    throw osErr(e, put);
  }
}

/** open(put, encoding='utf-8').read() — BOM остаётся знаком '\ufeff' (sig — снимается), концы строк — '\n'. */
function chitat(put, sig = false) {
  let b;
  try {
    b = fs.readFileSync(put);
  } catch (e) {
    throw osErr(e, put);
  }
  if (sig && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return utf8Strogo(b.subarray(3)).replace(/\r\n?/g, '\n');
  return utf8Strogo(b).replace(/\r\n?/g, '\n');
}

/** json.loads(t) Python, вместе с отказом на BOM в начале. */
function jsonIz(t) {
  if (t.startsWith('\ufeff')) {
    throw new PyError('JSONDecodeError', 'Unexpected UTF-8 BOM (decode using utf-8-sig): line 1 column 1 (char 0)');
  }
  return jsonLoads(t);
}

/** json.load(open(put, encoding=…)) */
const chitatJson = (put, sig = false) => jsonIz(chitat(put, sig));

/** os.remove */
function udalit(put) {
  try {
    fs.unlinkSync(put);
  } catch (e) {
    throw osErr(e, put);
  }
}

Object.assign(E, { pisat, chitat, jsonIz, chitatJson, udalit });

/** os.path.getmtime: секунды float, как st_mtime Python (секунды + наносекунды × 1e-9). */
function getmtime(put) {
  let s;
  try {
    s = fs.statSync(put, { bigint: true });
  } catch (e) {
    throw osErr(e, put);
  }
  const ns = s.mtimeNs;
  let sec = ns / 1000000000n, nsec = ns % 1000000000n;
  if (nsec < 0n) { nsec += 1000000000n; sec -= 1n; }
  return Number(sec) + Number(nsec) * 1e-9;
}

Object.assign(E, { getmtime });

/** os.path.splitext: точка после последнего разделителя, ведущие точки имени — не расширение. */
function splitext(p) {
  const r = Math.max(p.lastIndexOf('/'), WIN ? p.lastIndexOf('\\') : -1);
  const t = p.lastIndexOf('.');
  if (t > r) {
    for (let i = r + 1; i < t; i++) if (p[i] !== '.') return [p.slice(0, t), p.slice(t)];
  }
  return [p, ''];
}

Object.assign(E, { splitext });

/** os.path.lexists */
function _lexists(p) {
  try {
    fs.lstatSync(p);
    return true;
  } catch (e) {
    return false;
  }
}

Object.assign(E, { _lexists });
