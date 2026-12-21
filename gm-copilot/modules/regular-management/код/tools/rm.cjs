'use strict';
// Регулярный менеджмент на JS — перенос rm.py (эталон — он, рядом): реестр договорённостей и метрики команды. Ведёт
// код, а не модель: номера, история, контрольные точки, накопление значений метрик и срез на дату. Node 18+, CommonJS,
// без пакетов; в сеть не ходит. Команды, коды ответа (строка `RM <код> <слово> <файл>`, код выхода — тот же), тексты и
// файлы — те же, что у rm.py (описание — в его шапке).
//
// Запуск в GM Copilot: {{node}} "{{tools}}/run.cjs" regular-management tools/rm.cjs <команда> <аргументы>.
// Числа — общий разбор набора razbor.cjs (копия gm-copilot/razbor).
//
// Как JS держит поведение Python: записи читаются sovm.json.loads с порядком ключей и PyFloat для чисел с точкой,
// поэтому договорённости.json ложится тем же порядком и с «1.0»; str(), repr(), == и истинность значений JSON — как у
// Python (strPy, reprPy, ravno, T ниже); «%.6g» — fmtG (в sovm его нет); ошибки ОС и JSON — фразами Python.
// Чем отличается от Python: текст сбоя (код 14) — «тип: текст» ошибки JS, если ошибка — не Python-образца; место ошибки
// JSON — в единицах UTF-16 (у Python — в знаках): разойдётся, только если до ошибки есть знак вне BMP.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function najtiSovm() {
  let d = __dirname;
  for (;;) {
    for (const k of [['sovm'], ['backlog', 'tools', 'sovm'], ['js', 'sovm'], ['tools', 'sovm']]) {
      const p = path.join(d, ...k, 'sovm.cjs');
      if (fs.existsSync(p)) return p;
    }
    const v = path.dirname(d);
    if (v === d) throw new Error('rm.cjs: не найден модуль совместимости sovm (sovm/sovm.cjs)');
    d = v;
  }
}
const sovm = require(najtiSovm());
const { re, str: S, dt, ospath, json, csv, pyPercent, pyPrint, pyRepr, PyError, PyFloat, floatRepr } = sovm;
const Z = require(path.join(__dirname, 'razbor.cjs'));  // числа — общий разбор набора

const E = module.exports;

// ---------------------------------------------------------------- как у Python: значения JSON

const isDict = (x) => x !== null && typeof x === 'object' && !Array.isArray(x) && !(x instanceof PyFloat)
  && (Object.getPrototypeOf(x) === Object.prototype || Object.getPrototypeOf(x) === null);
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const kluchi = (o) => json.orderedKeys(o);
const isNum = (x) => typeof x === 'number' || typeof x === 'bigint' || typeof x === 'boolean' || x instanceof PyFloat;
const N = (x) => (x instanceof PyFloat ? x.v : typeof x === 'boolean' ? (x ? 1 : 0) : Number(x));

/** Истинность Python. */
function T(x) {
  if (x === null || x === undefined || x === false) return false;
  if (typeof x === 'number') return x !== 0;
  if (x instanceof PyFloat) return x.v !== 0;
  if (typeof x === 'bigint') return x !== 0n;
  if (typeof x === 'string' || Array.isArray(x)) return x.length > 0;
  if (isDict(x)) return kluchi(x).length > 0;
  return true;
}
const or = (a, b) => (T(a) ? a : b);

/** repr() Python значения JSON. */
function reprPy(v) {
  if (v === null || v === undefined) return 'None';
  if (v === true) return 'True';
  if (v === false) return 'False';
  if (typeof v === 'string') return pyRepr(v);
  if (v instanceof PyFloat) return floatRepr(v.v);
  if (typeof v === 'bigint') return v.toString();
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : floatRepr(v);
  if (Array.isArray(v)) return '[' + v.map(reprPy).join(', ') + ']';
  if (isDict(v)) return '{' + kluchi(v).map((k) => pyRepr(k) + ': ' + reprPy(v[k])).join(', ') + '}';
  return String(v);
}
/** str() Python значения JSON. */
const strPy = (v) => (typeof v === 'string' ? v : reprPy(v));

/** type(x).__name__ */
function tipPy(x) {
  if (x === null || x === undefined) return 'NoneType';
  if (typeof x === 'boolean') return 'bool';
  if (typeof x === 'string') return 'str';
  if (x instanceof PyFloat) return 'float';
  if (typeof x === 'number') return Number.isInteger(x) ? 'int' : 'float';
  if (typeof x === 'bigint') return 'int';
  if (Array.isArray(x)) return 'list';
  return 'dict';
}

/** a == b Python для значений JSON. */
function ravno(a, b) {
  if (isNum(a) && isNum(b)) {
    if (typeof a === 'bigint' && typeof b === 'bigint') return a === b;
    return N(a) === N(b);
  }
  if (a === null || b === null || a === undefined || b === undefined) return (a === null || a === undefined) && (b === null || b === undefined);
  if (typeof a === 'string' || typeof b === 'string') return a === b;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => ravno(x, b[i]));
  if (isDict(a) && isDict(b)) {
    const ka = kluchi(a), kb = kluchi(b);
    return ka.length === kb.length && ka.every((k) => own(b, k) && ravno(a[k], b[k]));
  }
  return false;
}
const vIn = (x, sp) => sp.some((y) => ravno(x, y));

/** d.get(k) для словаря Python; не словарь — AttributeError, как у Python. */
function g(d, k, def = null) {
  if (!isDict(d)) throw new PyError('AttributeError', "'" + tipPy(d) + "' object has no attribute 'get'");
  return own(d, k) ? d[k] : def;
}
/** d[k] с KeyError, как у Python. */
function I(d, k) {
  if (Array.isArray(d)) {
    if (typeof k !== 'number') throw new PyError('TypeError', 'list indices must be integers or slices, not ' + tipPy(k));
    const i = k < 0 ? d.length + k : k;
    if (i < 0 || i >= d.length) throw new PyError('IndexError', 'list index out of range');
    return d[i];
  }
  if (!isDict(d)) throw new PyError('TypeError', "'" + tipPy(d) + "' object is not subscriptable");
  if (!own(d, k)) throw new PyError('KeyError', pyRepr(k));
  return d[k];
}

/** Сравнение строк, как у Python (по кодовым точкам); не строки — TypeError. */
function cmpS(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') {
    throw new PyError('TypeError', "'<' not supported between instances of '" + tipPy(a) + "' and '" + tipPy(b) + "'");
  }
  return json.cmpCodepoints(a, b);
}

/** str.splitlines() Python */
function splitlines(s) {
  const out = s.split(/\r\n|[\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/u);
  if (out.length && out[out.length - 1] === '') out.pop();
  return out;
}

const srez = (s, a, b) => Array.from(s).slice(a, b).join('');
const dlina = (s) => Array.from(s).length;

/** '%.6g' % x — точное десятичное значение float, округление к чётному, как у Python. */
function fmtG(x, p = 6) {
  x = N(x);
  if (Number.isNaN(x)) return 'nan';
  if (!Number.isFinite(x)) return x < 0 ? '-inf' : 'inf';
  if (p === 0) p = 1;
  const minus = x < 0 || Object.is(x, -0) ? '-' : '';
  if (x === 0) return minus + '0';
  const dv = new DataView(new ArrayBuffer(8));
  dv.setFloat64(0, Math.abs(x));
  const hi = dv.getUint32(0), lo = dv.getUint32(4);
  const ex = (hi >>> 20) & 0x7ff;
  let mant = (BigInt(hi & 0xfffff) << 32n) | BigInt(lo);
  let e;
  if (ex === 0) e = -1074; else { mant |= 1n << 52n; e = ex - 1075; }
  let s, exp10;
  if (e >= 0) { s = (mant << BigInt(e)).toString(); exp10 = s.length - 1; }
  else { s = (mant * 5n ** BigInt(-e)).toString(); exp10 = s.length - 1 + e; }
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
    const t = exp10 >= 0 ? golova.slice(0, exp10 + 1) + '.' + golova.slice(exp10 + 1)
      : '0.' + '0'.repeat(-exp10 - 1) + golova;
    return minus + ubrat(t);
  }
  return minus + ubrat(golova[0] + '.' + golova.slice(1)) + 'e' + (exp10 < 0 ? '-' : '+')
    + String(Math.abs(exp10)).padStart(2, '0');
}

/** int() Python для \d+: цифры Юникода — их значения. */
function intPy(s) {
  let n = 0;
  for (const ch of s) {
    let c = ch.codePointAt(0), k = 0;
    while (/\p{Nd}/u.test(String.fromCodePoint(c - 1)) && k < 100) { c -= 1; k += 1; }
    n = n * 10 + (k % 10);
  }
  return n;
}

// ---------------------------------------------------------------- ошибки ОС, UTF-8 и JSON — фразами Python

const WIN = process.platform === 'win32';
const ERRNO = { EPERM: [1, 'Operation not permitted'], ENOENT: [2, 'No such file or directory'],
  EACCES: [13, 'Permission denied'], EEXIST: [17, 'File exists'], ENOTDIR: [20, 'Not a directory'],
  EISDIR: [21, 'Is a directory'], EINVAL: [22, 'Invalid argument'] };
const kodOs = (e) => (e.code === 'EISDIR' && WIN ? 'EACCES' : e.code);
const oshibkaOs = (e) => !!e && typeof e.code === 'string' && typeof e.syscall === 'string';
function imyaOs(e) {
  const k = kodOs(e);
  if (k === 'ENOENT') return 'FileNotFoundError';
  if (k === 'EACCES' || k === 'EPERM') return 'PermissionError';
  if (k === 'EISDIR') return 'IsADirectoryError';
  if (k === 'ENOTDIR') return 'NotADirectoryError';
  if (k === 'EEXIST') return 'FileExistsError';
  return 'OSError';
}
/** e.strerror Python */
const strerror = (e) => (ERRNO[kodOs(e)] ? ERRNO[kodOs(e)][1] : String(e.message));
/** str(OSError) Python: «[Errno N] текст: 'путь'» */
function strOs(e) {
  const z = ERRNO[kodOs(e)];
  if (!z) return String(e.message);
  return '[Errno ' + z[0] + '] ' + z[1] + (typeof e.path === 'string' ? ': ' + pyRepr(e.path) : '');
}
function sPutem(e, put) {
  if (oshibkaOs(e)) e.path = put;
  return e;
}

/** bytes.decode('utf-8') строго: ошибка — UnicodeDecodeError с фразой Python (правило — как datalib/obshchee.cjs). */
function utf8Strogo(b) {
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
        if (!(j === 1 ? x >= lo && x <= hi : cont(x))) { prichina = 'invalid continuation byte'; break; }
        ok++;
      }
      if (ok === n) { i += n + 1; continue; }
      dl = ok + 1;
    }
    const t = dl === 1
      ? pyPercent("'utf-8' codec can't decode byte 0x%s in position %d: %s", [c.toString(16).padStart(2, '0'), i, prichina])
      : pyPercent("'utf-8' codec can't decode bytes in position %d-%d: %s", [i, i + dl - 1, prichina]);
    throw new PyError('UnicodeDecodeError', t);
  }
}

/** Байты файла: ошибка ОС — с путём, как его назвал Python. */
function bayty(put) {
  try {
    return fs.readFileSync(put);
  } catch (e) {
    throw sPutem(e, put);
  }
}
const bezBom = (b) => (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf ? b.subarray(3) : b);
/** open(put, encoding=…).read(): sig — снять BOM; newline=None — концы строк в \n. */
function chitatTekst(put, { sig = true, universal = true } = {}) {
  let b = bayty(put);
  if (sig) b = bezBom(b);
  const t = utf8Strogo(b);
  return universal ? t.replace(/\r\n?/g, '\n') : t;
}

/** Фраза ошибки json.loads Python из ошибки sovm (правило — как datalib/obshchee.cjs). */
function jsonOshibka(e, t) {
  const m = /^([\s\S]*): char (\d+)$/.exec(e.message || '');
  if (!m) return e.message;
  let pos = Number(m[2]);
  let msg = m[1];
  if (msg === 'Unterminated string starting at' || msg === 'Invalid control character at') {
    // sovm даёт место кавычки незакрытой строки (как Python) — поиск управляющего знака идёт со знака после неё
    let k = msg === 'Unterminated string starting at' ? pos + 1 : pos;
    while (k < t.length && t[k] !== '"' && !/[\x00-\x1f]/.test(t[k])) k += t[k] === '\\' ? 2 : 1;
    if (k < t.length && /[\x00-\x1f]/.test(t[k])) {
      msg = 'Invalid control character at';
      pos = k;
    }
  }
  const zakr = /^[ \t\n\r]*/.exec(t.slice(pos))[0].length + pos;
  const pered = t.slice(0, pos).replace(/[ \t\n\r]*$/, '');
  if ((msg === 'Expecting property name enclosed in double quotes' && t[zakr] === '}' && pered.endsWith(',')) ||
      (msg === 'Expecting value' && t[zakr] === ']' && pered.endsWith(','))) {
    msg = 'Illegal trailing comma before end of ' + (t[zakr] === '}' ? 'object' : 'array');
    pos = pered.length - 1;
  }
  const do_ = t.slice(0, pos);
  return msg + ': line ' + do_.split('\n').length + ' column ' + (pos - do_.lastIndexOf('\n')) + ' (char ' + pos + ')';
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
const jeValue = (e) => e instanceof PyError && (e.pyType === 'JSONDecodeError' || e.pyType === 'UnicodeDecodeError'
  || e.pyType === 'ValueError');

// ---------------------------------------------------------------- постоянные

const ВЕРСИЯ = '1.10';
const БАЗА = 'База-знаний-продукта';
const ПАПКА_МОДА = ospath.join(БАЗА, '_Моды', 'regular-management');
const ЗАПАСНАЯ_ПАПКА = '.regular-management';
const _ZDES = ospath.dirname(ospath.abspath(__filename));
const ПРИВЯЗКИ = ospath.join(ospath.dirname(ospath.dirname(_ZDES)), 'ПРИВЯЗКИ.json');

const ДАННЫЕ = 'договорённости.json', РЕЕСТР = 'Реестр-договорённостей.md', МЕТРИКИ = 'Метрики.csv';
const СОСТОЯНИЯ = ['открыто', 'частично выполнено', 'выполнено', 'отменено по согласию'];
const ОТКРЫТЫЕ = ['открыто', 'частично выполнено'];
const НЕ_УКАЗАН = 'не указан';
const КОЛОНКИ_МЕТРИК = ['Дата', '№', 'Метрика', 'Значение', 'Источник', 'Записано'];
// поля записи: что можно завести и что можно изменить (со словами человека или из источника)
const ПОЛЯ_ТЕКСТ = ['результат', 'критерий', 'кто', 'кому', 'основание', 'метрика', 'откуда_значения'];
const ПОЛЯ_ИЗМЕНЯЕМЫЕ = ['результат', 'критерий', 'кто', 'кому', 'срок', 'состояние', 'метрика', 'откуда_значения'];
const ДАТА_ISO = re.compile('^\\d{4}-\\d{2}-\\d{2}$');
// «метрика не названа» словами — то же, что пустое поле: срез выносит договорённость в вопросы (экзамен 6.3)
const ЗАГЛУШКИ = re.compile('^(?:не\\s+назван[аыо]?|не\\s+указан[аыо]?|не\\s+известн[аыо]?|нет|неизвестно|[-—–?]+)$', re.I);
const ВПЕРЁД_ДНЕЙ = 7;

class Отказ extends Error {
  constructor(код, слово, текст = '') {
    super(текст);
    this.name = 'Отказ';
    this.код = код; this.слово = слово; this.текст = текст;
  }
}

/** os.path.relpath Python: на Windows путь на другом диске — ValueError. */
function relpath(p, start) {
  if (WIN) {
    const d1 = ospath.splitroot(ospath.abspath(p))[0], d2 = ospath.splitroot(ospath.abspath(start))[0];
    if (S.lower(d1) !== S.lower(d2)) {
      throw new PyError('ValueError', 'path is on mount ' + pyRepr(d1) + ', start on mount ' + pyRepr(d2));
    }
  }
  return ospath.relpath(p, start);
}

/** Путь для ответа — от рабочей папки, без пути на компьютере; вне рабочей папки — как есть. */
function где(путь) {
  if (!путь || путь === '-') return путь;
  let rel;
  try {
    rel = relpath(ospath.abspath(путь), process.cwd());
  } catch (e) {
    if (e instanceof PyError && e.pyType === 'ValueError') return путь;  // другой диск
    throw e;
  }
  return rel.startsWith('..') ? путь : rel.split(ospath.SEP).join('/');
}

function ответ(код, слово, файл = '-') {
  pyPrint('RM ' + код + ' ' + слово + ' ' + где(файл));
  return код;
}

// ---------------------------------------------------------------- места

function папка_из_привязок(файл = ПРИВЯЗКИ) {
  let п;
  try {
    const д = jsonLoads(chitatTekst(файл, { sig: false }));
    п = g(or(g(д, 'пути'), {}), 'база-мода');
  } catch (e) {
    if (oshibkaOs(e) || jeValue(e) || (e instanceof PyError && e.pyType === 'AttributeError')) return null;
    throw e;
  }
  return T(п) && typeof п === 'string' && ospath.isdir(п) ? п : null;
}

/** Папка установленного набора (…/modules/regular-management/код/tools/rm.cjs → набор) или null. Набор узнаётся по
 *  метке установки — python.txt (правило — в rm.py). */
function папка_набора() {
  const мод = ospath.dirname(ospath.dirname(_ZDES));
  const модули = ospath.dirname(мод);
  const набор = ospath.dirname(модули);
  if (ospath.basename(модули) === 'modules' && ospath.isfile(ospath.join(набор, 'python.txt'))) return набор;
  return null;
}

function внутри(путь, папка) {
  const п = ospath.normcase(ospath.realpath(путь));
  const н = ospath.normcase(ospath.realpath(папка));
  return п === н || п.startsWith(н + ospath.SEP);
}

/** Рабочая папка — текущая. Реестр внутри набора никто не найдёт: работа там — отказ (правило — в rm.py). */
function проверить_рабочую_папку() {
  const набор = папка_набора();
  if (!набор) return;
  const из_набора = внутри(process.cwd(), набор);
  const корень = корень_мода();
  if (!внутри(корень, набор)) return;
  if (из_набора && корень !== папка_из_привязок()) {  // привязка внутрь набора — причина важнее: из рабочей папки тоже
    throw new Отказ(11, 'WORKDIR', 'Команда запущена из папки набора — ничего не записано и не прочитано. Запускайте '
      + 'её из рабочей папки, где лежит база знаний: той же строкой, без перехода в другую папку');
  }
  throw new Отказ(11, 'BINDING', 'Место для договорённостей привязано к папке внутри папки набора — там их никто не '
    + 'найдёт, ничего не записано и не прочитано. Привяжите модуль к базе знаний рабочей папки и повторите команду');
}

function корень_мода() {
  return папка_из_привязок() || (ospath.isdir(БАЗА) ? ПАПКА_МОДА : ЗАПАСНАЯ_ПАПКА);
}

function makedirs(п) {
  try {
    fs.mkdirSync(п, { recursive: true });
  } catch (e) {
    throw sPutem(e, п);
  }
}

function папка_команды(команда, создать = true) {
  const к = S.strip(strPy(or(команда, '')));
  if (!к || re.search('[\\\\/:*?"<>|]|^\\.|\\.\\.', к) || dlina(к) > 60) {
    throw new Отказ(11, 'BADTEAM', 'Команда «' + к + '»: короткое имя без / \\ : * ? " < > | и без точки в начале');
  }
  const п = ospath.join(корень_мода(), к);
  if (создать) makedirs(п);
  return п;
}

// ---------------------------------------------------------------- данные

function дата(s, что = 'дата') {
  if (typeof s !== 'string' || !ДАТА_ISO.match(S.strip(s))) {
    throw new Отказ(10, 'BADDATE', что + ' — ГГГГ-ММ-ДД, а не ' + reprPy(s));
  }
  try {
    return dt.PyDate.fromisoformat(S.strip(s));
  } catch (e) {
    if (e instanceof PyError && e.pyType === 'ValueError') throw new Отказ(10, 'BADDATE', что + ' ' + s + ' — такой даты нет');
    throw e;
  }
}

/** Срок — дата ГГГГ-ММ-ДД или «не указан»; согласован только день — так и храним. */
function срок_или_нет(s) {
  s = S.strip(strPy(or(s, '')));
  if (!s || s === НЕ_УКАЗАН) return НЕ_УКАЗАН;
  return дата(s, 'срок').isoformat();
}

function прочитать_json(путь) {
  try {
    return jsonLoads(chitatTekst(путь));
  } catch (e) {
    if (oshibkaOs(e)) throw new Отказ(12, 'NOFILE', 'Файл недоступен: ' + где(путь) + ' (' + strerror(e) + ')');
    if (jeValue(e)) throw new Отказ(10, 'BADJSON', 'Файл ' + где(путь) + ' — не JSON: ' + e.message);
    throw e;
  }
}

const ПАПКИ_ВВОДА = [ospath.join('.backlog', 'vvod'), ospath.join('.bz', 'in')];

/** Стандартный ввод целиком; ввода нет или он с клавиатуры — пусто, без ожидания (1.10). */
function stdinBayty() {
  if (process.stdin.isTTY) return Buffer.alloc(0);
  try {
    return fs.readFileSync(0);
  } catch (e) {
    return Buffer.alloc(0);
  }
}

/** Вход add и update: «-» — JSON из стандартного ввода, иначе файл. В текстах отказов — только имя файла. */
function прочитать_вход(путь) {
  if (путь === '-') {
    let текст;
    try {
      текст = utf8Strogo(bezBom(stdinBayty()));
    } catch (e) {
      if (e instanceof PyError && e.pyType === 'UnicodeDecodeError') {
        throw new Отказ(10, 'BADJSON', 'Вход не в UTF-8: передайте JSON через стандартный ввод из Bash, '
          + 'например «- <<\'JSON\'» … «JSON»');
      }
      throw e;
    }
    if (!S.strip(текст)) {
      throw new Отказ(10, 'NOINPUT', 'Вход пуст: после «-» передайте JSON через стандартный ввод, например '
        + '«- <<\'JSON\'», строки JSON, «JSON»');
    }
    try {
      return jsonLoads(текст);
    } catch (e) {
      if (jeValue(e)) throw new Отказ(10, 'BADJSON', 'Вход — не JSON: ' + e.message);
      throw e;
    }
  }
  const имя = ospath.basename(путь);
  try {
    return jsonLoads(chitatTekst(путь));
  } catch (e) {
    if (oshibkaOs(e)) throw new Отказ(12, 'NOFILE', 'Входной файл ' + имя + ' недоступен (' + strerror(e) + ')');
    if (jeValue(e)) throw new Отказ(10, 'BADJSON', 'Входной файл ' + имя + ' — не JSON: ' + e.message);
    throw e;
  }
}

/** Принятый вход из служебной папки ввода больше не нужен: убрать. Файлы вне этих папок не трогаются. */
function убрать_вход(путь) {
  if (путь === '-') return;
  const папка = ospath.normcase(ospath.dirname(ospath.abspath(путь)));
  if (ПАПКИ_ВВОДА.some((в) => папка === ospath.normcase(ospath.abspath(в)))) {
    try {
      fs.unlinkSync(путь);
    } catch (e) {
      if (!oshibkaOs(e)) throw e;
    }
  }
}

/** Запись через временный файл: при сбое прежний файл цел. */
function записать_атомарно(путь, текст) {
  const tmp = ospath.join(ospath.dirname(путь), '.rm-' + process.pid + '-' + crypto.randomBytes(4).toString('hex'));
  try {
    fs.writeFileSync(tmp, текст, 'utf8');
    fs.renameSync(tmp, путь);
  } catch (e) {
    throw sPutem(e, путь);
  }
}

function загрузить(п, команда) {
  const путь = ospath.join(п, ДАННЫЕ);
  if (!ospath.exists(путь)) {
    return json.setOrder({ команда, версия: ВЕРСИЯ, записи: [], история: [], отпечаток_реестра: '' },
      ['команда', 'версия', 'записи', 'история', 'отпечаток_реестра']);
  }
  const д = прочитать_json(путь);
  if (!isDict(д) || !Array.isArray(g(д, 'записи')) || !Array.isArray(g(д, 'история'))) {
    throw new Отказ(10, 'BADDATA', путь + ' испорчен: нет списков «записи» и «история»');
  }
  return д;
}

/** [{"date", "what"}] или строка «ГГГГ-ММ-ДД — что; …» (колонка файла импорта) → список точек. */
function точки_из(значение, кто_что) {
  if (vIn(значение, [null, '', []])) return [];
  if (typeof значение === 'string') {
    const out = [];
    for (const кусок of значение.split(';').map((x) => S.strip(x)).filter((x) => x)) {
      const m = re.match('^(\\d{4}-\\d{2}-\\d{2})\\s*[—–-]\\s*(.+)$', кусок);
      if (!m) throw new Отказ(10, 'BADPOINT', кто_что + ': контрольная точка «' + кусок + '» — «ГГГГ-ММ-ДД — что проверяем»');
      out.push(json.setOrder({ date: m.group(1), what: S.strip(m.group(2)) }, ['date', 'what']));
    }
    значение = out;
  }
  if (!Array.isArray(значение)) throw new Отказ(10, 'BADPOINT', кто_что + ': контрольные точки — список {"date", "what"}');
  const out = [];
  for (const p of значение) {
    if (!isDict(p) || !S.strip(strPy(or(g(p, 'what'), '')))) {
      throw new Отказ(10, 'BADPOINT', кто_что + ': контрольная точка без what — что проверяем');
    }
    out.push(json.setOrder({ date: дата(g(p, 'date'), кто_что + ': дата контрольной точки').isoformat(),
      what: S.strip(strPy(p.what)), отметка: null }, ['date', 'what', 'отметка']));
  }
  return out.sort((a, b) => cmpS(a.date, b.date));
}

function следующий_номер(д) {
  const н = [];
  for (const з of I(д, 'записи')) {
    const m = re.match('^Д-(\\d+)$', strPy(g(з, '№')));
    if (m) н.push(intPy(m.group(1)));
  }
  return pyPercent('Д-%03d', [н.length ? Math.max(...н) + 1 : 1]);
}

function найти(д, номер) {
  for (const з of I(д, 'записи')) if (ravno(g(з, '№'), номер)) return з;
  throw new Отказ(10, 'NOTFOUND', 'Договорённости ' + strPy(номер) + ' в реестре нет');
}

function без_заглушки(s) {
  return ЗАГЛУШКИ.match(S.strip(s)) ? '' : S.strip(s);
}

const ПОРЯДОК_ЗАПИСИ = ['№'].concat(ПОЛЯ_ТЕКСТ, ['срок', 'состояние', 'точки', 'спека', 'связь', 'заведено']);

function новая_запись(д, вход, сегодня_, кто_что) {
  if (!isDict(вход)) throw new Отказ(10, 'BADINPUT', кто_что + ': запись — объект');
  for (const поле of ПОЛЯ_ТЕКСТ) {
    const x = g(вход, поле);
    if (x !== null && typeof x !== 'string') {
      throw new Отказ(10, 'BADINPUT', кто_что + ': ' + поле + ' — строка (несколько имён — через запятую), а не ' + tipPy(x));
    }
  }
  for (const поле of ['результат', 'кто', 'основание']) {
    if (!S.strip(strPy(or(g(вход, поле), '')))) {
      throw new Отказ(10, 'BADINPUT', кто_что + ': нет поля «' + поле + '» — без него обещания нет');
    }
  }
  const з = json.setOrder({}, ПОРЯДОК_ЗАПИСИ);
  з['№'] = следующий_номер(д);
  for (const поле of ПОЛЯ_ТЕКСТ) з[поле] = S.strip(strPy(or(g(вход, поле), '')));
  з.метрика = без_заглушки(з.метрика);
  з.откуда_значения = без_заглушки(з.откуда_значения);
  з.кому = з.кому || НЕ_УКАЗАН;
  з.срок = срок_или_нет(g(вход, 'срок'));
  з.состояние = 'открыто';
  з.точки = точки_из(g(вход, 'точки'), кто_что);
  if (з.срок !== НЕ_УКАЗАН && з.точки.some((p) => cmpS(p.date, з.срок) > 0)) {
    throw new Отказ(10, 'BADPOINT', кто_что + ': контрольная точка позже срока ' + з.срок);
  }
  const спека = g(вход, 'спека');
  з.спека = isDict(спека) ? json.setOrder({ файл: strPy(or(g(спека, 'файл'), '')), узел: strPy(or(g(спека, 'узел'), '')) },
    ['файл', 'узел']) : null;
  з.связь = strPy(or(g(вход, 'связь'), '')) || null;
  if (з.связь) найти(д, з.связь);
  з.заведено = сегодня_;
  return з;
}

function дубль(д, з) {
  for (const x of I(д, 'записи')) {
    if (T(g(з, 'спека')) && ravno(g(x, 'спека'), з.спека) && T(g(з.спека, 'узел'))) return x;
    if (ravno(I(x, 'результат'), з.результат) && ravno(I(x, 'кто'), з.кто) && ravno(I(x, 'основание'), з.основание)) return x;
  }
  return null;
}

function в_историю(д, когда, номер, что, источник) {
  I(д, 'история').push(json.setOrder({ дата: когда, '№': номер, что, источник }, ['дата', '№', 'что', 'источник']));
}

// ---------------------------------------------------------------- метрики

function прочитать_метрики(п) {
  const путь = ospath.join(п, МЕТРИКИ);
  if (!ospath.exists(путь)) return [];
  const строки = csv.reader(chitatTekst(путь, { universal: false }), { delimiter: ';' });
  if (!строки.length || строки[0].join('\u0000') !== КОЛОНКИ_МЕТРИК.join('\u0000') || строки[0].length !== КОЛОНКИ_МЕТРИК.length) {
    throw new Отказ(10, 'BADMETRICS', где(путь) + ': шапка должна быть ' + КОЛОНКИ_МЕТРИК.join(';'));
  }
  return строки.slice(1).filter((с) => с.length).map((с) => {
    const d = {};
    КОЛОНКИ_МЕТРИК.forEach((k, i) => { if (i < с.length) d[k] = с[i]; });
    return d;
  });
}

/** Значение метрики по общему правилу набора (razbor): спорное и не число — отказ с причиной. */
function число(s) {
  let v;
  try {
    v = Z.procent(s);
  } catch (e) {
    if (e instanceof Z.Otkaz) {
      throw new Отказ(10, 'NOTNUMBER', 'Значение метрики «' + s + '» — не число: ' + e.prichina + '. Единица — в названии метрики');
    }
    throw e;
  }
  if (v === null || v === undefined) {
    throw new Отказ(10, 'NOTNUMBER', 'Значение метрики «' + s + '» — не число. Единица — в названии метрики');
  }
  return v;
}

function по_номеру(метрики) {
  const out = new Map();
  for (const m of метрики) {
    const k = I(m, '№');
    if (!out.has(k)) out.set(k, []);
    out.get(k).push(m);
  }
  for (const v of out.values()) v.sort((a, b) => cmpS(I(a, 'Дата'), I(b, 'Дата')));
  return out;
}

function формат_числа(x) {
  return fmtG(x).split('.').join(',');
}

// ---------------------------------------------------------------- реестр документом

function клетка(s) {
  return strPy(or(s, '—')).split('|').join('/').split('\n').join(' ');
}

function точки_текстом(з) {
  if (!T(g(з, 'точки'))) return 'не названы';
  return I(з, 'точки').map((p) => strPy(I(p, 'date')) + ' — ' + strPy(I(p, 'what')) + ': '
    + (!T(g(p, 'отметка')) ? 'не отмечено' : strPy(I(I(p, 'отметка'), 'итог')) + ' (' + strPy(I(I(p, 'отметка'), 'дата')) + ')'))
    .join('; ');
}

function метрика_текстом(з, значения) {
  if (!T(g(з, 'метрика'))) return 'не названа';
  let s = з.метрика + (T(g(з, 'откуда_значения')) ? ' (' + strPy(з.откуда_значения) + ')' : ' (откуда — не названо)');
  const v = or(значения.get(I(з, '№')), []);
  if (v.length) s += ' · последнее ' + strPy(I(v[v.length - 1], 'Значение')) + ' на ' + strPy(I(v[v.length - 1], 'Дата'))
    + ', значений ' + v.length;
  else s += ' · значений пока нет';
  return s;
}

function дальше(з) {
  if (!vIn(I(з, 'состояние'), ОТКРЫТЫЕ)) return '—';
  for (const p of or(g(з, 'точки'), [])) {
    if (!T(g(p, 'отметка'))) return 'точка ' + strPy(I(p, 'date')) + ' — ' + strPy(I(p, 'what'));
  }
  return I(з, 'срок') !== НЕ_УКАЗАН ? 'срок ' + strPy(з.срок) : 'согласовать срок';
}

function собрать_реестр(д, значения) {
  const даты = I(д, 'история').map((h) => I(h, 'дата'));
  const посл = (даты.length ? даты : ['—']).reduce((a, b) => (cmpS(b, a) > 0 ? b : a));
  const L = ['# Договорённости команды ' + strPy(I(д, 'команда')), '',
    'Собрал: regular-management ' + ВЕРСИЯ + ' · последнее изменение ' + strPy(посл) + '.', '',
    'Файл собирается кодом из `' + ДАННЫЕ + '` — руками не править: изменения проходят через навык.', '',
    '| № | Ожидаемый результат и критерий готовности | Кто обещал | Кому | Срок | Состояние | Метрика | '
    + 'Контрольные точки | Основание и спецификация | Что проверить дальше |',
    '|---|---|---|---|---|---|---|---|---|---|'];
  for (const з of I(д, 'записи')) {
    const основание = I(з, 'основание') + (T(g(з, 'спека')) ? ' · спецификация ' + strPy(I(з.спека, 'файл')) + ', '
      + strPy(I(з.спека, 'узел')) : '') + (T(g(з, 'связь')) ? ' · связь с ' + strPy(з.связь) : '');
    L.push('| ' + [I(з, '№'), I(з, 'результат') + (T(I(з, 'критерий')) ? '. Готово, когда: ' + з.критерий
      : '. Критерий: не указан'), I(з, 'кто'), I(з, 'кому'), I(з, 'срок'), I(з, 'состояние'), метрика_текстом(з, значения),
    точки_текстом(з), основание, дальше(з)].map(клетка).join(' | ') + ' |');
  }
  L.push('', '## История изменений', '', '| Дата события | № | Что изменилось | Источник и место |', '|---|---|---|---|');
  for (const h of I(д, 'история')) {
    L.push('| ' + [I(h, 'дата'), I(h, '№'), I(h, 'что'), I(h, 'источник')].map(клетка).join(' | ') + ' |');
  }
  L.push('', 'Значения метрик — `' + МЕТРИКИ + '` рядом: строка на каждое измерение, с датой и источником.');
  return L.join('\n') + '\n';
}

const sha256 = (t) => crypto.createHash('sha256').update(Buffer.from(t, 'utf8')).digest('hex');

function сохранить(п, д) {
  д.версия = ВЕРСИЯ;
  const текст = собрать_реестр(д, по_номеру(прочитать_метрики(п)));
  д.отпечаток_реестра = sha256(текст);
  записать_атомарно(ospath.join(п, РЕЕСТР), текст);
  записать_атомарно(ospath.join(п, ДАННЫЕ), json.dumps(д, { ensureAscii: false, indent: 1 }) + '\n');
  return ospath.join(п, РЕЕСТР);
}

/** Текст реестра, если его правили не программой (отпечаток не сходится), иначе null. */
function правка_руками(п, д) {
  const путь = ospath.join(п, РЕЕСТР);
  if (!T(g(д, 'отпечаток_реестра')) || !ospath.exists(путь)) return null;
  const текст = chitatTekst(путь, { sig: false });
  return !ravno(sha256(текст), д.отпечаток_реестра) ? текст : null;
}

/** Строки ручной правки словами: что дописали и что убрали против записанного. */
function что_поправили(п, д, текст, сколько = 5) {
  const записано = splitlines(собрать_реестр(д, по_номеру(прочитать_метрики(п))));
  const есть = splitlines(текст);
  const zap = new Set(записано), est = new Set(есть);
  let out = [];
  for (const [слово, строки] of [['дописано', есть.filter((s) => S.strip(s) && !zap.has(s))],
    ['убрано', записано.filter((s) => S.strip(s) && !est.has(s))]]) {
    out = out.concat(строки.slice(0, сколько).map((s) => '- ' + слово + ': «' + srez(S.strip(s), 0, 200) + '»'));
    if (строки.length > сколько) out.push('- ' + слово + ' ещё строк: ' + (строки.length - сколько));
  }
  return out.length ? out : ['- изменены пробелы или переносы строк'];
}

/** Реестр правили руками — правка потерялась бы при следующей записи: отказ до записи, человеку — словами. */
function проверить_руки(п, д) {
  const текст = правка_руками(п, д);
  if (текст !== null) {
    throw new Отказ(10, 'HANDEDIT', ['Реестр договорённостей команды «' + strPy(g(д, 'команда', '')) + '» поправлен '
      + 'вручную, не через помощника. Пока он такой, новые записи не вносятся: ручная правка при записи потерялась бы. '
      + 'Что поправили:'].concat(что_поправили(п, д, текст), ['Что сделать: скажите, что вы хотели изменить, — помощник '
      + 'вернёт реестр к записанному виду и внесёт вашу правку сам.']).join('\n'));
  }
}

// ---------------------------------------------------------------- команды

const сегодня = () => dt.PyDate.today().isoformat();

function команда_add(арг) {
  if (арг.length !== 2) throw new Отказ(11, 'USAGE', 'add <команда> - (JSON через стандартный ввод) или add <команда> <файл.json>');
  const п = папка_команды(арг[0]);
  const д = загрузить(п, арг[0]);
  проверить_руки(п, д);
  const вход = прочитать_вход(арг[1]);
  const записи = isDict(вход) && own(вход, 'записи') ? вход.записи : [вход];
  if (!Array.isArray(записи) || !записи.length) throw new Отказ(10, 'BADINPUT', 'Во входе нет записей: {"записи": [{...}]}');
  const новые = [], уже = [];
  записи.forEach((в, i0) => {
    const з = новая_запись(д, в, сегодня(), 'запись ' + (i0 + 1));
    const было = дубль(д, з);
    if (было && !(isDict(в) && T(g(в, 'новая')))) {
      уже.push(з.результат + ' — уже есть как ' + strPy(I(было, '№')));
      return;
    }
    I(д, 'записи').push(з);
    в_историю(д, strPy(or(g(в, 'дата'), сегодня())), з['№'], 'заведено: ' + з.результат, з.основание);
    новые.push(з);
  });
  const путь = сохранить(п, д);
  убрать_вход(арг[1]);
  печать_итога(новые, уже);
  return ответ(0, 'OK', путь);
}

function печать_итога(новые, уже) {
  for (const з of новые) {
    pyPrint('+ ' + з['№'] + ' ' + з.результат + ' · ' + з.кто + ' · срок ' + з.срок + ' · метрика: '
      + (з.метрика || 'НЕ НАЗВАНА — спросить'));
  }
  for (const s of уже) pyPrint('= ' + s);
  pyPrint('Заведено ' + новые.length + ', уже были ' + уже.length);
}

/** Путь к файлу постановки — от папки модов базы (`_Моды/intent-to-spec/…`), иначе от рабочей папки. */
function путь_для_записи(путь) {
  const абс = ospath.abspath(путь);
  const моды = ospath.dirname(ospath.abspath(корень_мода()));
  const корни = (ospath.basename(моды) === '_Моды' ? [[моды, ospath.basename(моды) + '/']] : []).concat([[process.cwd(), '']]);
  for (const [корень, приставка] of корни) {
    let rel;
    try {
      rel = relpath(абс, корень);
    } catch (e) {
      if (e instanceof PyError && e.pyType === 'ValueError') continue;  // другой диск
      throw e;
    }
    if (!rel.startsWith('..')) return приставка + rel.split('\\').join('/');
  }
  return абс.split('\\').join('/');
}

function команда_import(арг) {
  if (арг.length !== 2) throw new Отказ(11, 'USAGE', 'import <команда> <файл.csv>');
  const п = папка_команды(арг[0]);
  const д = загрузить(п, арг[0]);
  проверить_руки(п, д);
  let строки;
  try {
    строки = csv.dictReader(chitatTekst(арг[1], { universal: false }), { delimiter: ';' });
  } catch (e) {
    if (oshibkaOs(e)) throw new Отказ(12, 'NOFILE', 'Файл недоступен: ' + арг[1] + ' (' + strerror(e) + ')');
    throw e;
  }
  if (!строки.length || !own(строки[0], 'Название') || !own(строки[0], 'Ответственный')) {
    throw new Отказ(10, 'BADCSV', 'Нужен файл импорта постановки или поручений: колонки «Название», «Ответственный»…');
  }
  const файл = путь_для_записи(арг[1]);
  const новые = [], уже = [];
  const get = (с, k) => (own(с, k) ? с[k] : null);
  строки.forEach((с, i0) => {
    const i = i0 + 2;
    if (S.strip(get(с, 'Тип') || '') === 'Эпик') return;  // эпик — рамка изменения, обещание — у задач и историй
    const в = json.setOrder({
      результат: S.strip(get(с, 'Название') || ''), критерий: S.strip(get(с, 'Критерий готовности') || ''),
      кто: S.strip(get(с, 'Ответственный') || '') || НЕ_УКАЗАН, срок: S.strip(get(с, 'Срок') || ''),
      основание: ospath.basename(файл) + ', строка ' + i + (get(с, 'Связь с решением') ? ' · ' + с['Связь с решением'] : ''),
      метрика: S.strip(get(с, 'Метрика') || ''), откуда_значения: S.strip(get(с, 'Откуда значения') || ''),
      точки: S.strip(get(с, 'Контрольные точки') || ''),
      спека: json.setOrder({ файл: get(с, 'Код узла') ? S.lstrip(ospath.dirname(файл) + '/постановка.md', '/') : файл,
        узел: S.strip(get(с, 'Код узла') || '') || S.strip(get(с, 'Название') || '') }, ['файл', 'узел']),
    }, ['результат', 'критерий', 'кто', 'срок', 'основание', 'метрика', 'откуда_значения', 'точки', 'спека']);
    const з = новая_запись(д, в, сегодня(), 'строка ' + i);
    const было = дубль(д, з);
    if (было) {
      уже.push(з.результат + ' — уже есть как ' + strPy(I(было, '№')));
      return;
    }
    I(д, 'записи').push(з);
    в_историю(д, сегодня(), з['№'], 'заведено из постановки: ' + з.результат, з.основание);
    новые.push(з);
  });
  const путь = сохранить(п, д);
  печать_итога(новые, уже);
  return ответ(0, 'OK', путь);
}

function команда_update(арг) {
  if (арг.length !== 2) {
    throw new Отказ(11, 'USAGE', 'update <команда> - (JSON через стандартный ввод) или update <команда> <файл.json>');
  }
  const п = папка_команды(арг[0]);
  const д = загрузить(п, арг[0]);
  проверить_руки(п, д);
  const вход = прочитать_вход(арг[1]);
  const изм = isDict(вход) ? g(вход, 'изменения') : null;
  if (!Array.isArray(изм) || !изм.length) {
    throw new Отказ(10, 'BADINPUT', 'Во входе нет изменений: {"изменения": [{"№": "Д-001", "дата": …, "источник": …}]}');
  }
  const итог = [];
  изм.forEach((и, i0) => {
    const i = i0 + 1;
    if (!isDict(и)) throw new Отказ(10, 'BADINPUT', 'изменение ' + i + ' — объект');
    const з = найти(д, g(и, '№'));
    const когда = дата(g(и, 'дата'), 'изменение ' + i + ': дата события').isoformat();
    const источник = S.strip(strPy(or(g(и, 'источник'), '')));
    if (!источник) throw new Отказ(10, 'BADINPUT', 'изменение ' + i + ' (' + strPy(I(з, '№')) + '): нет источника — откуда известно');
    const сделано = [];
    for (const поле of ПОЛЯ_ИЗМЕНЯЕМЫЕ) {
      if (!own(и, поле)) continue;
      let новое = и[поле];
      if (поле === 'срок') новое = срок_или_нет(новое);
      else if (поле === 'состояние' && !vIn(новое, СОСТОЯНИЯ)) {
        throw new Отказ(10, 'BADSTATE', strPy(I(з, '№')) + ': состояние — одно из: ' + СОСТОЯНИЯ.join(', '));
      } else if (typeof новое !== 'string') throw new Отказ(10, 'BADINPUT', strPy(I(з, '№')) + ': ' + поле + ' — строка');
      новое = поле === 'метрика' || поле === 'откуда_значения' ? без_заглушки(новое) : S.strip(новое);
      if (!ravno(новое, g(з, поле))) {
        сделано.push(поле + ': ' + strPy(or(g(з, поле), '—')) + ' → ' + (новое || '—'));
        з[поле] = новое;
      }
    }
    if (own(и, 'точка')) {  // отметка промежуточного контроля: {"date": дата точки, "итог": что увидели}
      const т = и.точка;
      if (!isDict(т) || !S.strip(strPy(or(g(т, 'итог'), '')))) {
        throw new Отказ(10, 'BADPOINT', strPy(I(з, '№')) + ': отметка точки — {"date": …, "итог": "что увидели"}');
      }
      const p = I(з, 'точки').find((x) => ravno(I(x, 'date'), g(т, 'date')));
      if (!p) throw new Отказ(10, 'BADPOINT', strPy(I(з, '№')) + ': контрольной точки на ' + strPy(g(т, 'date')) + ' нет');
      p.отметка = json.setOrder({ дата: когда, итог: S.strip(strPy(т.итог)) }, ['дата', 'итог']);
      сделано.push('контрольная точка ' + strPy(p.date) + ': ' + p.отметка.итог);
    }
    if (own(и, 'новые_точки')) {
      for (const p of точки_из(и.новые_точки, I(з, '№'))) {
        if (I(з, 'срок') !== НЕ_УКАЗАН && cmpS(p.date, з.срок) > 0) {
          throw new Отказ(10, 'BADPOINT', strPy(з['№']) + ': контрольная точка ' + p.date + ' позже срока ' + strPy(з.срок));
        }
        I(з, 'точки').push(p);
        сделано.push('новая контрольная точка ' + p.date + ' — ' + p.what);
      }
      з.точки.sort((a, b) => cmpS(I(a, 'date'), I(b, 'date')));
    }
    if (I(з, 'срок') !== НЕ_УКАЗАН && I(з, 'точки').some((p) => cmpS(I(p, 'date'), з.срок) > 0 && !T(g(p, 'отметка')))) {
      throw new Отказ(10, 'BADPOINT', strPy(з['№']) + ': новый срок ' + strPy(з.срок) + ' раньше неотмеченной контрольной '
        + 'точки — перенесите и точку');
    }
    if (!сделано.length) return;
    в_историю(д, когда, з['№'], сделано.join('; '), источник);
    итог.push(strPy(з['№']) + ': ' + сделано.join('; '));
    if (I(з, 'состояние') === 'выполнено' && T(g(з, 'метрика'))
        && !прочитать_метрики(п).some((m) => ravno(I(m, '№'), з['№']))) {
      итог.push(strPy(з['№']) + ': выполнено, а значения метрики «' + strPy(з.метрика) + '» нет — запишите измерение (measure)');
    }
  });
  const путь = сохранить(п, д);
  убрать_вход(арг[1]);
  pyPrint(итог.join('\n') || 'Изменений нет: всё уже так');
  return ответ(0, 'OK', путь);
}

function команда_measure(арг) {
  if (арг.length !== 5) throw new Отказ(11, 'USAGE', 'measure <команда> <№> <ГГГГ-ММ-ДД> <значение> <источник>');
  const [команда, номер, когда0, значение, источник] = арг;
  const п = папка_команды(команда);
  const д = загрузить(п, команда);
  проверить_руки(п, д);
  const з = найти(д, номер);
  if (!T(g(з, 'метрика'))) {
    throw new Отказ(10, 'NOMETRIC', номер + ': метрика не названа — сначала назовите её (update, поле «метрика»)');
  }
  const когда = дата(когда0, 'дата измерения').isoformat();
  const x = число(значение);
  if (!S.strip(источник)) throw new Отказ(10, 'BADINPUT', 'Нет источника значения');
  const метрики = прочитать_метрики(п);
  if (метрики.some((m) => I(m, '№') === номер && I(m, 'Дата') === когда && I(m, 'Источник') === S.strip(источник))) {
    pyPrint('Это измерение уже записано: ' + номер + ' ' + когда);
    return ответ(0, 'OK', ospath.join(п, МЕТРИКИ));
  }
  const nov = {};
  КОЛОНКИ_МЕТРИК.forEach((k, i) => { nov[k] = [когда, номер, з.метрика, формат_числа(x), S.strip(источник), сегодня()][i]; });
  метрики.push(nov);
  метрики.sort((a, b) => cmpS(I(a, 'Дата'), I(b, 'Дата')) || cmpS(I(a, '№'), I(b, '№')));
  const tmp = ospath.join(п, МЕТРИКИ) + '.tmp';
  const rows = [КОЛОНКИ_МЕТРИК].concat(метрики.map((m) => КОЛОНКИ_МЕТРИК.map((k) => I(m, k))));
  try {
    fs.writeFileSync(tmp, '\ufeff' + csv.writeRows(rows, { delimiter: ';' }), 'utf8');
    fs.renameSync(tmp, ospath.join(п, МЕТРИКИ));
  } catch (e) {
    throw sPutem(e, tmp);
  }
  в_историю(д, когда, номер, 'значение метрики: ' + формат_числа(x), S.strip(источник));
  сохранить(п, д);
  const ряд = метрики.filter((m) => m['№'] === номер);
  pyPrint(номер + ' · ' + strPy(з.метрика) + ': ' + ряд.map((m) => m['Значение'] + ' (' + m['Дата'] + ')').join(' → '));
  return ответ(0, 'OK', ospath.join(п, МЕТРИКИ));
}

function команда_cut(арг) {
  if (арг.length !== 2) throw new Отказ(11, 'USAGE', 'cut <команда> <ГГГГ-ММ-ДД>');
  const п = папка_команды(арг[0], false);
  if (!ospath.exists(ospath.join(п, ДАННЫЕ))) throw new Отказ(12, 'NOREGISTER', 'У команды «' + арг[0] + '» реестра ещё нет');
  const д = загрузить(п, арг[0]);
  const на = дата(арг[1], 'дата сводки');
  const значения = по_номеру(прочитать_метрики(п));
  const откр = I(д, 'записи').filter((з) => vIn(I(з, 'состояние'), ОТКРЫТЫЕ));
  const iso = (s) => {
    if (typeof s !== 'string') throw new PyError('TypeError', 'fromisoformat: argument must be str');
    return dt.PyDate.fromisoformat(s);
  };
  const ord = (d) => d.toordinal();
  const срок = (з) => (I(з, 'срок') !== НЕ_УКАЗАН ? iso(з.срок) : null);
  const naOrd = ord(на);
  const блиЖ = [];
  for (const з of откр) {
    const пары = I(з, 'точки').filter((p) => !T(g(p, 'отметка'))).map((p) => [I(p, 'date'), 'точка: ' + strPy(I(p, 'what'))])
      .concat(срок(з) ? [[з.срок, 'срок: ' + strPy(I(з, 'результат'))]] : []);
    for (const [x, что] of пары) {
      const xo = ord(iso(x));
      if (naOrd < xo && xo <= naOrd + ВПЕРЁД_ДНЕЙ) блиЖ.push(strPy(x) + ' ' + strPy(з['№']) + ' — ' + что);
    }
  }
  const разделы = [
    ['Срок сегодня', откр.filter((з) => срок(з) && ord(срок(з)) === naOrd)
      .map((з) => strPy(з['№']) + ' ' + strPy(I(з, 'результат')) + ' · ' + strPy(I(з, 'кто')))],
    ['Просрочено на эту дату', откр.filter((з) => срок(з) && ord(срок(з)) < naOrd)
      .map((з) => strPy(з['№']) + ' ' + strPy(I(з, 'результат')) + ' · ' + strPy(I(з, 'кто')) + ' · срок ' + strPy(з.срок) + ', '
        + (naOrd - ord(срок(з))) + ' дн.')],
    ['Контрольные точки к этой дате без отметки', [].concat(...откр.map((з) => I(з, 'точки')
      .filter((p) => !T(g(p, 'отметка')) && ord(iso(I(p, 'date'))) <= naOrd)
      .map((p) => strPy(з['№']) + ' ' + strPy(p.date) + ' — ' + strPy(I(p, 'what')) + ' · ' + strPy(I(з, 'кто')))))],
    ['Ближайшие ' + ВПЕРЁД_ДНЕЙ + ' дней', блиЖ.sort(json.cmpCodepoints)],
    ['Без метрики — назвать', I(д, 'записи').filter((з) => !T(g(з, 'метрика')) && I(з, 'состояние') !== 'отменено по согласию')
      .map((з) => strPy(I(з, '№')) + ' ' + strPy(I(з, 'результат')) + ' · ' + strPy(I(з, 'кто')))],
    ['Метрика без значений', I(д, 'записи').filter((з) => T(g(з, 'метрика')) && !T(значения.get(I(з, '№')))
      && I(з, 'состояние') !== 'отменено по согласию')
      .map((з) => strPy(з['№']) + ' ' + strPy(з.метрика) + ' · ' + strPy(or(g(з, 'откуда_значения'), 'откуда — не названо')))],
    ['Метрики: последние значения', I(д, 'записи').filter((з) => T(значения.get(I(з, '№')))).map((з) => strPy(з['№']) + ' '
      + strPy(I(з, 'метрика')) + ': ' + (значения.get(з['№']).filter((m) => cmpS(I(m, 'Дата'), на.isoformat()) <= 0).slice(-5)
      .map((m) => m['Значение'] + ' (' + m['Дата'] + ')').join(' → ') || 'к этой дате значений нет'))],
  ];
  pyPrint('Договорённости команды ' + strPy(I(д, 'команда')) + ' на ' + на.isoformat() + ' · открыто ' + откр.length + ' из '
    + д.записи.length);
  for (const [имя, строки] of разделы) {
    pyPrint('\n## ' + имя + '\n');
    pyPrint(строки.map((s) => '- ' + s).join('\n') || '- нет');
  }
  return ответ(0, 'OK', ospath.join(п, РЕЕСТР));
}

function команда_check(арг) {
  if (арг.length !== 1) throw new Отказ(11, 'USAGE', 'check <команда>');
  const п = папка_команды(арг[0], false);
  if (!ospath.exists(ospath.join(п, ДАННЫЕ))) throw new Отказ(12, 'NOREGISTER', 'У команды «' + арг[0] + '» реестра ещё нет');
  const д = загрузить(п, арг[0]);
  const ош = [];
  const номера = I(д, 'записи').map((з) => g(з, '№'));
  const раз = [];
  for (const н of номера) if (!vIn(н, раз)) раз.push(н);
  if (раз.length !== номера.length) ош.push('номера повторяются');
  for (const з of д.записи) {
    if (!vIn(g(з, 'состояние'), СОСТОЯНИЯ)) ош.push(strPy(g(з, '№')) + ': состояние «' + strPy(g(з, 'состояние')) + '»');
  }
  for (const m of прочитать_метрики(п)) {
    if (!vIn(I(m, '№'), номера)) ош.push('Метрики.csv: значение для ' + m['№'] + ', а такой договорённости нет');
  }
  try {
    проверить_руки(п, д);
  } catch (e) {
    if (!(e instanceof Отказ)) throw e;
    ош.push(e.текст);
  }
  if (ош.length) throw new Отказ(10, 'FAIL', ош.map((x) => '- ' + x).join('\n'));
  pyPrint('Реестр цел: договорённостей ' + д.записи.length + ', событий в истории ' + I(д, 'история').length);
  return ответ(0, 'OK', ospath.join(п, РЕЕСТР));
}

/** Реестр правили руками: собрать заново из записанного и показать, что было поправлено. */
function команда_restore(арг) {
  if (арг.length !== 1) throw new Отказ(11, 'USAGE', 'restore <команда>');
  const п = папка_команды(арг[0], false);
  if (!ospath.exists(ospath.join(п, ДАННЫЕ))) throw new Отказ(12, 'NOREGISTER', 'У команды «' + арг[0] + '» реестра ещё нет');
  const д = загрузить(п, арг[0]);
  const текст = правка_руками(п, д);
  if (текст === null) {
    pyPrint('Реестр договорённостей команды «' + strPy(I(д, 'команда')) + '»: вручную его не правили, возвращать нечего');
    return ответ(0, 'OK', ospath.join(п, РЕЕСТР));
  }
  const правка = что_поправили(п, д, текст, 20);
  в_историю(д, сегодня(), '—', 'реестр собран заново из записанного: ручная правка убрана', 'ручная правка реестра');
  const путь = сохранить(п, д);
  pyPrint(['Реестр договорённостей команды «' + strPy(I(д, 'команда')) + '» снова такой, как записано. Ручная правка убрана:']
    .concat(правка, ['Нужна она — внесите её изменением со слов человека.']).join('\n'));
  return ответ(0, 'OK', путь);
}

const КОМАНДЫ = { add: команда_add, import: команда_import, update: команда_update, measure: команда_measure,
  cut: команда_cut, check: команда_check, restore: команда_restore };

// type(e).__name__ и str(e) ошибки — как у Python, где ошибка — Python-образца
function imyaOshibki(e) {
  if (e instanceof PyError) return e.pyType;
  if (oshibkaOs(e)) return imyaOs(e);
  return (e && e.name) || 'Error';
}
function strOshibki(e) {
  if (e instanceof PyError) return e.message;
  if (oshibkaOs(e)) return strOs(e);
  return String(e && e.message);
}

function main(арг) {
  if (!арг.length || !own(КОМАНДЫ, арг[0])) return ответ(11, 'USAGE', Object.keys(КОМАНДЫ).join('|'));
  try {
    проверить_рабочую_папку();
    return КОМАНДЫ[арг[0]](арг.slice(1));
  } catch (e) {
    if (e instanceof Отказ) {
      if (e.текст) pyPrint(e.текст);
      return ответ(e.код, e.слово);
    }
    pyPrint(imyaOshibki(e) + ': ' + strOshibki(e));  // сбой кода: показываем строку, а не молчим
    return ответ(14, 'CRASH');
  }
}

Object.assign(E, { T, reprPy, strPy, tipPy, ravno, fmtG, intPy, splitlines, utf8Strogo, chitatTekst, jsonLoads, relpath,
  ВЕРСИЯ, БАЗА, ПАПКА_МОДА, ЗАПАСНАЯ_ПАПКА, ПРИВЯЗКИ, ДАННЫЕ, РЕЕСТР, МЕТРИКИ, СОСТОЯНИЯ, ОТКРЫТЫЕ, НЕ_УКАЗАН,
  КОЛОНКИ_МЕТРИК, ПОЛЯ_ТЕКСТ, ПОЛЯ_ИЗМЕНЯЕМЫЕ, ДАТА_ISO, ЗАГЛУШКИ, ВПЕРЁД_ДНЕЙ, Отказ, где, ответ, папка_из_привязок,
  папка_набора, внутри, проверить_рабочую_папку, корень_мода, папка_команды, дата, срок_или_нет, прочитать_json,
  ПАПКИ_ВВОДА, прочитать_вход, убрать_вход, записать_атомарно, загрузить, точки_из, следующий_номер, найти, новая_запись,
  без_заглушки, дубль, в_историю, прочитать_метрики, число, по_номеру, формат_числа, клетка, точки_текстом,
  метрика_текстом, дальше, собрать_реестр, сохранить, правка_руками, что_поправили, проверить_руки, сегодня, команда_add,
  печать_итога, путь_для_записи, команда_import, команда_update, команда_measure, команда_cut, команда_check,
  команда_restore, КОМАНДЫ, imyaOshibki, strOshibki, main });

if (require.main === module) process.exitCode = main(process.argv.slice(2));  // код выхода = код в строке RM
