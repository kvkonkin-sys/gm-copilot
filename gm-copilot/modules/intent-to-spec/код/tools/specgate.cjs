'use strict';
// Intent-to-Spec (внешняя версия, GM Copilot) — детерминированные ворота: формат спецификаций, спецификация прогона,
// проверка и подтверждение дерева задач словами человека, постановка людям с файлом импорта, требования согласований.
// Перенос specgate.py на JavaScript (эталон — specgate.py рядом, его описание команд и кодов — в его шапке; сверка —
// js/sluchai/w3-21-specgate-vn стендом js/stend/sverka.cjs). Команды, ответы, тексты и файлы — те же. Node 18+,
// CommonJS, без пакетов npm; в сеть не ходит, секреты и значения подозрительных строк не печатает.
//
//     node specgate.cjs format|spec|tree|hash|approve|verify|lint|export|route …
//
// Запуск в GM Copilot: {{node}} "{{tools}}/run.cjs" intent-to-spec tools/specgate.cjs <команда> <аргументы>.
// Ответ — строка `SG <код> <слово> <файл ответа>`, полный ответ — в otvet.md папки мода; код выхода — тот же код.
//
// Чем отличается от specgate.py:
//   - следующая команда в ответах — specgate.cjs через Node (run.cjs ядра в пакете, иначе прямо файлом);
//   - маршрутизатор согласований (router.py, внешний код другого автора) не перенесён: его, как и specgate.py,
//     запускает Python отдельным процессом. Какой Python — как у sogllib/marshrut.cjs: python.txt пакета, иначе
//     py.cjs пакета, иначе по имени из PATH. Не нашёлся или не запустился — «не запустился: <текст Node>»;
//   - время вопроса о дереве (asked) — настоящие часы, как time.time() у Python (часы стенда останавливают только Date);
//   - в тексте сбоя (SG 14) — имя класса ошибки Python, если она из переноса (KeyError, TypeError …), иначе JS;
//     текст ошибки ОС — слово Python (strerror) по коду Node, где оно известно;
//   - место ошибки JSON — в знаках, как у Python, но строки считаются только по «\n».
// Поведение Python для значений JSON (dict с ключами любого вида, str(), ==, <, sorted …) — помощники ниже, взяты из
// банковского specgate.cjs (postavka/intent-to-spec/код/tools/specgate.cjs, w1-19/w1-20) без правок.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const cp = require('child_process');
const os = require('os');
const { performance } = require('perf_hooks');

/** sovm: в пакете — у ядра (backlog/tools/sovm) или рядом, в исходниках — js/sovm репозитория; ищем вверх по папкам. */
function sovmPut() {
  let d = __dirname;
  for (;;) {
    for (const k of [['sovm'], ['backlog', 'tools', 'sovm'], ['js', 'sovm'], ['tools', 'sovm']]) {
      const p = path.join(d, ...k, 'sovm.cjs');
      if (fs.existsSync(p)) return p;
    }
    const v = path.dirname(d);
    if (v === d) throw new Error('specgate.cjs: не найден модуль совместимости sovm (sovm/sovm.cjs)');
    d = v;
  }
}
const S = require(sovmPut());
const { re, json, str, ospath, dt, csv, PyError, PyFloat, pyStr, pyRepr, pyPrint, truth } = S;

const SG = module.exports;

// ================================================================ поведение Python для значений JSON

const est = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const drobnoe = S.isFloat;  // PyFloat любой копии sovm — по метке Symbol.for
const slovar = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && !drobnoe(v) && !(v instanceof PyDict) &&
  (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);
const oshibka = (tipOshibki, tekst) => new PyError(tipOshibki, tekst);

/** Имя типа Python — для текста ошибки. */
function tip(v) {
  if (v === null || v === undefined) return 'NoneType';
  if (typeof v === 'boolean') return 'bool';
  if (typeof v === 'string') return 'str';
  if (drobnoe(v)) return 'float';
  if (typeof v === 'bigint') return 'int';
  if (typeof v === 'number') return Number.isInteger(v) ? 'int' : 'float';
  if (Array.isArray(v)) return 'list';
  if (slovar(v) || v instanceof PyDict || v instanceof Map) return 'dict';
  if (v instanceof Set) return 'set';
  return (v.constructor && v.constructor.name) || 'object';
}

/** dict Python с ключами любого хэшируемого вида: 1, 1.0 и True — один ключ, ключ остаётся первым, значение — последним. */
class PyDict {
  constructor(pary = []) {
    this._m = new Map();
    for (const [k, v] of pary) this.set(k, v);
  }
  static hesh(k) {
    if (k === null || k === undefined) return 'N';
    if (typeof k === 'string') return 's' + k;
    if (typeof k === 'boolean') return 'n' + (k ? 1 : 0);
    if (typeof k === 'bigint') return 'n' + k.toString();
    if (typeof k === 'number' || drobnoe(k)) {
      const x = drobnoe(k) ? k.v : k;
      if (Number.isNaN(x)) return k;  // NaN равен только сам себе
      return Number.isInteger(x) ? 'n' + BigInt(x).toString() : 'f' + String(x);
    }
    throw oshibka('TypeError', "unhashable type: '" + tip(k) + "'");
  }
  has(k) { return this._m.has(PyDict.hesh(k)); }
  get(k, d = null) { const h = PyDict.hesh(k); return this._m.has(h) ? this._m.get(h)[1] : d; }
  set(k, v) {
    const h = PyDict.hesh(k);
    if (this._m.has(h)) this._m.get(h)[1] = v;
    else this._m.set(h, [k, v]);
    return this;
  }
  setdefault(k, d) { if (!this.has(k)) this.set(k, d); return this.get(k); }
  keys() { return [...this._m.values()].map((p) => p[0]); }
  values() { return [...this._m.values()].map((p) => p[1]); }
  items() { return [...this._m.values()].map((p) => [p[0], p[1]]); }
  get size() { return this._m.size; }
  /** Для json.dumps sovm: Map с ключами как есть (числа станут строками, как у Python). */
  dlyaJson() { return new Map(this.items()); }
}

/** Словарь JSON (объект с порядком ключей) → PyDict. */
const izSlovarya = (o) => new PyDict(json.orderedKeys(o).map((k) => [k, o[k]]));

/** str(x) Python для значений JSON: списки и словари — их repr. */
function pstr(v) {
  if (Array.isArray(v)) return '[' + v.map(prepr).join(', ') + ']';
  if (v instanceof PyDict) return '{' + v.items().map(([k, x]) => prepr(k) + ': ' + prepr(x)).join(', ') + '}';
  if (v instanceof Map) return '{' + [...v].map(([k, x]) => prepr(k) + ': ' + prepr(x)).join(', ') + '}';
  if (slovar(v)) return '{' + json.orderedKeys(v).map((k) => prepr(k) + ': ' + prepr(v[k])).join(', ') + '}';
  if (drobnoe(v)) return pyStr(new PyFloat(v.v));
  if (v === undefined) return 'None';
  return pyStr(v);
}
function prepr(v) { return typeof v === 'string' ? pyRepr(v) : pstr(v); }

/** a == b Python для значений JSON: 1 == 1.0 == True, списки и словари — поэлементно. */
function peq(a, b) {
  const ch = (v) => typeof v === 'number' || typeof v === 'boolean' || typeof v === 'bigint' || drobnoe(v);
  const n = (v) => (drobnoe(v) ? v.v : Number(v));
  if (ch(a) && ch(b)) return n(a) === n(b);
  if (a === null || b === null || a === undefined || b === undefined) return (a === null || a === undefined) &&
    (b === null || b === undefined);
  if (typeof a === 'string' || typeof b === 'string') return a === b;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => peq(x, b[i]));
  }
  if (slovar(a) && slovar(b)) {
    const ka = Object.keys(a);
    return ka.length === Object.keys(b).length && ka.every((k) => est(b, k) && peq(a[k], b[k]));
  }
  return a === b;
}

const netAtributa = (o, imya) => oshibka('AttributeError', "'" + tip(o) + "' object has no attribute '" + imya + "'");

/** o.get(k, d) Python: o — словарь, иначе AttributeError; ключ-список или словарь — TypeError. */
function pget(o, k, d = null) {
  if (o instanceof PyDict) return o.get(k, d);
  if (!slovar(o)) throw netAtributa(o, 'get');
  PyDict.hesh(k);
  return typeof k === 'string' && est(o, k) ? o[k] : d;
}

/** o[k] Python. */
function pg(o, k) {
  if (o instanceof PyDict) {
    if (o.has(k)) return o.get(k);
    throw oshibka('KeyError', prepr(k));
  }
  if (slovar(o)) {
    PyDict.hesh(k);
    if (typeof k === 'string' && est(o, k)) return o[k];
    throw oshibka('KeyError', prepr(k));
  }
  if (Array.isArray(o) || typeof o === 'string') {
    const a = typeof o === 'string' ? [...o] : o;
    if (typeof k === 'boolean' || (typeof k === 'number' && Number.isInteger(k))) {
      const i0 = Number(k);
      const i = i0 < 0 ? a.length + i0 : i0;
      if (i < 0 || i >= a.length) throw oshibka('IndexError', (typeof o === 'string' ? 'string' : 'list') + ' index out of range');
      return a[i];
    }
    throw oshibka('TypeError', typeof o === 'string' ? "string indices must be integers, not '" + tip(k) + "'"
      : 'list indices must be integers or slices, not ' + tip(k));
  }
  throw oshibka('TypeError', "'" + tip(o) + "' object is not subscriptable");
}

/** for x in c Python: словарь — ключи, строка — знаки; число и None — TypeError. */
function piter(c) {
  if (Array.isArray(c)) return c;
  if (typeof c === 'string') return [...c];
  if (c instanceof PyDict) return c.keys();
  if (slovar(c)) return json.orderedKeys(c);
  throw oshibka('TypeError', "'" + tip(c) + "' object is not iterable");
}

/** x in c Python. */
function pin(x, c) {
  if (typeof c === 'string') {
    if (typeof x !== 'string') throw oshibka('TypeError', "'in <string>' requires string as left operand, not " + tip(x));
    return c.includes(x);
  }
  if (Array.isArray(c)) return c.some((y) => peq(x, y));
  if (c instanceof PyDict) return c.has(x);
  if (slovar(c)) { PyDict.hesh(x); return typeof x === 'string' && est(c, x); }
  throw oshibka('TypeError', "argument of type '" + tip(c) + "' is not iterable");
}

/** len(x) Python. */
function plen(x) {
  if (typeof x === 'string') return [...x].length;
  if (Array.isArray(x)) return x.length;
  if (x instanceof PyDict) return x.size;
  if (slovar(x)) return Object.keys(x).length;
  throw oshibka('TypeError', "object of type '" + tip(x) + "' has no len()");
}

/** a < b Python для значений JSON: числа (и bool) — по значению, строки — по кодовым точкам, списки — поэлементно;
 * иначе TypeError с тем же текстом. */
function plt(a, b) {
  const ch = (v) => typeof v === 'number' || typeof v === 'boolean' || typeof v === 'bigint' || drobnoe(v);
  const n = (v) => (drobnoe(v) ? v.v : Number(v));
  if (ch(a) && ch(b)) return n(a) < n(b);
  if (typeof a === 'string' && typeof b === 'string') return json.cmpCodepoints(a, b) < 0;
  if (Array.isArray(a) && Array.isArray(b)) {
    for (let i = 0; i < a.length && i < b.length; i++) if (!peq(a[i], b[i])) return plt(a[i], b[i]);
    return a.length < b.length;
  }
  throw oshibka('TypeError', "'<' not supported between instances of '" + tip(a) + "' and '" + tip(b) + "'");
}

/** sorted(xs, key=…) Python: устойчиво; несравнимые значения — TypeError. Сначала — проход по возрастающему началу,
 * как count_run у Python: первая несравнимая пара там даёт тот же текст ошибки. */
function psorted(xs, kl = (x) => x) {
  const a = piter(xs).map((x) => [kl(x), x]);
  for (let i = 1; i < a.length; i++) if (plt(a[i][0], a[i - 1][0])) break;
  const idx = a.map((_, i) => i);
  idx.sort((i, j) => (plt(a[i][0], a[j][0]) ? -1 : plt(a[j][0], a[i][0]) ? 1 : i - j));
  return idx.map((i) => a[i][1]);
}

/** ' '.join(xs) Python: только строки. */
function pjoin(sep, xs) {
  const a = piter(xs);
  a.forEach((x, i) => {
    if (typeof x !== 'string') throw oshibka('TypeError', 'sequence item ' + i + ': expected str instance, ' + tip(x) + ' found');
  });
  return a.join(sep);
}

/** s[:n] Python — по кодовым точкам. */
const srez = (s, n) => [...s].slice(0, n).join('');

/** float(s) Python для строки: пробелы по краям, «_» между цифрами, inf/nan, цифры любой письменности. */
function pfloat(s) {
  // (w3-21) float(x) от числа — само число, как у Python; иное не строкой — TypeError
  if (typeof s === 'boolean') return s ? 1 : 0;
  if (drobnoe(s)) return s.v;
  if (typeof s === 'number') return s;
  if (typeof s === 'bigint') return Number(s);
  if (typeof s !== 'string') {
    throw oshibka('TypeError', "float() argument must be a string or a real number, not '" + tip(s) + "'");
  }
  let t = str.strip(s);
  t = t.replace(/\p{Nd}/gu, (c) => {  // цифра Юникода → её значение: блоки десятичных цифр идут по 10 от нуля
    let cp = c.codePointAt(0);
    let k = 0;
    while (/\p{Nd}/u.test(String.fromCodePoint(cp - 1)) && k < 100) { cp -= 1; k += 1; }
    return String(k % 10);
  });
  const d = '\\d(?:_?\\d)*';
  if (new RegExp('^[+-]?(?:(?:' + d + ')(?:\\.(?:' + d + ')?)?|\\.' + d + ')(?:[eE][+-]?' + d + ')?$').test(t)) {
    return Number(t.replace(/_/g, ''));
  }
  const m = /^([+-]?)(inf|infinity|nan)$/i.exec(t);
  if (m) return m[2].toLowerCase() === 'nan' ? NaN : (m[1] === '-' ? -Infinity : Infinity);
  throw oshibka('ValueError', 'could not convert string to float: ' + pyRepr(s));
}

/** int(s) Python для строки (основание 10). */
function pint(s) {
  let t = str.strip(s);
  t = t.replace(/\p{Nd}/gu, (c) => {
    let cp = c.codePointAt(0);
    let k = 0;
    while (/\p{Nd}/u.test(String.fromCodePoint(cp - 1)) && k < 100) { cp -= 1; k += 1; }
    return String(k % 10);
  });
  if (!/^[+-]?\d(?:_?\d)*$/.test(t)) {
    throw oshibka('ValueError', "invalid literal for int() with base 10: " + pyRepr(s));
  }
  const x = BigInt(t.replace(/_/g, ''));
  return x >= BigInt(Number.MIN_SAFE_INTEGER) && x <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(x) : x;
}

// ================================================================ файлы как у Python

// strerror Python по коду ошибки Node (open/stat): на Windows открыть папку — PermissionError
const STRERROR = { ENOENT: 'No such file or directory', EACCES: 'Permission denied', EPERM: 'Permission denied',
  EISDIR: process.platform === 'win32' ? 'Permission denied' : 'Is a directory', ENOTDIR: 'Not a directory',
  EINVAL: 'Invalid argument', ENAMETOOLONG: 'File name too long', EEXIST: 'File exists' };

/** OSError Python из ошибки Node: strerror — слово Python. */
function osOshibka(e) {
  const x = oshibka('OSError', String(e && e.message));
  x.strerror = STRERROR[e && e.code] || String(e && e.message);
  x.code = e && e.code;
  return x;
}

/** Текст ошибки bytes.decode('utf-8') Python: «'utf-8' codec can't decode byte 0x.. in position N: …». */
function utf8Oshibka(b) {
  const prodolzhenie = (x) => x !== undefined && (x & 0xc0) === 0x80;
  let i = 0;
  while (i < b.length) {
    const x = b[i];
    let n = 0;
    let nizh = 0x80;
    let verh = 0xbf;
    if (x < 0x80) { i += 1; continue; }
    if (x >= 0xc2 && x <= 0xdf) n = 1;
    else if (x >= 0xe0 && x <= 0xef) { n = 2; if (x === 0xe0) nizh = 0xa0; if (x === 0xed) verh = 0x9f; }
    else if (x >= 0xf0 && x <= 0xf4) { n = 3; if (x === 0xf0) nizh = 0x90; if (x === 0xf4) verh = 0x8f; }
    const hex = '0x' + x.toString(16).padStart(2, '0');
    if (!n) return "'utf-8' codec can't decode byte " + hex + ' in position ' + i + ': invalid start byte';
    for (let k = 1; k <= n; k++) {
      const y = b[i + k];
      const gde = k > 1 ? 's in position ' + i + '-' + (i + k - 1) : ' ' + hex + ' in position ' + i;
      if (y === undefined) return "'utf-8' codec can't decode byte" + gde + ': unexpected end of data';
      if (!prodolzhenie(y) || (k === 1 && (y < nizh || y > verh))) {
        return "'utf-8' codec can't decode byte" + gde + ': invalid continuation byte';
      }
    }
    i += n + 1;
  }
  return "'utf-8' codec can't decode bytes";
}

/** open(put, encoding='utf-8' | 'utf-8-sig').read(): строгий UTF-8 (ошибка — UnicodeDecodeError с текстом Python),
 * концы строк \r\n и \r — \n. OSError — с strerror Python. */
function chitat_tekst(put, sig = false) {
  let b;
  try {
    b = fs.readFileSync(put);
  } catch (e) {
    if (e && e.code) throw osOshibka(e);
    throw e;
  }
  if (sig && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) b = b.subarray(3);
  let t;
  try {
    t = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(b);
  } catch (e) {
    throw oshibka('UnicodeDecodeError', utf8Oshibka(b));
  }
  return t.replace(/\r\n?/g, '\n');
}

/** open(put, encoding='utf-8') + json.load: ValueError (JSONDecodeError, UnicodeDecodeError) — с текстом Python. */
function chitat_json(put) {
  return json.loads(chitat_tekst(put), { floats: 'tag', polnyy: true });
}

/** open(put, 'w', encoding='utf-8', newline=…).write(tekst): newline=null — каждый «\n» — конец строки системы. */
function pisat_tekst(put, tekst, newline = null) {
  const b = newline === null && process.platform === 'win32' ? tekst.split('\n').join('\r\n') : tekst;
  try {
    fs.writeFileSync(put, b, 'utf8');
  } catch (e) {
    if (e && e.code) throw osOshibka(e);
    throw e;
  }
}

/** str.splitlines() Python: концы строк всех видов, без пустой строки в конце. */
function splitlines(t) {
  const out = t.split(/\r\n|[\n\r\x0b\x0c\x1c\x1d\x1e\x85\u2028\u2029]/);
  if (out.length && out[out.length - 1] === '') out.pop();
  return out;
}

/** Текст сбоя «Класс: сообщение» — как print('%s: %s' % (type(e).__name__, e)). */
function tekstSboya(e) {
  if (e && e.pyType) return e.pyType + ': ' + e.message;
  return ((e && e.name) || 'Error') + ': ' + (e && e.message !== undefined ? e.message : String(e));
}

SG._py = { est, drobnoe, slovar, tip, PyDict, izSlovarya, pstr, prepr, peq, pget, pg, piter, pin, plen, plt, psorted,
  pjoin, srez, pfloat, pint, osOshibka, utf8Oshibka, chitat_tekst, chitat_json, pisat_tekst, splitlines, tekstSboya,
  oshibka, netAtributa };

// ================================================================ specgate.py: основа (часть 1)

const ВЕРСИЯ = '0.10';
const ZDES = __dirname;
const ВВОД = ospath.join('.backlog', 'vvod');
const ДОКУМЕНТЫ = ospath.join('Документы', 'Постановка');
const БАЗА = 'База-знаний-продукта';
const ПАПКА_МОДА = ospath.join(БАЗА, '_Моды', 'intent-to-spec');
const ЗАПАСНАЯ_ПАПКА = '.intent-to-spec';

const ТИПЫ_УЗЛОВ = ['epic', 'story', 'task'];
const СТАТУСЫ_УЗЛА = ['pending', 'created', 'failed', 'skipped'];
const ПРИОРИТЕТЫ = ['Must', 'Should', 'Could'];
const МАКС_ЛИСТЬЕВ = 20;
const МАКС_ЛИСТЬЕВ_НА_STORY = 5;
const МАКС_ЧАСОВ = 720;
const ПОЛЯ_ПОСТАНОВКИ = ['description', 'owner', 'due', 'done_when', 'metric', 'metric_source'];
const КОНТРОЛЬНЫЕ_ТОЧКИ = 'checkpoints';
const ОБЩЕЕ = 'all_tasks';
const ПОЛЯ_ОБЩЕГО = ['owner', 'due', 'done_when', 'metric', 'metric_source', КОНТРОЛЬНЫЕ_ТОЧКИ];
const ТИП_ПО_РУССКИ = { epic: 'Эпик', story: 'История', task: 'Задача' };
const КОЛОНКИ_ИМПОРТА = ['Тип', 'Название', 'Родитель', 'Ответственный', 'Срок', 'Описание', 'Критерий готовности',
  'Связь с решением', 'Зависит от', 'Метка', 'Метрика', 'Откуда значения', 'Контрольные точки', 'Код узла'];
const ДАТА_ISO = re.compile('^\\d{4}-\\d{2}-\\d{2}$');
const НЕ_НАЗВАН = 'не назван';
// требования согласований (0.9): то, без чего не читается дерево, — здесь; остальное — в части 4
const СОГЛАСОВАНИЯ = 'approvals';
const ПОЛЯ_СОГЛАСОВАНИЯ = ['id', 'title', 'partner', 'ppp_stage', 'phase', 'kind', 'blocking', 'package', 'due', 'source',
  'draft', 'after'];
const ЧЕРНОВАЯ = 'по черновой базе, не подтверждено';
const CHANGE_ID = re.compile('^[a-z0-9][a-z0-9-]{1,59}$');

const или = (a, b) => (truth(a) ? a : b);                  // a or b Python
const строка_в = (x, spisok) => typeof x === 'string' && spisok.includes(x);  // x in кортеж строк
const срезом = (s, n) => [...s].slice(0, n).join('');      // s[:n] Python, по кодовым точкам

/** Копия словаря JSON с тем же порядком ключей (dict(д) Python). */
function копия(o) {
  const k = json.orderedKeys(o);
  const out = {};
  for (const x of k) out[x] = o[x];
  return json.setOrder(out, k);
}

/** Глубокая копия значения JSON (json.loads(json.dumps(…)) Python). */
const глубокая_копия = (v) => json.loads(json.dumps(v, { ensureAscii: false }), { floats: 'tag' });

/** Словарь из пар [ключ, значение] с порядком вставки. */
function словарь(pary) {
  const out = {};
  const k = [];
  for (const [a, b] of pary) { if (!est(out, a)) k.push(a); out[a] = b; }
  return json.setOrder(out, k);
}

class Отказ extends Error {
  constructor(код, слово, текст = '') {
    super(текст);
    this.код = код;
    this.слово = слово;
    this.текст = текст;
    this.pyType = 'Отказ';
  }
}

/** Путь для строки ответа — от рабочей папки; вне её — как есть. Разделитель — «/». */
function где(путь) {
  let rel;
  try {
    rel = ospath.relpath(ospath.abspath(путь), process.cwd());
  } catch (e) {
    return путь.split(path.sep).join('/');
  }
  if (process.platform === 'win32' && /^[A-Za-z]:/.test(rel)) return путь.split(path.sep).join('/');  // другой диск
  return (rel.startsWith('..') ? путь : rel).split(path.sep).join('/');
}

/** Полный ответ — в otvet.md папки мода, модели — одна строка `SG <код> <слово> <файл>`. */
function ответ(код, слово, текст) {
  const п = ospath.join(корень_мода(), 'otvet.md');
  fs.mkdirSync(ospath.dirname(п) || '.', { recursive: true });
  pisat_tekst(п, str.rstrip(текст) + '\n', '\n');
  pyPrint('SG ' + код + ' ' + слово + ' ' + где(п));
  return код;
}

/** Стандартный ввод целиком; ввода нет или он с клавиатуры — пусто, без ожидания (0.10). */
function байты_ввода() {
  if (process.stdin.isTTY) return Buffer.alloc(0);
  try {
    return fs.readFileSync(0);
  } catch (e) {
    return Buffer.alloc(0);
  }
}

/** Текст со стандартного ввода (аргумент «-»). Пусто или не UTF-8 — отказ с примером вызова. */
function прочитать_ввод(что, пример) {
  let б = байты_ввода();
  if (б[0] === 0xef && б[1] === 0xbb && б[2] === 0xbf) б = б.subarray(3);
  let текст;
  try {
    текст = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(б);
  } catch (e) {
    throw new Отказ(10, 'BADINPUT', что + ' пришёл не в UTF-8: передай его через стандартный ввод из Bash — ' + пример);
  }
  if (!str.strip(текст)) {
    throw new Отказ(10, 'NOINPUT', что + ' не пришёл: после «-» передай его через стандартный ввод — ' + пример);
  }
  return текст;
}

/** launch ядра, если программу запустил run.cjs (он его грузит) — как sys.modules.get('launch') у Python. */
function _launch() {
  for (const k of Object.keys(require.cache)) {
    const m = require.cache[k].exports;
    if (path.basename(k) === 'launch.cjs' && m && typeof m.node === 'function') return m;
  }
  return null;
}

/** Начало следующей команды: Node пакета (launch.node ядра), в исходниках — Node, что запустил программу. */
function _python() {
  const Ln = _launch();
  if (Ln) {
    const n = Ln.node();
    if (n) return n;
  }
  return '"' + process.execPath.split('\\').join('/') + '"';
}

/** Как модели звать эту программу: в установленном наборе — через run.cjs ядра (сверка отпечатков). */
function команда() {
  const py = _python();
  const мод = ospath.dirname(ospath.dirname(ZDES));                     // tools → код → мод
  const run = ospath.join(ospath.dirname(ospath.dirname(мод)), 'backlog', 'tools', 'run.cjs');
  if (ospath.isfile(run)) return py + ' "' + run.split('\\').join('/') + '" ' + ospath.basename(мод) + ' tools/specgate.cjs';
  return py + ' "' + ospath.abspath(__filename).split('\\').join('/') + '"';
}

const ТИХО = 'Строку SG, коды, имена программ и команд, файлы и номера требований человеку не показывай: ему — только ' +
  'слова из меток «СПРОСИ ЧЕЛОВЕКА» и «СКАЖИ ЧЕЛОВЕКУ». Изменение называй его русским названием; код изменения ' +
  'латиницей — только для программы. Служебные записи (ход, черновик, проверки) и их папки человеку не называй, ' +
  'даже если создал их сам.';

const спроси = (вопрос, затем) =>
  'СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением, без своих добавлений:\n«' + вопрос + '»\n\n' + затем + '\n\n' + ТИХО + '\n';
const скажи = (текст, затем = 'Больше ничего не делай.') =>
  'СКАЖИ ЧЕЛОВЕКУ дословно, одним сообщением:\n«' + текст + '»\n\n' + затем + '\n\n' + ТИХО + '\n';
const работа = (текст) => 'ТВОЯ РАБОТА, человека не спрашивай: ' + текст + '\n\n' + ТИХО + '\n';

/** ГГГГ-ММ-ДД → ДД.ММ.ГГГГ; иное — как есть. */
function дата_людям(s) {
  const д_ = дата_или_нет(s);
  return д_ ? д_.strftime('%d.%m.%Y') : (truth(s) ? s : '');
}

/** Срок подтверждения (UTC в записи) — местным временем машины. */
function срок_людям(expires_at) {
  let т;
  try {
    if (typeof expires_at !== 'string') throw oshibka('TypeError', 'strptime() argument 1 must be str');
    т = dt.strptime(expires_at, '%Y-%m-%dT%H:%M:%SZ').replace({ tzinfo: dt.UTC });
  } catch (e) {
    if (e && (e.pyType === 'TypeError' || e.pyType === 'ValueError')) return pstr(expires_at);
    throw e;
  }
  return т.astimezone().strftime('%d.%m.%Y, %H:%M');
}

const ПРИВЯЗКИ = ospath.join(ospath.dirname(ospath.dirname(ospath.dirname(ospath.abspath(__filename)))), 'ПРИВЯЗКИ.json');

/** Папка мода в базе, которую привязал конвейер; нет привязки или папки — null. */
function папка_из_привязок(файл = ПРИВЯЗКИ) {
  let п;
  try {
    п = pget(или(pget(chitat_json(файл), 'пути'), {}), 'база-мода');
  } catch (e) {
    if (e && ['OSError', 'UnicodeDecodeError', 'JSONDecodeError', 'AttributeError'].includes(e.pyType)) return null;
    throw e;
  }
  return typeof п === 'string' && п && ospath.isdir(п) ? п : null;
}

function корень_мода() {
  return папка_из_привязок() || (ospath.isdir(БАЗА) ? ПАПКА_МОДА : ЗАПАСНАЯ_ПАПКА);
}

function папка(имя) {
  const п = ospath.join(корень_мода(), имя);
  try {
    fs.mkdirSync(п, { recursive: true });
  } catch (e) {
    if (e && e.code) throw osOshibka(e);
    throw e;
  }
  return п;
}

function прочитать_json(путь) {
  try {
    return chitat_json(путь);
  } catch (e) {
    if (e && e.pyType === 'OSError') throw new Отказ(12, 'NOFILE', 'Файл недоступен: ' + путь + ' (' + e.strerror + ')');
    if (e && (e.pyType === 'JSONDecodeError' || e.pyType === 'UnicodeDecodeError')) {
      throw new Отказ(10, 'BADJSON', 'Файл ' + путь + ' — не JSON: ' + e.message);
    }
    throw e;
  }
}

const RX_НЕ_ИМЯ = re.compile('[^0-9A-Za-zА-Яа-яЁё._-]+');

function безопасное_имя(s) {
  s = str.strip(RX_НЕ_ИМЯ.sub('-', pstr(truth(s) ? s : '')), '-');
  return srez(s, 60) || 'без-имени';
}

// ================================================================ дерево

/** ГГГГ-ММ-ДД → дата; иное («конец квартала», 2026-02-30) → null. */
function дата_или_нет(s) {
  if (typeof s !== 'string' || !ДАТА_ISO.match(s)) return null;
  try {
    return dt.PyDate.fromisoformat(s);
  } catch (e) {
    if (e && e.pyType === 'ValueError') return null;
    throw e;
  }
}

/** Контрольные точки узла: список {date, what}; дата настоящая и не позже срока. */
function проверить_точки(n) {
  const т = pget(n, КОНТРОЛЬНЫЕ_ТОЧКИ);
  if (т === null) return [];
  const ид = () => pstr(pget(n, 'id'));
  if (!Array.isArray(т)) return [ид() + ': checkpoints — список {"date": "ГГГГ-ММ-ДД", "what": "что проверяем"}'];
  const ош = [];
  const срок = дата_или_нет(pget(n, 'due'));
  т.forEach((p, i0) => {
    const i = i0 + 1;
    if (!slovar(p) || !str.strip(pstr(или(pget(p, 'what'), '')))) {
      ош.push(ид() + ': контрольная точка ' + i + ' без what — что проверяем');
      return;
    }
    const д_ = дата_или_нет(pget(p, 'date'));
    if (!д_) ош.push(ид() + ': контрольная точка ' + i + ' — дата ГГГГ-ММ-ДД, а не ' + prepr(pget(p, 'date')));
    else if (срок && д_.toordinal() > срок.toordinal()) {
      ош.push(ид() + ': контрольная точка ' + pstr(pget(p, 'date')) + ' позже срока задачи ' + pstr(pget(n, 'due')));
    }
  });
  return ош;
}

function точки_строкой(n) {
  return piter(или(pget(n, КОНТРОЛЬНЫЕ_ТОЧКИ), [])).filter(slovar)
    .map((p) => pstr(pget(p, 'date')) + ' — ' + pstr(pget(p, 'what'))).join('; ');
}

/** Дерево, в котором общее из all_tasks стоит в каждой истории и задаче без своего значения (0.7). */
function с_общим(д) {
  if (!slovar(д) || !slovar(pget(д, ОБЩЕЕ))) return д;
  д = глубокая_копия(д);
  const общ = json.orderedKeys(д[ОБЩЕЕ]).filter((k) => ПОЛЯ_ОБЩЕГО.includes(k) && truth(д[ОБЩЕЕ][k]))
    .map((k) => [k, д[ОБЩЕЕ][k]]);
  for (const n of piter(или(pget(д, 'nodes'), []))) {
    if (slovar(n) && !peq(pget(n, 'type'), 'epic')) {
      for (const [k, v] of общ) {
        if (!truth(pget(n, k))) n[k] = глубокая_копия(v);
      }
    }
  }
  return д;
}

function прочитать_дерево(путь) {
  return с_согласованиями(с_общим(прочитать_json(путь)));
}

function проверить_общее(общ) {
  if (общ === null) return [];
  if (!slovar(общ)) return ['all_tasks — объект {"due": …, "done_when": …}: то, что человек назвал для всех задач'];
  const ош = [];
  for (const k of json.orderedKeys(общ)) {
    const v = общ[k];
    if (!ПОЛЯ_ОБЩЕГО.includes(k)) ош.push('all_tasks: поле ' + k + ' — не для всех задач; можно ' + ПОЛЯ_ОБЩЕГО.join(', '));
    else if (k === КОНТРОЛЬНЫЕ_ТОЧКИ) {
      const n = {};
      n[КОНТРОЛЬНЫЕ_ТОЧКИ] = v;
      for (const e of проверить_точки(n)) ош.push(e.replace('None: ', 'all_tasks: '));
    } else if (v !== null && typeof v !== 'string') ош.push('all_tasks: ' + k + ' — строка, а не ' + tip(v));
  }
  return ош;
}

/** → [ошибки, предупреждения, сводка]. Ошибка блокирует подтверждение, предупреждение — нет. */
function проверить_дерево(д) {
  let ош = [];
  const пр = [];
  if (!slovar(д)) return [['корень файла — не объект'], [], {}];
  ош = ош.concat(проверить_общее(pget(д, ОБЩЕЕ)));
  const change = str.strip(pstr(или(pget(д, 'change_id'), '')));
  if (!change) ош.push('нет change_id');
  const маркер = pget(д, 'tracker_marker');
  if (маркер !== null && change && !peq(маркер, 'spec-' + change)) {
    ош.push('tracker_marker должен быть spec-' + change + ', а не ' + pstr(маркер));
  }
  if (маркер === null) пр.push('нет tracker_marker: проверка дублей в трекере будет искать по spec-' + (change || '<change-id>'));

  let треб = pget(д, 'requirements');
  let узлы = pget(д, 'nodes');
  if (!Array.isArray(треб) || !треб.length) {
    ош.push('requirements пуст или не список');
    треб = [];
  }
  if (!Array.isArray(узлы) || !узлы.length) {
    ош.push('nodes пуст или не список');
    узлы = [];
  }

  const ид_треб = new PyDict();
  for (const r of треб) {
    if (!slovar(r) || !truth(pget(r, 'id'))) {
      ош.push('требование без id: ' + prepr(r));
      continue;
    }
    if (ид_треб.has(r.id)) ош.push('повтор id требования ' + pstr(r.id));
    ид_треб.set(r.id, r);
    if (!строка_в(pget(r, 'priority'), ПРИОРИТЕТЫ)) {
      ош.push(pstr(r.id) + ': priority должен быть одним из ' + ПРИОРИТЕТЫ.join('/'));
    }
  }

  ош = ош.concat(проверить_согласования(д));
  const ид_согл = new PyDict(piter(или(pget(д, СОГЛАСОВАНИЯ), [])).filter(slovar).map((a) => [pget(a, 'id'), 1]));
  const по_ид = new PyDict();
  for (const n of узлы) {
    if (!slovar(n) || !truth(pget(n, 'id'))) {
      ош.push('узел без id: ' + prepr(n));
      continue;
    }
    if (по_ид.has(n.id) || ид_согл.has(n.id)) ош.push('повтор id узла ' + pstr(n.id));
    по_ид.set(n.id, n);
    if (!строка_в(pget(n, 'type'), ТИПЫ_УЗЛОВ)) ош.push(pstr(n.id) + ': type должен быть одним из ' + ТИПЫ_УЗЛОВ.join('/'));
    if (!str.strip(pstr(или(pget(n, 'title'), '')))) ош.push(pstr(n.id) + ': нет title');
    const ст = est(n, 'status') ? n.status : 'pending';
    if (!строка_в(ст, СТАТУСЫ_УЗЛА)) ош.push(pstr(n.id) + ': status должен быть одним из ' + СТАТУСЫ_УЗЛА.join('/'));
    if (truth(pget(n, 'key')) && !peq(ст, 'created')) ош.push(pstr(n.id) + ': ключ тикета есть, а status не created');
    for (const поле of ПОЛЯ_ПОСТАНОВКИ) {  // постановка уходит в файл импорта: только строка
      const v = pget(n, поле);
      if (v !== null && typeof v !== 'string') {
        ош.push(pstr(n.id) + ': ' + поле + ' — строка (несколько имён — через запятую в одной строке), а не ' + tip(v));
      }
    }
    ош = ош.concat(проверить_точки(n));
  }

  const эпики = по_ид.values().filter((n) => peq(pget(n, 'type'), 'epic'));
  if (эпики.length !== 1) ош.push('нужен ровно один epic, найдено ' + эпики.length);
  const дети = new PyDict();
  for (const n of по_ид.values()) {
    const p = pget(n, 'parent');
    if (peq(pget(n, 'type'), 'epic')) {
      if (truth(p)) ош.push(pstr(n.id) + ': у epic не должно быть parent');
      continue;
    }
    if (!truth(p)) {
      ош.push(pstr(n.id) + ': нет parent');
      continue;
    }
    if (!по_ид.has(p)) {
      ош.push(pstr(n.id) + ': parent ' + pstr(p) + ' не найден');
      continue;
    }
    const тп = pget(по_ид.get(p), 'type');
    if (peq(pget(n, 'type'), 'story') && !peq(тп, 'epic')) ош.push(pstr(n.id) + ': story может быть только под epic');
    if (peq(pget(n, 'type'), 'task') && !строка_в(тп, ['epic', 'story'])) {
      ош.push(pstr(n.id) + ': глубина больше двух уровней — task может быть только под story или epic');
    }
    дети.setdefault(p, []).push(n.id);
  }

  // листья: задачи и истории без детей
  const листья_задач = по_ид.values().filter((n) => строка_в(pget(n, 'type'), ['task', 'story']) && !truth(дети.get(n.id)));
  if (листья_задач.length > МАКС_ЛИСТЬЕВ) {
    ош.push('листовых задач ' + листья_задач.length + ', предел ' + МАКС_ЛИСТЬЕВ + ' — предложи разбить change');
  }
  for (const n of по_ид.values()) {
    if (peq(pget(n, 'type'), 'story')) {
      const к = дети.get(n.id, []).filter((c) => peq(pget(по_ид.get(c), 'type'), 'task'));
      if (к.length > МАКС_ЛИСТЬЕВ_НА_STORY) {
        ош.push(pstr(n.id) + ': листовых задач ' + к.length + ', предел на story ' + МАКС_ЛИСТЬЕВ_НА_STORY);
      }
    }
  }

  // покрытие
  const покрыто = new PyDict();
  const covers = (n) => piter(или(pget(n, 'covers'), []));
  for (const n of листья_задач) {
    for (const c of covers(n)) {
      if (!ид_треб.has(c)) ош.push(pstr(n.id) + ': covers ссылается на неизвестное требование ' + pstr(c));
      покрыто.setdefault(c, []).push(n.id);
    }
  }
  for (const n of по_ид.values()) {
    if (peq(pget(n, 'type'), 'story') && truth(дети.get(n.id))) {
      for (const c of covers(n)) {
        if (!ид_треб.has(c)) ош.push(pstr(n.id) + ': covers ссылается на неизвестное требование ' + pstr(c));
      }
    }
  }
  const переопр = new PyDict();
  for (const o of piter(или(pget(д, 'overrides'), []))) {
    if (!slovar(o) || !truth(pget(o, 'req'))) {
      ош.push('override без req: ' + prepr(o));
      continue;
    }
    const пусто = (k) => !str.strip(pstr(или(pget(o, k), '')));
    if (пусто('reason') || пусто('by')) {
      ош.push('override для ' + pstr(o.req) + ' без причины или автора');
      continue;
    }
    переопр.set(o.req, o);
  }
  const непокрытые = [];
  for (const [rid, r] of ид_треб.items()) {
    if (peq(pget(r, 'priority'), 'Must') && !покрыто.has(rid)) {
      if (переопр.has(rid)) {
        пр.push(pstr(rid) + ' (Must) не покрыто задачей: покрытие снято решением ' + pstr(pg(переопр.get(rid), 'by')) +
          ' — ' + pstr(pg(переопр.get(rid), 'reason')));
      } else {
        непокрытые.push(rid);
        ош.push(pstr(rid) + ' (Must) не покрыто ни одной задачей: добавь задачу или зафиксируй override с причиной');
      }
    }
  }
  for (const rid of переопр.keys()) {
    if (покрыто.has(rid)) пр.push('override для ' + pstr(rid) + ' лишний: требование покрыто');
    if (!ид_треб.has(rid)) ош.push('override ссылается на неизвестное требование ' + pstr(rid));
  }

  // зависимости и циклы
  const граф = new PyDict();
  for (const n of по_ид.values()) {
    for (const d_ of piter(или(pget(n, 'depends_on'), []))) {
      if (ид_согл.has(d_)) continue;      // задача ждёт согласования (0.9)
      if (!по_ид.has(d_)) ош.push(pstr(n.id) + ': depends_on ссылается на неизвестный узел ' + pstr(d_));
      else граф.setdefault(n.id, []).push(d_);
    }
  }
  const цвет = new PyDict();
  const обход = (v, путь) => {
    цвет.set(v, 1);
    for (const w of граф.get(v, [])) {
      if (цвет.get(w) === 1) {
        ош.push('цикл зависимостей: ' + pjoin(' → ', путь.concat([v, w])));
        return;
      }
      if (!цвет.has(w)) обход(w, путь.concat([v]));
    }
    цвет.set(v, 2);
  };
  for (const v of граф.keys()) {
    if (!цвет.has(v)) обход(v, []);
  }

  // механическое «одно требование — одна история»
  const истории = по_ид.values().filter((n) => peq(pget(n, 'type'), 'story'));
  if (истории.length >= 3 && истории.length === ид_треб.size) {
    const одиночные = истории.filter((n) => plen(или(pget(n, 'covers'), [])) === 1);
    if (одиночные.length === истории.length && new PyDict(одиночные.map((n) => [pg(pg(n, 'covers'), 0), 1])).size ===
      истории.length) {
      пр.push('каждая история покрывает ровно одно требование — похоже на механическое правило «1 FR = 1 Story»; ' +
        'история должна быть срезом ценности для пользователя');
    }
  }
  for (const n of истории) {
    if (!truth(дети.get(n.id)) && !truth(pget(n, 'covers'))) пр.push(pstr(n.id) + ': история без задач и без covers');
  }

  const сводка = словарь([['требований', ид_треб.size],
    ['must', ид_треб.values().filter((r) => peq(pget(r, 'priority'), 'Must')).length], ['узлов', по_ид.size],
    ['историй', истории.length], ['листовых_задач', листья_задач.length], ['непокрытых_must', непокрытые.length],
    ['снятий_покрытия', переопр.size]]);
  if (ид_согл.size) сводка['согласований'] = ид_согл.size;
  return [ош, пр, сводка];
}

/** Только то, что человек подтверждает: структура, названия, покрытие, зависимости, постановка людям (поле — только
 * если названо), согласования (если есть). Без статусов и ключей тикетов. */
function канон_дерева(д) {
  const треб = psorted(piter(или(pget(д, 'requirements'), [])).map((r) => словарь([['id', pget(r, 'id')],
    ['priority', pget(r, 'priority')], ['title', pget(r, 'title', '')]])), (x) => pstr(x.id));
  const узлы = psorted(piter(или(pget(д, 'nodes'), [])).map((n) => {
    const у = словарь([['id', pget(n, 'id')], ['type', pget(n, 'type')], ['title', pget(n, 'title', '')],
      ['parent', pget(n, 'parent')], ['covers', psorted(или(pget(n, 'covers'), []))],
      ['depends_on', psorted(или(pget(n, 'depends_on'), []))]]);
    const ключи = json.orderedKeys(у);
    for (const k of ПОЛЯ_ПОСТАНОВКИ.concat([КОНТРОЛЬНЫЕ_ТОЧКИ])) {
      if (truth(pget(n, k))) { у[k] = pg(n, k); if (!ключи.includes(k)) ключи.push(k); }
    }
    return json.setOrder(у, ключи);
  }), (x) => pstr(x.id));
  const пер = psorted(piter(или(pget(д, 'overrides'), [])).map((o) => словарь([['req', pget(o, 'req')],
    ['reason', pget(o, 'reason')], ['by', pget(o, 'by')]])), (x) => pstr(x.req));
  const канон = словарь([['change_id', pget(д, 'change_id')], ['tracker_marker', pget(д, 'tracker_marker')],
    ['requirements', треб], ['nodes', узлы], ['overrides', пер]]);
  if (truth(pget(д, СОГЛАСОВАНИЯ))) {
    канон[СОГЛАСОВАНИЯ] = psorted(piter(д[СОГЛАСОВАНИЯ]).filter(slovar)
      .map((a) => словарь(ПОЛЯ_СОГЛАСОВАНИЯ.map((k) => [k, pget(a, k)]))), (x) => pstr(x.id));
  }
  return канон;
}

function хэш_дерева(д) {
  const s = json.dumps(канон_дерева(д), { ensureAscii: false, sortKeys: true, separators: [',', ':'] });
  return crypto.createHash('sha256').update(s, 'utf8').digest('hex');
}

/** Хэш набора файлов спеки: имя + содержимое с одним видом перевода строк. */
function хэш_файлов(пути) {
  const h = crypto.createHash('sha256');
  for (const п of psorted(пути)) {
    let данные;
    try {
      данные = fs.readFileSync(п);
    } catch (e) {
      if (!(e && e.code)) throw e;
      throw new Отказ(12, 'NOFILE', 'Файл спеки недоступен: ' + pstr(п) + ' (' + osOshibka(e).strerror + ')');
    }
    данные = Buffer.from(данные.toString('latin1').split('\r\n').join('\n'), 'latin1');
    h.update(Buffer.concat([Buffer.from(String(п).split('\\').join('/'), 'utf8'), Buffer.from([0]),
      Buffer.from(crypto.createHash('sha256').update(данные).digest('hex') + '\n', 'ascii')]));
  }
  return h.digest('hex');
}

function путь_подтверждения(change) {
  return ospath.join(папка('подтверждения'), безопасное_имя(change) + '.json');
}

const ФОРМАТ_ВРЕМЕНИ = '%Y-%m-%dT%H:%M:%SZ';

function записать_подтверждение(д, часов, кто, файлы, сейчас = null) {
  const [ош] = проверить_дерево(д);
  if (ош.length) throw new Отказ(10, 'TREEFAIL', 'Дерево не прошло проверку, подтверждение не записано:\n- ' + ош.join('\n- '));
  let ч;
  try {
    ч = pfloat(часов);
  } catch (e) {
    if (e && e.pyType === 'ValueError') throw new Отказ(11, 'USAGE', 'Срок подтверждения — число часов');
    throw e;
  }
  if (!(0 < ч && ч <= МАКС_ЧАСОВ)) {
    throw new Отказ(10, 'BADTTL', 'Срок подтверждения — от 0 до ' + МАКС_ЧАСОВ + ' часов, получено ' + часов);
  }
  if (!str.strip(кто || '')) throw new Отказ(10, 'NOAPPROVER', 'Не названо, кто подтвердил дерево');
  сейчас = сейчас || dt.PyDateTime.now(dt.UTC);
  const запись = json.setOrder({
    change_id: д.change_id, tree_hash: хэш_дерева(д), spec_files: psorted(файлы),
    spec_hash: файлы.length ? хэш_файлов(файлы) : null, approved_by: str.strip(кто),
    approved_at: сейчас.strftime(ФОРМАТ_ВРЕМЕНИ), ttl_hours: new PyFloat(ч),
    expires_at: сейчас.add(dt.timedelta({ hours: ч })).strftime(ФОРМАТ_ВРЕМЕНИ),
  }, ['change_id', 'tree_hash', 'spec_files', 'spec_hash', 'approved_by', 'approved_at', 'ttl_hours', 'expires_at']);
  const путь = путь_подтверждения(д.change_id);
  let история = [];
  if (ospath.isfile(путь)) {
    try {
      const старое = прочитать_json(путь);
      const прежняя = pget(старое, 'история');
      const ключи = ['tree_hash', 'spec_hash', 'approved_by', 'approved_at', 'expires_at'];
      const снимок = json.setOrder({}, ключи);
      for (const k of ключи) снимок[k] = pget(старое, k);
      const было = truth(прежняя) ? прежняя : [];
      if (!Array.isArray(было)) {
        throw oshibka('TypeError', typeof было === 'string' ? 'can only concatenate str (not "list") to str'
          : "unsupported operand type(s) for +: '" + tip(было) + "' and 'list'");
      }
      история = было.concat([снимок]);
    } catch (e) {
      if (!(e instanceof Отказ)) throw e;
      история = [];
    }
  }
  запись['история'] = история;  // новый ключ — в конец (orderedKeys)
  pisat_tekst(путь, json.dumps(запись, { ensureAscii: false, indent: 2 }) + '\n');
  return [путь, запись];
}

/** a > b у datetime Python: наивное с осведомлённым не сравнить. */
function позже(a, b) {
  if (!!a.utcoffset() !== !!b.utcoffset()) {
    throw oshibka('TypeError', "can't compare offset-naive and offset-aware datetimes");
  }
  return a.sub(b)._us > 0n;
}

/** → [слово, подробность]. VALID — можно создавать тикеты; остальное — нужно новое подтверждение. */
function проверить_подтверждение(д, сейчас = null) {
  сейчас = сейчас || dt.PyDateTime.now(dt.UTC);
  const путь = путь_подтверждения(pget(д, 'change_id'));
  if (!ospath.isfile(путь)) return ['NO_APPROVAL', 'подтверждения нет'];
  const з = прочитать_json(путь);
  if (!peq(pget(з, 'tree_hash'), хэш_дерева(д))) return ['TREE_CHANGED', 'дерево изменено после подтверждения'];
  const файлы = truth(pget(з, 'spec_files')) ? з.spec_files : [];
  if (truth(файлы) && !peq(хэш_файлов(файлы), pget(з, 'spec_hash'))) return ['SPEC_CHANGED', 'спека изменена после подтверждения'];
  const до = pg(з, 'expires_at');
  if (typeof до !== 'string') throw oshibka('TypeError', 'strptime() argument 1 must be str, not ' + tip(до));
  const истекает = dt.strptime(до, ФОРМАТ_ВРЕМЕНИ).replace({ tzinfo: dt.UTC });
  if (позже(сейчас, истекает)) return ['EXPIRED', 'срок подтверждения истёк ' + до];
  return ['VALID', 'подтвердил ' + pstr(pget(з, 'approved_by')) + ', действует до ' + до];
}

// ================================================================ линтер секретов

const ЗАМЕНИТЕЛИ = [
  re.compile('^<'), re.compile('^\\{\\{'), re.compile('^no-check$', re.I), re.compile('^\\$\\{?[A-Za-z_][A-Za-z0-9_]*\\}?$'),
  re.compile('^\\{\\{.*\\}\\}$'), re.compile('^%[A-Za-z_][A-Za-z0-9_]*%$'), re.compile('^[A-Z][A-Z0-9_]{2,}$'),
  re.compile('^[*•x×]{3,}$', re.I),
  re.compile('^(null|none|true|false|\\.\\.\\.|…|env|secret-store|из|пример|значение|placeholder)$', re.I),
];
const ПРАВИЛА_СЕКРЕТОВ = [
  ['пара «имя = значение»', re.compile(
    '(?i)\\b(?:password|passwd|pwd|pass|token|secret|api[_-]?key|apikey|access[_-]?key|private[_-]?key)\\b["\']?\\s*[:=]\\s*["\']?([^\\s"\',;})]+)')],
  ['заголовок Authorization', re.compile('(?i)authorization\\s*:\\s*(?:bearer|basic)\\s+([^\\s"\']+)')],
  ['учётные данные в адресе', re.compile('[A-Za-z][A-Za-z0-9+.-]*://[^/\\s:@]+:([^/\\s@]+)@')],
  ['закрытый ключ', re.compile('(-----BEGIN [A-Z ]*PRIVATE KEY-----)')],
  ['токен известного вида', re.compile('\\b(ghp_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,}|' +
    'eyJ[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{5,})')],
];
const РАСШИРЕНИЯ = ['.md', '.json', '.yaml', '.yml', '.txt', '.py', '.sh', '.env', '.ini', '.cfg', '.toml', '.csv'];

function похоже_на_замену(v) {
  v = str.strip(str.strip(v), '"\'`');
  if ([...v].length < 6) return true;
  return ЗАМЕНИТЕЛИ.some((р) => р.match(v));
}

/** [[номер строки, вид]] — значения не возвращаются. */
function найти_секреты_в_тексте(текст) {
  const н = [];
  splitlines(текст).forEach((строка, i) => {
    for (const [вид, р] of ПРАВИЛА_СЕКРЕТОВ) {
      for (const m of р.finditer(строка)) {
        const значение = m.group(1);
        if (вид === 'закрытый ключ' || вид === 'токен известного вида' || !похоже_на_замену(значение)) {
          н.push([i + 1, вид]);
          break;
        }
      }
    }
  });
  return н;
}

function собрать_файлы(пути) {
  const итог = [];
  for (const п of пути) {
    if (ospath.isdir(п)) {
      for (const [корень, папки, файлы] of ospath.walk(п)) {
        const оставить = папки.filter((d) => !['.git', '__pycache__', 'node_modules', '.bz'].includes(d));
        папки.splice(0, папки.length, ...оставить);
        for (const ф of psorted(файлы)) {
          if (РАСШИРЕНИЯ.some((р) => str.lower(ф).endsWith(р)) || ф === '.env') итог.push(ospath.join(корень, ф));
        }
      }
    } else if (ospath.isfile(п)) {
      итог.push(п);
    } else {
      throw new Отказ(12, 'NOFILE', 'Путь недоступен: ' + п);
    }
  }
  return итог;
}

function проверить_секреты(пути) {
  const находки = [];
  for (const п of собрать_файлы(пути)) {
    let текст;
    try {
      if (fs.statSync(п).size > 2 * 1024 * 1024) continue;
      // open(…, encoding='utf-8', errors='replace'): битые байты — U+FFFD; концы строк — \n
      текст = new TextDecoder('utf-8', { fatal: false, ignoreBOM: true }).decode(fs.readFileSync(п)).replace(/\r\n?/g, '\n');
    } catch (e) {
      if (e && e.code) continue;
      throw e;
    }
    for (const [номер, вид] of найти_секреты_в_тексте(текст)) находки.push([п, номер, вид]);
  }
  return находки;
}

// ================================================================ команды

function дата() {
  return dt.PyDate.today().isoformat();
}

// ================================================================ согласования в дереве (часть 0.9, нужная дереву)

function папка_прогона(change) {
  return ospath.join(папка('прогоны'), безопасное_имя(change));
}

/** JSON файла или null (нет файла, не читается, не JSON). */
function прочитать_если_есть(путь) {
  try {
    return chitat_json(путь);
  } catch (e) {
    if (e && ['OSError', 'UnicodeDecodeError', 'JSONDecodeError'].includes(e.pyType)) return null;
    throw e;
  }
}

function итог_согласований(change) {
  return прочитать_если_есть(ospath.join(папка_прогона(change), 'согласования', 'итог.json'));
}

function основание_словами(о) {
  let т = truth(pget(о, 'утверждение')) ? '«' + pstr(о['утверждение']) + '»' : 'утверждение не названо';
  if (truth(pget(о, 'цитата'))) т += '; цитата: «' + pstr(о['цитата']) + '»';
  return т + '; источник: ' + pstr(или(pget(о, 'источник'), 'не назван')) +
    (truth(pget(о, 'где')) ? ', ' + pstr(о['где']) : '');
}

/** Дерево с узлами-согласованиями из итога маршрута прогона (их ставит программа). Исходный словарь не меняется. */
function с_согласованиями(д) {
  if (!slovar(д) || typeof pget(д, 'change_id') !== 'string' || !CHANGE_ID.match(д.change_id)) return д;
  const и = итог_согласований(д.change_id);
  if (!truth(и) || !truth(pget(и, 'пункты'))) return д;
  д = копия(д);
  const по_ид = new PyDict(piter(и['пункты']).map((p) => [pg(p, 'id'), p]));
  д[СОГЛАСОВАНИЯ] = piter(и['пункты']).map((p) => словарь([
    ['id', pg(p, 'id')], ['type', 'approval'], ['title', pg(p, 'что')], ['partner', pg(p, 'подразделение')],
    ['ppp_stage', pg(p, 'этап_процесса')], ['phase', pg(p, 'когда')], ['kind', pg(p, 'вид')],
    ['blocking', pg(p, 'блокирует')], ['package', pg(p, 'пакет')], ['due', pg(p, 'срок')],
    ['source', piter(pg(p, 'основания')).map(основание_словами).join('; ') || 'в базе не указано'],
    ['draft', pg(p, 'черновое')],
    ['after', piter(pg(и, 'порядок')).filter((x) => peq(pg(x, 'после'), p.id) && по_ид.has(pg(x, 'до')))
      .map((x) => словарь([['id', x['до']], ['relation', pg(x, 'связь')], ['confirmed', pg(x, 'подтверждено')]]))]]));
  д['_согласования_программы'] = true;
  return д;
}

function проверить_согласования(д) {
  const согл = pget(д, СОГЛАСОВАНИЯ);
  if (согл === null) return [];
  if (!truth(pget(д, '_согласования_программы'))) {
    return ['approvals в дерево ставит программа из требований согласований прогона — убери блок из файла'];
  }
  const ош = [];
  const ид = new PyDict();
  for (const a of piter(согл)) {
    if (ид.has(pg(a, 'id'))) ош.push('повтор id согласования ' + pstr(a.id));
    ид.set(a.id, 1);
    if (!строка_в(pget(a, 'blocking'), ['true', 'false', 'unknown'])) ош.push(pstr(a.id) + ': blocking — true, false или unknown');
  }
  for (const a of piter(согл)) {
    for (const x of piter(или(pget(a, 'after'), []))) {
      if (!ид.has(pget(x, 'id'))) ош.push(pstr(a.id) + ': порядок ссылается на неизвестное согласование ' + pstr(pget(x, 'id')));
    }
  }
  return ош;
}

// ================================================================ команды части 1: hash, verify, lint

const ПОЧЕМУ_НЕТ = { NO_APPROVAL: 'дерево ещё не подтверждено', TREE_CHANGED: 'дерево изменилось после подтверждения',
  SPEC_CHANGED: 'спецификация изменилась после подтверждения дерева', EXPIRED: 'срок подтверждения дерева истёк' };
const с_большой = (s) => (s ? [...s][0].toUpperCase() + str.lower([...s].slice(1).join('')) : s);  // str.capitalize()

function команда_hash(арг) {
  if (арг.length !== 1) throw new Отказ(11, 'USAGE', 'hash <decomposition.json>');
  const д = прочитать_дерево(арг[0]);
  const х = хэш_дерева(д);
  pyPrint(х);
  return ответ(0, 'OK', работа('хэш дерева: ' + х));
}

function команда_verify(арг) {
  if (арг.length !== 1) throw new Отказ(11, 'USAGE', 'verify <decomposition.json>');
  const д = прочитать_дерево(арг[0]);
  const [слово, текст] = проверить_подтверждение(д);
  if (слово === 'VALID') {
    const з = прочитать_json(путь_подтверждения(д.change_id));
    return ответ(0, слово, работа('подтверждение действует: ' + pstr(pget(з, 'approved_by')) + ', до ' +
      срок_людям(pget(з, 'expires_at')) + '.'));
  }
  const почему = est(ПОЧЕМУ_НЕТ, слово) ? ПОЧЕМУ_НЕТ[слово] : текст;
  return ответ(10, слово, работа(почему + ' — нужно новое подтверждение. Позови ' + команда() + ' tree ' + арг[0] +
    ': программа покажет дерево и даст вопрос человеку. Человеку словами: «' + с_большой(почему) +
    ', поэтому спрошу о нём заново».'));
}

function команда_lint(арг) {
  if (!арг.length) throw new Отказ(11, 'USAGE', 'lint <файл или папка> [ещё …]');
  const находки = проверить_секреты(арг);
  let стр = ['# Поиск секретов · ' + дата(), '', 'Проверено: ' + арг.join(', '), '',
    'Значения в отчёт не попадают — только файл, строка и вид находки.', ''];
  стр = стр.concat(находки.length ? находки.map(([ф, н, в]) => '- ' + ф + ':' + н + ' — ' + в) : ['Находок нет.']);
  const путь = ospath.join(папка('проверки'), 'секреты-' + дата() + '.md');
  pisat_tekst(путь, стр.join('\n') + '\n');
  if (!находки.length) {
    return ответ(0, 'OK', работа('паролей и ключей в файлах нет — запись можно продолжать. Человеку об этой ' +
      'проверке — разве что словами: «проверил: паролей и ключей в файлах нет».'));
  }
  return ответ(10, 'FOUND', скажи('В файлах спецификации похоже на пароль или ключ: ' + находки.slice(0, 10)
    .map(([ф, н, вид]) => '«' + ospath.basename(ф) + '», строка ' + н + ' (' + вид + ')').join('; ') +
    '. Значение я не показываю. Уберите его из файла — ключи хранятся только в переменных окружения. Пока он там, ' +
    'спецификацию не записываю.'));
}

// ================================================================ вход

const КОМАНДЫ = {
  format: (a) => команда_format(a), spec: (a) => команда_spec(a), tree: (a) => команда_tree(a),
  hash: команда_hash, approve: (a) => команда_approve(a), verify: команда_verify, lint: команда_lint,
  export: (a) => команда_export(a), route: (a) => команда_route(a),
};

function main(арг) {
  if (!арг.length || !est(КОМАНДЫ, арг[0])) {
    return ответ(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: команда — одна из format|spec|tree|hash|approve|verify|lint|export|route.');
  }
  try {
    return КОМАНДЫ[арг[0]](арг.slice(1));
  } catch (e) {
    if (e instanceof Отказ) return ответ(e.код, e.слово, 'КОМАНДА НЕ ПРОШЛА: ' + (e.текст || e.слово) + '\n\n' + ТИХО);
    const т = tekstSboya(e);   // сбой кода: показываем строку, а не молчим
    pyPrint(т);
    return ответ(14, 'CRASH', 'КОМАНДА НЕ ПРОШЛА: сбой программы (' + т + ').\n\n' + скажи('Программа постановки задач ' +
      'дала сбой, ничего не подтверждено и не записано. Перешлите это сообщение тому, кто ставил набор.'));
  }
}

Object.assign(SG, {
  ВЕРСИЯ, БАЗА, ПАПКА_МОДА, ЗАПАСНАЯ_ПАПКА, ТИПЫ_УЗЛОВ, СТАТУСЫ_УЗЛА, ПРИОРИТЕТЫ, МАКС_ЛИСТЬЕВ, МАКС_ЛИСТЬЕВ_НА_STORY,
  МАКС_ЧАСОВ, ПОЛЯ_ПОСТАНОВКИ, ПОЛЯ_ОБЩЕГО, СОГЛАСОВАНИЯ, ЧЕРНОВАЯ, Отказ, где, ответ, прочитать_ввод, команда,
  спроси, скажи, работа, дата_людям, срок_людям, папка_из_привязок, корень_мода, папка, прочитать_json, безопасное_имя,
  дата_или_нет, проверить_точки, точки_строкой, с_общим, прочитать_дерево, проверить_общее, проверить_дерево,
  канон_дерева, хэш_дерева, хэш_файлов, путь_подтверждения, записать_подтверждение, проверить_подтверждение,
  похоже_на_замену, найти_секреты_в_тексте, собрать_файлы, проверить_секреты, дата, папка_прогона,
  прочитать_если_есть, итог_согласований, основание_словами, с_согласованиями, проверить_согласования, команда_hash,
  команда_verify, команда_lint, main,
});

// ================================================================ часть 2: слова человека — согласие, имя, срок

// Одно правило набора (backlog/tests/soglasie_sluchai.json): согласие — «да» или прямой синоним; оговорка в любой
// части фразы снимает согласие (правило — в specgate.py)
const ДА = ['да', 'согласен', 'согласна', 'подтверждаю', 'утверждаю'];
const РХ_ДА = re.compile('^(?:да|подтверждаю|утверждаю|согласен|согласна)(?:\\s+(?:дерево|его|все|целиком|полностью))*$');
const РХ_ОГОВОРКА = re.compile('^(?:но|только|если|кроме|без|сначала|пока|после|нет|не|а|хотя|наверное|вроде|ну|может|' +
  'потом|давай|ладно|ок|окей|продолжай|делай)(?![\\w])');
const РХ_ПОТОМ = re.compile('(?<![\\w])(?:потом|позже|попозже|не сейчас|пока нет|отложим|отложи|в другой раз|завтра)(?![\\w])');
const РХ_ПРАВКА = re.compile('(?<![\\w])(?:нет|не так|неверно|поправ\\w*|исправ\\w*|измени\\w*|убер\\w*|убра\\w*|добав\\w*|' +
  'замени\\w*|перенес\\w*|раздели\\w*|объедини\\w*|переименуй\\w*)(?![\\w])');
// ответ, написанный за человека: слова о нём, а не его собственные
const РХ_НЕ_ЕГО = re.compile('(?i)(?<![\\w])(?:человек|пользовател|собеседник)\\w*\\s+(?:уже\\s+|не\\s+)?(?:сказал|назвал|ответил|' +
  'подтвердил|согласил|попросил|просил|хочет|разрешил|выбрал|решил|дал)\\w*|' +
  '(?:со\\s+слов|по\\s+словам|от\\s+имени)\\s+(?:человек|пользовател)\\w*');
const НЕ_ИМЯ = new Set([
  'да', 'нет', 'ок', 'окей', 'продолжай', 'давай', 'дальше', 'го', 'не', 'знаю', 'скажу', 'я', 'мы', 'он', 'она',
  'они', 'вы', 'ты', 'кто', 'никто', 'аноним', 'неизвестно', 'менеджер', 'директор', 'начальник', 'главный',
  'инженер', 'технолог', 'мастер', 'руководитель', 'заместитель', 'зам', 'специалист', 'оператор', 'наладчик',
  'бухгалтер', 'экономист', 'контролер', 'кладовщик', 'механик', 'энергетик', 'диспетчер', 'генеральный',
  'коммерческий', 'финансовый', 'технический', 'исполнительный', 'старший', 'ведущий', 'сменный', 'слесарь',
  'токарь', 'фрезеровщик', 'закупщик', 'снабженец', 'логист', 'юрист', 'аналитик', 'администратор', 'владелец',
  'собственник', 'сотрудник', 'коллега', 'клиент', 'заказчик', 'поставщик', 'пользователь', 'человек', 'отдел',
  'цех', 'цеха', 'производства', 'качества', 'качеству', 'согласен', 'согласна', 'подтверждаю', 'утверждаю',
  'срок', 'дерево', 'часа', 'часов', 'потом', 'ладно', 'пока']);
const ПЕРЕД_ИМЕНЕМ = new Set(['подтверждает', 'подтвердил', 'подтвердила', 'подтверждаю', 'утверждает', 'утверждаю', 'это', 'я',
  'кто', 'подтверждающий', 'подпись', 'от']);
const СЛОВО_ИМЕНИ = re.compile('^[А-ЯЁA-Z][а-яёa-z]+(?:-[А-ЯЁA-Z][а-яёa-z]+)?$');
const ИНИЦИАЛ = re.compile('^[А-ЯЁA-Z]\\.$');
const РХ_КОНЕЦ_ГОЛО = re.compile('[.!\\s]+$');
const РХ_ПРОБЕЛЫ = re.compile('\\s+');

const ё_в_е = (s) => s.split('ё').join('е');

function голо(текст) {
  let т = ё_в_е(str.lower(str.strip(str.strip(str.strip(pstr(или(текст, ''))), '«»"\''))));
  т = РХ_КОНЕЦ_ГОЛО.sub('', т);
  return РХ_ПРОБЕЛЫ.sub(' ', т);
}

/** Голое «да» или прямой синоним — правило набора для одного ответа. */
function согласие(текст) {
  return ДА.includes(голо(текст));
}

const РХ_ГОЛОВА = re.compile('[,;(]|\\s[—–-]\\s');
const РХ_ИНИЦИАЛЫ = re.compile('([А-ЯЁA-Z]\\.)(?=[А-ЯЁA-Z]\\.)');

/** Фамилия и имя (или фамилия с инициалами) живого человека; после запятой — что угодно (должность). */
function имя(текст) {
  const т = str.strip(str.strip(str.strip(pstr(или(текст, ''))), '«»"\''));
  let голова = str.strip(РХ_ГОЛОВА.split(т, 1)[0]);
  голова = РХ_ИНИЦИАЛЫ.sub('\\1 ', голова);
  let ток = str.split(голова);
  while (ток.length && ПЕРЕД_ИМЕНЕМ.has(str.strip(ё_в_е(str.lower(ток[0])), '.:'))) ток = ток.slice(1);
  if (!(ток.length >= 2 && ток.length <= 4)) return null;
  if (ток.some((w) => НЕ_ИМЯ.has(str.strip(ё_в_е(str.lower(w)), '.')))) return null;
  const слова = ток.filter((w) => СЛОВО_ИМЕНИ.match(w));
  const иниц = ток.filter((w) => ИНИЦИАЛ.match(w));
  if (слова.length + иниц.length !== ток.length || !слова.length || !(слова.length >= 2 || иниц.length)) return null;
  return ток.join(' ');
}

const РХ_ЧАСЫ = re.compile('(\\d+(?:[.,]\\d+)?)\\s*(?:час|ч\\b)');
const РХ_СУТКИ_ЧИСЛОМ = re.compile('(\\d+)\\s*(?:сут|дн|ден)');
const РХ_СУТКИ = re.compile('(?<![\\w])(?:одни\\s+)?сутки(?![\\w])');
const РХ_НЕДЕЛЯ = re.compile('(?<![\\w])(?:одну\\s+)?недел[юяи](?![\\w])');

/** Срок подтверждения в часах из слов человека; два разных срока — null: программа переспросит. */
function часы_из_слов(т) {
  т = ё_в_е(str.lower(т));
  let нашлось = РХ_ЧАСЫ.findall(т).map((x) => pfloat(x.split(',').join('.')));
  нашлось = нашлось.concat(РХ_СУТКИ_ЧИСЛОМ.findall(т).map((x) => pfloat(x) * 24));
  if (!нашлось.length) {
    if (РХ_СУТКИ.search(т)) нашлось = [24];
    else if (РХ_НЕДЕЛЯ.search(т)) нашлось = [168];
  }
  return нашлось.length && new Set(нашлось).size === 1 ? new PyFloat(нашлось[0]) : null;
}

const РХ_ЧАСТИ = re.compile('[.,;!\\n]+');
const РХ_ЧАСТИ_ИМЕНИ = re.compile('[,;!\\n]+');

/** Слова человека на вопрос о дереве → {часов, кто, исход: да | нет_да | потом | правка}. */
function разобрать_ответ(слова) {
  const т = str.strip(pstr(или(слова, '')));
  const части = РХ_ЧАСТИ.split(т).filter((x) => str.strip(x)).map((x) => str.strip(x));
  const голые = части.map(голо);
  let да = !т.includes('?') && голые.some((x) => РХ_ДА.match(x));
  if (да && голые.some((x) => !РХ_ДА.match(x) && РХ_ОГОВОРКА.match(x))) да = false;
  const кандидаты = РХ_ЧАСТИ_ИМЕНИ.split(т).filter((x) => str.strip(x)).map((x) => str.strip(x)).concat(части);
  let кто = null;
  for (const x of кандидаты) {
    const и = имя(x);
    if (и) { кто = и; break; }
  }
  const итог = словарь([['часов', часы_из_слов(т)], ['кто', кто]]);
  if (РХ_ПОТОМ.search(голо(т)) && !да) итог['исход'] = 'потом';
  else if (РХ_ПРАВКА.search(голо(т))) итог['исход'] = 'правка';
  else итог['исход'] = да ? 'да' : 'нет_да';
  return итог;
}

// ================================================================ дерево словами и вопрос о подтверждении

/** Что у узла не названо — словами постановки (эпику не нужны ответственный, срок, готовность и точки). */
function пробелы_узла(n) {
  const эпик = peq(pget(n, 'type'), 'epic');
  let нет = [['owner', 'ответственный'], ['due', 'срок'], ['done_when', 'критерий готовности']]
    .filter(([поле]) => !truth(pget(n, поле)) && !эпик).map(([, имя_]) => имя_);
  if (!truth(pget(n, 'metric'))) нет.push('метрика');
  if (truth(pget(n, 'metric')) && !truth(pget(n, 'metric_source'))) нет.push('откуда значения метрики');
  if (!эпик && !truth(pget(n, КОНТРОЛЬНЫЕ_ТОЧКИ))) нет = нет.concat(['контрольные точки']);
  return нет;
}

function точки_людям(n) {
  return piter(или(pget(n, КОНТРОЛЬНЫЕ_ТОЧКИ), [])).filter(slovar)
    .map((p) => pstr(дата_людям(pget(p, 'date'))) + ' — ' + pstr(pget(p, 'what'))).join('; ');
}

// 0.7: общее для всех строк — одной строкой «Для всех задач», в строке дерева — только её своё
const ОБЩИЕ_ПОЛЯ = [['owner', 'отвечает'], ['due', 'срок'], ['done_when', 'готово, когда'], ['metric', 'метрика'],
  ['metric_source', 'значения метрики'], ['точки', 'контрольные точки']];

function поле_людям(n, поле) {
  if (поле === 'точки') return точки_людям(n);
  return поле === 'due' ? pstr(дата_людям(pget(n, 'due'))) : pstr(или(pget(n, поле), ''));
}

function кусок_людям(поле, подпись, зн) {
  if (поле === 'точки') return подпись + ': ' + зн;
  return ['owner', 'due', 'done_when'].includes(поле) ? подпись + ' ' + зн : подпись + ' — ' + зн;
}

/** {поле: значение словами}, одинаковое и названное у всех историй и задач (их больше одной). */
function общее_всех(задачи) {
  const общее = словарь([]);
  for (const [поле] of ОБЩИЕ_ПОЛЯ) {
    const зн = new Set(задачи.map((n) => поле_людям(n, поле)));
    if (задачи.length > 1 && зн.size === 1 && !зн.has('')) общее[поле] = [...зн][0];
  }
  return общее;
}

function перечнем(слова) {
  return слова.length === 1 ? слова[0] : слова.slice(0, -1).join(', ') + ' и ' + слова[слова.length - 1];
}

/** Строки «— ответственный и срок — у …»: одинаковый круг строк — одной строкой. */
function не_названо(узлы, задачи) {
  const номер = new Map();
  const группы = new Map();
  for (const n of узлы) {
    if (!номер.has(n)) номер.set(n, номер.size);
    for (const что of пробелы_узла(n)) {
      if (!группы.has(что)) группы.set(что, []);
      группы.get(что).push(n);
    }
  }
  const по_кругу = new Map();
  for (const [что, кого] of группы) {
    const ключ = кого.map((n) => номер.get(n)).join(',');
    if (!по_кругу.has(ключ)) по_кругу.set(ключ, [кого, []]);
    по_кругу.get(ключ)[1].push(что);
  }
  const стр = [];
  for (const [кого, чего] of по_кругу.values()) {
    let у;
    if (кого.length === задачи.length && кого.every((n) => !peq(pget(n, 'type'), 'epic'))) у = 'у всех задач';
    else {
      const имена = кого.map((n) => '«' + pstr(pget(n, 'title', '')) + '»');
      у = 'у ' + имена.slice(0, 5).join(', ') + (имена.length > 5 ? ' и ещё ' + (имена.length - 5) : '');
    }
    стр.push('— ' + перечнем(чего) + ' — ' + у);
  }
  return стр;
}

/** Дерево для человека: без кодов узлов и номеров требований; общее — один раз, ниже дерева. */
function дерево_словами(д) {
  const узлы = порядок_узлов(д);
  const задачи = узлы.map(([, n]) => n).filter((n) => !peq(pget(n, 'type'), 'epic'));
  const общее = общее_всех(задачи);
  const метрика_общая = est(общее, 'metric_source') ? ' (значения — ' + общее.metric_source + ')' : '';
  let у_изменения_та_же = false;
  let стр = [];
  for (const [уровень, n] of узлы) {
    if (peq(pget(n, 'type'), 'epic')) {
      const доп = truth(pget(n, 'owner')) ? ['отвечает ' + pstr(n.owner)] : [];
      if (truth(pget(n, 'metric')) && peq(pget(n, 'metric'), est(общее, 'metric') ? общее.metric : null) &&
          peq(или(pget(n, 'metric_source'), ''), est(общее, 'metric_source') ? общее.metric_source : '')) {
        у_изменения_та_же = true;
      } else if (truth(pget(n, 'metric'))) {
        доп.push('метрика — ' + pstr(n.metric) + (truth(pget(n, 'metric_source')) ? ' (значения — ' +
          pstr(n.metric_source) + ')' : ''));
      }
      стр.push('Изменение «' + pstr(pget(n, 'title', '')) + '»' + (доп.length ? ': ' + доп.join('; ') : ''));
      continue;
    }
    const своё = ОБЩИЕ_ПОЛЯ.filter(([поле]) => !est(общее, поле) && поле_людям(n, поле))
      .map(([поле, подпись]) => кусок_людям(поле, подпись, поле_людям(n, поле)));
    стр.push('   '.repeat(Math.max(уровень - 1, 0)) + '— ' + pstr(pget(n, 'title', '')) + (своё.length ? ': ' + своё.join('; ') : ''));
  }
  стр = стр.concat(согласования_словами(д));
  if (json.orderedKeys(общее).length) {
    стр = стр.concat(['', 'Для всех задач:']);
    for (const [поле, подпись] of ОБЩИЕ_ПОЛЯ) {
      if (!est(общее, поле) || (поле === 'metric_source' && est(общее, 'metric'))) continue;
      let с = кусок_людям(поле, подпись, общее[поле]);
      if (поле === 'metric') с += метрика_общая + (у_изменения_та_же ? '; она же у изменения целиком' : '');
      стр.push('— ' + с);
    }
  }
  const пробелы = не_названо(узлы.map(([, n]) => n), задачи);
  if (пробелы.length) {
    стр = стр.concat(['', 'Не названо (так и будет написано в постановке, я ничего не подставляю):'], пробелы);
  }
  return стр.join('\n');
}

/** Для модели: одинаковое у части строк, у остальных пусто. [[поле, значение, сколько, из скольких]]. */
function частично_общее(д) {
  const задачи = порядок_узлов(д).map(([, n]) => n).filter((n) => !peq(pget(n, 'type'), 'epic'));
  const out = [];
  for (const поле of ['due', 'done_when', 'metric', 'metric_source', 'точки']) {
    const есть = задачи.map((n) => поле_людям(n, поле)).filter((x) => x);
    if (есть.length >= 2 && new Set(есть).size === 1 && есть.length < задачи.length) {
      const образец = задачи.find((n) => поле_людям(n, поле));
      out.push([поле === 'точки' ? КОНТРОЛЬНЫЕ_ТОЧКИ : поле, поле === 'due' ? pget(образец, 'due') : есть[0],
        есть.length, задачи.length]);
    }
  }
  return out;
}

/** Срок подтверждения дерева из настроек мода (`подтверждение_дерева.ttl_часов`), если его назвал человек. */
function срок_из_настроек() {
  let ч;
  try {
    const з = pg(pg(pg(chitat_json(ospath.join(корень_мода(), 'настройки.json')), 'подтверждение_дерева'), 'ttl_часов'),
      'значение');
    if (з === null) throw oshibka('TypeError', 'float() argument must be a string or a real number');
    ч = pfloat(з);
  } catch (e) {
    if (e && ['OSError', 'UnicodeDecodeError', 'JSONDecodeError', 'ValueError', 'KeyError', 'TypeError'].includes(e.pyType)) {
      return null;
    }
    throw e;
  }
  return 0 < ч && ч <= МАКС_ЧАСОВ ? new PyFloat(ч) : null;
}

/** '%g' % x Python: шесть значащих цифр, округление к чётному, лишние нули сняты (как fmtG в rm.cjs). */
function fmtG(x, p = 6) {
  x = drobnoe(x) ? x.v : Number(x);
  if (Number.isNaN(x)) return 'nan';
  if (!Number.isFinite(x)) return x < 0 ? '-inf' : 'inf';
  const minus = x < 0 || Object.is(x, -0) ? '-' : '';
  if (x === 0) return minus + '0';
  const dv = new DataView(new ArrayBuffer(8));
  dv.setFloat64(0, Math.abs(x));
  const hi = dv.getUint32(0);
  const lo = dv.getUint32(4);
  const ex = (hi >>> 20) & 0x7ff;
  let mant = (BigInt(hi & 0xfffff) << 32n) | BigInt(lo);
  let e;
  if (ex === 0) e = -1074; else { mant |= 1n << 52n; e = ex - 1075; }
  let s;
  let exp10;
  if (e >= 0) { s = (mant << BigInt(e)).toString(); exp10 = s.length - 1; } else {
    s = (mant * 5n ** BigInt(-e)).toString(); exp10 = s.length - 1 + e;
  }
  let golova = s.length <= p ? s.padEnd(p, '0') : s.slice(0, p);
  if (s.length > p) {
    const ost = s.slice(p);
    const vverh = ost[0] > '5' || (ost[0] === '5' && (/[1-9]/.test(ost.slice(1)) || Number(golova[p - 1]) % 2 === 1));
    if (vverh) {
      golova = (BigInt(golova) + 1n).toString();
      if (golova.length > p) { golova = golova.slice(0, p); exp10 += 1; }
    }
  }
  const ubrat = (t) => (t.includes('.') ? t.replace(/0+$/, '').replace(/\.$/, '') : t);
  if (exp10 >= -4 && exp10 < p) {
    const t = exp10 >= 0 ? golova.slice(0, exp10 + 1) + '.' + golova.slice(exp10 + 1) : '0.' + '0'.repeat(-exp10 - 1) + golova;
    return minus + ubrat(t);
  }
  return minus + ubrat(golova[0] + '.' + golova.slice(1)) + 'e' + (exp10 < 0 ? '-' : '+') +
    String(Math.abs(exp10)).padStart(2, '0');
}

function часов_словами(ч) {
  return fmtG(ч).split('.').join(',');
}

function путь_вопроса(change) {
  return ospath.join(папка('проверки'), безопасное_имя(change) + '-вопрос.json');
}

function прочитать_вопрос(change) {
  const п = путь_вопроса(change);
  if (!ospath.isfile(п)) return null;
  return прочитать_если_есть(п);
}

/** time.time() Python — настоящие часы: часы стенда подменяют только Date. */
const сейчас_секунд = () => (performance.timeOrigin + performance.now()) / 1000;

function записать_вопрос(change, в) {
  в.asked = new PyFloat(сейчас_секунд());
  pisat_tekst(путь_вопроса(change), json.dumps(в, { ensureAscii: false, indent: 2 }) + '\n', '\n');
}

function просьба_ответа(файл) {
  const нужно = срок_из_настроек() ? [] : ['на сколько часов действует подтверждение'];
  return 'Подтверждаете дерево целиком? Ответьте «да» и назовите, кто подтверждает (фамилия и имя)' +
    (нужно.length ? ', и ' + нужно[0] : '') + '. Если нужно что-то поправить — скажите что; решить позже — скажите ' +
    '«потом».' + (!нужно.length ? ' Подтверждение будет действовать ' + часов_словами(срок_из_настроек()) +
    ' ч — так записано в настройках.' : '');
}

function вызов_approve(файл) {
  return команда() + ' approve ' + файл + " words=- [файлы спеки через пробел, если они есть] <<'OTVET', следом его " +
    'слова, последней строкой OTVET';
}

function затем_ответ(файл) {
  return 'Жди ответа человека. Его слова дословно передай программе через стандартный ввод, без файла: ' +
    вызов_approve(файл) + '. Отвечать за человека и решать за него нельзя: «продолжай», «делай как знаешь» — тоже ' +
    'его ответ, передай его как есть; согласие ли это, решит программа.';
}

/** Первое сообщение: дерево и «Не названо», без вопроса о подтверждении — он придёт следующим (0.6). */
function показ_дерева(д, начало = 'Дерево задач проверено, ошибок нет:') {
  return начало + '\n\n' + дерево_словами(д) + '\n\nПосмотрите его. Если нужно что-то поправить или дописать — ' +
    'скажите что. Если всё так — напишите «дальше», и следующим сообщением я спрошу, подтверждаете ли вы дерево.';
}

function затем_показ(файл, д = null) {
  let подсказка = '';
  const часть = truth(д) ? частично_общее(д) : [];
  if (часть.length) {
    подсказка = ' Одинаковое у части строк, у остальных пусто: ' + часть.map((x) => pstr(x[0]) + ' «' + pstr(x[1]) +
      '» (у ' + x[2] + ' из ' + x[3] + ')').join('; ') + '. Если человек называл это для всех задач — впиши один раз в ' +
      'блок all_tasks файла (поле: значение) и снова позови tree; если не называл — не трогай.';
  }
  return 'Вопрос о подтверждении сам не задавай и к тексту ничего не добавляй. Жди ответа человека. Назвал правку ' +
    '(переименовать, убрать, добавить, назвал срок, ответственного, метрику) — внеси её в ' + файл + ' и снова позови ' +
    'tree. Названное «для всех задач» (срок, готовность, метрика, откуда значения, контрольные точки, ' +
    'ответственный) — один раз в блок all_tasks (поля owner, due, done_when, metric, metric_source, ' +
    'checkpoints), не в строки: программа сама поставит его во все строки, группы тоже.' + подсказка + ' Любой другой ' +
    'ответ («дальше», «понятно», «не знаю», «потом») — его слова дословно передай программе через стандартный ввод, ' +
    'без файла: ' + вызов_approve(файл) + '. Программа сама задаст вопрос о подтверждении.';
}

function показать(д, файл, файлы = [], начало = 'Дерево задач проверено, ошибок нет:') {
  // подтверждение привязано и к записанной спецификации: её правка после «да» делает его недействительным
  записать_вопрос(д.change_id, словарь([['tree_hash', хэш_дерева(д)], ['спрошено', false], ['согласие', false],
    ['часов', null], ['кто', null], ['файлы', файлы.length ? файлы.slice() : файлы_спеки(д.change_id)], ['не_да', 0]]));
  return ответ(0, 'SHOW', скажи(показ_дерева(д, начало), затем_показ(файл, д)));
}

// ================================================================ спецификация прогона: что нужно дереву

const ЧЕРНОВИК_СПЕКИ = ospath.join(ВВОД, 'spec.md');
const ЗАПИСАНО = 'записано.json';
const РХ_FR = re.compile('\\bFR-\\d+');

/** open(…, encoding='utf-8', errors='replace').read(): битые байты — U+FFFD; концы строк — \n. */
function текст_как_есть(п) {
  return new TextDecoder('utf-8', { fatal: false, ignoreBOM: true }).decode(fs.readFileSync(п)).replace(/\r\n?/g, '\n');
}

/** Записанная спецификация прогона: файлы из записано.json или документ в просмотр/ с требованиями FR-…; нет — []. */
function файлы_спеки(change) {
  const к = папка_прогона(change);
  try {
    const ф = piter(или(pget(chitat_json(ospath.join(к, ЗАПИСАНО)), 'файлы'), [])).filter((x) => typeof x === 'string');
    if (ф.length && ф.every((x) => ospath.isfile(x))) return ф;
  } catch (e) {
    if (!(e && ['OSError', 'UnicodeDecodeError', 'JSONDecodeError', 'AttributeError'].includes(e.pyType))) throw e;
  }
  const п = ospath.join(к, 'просмотр');
  const итог = [];
  for (const имя_ of ospath.isdir(п) ? psorted(fs.readdirSync(п)) : []) {
    const x = ospath.join(п, имя_);
    if (имя_.endsWith('.md') && ospath.isfile(x) && РХ_FR.search(текст_как_есть(x))) итог.push(x);
  }
  return итог;
}

function вызов_spec(change, документ = false) {
  return команда() + ' spec ' + change + (truth(документ) ? ' документ' : '') +
    " - <<'SPEC', следом текст спецификации, последней строкой SPEC";
}

function нет_спеки(change) {
  return работа('спецификации прогона «' + change + '» ещё нет — дерево строится только по записанной спецификации. ' +
    'Сначала покажи человеку, что будет записано, и получи его отдельное «да» на запись. Затем передай текст ' +
    'спецификации (требования FR-… со сценариями) программе через стандартный ввод, без файла: ' + вызов_spec(change) +
    '. Путь выберет программа. Есть SDD-фреймворк — запиши файлы по его правилам и позови ' + команда() + ' spec ' +
    change + ' <файлы>.');
}

/** Узлы в порядке дерева: корень, под ним его дети (в порядке файла) — как их читает человек. [[уровень, узел]]. */
function порядок_узлов(д) {
  const узлы = piter(или(pget(д, 'nodes'), [])).filter(slovar);
  const дети = new PyDict();
  for (const n of узлы) дети.setdefault(pget(n, 'parent'), []).push(n);
  const out = [];
  const видел = new PyDict();
  const обойти = (n, уровень) => {
    if (видел.has(pget(n, 'id'))) return;
    видел.set(pget(n, 'id'), 1);
    out.push([уровень, n]);
    for (const c of дети.get(pget(n, 'id'), [])) обойти(c, уровень + 1);
  };
  for (const n of дети.get(null, [])) обойти(n, 0);
  for (const n of узлы) обойти(n, 0);  // узлы с неизвестным родителем — в конец, чтобы ничего не потерять
  return out;
}

/** Согласования на экране дерева — коротко, строка на согласование. */
function согласования_словами(д) {
  const согл = slovar(д) ? pget(д, СОГЛАСОВАНИЯ) : null;
  if (!truth(согл)) return [];
  const по_ид = new PyDict(согл.map((a) => [a.id, a]));
  const держит = { true: 'держит следующий этап', false: 'следующий этап не держит',
    unknown: 'держит ли следующий этап — неизвестно' };
  const подтверждён = согл.some((a) => truth(pget(a, 'after'))) &&
    согл.every((a) => piter(или(pget(a, 'after'), [])).every((x) => truth(pget(x, 'confirmed'))));
  const стр = ['', 'Согласования' + (подтверждён ? '' : ' (порядок не подтверждён — по этапам продуктового процесса)') + ':'];
  for (const a of согл) {
    const после = piter(или(pget(a, 'after'), [])).filter((x) => peq(pget(x, 'relation'), 'finish_before_start') &&
      по_ид.has(pget(x, 'id'))).map((x) => 'после «' + pstr(по_ид.get(x.id).title) + '»');
    const б = pget(a, 'blocking');
    стр.push('— ' + pstr(a.partner) + ': ' + pstr(a.title) + ' — ' + pstr(a.phase) + '; ' +
      (typeof б === 'string' && est(держит, б) ? держит[б] : держит.unknown) + после.map((x) => '; ' + x).join('') +
      '; срок — ' + pstr(или(pget(a, 'due'), 'неизвестно')) + (truth(pget(a, 'draft')) ? '; ' + ЧЕРНОВАЯ : ''));
  }
  return стр;
}

// ================================================================ настройка маршрутизатора согласований (без запуска)

const МАРШРУТИЗАТОР = 'маршрутизатор_согласований';

function настройки_мода() {
  const н = прочитать_если_есть(ospath.join(корень_мода(), 'настройки.json'));
  return slovar(н) ? н : {};
}

/** Настройка навыка согласований: {программа, данные, снимок} или null — не подключён (нет пути или файла программы). */
function маршрутизатор() {
  let блок = pget(настройки_мода(), МАРШРУТИЗАТОР);
  блок = slovar(блок) ? блок : {};
  const зн = (ключ) => {
    let v = pget(блок, ключ);
    v = slovar(v) ? pget(v, 'значение') : null;
    return typeof v === 'string' && str.strip(v) ? str.strip(v) : null;
  };
  const прог = зн('программа');
  if (!прог || !ospath.isfile(прог)) return null;
  return словарь([['программа', прог], ['данные', зн('папка_данных')], ['снимок', зн('снимок_базы')]]);
}

/** Снимок базы навыка: из настроек, иначе опубликованный в папке данных (kb/current.json). Нет — null. */
function снимок_базы(м) {
  let п = pget(м, 'снимок');
  if (!truth(п) && truth(pget(м, 'данные'))) {
    const индекс = ospath.join(м['данные'], 'kb', 'current.json');
    const и = прочитать_если_есть(индекс);
    if (и === null) return null;
    if (slovar(и) && truth(pget(и, 'snapshot_path'))) п = ospath.join(ospath.dirname(индекс), и.snapshot_path);
    else return slovar(и) ? и : null;
  }
  if (!truth(п)) return null;
  const с = прочитать_если_есть(п);
  return slovar(с) ? с : null;
}

/** {поле: {подпись, вопрос, тип, варианты}} из context_fields и questions снимка — список у навыка, не у нас. */
function поля_базы(сн) {
  const out = new PyDict();
  for (const f of piter(или(pget(или(сн, {}), 'context_fields'), []))) {
    if (slovar(f) && truth(pget(f, 'id'))) {
      out.set(f.id, словарь([['подпись', pget(f, 'label')], ['вопрос', pget(f, 'question')], ['тип', pget(f, 'type')],
        ['варианты', pget(f, 'options')]]));
    }
  }
  const qs = или(pget(или(сн, {}), 'questions'), {});
  for (const k of piter(qs)) {
    const v = pg(qs, k);
    const з = out.setdefault(k, {});
    з['вопрос'] = или(pget(з, 'вопрос'), v);
  }
  return out;
}

function согласования_ждут(change) {
  const к = ospath.join(папка_прогона(change), 'согласования');
  return ospath.isfile(ospath.join(к, 'итог.json')) || ospath.isfile(ospath.join(к, 'пропуск.json'));
}

function вызов_route(что, change) {
  const образцы = {
    profile: "%s route profile %s - <<'PROFIL', следом JSON черновика, последней строкой PROFIL",
    answers: "%s route answers %s - <<'OTVETY', следом JSON ответов, последней строкой OTVETY",
    confirm: "%s route confirm %s words=- <<'OTVET', следом слова человека, последней строкой OTVET",
  };
  if (!est(образцы, что)) throw oshibka('KeyError', prepr(что));
  return S.pyPercent(образцы[что], [команда(), change]);
}

function как_начать_согласования(change) {
  return 'Составь по записанной спецификации черновик описания изменения и передай его программе через стандартный ' +
    'ввод: ' + вызов_route('profile', change) + '. Образец и поля — процедура, раздел «Требования согласований»; поля ' +
    'условий базы — ниже. Человеку ничего не говори: вопросы задаст программа. ' + поля_для_черновика(маршрутизатор() || {});
}

/** Для модели: поля условий из базы навыка (имя — о чём). */
function поля_для_черновика(м) {
  const поля = truth(м) ? поля_базы(снимок_базы(м)) : new PyDict();
  if (!поля.size) {
    return 'Поля условий программа не видит (снимок базы не указан) — пришли черновик с пустым "fields": {}: ' +
      'вопросы человеку задаст программа.';
  }
  return 'Поля условий базы (имя — о чём): ' + psorted(поля.items(), (x) => x[0]).map(([k, v]) =>
    pstr(k) + ' — ' + str.strip(или(или(pget(v, 'вопрос'), pget(v, 'подпись')), ''))).join('; ') + '.';
}

// ================================================================ команды части 2: tree, approve

function команда_tree(арг) {
  if (арг.length !== 1) throw new Отказ(11, 'USAGE', 'tree <decomposition.json>');
  const д = прочитать_дерево(арг[0]);
  const есть_change = slovar(д) && typeof pget(д, 'change_id') === 'string';
  if (есть_change && !файлы_спеки(д.change_id).length) return ответ(10, 'NOSPEC', нет_спеки(д.change_id));
  if (есть_change && маршрутизатор() && !согласования_ждут(д.change_id)) {
    return ответ(10, 'NOROUTE', работа('до дерева задач — требования согласований: они подключены в настройках, а ' +
      'маршрута для «' + д.change_id + '» ещё нет. ' + как_начать_согласования(д.change_id)));
  }
  const [ош, пр, св] = проверить_дерево(д);
  let стр = ['# Проверка дерева задач · ' + (slovar(д) ? pstr(pget(д, 'change_id')) : '?'), '',
    'Дата: ' + дата() + ' · файл: ' + арг[0], '',
    'Сводка: ' + json.orderedKeys(св).map((k) => k + ' — ' + pstr(св[k])).join(', '), ''];
  стр.push('## Ошибки (блокируют подтверждение)');
  стр = стр.concat(ош.length ? ош.map((e) => '- ' + e) : ['- нет']);
  стр = стр.concat(['', '## Предупреждения']);
  стр = стр.concat(пр.length ? пр.map((e) => '- ' + e) : ['- нет']);
  if (slovar(д) && truth(pget(д, СОГЛАСОВАНИЯ))) {
    стр = стр.concat(['', '## Согласования (ставит программа из требований согласований)']);
    стр = стр.concat(д[СОГЛАСОВАНИЯ].map((a) => '- ' + pstr(a.id) + ' · Согласование: ' + pstr(pget(a, 'title')) + ' — ' +
      pstr(pget(a, 'partner')) + '; этап ' + pstr(pget(a, 'ppp_stage')) + '; блокирует: ' + pstr(pget(a, 'blocking')) +
      (truth(pget(a, 'draft')) ? '; по черновой базе, не подтверждено' : '')));
  }
  if (!ош.length) стр = стр.concat(['', 'Хэш дерева: `' + хэш_дерева(д) + '`']);
  const путь = ospath.join(папка('проверки'), безопасное_имя(slovar(д) ? pget(д, 'change_id') : '') + '-дерево-' + дата() + '.md');
  pisat_tekst(путь, стр.join('\n') + '\n');
  if (ош.length) {
    return ответ(10, 'FAIL', работа('дерево не прошло проверку, подтверждать его пока нечего:\n- ' + ош.join('\n- ') +
      '\n\nИсправь ' + арг[0] + ' по списку и снова позови tree. Обязательное требование без задачи снимает только ' +
      'человек: спроси его словами, какое требование (его название, без номера) не закрыто ни одной задачей — ' +
      'добавить задачу или оставить без неё и почему.'));
  }
  const [слово] = проверить_подтверждение(д);
  if (слово === 'VALID') {
    const з = прочитать_json(путь_подтверждения(д.change_id));
    return ответ(0, 'APPROVED', работа('дерево уже подтверждено в этом виде (' + pstr(pget(з, 'approved_by')) + ', до ' +
      срок_людям(pget(з, 'expires_at')) + ') — второй раз не спрашивай. Дальше — постановка: ' + команда() +
      ' export ' + арг[0] + '.'));
  }
  return показать(д, арг[0]);
}

/** words=- → [текст со стандартного ввода, null]; words=@otvet → [текст, путь] файла .backlog/vvod/otvet.txt. */
function слова_человека(значение, файл = '<decomposition.json>') {
  if (значение === 'words=-') return [str.strip(прочитать_ввод('ответ человека', вызов_approve(файл))), null];
  const м = re.match('^words=@([A-Za-z][A-Za-z0-9_-]{0,39})$', или(значение, ''));
  if (!м) throw new Отказ(11, 'USAGE', 'words=- — ответ человека дословно через стандартный ввод: ' + вызов_approve(файл));
  const п = ospath.join(ВВОД, м.group(1) + '.txt');
  let б;
  try {
    б = fs.readFileSync(п);
  } catch (e) {
    if (!(e && e.code)) throw e;
    throw new Отказ(12, 'NOFILE', 'ответ человека не передан. Передай его дословно через стандартный ввод, без ' +
      'файла: ' + вызов_approve(файл) + '.');
  }
  if (б[0] === 0xef && б[1] === 0xbb && б[2] === 0xbf) б = б.subarray(3);
  let т;
  try {
    т = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(б);
  } catch (e) {
    throw oshibka('UnicodeDecodeError', utf8Oshibka(б));
  }
  return [str.strip(т), п];
}

const РХ_НЕ_ЗНАЮ = re.compile('(?<![\\w])не знаю');
const ХОРОШО_ПОТОМ = 'Хорошо. Дерево пока не подтверждено, и задачи людям не поставлены. Когда решите — скажите, и я ' +
  'покажу дерево снова.';

function удалить(п) {
  try {
    fs.unlinkSync(п);
  } catch (e) {
    if (e && e.code) throw osOshibka(e);
    throw e;
  }
}

function команда_approve(арг) {
  if (!арг.length || !арг.slice(1).some((a) => a.startsWith('words='))) {
    throw new Отказ(11, 'USAGE', 'approve <decomposition.json> words=- [файлы спеки …]. Подтверждение дерева — только ' +
      'словами человека: сначала tree <decomposition.json> — программа даст вопрос, его ответ дословно — через ' +
      'стандартный ввод: ' + вызов_approve(арг.length ? арг[0] : '<decomposition.json>') + '.');
  }
  const файл = арг[0];
  const слова_арг = арг.slice(1).find((a) => a.startsWith('words='));
  const файлы = арг.slice(1).filter((a) => !a.startsWith('words='));
  const д = прочитать_дерево(файл);
  const [ош] = проверить_дерево(д);
  if (ош.length) throw new Отказ(10, 'TREEFAIL', 'Дерево не прошло проверку, подтверждение не записано:\n- ' + ош.join('\n- '));
  const в = прочитать_вопрос(д.change_id);
  if (!truth(в)) {
    throw new Отказ(10, 'NOQUESTION', 'человеку ещё не показано это дерево: сначала ' + команда() + ' tree ' + файл +
      ' — программа даст вопрос о подтверждении.');
  }
  const [слова, путь_слов] = слова_человека(слова_арг, файл);
  if (путь_слов) {                               // прежний путь через файл (до 0.8)
    try {
      const спрошено_в = pget(в, 'asked', 0);
      if (ospath.getmtime(путь_слов) < (drobnoe(спрошено_в) ? спрошено_в.v : Number(спрошено_в)) - 1) {
        throw new Отказ(10, 'OLD', 'ответ в файле записан раньше вопроса — это не ответ на него. Задай человеку ' +
          'вопрос программы и передай его новый ответ: ' + вызов_approve(файл) + '.');
      }
    } finally {
      try { fs.unlinkSync(путь_слов); } catch (e) { /* ответ прочитан — второй раз он не пойдёт */ }
    }
  }
  if (РХ_НЕ_ЕГО.search(слова)) {
    throw new Отказ(10, 'NOTHIS', 'в ответе — пересказ о человеке («' + срезом(слова, 80) + '»), а не его слова. ' +
      'Передай его ответ дословно, как он его написал.');
  }
  if (!peq(pget(в, 'tree_hash'), хэш_дерева(д))) {     // дерево поменяли после вопроса: «да» было на другое дерево
    return показать(д, файл, файлы, 'Дерево изменилось после того, как я его показал, поэтому показываю его заново:');
  }
  в['файлы'] = файлы.length ? файлы : или(pget(в, 'файлы'), []);
  if (!truth(pget(в, 'спрошено', true))) {     // 0.6: дерево показано, вопрос — отдельным сообщением, только теперь
    if (РХ_ПОТОМ.search(голо(слова)) && !РХ_НЕ_ЗНАЮ.search(голо(слова))) {
      удалить(путь_вопроса(д.change_id));
      return ответ(0, 'LATER', скажи(ХОРОШО_ПОТОМ));
    }
    в['спрошено'] = true;
    записать_вопрос(д.change_id, в);
    return ответ(0, 'ASK', спроси(просьба_ответа(файл), затем_ответ(файл)));
  }
  const р = разобрать_ответ(слова);
  if (р['исход'] === 'потом') {
    удалить(путь_вопроса(д.change_id));
    return ответ(0, 'LATER', скажи(ХОРОШО_ПОТОМ));
  }
  if (р['исход'] === 'правка') {
    удалить(путь_вопроса(д.change_id));
    return ответ(0, 'FIX', работа('человек не подтвердил дерево, его слова: «' + срезом(слова, 300) + '». Если он ' +
      'назвал правку — внеси её в ' + файл + ' и снова позови tree: программа покажет новое дерево и спросит заново. ' +
      'Если не назвал — спроси его одним вопросом, что поправить. Подтверждение не записано.'));
  }
  if (р['исход'] === 'да') {
    в['согласие'] = true;
  } else if (!(truth(pget(в, 'согласие')) && (truth(р['часов']) || truth(р['кто'])))) {
    в['не_да'] = Number(pget(в, 'не_да', 0)) + 1;
    записать_вопрос(д.change_id, в);
    return ответ(0, 'ASK', спроси('Ваш ответ «' + срезом(слова, 80) + '» — не «да», поэтому дерево не подтверждено. ' +
      'Подтверждаете его вы сами: без вашего «да» задачи людям не ставятся. ' + просьба_ответа(файл), затем_ответ(файл)));
  }
  в['часов'] = или(р['часов'], pget(в, 'часов'));
  в['кто'] = или(р['кто'], pget(в, 'кто'));
  const часов = или(в['часов'], срок_из_настроек());
  const нужно = [];
  if (!truth(в['кто'])) нужно.push('кто подтверждает — фамилия и имя');
  const ч = drobnoe(часов) ? часов.v : Number(часов);
  if (!truth(часов)) нужно.push('на сколько часов действует подтверждение — числом часов');
  else if (!(0 < ч && ч <= МАКС_ЧАСОВ)) {
    нужно.push('на сколько часов действует подтверждение — не больше ' + МАКС_ЧАСОВ + ' часов');
    в['часов'] = null;
  }
  if (нужно.length) {
    записать_вопрос(д.change_id, в);
    return ответ(0, 'ASK', спроси('Ваше «да» записал. Назовите ещё: ' + нужно.join('; ') + '.', затем_ответ(файл)));
  }
  const [, з] = записать_подтверждение(д, часов, в['кто'], в['файлы']);
  удалить(путь_вопроса(д.change_id));
  return ответ(0, 'OK', работа('подтверждение записано: дерево подтвердил ' + з.approved_by + ', действует ' +
    часов_словами(часов) + ' ч — до ' + срок_людям(з.expires_at) + '. Если человек просил поставить задачи людям — ' +
    'узнай, где ведут задачи (настройки, `трекер.системы`; нет — спроси), и позови ' + команда() + ' export ' + файл +
    ': программа соберёт постановку и даст текст человеку. Если не просил — скажи ему словами: «Дерево подтверждено: ' +
    з.approved_by + ', до ' + срок_людям(з.expires_at) + '».'));
}

Object.assign(SG, {
  ДА, РХ_ДА, РХ_ОГОВОРКА, РХ_ПОТОМ, РХ_ПРАВКА, РХ_НЕ_ЕГО, НЕ_ИМЯ, ПЕРЕД_ИМЕНЕМ, голо, согласие, имя, часы_из_слов,
  разобрать_ответ, пробелы_узла, точки_людям, ОБЩИЕ_ПОЛЯ, поле_людям, кусок_людям, общее_всех, перечнем, не_названо,
  дерево_словами, частично_общее, срок_из_настроек, часов_словами, путь_вопроса, прочитать_вопрос, записать_вопрос,
  просьба_ответа, вызов_approve, затем_ответ, показ_дерева, затем_показ, показать, ЗАПИСАНО, РХ_FR, файлы_спеки,
  вызов_spec, нет_спеки, порядок_узлов, согласования_словами, МАРШРУТИЗАТОР, настройки_мода, маршрутизатор,
  снимок_базы, поля_базы, согласования_ждут, вызов_route, как_начать_согласования, поля_для_черновика, команда_tree,
  слова_человека, команда_approve,
});

// ================================================================ часть 3: формат спецификаций (Фаза A)

// известные образцы: [профиль, имя для человека, признаки — пути от корня]. Справочник, раздел 5.10-0
const ОБРАЗЦЫ = [['openspec', 'OpenSpec', ['openspec/config.yaml', 'openspec/project.md', 'openspec/specs', 'openspec/changes']],
  ['spec-kit', 'Spec Kit', ['.specify']],
  ['kiro', 'Kiro', ['.kiro/specs', '.kiro/steering']]];
const СВОИ_ПАПКИ = ['specs', 'спецификации', 'docs/specs'];
const ИНСТРУКЦИИ = ['AGENTS.md', 'CLAUDE.md', 'README.md'];
const ИМЯ_ОБРАЗЦА = Object.fromEntries(ОБРАЗЦЫ.map(([профиль, имя_]) => [профиль, имя_]));

/** Корень из настроек мода (`репозиторий.корень`, если его назвал человек), иначе рабочая папка. */
function корень_репозитория() {
  let к;
  try {
    к = pg(pg(pg(chitat_json(ospath.join(корень_мода(), 'настройки.json')), 'репозиторий'), 'корень'), 'значение');
  } catch (e) {
    if (!(e && ['OSError', 'UnicodeDecodeError', 'JSONDecodeError', 'KeyError', 'TypeError'].includes(e.pyType))) throw e;
    к = null;
  }
  return typeof к === 'string' && ospath.isdir(к) ? к : '.';
}

function найти_формат(корень) {
  const кандидаты = [];
  for (const [профиль, , признаки] of ОБРАЗЦЫ) {
    const есть = признаки.filter((п) => ospath.exists(ospath.join(корень, п)));
    if (есть.length) кандидаты.push(словарь([['профиль', профиль], ['признаки', есть]]));
  }
  if (!кандидаты.length) {
    for (const п of СВОИ_ПАПКИ) {
      const д_ = ospath.join(корень, п);
      if (ospath.isdir(д_) && [...ospath.walk(д_)].some(([, , фф]) => фф.some((ф) => ф.endsWith('.md')))) {
        кандидаты.push(словарь([['профиль', 'custom'], ['признаки', [п]]]));
        break;
      }
    }
  }
  let упоминания = [];
  for (const ф of ИНСТРУКЦИИ) {
    let т;
    try {
      т = str.lower(текст_как_есть(ospath.join(корень, ф)));
    } catch (e) {
      if (e && e.code) continue;
      throw e;
    }
    упоминания = упоминания.concat(ОБРАЗЦЫ.filter(([профиль, имя_]) => т.includes(профиль.split('-').join(' ')) ||
      т.includes(профиль) || т.includes(str.lower(имя_))).map(([, имя_]) => ф + ': ' + имя_));
  }
  const профиль = !кандидаты.length ? 'none' : кандидаты.length === 1 ? кандидаты[0]['профиль'] : 'ambiguous';
  return словарь([['профиль', профиль], ['кандидаты', кандидаты], ['упоминания_в_инструкциях', упоминания],
    ['git', ospath.exists(ospath.join(корень, '.git'))], ['корень', ospath.abspath(корень)], ['дата', дата()]]);
}

function команда_format(арг) {
  if (арг.length > 1) throw new Отказ(11, 'USAGE', 'format [папка репозитория]');
  const корень = арг.length ? арг[0] : корень_репозитория();
  if (!ospath.isdir(корень)) throw new Отказ(12, 'NOFILE', 'Папка недоступна: ' + корень);
  const з = найти_формат(корень);
  const путь = ospath.join(папка('проверки'), 'формат.json');
  pisat_tekst(путь, json.dumps(з, { ensureAscii: false, indent: 2 }) + '\n', '\n');
  const п = з['профиль'];
  let слово;
  let фраза;
  if (п === 'none') {
    слово = 'NONE';
    фраза = 'В папке нет своего формата постановок — запишу спецификацию в нашем: обычным документом в папке ' +
      '«Документы», раздел «Постановка». Подходит? Если у вашей команды уже есть образец, по которому пишут ' +
      'постановки, — скажите, где он.';
    if (з.git) фраза += ' Захотите вести спецификации в хранилище кода по общему образцу — скажите, предложу.';
  } else if (п === 'custom') {
    слово = 'CUSTOM';
    фраза = 'В папке уже есть спецификации, но их образец мне незнаком. Писать эту по их образцу или обычным ' +
      'документом в нашем формате, в папке «Документы»?';
  } else if (п === 'ambiguous') {
    слово = 'MANY';
    фраза = 'В папке нашлось несколько образцов спецификаций: ' + перечнем(з['кандидаты'].map((к) => ИМЯ_ОБРАЗЦА[к['профиль']])) +
      '. По какому писать эту?';
  } else {
    слово = 'FOUND';
    фраза = 'Ваша команда уже пишет спецификации по своему образцу. Эту запишу так же, рядом с прежними. Подходит?';
  }
  return ответ(0, слово, 'СПРОСИ ЧЕЛОВЕКА дословно — начни этой фразой первое сообщение:\n«' + фраза + '»\n\n' +
    'Дальше в том же сообщении можно задать вопросы уточнения замысла — своими словами. Папки, файлы и признаки, ' +
    'которые смотрела программа, человеку не называй; «git», «репозиторий», «фреймворк» не говори. Доказательства ' +
    'для тебя — в ' + путь.split(path.sep).join('/') + ' (профиль: ' + п + '). Ответ человека на фразу — первое ' +
    'подтверждение: согласие — профиль из файла (none — обычный документ, «только просмотр»); назвал свой образец — ' +
    'проверь его по справочнику, раздел 5.10-0. Ход прогона (ход.md) — запись для тебя: ни её, ни путь человеку не ' +
    'называй.\n\n' + ТИХО + '\n');
}

// ================================================================ спецификация прогона

// служебные слова замысла — в спецификацию их не пускаем: [образец, как назвать в ответе, чем заменить]
const СЛУЖЕБНЫЕ_СЛОВА = [['гардрейл\\w*|guardrails?\\b', 'гардрейл', 'ограничение'], ['интент\\w*', 'интент', 'замысел']];

/** [[как написано, чем заменить]] — служебные слова в тексте, без повторов. */
function служебные_слова(текст) {
  const найдено = [];
  let т = текст;
  for (const [образец, , замена] of СЛУЖЕБНЫЕ_СЛОВА) {
    const рх = re.compile('(?i)(?<![\\w-])(?:' + образец + ')');
    for (const м of рх.finditer(т)) {
      const слово = str.lower(РХ_ПРОБЕЛЫ.sub(' ', м.group(0)));
      if (!найдено.some(([a, b]) => a === слово && b === замена)) найдено.push([слово, замена]);
    }
    т = рх.sub((м) => ' '.repeat([...м.group(0)].length), т);
  }
  return найдено;
}

/** Итог `format` этого прогона: [профиль, корень] или [null, null]. */
function найденный_образец() {
  try {
    const з = chitat_json(ospath.join(папка('проверки'), 'формат.json'));
    return [pget(з, 'профиль'), pget(з, 'корень')];
  } catch (e) {
    if (e && ['OSError', 'UnicodeDecodeError', 'JSONDecodeError', 'AttributeError'].includes(e.pyType)) return [null, null];
    throw e;
  }
}

const РХ_ПУНКТ_FR = re.compile('^#{2,4}\\s+(?:Requirement:\\s*|Требование:?\\s*)?(FR-\\d+\\b.*)$');

/** Первая строка «# …» текста без «# », иначе запасное. */
function заголовок_текста(текст, иначе) {
  const с = splitlines(текст).find((x) => x.startsWith('# '));
  return с === undefined ? иначе : str.strip(с.slice(2));
}

/** Черновик → предложение изменения OpenSpec: чужие файлы не перезаписывает. Возвращает пути или Отказ. */
function файлы_openspec(корень, change, текст, записано_раньше) {
  const к = ospath.join(корень, 'openspec', 'changes', change);
  const спека = ospath.join(к, 'specs', change, 'spec.md');
  const предложение = ospath.join(к, 'proposal.md');
  for (const п of [спека, предложение]) {
    if (ospath.exists(п) && !записано_раньше.has(ospath.abspath(п))) {
      throw new Отказ(10, 'EXISTS', 'изменение «' + change + '» в OpenSpec уже есть и записано не этим прогоном — возьми ' +
        'другое имя изменения (change-id) и повтори spec. Ничего не записано.');
    }
  }
  const заголовок = заголовок_текста(текст, change);
  const пункты = [];
  for (const с of splitlines(текст)) {
    const м = РХ_ПУНКТ_FR.match(str.strip(с));
    if (м) пункты.push('- ' + str.strip(м.group(1)));
  }
  fs.mkdirSync(ospath.dirname(спека), { recursive: true });
  pisat_tekst(спека, str.rstrip(текст) + '\n', '\n');
  pisat_tekst(предложение, '# ' + заголовок + '\n\n## Why\n\nПостановка подтверждена человеком ' + дата() +
    '; замысел и требования — в specs/' + change + '/spec.md.\n\n## What Changes\n\n' +
    (пункты.join('\n') || '- см. specs/' + change + '/spec.md') + '\n', '\n');
  return [ospath.abspath(спека), ospath.abspath(предложение)];
}

/** Байты файла как open(…, 'rb').read().decode('utf-8-sig', errors='replace'). */
function байты_как_текст(п) {
  let б = fs.readFileSync(п);
  if (б[0] === 0xef && б[1] === 0xbb && б[2] === 0xbf) б = б.subarray(3);
  return new TextDecoder('utf-8', { fatal: false, ignoreBOM: true }).decode(б);
}

const РХ_СПЕЦИФИКАЦИЯ = re.compile('^[Сс]пецификаци[яи]\\W*');

function команда_spec(арг) {
  if (!арг.length || !CHANGE_ID.match(арг[0])) {
    throw new Отказ(11, 'USAGE', 'spec <change-id> [документ] - — change-id латиницей в kebab-case; текст спецификации ' +
      'передай через стандартный ввод: ' + вызов_spec(арг.length && CHANGE_ID.match(арг[0]) ? арг[0] : '<change-id>') +
      '; «документ» — человек выбрал обычный документ, хотя в папке есть свой образец. Файлы своего образца — spec ' +
      '<change-id> <файлы>.');
  }
  const change = арг[0];
  let файлы = арг.slice(1);
  const документ = файлы.includes('документ');
  const из_ввода = файлы.includes('-');
  файлы = файлы.filter((ф) => ф !== 'документ' && ф !== '-');
  if (файлы.length && (документ || из_ввода)) {
    throw new Отказ(11, 'USAGE', 'либо текст через стандартный ввод (' + вызов_spec(change, документ) + '), либо файлы ' +
      'своего образца (' + команда() + ' spec ' + change + ' <файлы>) — не вместе. Ничего не записано.');
  }
  const [профиль, корень] = найденный_образец();
  if (!файлы.length && !документ && строка_в(профиль, ['spec-kit', 'kiro'])) {
    return ответ(10, 'FRAMEWORK', работа('в папке образец ' + ИМЯ_ОБРАЗЦА[профиль] + ': запиши файлы спецификации по его ' +
      'правилам и отметь их — ' + команда() + ' spec ' + change + ' <файлы>. Если человек выбрал обычный документ — ' +
      вызов_spec(change, true) + '. Ничего не записано.'));
  }
  let черновик_файлом = false;
  let черновик = null;
  const тексты = new Map();
  if (!файлы.length) {
    if (из_ввода) черновик = прочитать_ввод('текст спецификации', вызов_spec(change, документ));
    else if (ospath.isfile(ЧЕРНОВИК_СПЕКИ)) {     // прежний путь через файл (до 0.8) ещё понимаем, но не предлагаем
      черновик = байты_как_текст(ЧЕРНОВИК_СПЕКИ);
      черновик_файлом = true;
    } else {
      throw new Отказ(12, 'NOFILE', 'текст спецификации не передан. Передай его через стандартный ввод, без файла: ' +
        вызов_spec(change, документ) + '.');
    }
    тексты.set('спецификация', черновик);
  } else {
    for (const п of собрать_файлы(файлы)) тексты.set(п, байты_как_текст(п));
  }
  const снять_черновик = () => { if (черновик_файлом) удалить(ЧЕРНОВИК_СПЕКИ); };
  const всё = [...тексты.values()].join('\n');
  if (!РХ_FR.search(всё)) {
    return ответ(10, 'NOFR', работа('в спецификации нет требований с номерами FR-…: допиши их со сценариями ' +
      '(«дано / когда / тогда») и снова позови spec. Ничего не записано.'));
  }
  const находки = [];
  for (const [п, т] of тексты) for (const [н, вид] of найти_секреты_в_тексте(т)) находки.push([ospath.basename(п), н, вид]);
  if (находки.length) {
    return ответ(10, 'FOUND', скажи('В спецификации похоже на пароль или ключ: ' + находки.slice(0, 10)
      .map(([ф, н, вид]) => '«' + ф + '», строка ' + н + ' (' + вид + ')').join('; ') + '. Значение я не показываю. ' +
      'Уберите его — ключи хранятся только в переменных окружения. Пока он там, спецификацию не записываю.'));
  }
  const слова = служебные_слова(всё);
  if (слова.length) {
    return ответ(10, 'WORDS', работа('в спецификации служебные слова, людям они непонятны: ' +
      слова.map(([а, б]) => '«' + а + '» → «' + б + '»').join('; ') + '. Замени их обычными словами по смыслу и в ' +
      'нужной форме, человеку об этом не говори, и снова позови spec с исправленным текстом. Ничего не записано.'));
  }
  const к = папка_прогона(change);
  const в_openspec = профиль === 'openspec' && truth(корень) && ospath.isdir(корень);
  let записано;
  let где_;
  let док = null;
  if (!файлы.length && !документ && в_openspec) {
    // программа сама кладёт спецификацию в образец команды (экзамен 6.3)
    let раньше;
    try {
      раньше = new Set(piter(pget(chitat_json(ospath.join(к, ЗАПИСАНО)), 'файлы', [])));
    } catch (e) {
      if (!(e && ['OSError', 'UnicodeDecodeError', 'JSONDecodeError', 'AttributeError'].includes(e.pyType))) throw e;
      раньше = new Set();
    }
    записано = файлы_openspec(корень, change, черновик, раньше);
    снять_черновик();
    где_ = 'Она лежит рядом с прежними спецификациями вашей команды, как предложение изменения.';
  } else if (!файлы.length) {
    fs.mkdirSync(ospath.join(к, 'просмотр'), { recursive: true });
    const путь = ospath.join(к, 'просмотр', 'спецификация.md');
    pisat_tekst(путь, str.rstrip(черновик) + '\n', '\n');
    снять_черновик();
    let заголовок = заголовок_текста(черновик, change);
    заголовок = РХ_СПЕЦИФИКАЦИЯ.sub('', заголовок) || change;    // не «спецификация-Спецификация-…»
    fs.mkdirSync(ДОКУМЕНТЫ, { recursive: true });
    док = ospath.join(ДОКУМЕНТЫ, 'спецификация-' + str.rstrip(срезом(безопасное_имя(заголовок), 50), '-') + '.md');
    fs.copyFileSync(путь, док);
    записано = [путь];
    где_ = 'Копия — в папке «Документы», раздел «Постановка», файл «' + ospath.basename(док) + '».';
  } else {
    записано = [...тексты.keys()].map((п) => ospath.abspath(п));
    где_ = 'Файлы — там, где их держит ваш репозиторий.';
  }
  fs.mkdirSync(к, { recursive: true });
  const запись = словарь([['change_id', change], ['файлы', записано], ['дата', дата()]]);
  if (!файлы.length && !(профиль === 'openspec' && !документ && в_openspec)) запись['копия'] = док;  // 0.9: и в копию
  pisat_tekst(ospath.join(к, ЗАПИСАНО), json.dumps(запись, { ensureAscii: false, indent: 2 }) + '\n', '\n');
  let дальше = 'Если он уже просил задачи — переходи к дереву задач (' + команда() + ' tree <decomposition.json>); если ' +
    'нет — спроси, раскладывать ли её на задачи.';
  const и = итог_согласований(change);
  if (truth(и)) {
    // спецификацию переписали: раздел согласований программа возвращает сама
    вписать_раздел(change, раздел_спецификации(и));
    дальше = 'Раздел требований согласований программа вернула в спецификацию. Если в спецификации поменялось то, что ' +
      'описывает изменение для согласований (данные, деньги, подрядчики, этап), — составь черновик описания заново: ' +
      вызов_route('profile', change) + '; программа скажет человеку, что изменилось в согласованиях. Иначе — ' + дальше;
  } else if (маршрутизатор() && !согласования_ждут(change)) {
    дальше = 'Следующий шаг — требования согласований, до дерева задач. ' + как_начать_согласования(change);
  }
  return ответ(0, 'OK', работа('спецификация записана. Человеку словами: «Спецификация записана. ' + где_ + '» ' + дальше));
}

// ================================================================ постановка людям и файл импорта

const без_черты = (s) => pstr(s).split('|').join('/');

/** → [строки Markdown, строки CSV, пробелы]. Только из подтверждённого дерева; своих значений не подставляет. */
function собрать_постановку(д, подтверждение) {
  const треб = new PyDict(piter(или(pget(д, 'requirements'), [])).map((r) => [pget(r, 'id'), pget(r, 'title', '')]));
  const названия = new PyDict(piter(или(pget(д, 'nodes'), [])).map((n) => [pget(n, 'id'), pget(n, 'title', '')]));
  const change = pget(д, 'change_id');
  const метка = pstr(или(pget(д, 'tracker_marker'), 'spec-' + pstr(change)));
  let md = ['# Постановка задачи · ' + pstr(change), '', '> Собрал: intent-to-spec · ' + дата(),
    '> Источники: ' + pstr(или(pget(д, 'intent'), 'дерево задач ' + pstr(change))), '',
    'Дерево подтвердил: ' + pstr(pget(подтверждение, 'approved_by')) + ', действует до ' +
    pstr(pget(подтверждение, 'expires_at')) + '. Любая правка дерева после этого требует нового подтверждения.', '',
    '| № | Тип | Что сделать | Зачем (требования) | Ответственный | Срок | Как поймём, что готово | Зависит от |',
    '|---|---|---|---|---|---|---|---|'];
  const csv_строки = [КОЛОНКИ_ИМПОРТА.slice()];
  const пробелы = [];
  const контроль = [];
  for (const [уровень, n] of порядок_узлов(д)) {
    const покрывает = piter(или(pget(n, 'covers'), [])).map((r) => pstr(r) + ' «' + pstr(треб.get(r, '?')) + '»').join(', ') || '—';
    const зависит = piter(или(pget(n, 'depends_on'), [])).map((x) => pstr(названия.get(x, x))).join(', ') || '—';
    const эпик = peq(pget(n, 'type'), 'epic');
    const нет = пробелы_узла(n);
    контроль.push('| ' + pstr(pget(n, 'id')) + ' | ' + без_черты(или(pget(n, 'metric'), 'не названа')) + ' | ' +
      без_черты(или(pget(n, 'metric_source'), 'не названо')) + ' | ' +
      без_черты(точки_строкой(n) || (эпик ? '—' : 'не названы')) + ' |');
    if (нет.length) пробелы.push(pstr(pget(n, 'id')) + ' «' + pstr(pget(n, 'title', '')) + '»: ' + нет.join(', '));
    const что = pstr(pget(n, 'title', '')) + (truth(pget(n, 'description')) ? '. ' + pstr(n.description) : '');
    const тип = pget(n, 'type');
    const тип_рус = typeof тип === 'string' && est(ТИП_ПО_РУССКИ, тип) ? ТИП_ПО_РУССКИ[тип] : тип;
    md.push('| ' + pstr(pget(n, 'id')) + ' | ' + pstr(тип_рус) + ' | ' + '↳ '.repeat(уровень) + без_черты(что) + ' | ' +
      без_черты(покрывает) + ' | ' + pstr(или(pget(n, 'owner'), НЕ_НАЗВАН)) + ' | ' + pstr(или(pget(n, 'due'), НЕ_НАЗВАН)) +
      ' | ' + без_черты(или(pget(n, 'done_when'), НЕ_НАЗВАН)) + ' | ' + без_черты(зависит) + ' |');
    csv_строки.push([тип_рус, pget(n, 'title', ''), truth(pget(n, 'parent')) ? названия.get(n.parent, '') : '',
      или(pget(n, 'owner'), ''), или(pget(n, 'due'), ''), или(pget(n, 'description'), ''), или(pget(n, 'done_when'), ''),
      pstr(change) + ': ' + (piter(или(pget(n, 'covers'), [])).map(pstr).join(', ') || '—'),
      piter(или(pget(n, 'depends_on'), [])).map((x) => pstr(названия.get(x, x))).join('; '), метка,
      или(pget(n, 'metric'), ''), или(pget(n, 'metric_source'), ''), точки_строкой(n), или(pget(n, 'id'), '')]);
  }
  md = md.concat(['', '## Как следим за ходом', '',
    'Метрика — по чему видно результат; её значения копятся от проверки к проверке (регулярный менеджмент, ' +
    '`Метрики.csv` команды). Контрольная точка — дата, к которой видно промежуточный результат.', '',
    '| № | Метрика | Откуда значения | Контрольные точки |', '|---|---|---|---|'], контроль);
  md = md.concat(согласования_постановки(д));
  md = md.concat(['', '## Не названо', '']);
  md = md.concat(пробелы.length ? пробелы.map((п) => '- ' + п) : ['- всё названо']);
  md = md.concat(['', '## Как загрузить', '',
    'Файл `постановка-импорт.csv` рядом: разделитель «;», кодировка UTF-8. Его загружает человек — в трекер, CRM ' +
    'или таблицу; навык туда не пишет. Колонки сверяют с импортом своей системы: метка `' + метка + '` помогает найти ' +
    'задачи этого изменения и не завести их дважды.']);
  return [md, csv_строки, пробелы];
}

/** Текст постановки для человека в чат: дерево второй раз не пересказываем (0.7). */
function постановка_людям(д, з, куда_док) {
  const узлы = порядок_узлов(д).map(([, n]) => n).filter((n) => !peq(pget(n, 'type'), 'epic'));
  const кто = new PyDict();
  for (const n of узлы) кто.set(или(pget(n, 'owner'), ''), кто.get(или(pget(n, 'owner'), ''), 0) + 1);
  const люди = кто.keys().filter((x) => truth(x)).map((x, i) => [x, i])
    .sort((a, b) => кто.get(b[0]) - кто.get(a[0]) || a[1] - b[1]).map(([x]) => x);
  const стр = ['Постановка готова. Дерево подтвердил ' + pstr(pget(з, 'approved_by')) + ', подтверждение действует до ' +
    срок_людям(pget(з, 'expires_at')) + '.', '',
    'Задач — ' + узлы.length + ', кто что делает — как в подтверждённом дереве. Кто отвечает: ' +
    (люди.map((x) => pstr(x) + ' — ' + кто.get(x)).join(', ') || 'никто не назван') +
    (truth(кто.get('')) && люди.length ? '; не назван — ' + кто.get('') : '') + '.'];
  const сроки = psorted([...new Set(узлы.filter((n) => дата_или_нет(pget(n, 'due'))).map((n) => n.due))]);
  if (сроки.length === 1 && узлы.every((n) => truth(pget(n, 'due')))) стр.push('Срок у всех задач — ' + дата_людям(сроки[0]) + '.');
  else if (сроки.length) стр.push('Сроки — с ' + дата_людям(сроки[0]) + ' по ' + дата_людям(сроки[сроки.length - 1]) + '.');
  const согл = или(pget(д, СОГЛАСОВАНИЯ), []);
  if (truth(согл)) {
    стр.push('Согласований — ' + согл.length + ', держат следующий этап — ' +
      согл.filter((a) => peq(pget(a, 'blocking'), 'true')).length + '; они в постановке отдельным разделом' +
      (согл.some((a) => truth(pget(a, 'draft'))) ? ' (' + ЧЕРНОВАЯ + ')' : '') + '.');
  }
  const пробелы = не_названо(порядок_узлов(д).map(([, n]) => n), узлы);
  let итог = стр;
  if (пробелы.length) итог = итог.concat(['', 'Не названо — так и написано в постановке, я ничего не подставлял:'], пробелы);
  итог = итог.concat(['', 'Постановка и файл для загрузки в таблицу, трекер или CRM — в папке «Документы», раздел ' +
    '«Постановка»: «' + ospath.basename(куда_док[0]) + '» и «' + ospath.basename(куда_док[1]) + '». Загружаете файл ' +
    'вы: сам я в ваши системы не пишу.']);
  return итог.join('\n');
}

function команда_export(арг) {
  if (арг.length !== 1) throw new Отказ(11, 'USAGE', 'export <decomposition.json>');
  const д = прочитать_дерево(арг[0]);
  const [ош] = проверить_дерево(д);
  if (ош.length) throw new Отказ(10, 'TREEFAIL', 'Дерево не прошло проверку — постановку не собираю:\n- ' + ош.join('\n- '));
  const [слово, текст] = проверить_подтверждение(д);
  if (слово !== 'VALID') {
    const почему = est(ПОЧЕМУ_НЕТ, слово) ? ПОЧЕМУ_НЕТ[слово] : текст;
    return ответ(10, слово, работа('постановку не собираю: ' + почему + '. Позови ' + команда() + ' tree ' + арг[0] +
      ': программа покажет дерево и даст вопрос человеку. Человеку словами: «' + с_большой(почему) +
      ', поэтому спрошу о нём заново».'));
  }
  const з = прочитать_json(путь_подтверждения(д.change_id));
  const [md, csv_строки] = собрать_постановку(д, з);
  const куда = ospath.join(папка('прогоны'), безопасное_имя(д.change_id));
  fs.mkdirSync(куда, { recursive: true });
  const путь_md = ospath.join(куда, 'постановка.md');
  pisat_tekst(путь_md, md.join('\n') + '\n', '\n');
  // utf-8 с меткой: Excel и большинство CRM читают кириллицу из CSV только так
  const путь_csv = ospath.join(куда, 'постановка-импорт.csv');
  pisat_tekst(путь_csv, '\ufeff' + csv.writeRows(csv_строки, { delimiter: ';' }), '');
  fs.mkdirSync(ДОКУМЕНТЫ, { recursive: true });
  // имя — по названию изменения словами человека (эпик), а не по латинскому change-id
  const эпик = piter(или(pget(д, 'nodes'), [])).find((n) => slovar(n) && peq(pget(n, 'type'), 'epic')) || {};
  const имя_ = str.rstrip(срезом(безопасное_имя(или(pget(эпик, 'title'), д.change_id)), 50), '-');
  const док = [ospath.join(ДОКУМЕНТЫ, 'постановка-' + имя_ + '.md'), ospath.join(ДОКУМЕНТЫ, 'постановка-' + имя_ + '-импорт.csv')];
  fs.copyFileSync(путь_md, док[0]);
  fs.copyFileSync(путь_csv, док[1]);
  return ответ(0, 'OK', скажи(постановка_людям(д, з, док)));
}

// ================================================================ согласования в постановке и спецификации

const БЛОКИРУЕТ = { true: 'да — следующий этап без него не начинается', false: 'нет', unknown: 'неизвестно' };

/** Раздел постановки: согласования из подтверждённого дерева. В файл импорта они не идут. */
function согласования_постановки(д) {
  const согл = slovar(д) ? pget(д, СОГЛАСОВАНИЯ) : null;
  if (!truth(согл)) return [];
  const по_ид = new PyDict(согл.map((a) => [pg(a, 'id'), a]));
  const md = ['', '## Согласования', '',
    'Из требований согласований спецификации. Блокирующее согласование держит следующий этап продуктового ' +
    'процесса. Пакет документов и основания — в спецификации.', '',
    '| № | Подразделение | Что согласовать | Когда | Держит следующий этап | Срок | После | Основание |',
    '|---|---|---|---|---|---|---|---|'];
  for (const a of согл) {
    const б = pget(a, 'blocking');
    const ячейки = [pg(a, 'id'), pg(a, 'partner'), pg(a, 'title'), pg(a, 'phase'),
      б === 'true' ? 'да' : б === 'false' ? 'нет' : 'неизвестно', или(pget(a, 'due'), 'неизвестно'),
      piter(или(pget(a, 'after'), [])).filter((x) => по_ид.has(pget(x, 'id')))
        .map((x) => '«' + pstr(pg(по_ид.get(x.id), 'title')) + '»').join(', ') || '—',
      (truth(pget(a, 'draft')) ? ЧЕРНОВАЯ + ': ' : '') + pstr(или(pget(a, 'source'), ''))];
    md.push('| ' + ячейки.map(без_черты).join(' | ') + ' |');
  }
  return md;
}

function связь_словами(x, по_ид) {
  const до = по_ид.get(pg(x, 'до'));
  const после = по_ид.get(pg(x, 'после'));
  const а = '«' + pstr(pg(до, 'что')) + '» (' + pstr(pg(до, 'подразделение')) + ')';
  const б = '«' + pstr(pg(после, 'что')) + '» (' + pstr(pg(после, 'подразделение')) + ')';
  const виды = { finish_before_start: б + ' начинается после того, как закончено ' + а,
    information_required: 'для ' + б + ' нужны сведения из ' + а, parallel_allowed: а + ' и ' + б + ' можно вести параллельно' };
  const связь = pg(x, 'связь');
  if (!(typeof связь === 'string' && est(виды, связь))) throw oshibka('KeyError', prepr(связь));
  return виды[связь] + (truth(pg(x, 'подтверждено')) ? '' : ' — ' + ЧЕРНОВАЯ);
}

/** Раздел «Требования согласований» спецификации — для людей: без кодов этапов, правил и подразделений. */
function раздел_спецификации(и) {
  let стр = ['## Требования согласований', '',
    'Предварительный маршрут на ' + pstr(дата_людям(pget(и, 'дата'))) + ': что и у кого согласовать для этого ' +
    'изменения. Это не согласование и не разрешение на запуск.'];
  if (truth(pget(и, 'черновая'))) {
    стр = стр.concat(['', '> ' + с_большой(ЧЕРНОВАЯ) + ': часть оснований ещё не утверждена владельцами знаний — такие ' +
      'пункты помечены.']);
  }
  if (peq(pget(и, 'статус'), 'insufficient_context')) {
    стр = стр.concat(['', '### Уточнить', '', '- Маршрут не рассчитан — уточнить: ' +
      pstr(или(pget(и, 'причина'), 'описание изменения')) + '.']);
    return стр.join('\n') + '\n';
  }
  const пункты = pg(и, 'пункты');
  const по_ид = new PyDict(пункты.map((p) => [pg(p, 'id'), p]));
  if (пункты.length) стр = стр.concat(['', '### Что согласовать']);
  пункты.forEach((p, i) => {
    стр = стр.concat(['', '#### ' + (i + 1) + '. ' + pstr(p['подразделение']) + ' — ' + pstr(p['что']), '',
      '- Что согласовать: ' + pstr(p['что']) + (truth(pget(p, 'итог')) ? '; итог — ' + pstr(p['итог']) : '') + '.',
      '- У кого: ' + pstr(p['подразделение']) + '.',
      '- Вид решения: ' + pstr(p['вид']) + '.',
      '- Когда: ' + pstr(p['когда']) + ', ' + pstr(p['этап_словами']) + '.',
      '- Блокирует следующий этап: ' + БЛОКИРУЕТ[p['блокирует']] + '.',
      '- Пакет документов: ' + (p['пакет'].length ? p['пакет'].map(pstr).join('; ') : 'в базе не назван') + '.']);
    if (truth(pget(p, 'условие'))) стр.push('- Условие подачи: ' + pstr(p['условие']) + '.');
    стр = стр.concat(p['основания'].length ? p['основания'].map((о) => '- Основание: ' + основание_словами(о) + '.')
      : ['- Основание: в базе не указано.']);
    стр.push('- Срок: ' + pstr(p['срок']) + '.');
    if (truth(p['черновое'])) стр.push('- ' + с_большой(ЧЕРНОВАЯ) + '.');
  });
  const порядок = pg(и, 'порядок');
  if (пункты.length) {
    стр = стр.concat(['', '### Порядок', ''], порядок.map((x) => '- ' + связь_словами(x, по_ид) + '.'));
    const связанные = new Set(порядок.map((x) => x['до']).concat(порядок.map((x) => x['после'])));
    if (!truth(pg(и, 'порядок_подтверждён')) || связанные.size < пункты.length) {
      стр.push('- Порядок ' + (порядок.length ? 'остальных ' : '') + 'не подтверждён: идём по этапам продуктового ' +
        'процесса, сначала то, что нужно сейчас.');
    }
  }
  const уточнить = pg(и, 'уточнить');
  if (уточнить.length) {
    стр = стр.concat(['', '### Уточнить', ''], уточнить.map((u) => '- ' + pstr(u['подразделение']) + ' — уточнить: ' +
      str.rstrip(pstr(u['причина']), '.') + '.'));
  }
  const не_нужны = pg(и, 'не_нужны');
  if (не_нужны.length) стр = стр.concat(['', '### Не требуется', '', '- ' + не_нужны.map(pstr).join(', ') + '.']);
  if (!пункты.length && !уточнить.length) стр = стр.concat(['', 'По базе согласований этому изменению согласования не нужны.']);
  if (truth(pget(и, 'дальше'))) {
    стр = стр.concat(['', 'Дальше по продуктовому процессу понадобятся ещё согласования (' + pstr(и['дальше']) + ') — в ' +
      'эту спецификацию они не входят.']);
  }
  return стр.join('\n') + '\n';
}

const РХ_РАЗДЕЛ_СОГЛ = re.compile('(?ms)^## Требования согласований\\n.*?(?=^## |\\Z)');

/** В какой файл спецификации прогона писать раздел: документ прогона; у OpenSpec — предложение изменения; у своего
 * образца — первый файл с требованиями FR-… */
function файл_для_раздела(change) {
  const файлы = файлы_спеки(change);
  for (const имя_ of ['спецификация.md', 'proposal.md']) {
    for (const ф of файлы) if (ospath.basename(ф) === имя_) return ф;
  }
  for (const ф of файлы) {
    if (ф.endsWith('.md') && РХ_FR.search(текст_как_есть(ф))) return ф;
  }
  return null;
}

/** Раздел в спецификацию прогона (и в её копию в «Документах»): прежний раздел заменяется, иначе — в конец. */
function вписать_раздел(change, текст) {
  const ф = файл_для_раздела(change);
  if (!ф) return null;
  const записано = или(прочитать_если_есть(ospath.join(папка_прогона(change), ЗАПИСАНО)), {});
  const копия = pget(записано, 'копия');
  for (const п of [ф].concat(typeof копия === 'string' && ospath.isfile(копия) ? [копия] : [])) {
    const было = chitat_tekst(п);
    const стало = РХ_РАЗДЕЛ_СОГЛ.search(было) ? РХ_РАЗДЕЛ_СОГЛ.sub(() => текст + '\n', было, 1)
      : str.rstrip(было) + '\n\n' + текст;
    pisat_tekst(п, str.rstrip(стало) + '\n', '\n');
  }
  return ф;
}

Object.assign(SG, {
  ОБРАЗЦЫ, СВОИ_ПАПКИ, ИНСТРУКЦИИ, ИМЯ_ОБРАЗЦА, корень_репозитория, найти_формат, команда_format, СЛУЖЕБНЫЕ_СЛОВА,
  служебные_слова, найденный_образец, файлы_openspec, команда_spec, собрать_постановку, постановка_людям,
  команда_export, БЛОКИРУЕТ, согласования_постановки, связь_словами, раздел_спецификации, РХ_РАЗДЕЛ_СОГЛ,
  файл_для_раздела, вписать_раздел,
});

// ================================================================ часть 4: требования согласований (0.9)
//
// Адаптер к внешнему навыку-маршрутизатору согласований продукта (автор навыка — другой человек). Граница — контракт
// навыка: вызов `python router.py [--data-root D] --json <команда>`, профиль на входе, route.json на выходе, снимок
// базы. Код навыка не переносится: его запускает Python отдельным процессом, как у specgate.py.

const ПОЛЯ_ПРОФИЛЯ = ['product_name', 'description', 'product_type', 'audience', 'stage', 'ppp_stage', 'event',
  'target_event', 'stage_meta', 'fields'];
const ТИПЫ_ИЗМЕНЕНИЯ = { new: 'новый продукт', change: 'доработка существующего продукта' };
const АУДИТОРИИ = { internal: 'внутренние пользователи', b2b: 'компании', b2c: 'частные клиенты',
  mixed: 'и компании, и частные клиенты' };
const ЭТАПЫ_ПРОЦЕССА = ['S02', 'S06', 'S07', 'S09', 'S10', 'S13', 'S14', 'S17', 'S19', 'S20', 'S21', 'S23', 'S24', 'S25'];
const СОБЫТИЯ = { new_product: 'новый продукт', vision: 'видение', strategy_mvp: 'стратегия и первая версия',
  risk_assessment: 'оценка рисков', pilot_launch: 'запуск пилота',
  production_launch: 'запуск в промышленную эксплуатацию', material_change: 'существенное изменение',
  decommission: 'вывод из эксплуатации' };
const СОСТОЯНИЯ_ПОЛЯ = ['true', 'false', 'unknown', 'not_applicable'];
const ТИПЫ_ПОЛЯ = ['boolean', 'enum', 'enum_set', 'string', 'number', 'date'];
const ИЗ_ТЕКСТА = ['document_extracted', 'inferred_unconfirmed'];
const ВЕРХ_ПРОФИЛЯ = { event: 'event', target_event: 'event', audience: 'audience', product_type: 'product_type',
  stage: 'stage', ppp_stage: 'stage', product_name: 'product_name' };
const ВИДЫ_РЕШЕНИЯ = { approval: 'согласование', review: 'экспертиза', consultation: 'консультация' };
const КОГДА = { required_now: 'сейчас', before_target_gate: 'до следующих ворот', future_reference: 'на следующих этапах' };
const ХАРАКТЕР_СРОКА = { normative: 'норма', indicative: 'ориентир' };
const РЕШЕНИЯ_СЛОВАМИ = new PyDict([['required', 'нужно согласование'], ['not_required', 'согласование не нужно'],
  ['needs_triage', 'нужно уточнить'], ['unsupported', 'в базе нет данных'], [null, 'не было в маршруте']]);
const ВОПРОСЫ_ВЕРХА = {
  ppp_stage: 'На каком этапе продуктового процесса изменение сейчас? Назовите номер или название этапа.',
  product_type: 'Это новый продукт или доработка существующего?',
  target_event: 'Какое ближайшее событие у изменения: видение, оценка рисков, запуск пилота, запуск в промышленную ' +
    'эксплуатацию, существенное изменение, вывод из эксплуатации?',
  audience: 'Для кого изменение: внутренние пользователи, компании, частные клиенты или и те, и другие?' };

/** d.get(k, иначе) Python для словаря констант: ключ — только строка. */
const из = (d, k, иначе = null) => (typeof k === 'string' && est(d, k) ? d[k] : иначе);
/** k in d Python для словаря констант: список или словарь — TypeError (unhashable). */
const в_словаре = (k, d) => { PyDict.hesh(k); return typeof k === 'string' && est(d, k); };

class СбойМаршрутизатора extends Error {
  constructor(код, подробно) {
    super(подробно);
    this.код = код;
    this.подробно = подробно;
    this.pyType = 'СбойМаршрутизатора';
  }
}

/** Python для маршрутизатора (его код не наш): строка python.txt пакета (её записала установка), иначе найденный
 * полным путём обёрткой py.cjs пакета, иначе по имени из PATH — как python_put у sogllib/marshrut.cjs. */
function python_put() {
  const пакет = ospath.dirname(ospath.dirname(ospath.dirname(ospath.dirname(ZDES))));  // tools → код → мод → modules → пакет
  const tools = ospath.join(пакет, 'backlog', 'tools');
  try {
    if (ospath.isfile(ospath.join(tools, 'launch.cjs'))) {
      const L = require(ospath.join(tools, 'launch.cjs'));
      const s = L.python(ospath.join(tools, 'run.cjs'));
      const m = s && L.RX_PYTHON.match(s);
      if (m) return m.groups().find((g) => g);
    }
  } catch (e) { /* python.txt не читается — ищем дальше */ }
  try {
    if (ospath.isfile(ospath.join(tools, 'py.cjs'))) {
      const n = require(ospath.join(tools, 'py.cjs')).nayti(пакет);
      if (n && n.python) return n.python;
    }
  } catch (e) { /* обёртка не нашла — по имени */ }
  for (const имя_ of process.platform === 'win32' ? ['python', 'py'] : ['python3', 'python']) {
    const w = ospath.which(имя_);
    if (w) return w;
  }
  return process.platform === 'win32' ? 'python' : 'python3';
}

function арг_снимка(м) {
  return truth(pget(м, 'снимок')) ? ['--snapshot', м['снимок']] : [];
}

/** Навык согласований отдельным процессом; ответ — JSON его стандартного вывода. Код не 0 — СбойМаршрутизатора. */
function вызвать(м, ...арг) {
  const вызов = [м['программа']].concat(truth(pget(м, 'данные')) ? ['--data-root', м['данные']] : [], ['--json'], арг);
  const r = cp.spawnSync(python_put(), вызов, { windowsHide: true, maxBuffer: 512 * 1024 * 1024, timeout: 300 * 1000,
    env: Object.assign({}, process.env, { PYTHONIOENCODING: 'utf-8', PYTHONDONTWRITEBYTECODE: '1' }) });
  if (r.error) {
    if (r.error.code === 'ETIMEDOUT') throw new СбойМаршрутизатора(-1, 'не ответил за 5 минут');
    throw new СбойМаршрутизатора(-1, 'не запустился: ' + String(r.error.message || r.error.code));
  }
  const текст = (б) => new TextDecoder('utf-8', { fatal: false, ignoreBOM: true }).decode(б || Buffer.alloc(0));
  const вывод = текст(r.stdout);
  const код = r.status === null ? -1 : r.status;
  if (код !== 0) {
    const т = [...(str.strip(текст(r.stderr)) || str.strip(вывод))];
    throw new СбойМаршрутизатора(код, т.slice(Math.max(0, т.length - 400)).join(''));
  }
  try {
    return json.loads(вывод, { floats: 'tag', polnyy: true });
  } catch (e) {
    if (e && e.pyType === 'JSONDecodeError') throw new СбойМаршрутизатора(-2, 'ответ не JSON: ' + срезом(str.strip(вывод), 200));
    throw e;
  }
}

function папка_согласований(change) {
  const п = ospath.join(папка_прогона(change), 'согласования');
  fs.mkdirSync(п, { recursive: true });
  return п;
}

function файл_согл(change, имя_) {
  return ospath.join(папка_согласований(change), имя_);
}

function записать_json(путь, д) {
  pisat_tekst(путь, json.dumps(д, { ensureAscii: false, indent: 1 }) + '\n', '\n');
}

function хэш_профиля(п) {
  return crypto.createHash('sha256').update(json.dumps(п, { ensureAscii: false, sortKeys: true }), 'utf8').digest('hex');
}

/** S07 → «этап продуктового процесса 7 «Видение продукта»» (название — из снимка, если есть). */
function этап_словами(код, сн = null) {
  const м = re.match('^S0*(\\d+)$', pstr(или(код, '')));
  if (!м) return 'этап продуктового процесса не назван';
  const названия = new PyDict(piter(или(pget(или(сн, {}), 'ppp_stages'), [])).filter(slovar)
    .map((s) => [pget(s, 'id'), pget(s, 'title')]));
  return 'этап продуктового процесса ' + м.group(1) + (truth(названия.get(код)) ? ' «' + pstr(названия.get(код)) + '»' : '');
}

/** Форма черновика профиля по контракту навыка. Список полей условий — из снимка базы (если он виден). */
function проверить_профиль(п, сн) {
  if (!slovar(п)) return ['черновик — JSON-объект {"product_name": …, "product_type": …, "stage": …, "fields": {…}}'];
  const ош = json.orderedKeys(п).filter((k) => !ПОЛЯ_ПРОФИЛЯ.includes(k))
    .map((k) => 'лишний ключ ' + k + ': можно ' + ПОЛЯ_ПРОФИЛЯ.join(', '));
  if (!в_словаре(pget(п, 'product_type'), ТИПЫ_ИЗМЕНЕНИЯ)) {
    ош.push('product_type — new (новый продукт) или change (доработка), а не ' + prepr(pget(п, 'product_type')));
  }
  const этап = или(pget(п, 'stage'), pget(п, 'ppp_stage'));
  if (!строка_в(этап, ЭТАПЫ_ПРОЦЕССА)) {
    ош.push('stage — код этапа продуктового процесса из ' + ЭТАПЫ_ПРОЦЕССА.join(' ') + ', а не ' + prepr(этап));
  }
  const событие = или(pget(п, 'event'), pget(п, 'target_event'));
  if (событие !== null && !в_словаре(событие, СОБЫТИЯ)) {
    ош.push('event — одно из ' + Object.keys(СОБЫТИЯ).join(', ') + ' или нет ключа, а не ' + prepr(событие));
  }
  if (pget(п, 'audience') !== null && !в_словаре(п.audience, АУДИТОРИИ)) {
    ош.push('audience — одно из ' + Object.keys(АУДИТОРИИ).join(', ') + ' или null');
  }
  for (const k of ['product_name', 'description']) {
    if (pget(п, k) !== null && typeof п[k] !== 'string') ош.push(k + ' — строка');
  }
  const этапы_ = pget(п, 'stage_meta');
  if (этапы_ !== null && (!slovar(этапы_) || json.orderedKeys(этапы_).some((k) => !ЭТАПЫ_ПРОЦЕССА.includes(k) ||
      !slovar(этапы_[k]) || !строка_в(pget(этапы_[k], 'state'), ['current', 'planned'])))) {
    ош.push('stage_meta — {"S10": {"state": "planned"}}: код этапа и current или planned');
  }
  const поля = pget(п, 'fields', {});
  if (!slovar(поля)) return ош.concat(['fields — объект {"поле": {"state": …, "value": …, "provenance": …}}']);
  const известные = поля_базы(сн);
  for (const имя_ of json.orderedKeys(поля)) {
    const з = поля[имя_];
    if (известные.size && !известные.has(имя_)) {
      ош.push('поля ' + имя_ + ' нет в базе согласований — имена только из списка полей базы');
      continue;
    }
    if (!slovar(з)) {
      ош.push(имя_ + ' — объект {"state", "value", "provenance"}: голое значение навык считает словами человека');
      continue;
    }
    if (!строка_в(pget(з, 'state'), СОСТОЯНИЯ_ПОЛЯ)) ош.push(имя_ + ': state — одно из ' + СОСТОЯНИЯ_ПОЛЯ.join(', '));
    if (!строка_в(pget(з, 'provenance'), ИЗ_ТЕКСТА)) {
      ош.push(имя_ + ': provenance — document_extracted (прямо в тексте) или inferred_unconfirmed (догадка); ' +
        'слова человека попадают в профиль только его ответами');
    }
    if (pget(з, 'type') !== null && !строка_в(з.type, ТИПЫ_ПОЛЯ)) ош.push(имя_ + ': type — одно из ' + ТИПЫ_ПОЛЯ.join(', '));
    if (pget(з, 'completeness') !== null && !строка_в(з.completeness, ['complete', 'incomplete'])) {
      ош.push(имя_ + ': completeness — complete или incomplete');
    }
    const лишнее = json.orderedKeys(з).filter((k) => !['state', 'value', 'completeness', 'type', 'provenance', 'note'].includes(k));
    if (лишнее.length) ош.push(имя_ + ': лишние ключи ' + psorted(лишнее).join(', '));
  }
  return ош;
}

function значение_словами(з) {
  if (!slovar(з)) return Array.isArray(з) ? з.map(pstr).join(', ') : pstr(з);
  const с = pget(з, 'state');
  const v = pget(з, 'value');
  if (peq(с, 'unknown')) return 'не знаю';
  if (peq(с, 'not_applicable')) return 'не применимо';
  if (peq(с, 'false') || v === false) return 'нет';
  if (v === true || v === null) return 'да';
  return Array.isArray(v) ? v.map(pstr).join(', ') : pstr(v);
}

function подпись_поля(имя_, поля, вопросы = null) {
  const м = или(поля.get(имя_), {});
  return или(или(или(pget(м, 'подпись'), pget(м, 'вопрос')), pget(или(вопросы, {}), имя_)), 'условие «' + pstr(имя_) + '»');
}

function профиль_словами(п, сн, вопросы = null) {
  const поля = поля_базы(сн);
  const стр = truth(pget(п, 'product_name')) ? ['— изменение: «' + pstr(п.product_name) + '»'] : [];
  стр.push('— это ' + из(ТИПЫ_ИЗМЕНЕНИЯ, pget(п, 'product_type'), 'не названо: новый продукт или доработка'));
  стр.push('— сейчас: ' + этап_словами(или(pget(п, 'stage'), pget(п, 'ppp_stage')), сн));
  const этапы_вперёд = или(pget(п, 'stage_meta'), {});
  for (const код of psorted(json.orderedKeys(этапы_вперёд))) {
    const v = этапы_вперёд[код];
    if (slovar(v) && peq(pget(v, 'state'), 'planned')) стр.push('— следующие ворота: ' + этап_словами(код, сн));
  }
  const событие = или(pget(п, 'event'), pget(п, 'target_event'));
  if (truth(событие)) стр.push('— событие: ' + pstr(из(СОБЫТИЯ, событие, событие)));
  if (truth(pget(п, 'audience'))) стр.push('— для кого: ' + pstr(из(АУДИТОРИИ, п.audience, п.audience)));
  const ff = или(pget(п, 'fields'), {});
  const пары = psorted(json.orderedKeys(ff).map((k) => [k, ff[k]]), (x) => подпись_поля(x[0], поля, вопросы));
  for (const [имя_, з] of пары) {
    const из_текста = slovar(з) && !peq(pget(з, 'provenance'), 'user_explicit') && !peq(pget(з, 'state'), 'unknown');
    стр.push('— ' + str.rstrip(pstr(подпись_поля(имя_, поля, вопросы)), '?') + ' — ' + значение_словами(з) +
      (из_текста ? ' (так понял из спецификации — проверьте)' : ''));
  }
  return стр.join('\n');
}

function вопрос_профиля(п, сн, вопросы = null) {
  return 'Чтобы назвать требования согласований, я описал изменение так:\n' + профиль_словами(п, сн, вопросы) +
    '\n\nЕсли всё так — ответьте «да», и я добавлю в спецификацию, что и у кого согласовать. Если что-то не так — ' +
    'скажите что. Решить позже — скажите «потом».';
}

function затем_профиль(change) {
  return 'Жди ответа человека. Если он назвал правку — переведи её в ответы и передай программе: ' +
    вызов_route('answers', change) + '; ответы — JSON {"поле": "да | нет | не знаю | вариант"}, верх описания — ' +
    'ключами stage, event, product_type, audience. Программа покажет описание снова. Любой другой ответ («да», ' +
    '«дальше», «потом») — его слова дословно, без файла: ' + вызов_route('confirm', change) + '. Согласие ли это, ' +
    'решит программа.';
}

/** Вопросы навыка, которые ещё не задавали (вопрос — один раз), или — если их нет — описание целиком на «да». */
function спросить_по_профилю(change, м, сн) {
  const п = прочитать_json(файл_согл(change, 'профиль.json'));
  const qs = вызвать(м, 'route', 'questions', '--profile', файл_согл(change, 'профиль.json'), ...арг_снимка(м));
  const учёт = или(прочитать_если_есть(файл_согл(change, 'вопросы.json')), словарь([['спрошено', []], ['тексты', {}]]));
  const вопросы_ = piter(или(pget(qs, 'questions'), []));
  const новые = вопросы_.filter((q) => slovar(q) && строка_в(pget(q, 'kind'), ['critical', 'open', 'new']) &&
    !pin(pget(q, 'field'), pg(учёт, 'спрошено')));
  for (const q of вопросы_) {
    if (slovar(q) && truth(pget(q, 'field'))) pg(учёт, 'тексты')[q.field] = или(pget(q, 'label'), pget(q, 'text'));
  }
  if (новые.length) {
    учёт['спрошено'] = pg(учёт, 'спрошено').concat(новые.map((q) => q.field));
    учёт['профиль_спрошен'] = null;
    записать_json(файл_согл(change, 'вопросы.json'), учёт);
    const стр = новые.map((q, i) => {
      const варианты = pget(q, 'options');
      const текст = peq(pget(q, 'kind'), 'critical') ? из(ВОПРОСЫ_ВЕРХА, q.field) : null;
      return (i + 1) + '. ' + pstr(текст || или(pget(q, 'text'), pget(q, 'label'))) +
        (truth(варианты) && !текст ? ' Варианты: ' + piter(варианты).map(pstr).join(', ') + '.' : '');
    });
    const поля_модели = новые.map((q, i) => (i + 1) + ' — ' + pstr(q.field)).join('; ');
    return ответ(0, 'ASK', спроси('Чтобы назвать требования согласований, ответьте, пожалуйста, на несколько вопросов ' +
      'об изменении. Можно отвечать «не знаю».\n' + стр.join('\n'),
    'Жди ответа человека. Его ответы переведи в JSON {"поле": "да | нет | не знаю | вариант"} и передай программе через ' +
      'стандартный ввод, без файла: ' + вызов_route('answers', change) + '. Поля по номерам вопросов: ' + поля_модели +
      ' (этап — ключом stage, кодом S07…; событие — event: ' + Object.keys(СОБЫТИЯ).join(', ') + '; для кого — ' +
      'audience: ' + Object.keys(АУДИТОРИИ).join(', ') + '). Только то, что он сказал; на что не ответил — не пиши, ' +
      'второй раз программа не спросит. Ответ «потом» или «не нужно» — его слова дословно: ' +
      вызов_route('confirm', change) + '.'));
  }
  учёт['профиль_спрошен'] = хэш_профиля(п);
  записать_json(файл_согл(change, 'вопросы.json'), учёт);
  return ответ(0, 'ASK', спроси(вопрос_профиля(п, сн, учёт['тексты']), затем_профиль(change)));
}

const РХ_КОД_ПРАВИЛА = re.compile('\\b[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+\\b');

/** Причина «уточнить» из разбора навыка — словами, без кодов правил и полей. */
function причина_словами(t, поля) {
  if (truth(pget(t, 'fields'))) {
    return 'нет ответа на ' + piter(t.fields).map((f) => '«' + pstr(или(pget(или(поля.get(f), {}), 'вопрос'),
      подпись_поля(f, поля))) + '»').join('; ');
  }
  const р = pstr(или(pget(t, 'reason'), ''));
  if (р.startsWith('конфликт')) return 'в базе противоречат друг другу правила этого подразделения';
  if (р.startsWith('нет сработавших правил')) {
    return 'в базе нет правила для такого изменения — нужно ли согласование, спросить у подразделения';
  }
  if (р.includes('не утвержден')) return 'основание в базе ещё не утверждено владельцем знаний';
  return str.strip(РХ_КОД_ПРАВИЛА.sub('', р), ' :,') || 'причина в базе не названа';
}

/** int(x) Python для значения JSON: число — отсечение к нулю, строка — разбор (ошибка — ValueError), иное — TypeError. */
function целое(x) {
  if (typeof x === 'boolean') return x ? 1 : 0;
  if (drobnoe(x)) {
    if (!Number.isFinite(x.v)) throw oshibka(Number.isNaN(x.v) ? 'ValueError' : 'OverflowError', 'cannot convert float');
    return Math.trunc(x.v);
  }
  if (typeof x === 'number') return Math.trunc(x);
  if (typeof x === 'string') return Number(pint(x));
  throw oshibka('TypeError', "int() argument must be a string, a bytes-like object or a real number, not '" + tip(x) + "'");
}

/** [текст, характер]: «10 рабочих дней — норма, отсчёт — с …»; характер — норма | ориентир | неизвестно. */
function срок_словами(sla) {
  if (!slovar(sla) || pget(sla, 'duration_max') === null) return ['неизвестно', 'неизвестно'];
  const мин = pget(sla, 'duration_min');
  const макс = pget(sla, 'duration_max');
  const число = мин !== null && !peq(мин, макс) ? pstr(мин) + '–' + pstr(макс) : pstr(макс);
  let форма;
  try {
    const n = целое(макс);
    const n10 = ((n % 10) + 10) % 10;
    const n100 = ((n % 100) + 100) % 100;
    форма = n10 === 1 && n100 !== 11 ? 0 : n10 >= 2 && n10 <= 4 && !(n100 >= 12 && n100 <= 14) ? 1 : 2;
  } catch (e) {
    if (!(e && (e.pyType === 'TypeError' || e.pyType === 'ValueError'))) throw e;
    форма = 2;
  }
  const все_единицы = { business_days: ['рабочий день', 'рабочих дня', 'рабочих дней'],
    calendar_days: ['календарный день', 'календарных дня', 'календарных дней'], hours: ['час', 'часа', 'часов'] };
  const единицы = из(все_единицы, pget(sla, 'unit'));
  if (!единицы) return ['неизвестно', 'неизвестно'];
  const характер = из(ХАРАКТЕР_СРОКА, pget(sla, 'nature'), 'неизвестно');
  let текст = число + ' ' + единицы[форма] + ' — ' + (характер !== 'неизвестно' ? характер : 'характер срока неизвестен');
  if (truth(pget(sla, 'clock_start'))) текст += ', отсчёт — с ' + pstr(sla.clock_start);
  return [текст, характер];
}

function пункт_маршрута(s, имя_, корзина, сн) {
  const основания_базы = new PyDict(piter(или(pget(или(сн, {}), 'evidence'), [])).filter(slovar)
    .map((e) => [pget(e, 'statement_id'), e]));
  const источники = new PyDict(piter(или(pget(или(сн, {}), 'sources'), [])).filter(slovar)
    .map((x) => [pget(x, 'source_id'), pget(x, 'title')]));
  const основания = [];
  const видел = new PyDict();
  const все = [];
  for (const r of piter(или(pget(s, 'reasons'), []))) for (const e of piter(или(pget(r, 'evidence'), []))) все.push(e);
  for (const x of piter(или(pget(s, 'evidence'), []))) if (основания_базы.has(x)) все.push(основания_базы.get(x));
  for (const e of все) {
    if (slovar(e) && !видел.has(pget(e, 'statement_id'))) {
      видел.set(pget(e, 'statement_id'), 1);
      основания.push(словарь([['утверждение', pget(e, 'statement')], ['цитата', pget(e, 'quote')],
        ['источник', или(источники.get(pget(e, 'source_id')), 'название источника в базе не найдено')],
        ['где', pget(e, 'locator')], ['утверждено', peq(pget(e, 'status'), 'approved')]]));
    }
  }
  const [срок, характер] = срок_словами(pget(s, 'sla'));
  const б0 = pget(s, 'blocking');
  const блок = б0 === 'true' || б0 === 'false' ? б0 : peq(б0, true) ? 'true' : peq(б0, false) ? 'false' : 'unknown';
  return словарь([['этап_id', pget(s, 'id')], ['подразделение', имя_], ['что', или(pget(s, 'title'), 'согласование')],
    ['итог', pget(s, 'outcome')], ['вид', из(ВИДЫ_РЕШЕНИЯ, pget(s, 'decision_kind'), 'решение подразделения')],
    ['когда', КОГДА[корзина]], ['этап_процесса', pget(s, 'ppp_stage')], ['этап_словами', этап_словами(pget(s, 'ppp_stage'), сн)],
    ['блокирует', блок],
    ['пакет', piter(или(pget(s, 'artifacts_detail'), [])).filter((a) => slovar(a) && truth(pget(a, 'title'))).map((a) => a.title)],
    ['основания', основания], ['срок', срок], ['характер_срока', характер], ['условие', pget(s, 'entry_condition')],
    ['черновое', truth(pget(s, 'flag')) || !основания.length || !основания.every((о) => о['утверждено'])]]);
}

const РХ_НЕ_ЦИФРА = re.compile('\\D');

/** route.json (+ снимок) → итог для спецификации и дерева: пункты, порядок, «уточнить», «не нужно». */
function собрать_согласования(маршрут, сн) {
  const имена = new PyDict(piter(или(pget(или(сн, {}), 'partners'), [])).filter(slovar)
    .map((p) => [pget(p, 'partner_id'), pget(p, 'display_name')]));
  const поля = поля_базы(сн);
  const пробелы = new PyDict(piter(или(pget(или(сн, {}), 'gaps'), [])).filter(slovar).map((g) => [pget(g, 'id'), g]));
  let пункты = [];
  const уточнить = [];
  const не_нужны = [];
  let дальше = 0;
  for (const d of piter(или(pget(маршрут, 'decisions'), []))) {
    const имя_ = или(или(pget(d, 'display_name'), имена.get(pget(d, 'partner_id'))), 'подразделение');
    const реш = pget(d, 'decision');
    const этапы = или(pget(d, 'stages'), {});
    if (peq(реш, 'not_required')) { не_нужны.push(имя_); continue; }
    if (peq(реш, 'unsupported')) {
      уточнить.push(словарь([['подразделение', имя_], ['причина', 'в базе нет данных о согласованиях этого подразделения']]));
      continue;
    }
    const флаги = new PyDict();
    for (const к of json.orderedKeys(этапы)) {
      for (const s of piter(или(этапы[к], []))) if (slovar(s)) флаги.set(pget(s, 'id'), pget(s, 'flag'));
    }
    for (const корзина of ['required_now', 'before_target_gate']) {
      пункты = пункты.concat(piter(или(pget(этапы, корзина), [])).filter(slovar).map((s) => пункт_маршрута(s, имя_, корзина, сн)));
    }
    дальше += plen(или(pget(этапы, 'future_reference'), []));
    if (peq(реш, 'needs_triage')) {
      for (const t of piter(или(pget(d, 'triage'), []))) {
        // «основание не утверждено» у этапа маршрута — уже пометка «по черновой базе» на самом пункте
        if (truth(флаги.get(pget(t, 'target'))) && peq(pget(t, 'reason'), флаги.get(pget(t, 'target')))) continue;
        уточнить.push(словарь([['подразделение', имя_], ['причина', причина_словами(t, поля)]]));
      }
      if (строка_в(pget(или(pget(d, 'coverage'), {}), 'status'), ['needs_review', 'unsupported'])) {
        уточнить.push(словарь([['подразделение', имя_], ['причина', 'ответы подразделения ещё не проверены владельцем знаний']]));
      }
    }
    for (const gid of piter(или(pget(d, 'gaps'), []))) {
      const g = пробелы.get(gid);
      if (truth(g) && peq(pget(g, 'status', 'open'), 'open') && truth(pget(g, 'question'))) {
        уточнить.push(словарь([['подразделение', имя_], ['причина', g.question]]));
      }
    }
  }
  const порядок_когда = { 'сейчас': 0, 'до следующих ворот': 1 };
  пункты = psorted(пункты, (p) => [целое(РХ_НЕ_ЦИФРА.sub('', pstr(или(p['этап_процесса'], ''))) || 99),
    из(порядок_когда, p['когда'], 2), p['подразделение'], p['что']]);
  пункты.forEach((p, i) => { p['id'] = 'SOGL-' + (i + 1); });
  const ид = new PyDict(пункты.map((p) => [p['этап_id'], p['id']]));
  const порядок = piter(или(pget(или(сн, {}), 'dependencies'), [])).filter((x) => slovar(x) &&
    ид.has(pget(x, 'from_stage')) && ид.has(pget(x, 'to_stage')) &&
    строка_в(pget(x, 'relation'), ['finish_before_start', 'information_required', 'parallel_allowed']))
    .map((x) => словарь([['до', ид.get(x.from_stage)], ['после', ид.get(x.to_stage)], ['связь', pget(x, 'relation')],
      ['подтверждено', truth(pget(x, 'confirmed'))]]));
  const видел = new Set();
  const уточнить_ = [];
  for (const u of уточнить) {
    const ключ = JSON.stringify([pstr(u['подразделение']), pstr(u['причина'])]);
    if (!видел.has(ключ)) { видел.add(ключ); уточнить_.push(u); }
  }
  return словарь([['дата', pget(маршрут, 'as_of')], ['статус', pget(маршрут, 'route_status')],
    ['причина', pget(маршрут, 'reason')], ['маршрут', pget(маршрут, 'route_hash')], ['пункты', пункты],
    ['порядок', порядок], ['порядок_подтверждён', порядок.length > 0 && порядок.every((x) => x['подтверждено'])],
    ['уточнить', уточнить_], ['не_нужны', не_нужны], ['дальше', дальше],
    ['черновая', пункты.some((p) => p['черновое'])]]);
}

function сводка_людям(и, изменения = '') {
  let стр = [];
  if (peq(pget(и, 'статус'), 'insufficient_context')) {
    стр.push('Требования согласований пока не рассчитать: ' + pstr(или(pget(и, 'причина'), 'не хватает описания')) + '.');
  } else if (!pg(и, 'пункты').length && !pg(и, 'уточнить').length) {
    стр.push('По базе согласований этому изменению согласования не нужны — так и записал в спецификацию.');
  } else {
    const у = new PyDict();
    for (const p of и['пункты']) у.set(p['подразделение'], у.get(p['подразделение'], 0) + 1);
    стр.push('Требования согласований записал в спецификацию отдельным разделом.');
    if (и['пункты'].length) {
      стр.push('Согласовать — ' + и['пункты'].length + ': ' + у.items().map(([к, n]) => pstr(к) + ' — ' + n).join(', ') +
        '; держат следующий этап — ' + и['пункты'].filter((p) => p['блокирует'] === 'true').length + '.');
    }
    if (и['уточнить'].length) {
      стр.push('Уточнить — ' + и['уточнить'].length + ': ' + psorted([...new Set(и['уточнить'].map((u) => u['подразделение']))])
        .map(pstr).join(', ') + '.');
    }
    if (truth(pget(и, 'черновая'))) {
      стр.push('Это предварительный маршрут по черновой базе: часть оснований ещё не утверждена владельцами, такие ' +
        'пункты помечены «' + ЧЕРНОВАЯ + '». Это не согласование и не разрешение на запуск.');
    } else {
      стр.push('Это предварительный маршрут, а не согласование и не разрешение на запуск.');
    }
  }
  if (изменения) стр = стр.concat(['', изменения]);
  return стр.join('\n');
}

/** Ответ `route diff` навыка → что добавилось и ушло, словами. */
function разница_словами(р, имена) {
  const кто = (pid) => pstr(или(имена.get(pid), 'подразделение'));
  const стр = [];
  const список = (k) => piter(pget(р, k));
  if (truth(pget(р, 'added_stages'))) {
    стр.push('Добавилось: ' + список('added_stages').map((x) => '«' + pstr(pget(x, 'title')) + '» — ' + кто(pget(x, 'partner'))).join('; ') + '.');
  }
  if (truth(pget(р, 'removed_stages'))) {
    стр.push('Ушло: ' + список('removed_stages').map((x) => '«' + pstr(pget(x, 'title')) + '» — ' + кто(pget(x, 'partner'))).join('; ') + '.');
  }
  if (truth(pget(р, 'moved_stages'))) {
    стр.push('Сдвинулось: ' + список('moved_stages').map((x) => 'было «' + pstr(из(КОГДА, pget(x, 'from'), pget(x, 'from'))) +
      '», стало «' + pstr(из(КОГДА, pget(x, 'to'), pget(x, 'to'))) + '»').join('; ') + '.');
  }
  if (truth(pget(р, 'decision_changes'))) {
    стр.push('Решения подразделений: ' + список('decision_changes').map((x) => кто(pget(x, 'partner')) + ' — было «' +
      pstr(РЕШЕНИЯ_СЛОВАМИ.has(pget(x, 'before')) ? РЕШЕНИЯ_СЛОВАМИ.get(pget(x, 'before')) : pget(x, 'before')) + '», стало «' +
      pstr(РЕШЕНИЯ_СЛОВАМИ.has(pget(x, 'after')) ? РЕШЕНИЯ_СЛОВАМИ.get(pget(x, 'after')) : pget(x, 'after')) + '»').join('; ') + '.');
  }
  return стр.length ? 'С прошлого раза в согласованиях изменилось. ' + стр.join(' ')
    : 'С прошлого раза требования согласований не изменились.';
}

/** Маршрут по подтверждённому профилю → итог, раздел спецификации, что изменилось. Текст человеку. */
function построить(change, м, сн) {
  const профиль_ = файл_согл(change, 'профиль.json');
  const куда = ospath.join(папка_согласований(change), 'маршрут');
  вызвать(м, 'route', 'build', '--profile', профиль_, ...арг_снимка(м), '--out-dir', куда, '--no-contacts');
  const маршрут_ = прочитать_json(ospath.join(куда, 'route.json'));
  const и = собрать_согласования(маршрут_, сн);
  const имена = new PyDict(piter(или(pget(или(сн, {}), 'partners'), [])).filter(slovar)
    .map((p) => [pget(p, 'partner_id'), pget(p, 'display_name')]));
  for (const d of piter(или(pget(маршрут_, 'decisions'), []))) имена.set(pget(d, 'partner_id'), pget(d, 'display_name'));
  const прежний = файл_согл(change, 'профиль-прежний.json');
  let изменения = '';
  if (ospath.isfile(прежний) && хэш_профиля(прочитать_json(прежний)) !== хэш_профиля(прочитать_json(профиль_))) {
    изменения = разница_словами(вызвать(м, 'route', 'diff', '--profile', профиль_, '--old-profile', прежний,
      ...арг_снимка(м)), имена);
  }
  записать_json(файл_согл(change, 'итог.json'), и);
  fs.copyFileSync(профиль_, прежний);
  if (ospath.isfile(файл_согл(change, 'пропуск.json'))) удалить(файл_согл(change, 'пропуск.json'));
  вписать_раздел(change, раздел_спецификации(и));
  return сводка_людям(и, изменения);
}

const ЗАТЕМ_ДЕРЕВО = 'Дальше — дерево задач, если человек просил задачи: согласования программа сама поставит в дерево ' +
  '(%s tree <decomposition.json>); если не просил — спроси, раскладывать ли спецификацию на задачи. Если дерево уже ' +
  'было подтверждено — спецификация изменилась, программа спросит о нём заново.';
const затем_дерево = () => ЗАТЕМ_ДЕРЕВО.replace('%s', команда());

/** Навык не ответил: человеку — словами, модели — подробность; шаг отложен, дерево и постановка идут без него. */
function сбой_маршрутизатора(change, e) {
  записать_json(файл_согл(change, 'пропуск.json'), словарь([['причина', 'сбой'], ['код', e.код], ['дата', дата()]]));
  const почему = e.код === 4 ? 'база согласований не найдена' : e.код === 2 ? 'база согласований не приняла описание ' +
    'изменения' : 'программа согласований не ответила';
  return ответ(10, 'ROUTERFAIL', скажи('Требования согласований сейчас получить не удалось: ' + почему + '. ' +
    'Спецификацию и задачи это не задерживает — продолжаем без них; когда база будет доступна, раздел можно добавить.',
  'Подробность для того, кто ставил набор (человеку не пересказывай): код ' + e.код + ' — ' + e.подробно + '. ' +
    затем_дерево()));
}

const РХ_ДА_ПРОФИЛЬ = re.compile('^(?:да|верно|все верно|все так|так|подтверждаю|согласен|согласна)' +
  '(?:\\s+(?:да|верно|все|так|подтверждаю))*$');
const РХ_НЕ_НУЖНО = re.compile('(?<![\\w])не нужн\\w*(?![\\w])');

/** Слова человека на описание изменения → да | потом | правка | нет_да. «Да», «верно» — согласие. */
function ответ_на_профиль(слова) {
  const т = str.strip(pstr(или(слова, '')));
  const голые = РХ_ЧАСТИ.split(т).filter((x) => str.strip(x)).map(голо);
  const да = !т.includes('?') && голые.some((x) => РХ_ДА_ПРОФИЛЬ.match(x)) &&
    !голые.some((x) => !РХ_ДА_ПРОФИЛЬ.match(x) && РХ_ОГОВОРКА.match(x));
  if (да) return 'да';
  if (РХ_ПОТОМ.search(голо(т)) || РХ_НЕ_НУЖНО.search(голо(т))) return 'потом';
  return РХ_ПРАВКА.search(голо(т)) ? 'правка' : 'нет_да';
}

/** Ответы человека — в профиль самим навыком (profile apply): через временный файл вне рабочей папки. */
function применить_ответы(м, профиль_, ответы) {
  const врем = fs.mkdtempSync(path.join(os.tmpdir(), 'specgate-'));
  try {
    const ф = ospath.join(врем, 'answers.json');
    записать_json(ф, ответы);
    вызвать(м, 'profile', 'apply', '--profile', профиль_, '--answers', ф, ...арг_снимка(м));
  } finally {
    try { fs.rmSync(врем, { recursive: true, force: true }); } catch (e) { /* ignore_errors=True */ }
  }
}

function маршрут_ответы(change, м, сн, профиль_, ответы) {
  if (!slovar(ответы)) throw new Отказ(10, 'BADJSON', 'ответы — объект {"поле": "да | нет | не знаю | вариант"}');
  const п = прочитать_json(профиль_);
  const ключи = json.orderedKeys(ответы);
  const верх = словарь(ключи.filter((k) => est(ВЕРХ_ПРОФИЛЯ, k)).map((k) => [ВЕРХ_ПРОФИЛЯ[k], ответы[k]]));
  const поля = словарь(ключи.filter((k) => !est(ВЕРХ_ПРОФИЛЯ, k)).map((k) => [k, ответы[k]]));
  const учёт = или(прочитать_если_есть(файл_согл(change, 'вопросы.json')), {});
  const известные = new PyDict();
  for (const k of поля_базы(сн).keys()) известные.set(k, 1);
  for (const k of piter(или(pget(п, 'fields'), {}))) известные.set(k, 1);
  for (const k of piter(или(pget(учёт, 'спрошено'), []))) известные.set(k, 1);
  const чужие = json.orderedKeys(поля).filter((k) => !известные.has(k));
  if (чужие.length) {
    throw new Отказ(10, 'FIELDS', 'таких вопросов не было: ' + чужие.join(', ') + '. Ответы — только по полям вопросов ' +
      'программы; ничего не записано.');
  }
  for (const k of json.orderedKeys(поля)) {
    const v = поля[k];
    if (!(typeof v === 'string' || typeof v === 'boolean' || Array.isArray(v)) && !(slovar(v) && est(v, 'state'))) {
      throw new Отказ(10, 'BADJSON', k + ': ответ — «да», «нет», «не знаю», вариант или список');
    }
  }
  const есть_верх = json.orderedKeys(верх).length > 0;
  if (есть_верх) {
    let порядок = json.orderedKeys(п);
    for (const [k, старое] of [['stage', 'ppp_stage'], ['event', 'target_event']]) {
      if (est(верх, k) && est(п, старое)) { delete п[старое]; порядок = порядок.filter((x) => x !== старое); }
    }
    for (const k of json.orderedKeys(верх)) { if (!порядок.includes(k)) порядок.push(k); п[k] = верх[k]; }
    json.setOrder(п, порядок);
    const проверка = копия(п);
    проверка.fields = {};
    const ош = проверить_профиль(проверка, сн);
    if (ош.length) throw new Отказ(10, 'PROFILE', 'ответы не прошли проверку, ничего не записано:\n- ' + ош.join('\n- '));
    записать_json(профиль_, п);
  }
  if (json.orderedKeys(поля).length) {
    try {
      применить_ответы(м, профиль_, поля);
    } catch (e) {
      if (e instanceof СбойМаршрутизатора && e.код === 2) {
        throw new Отказ(10, 'ANSWERS', 'навык не принял ответы по полям: ' + e.подробно + '. ' + (есть_верх ? 'Ответы об ' +
          'этапе, событии, виде изменения и для кого — уже записаны, их не переспрашивай. ' : 'Ничего не записано. ') +
          'Поправь значения (варианты — из вопроса) и передай снова только их.');
      }
      throw e;
    }
  }
  if (ospath.isfile(файл_согл(change, 'подтверждение.json'))) удалить(файл_согл(change, 'подтверждение.json'));
  return спросить_по_профилю(change, м, сн);
}

function маршрут_согласие(change, м, сн, профиль_, слова) {
  if (РХ_НЕ_ЕГО.search(слова)) {
    throw new Отказ(10, 'NOTHIS', 'в ответе — пересказ о человеке («' + срезом(слова, 80) + '»), а не его слова. Передай ' +
      'его ответ дословно.');
  }
  const п = прочитать_json(профиль_);
  const учёт = или(прочитать_если_есть(файл_согл(change, 'вопросы.json')), {});
  const исход = ответ_на_профиль(слова);
  if (исход === 'потом') {
    записать_json(файл_согл(change, 'пропуск.json'), словарь([['причина', 'человек отложил'], ['дата', дата()]]));
    return ответ(0, 'LATER', скажи('Хорошо, требования согласований пока не добавляю. Спецификация и задачи — без них; ' +
      'когда решите, скажите, и я их добавлю.', затем_дерево()));
  }
  if (!peq(pget(учёт, 'профиль_спрошен'), хэш_профиля(п))) return спросить_по_профилю(change, м, сн);
  if (исход === 'правка') {
    return ответ(0, 'FIX', работа('человек не подтвердил описание, его слова: «' + срезом(слова, 300) + '». Если он ' +
      'назвал правку — переведи её в ответы: ' + вызов_route('answers', change) + ' (программа покажет описание снова); ' +
      'если не назвал — спроси его одним вопросом, что поправить. Маршрут не строится.'));
  }
  if (исход === 'нет_да') {
    return ответ(0, 'ASK', спроси('Ваш ответ «' + срезом(слова, 80) + '» — не «да», поэтому требования согласований пока ' +
      'не строю. ' + вопрос_профиля(п, сн, pget(учёт, 'тексты')), затем_профиль(change)));
  }
  // «да» на показанное описание: то, что понято из текста, человек подтвердил — его словами, через навык
  const ff = или(pget(п, 'fields'), {});
  const из_текста = словарь(json.orderedKeys(ff).filter((k) => slovar(ff[k]) && !peq(pget(ff[k], 'provenance'), 'user_explicit') &&
    !peq(pget(ff[k], 'state'), 'unknown')).map((k) => [k, словарь([['state', pget(ff[k], 'state')], ['value', pget(ff[k], 'value')]])]));
  if (json.orderedKeys(из_текста).length) применить_ответы(м, профиль_, из_текста);
  записать_json(файл_согл(change, 'подтверждение.json'), словарь([['хэш', хэш_профиля(прочитать_json(профиль_))],
    ['слова', срезом(слова, 300)], ['дата', дата()]]));
  return ответ(0, 'OK', скажи(построить(change, м, сн), затем_дерево()));
}

const один_минус = (a) => a.length === 1 && a[0] === '-';

function команда_route(арг) {
  if (арг.length < 2 || !['profile', 'answers', 'confirm', 'build'].includes(арг[0]) || !CHANGE_ID.match(арг[1])) {
    throw new Отказ(11, 'USAGE', 'route profile|answers|confirm|build <change-id> …: profile <change-id> - (черновик ' +
      'JSON со стандартного ввода), answers <change-id> - (ответы человека JSON), confirm <change-id> words=- (его ' +
      'слова), build <change-id>');
  }
  const [что, change] = арг;
  const м = маршрутизатор();
  if (!м) {
    return ответ(0, 'SKIP', работа('требования согласований в настройках не подключены — шаг пропусти и человеку о нём ' +
      'не говори.'));
  }
  if (!файлы_спеки(change).length) {
    return ответ(10, 'NOSPEC', работа('требования согласований пишутся в спецификацию, а её для «' + change + '» ещё нет. ' +
      'Сначала запиши спецификацию: ' + вызов_spec(change) + '.'));
  }
  const сн = снимок_базы(м);
  const профиль_ = файл_согл(change, 'профиль.json');
  const из_json = (что_, текст, слово_ошибки) => {
    try {
      return json.loads(текст, { floats: 'tag', polnyy: true });
    } catch (e) {
      if (e && e.pyType === 'JSONDecodeError') throw new Отказ(10, 'BADJSON', слово_ошибки + ' — не JSON: ' + e.message + '. Ничего не записано.');
      throw e;
    }
  };
  try {
    if (что === 'profile') {
      if (!один_минус(арг.slice(2))) throw new Отказ(11, 'USAGE', 'черновик — через стандартный ввод: ' + вызов_route('profile', change));
      const черновик = из_json(что, прочитать_ввод('черновик профиля', вызов_route('profile', change)), 'черновик профиля');
      const ош = проверить_профиль(черновик, сн);
      if (ош.length) {
        return ответ(10, 'PROFILE', работа('черновик профиля не прошёл проверку, ничего не записано:\n- ' + ош.join('\n- ') +
          '\n\nИсправь и передай снова: ' + вызов_route('profile', change) + '.'));
      }
      const прежний = или(прочитать_если_есть(профиль_), {});
      const поля = копия(или(pget(черновик, 'fields'), {}));
      const было = или(pget(прежний, 'fields'), {});
      for (const k of piter(было)) {
        const v = было[k];
        if (!est(поля, k) && slovar(v) && peq(pget(v, 'provenance'), 'user_explicit')) {
          поля[k] = v;
          json.setOrder(поля, json.orderedKeys(поля));
        }
      }
      черновик['fields'] = поля;
      записать_json(профиль_, черновик);
      for (const ф of ['подтверждение.json', 'пропуск.json']) {
        if (ospath.isfile(файл_согл(change, ф))) удалить(файл_согл(change, ф));
      }
      return спросить_по_профилю(change, м, сн);
    }
    if (!ospath.isfile(профиль_)) {
      return ответ(10, 'NOPROFILE', работа('черновика описания изменения ещё нет. ' + как_начать_согласования(change)));
    }
    if (что === 'answers') {
      if (!один_минус(арг.slice(2))) throw new Отказ(11, 'USAGE', 'ответы — через стандартный ввод: ' + вызов_route('answers', change));
      const ответы = из_json(что, прочитать_ввод('ответы человека', вызов_route('answers', change)), 'ответы');
      return маршрут_ответы(change, м, сн, профиль_, ответы);
    }
    if (что === 'confirm') {
      if (!(арг.length === 3 && арг[2] === 'words=-')) {
        throw new Отказ(11, 'USAGE', 'ответ человека — дословно через стандартный ввод: ' + вызов_route('confirm', change));
      }
      const слова = str.strip(прочитать_ввод('ответ человека', вызов_route('confirm', change)));
      return маршрут_согласие(change, м, сн, профиль_, слова);
    }
    // build: пересчёт по подтверждённому описанию (например, база обновилась)
    const з = прочитать_если_есть(файл_согл(change, 'подтверждение.json'));
    if (!truth(з) || !peq(pget(з, 'хэш'), хэш_профиля(прочитать_json(профиль_)))) {
      return ответ(10, 'NOTCONFIRMED', работа('описание изменения человек не подтвердил (или оно изменилось после его ' +
        '«да») — маршрут не строится. Покажи описание снова: ' + вызов_route('answers', change) + ' с пустым объектом {}; ' +
        'его ответ — ' + вызов_route('confirm', change) + '.'));
    }
    return ответ(0, 'OK', скажи(построить(change, м, сн), затем_дерево()));
  } catch (e) {
    if (e instanceof СбойМаршрутизатора) return сбой_маршрутизатора(change, e);
    throw e;
  }
}

Object.assign(SG, {
  ПОЛЯ_ПРОФИЛЯ, ТИПЫ_ИЗМЕНЕНИЯ, АУДИТОРИИ, ЭТАПЫ_ПРОЦЕССА, СОБЫТИЯ, СОСТОЯНИЯ_ПОЛЯ, ТИПЫ_ПОЛЯ, ИЗ_ТЕКСТА, ВЕРХ_ПРОФИЛЯ,
  ВИДЫ_РЕШЕНИЯ, КОГДА, ХАРАКТЕР_СРОКА, РЕШЕНИЯ_СЛОВАМИ, ВОПРОСЫ_ВЕРХА, СбойМаршрутизатора, python_put, арг_снимка, вызвать,
  папка_согласований, файл_согл, записать_json, хэш_профиля, этап_словами, проверить_профиль, значение_словами,
  подпись_поля, профиль_словами, вопрос_профиля, затем_профиль, спросить_по_профилю, причина_словами, срок_словами,
  пункт_маршрута, собрать_согласования, сводка_людям, разница_словами, построить, ЗАТЕМ_ДЕРЕВО, сбой_маршрутизатора,
  ответ_на_профиль, применить_ответы, маршрут_ответы, маршрут_согласие, команда_route,
});

// ================================================================ запуск (последним: части выше — константы и функции)

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));  // код выхода = код в строке SG (0.6)
}
