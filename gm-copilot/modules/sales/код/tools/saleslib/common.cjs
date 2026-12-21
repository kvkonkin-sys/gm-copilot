'use strict';
// Общее для модуля «Продажи» на JS — перенос common.py (эталон — он, рядом): отказ программы, числа и даты по-русски,
// рабочие дни, запись JSON, согласие и имя. Node 18+, CommonJS, без пакетов. Правила — в common.py, здесь не повторяются.
//
// Как JS держит поведение Python:
// - Словари — обычные объекты JS. Записи читаются sovm.json.loads с порядком ключей (ORDER) и PyFloat для чисел
//   с точкой, поэтому записанное снова ложится тем же порядком и с «1.0». Новые ключи-числа («118», «10») объект JS
//   ставит вперёд — такие ключи кладутся через pset (он держит порядок вставки, как dict).
// - Числа: float Python, который уходит в JSON, — PyFloat (fl); для счёта — N(x). num() отдаёт число JS (float
//   Python), в запись — fl(num(…)).
// - g(d, k) — d.get(k) по своим ключам (без прототипа); G — то же, но не словарь — AttributeError, как у Python.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// sovm: в исходниках — co-cpo/backlog/js/sovm/, в пакете — backlog/tools/sovm/ или рядом (как razbor.cjs).
function najtiSovm() {
  let d = __dirname;
  for (;;) {
    for (const k of [['sovm'], ['backlog', 'tools', 'sovm'], ['js', 'sovm'], ['tools', 'sovm']]) {
      const p = path.join(d, ...k, 'sovm.cjs');
      if (fs.existsSync(p)) return p;
    }
    const v = path.dirname(d);
    if (v === d) throw new Error('common.cjs: не найден модуль совместимости sovm (sovm/sovm.cjs)');
    d = v;
  }
}
const sovm = require(najtiSovm());
const { PyError, PyFloat, pyPercent, pyStr, pyRepr, pyFormat, floatRepr, json, re, str, dt } = sovm;
const Z = require('./razbor.cjs');

const E = module.exports;
E._sovm = sovm;
E.Z = Z;
E.NOW = null;   // тесты ставят время (PyDateTime с поясом)

// ---------------------------------------------------------------- как у Python: истинность, числа, словари

/** Истинность Python: пустые строка, список, словарь, 0, 0.0, None — ложь. */
function T(x) {
  if (x === null || x === undefined || x === false) return false;
  if (typeof x === 'number') return x !== 0 && !Number.isNaN(x) ? true : Number.isNaN(x);
  if (x instanceof PyFloat) return x.v !== 0;
  if (typeof x === 'string' || Array.isArray(x)) return x.length > 0;
  if (x instanceof Map || x instanceof Set) return x.size > 0;
  if (typeof x === 'bigint') return x !== 0n;
  if (isDict(x)) return Object.keys(x).length > 0;
  return true;
}
const or = (a, b) => (T(a) ? a : b);

const isDict = (x) => x !== null && typeof x === 'object' && !Array.isArray(x)
  && (Object.getPrototypeOf(x) === Object.prototype || Object.getPrototypeOf(x) === null);
const isNum = (x) => typeof x === 'number' || x instanceof PyFloat || typeof x === 'boolean' || typeof x === 'bigint';

/** Число для счёта: PyFloat → его значение, bool → 0/1; прочее — как есть. */
function N(x) {
  if (x instanceof PyFloat) return x.v;
  if (x === true) return 1;
  if (x === false) return 0;
  if (typeof x === 'bigint') return Number(x);
  return x;
}

/** float Python для записи: число → PyFloat; None — None; PyFloat — как есть. */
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

/** Ключи словаря в порядке Python (порядок чтения JSON и вставки через pset). */
const keys = (o) => json.orderedKeys(o);
const items = (o) => keys(o).map((k) => [k, o[k]]);
const values = (o) => keys(o).map((k) => o[k]);

/** d[k] = v с порядком вставки Python (новый ключ — в конец, даже ключ-число). */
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

/** dict(a, **b): копия с порядком ключей a, новые ключи b — в конец. */
function kopiya(a, b = null) {
  const out = {};
  json.setOrder(out, []);
  for (const k of keys(a || {})) pset(out, k, a[k]);
  if (b) for (const k of keys(b)) pset(out, k, b[k]);
  return out;
}

/** setdefault */
function setdefault(o, k, v) {
  if (!own(o, k)) pset(o, k, v);
  return o[k];
}

/** Словарь из пар в порядке пар (ключи-числа — на своих местах). */
function D(pary) {
  const out = {};
  json.setOrder(out, []);
  for (const [k, v] of pary) pset(out, k, v);
  return out;
}

/** == Python для значений записей: числа по значению, списки и словари — поэлементно. */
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

/** x in список (по ==) */
const vIn = (x, sp) => sp.some((v) => ravno(v, x));

/** '…' % (…) Python */
const pct = (fmt, args) => pyPercent(fmt, Array.isArray(args) ? args : [args]);

/** Сравнение строк по кодовым точкам, как sorted() Python. */
const cmpPy = json.cmpCodepoints;
function cmpVal(a, b) {
  if (isNum(a) && isNum(b)) return N(a) < N(b) ? -1 : N(a) > N(b) ? 1 : 0;
  if (typeof a === 'string' && typeof b === 'string') return cmpPy(a, b);
  if (Array.isArray(a) && Array.isArray(b)) {
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      const c = cmpVal(a[i], b[i]);
      if (c) return c;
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
/** max(sp, key=…) — первый наибольший, как у Python. */
function maxKey(sp, key) {
  if (!sp.length) throw new PyError('ValueError', 'max() iterable argument is empty');
  let best = sp[0], bk = key(sp[0]);
  for (const x of sp.slice(1)) {
    const k = key(x);
    if (cmpVal(k, bk) > 0) { best = x; bk = k; }
  }
  return best;
}
/** Уникальные значения в порядке сортировки Python: sorted(set(…)). */
function sortedSet(sp) {
  const out = [];
  for (const x of sp) if (!out.some((y) => ravno(y, x))) out.push(x);
  return sorted(out);
}

/** s[a:b] Python — по кодовым точкам. */
const srez = (s, a, b) => Array.from(s).slice(a, b).join('');
const capFirst = (s) => str.upper(srez(s, 0, 1)) + srez(s, 1);

Object.assign(E, { T, or, isDict, isNum, N, fl, tipPy, own, g, G, I, keys, items, values, pset, pdel, kopiya, setdefault,
  D, ravno, vIn, pct, cmpPy, cmpVal, sorted, maxKey, sortedSet, srez, capFirst });

// ---------------------------------------------------------------- отказ и время

/** Отказ команды: код протокола, слово, текст файла ответа. */
class Stop extends Error {
  constructor(code, word, text) {
    super(text);
    this.name = 'Stop';
    this.code = code; this.word = word; this.text = text;
  }
}
E.Stop = Stop;

const refuse = (text) => new Stop(10, 'INPUT', 'КОМАНДА НЕ ПРОШЛА: ' + text);

const now = () => E.NOW || dt.PyDateTime.now().astimezone();
const today = () => now().date();

E.RX_DATE_RU = re.compile(String.raw`(\d{1,2})\.(\d{1,2})\.(\d{4})`);
E.RX_DATE_ISO = re.compile(String.raw`(\d{4})-(\d{2})-(\d{2})`);

/** Число по общему правилу набора (razbor); пусто, нет чисел и спорное → None. */
function num(text) {
  try {
    return Z.pervoe_chislo(text instanceof PyFloat ? text.v : text);
  } catch (e) {
    if (e instanceof Z.Otkaz) return null;
    throw e;
  }
}

/** Почему в тексте нет числа, которое можно взять: фраза общего разбора или ''. */
function num_prichina(text) {
  try {
    Z.pervoe_chislo(text instanceof PyFloat ? text.v : text);
    return '';
  } catch (e) {
    if (e instanceof Z.Otkaz) return e.prichina;
    throw e;
  }
}

/** Первая дата в тексте → PyDate или None. */
function date(text) {
  if (text instanceof dt.PyDate && !(text instanceof dt.PyDateTime)) return text;
  if (text instanceof dt.PyDateTime) return text;
  const s = pyStr(T(text) ? text : '');
  const m = E.RX_DATE_ISO.search(s) || E.RX_DATE_RU.search(s);
  if (!m) return null;
  try {
    return Z.data(m.group(0));
  } catch (e) {
    if (e instanceof Z.Otkaz) return null;
    throw e;
  }
}

/** Время с поясом из «2026-12-01T09:20+05:00»; без пояса — пояс площадки. → [iso или None, сказан ли пояс нет]. */
function moment(text, zone) {
  const s = str.strip(pyStr(T(text) ? text : ''));
  if (!s) return [null, false];
  let m;
  try {
    m = Z.moment(s, zone, false);
  } catch (e) {
    if (!(e instanceof Z.Otkaz)) throw e;
    if ((e.prichina || '').includes('пояс')) throw refuse(e.prichina);
    m = null;
  }
  if (m === null) {
    const d = date(s);
    if (!d) return [null, false];
    return [new dt.PyDateTime(d.year, d.month, d.day, 0, 0, 0, 0, zone).isoformat(), true];
  }
  return [m.dt.isoformat(), !m.s_poyasom];
}

/** Время из слов человека: позже «сейчас» — отказ. */
function moment_ne_pozzhe(text, zone, chto = 'время') {
  const at = moment(text, zone)[0];
  if (at && +dt.PyDateTime.fromisoformat(at) > +now().add(new dt.PyTimedelta({ minutes: 5 }))) {
    throw refuse(pct('%s «%s» позже, чем сейчас: дату из будущего не записываю. Переспроси человека, когда это было.',
      [chto, str.strip(pyStr(text))]));
  }
  return at;
}

const RX_ZONE = re.compile('^([+-])(\\d{2}):?(\\d{2})$');

/** «+05:00» → timezone; иначе None. */
function zone_of(text) {
  const m = RX_ZONE.match(str.strip(pyStr(T(text) ? text : '')));
  if (!m) return null;
  const sign = m.group(1) === '+' ? 1 : -1;
  return new dt.PyTimezone(new dt.PyTimedelta({ hours: Number(m.group(2)), minutes: Number(m.group(3)) }).mul(sign));
}

const vNabore = (h, x) => (h instanceof Set ? h.has(x) : h.some((v) => ravno(v, x)));
const is_workday = (d, holidays) => d.weekday() < 5 && !vNabore(holidays, d.isoformat());
const DEN = new dt.PyTimedelta({ days: 1 });

function add_workdays(d, n, holidays) {
  while (n > 0) {
    d = d.add(DEN);
    if (is_workday(d, holidays)) n -= 1;
  }
  return d;
}

function workdays_between(a, b, holidays) {
  let n = 0, d = a;
  while (+d < +b) {
    d = d.add(DEN);
    if (is_workday(d, holidays)) n += 1;
  }
  return n;
}

Object.assign(E, { refuse, now, today, num, num_prichina, date, moment, moment_ne_pozzhe, zone_of, is_workday,
  add_workdays, workdays_between });

// ---------------------------------------------------------------- числа для показа, JSON, отпечаток

/** Рубли для показа: «12 345,60». */
function rub(x) {
  if (x === null || x === undefined) return '—';
  return pyFormat(x, ',.2f').split(',').join(' ').split('.').join(',');
}

/** Число для показа с десятичной запятой; лишние нули снимаются. */
function fmt(x, digits = 2) {
  if (x === null || x === undefined) return '—';
  const s = str.rstrip(str.rstrip(pyFormat(x, '.' + digits + 'f'), '0'), '.');
  return s.split('.').join(',');
}

const dump = (obj) => json.dumps(obj, { ensureAscii: false, indent: 1 }) + '\n';

const digest = (text) => crypto.createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex').slice(0, 16);

/** Рубли до копеек, половина — вверх: Decimal(repr(float(x))).quantize(0.01, ROUND_HALF_UP). */
function kop(x) {
  if (x === null || x === undefined) return null;
  const v = N(x);
  if (!Number.isFinite(v)) throw new PyError('InvalidOperation', '[<class \'decimal.InvalidOperation\'>]');
  const r = floatRepr(v);
  const m = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]\d+))?$/.exec(r);
  let cifry = m[2] + (m[3] || '');
  let tochka = m[2].length + (m[4] ? Number(m[4]) : 0);   // цифр до запятой
  if (tochka < 0) { cifry = '0'.repeat(-tochka) + cifry; tochka = 0; }
  if (cifry.length < tochka + 3) cifry = cifry + '0'.repeat(tochka + 3 - cifry.length);
  let cel = BigInt(cifry.slice(0, tochka + 2) || '0');
  if (Number(cifry[tochka + 2]) >= 5) cel += 1n;
  const s = cel.toString().padStart(3, '0');
  const out = Number(s.slice(0, -2) + '.' + s.slice(-2));
  return m[1] && out !== 0 ? -out : (m[1] ? -0 : out);
}

Object.assign(E, { rub, fmt, dump, digest, kop });

// ---------------------------------------------------------------- согласие и имя

E.SOGLASIE = ['да', 'согласен', 'согласна', 'подтверждаю', 'утверждаю'];
E.OTKAZ = ['нет', 'не согласен', 'не согласна', 'не подтверждаю', 'не утверждаю'];
E.NE_IMYA = new Set(['да', 'нет', 'ок', 'окей', 'ok', 'продолжай', 'давай', 'дальше', 'го', 'я', 'мы', 'вы', 'ты', 'он',
  'она', 'они', 'не', 'скажу', 'знаю', 'согласен', 'согласна', 'подтверждаю', 'утверждаю', 'верно', 'менеджер',
  'начальник', 'директор', 'инженер', 'технолог', 'мастер', 'главный', 'заместитель', 'зам', 'руководитель',
  'специалист', 'оператор', 'бригадир', 'кладовщик', 'бухгалтер', 'экономист', 'снабженец', 'закупщик',
  'конструктор', 'контролер', 'контролёр', 'отк', 'цеха', 'отдела', 'генеральный', 'коммерческий',
  'производства', 'качеству', 'по', 'человек', 'клиент', 'заказчик', 'администратор', 'пользователь']);
E.RX_SLOVO = re.compile('^(?:[А-ЯЁ][а-яё]+|[A-Z][a-z]+)(?:-(?:[А-ЯЁ][а-яё]+|[A-Z][a-z]+))?$');
E.RX_INICIAL = re.compile('^(?:[А-ЯЁ]|[A-Z])\\.$');
E.SPROSI_IMYA = 'Спроси человека: «Как вас зовут — фамилия и имя?» Его ответ — как есть в .backlog/vvod/kto.txt; имя '
  + 'из учётной записи или памяти не бери.';

const RX_KONEC = re.compile('[.!…]+$');
const RX_PROBELY = re.compile('\\s+');

/** Слова человека без краёв: регистр, ё, кавычки, точки и восклицания в конце. */
function bare(text) {
  let t = str.strip(str.lower(pyStr(T(text) ? text : ''))).split('ё').join('е');
  t = str.strip(RX_KONEC.sub('', str.strip(t, ' \t\r\n«»"\'“”')));
  return RX_PROBELY.sub(' ', t);
}

/** → 'yes' — голое слово согласия (или синоним из yes); 'no' — голое слово отказа; иначе None. */
function soglasie(text, yes = [], no = []) {
  const t = bare(text);
  if (E.SOGLASIE.concat(yes).map(bare).includes(t)) return 'yes';
  if (E.OTKAZ.concat(no).map(bare).includes(t)) return 'no';
  return null;
}

const RX_GOLOVA = re.compile('[,;(]|\\s[—–-]\\s');
const RX_TOCHKA = re.compile('\\.(?=\\S)');

/** Фамилия и имя (или фамилия с инициалами) человека; должность после запятой можно. Не имя — None. */
function imya(text) {
  const s = str.strip(pyStr(T(text) ? text : ''));
  const head = str.strip(RX_GOLOVA.split(s, 1)[0]);
  const toks = str.split(RX_TOCHKA.sub('. ', head));
  if (!(toks.length >= 2 && toks.length <= 4) || toks.some((t) => E.NE_IMYA.has(str.strip(str.lower(t), '.')))) {
    return null;
  }
  const words = toks.filter((t) => E.RX_SLOVO.match(t));
  const inits = toks.filter((t) => E.RX_INICIAL.match(t));
  if (words.length + inits.length !== toks.length || !words.length) return null;
  return s;
}

const RX_KAVYCHKI = re.compile('[«»"\'“”]');

/** Сравнение значений: регистр, ё, пробелы, кавычки. */
function norm_key(s) {
  let t = str.lower(pyStr(T(s) ? s : '')).split('ё').join('е');
  t = RX_KAVYCHKI.sub('', t);
  return str.strip(RX_PROBELY.sub(' ', t));
}

Object.assign(E, { bare, soglasie, imya, norm_key });

// ---------------------------------------------------------------- ошибки ОС, как str(OSError) Python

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
  const f2 = e instanceof PyError ? e.filename2 : e.dest;
  let s = '[Errno ' + z[0] + '] ' + z[1];
  if (typeof f === 'string') s += ': ' + pyRepr(f) + (typeof f2 === 'string' ? ' -> ' + pyRepr(f2) : '');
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

Object.assign(E, { strOs, imyaOs, oshibkaOs, WIN });

/** str.splitlines() Python: \n, \r, \r\n, \v, \f, \x1c-\x1e, \x85, \u2028, \u2029; без пустого хвоста. */
function splitlines(t) {
  const out = t.split(/\r\n|[\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/);
  if (out.length && out[out.length - 1] === '') out.pop();
  return out;
}
E.splitlines = splitlines;

/** sep.join(список) Python: не строка в списке — TypeError. */
function pjoin(sep, sp) {
  sp.forEach((v, i) => {
    if (typeof v !== 'string') {
      throw new PyError('TypeError', 'sequence item ' + i + ': expected str instance, ' + tipPy(v) + ' found');
    }
  });
  return sp.join(sep);
}
E.pjoin = pjoin;

/** float(x) Python: число — как есть, строка — по правилам float(), иначе ошибка. */
function floatPy(x) {
  if (isNum(x)) return N(x);
  if (typeof x === 'string') {
    const s = str.strip(x).split('_').join('');
    if (/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(s)) return Number(s);
    if (/^[+-]?(inf|infinity)$/i.test(s)) return s.startsWith('-') ? -Infinity : Infinity;
    if (/^[+-]?nan$/i.test(s)) return NaN;
    throw new PyError('ValueError', 'could not convert string to float: ' + pyRepr(x));
  }
  throw new PyError('TypeError', "float() argument must be a string or a real number, not '" + tipPy(x) + "'");
}
E.floatPy = floatPy;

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
E.pySum = pySum;
