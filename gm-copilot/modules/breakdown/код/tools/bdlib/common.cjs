'use strict';
// Общее для программы поломки на JS — перенос common.py (эталон — он, рядом): отказ, папки, ответ по протоколу,
// слова человека файлом, числа и время по-русски, часовые пояса, таблица чисел. Node 18+, CommonJS, без пакетов.
// Правила — в шапке common.py, здесь не повторяются.
//
// Чем JS отличается от Python и как это держится:
// - Словари — Map (порядок вставки, ключи-числа на своих местах). read_json отдаёт Map и PyFloat для чисел с точкой
//   («1.0» остаётся float, как у json Python). Строгие ходы Python: I(d, k) — d[k] (KeyError, TypeError), G(d, k) —
//   d.get(k) (AttributeError у не словаря); g(d, k) — мягкий get (не словарь — None).
// - USE_ZONEINFO — свойство module.exports, читается в момент вызова: тесты ставят его, как common.USE_ZONEINFO.
// - Ошибки ОС — PyError с pyType как type(e).__name__ у Python и osError = true; str(OSError) — strOs().
// - launcher(module, script): программа на JS (*.cjs) зовётся Node и run.cjs ядра, на Python (*.py) — Python и run.py.
//   Запускатель выбирается по расширению программы: профиль предприятия — profile.cjs, отчёт цеха — shop.cjs (w3-10).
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
    if (v === d) throw new Error('common.cjs: не найден модуль совместимости sovm (sovm/sovm.cjs)');
    d = v;
  }
}
const sovm = require(najtiSovm());
const { PyError, PyFloat, pyPercent, pyPrint, pyStr, pyRepr, pyRound, pyFormat, json, re, str, dt, ospath, csv } = sovm;
const Z = require('./razbor.cjs');

const E = module.exports;
E._sovm = sovm;                      // модулям bdlib — тот же модуль совместимости, без второго поиска
E.Z = Z;
const WIN = process.platform === 'win32';

E.MODULE = 'breakdown';
E.SHOP = 'shop-floor';
E.DATA = 'company-data';
E.KB = 'База-знаний-продукта';
E.FALLBACK_DIR = '.breakdown';       // и ответ программы, и запасная папка данных
E.ANSWER_FILE = 'otvet.md';
E.PROTOCOL = 'BD';
E.USE_ZONEINFO = true;               // тесты выключают, чтобы проверить таблицу смещений

/** Команда не выполнена: код протокола, слово и текст ответа (с маркером для модели). */
class Refusal extends Error {
  constructor(code, word, text) {
    super(text);
    this.name = 'Refusal';
    this.code = code; this.word = word; this.text = text;
  }
}
E.Refusal = Refusal;

// ---------------------------------------------------------------- как у Python: истинность, равенство, словари

/** Истинность Python: пустые строка, список, словарь, 0, 0.0, None — ложь. */
function T(x) {
  if (x === null || x === undefined || x === false) return false;
  if (typeof x === 'number') return x !== 0;
  if (x instanceof PyFloat) return x.v !== 0;
  if (typeof x === 'string' || Array.isArray(x)) return x.length > 0;
  if (x instanceof Map || x instanceof Set) return x.size > 0;
  if (typeof x === 'bigint') return x !== 0n;
  return true;
}

/** Число Python (bool — 0 и 1) или null, если это не число. */
function kakChislo(x) {
  if (x === true) return 1;
  if (x === false) return 0;
  if (x instanceof PyFloat) return x.v;
  if (typeof x === 'number') return x;
  if (typeof x === 'bigint') return Number(x);
  return null;
}

/** == Python: числа по значению (1 == 1.0 == True), списки по порядку, словари — без порядка ключей. */
function ravno(a, b) {
  if (a === undefined) a = null;
  if (b === undefined) b = null;
  const x = kakChislo(a), y = kakChislo(b);
  if (x !== null || y !== null) return x !== null && y !== null && x === y;
  if (a === null || b === null) return a === b;
  if (typeof a === 'string' || typeof b === 'string') return a === b;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => ravno(v, b[i]));
  }
  if (a instanceof Map && b instanceof Map) {
    if (a.size !== b.size) return false;
    for (const [k, v] of a) if (!b.has(k) || !ravno(v, b.get(k))) return false;
    return true;
  }
  if (a instanceof dt.PyDate && b instanceof dt.PyDate) return a.equals(b);
  return a === b;
}

function tipPy(x) {
  if (x === null || x === undefined) return 'NoneType';
  if (typeof x === 'boolean') return 'bool';
  if (typeof x === 'string') return 'str';
  if (x instanceof PyFloat) return 'float';
  if (typeof x === 'number' || typeof x === 'bigint') return 'int';
  if (Array.isArray(x)) return 'list';
  if (x instanceof Map) return 'dict';
  return 'object';
}

function heshiruemoe(k) {
  if (Array.isArray(k) || k instanceof Map || k instanceof Set) throw new PyError('TypeError', "unhashable type: '" + tipPy(k) + "'");
}

/** dict.get мягко: не словарь — d (None). */
function g(m, k, d = null) {
  if (!(m instanceof Map)) return d;
  return m.has(k) ? m.get(k) : d;
}

/** x.get(k) Python: не словарь — AttributeError. */
function G(x, k, d = null) {
  if (!(x instanceof Map)) throw new PyError('AttributeError', "'" + tipPy(x) + "' object has no attribute 'get'");
  heshiruemoe(k);
  return x.has(k) ? x.get(k) : d;
}

/** x[k] Python: словарь — KeyError с repr ключа; список — по номеру (IndexError); иначе TypeError. */
function I(x, k) {
  if (x instanceof Map) {
    heshiruemoe(k);
    if (!x.has(k)) throw new PyError('KeyError', reprVse(k));
    return x.get(k);
  }
  if (Array.isArray(x) || typeof x === 'string') {
    if (typeof k !== 'number') throw new PyError('TypeError', tipPy(x) + ' indices must be integers or slices, not ' + tipPy(k));
    const a = typeof x === 'string' ? Array.from(x) : x;
    const i = k < 0 ? a.length + k : k;
    if (i < 0 || i >= a.length) throw new PyError('IndexError', (typeof x === 'string' ? 'string' : 'list') + ' index out of range');
    return a[i];
  }
  throw new PyError('TypeError', "'" + tipPy(x) + "' object is not subscriptable");
}

/** a, b = x Python: два значения из списка, строки или ключей словаря; иначе ValueError или TypeError. */
function para(x) {
  if (x === null || x === undefined || typeof x === 'number' || typeof x === 'boolean' || x instanceof PyFloat) {
    throw new PyError('TypeError', 'cannot unpack non-iterable ' + tipPy(x) + ' object');
  }
  const a = pobhod(x);
  if (a.length < 2) throw new PyError('ValueError', 'not enough values to unpack (expected 2, got ' + a.length + ')');
  if (a.length > 2) throw new PyError('ValueError', 'too many values to unpack (expected 2)');
  return a;
}

/** dict.setdefault */
function setdefault(m, k, v) {
  if (!m.has(k)) m.set(k, v);
  return m.get(k);
}

/** dict(pairs) — Map; удобная запись словаря в порядке ключей. */
const M = (pairs) => new Map(pairs);

/** x in c Python: словарь — по ключам, список — по ==, строка — подстрока. */
function vIn(x, c) {
  if (c instanceof Map || c instanceof Set) {
    heshiruemoe(x);
    return c.has(x);
  }
  if (Array.isArray(c)) return c.some((v) => ravno(v, x));
  if (typeof c === 'string') {
    if (typeof x !== 'string') throw new PyError('TypeError', "'in <string>' requires string as left operand, not " + tipPy(x));
    return c.includes(x);
  }
  throw new PyError('TypeError', "argument of type '" + tipPy(c) + "' is not iterable");
}

/** for x in c: словарь — ключи, строка — символы, список — элементы; прочее — TypeError. */
function pobhod(c) {
  if (Array.isArray(c)) return c;
  if (c instanceof Map) return [...c.keys()];
  if (typeof c === 'string') return Array.from(c);
  throw new PyError('TypeError', "'" + tipPy(c) + "' object is not iterable");
}

/** x.items() Python: не словарь — AttributeError. */
function pitems(x) {
  if (!(x instanceof Map)) throw new PyError('AttributeError', "'" + tipPy(x) + "' object has no attribute 'items'");
  return [...x];
}

/** str() Python: списки и словари — их repr. */
function strVse(v) {
  if (Array.isArray(v)) return '[' + v.map(reprVse).join(', ') + ']';
  if (v instanceof Map) return '{' + [...v].map(([k, x]) => reprVse(k) + ': ' + reprVse(x)).join(', ') + '}';
  return pyStr(v);
}
function reprVse(v) { return typeof v === 'string' ? pyRepr(v) : strVse(v); }

/** '…' % (…) Python: списки и словари под %s — их str(). */
function pct(fmt, args) {
  const a = (Array.isArray(args) ? args : [args]).map((v) => {
    if (Array.isArray(v) || v instanceof Map) {
      const s = new String(strVse(v));               // объект-строка: %s даёт текст, %d — TypeError
      s.toString = () => strVse(v);
      return s;
    }
    return v;
  });
  return pyPercent(fmt, a);
}

/** sep.join(список) Python: не строка в списке — TypeError. */
function pjoin(sep, items) {
  const a = pobhod(items);
  for (const v of a) if (typeof v !== 'string') throw new PyError('TypeError', 'sequence item: expected str instance, ' + tipPy(v) + ' found');
  return a.join(sep);
}

/** Сравнение строк по кодовым точкам, как sorted() Python (JS сравнивает единицы UTF-16). */
const cmpPy = json.cmpCodepoints;

/** s[:n] Python — по кодовым точкам. */
const srez = (s, a, b) => Array.from(s).slice(a, b).join('');

Object.assign(E, { para, T, kakChislo, ravno, tipPy, heshiruemoe, g, G, I, setdefault, M, vIn, pobhod, pitems, strVse, reprVse,
  pct, pjoin, cmpPy, srez });

// ---------------------------------------------------------------- ошибки ОС

// type(e).__name__ ошибки ОС у Python
function imyaOshibki(e) {
  const k = e && e.code;
  if (k === 'ENOENT') return 'FileNotFoundError';
  if (k === 'EACCES' || k === 'EPERM') return 'PermissionError';
  if (k === 'EISDIR') return WIN ? 'PermissionError' : 'IsADirectoryError';
  if (k === 'ENOTDIR') return 'NotADirectoryError';
  if (k === 'EEXIST') return 'FileExistsError';
  return 'OSError';
}

/** Ошибка fs Node → PyError с именем класса Python и пометкой osError; прочее — как есть. put, put2 — пути, как их
 *  передал код (у Python они в str(OSError); Node пишет в e.path абсолютный путь). */
function os_(fn, put, put2) {
  try {
    return fn();
  } catch (e) {
    if (e && typeof e.code === 'string' && e.syscall) {
      const o = new PyError(imyaOshibki(e), e.message);
      o.osError = true; o.code = e.code; o.filename = put; o.filename2 = put2;
      o.message = strOs(o);
      throw o;
    }
    throw e;
  }
}

/** OSError Python: PyError из os_ или ошибка fs Node (code и syscall). */
const oshibkaOs = (e) => !!e && ((e instanceof PyError && e.osError === true)
  || (typeof e.code === 'string' && typeof e.syscall === 'string'));

// str(OSError) Python: «[Errno N] текст: 'путь'». Номера и тексты — C-библиотеки; каталог вместо файла на Windows —
// «Permission denied», как у Python.
const ERRNO = { EPERM: [1, 'Operation not permitted'], ENOENT: [2, 'No such file or directory'],
  EACCES: [13, 'Permission denied'], EEXIST: [17, 'File exists'], ENOTDIR: [20, 'Not a directory'],
  EISDIR: [21, 'Is a directory'], EINVAL: [22, 'Invalid argument'] };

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

/** Ошибка — одна из названных Python (ValueError ловит и наследников: Otkaz, JSONDecodeError, UnicodeDecodeError). */
const NASLEDNIKI = { ValueError: ['ValueError', 'JSONDecodeError', 'UnicodeDecodeError', 'UnicodeError', 'Otkaz'],
  OSError: [], KeyError: ['KeyError'], Exception: null };
function lovim(e, imena) {
  for (const n of imena) {
    if (n === 'Exception') return !(e instanceof Refusal);
    if (n === 'OSError' && oshibkaOs(e)) return true;
    if (n === 'ValueError' && e instanceof Z.Otkaz) return true;
    if (e instanceof PyError && (NASLEDNIKI[n] || [n]).includes(e.pyType)) return true;
  }
  return false;
}

Object.assign(E, { imyaOshibki, os_, oshibkaOs, strOs, lovim });

// ---------------------------------------------------------------- папки и ответ

/** Папка данных мода imya — правило в common.py (база знаний, запасная «.<мод>» с данными, иначе по базе). */
function papka_moda(kb, imya) {
  const vBaze = ospath.join(kb, '_Моды', imya), zapas = '.' + imya;
  if (ospath.isdir(vBaze)) return vBaze;
  if (ospath.isdir(zapas) && os_(() => fs.readdirSync(zapas), zapas).some((n) => n !== 'otvet.md' && !n.endsWith('.tmp'))) {
    return zapas;
  }
  return ospath.isdir(kb) ? vBaze : zapas;
}

const mod_dir = (module) => papka_moda(E.KB, module);
const data_dir = () => mod_dir(E.MODULE);
const shop_dir = () => mod_dir(E.SHOP);
/** Куда класть записи простоя: туда, откуда их берёт утренний отчёт цеха (договор downtime-record). */
const records_dir = () => ospath.join(shop_dir(), 'цех', 'поломки');

function ensure(p) {
  try {
    os_(() => fs.mkdirSync(p, { recursive: true }), p);
    if (!ospath.isdir(p)) os_(() => fs.mkdirSync(p), p);     // путь занят файлом: FileExistsError, как makedirs
  } catch (e) {
    if (oshibkaOs(e)) throw new Refusal(12, 'ENV', say(pct('В папку данных нельзя писать: %s.', [strOs(e)])));
    throw e;
  }
  return p;
}

// os.path.relpath(p): пустой путь и путь на другом диске Windows — ValueError у Python
function relpathPy(p) {
  if (!p) return null;
  if (WIN) {
    const disk = (x) => ospath.splitroot(ospath.abspath(x))[0].replace(/\//g, '\\').toLowerCase();
    if (disk(p) !== disk(process.cwd())) return null;
  }
  return ospath.relpath(p);
}

/** Путь для человека: от рабочей папки, прямыми косыми. */
function show(p) {
  const r = relpathPy(p);
  if (r !== null && !r.startsWith('..')) p = r;
  return p.split(path.sep).join('/');
}

/** Ответ по протоколу: файл ответа и строка «BD <код> <слово> <файл>». */
function answer(code, word, text) {
  os_(() => fs.mkdirSync(E.FALLBACK_DIR, { recursive: true }), E.FALLBACK_DIR);
  const p = ospath.join(E.FALLBACK_DIR, E.ANSWER_FILE);
  os_(() => fs.writeFileSync(p, str.rstrip(text) + '\n'), p);
  pyPrint(pyPercent('%s %d %s %s', [E.PROTOCOL, code, word, show(p)]));
  return code;
}

const say = (text, then = '') => pct('СКАЖИ ЧЕЛОВЕКУ дословно:\n«%s»\n\n%s', [text, T(then) ? then : 'Больше ничего не делай.\n']);
const ask = (question, key, command) => pct('СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением, без своих добавлений:\n«%s»\n\n'
  + 'Его ответ запиши как есть своим инструментом записи файла в .backlog/vvod/%s.txt (без кавычек) и '
  + 'повтори команду, добавив %s=@%s:\n%s %s=@%s\n', [question, key, key, key, command, key, key]);
const work = (text) => pct('ТВОЯ РАБОТА, человека не спрашивай.\n%s\n', [text]);

E.RX_SAFE_ARG = re.compile('^[\\w.@/=:+-]+$');

/** Аргумент в печатной команде: безопасный — как есть, иначе в кавычках (без кавычек и знаков подстановки внутри). */
function arg(s) {
  s = pyStr(s);
  if (E.RX_SAFE_ARG.match(s)) return s;
  return '"' + re.sub('["`$\\\\!%]', '', s) + '"';
}

/** Часть имени папки и команды из слов человека: только буквы, цифры, «-», «_», «.». */
function safe_name(s, fallback = 'без-номера') {
  const t = str.strip(re.sub('[^\\w.-]+', '-', T(s) ? pyStr(s) : ''), '-.');
  return srez(t, 0, 60) || fallback;
}

Object.assign(E, { papka_moda, mod_dir, data_dir, shop_dir, records_dir, ensure, relpathPy, show, answer, say, ask, work,
  arg, safe_name });

// ---------------------------------------------------------------- запуск программ других модулей

// launch ядра, если программу запустил run.cjs (он его грузит) — как sys.modules.get('launch') у Python
function _launch() {
  for (const k of Object.keys(require.cache)) {
    if (path.basename(k) === 'launch.cjs' && require.cache[k].exports && typeof require.cache[k].exports.node === 'function') {
      return [require.cache[k].exports, k];
    }
  }
  return [null, null];
}

/** Начало следующей команды для программы на JS: Node пакета (launch.node ядра: в GigaCowork — встроенный Node, иначе
 *  ключ node из nastroyka.json), а в исходниках — тот Node, что запустил программу. */
function _node() {
  const [L] = _launch();
  if (L) return L.node();
  return '"' + process.execPath.replace(/\\/g, '/') + '"';
}

/** Начало следующей команды для программы на Python: в пакете — обёртка py.cjs в GigaCowork (там Python по имени не
 *  пускают), иначе Python из python.txt установки; в исходниках — Python из PATH. */
function _python() {
  const [L, put] = _launch();
  if (L) {
    if (process.env.GIGATOOL_NODE && typeof L.obertka === 'function') return L.obertka(path.dirname(put));
    const p = typeof L.python === 'function' ? L.python(put) : null;
    if (p) return p;
  }
  const exe = ospath.which('python3') || ospath.which('python');
  return exe ? '"' + exe.replace(/\\/g, '/') + '"' : 'python';
}

/** Строка запуска программы другого модуля набора, которая выполнится как есть: в установленном наборе — через run.cjs
 *  (программа .cjs) или run.py (программа .py) ядра, в исходниках — прямо файлом модуля. Нет ни того, ни другого —
 *  null (команды в ответе не будет). */
function launcher(module, script) {
  const tools = path.dirname(__dirname);
  const modules = path.dirname(path.dirname(path.dirname(tools)));      // tools → код → модуль → модули
  const js = script.endsWith('.cjs');
  const py = js ? _node() : _python();
  const run = path.join(path.dirname(modules), 'backlog', 'tools', js ? 'run.cjs' : 'run.py');
  if (ospath.isfile(run)) return pct('%s "%s" %s tools/%s', [py, run.replace(/\\/g, '/'), module, script]);
  const direct = path.join(modules, module, 'код', 'tools', script);
  if (ospath.isfile(direct)) return pct('%s "%s"', [py, direct.replace(/\\/g, '/')]);
  return null;
}

Object.assign(E, { _launch, _node, _python, launcher });

// ---------------------------------------------------------------- файлы

/** Атомарная запись: во временный файл рядом, затем замена — повтор перезаписывает целиком. */
function write_json(p, obj) {
  const tmp = p + '.tmp';
  const t = json.dumps(obj, { ensureAscii: false, indent: 1 }) + '\n';
  os_(() => fs.writeFileSync(tmp, t), tmp);
  os_(() => fs.renameSync(tmp, p), tmp, p);
}

function write_text(p, text) {
  const tmp = p + '.tmp';
  os_(() => fs.writeFileSync(tmp, text), tmp);
  os_(() => fs.renameSync(tmp, p), tmp, p);
}

/** open(p, encoding=…).read(): строгий UTF-8 (sig — метка снимается), концы строк — '\n'. */
function chitat_tekst(p, sig = false) {
  let b = os_(() => fs.readFileSync(p), p);
  if (sig && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) b = b.subarray(3);
  const t = utf8Strogo(b);
  return t.replace(/\r\n?/g, '\n');
}

/** bytes.decode('utf-8') строго: ошибка — UnicodeDecodeError с тем же текстом, что у CPython (байт, место, причина). */
function utf8Strogo(b) {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(b);
  } catch (e) { /* место и причина — ниже */ }
  let i = 0;
  const n = b.length;
  const beda = (start, konec, prichina) => {
    const chto = konec - start === 1 ? 'byte 0x' + b[start].toString(16).padStart(2, '0') + ' in position ' + start
      : pct('bytes in position %d-%d', [start, konec - 1]);
    return new PyError('UnicodeDecodeError', "'utf-8' codec can't decode " + chto + ': ' + prichina);
  };
  while (i < n) {
    const c = b[i];
    if (c < 0x80) { i++; continue; }
    let dl, lo = 0x80, hi = 0xbf;
    if (c >= 0xc2 && c <= 0xdf) dl = 2;
    else if (c >= 0xe0 && c <= 0xef) { dl = 3; if (c === 0xe0) lo = 0xa0; if (c === 0xed) hi = 0x9f; }
    else if (c >= 0xf0 && c <= 0xf4) { dl = 4; if (c === 0xf0) lo = 0x90; if (c === 0xf4) hi = 0x8f; }
    else throw beda(i, i + 1, 'invalid start byte');
    for (let k = 1; k < dl; k++) {
      if (i + k >= n) throw beda(i, n, 'unexpected end of data');
      const x = b[i + k];
      const [a, z] = k === 1 ? [lo, hi] : [0x80, 0xbf];
      if (x < a || x > z) throw beda(i, i + k, 'invalid continuation byte');
    }
    i += dl;
  }
  return '';
}

// json.load: ошибка разбора — текстом Python («Expecting value: line 1 column 1 (char 0)»)
function jsonOshibka(e, t) {
  const m = / char (\d+)$/.exec((e && e.message) || '');
  if (!(e instanceof PyError) || !m) return e;
  const i = Number(m[1]);
  const do_ = t.slice(0, i);
  const stroka = do_.split('\n').length;
  const kolonka = i - (do_.lastIndexOf('\n') + 1) + 1;
  return new PyError('JSONDecodeError', e.message.replace(/: char \d+$/, ': line ' + stroka + ' column ' + kolonka + ' (char ' + i + ')'));
}

/** json.load (utf-8-sig): словари — Map (повтор ключа — на первом месте, как dict), числа с точкой — PyFloat. */
function read_json(p) {
  const t = chitat_tekst(p, true);
  try {
    return json.loads(t, { floats: 'tag', maps: true });
  } catch (e) {
    throw jsonOshibka(e, t);
  }
}

Object.assign(E, { write_json, write_text, chitat_tekst, utf8Strogo, jsonOshibka, read_json });

// ---------------------------------------------------------------- слова человека файлом

E.RX_VVOD = re.compile('^@([A-Za-z][A-Za-z0-9_-]{0,39})$');

// bytes.decode('utf-16') строго: метка задаёт порядок байт и снимается; нечётный байт или одинокий суррогат — null
function utf16(b) {
  const le = b[0] === 0xff;
  if ((b.length - 2) % 2) return null;
  let out = '';
  for (let i = 2; i < b.length; i += 2) {
    const c = le ? b[i] | (b[i + 1] << 8) : (b[i] << 8) | b[i + 1];
    if (c >= 0xd800 && c <= 0xdbff) {
      const j = i + 2;
      if (j + 1 >= b.length) return null;
      const d = le ? b[j] | (b[j + 1] << 8) : (b[j] << 8) | b[j + 1];
      if (d < 0xdc00 || d > 0xdfff) return null;
      out += String.fromCharCode(c, d);
      i = j;
    } else if (c >= 0xdc00 && c <= 0xdfff) return null;
    else out += String.fromCharCode(c);
  }
  return out;
}

/** «@ключ» — текст файла .backlog/vvod/<ключ>.txt (слова человека не идут через оболочку); иначе — как есть. */
function vvod(value) {
  const m = E.RX_VVOD.match(T(value) ? value : '');
  if (!m) return value;
  const p = ospath.join('.backlog', 'vvod', m.group(1) + '.txt');
  const pp = p.split(path.sep).join('/');
  let b;
  try {
    b = fs.readFileSync(p);
  } catch (e) {
    throw new Refusal(10, 'VVOD', work(pct('Нет файла %s — запиши в него ответ человека своим инструментом записи '
      + 'файла и повтори команду.', [pp])));
  }
  let t;
  if ((b[0] === 0xff && b[1] === 0xfe) || (b[0] === 0xfe && b[1] === 0xff)) t = utf16(b);
  else {
    try {
      t = utf8Strogo(b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf ? b.subarray(3) : b);
    } catch (e) {
      t = null;
    }
  }
  if (t === null) {
    throw new Refusal(10, 'VVOD', work(pct('Файл %s не в UTF-8 — запиши его заново инструментом записи файла.', [pp])));
  }
  return snyat_kavychki(t.split('\r\n').join('\n'));
}

/** Снять кавычки, только если ими обёрнуто всё значение: «ООО «Завод»» → ООО «Завод», а ООО «Завод» — как есть. */
function snyat_kavychki(t) {
  t = str.strip(t);
  for (;;) {
    const cp = Array.from(t);                       // кодовые точки: len(t), t[0], t[-1] Python
    if (cp.length < 2) return t;
    const a = cp[0], z = cp[cp.length - 1];
    if (a === '«' && z === '»') {
      let d = 0;
      for (let i = 0; i < cp.length; i++) {
        d += (cp[i] === '«') - (cp[i] === '»');
        if (d === 0 && i < cp.length - 1) return t;
      }
    } else if (!(a === z && (a === '"' || a === "'") && !cp.slice(1, -1).includes(a))) {
      return t;
    }
    t = str.strip(cp.slice(1, -1).join(''));
  }
}

const RX_KLYUCH = re.compile('^[a-z][a-z0-9_.-]*$');

/** Аргументы «ключ=значение» → Map; значения «@ключ» — из файлов. Без «=» — список позиционных. */
function parse_kv(args) {
  const kv = new Map(), pos = [];
  for (const a of args) {
    const i = a.indexOf('=');
    const k = i < 0 ? a : a.slice(0, i);
    if (i >= 0 && RX_KLYUCH.match(k)) kv.set(k, vvod(a.slice(i + 1)));
    else pos.push(a);
  }
  return [kv, pos];
}

Object.assign(E, { utf16, vvod, snyat_kavychki, parse_kv });

// ---------------------------------------------------------------- числа и время по-русски

/** Число по общему правилу набора (razbor); пусто, не число и спорное → null. */
function parse_num(s) {
  try {
    return Z.chislo(s);
  } catch (e) {
    if (e instanceof Z.Otkaz) return null;
    throw e;
  }
}

/** float без дроби → int; PyFloat — числом JS. */
function intish(x) {
  if (x instanceof PyFloat) return Number.isInteger(x.v) ? (x.v === 0 ? 0 : x.v) : x;
  return x;
}

/** Число для человека: пробел между тысячами, запятая в дробной части. */
function fmt_num(x, digits = 1) {
  if (x === null || x === undefined) return '—';
  let v = kakChislo(x);
  if (v === null) throw new PyError('ValueError', "Unknown format code 'f' for object of type '" + tipPy(x) + "'");
  const flt = x instanceof PyFloat || !Number.isInteger(v);
  if (flt) v = pyRound(v, digits);
  if (Number.isInteger(v)) return pyFormat(v === 0 ? 0 : v, ',').split(',').join(' ');
  return pyFormat(v, ',.' + digits + 'f').split(',').join(' ').split('.').join(',');
}

/** Дата или время по общему правилу (ДД.ММ.ГГГГ, ISO, число дней Excel); не дата — null. */
function parse_dt(s) {
  try {
    return Z.vremya(s);
  } catch (e) {
    if (e instanceof Z.Otkaz) return null;
    throw e;
  }
}

/** Время → время с поясом. Без пояса — в поясе источника tz. → [время, был_ли_пояс]. */
function parse_ts(s, tz) {
  let m;
  try {
    m = Z.moment(s, tz);
  } catch (e) {
    if (!(e instanceof Z.Otkaz)) throw e;
    m = null;
  }
  if (m === null) return [null, false];
  return [m.dt, m.s_poyasom];
}

function parse_date(s) {
  const d = parse_dt(s);
  return d ? d.date() : null;
}

/** Время → «03.12.2026 14:05» в поясе самого значения. */
function fmt_ts(ts) {
  if (ts === null || ts === undefined) return '—';
  return ts.strftime('%d.%m.%Y %H:%M');
}

function fmt_day(d) {
  if (!T(d)) return '—';
  d = srez(pyStr(d), 0, 10);
  return pct('%s.%s.%s', [srez(d, 8, 10), srez(d, 5, 7), srez(d, 0, 4)]);
}

function dvaChasti(s) {
  const p = s.split(':');
  if (p.length !== 2) throw new PyError('ValueError', p.length < 2 ? 'not enough values to unpack (expected 2, got 1)'
    : 'too many values to unpack (expected 2)');
  return p;
}

function pyInt(x) {
  const s = str.strip(pyStr(x));
  if (!/^[+-]?\p{Nd}+(?:_\p{Nd}+)*$/u.test(s)) {
    throw new PyError('ValueError', "invalid literal for int() with base 10: " + pyRepr(pyStr(x)));
  }
  let v = 0;
  for (const ch of s) {
    if (!/\p{Nd}/u.test(ch)) continue;
    let c = ch.codePointAt(0), n = 0;
    while (/^\p{Nd}$/u.test(String.fromCodePoint(c - 1 - n))) n++;
    v = v * 10 + (n % 10);
  }
  return s[0] === '-' && v !== 0 ? -v : v;
}

function hm(s) {
  const [h, m] = dvaChasti(pyStr(s));
  return pyInt(h) * 60 + pyInt(m);
}

function valid_hm(s) {
  const m = re.match('^(\\d{1,2}):(\\d{2})$', str.strip(T(s) ? pyStr(s) : ''));
  return !!m && pyInt(m.group(1)) < 24 && pyInt(m.group(2)) < 60;
}

function norm_hm(s) {
  const [h, m] = dvaChasti(str.strip(pyStr(s)));
  return pyPercent('%02d:%02d', [pyInt(h), pyInt(m)]);
}

Object.assign(E, { parse_num, intish, fmt_num, parse_dt, parse_ts, parse_date, fmt_ts, fmt_day, pyInt, hm, valid_hm,
  norm_hm });

// ---------------------------------------------------------------- часовые пояса

E.RU_OFFSETS = new Map(Object.entries({
  'UTC': 0, 'Etc/UTC': 0, 'Europe/Kaliningrad': 2, 'Europe/Moscow': 3, 'Europe/Volgograd': 3, 'Europe/Kirov': 3,
  'Europe/Simferopol': 3, 'Europe/Samara': 4, 'Europe/Saratov': 4, 'Europe/Ulyanovsk': 4, 'Europe/Astrakhan': 4,
  'Asia/Yekaterinburg': 5, 'Asia/Omsk': 6, 'Asia/Novosibirsk': 7, 'Asia/Barnaul': 7, 'Asia/Tomsk': 7,
  'Asia/Novokuznetsk': 7, 'Asia/Krasnoyarsk': 7, 'Asia/Irkutsk': 8, 'Asia/Chita': 9, 'Asia/Yakutsk': 9,
  'Asia/Vladivostok': 10, 'Asia/Magadan': 11, 'Asia/Sakhalin': 11, 'Asia/Srednekolymsk': 11, 'Asia/Kamchatka': 12,
  'Asia/Anadyr': 12,
}));
E.BY_OFFSET = new Map([[0, 'UTC'], [2, 'Europe/Kaliningrad'], [3, 'Europe/Moscow'], [4, 'Europe/Samara'],
  [5, 'Asia/Yekaterinburg'], [6, 'Asia/Omsk'], [7, 'Asia/Novosibirsk'], [8, 'Asia/Irkutsk'], [9, 'Asia/Yakutsk'],
  [10, 'Asia/Vladivostok'], [11, 'Asia/Magadan'], [12, 'Asia/Kamchatka']]);

/** Слова человека о поясе → имя пояса или null. Понимает имя пояса, «МСК+2», «UTC+5». */
function resolve_zone(text) {
  const t = str.strip(T(text) ? text : '');
  for (const name of E.RU_OFFSETS.keys()) {
    if (str.lower(t) === str.lower(name)) return name;
  }
  const low = str.lower(t).split(' ').join('');
  let m = re.match('^(?:мск|msk)([+-])(\\d{1,2})$', low);
  if (m) return g(E.BY_OFFSET, 3 + pyInt(m.group(2)) * (m.group(1) === '+' ? 1 : -1));
  if (['мск', 'msk', 'москва'].includes(low)) return 'Europe/Moscow';
  m = re.match('^(?:utc|gmt)?([+-])(\\d{1,2})(?::?00)?$', low);
  if (m) return g(E.BY_OFFSET, pyInt(m.group(2)) * (m.group(1) === '+' ? 1 : -1));
  return null;
}

/** Пояс по имени: zoneinfo, а без базы поясов — постоянное смещение российского пояса. */
function get_tz(name) {
  if (E.USE_ZONEINFO) {
    try {
      return dt.ZoneInfo(name);
    } catch (e) {
      if (e instanceof Refusal) throw e;          // нет базы поясов на машине или нет такого пояса — дальше по таблице
    }
  }
  heshiruemoe(name);
  if (E.RU_OFFSETS.has(name)) return new dt.PyTimezone(new dt.PyTimedelta({ hours: E.RU_OFFSETS.get(name) }), name);
  throw new Refusal(10, 'TZ', work(pct('Пояс «%s» не найден на этой машине. Попроси человека назвать смещение от Москвы '
    + '(«МСК+2») и запиши его командой profile set tz=…', [name])));
}

Object.assign(E, { resolve_zone, get_tz });

// ---------------------------------------------------------------- таблица чисел

/** Строка на каждое число, которое печатается: значение, источник и фильтр, который его дал. */
class Figures {
  constructor() {
    this.rows = new Map();
  }

  add(fid, label, value, source, filt) {
    if (this.rows.has(fid)) throw new PyError('ValueError', 'повтор числа ' + fid);
    const v = kakChislo(value);
    if (value instanceof PyFloat || (typeof value === 'number' && !Number.isInteger(value))) {
      value = pyRound(v, 2);
      if (Number.isInteger(value)) value = value === 0 ? 0 : value;
      else value = new PyFloat(value);
    }
    this.rows.set(fid, M([['id', fid], ['figure', label], ['value', value], ['source', source], ['filter', filt]]));
    return value;
  }

  values() {
    const out = new Set();
    for (const r of this.rows.values()) if (r.get('value') !== null && r.get('value') !== undefined) out.add(pyStr(r.get('value')));
    return out;
  }

  write(put) {
    const stroki = [Figures.FIELDS.slice()];
    for (const r of this.rows.values()) {
      const v = r.get('value');
      stroki.push(Figures.FIELDS.map((k) => (k === 'value' ? (v === null || v === undefined ? 'не вычисляется' : v) : r.get(k))));
    }
    const t = csv.writeRows(stroki, { delimiter: ';' });
    os_(() => fs.writeFileSync(put, '\ufeff' + t), put);
  }

  table() {
    const out = ['| Число | Значение | Источник и фильтр |', '|---|---|---|'];
    for (const r of this.rows.values()) {
      const v = r.get('value') === null || r.get('value') === undefined ? 'не вычисляется' : r.get('value');
      out.push(pct('| %s | %s | %s; %s |', [r.get('figure'), v, r.get('source'), r.get('filter')]));
    }
    return out.join('\n');
  }
}
Figures.FIELDS = ['id', 'figure', 'value', 'source', 'filter'];
E.Figures = Figures;
