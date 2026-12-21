'use strict';
// Общее для программ модуля «Качество» на JS — перенос obshchee.py (эталон — он, рядом): папки, время с поясом, числа
// по-русски, записи JSON, отказ, стандартный ввод. Node 18+, CommonJS, без пакетов. Правила — в obshchee.py.
//
// Как JS держит поведение Python (то же, что в saleslib/common.cjs модуля продаж):
// - Словари — обычные объекты JS. Записи читаются sovm.json.loads с порядком ключей (ORDER) и PyFloat для чисел
//   с точкой, поэтому записанное снова ложится тем же порядком и с «1.0». Новый ключ — pset (порядок вставки dict).
// - float Python, который уходит в запись или в str(), — PyFloat (fl); для счёта — N(x).
// - g(d, k) — d.get(k) по своим ключам; I(d, k) — d[k] с KeyError, как у Python.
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
const { PyError, PyFloat, pyPercent, pyStr, pyRepr, pyFormat, floatRepr, json, re, str, dt, ospath } = sovm;
const Z = require('./razbor.cjs');

const E = module.exports;
E._sovm = sovm;
E.Z = Z;

// ---------------------------------------------------------------- как у Python: истинность, числа, словари

const isDict = (x) => x !== null && typeof x === 'object' && !Array.isArray(x)
  && (Object.getPrototypeOf(x) === Object.prototype || Object.getPrototypeOf(x) === null);
const isNum = (x) => typeof x === 'number' || x instanceof PyFloat || typeof x === 'boolean' || typeof x === 'bigint';
/** isinstance(x, (int, float)) без bool — для значений из записей bool не бывает числом в этом модуле. */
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
  return 'object';
}

const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k) && o[k] !== undefined;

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

/** x[k] Python для словаря и списка: нет ключа — KeyError, не то — TypeError. */
function I(o, k) {
  if (isDict(o)) {
    if (!own(o, k)) throw new PyError('KeyError', pyRepr(k));
    return o[k];
  }
  if (Array.isArray(o)) {
    if (typeof k !== 'number') throw new PyError('TypeError', 'list indices must be integers or slices, not ' + tipPy(k));
    const i = k < 0 ? o.length + k : k;
    if (i < 0 || i >= o.length) throw new PyError('IndexError', 'list index out of range');
    return o[i];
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

function setdefault(o, k, v) {
  if (!own(o, k)) pset(o, k, v);
  return o[k];
}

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
const vIn = (x, sp) => sp.some((v) => ravno(v, x));

/** '…' % (…) Python */
const pct = (fmt, args) => pyPercent(fmt, Array.isArray(args) ? args : [args]);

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
  if (a === null && b === null) return 0;
  throw new PyError('TypeError', "'<' not supported between instances of '" + tipPy(a) + "' and '" + tipPy(b) + "'");
}
/** sorted(sp, key=…) — устойчиво, как у Python. */
const sorted = (sp, key = (x) => x) => sp.map((x, i) => [key(x), i, x])
  .sort((a, b) => cmpVal(a[0], b[0]) || a[1] - b[1]).map((x) => x[2]);
/** sorted(set(sp)) */
function sortedSet(sp) {
  const out = [];
  for (const x of sp) if (!out.some((y) => ravno(y, x))) out.push(x);
  return sorted(out);
}
/** Уникальные в порядке первого появления (set для проверок «in»). */
function unikalnye(sp) {
  const out = [];
  for (const x of sp) if (!out.some((y) => ravno(y, x))) out.push(x);
  return out;
}
/** max(sp, key=…) — первый наибольший. */
function maxKey(sp, key = (x) => x) {
  if (!sp.length) throw new PyError('ValueError', 'max() iterable argument is empty');
  let best = sp[0], bk = key(sp[0]);
  for (const x of sp.slice(1)) {
    const k = key(x);
    if (cmpVal(k, bk) > 0) { best = x; bk = k; }
  }
  return best;
}
/** min(sp, key=…) — первый наименьший. */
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
  kopiya, setdefault, ravno, vIn, pct, cmpPy, cmpVal, sorted, sortedSet, unikalnye, maxKey, minKey, srez, dlina });

// ---------------------------------------------------------------- сумма, ошибки ОС, UTF-8 и JSON — как у Python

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
/** sum() как значение Python: float — PyFloat, int — число. */
function summa(sp) {
  const [s, f] = pySum(sp);
  return f ? new PyFloat(s) : s;
}

const WIN = process.platform === 'win32';
const ERRNO = { EPERM: [1, 'Operation not permitted'], ENOENT: [2, 'No such file or directory'],
  EACCES: [13, 'Permission denied'], EEXIST: [17, 'File exists'], ENOTDIR: [20, 'Not a directory'],
  EISDIR: [21, 'Is a directory'], EINVAL: [22, 'Invalid argument'] };

/** str(OSError) Python: «[Errno N] текст: 'путь'». */
function strOs(e) {
  const kod = e.code === 'EISDIR' && WIN ? 'EACCES' : e.code;
  const z = ERRNO[kod];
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
    const o = new PyError('UnicodeDecodeError', t);
    throw o;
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
    const nach = msg === 'Unterminated string starting at' ? pos + 1 : pos;
    let k = nach;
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
    if (e instanceof PyError && e.pyType === 'JSONDecodeError') {
      const o = new PyError('JSONDecodeError', jsonOshibka(e, t));
      throw o;
    }
    throw e;
  }
}

/** Текст файла как open(…, encoding='utf-8-sig') Python: BOM снимается, концы строк — \n. */
function chitatTekst(put, zamena = false) {
  let b = fs.readFileSync(put);
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) b = b.subarray(3);   // место ошибки — от конца BOM, как у Python
  const t = zamena ? new TextDecoder('utf-8', { ignoreBOM: true }).decode(b) : utf8Strogo(b);
  return t.replace(/\r\n?/g, '\n');
}

Object.assign(E, { pySum, summa, WIN, strOs, imyaOs, oshibkaOs, osErr, utf8Strogo, jsonOshibka, jsonLoads, chitatTekst });

// ---------------------------------------------------------------- постоянные, согласие, имя, отказ

E.CONTRACT_VERSION = 1;
E.KONTRAKT_NCR = '1+ru.2';
E.PAPKA_OTVETA = '.quality';
E.BAZA = 'База-знаний-продукта';
E.KOM = 'quality.py';   // строку запуска подставляет quality.cjs при старте

E.DA = re.compile(String.raw`^\s*(?:да|согласен|согласна|подтверждаю|утверждаю)\s*[.!]*\s*$`, re.I);
E.NEYASNO = re.compile(String.raw`^\s*(?:ок|окей|ok|okay|ага|угу|наверно\w*|вроде\w*|может\w*|не знаю|позже|потом|пока нет|`
  + String.raw`да\s*нет|ну\s+да\b.*|да\s*\?.*|.*\b(?:наверное|наверно|вроде|может быть|не уверен\w*)\b.*)`
  + String.raw`[\s.!?…)]*$`, re.I);
E.DALSHE = re.compile(String.raw`^\s*(?:продолжа\w*|давай\w*|дальше|далее|вперёд|вперед|го|go|делай|настрой\w*|`
  + String.raw`используй что есть|как считаешь|на твоё усмотрение|на твое усмотрение|всё|все|`
  + String.raw`да[,\s]+(?:и\s+)?(?:всё|все|остальное|на всё|на все|везде)\b.*|`
  + String.raw`(?:всё|все|остальное)\s+(?:тоже|так же|также)\b.*)[\s.!)]*$`, re.I);
E.NET_IMENI = re.compile(String.raw`^\s*(?:нет|не скажу|не назову|не надо|без имени|не важно|неважно|-|—)[\s.!)]*$`, re.I);
E.DOLZHNOSTI = new Set(['начальник', 'начальница', 'директор', 'инженер', 'технолог', 'мастер', 'менеджер', 'главный',
  'главная', 'заместитель', 'зам', 'руководитель', 'специалист', 'контролёр', 'контролер', 'отк', 'наладчик',
  'оператор', 'кладовщик', 'бухгалтер', 'экономист', 'закупщик', 'снабженец', 'плановик', 'владелец',
  'ведущий', 'старший', 'цеха', 'качества', 'производства', 'по', 'отдела', 'службы']);
const _SLOVO_IMENI = String.raw`[А-ЯЁA-Z][а-яёa-z]+(?:-[А-ЯЁA-Z][а-яёa-z]+)?`;
const _INICIALY = String.raw`[А-ЯЁA-Z]\.\s?(?:[А-ЯЁA-Z]\.)?`;
const _S = _SLOVO_IMENI, _I = _INICIALY;
E.IMYA = re.compile('^(?:' + _S + String.raw`\s+` + _S + String.raw`(?:\s+` + _S + ')?|' + _S + String.raw`\s+` + _I + '|'
  + _I + String.raw`\s*` + _S + ')$');

const RX_PROBELY = re.compile(String.raw`\s+`);
const RX_TOCHKA_KONEC = re.compile(String.raw`(?<=[а-яёa-z])\.$`);

/** Слова человека в ответ на «кто подтвердил» → имя как он его назвал (с должностью после запятой) или None. */
function imya_cheloveka(slova) {
  let s = str.rstrip(RX_PROBELY.sub(' ', str.strip(slova || '')), '!');
  s = RX_TOCHKA_KONEC.sub('', s);
  if (!s) return null;
  const chast = str.strip(s.split(',')[0]);
  if (!E.IMYA.match(chast)) return null;
  if (str.split(chast).some((w) => E.DOLZHNOSTI.has(str.strip(str.lower(w), '.')))) return null;
  return srez(s, 0, 160);
}

/** Отказ программы: код, слово, текст для модели. */
class Otkaz extends Error {
  constructor(kod, slovo, tekst) {
    super(tekst);
    this.name = 'Otkaz';
    this.kod = kod; this.slovo = slovo; this.tekst = tekst;
  }
}
E.Otkaz = Otkaz;

const vhod = (tekst) => new Otkaz(10, 'INPUT', 'КОМАНДА НЕ ПРОШЛА: ' + tekst);

Object.assign(E, { imya_cheloveka, vhod });

// ---------------------------------------------------------------- папки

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
  if (ospath.isdir(p)) return;
  try {
    fs.mkdirSync(p, { recursive: true });
  } catch (e) {
    throw osErr(e, p);
  }
  if (!ospath.isdir(p)) throw osErr({ code: 'EEXIST', syscall: 'mkdir', message: 'EEXIST', path: p }, p);
}

/** Папка данных мода imya — одно правило у всех модулей производства (obshchee.py). */
function papka_moda(kb, imya) {
  const v_baze = ospath.join(kb, '_Моды', imya), zapas = '.' + imya;
  if (ospath.isdir(v_baze)) return v_baze;
  if (ospath.isdir(zapas) && listdir(zapas).some((n) => n !== 'otvet.md' && !n.endsWith('.tmp'))) return zapas;
  return ospath.isdir(kb) ? v_baze : zapas;
}

const papka_dannyh = () => papka_moda(E.BAZA, 'quality');

function papka(...chasti) {
  const p = ospath.join(papka_dannyh(), ...chasti);
  try {
    makedirs(p);
  } catch (e) {
    if (e instanceof PyError && e.osError) throw new Otkaz(12, 'ENV', pct('В папку данных нельзя писать: %s', [e.message]));
    throw e;
  }
  return p;
}

const otn = (p) => ospath.relpath(p).split(path.sep).join('/');

Object.assign(E, { listdir, makedirs, papka_moda, papka_dannyh, papka, otn });

// ---------------------------------------------------------------- время

const seychas = () => dt.PyDateTime.now().astimezone().replace({ microsecond: 0 });

/** Сейчас — в поясе площадки (пояс времени находки). */
const seychas_v = (akt) => seychas().astimezone(dt.PyDateTime.fromisoformat(I(akt, 'found_at')).tzinfo);

const zaglavnaya = (s) => (s ? str.upper(srez(s, 0, 1)) + srez(s, 1) : s);

const pusto_vremya = (s) => s === null || s === undefined || s === '';

/** Время с поясом (общий разбор набора). Без пояса — отказ. */
function vremya(s, pole, pustoe = false) {
  if (pusto_vremya(s)) {
    if (pustoe) return null;
    throw vhod(pct('нет поля «%s» — время с поясом, например 2026-12-05T10:30:00+05:00.', [pole]));
  }
  let v;
  try {
    v = Z.vremya(s, null, false);
  } catch (e) {
    if (e instanceof Z.Otkaz) throw vhod(pct('«%s» в поле «%s» — не время. Нужно так: 2026-12-05T10:30:00+05:00.', [s, pole]));
    throw e;
  }
  if (v === null) throw vhod(pct('нет поля «%s» — время с поясом, например 2026-12-05T10:30:00+05:00.', [pole]));
  if (v.tzinfo === null) {
    throw vhod(pct('в поле «%s» время без пояса («%s»). Допиши пояс площадки, например +05:00; какой он — спроси '
      + 'человека, не угадывай.', [pole, s]));
  }
  return v;
}

function data(s, pole, pustoe = false) {
  if (pusto_vremya(s)) {
    if (pustoe) return null;
    throw vhod(pct('нет поля «%s» — дата ГГГГ-ММ-ДД.', [pole]));
  }
  let d;
  try {
    d = Z.data(s, false);
  } catch (e) {
    if (e instanceof Z.Otkaz) throw vhod(pct('в поле «%s»: %s.', [pole, e.prichina]));
    throw e;
  }
  if (d === null) throw vhod(pct('нет поля «%s» — дата ГГГГ-ММ-ДД.', [pole]));
  return d;
}

const iso = (v) => (T(v) ? v.isoformat() : null);

/** Время для человека: 05.12.2026 10:30 (+05:00). */
function kratko(v) {
  if (!T(v)) return '—';
  if (typeof v === 'string') v = dt.PyDateTime.fromisoformat(v);
  const z = v.strftime('%z');
  return z ? pct('%s (%s:%s)', [v.strftime('%d.%m.%Y %H:%M'), z.slice(0, 3), z.slice(3)]) : v.strftime('%d.%m.%Y %H:%M');
}

Object.assign(E, { seychas, seychas_v, zaglavnaya, vremya, data, iso, kratko });

// ---------------------------------------------------------------- числа

/** Число по общему правилу набора; пусто, не число и спорное — None. */
function chislo(x) {
  try {
    return Z.chislo(x);
  } catch (e) {
    if (e instanceof Z.Otkaz) return null;
    throw e;
  }
}

/** Почему значение не число — фраза для отказа; число или пусто — ''. */
const chislo_prichina = (x) => Z.chislo_ili_net(x)[1];

/** Число по-русски: запятая, без хвостовых нулей, пробел тысяч. */
function ch(x, znakov = 4) {
  if (x === null || x === undefined) return '—';
  const v = N(x);
  // целое (и float с целым значением) — как int: '{:,}'; большие — тем же видом через '{:,.4f}', цифры те же
  if (typeof v === 'number' && Number.isInteger(v) && Math.abs(v) < 1e15) {
    return pyFormat(v, ',').split(',').join(' ');
  }
  const t = str.rstrip(str.rstrip(pyFormat(new PyFloat(v), ',.' + znakov + 'f'), '0'), '.');
  return t.split(',').join(' ').split('.').join(',');
}

/** Ровно столько знаков после запятой — для пределов карт. */
const ch_tochno = (x, znakov) => pyFormat(new PyFloat(N(x)), '.' + znakov + 'f').split('.').join(',');

Object.assign(E, { chislo, chislo_prichina, ch, ch_tochno });

// ---------------------------------------------------------------- записи

E.SVOI_PAPKI = ['8d', 'акты', 'реестр', 'числа', 'документы', 'флаги', 'effekt'];

/** Путь ведёт в папку записей программы? */
function svoya_zapis(put) {
  try {
    const r = ospath.normcase(ospath.realpath(put));
    for (const c of E.SVOI_PAPKI) {
      const k = ospath.normcase(ospath.realpath(ospath.join(papka_dannyh(), c)));
      if (r === k || r.startsWith(k + path.sep)) return true;
    }
  } catch (e) {
    if (e instanceof PyError && e.osError) return false;
    throw e;
  }
  return false;
}

// ---------------------------------------------------------------- стандартный ввод

E.METKA = 'VHOD';
E.METKA_OTVETA = 'OTVET';
E._VVOD = [];

/** Текст стандартного ввода (читается один раз за вызов). Ввода нет или он с клавиатуры — пусто. */
function standartnyy_vvod() {
  if (!E._VVOD.length) {
    let b = Buffer.alloc(0);
    if (!process.stdin.isTTY) {
      try {
        b = fs.readFileSync(0);
      } catch (e) {
        b = Buffer.alloc(0);
      }
    }
    if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) b = b.subarray(3);
    try {
      E._VVOD.push(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(b).split('\r\n').join('\n'));
    } catch (e) {
      E._VVOD.push(null);
    }
  }
  return E._VVOD[0];
}

/** Как передать вход: команда с «-» и heredoc оболочки. */
function kak_vvod(komanda, metka = E.METKA, chto = 'JSON') {
  if (!komanda.includes("<<'")) komanda = pct("%s <<'%s'", [komanda, metka]);
  return pct('%s, следом %s, последней строкой %s', [komanda, chto, metka]);
}

function iz_vvoda(chto, komanda, metka = E.METKA, chem = 'JSON') {
  const t = standartnyy_vvod();
  if (t === null) {
    throw vhod(pct('%s пришёл не в UTF-8. Передай его стандартным вводом из Bash: %s.', [chto, kak_vvod(komanda, metka, chem)]));
  }
  if (!str.strip(t)) {
    throw vhod(pct('%s не пришёл: после «-» передай его стандартным вводом — %s. Ничего не записано.', [
      chto, kak_vvod(komanda, metka, chem)]));
  }
  return t;
}

/** Вход модели: «-» — JSON стандартным вводом; иначе файл (прежний путь), но не из папок записей программы. */
function chitat_vhod(put, chto = 'файл', komanda = null) {
  if (put === '-') {
    const t = iz_vvoda(chto, komanda || kom('<команда>', '-'));
    try {
      return jsonLoads(t);
    } catch (e) {
      if (e instanceof PyError && e.pyType === 'JSONDecodeError') {
        throw vhod(pct('%s — не JSON: %s. Проверь запятые и кавычки и передай снова. Ничего не записано.', [chto, e.message]));
      }
      throw e;
    }
  }
  if (svoya_zapis(put)) {
    throw vhod(pct('%s «%s» лежит в папке записей программы — там её записи. Передай свою часть стандартным вводом: '
      + 'вместо пути «-» и %s.', [chto, put, str.strip(kak_vvod('', E.METKA))]));
  }
  return chitat_json(put, chto);
}

/** Текстовый вход модели (кандидаты): «-» — стандартный ввод; иначе файл. */
function chitat_tekst_vhoda(put, chto = 'файл', komanda = null) {
  if (put === '-') return iz_vvoda(chto, komanda || kom('<команда>', '-'), E.METKA, 'текст');
  if (!ospath.isfile(put)) return null;
  return chitatTekst(put, true);
}

function chitat_json(put, chto = 'файл') {
  if (!ospath.isfile(put)) throw vhod(pct('%s «%s» не найден. Путь — от рабочей папки.', [chto, put]));
  let t;
  try {
    t = chitatTekst(put);
  } catch (e) {
    if (e instanceof PyError && e.pyType === 'UnicodeDecodeError') {
      throw vhod(pct('%s «%s» — не JSON: %s. Проверь запятые и кавычки.', [chto, put, e.message]));
    }
    if (oshibkaOs(e)) throw vhod(pct('%s «%s» не открывается: %s', [chto, put, strOs(osErr(e, put))]));
    throw e;
  }
  try {
    return jsonLoads(t);
  } catch (e) {
    if (e instanceof PyError && e.pyType === 'JSONDecodeError') {
      throw vhod(pct('%s «%s» — не JSON: %s. Проверь запятые и кавычки.', [chto, put, e.message]));
    }
    throw e;
  }
}

const dumps = (obj) => json.dumps(obj, { ensureAscii: false, indent: 1 });

function pisat_json(put, obj) {
  makedirs(ospath.dirname(put) || '.');
  const vrem = put + '.tmp';
  fs.writeFileSync(vrem, dumps(obj));
  fs.renameSync(vrem, put);
}

function pisat_tekst(put, tekst) {
  makedirs(ospath.dirname(put) || '.');
  fs.writeFileSync(put, str.rstrip(tekst) + '\n');
}

const RX_IMYA_FAYLA = re.compile(String.raw`[\w.-]{1,60}`);

/** Номер акта как часть имени файла: буквы, цифры, «-», «_», «.». */
function imya_fayla(ref) {
  if (!T(ref) || typeof ref !== 'string' || !RX_IMYA_FAYLA.fullmatch(ref) || ref.startsWith('.')) {
    throw vhod(pct('номер «%s» не годится для имени файла: только буквы, цифры, «-», «_», «.», до 60 знаков.', [ref]));
  }
  return ref;
}

const pusto = (x) => x === null || x === undefined || (typeof x === 'string' && !str.strip(x))
  || ((Array.isArray(x) || isDict(x)) && !T(x));

Object.assign(E, { svoya_zapis, standartnyy_vvod, kak_vvod, iz_vvoda, chitat_vhod, chitat_tekst_vhoda, chitat_json, dumps,
  pisat_json, pisat_tekst, imya_fayla, pusto });

// ---------------------------------------------------------------- тексты ответа

const RX_PROBEL = re.compile(String.raw`\s`);

/** Аргумент команды с пробелом — в кавычках. */
function _argument(s) {
  s = pyStr(s);
  if (s.slice(0, 1) === '"' || !RX_PROBEL.search(s)) return s;
  return '"' + s + '"';
}

/** Следующая команда — полной строкой запуска. Первая часть — сама команда («capa spc»), остальные — аргументы. */
function kom(...chasti) {
  if (!chasti.length) return E.KOM;
  const s = [E.KOM, chasti[0]].concat(chasti.slice(1).map(_argument)).join(' ');
  return chasti[chasti.length - 1] === '-' ? s + pct(" <<'%s'", [E.METKA]) : s;
}

const skazhi = (tekst, dalshe = '') => pct('СКАЖИ ЧЕЛОВЕКУ дословно:\n«%s»\n\n%s', [str.strip(tekst),
  dalshe || 'Больше ничего не делай.\n']);

const sprosi = (vopros, ref) => pct('СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением, без своих добавлений:\n«%s»\n\n%s', [
  str.strip(vopros), kak_otvet(ref)]);

/** Как передать ответ человека: дословно стандартным вводом, без файла. */
const kak_otvet = (ref) => pct('Его ответ передай программе дословно, ничего не добавляя, стандартным вводом — без файла:\n'
  + '%s\nего слова как есть\n%s\n', [komanda_otveta(ref) + pct(" <<'%s'", [E.METKA_OTVETA]), E.METKA_OTVETA]);

E.RX_VVOD = re.compile('^otvet=@([A-Za-z][A-Za-z0-9_-]{0,39})$');

const komanda_otveta = (ref) => kom('answer', ref, 'otvet=-');

const ne_proshla = (chto, dalshe) => pct('КОМАНДА НЕ ПРОШЛА: %s\n%s\n', [str.strip(chto), str.strip(dalshe)]);

/** Аргументы answer после номера акта → «-» (стандартный ввод) или ключ прежнего файла. */
function klyuch_otveta(argv, ref) {
  if (argv.length === 1 && argv[0] === 'otvet=-') return '-';
  const m = argv.length === 1 ? E.RX_VVOD.match(argv[0]) : null;
  if (!m) throw new Otkaz(11, 'USAGE', ne_proshla('слова человека в команде не принимаю.', kak_otvet(ref)));
  return m.group(1);
}

/** Слова человека: «-» — стандартный ввод; иначе прежний файл .backlog/vvod/<ключ>.txt (после чтения убирается). */
function slova_iz_fayla(klyuch, ref) {
  if (klyuch === '-') {
    const t = standartnyy_vvod();
    if (t === null || !str.strip(t)) {
      throw vhod(pct('ответа человека нет: стандартный ввод %s. Ничего не записано. Задай вопрос, если ещё не '
        + 'задал, и передай его ответ дословно — %s', [t === null ? 'не в UTF-8' : 'пуст', kak_otvet(ref)]));
    }
    return str.strip(t);
  }
  const put = ospath.join('.backlog', 'vvod', klyuch + '.txt');
  let b;
  try {
    b = fs.readFileSync(put);
  } catch (e) {
    throw vhod(pct('ответа человека нет. Задай вопрос и передай его ответ дословно — %s', [kak_otvet(ref)]));
  }
  let t;
  try {
    if ((b[0] === 0xff && b[1] === 0xfe) || (b[0] === 0xfe && b[1] === 0xff)) {
      const be = b[0] === 0xfe;
      t = new TextDecoder(be ? 'utf-16be' : 'utf-16le', { fatal: true, ignoreBOM: true }).decode(b.subarray(2));
    } else {
      if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) b = b.subarray(3);
      t = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(b);
    }
  } catch (e) {
    throw vhod(pct('ответ человека пришёл не в UTF-8 — передай его стандартным вводом: %s', [kak_otvet(ref)]));
  }
  try {
    fs.unlinkSync(put);
  } catch (e) { /* как OSError у Python — молча */ }
  return str.strip(t.split('\r\n').join('\n'));
}

E.PUTI = re.compile(String.raw`\.quality|_Моды|\.(?:md|json|csv|html)\b`);
E.TIHO = 'Пути и имена файлов здесь — для тебя: человеку покажи содержимое, а путь, папку и имя файла не называй.';

function rabota(tekst) {
  const t = str.strip(tekst);
  return 'ТВОЯ РАБОТА, человека не спрашивай. ' + t + (E.PUTI.search(t) ? '\n\n' + E.TIHO : '') + '\n';
}

Object.assign(E, { _argument, kom, skazhi, sprosi, kak_otvet, komanda_otveta, ne_proshla, klyuch_otveta, slova_iz_fayla,
  rabota });
