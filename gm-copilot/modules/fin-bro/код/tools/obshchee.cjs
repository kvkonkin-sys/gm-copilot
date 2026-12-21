'use strict';
// Общее для программы Fin-Bro на JS (finbro.cjs, reestry.cjs): как JS держит поведение Python. Эталон — finbro.py и
// reestry.py рядом; правила модуля — там, здесь только поведение языка и стандартной библиотеки. Node 18+, CommonJS,
// без пакетов. Первая половина — копия company-data/код/tools/datalib/obshchee.cjs (то же поведение языка, sum() Python
// 3.12+ — pySum, sumF, ключ кортежа kluch); своё — ниже «urllib.parse», «idna», «ipaddress», «urllib.request»: адреса,
// запросы и ошибки сети, как их видит программа на Python.
//
// Как JS держит поведение Python:
// - Словари — обычные объекты JS. Записи читаются sovm.json.loads с порядком ключей (ORDER) и PyFloat для чисел
//   с точкой, поэтому записанное снова ложится тем же порядком и с «1.0». Новый ключ — pset (порядок вставки dict):
//   ключ вида «1» объект JS иначе поставил бы вперёд.
// - float Python, который уходит в запись или в str(), — PyFloat (fl); для счёта — N(x).
// - Кортеж Python — массив JS; словарь или множество с ключом-кортежем — Map или Set по kluch(x).
// - g(d, k) — d.get(k) по своим ключам; I(d, k) — d[k] с KeyError, как у Python.
// - Ошибки Python — PyError (sovm) с именем класса в pyType; семейства классов (OSError, URLError, ValueError) —
//   jeOSError, jeURLError, jeValueError: так JS ловит то же, что except Python.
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
    if (v === d) throw new Error('fin-bro obshchee.cjs: не найден модуль совместимости sovm (sovm/sovm.cjs)');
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

// ---------------------------------------------------------------- семейства ошибок Python

const SEMYA_OS = new Set(['OSError', 'FileNotFoundError', 'PermissionError', 'IsADirectoryError', 'NotADirectoryError',
  'FileExistsError', 'TimeoutError', 'ConnectionError', 'ConnectionRefusedError', 'ConnectionResetError',
  'ConnectionAbortedError', 'BrokenPipeError', 'URLError', 'HTTPError', 'gaierror', 'SSLError', 'SSLCertVerificationError',
  'RemoteDisconnected', 'IncompleteRead']);
const SEMYA_URL = new Set(['URLError', 'HTTPError']);
const SEMYA_VALUE = new Set(['ValueError', 'JSONDecodeError', 'UnicodeDecodeError', 'UnicodeEncodeError', 'UnicodeError']);
/** except OSError: ошибки ОС, сети и urllib (URLError, HTTPError — наследники OSError). */
const jeOSError = (e) => jeOs(e) || (e instanceof PyError && SEMYA_OS.has(e.pyType));
/** except urllib.error.URLError (и HTTPError) */
const jeURLError = (e) => e instanceof PyError && SEMYA_URL.has(e.pyType);
/** except ValueError (JSONDecodeError, UnicodeDecodeError, Otkaz разбора — наследники) */
const jeValueError = (e) => e instanceof PyError && SEMYA_VALUE.has(e.pyType);
/** type(e).__name__ */
function imyaOshibki(e) {
  if (e instanceof PyError) return e.pyType;
  if (oshibkaOs(e)) return imyaOs(e);
  return (e && e.name) || 'Error';
}
/** str(e) */
function strOshibki(e) {
  if (e instanceof PyError) return e.osError ? strOs(e) : String(e.message);
  if (oshibkaOs(e)) return strOs(e);
  return String(e && e.message);
}

Object.assign(E, { jeOSError, jeURLError, jeValueError, imyaOshibki, strOshibki });

// ---------------------------------------------------------------- urllib.parse

const ALWAYS_SAFE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_.-~';

/** urllib.parse.quote(s, safe): UTF-8, %XX заглавными. */
function quote(s, safe = '/') {
  const ok = new Set((ALWAYS_SAFE + safe).split('').map((c) => c.charCodeAt(0)).filter((c) => c < 128));
  let out = '';
  for (const b of Buffer.from(String(s), 'utf8')) {
    out += ok.has(b) ? String.fromCharCode(b) : '%' + b.toString(16).toUpperCase().padStart(2, '0');
  }
  return out;
}
/** urllib.parse.quote_plus */
function quote_plus(s, safe = '') {
  s = String(s);
  if (!s.includes(' ')) return quote(s, safe);
  return quote(s, safe + ' ').replace(/ /g, '+');
}
/** urllib.parse.unquote: %XX в кусках ASCII → байты → UTF-8 с заменой битого. */
function unquote(s) {
  s = String(s);
  if (!s.includes('%')) return s;
  return s.replace(/[\x00-\x7f]+/g, (kus) => {
    const b = [];
    for (let i = 0; i < kus.length; i++) {
      if (kus[i] === '%' && /^[0-9a-fA-F]{2}$/.test(kus.slice(i + 1, i + 3))) {
        b.push(parseInt(kus.slice(i + 1, i + 3), 16));
        i += 2;
      } else b.push(kus.charCodeAt(i));
    }
    return new TextDecoder('utf-8').decode(Buffer.from(b));
  });
}
/** urllib.parse.urlencode(dict или пары): str() значения, quote_plus. */
function urlencode(q) {
  const pary = Array.isArray(q) ? q : items(q);
  return pary.map(([k, v]) => quote_plus(pyStr(k)) + '=' + quote_plus(pyStr(v))).join('&');
}

const SCHEME_CHARS = /^[A-Za-z0-9+\-.]*$/;
const USES_NETLOC = new Set(['', 'ftp', 'http', 'gopher', 'nntp', 'telnet', 'imap', 'wais', 'file', 'mms', 'https',
  'shttp', 'snews', 'prospero', 'rtsp', 'rtsps', 'rtspu', 'rsync', 'svn', 'svn+ssh', 'sftp', 'nfs', 'git', 'git+ssh',
  'ws', 'wss', 'itms-services']);
const USES_RELATIVE = new Set(['', 'ftp', 'http', 'gopher', 'nntp', 'imap', 'wais', 'file', 'https', 'shttp', 'mms',
  'prospero', 'rtsp', 'rtsps', 'rtspu', 'sftp', 'svn', 'svn+ssh', 'ws', 'wss']);

/** Результат urlsplit: поля и свойства hostname, port, username, password — как SplitResult Python. */
class SplitResult {
  constructor(scheme, netloc, path, query, fragment) {
    Object.assign(this, { scheme, netloc, path, query, fragment });
  }
  get _hostinfo() {
    const hostinfo = this.netloc.slice(this.netloc.lastIndexOf('@') + 1);
    let hostname, port;
    const br = hostinfo.indexOf('[');
    if (br >= 0) {
      const bracketed = hostinfo.slice(br + 1);
      const z = bracketed.indexOf(']');
      hostname = z >= 0 ? bracketed.slice(0, z) : bracketed;
      const ost = z >= 0 ? bracketed.slice(z + 1) : '';
      const d = ost.indexOf(':');
      port = d >= 0 ? ost.slice(d + 1) : '';
    } else {
      const d = hostinfo.indexOf(':');
      hostname = d >= 0 ? hostinfo.slice(0, d) : hostinfo;
      port = d >= 0 ? hostinfo.slice(d + 1) : '';
    }
    return [hostname, port || null];
  }
  get hostname() {
    const h = this._hostinfo[0];
    if (!h) return null;
    const p = h.indexOf('%');
    return p >= 0 ? h.slice(0, p).toLowerCase() + h.slice(p) : h.toLowerCase();
  }
  get port() {
    const p = this._hostinfo[1];
    if (p === null) return null;
    if (!/^[0-9]+$/.test(p)) throw new PyError('ValueError', 'Port could not be cast to integer value as ' + pyRepr(p));
    const n = Number(p);
    if (n > 65535) throw new PyError('ValueError', 'Port out of range 0-65535');
    return n;
  }
  get _userinfo() {
    const a = this.netloc.lastIndexOf('@');
    if (a < 0) return [null, null];
    const ui = this.netloc.slice(0, a);
    const d = ui.indexOf(':');
    return d >= 0 ? [ui.slice(0, d), ui.slice(d + 1)] : [ui, null];
  }
  get username() { return this._userinfo[0]; }
  get password() { return this._userinfo[1]; }
}

/** urllib.parse.urlsplit Python 3.13 */
function urlsplit(url, scheme = '') {
  url = String(url).replace(/^[\x00-\x20]+/, '').replace(/[\t\r\n]/g, '');
  scheme = scheme.replace(/[\t\r\n]/g, '');
  let netloc = '', query = '', fragment = '';
  const i = url.indexOf(':');
  if (i > 0 && /^[A-Za-z]/.test(url[0]) && SCHEME_CHARS.test(url.slice(0, i))) {
    scheme = url.slice(0, i).toLowerCase();
    url = url.slice(i + 1);
  }
  if (url.slice(0, 2) === '//') {
    let delim = url.length;
    for (const c of '/?#') {
      const w = url.indexOf(c, 2);
      if (w >= 0) delim = Math.min(delim, w);
    }
    netloc = url.slice(2, delim);
    url = url.slice(delim);
    if ((netloc.includes('[') && !netloc.includes(']')) || (netloc.includes(']') && !netloc.includes('['))) {
      throw new PyError('ValueError', 'Invalid IPv6 URL');
    }
  }
  const h = url.indexOf('#');
  if (h >= 0) { fragment = url.slice(h + 1); url = url.slice(0, h); }
  const q = url.indexOf('?');
  if (q >= 0) { query = url.slice(q + 1); url = url.slice(0, q); }
  return new SplitResult(scheme, netloc, url, query, fragment);
}

/** urllib.parse.urlunsplit Python 3.13 */
function urlunsplit([scheme, netloc, url, query, fragment]) {
  if (netloc) {
    if (url && url[0] !== '/') url = '/' + url;
    url = '//' + netloc + url;
  } else if (url.slice(0, 2) === '//') url = '//' + url;
  else if (scheme && USES_NETLOC.has(scheme) && (!url || url[0] === '/')) url = '//' + url;
  if (scheme) url = scheme + ':' + url;
  if (query) url += '?' + query;
  if (fragment) url += '#' + fragment;
  return url;
}

/** urllib.parse.urljoin (параметры «;» — частью пути: в адресах страниц их нет). */
function urljoin(base, url) {
  if (!base) return url;
  if (!url) return base;
  const b = urlsplit(base);
  const u = urlsplit(url, b.scheme);
  let { scheme, netloc, path, query, fragment } = u;
  if (scheme !== b.scheme || !USES_RELATIVE.has(scheme)) return url;
  if (USES_NETLOC.has(scheme)) {
    if (netloc) return urlunsplit([scheme, netloc, path, query, fragment]);
    netloc = b.netloc;
  }
  if (!path) {
    path = b.path;
    if (!query) query = b.query;
    return urlunsplit([scheme, netloc, path, query, fragment]);
  }
  const baseParts = b.path.split('/');
  if (baseParts[baseParts.length - 1] !== '') baseParts.pop();
  let segments;
  if (path[0] === '/') segments = path.split('/');
  else {
    segments = baseParts.concat(path.split('/'));
    segments = [segments[0]].concat(segments.slice(1, -1).filter(Boolean), segments.length > 1 ? [segments[segments.length - 1]] : []);
  }
  const resolved = [];
  for (const seg of segments) {
    if (seg === '..') resolved.pop();
    else if (seg !== '.') resolved.push(seg);
  }
  if (['.', '..'].includes(segments[segments.length - 1])) resolved.push('');
  return urlunsplit([scheme, netloc, resolved.join('/') || '/', query, fragment]);
}

/** urllib.parse.parse_qs (keep_blank_values=False): {имя: [значения]} в порядке появления. */
function parse_qs(qs) {
  const out = D([]);
  for (const nv of String(qs).split('&')) {
    if (!nv) continue;
    const r = nv.indexOf('=');
    if (r < 0) continue;
    const imya = unquote(nv.slice(0, r).replace(/\+/g, ' '));
    const zn = unquote(nv.slice(r + 1).replace(/\+/g, ' '));
    if (!zn.length) continue;
    if (own(out, imya)) out[imya].push(zn);
    else pset(out, imya, [zn]);
  }
  return out;
}

Object.assign(E, { quote, quote_plus, unquote, urlencode, SplitResult, urlsplit, urlunsplit, urljoin, parse_qs,
  USES_NETLOC });

// ---------------------------------------------------------------- idna: имя сайта в запись сети (кодек 'idna' Python)

const url_ = require('url');
/** host.encode('idna').decode('ascii'): метки ASCII — как есть (длина 1–63), остальные — xn--…; иначе UnicodeError. */
function idna(host) {
  if (host === '') return '';
  const metki = host.split(/[.\u3002\uff0e\uff61]/);
  let tochka = false;
  if (metki.length > 1 && metki[metki.length - 1] === '') { tochka = true; metki.pop(); }
  const out = metki.map((m) => {
    if (/^[\x00-\x7f]*$/.test(m)) {
      if (!m.length || m.length > 63) throw new PyError('UnicodeError', 'label empty or too long');
      return m;
    }
    const a = url_.domainToASCII(m);
    if (!a || a.length > 63 || a.includes('.')) throw new PyError('UnicodeError', 'label empty or too long');
    return a;
  });
  return out.join('.') + (tochka ? '.' : '');
}

Object.assign(E, { idna });

// ---------------------------------------------------------------- ipaddress: адрес не из открытого интернета

function ip4(s) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (!m) return null;
  const b = m.slice(1).map(Number);
  if (b.some((x) => x > 255) || m.slice(1).some((x) => x.length > 1 && x[0] === '0')) return null;
  return ((b[0] << 24) >>> 0) + (b[1] << 16) + (b[2] << 8) + b[3];
}
const V4 = (s, n) => [ip4(s), n];
// is_private, is_loopback, is_link_local, is_reserved, is_multicast, is_unspecified — сети IPv4 Python 3.13
const ZAKRYTYE_4 = [V4('0.0.0.0', 8), V4('10.0.0.0', 8), V4('127.0.0.0', 8), V4('169.254.0.0', 16), V4('172.16.0.0', 12),
  V4('192.0.0.0', 24), V4('192.0.2.0', 24), V4('192.168.0.0', 16), V4('198.18.0.0', 15), V4('198.51.100.0', 24),
  V4('203.0.113.0', 24), V4('240.0.0.0', 4), V4('224.0.0.0', 4), V4('255.255.255.255', 32)];
const vSeti4 = (x, [a, n]) => n === 0 || ((x >>> (32 - n)) === (a >>> (32 - n)));

function ip6(s) {
  if (!/^[0-9a-fA-F:.]+$/.test(s)) return null;
  let hvost4 = null;
  const m4 = /:(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (m4) { hvost4 = ip4(m4[1]); if (hvost4 === null) return null; s = s.slice(0, -m4[1].length) + '0:0'; }
  const dv = s.split('::');
  if (dv.length > 2) return null;
  const chast = (t) => (t ? t.split(':') : []);
  const a = chast(dv[0]), b = dv.length === 2 ? chast(dv[1]) : [];
  if ([...a, ...b].some((x) => !/^[0-9a-fA-F]{1,4}$/.test(x))) return null;
  const nuli = 8 - a.length - b.length;
  if (dv.length === 1 ? nuli !== 0 : nuli < 1) return null;
  const gr = [...a, ...Array(dv.length === 2 ? nuli : 0).fill('0'), ...b].map((x) => BigInt(parseInt(x, 16)));
  let v = 0n;
  for (const g of gr) v = (v << 16n) + g;
  if (hvost4 !== null) v = (v >> 32n << 32n) + BigInt(hvost4);
  return v;
}
const V6 = (s, n) => [ip6(s), n];
const ZAKRYTYE_6 = [V6('::1', 128), V6('::', 128), V6('::ffff:0:0', 96), V6('64:ff9b:1::', 48), V6('100::', 64),
  V6('2001::', 23), V6('2001:db8::', 32), V6('2002::', 16), V6('fc00::', 7), V6('fe80::', 10), V6('ff00::', 8),
  V6('::', 8), V6('100::', 8), V6('200::', 7), V6('400::', 6), V6('800::', 5), V6('1000::', 4), V6('4000::', 3),
  V6('6000::', 3), V6('8000::', 3), V6('a000::', 3), V6('c000::', 3), V6('e000::', 4), V6('f000::', 5), V6('f800::', 6),
  V6('fe00::', 9)];
// исключения из «частных» внутри 2001::/23 (is_private у Python — ложь, is_reserved — тоже)
const OTKRYTYE_6 = [V6('2001:1::1', 128), V6('2001:1::2', 128), V6('2001:3::', 32), V6('2001:4:112::', 48),
  V6('2001:20::', 28), V6('2001:30::', 28)];
const vSeti6 = (x, [a, n]) => (x >> BigInt(128 - n)) === (a >> BigInt(128 - n));

/** ipaddress.ip_address(a): закрытый (частный, этот компьютер, локальный, служебный, групповой, «никакой»)? Не адрес —
 *  ValueError, как у Python. */
function zakrytyyIp(a) {
  const x4 = ip4(a);
  if (x4 !== null) return ZAKRYTYE_4.some((s) => vSeti4(x4, s)) && !(a === '192.0.0.9' || a === '192.0.0.10');
  const x6 = ip6(a);
  if (x6 === null) throw new PyError('ValueError', pyRepr(a) + ' does not appear to be an IPv4 or IPv6 address');
  if (OTKRYTYE_6.some((s) => vSeti6(x6, s))) return false;
  return ZAKRYTYE_6.some((s) => vSeti6(x6, s));
}

Object.assign(E, { zakrytyyIp });

// ---------------------------------------------------------------- urllib.request: запрос, перенаправления, ошибки

const http_ = require('http');
const https_ = require('https');

/** urllib.error.HTTPError: str — «HTTP Error 404: Not Found»; .code, .msg, .hdrs, .read() — тело ответа. */
function HTTPError(url, code, msg, hdrs, telo) {
  const e = new PyError('HTTPError', 'HTTP Error ' + code + ': ' + msg);
  Object.assign(e, { url, code, msg, reason: msg, hdrs, telo: telo || Buffer.alloc(0) });
  e.read = () => e.telo;
  return e;
}
/** urllib.error.URLError: str — «<urlopen error …>». */
function URLError(reason) {
  const e = new PyError('URLError', '<urlopen error ' + reason + '>');
  e.reason = reason;
  return e;
}

/** Заголовки ответа: get() без учёта регистра, как HTTPMessage Python. */
class Zagolovki {
  constructor(raw) { this.raw = raw || {}; }
  get(k, d = null) {
    const v = this.raw[String(k).toLowerCase()];
    if (v === undefined) return d;
    return Array.isArray(v) ? v.join(', ') : v;
  }
}

// ошибки проверки сертификата у Node — SSLCertVerificationError у Python
const OSHIBKI_SERTIFIKATA = new Set(['UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'UNABLE_TO_GET_ISSUER_CERT', 'SELF_SIGNED_CERT_IN_CHAIN', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID', 'ERR_TLS_CERT_ALTNAME_INVALID', 'CERT_UNTRUSTED', 'CERT_REJECTED']);

/** Один обмен по HTTP(S) без перенаправлений → { status, reason, headers, telo }. Сбой сети — URLError с причиной. */
function obmen(req, timeout, proverka) {
  return new Promise((resolve, reject) => {
    const u = urlsplit(req.full_url);
    const https = u.scheme === 'https';
    if (u.scheme !== 'http' && !https) {
      reject(URLError('unknown url type: ' + u.scheme));
      return;
    }
    let host = u.hostname || '';
    let port;
    try { port = u.port; } catch (e) { reject(e); return; }
    const put = (u.path || '/') + (u.query ? '?' + u.query : '');
    const zag = Object.assign({}, req.headers);
    if (req.data) zag['Content-Length'] = req.data.length;
    if (req.data && !Object.keys(zag).some((k) => k.toLowerCase() === 'content-type')) {
      zag['Content-Type'] = 'application/x-www-form-urlencoded';
    }
    const opts = { host, port: port || (https ? 443 : 80), path: put, method: req.method, headers: zag,
      servername: https ? host : undefined, rejectUnauthorized: proverka };
    let gotovo = false;
    const k = (https ? https_ : http_).request(opts, (res) => {
      const kuski = [];
      res.on('data', (c) => kuski.push(c));
      res.on('end', () => {
        gotovo = true;
        resolve({ status: res.statusCode, reason: res.statusMessage || '', headers: new Zagolovki(res.headers),
          telo: Buffer.concat(kuski) });
      });
      res.on('error', (e) => { if (!gotovo) { gotovo = true; reject(setevaya(e)); } });
    });
    k.setTimeout(timeout * 1000, () => k.destroy(Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' })));
    k.on('error', (e) => { if (!gotovo) { gotovo = true; reject(setevaya(e)); } });
    if (req.data) k.write(req.data);
    k.end();
  });
}

/** Ошибка сокета Node → URLError Python (причина — текст ошибки; сертификат — SSLCertVerificationError внутри). */
function setevaya(e) {
  if (e instanceof PyError) return e;
  const u = URLError(e.code === 'ETIMEDOUT' ? 'timed out' : '[' + (e.code || 'Errno') + '] ' + e.message);
  if (OSHIBKI_SERTIFIKATA.has(e.code)) u.sertifikat = true;
  return u;
}

/** urllib.request.Request: адрес без «#…», метод — POST при теле. */
function Request(url, { data = null, headers = {}, method = null } = {}) {
  const h = String(url).indexOf('#');
  const full_url = h >= 0 ? String(url).slice(0, h) : String(url);
  return { full_url, data, headers: Object.assign({}, headers), method: method || (data ? 'POST' : 'GET') };
}

/** Открыватель как build_opener(): перенаправления 301/302/303/307/308 — правилами HTTPRedirectHandler (новый адрес —
 *  urljoin, «новый» запрос — GET без тела; не больше 10 и не больше 4 раз один адрес); ответ не 2xx — HTTPError.
 *  perenapravlenie(req, novyy) — свой redirect_request (может бросить отказ). → { status, headers, telo, url }. */
class Opener {
  constructor({ proverka = true, perenapravlenie = null, cookies = false } = {}) {
    this.proverka = proverka;
    this.perenapravlenie = perenapravlenie;
    this.cookies = cookies ? new Map() : null;   // HTTPCookieProcessor: печенье сайта — назад тому же сайту
  }
  async open(req, timeout = 60) {
    const vidennye = new Map();
    for (;;) {
      const host = urlsplit(req.full_url).hostname || '';
      if (this.cookies && this.cookies.has(host) && this.cookies.get(host).size) {
        req.headers.Cookie = [...this.cookies.get(host).entries()].map(([k, v]) => k + '=' + v).join('; ');
      }
      const r = await obmen(req, timeout, this.proverka);
      if (this.cookies) {
        const sc = r.headers.raw['set-cookie'];
        for (const c of Array.isArray(sc) ? sc : sc ? [sc] : []) {
          const m = /^\s*([^=;\s]+)=([^;]*)/.exec(c);
          if (!m) continue;
          if (!this.cookies.has(host)) this.cookies.set(host, new Map());
          this.cookies.get(host).set(m[1], m[2]);
        }
      }
      if (r.status >= 200 && r.status < 300) return { status: r.status, headers: r.headers, telo: r.telo, url: req.full_url };
      const loc = [301, 302, 303, 307, 308].includes(r.status) ? (r.headers.get('location') || r.headers.get('uri')) : null;
      if (loc === null) throw HTTPError(req.full_url, r.status, r.reason, r.headers, r.telo);
      let u = urlsplit(loc);
      if (!['http', 'https', 'ftp', ''].includes(u.scheme)) {
        throw HTTPError(loc, r.status, r.reason + " - Redirection to url '" + loc + "' is not allowed", r.headers, r.telo);
      }
      if (!u.path && u.netloc) u = new SplitResult(u.scheme, u.netloc, '/', u.query, u.fragment);
      let novyy = quote(urlunsplit([u.scheme, u.netloc, u.path, u.query, u.fragment]),
        '!"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~');
      novyy = urljoin(req.full_url, novyy);
      if (this.perenapravlenie) await this.perenapravlenie(req, novyy);
      const m = req.method;
      if (!(([301, 302, 303, 307, 308].includes(r.status) && ['GET', 'HEAD'].includes(m))
            || ([301, 302, 303].includes(r.status) && m === 'POST'))) {
        throw HTTPError(req.full_url, r.status, r.reason, r.headers, r.telo);
      }
      novyy = novyy.replace(/ /g, '%20');
      if ((vidennye.get(novyy) || 0) >= 4 || vidennye.size >= 10) {
        throw HTTPError(req.full_url, r.status, 'The HTTP server returned a redirect error that would lead to an '
          + 'infinite loop.\nThe last 30x error message was:\n' + r.reason, r.headers, r.telo);
      }
      vidennye.set(novyy, (vidennye.get(novyy) || 0) + 1);
      const zag = {};
      for (const [k, v] of Object.entries(req.headers)) if (!['content-length', 'content-type'].includes(k.toLowerCase())) zag[k] = v;
      req = Request(novyy, { headers: zag, method: m === 'HEAD' ? 'HEAD' : 'GET' });
    }
  }
}

Object.assign(E, { HTTPError, URLError, Zagolovki, obmen, setevaya, Request, Opener });
