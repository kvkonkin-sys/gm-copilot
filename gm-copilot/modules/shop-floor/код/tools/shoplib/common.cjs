'use strict';
// Общее для программ цеха на JS — перенос common.py (эталон — он, рядом): отказ, папки, ответ по протоколу, числа и
// даты по-русски, часовые пояса. Node 18+, CommonJS, без пакетов. Правила — в шапке common.py, здесь не повторяются.
//
// Чем JS отличается от Python и как это держится:
// - Словари — Map (порядок вставки). read_json отдаёт Map и PyFloat для чисел с точкой («1.0» остаётся float, как у
//   json Python). Строгие ходы Python: I(d, k) — d[k] (KeyError, TypeError), G(d, k) — d.get(k) (AttributeError у не
//   словаря); g(d, k) — мягкий get (не словарь — None). Помощники — те же, что в bdlib/common.cjs модуля поломки
//   (модули ставятся порознь, поэтому у каждого своя копия).
// - USE_ZONEINFO, SETTER, ENTERPRISE_SET — свойства module.exports, читаются в момент вызова: их ставят profile.load и
//   тесты, как common.SETTER у Python.
// - module_command(module, prog): программа на JS (*.cjs) зовётся Node и run.cjs ядра, на Python (*.py) — Python и
//   run.py; общий профиль предприятия — tools/profile.cjs (перенесён, w3-07).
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
const { PyError, PyFloat, pyPercent, pyPrint, pyStr, pyRepr, pyRound, pyFormat, json, re, str, dt, ospath } = sovm;
const Z = require('./razbor.cjs');

const E = module.exports;
E._sovm = sovm;                      // модулям shoplib — тот же модуль совместимости, без второго поиска
E.Z = Z;
const WIN = process.platform === 'win32';

E.MODULE = 'shop-floor';
E.KB = 'База-знаний-продукта';
E.FALLBACK_DIR = '.shop-floor';      // и ответ программы, и запасная папка данных
E.ANSWER_FILE = 'otvet.md';
E.PROTOCOL = 'SF';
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

/** Папка данных модуля: там, где его данные уже лежат; иначе в базе знаний, если она есть, иначе запасная. */
const data_dir = () => papka_moda(E.KB, E.MODULE);

// os.makedirs(p, exist_ok=True): путь занят файлом — FileExistsError, как у Python
function makedirs(p) {
  os_(() => fs.mkdirSync(p, { recursive: true }), p);
  if (!ospath.isdir(p)) os_(() => fs.mkdirSync(p), p);
}

/** os.path.splitext(p)[1] Python: расширение последней части пути (точки в начале имени — не расширение). */
function rasshirenie(p) {
  const imya = p.split(/[\\/]/).pop();
  const i = imya.lastIndexOf('.');
  if (i <= 0) return '';
  return /^\.+$/.test(imya.slice(0, i)) ? '' : imya.slice(i);
}

/** Путь в папке данных; make — создать папку (у пути с расширением — его папку). */
function path_in(...parts) {
  let make = true;
  if (parts.length && parts[parts.length - 1] !== null && typeof parts[parts.length - 1] === 'object') {
    make = parts.pop().make !== false;
  }
  const p = ospath.join(data_dir(), ...parts);
  if (make) {
    try {
      makedirs(rasshirenie(p) ? ospath.dirname(p) : p);
    } catch (e) {
      if (oshibkaOs(e)) throw new Refusal(12, 'ENV', say(pct('В папку данных цеха нельзя писать: %s.', [strOs(e)])));
      throw e;
    }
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

/** Ответ по протоколу: файл ответа и строка «SF <код> <слово> <файл>». */
function answer(code, word, text) {
  makedirs(E.FALLBACK_DIR);
  const p = ospath.join(E.FALLBACK_DIR, E.ANSWER_FILE);
  os_(() => fs.writeFileSync(p, str.rstrip(text) + '\n'), p);
  pyPrint(pyPercent('%s %d %s %s', [E.PROTOCOL, code, word, show(p)]));
  return code;
}

const say = (text, then = '') => pct('СКАЖИ ЧЕЛОВЕКУ дословно:\n«%s»\n\n%s', [text, T(then) ? then : 'Больше ничего не делай.\n']);

Object.assign(E, { papka_moda, data_dir, makedirs, rasshirenie, path_in, relpathPy, show, answer, say });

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

/** Начало команды для программы на JS: Node пакета (launch.node ядра), в исходниках — Node, что запустил программу. */
function _node() {
  const [L] = _launch();
  if (L) return L.node();
  return '"' + process.execPath.replace(/\\/g, '/') + '"';
}

/** Начало команды для программы на Python: в пакете — обёртка py.cjs в GigaCowork или Python установки; в исходниках —
 *  Python из PATH. */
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

/** Готовая команда программы другого модуля набора: в установленном пакете — через run.cjs (программа .cjs) или run.py
 *  (программа .py) ядра, в исходниках — прямо файлом модуля; программы нет — null (тогда команды в ответе нет). */
function module_command(module, prog) {
  const js = prog.endsWith('.cjs');
  const py = js ? _node() : _python();
  let mods = __dirname;                         // <модули>/shop-floor/код/tools/shoplib
  for (let i = 0; i < 4; i++) mods = path.dirname(mods);
  const run = path.join(path.dirname(mods), 'backlog', 'tools', js ? 'run.cjs' : 'run.py');
  const direct = path.join(mods, module, 'код', ...prog.split('/'));
  if (ospath.isfile(run) && ospath.isfile(direct)) return pct('%s "%s" %s %s', [py, run.replace(/\\/g, '/'), module, prog]);
  if (ospath.isfile(direct)) return pct('%s "%s"', [py, direct.replace(/\\/g, '/')]);
  return null;
}

// команда записи ответа о площадке: свой профиль цеха или общий профиль предприятия (его ставит profile.load)
E.SETTER = 'shop.py profile set';
E.ENTERPRISE_SET = null;   // ставит profile.load: готовая команда «… enterprise tools/profile.cjs set» или null
E.ENTERPRISE_PROG = 'tools/profile.cjs';

/** Команда записи в общий профиль предприятия — готовая к запуску; программы нет — null. */
function enterprise_set() {
  const c = module_command('enterprise', E.ENTERPRISE_PROG);
  return c ? c + ' set' : null;
}

/** Вопрос человеку; ответ — файлом, потом команда записи (своя command или «profile set ключ=@ключ»). */
function ask(question, key, then, command = null) {
  let run;
  if (T(command)) run = pct('запусти: %s', [command]);
  else if (T(E.SETTER)) run = pct('запусти: %s %s=@%s', [E.SETTER, key, key]);
  else {   // общий профиль есть, а его программы в наборе нет: команды не выдумываем
    run = 'ответ пишется в общий профиль предприятия, а его программы рядом нет — скажи человеку, что ответ '
      + 'нужно записать в профиль предприятия, и остановись';
  }
  return pct('СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением, без своих добавлений:\n«%s»\n\n'
    + 'Его ответ запиши как есть своим инструментом записи файла в .backlog/vvod/%s.txt (без кавычек) и '
    + '%s\nПотом: %s\n', [question, key, run, then]);
}

const work = (text) => pct('ТВОЯ РАБОТА, человека не спрашивай.\n%s\n', [text]);

Object.assign(E, { _launch, _node, _python, module_command, enterprise_set, ask, work });

// ---------------------------------------------------------------- файлы

/** Атомарная запись: во временный файл рядом, затем замена — повтор перезаписывает целиком. */
function write_json(p, obj) {
  const tmp = p + '.tmp';
  const t = json.dumps(obj, { ensureAscii: false, indent: 1 }) + '\n';
  os_(() => fs.writeFileSync(tmp, t), tmp);
  os_(() => fs.renameSync(tmp, p), tmp, p);
}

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

/** json.load (utf-8, как open(p, encoding='utf-8') у Python): словари — Map, числа с точкой — PyFloat. Метка BOM в
 *  начале — JSONDecodeError, как у Python. */
function read_json(p) {
  const t = chitat_tekst(p, false);
  if (t.startsWith('\ufeff')) {
    throw new PyError('JSONDecodeError', 'Unexpected UTF-8 BOM (decode using utf-8-sig): line 1 column 1 (char 0)');
  }
  return loads_py(t);
}

/** json.loads Python: словари — Map, числа с точкой — PyFloat; ошибка — текстом Python. */
function loads_py(t) {
  try {
    return json.loads(t, { floats: 'tag', maps: true });
  } catch (e) {
    throw jsonOshibka(e, t);
  }
}

Object.assign(E, { write_json, chitat_tekst, utf8Strogo, jsonOshibka, read_json, loads_py });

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
  return str.strip(str.strip(str.strip(t.split('\r\n').join('\n')), '«»"\''));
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

Object.assign(E, { utf16, vvod, parse_kv });

// ---------------------------------------------------------------- числа по-русски

/** Число по общему правилу набора (razbor); пусто, не число и спорное → null. */
function parse_num(s) {
  try {
    return Z.chislo(s);
  } catch (e) {
    if (e instanceof Z.Otkaz) return null;
    throw e;
  }
}

/** float без дроби → int (число JS); float с дробью — PyFloat (так json и str() Python печатают его как float). Число
 *  JS с дробью — тоже float Python. Не число — как есть. */
function intish(x) {
  if (x instanceof PyFloat) return Number.isInteger(x.v) ? (x.v === 0 ? 0 : x.v) : x;
  if (typeof x === 'number' && !Number.isInteger(x) && Number.isFinite(x)) return new PyFloat(x);
  if (typeof x === 'number' && x === 0) return 0;
  return x;
}

/** Число значения: PyFloat — его число, прочее — как есть. */
const N = (x) => (x instanceof PyFloat ? x.v : x);

/** Число для человека: пробел между тысячами, запятая в дробной части. */
function fmt_num(x, digits = null) {
  if (x === null || x === undefined) return '—';
  x = intish(x);
  if (typeof x === 'boolean') x = x ? 1 : 0;
  if (typeof x === 'number' && Number.isInteger(x)) return pyFormat(x, ',').split(',').join(' ');
  const v = kakChislo(x);
  if (v === null && (digits === null || digits === undefined)) {
    throw new PyError('TypeError', "bad operand type for abs(): '" + tipPy(x) + "'");
  }
  if (v === null) throw new PyError('ValueError', "Unknown format code 'f' for object of type '" + tipPy(x) + "'");
  if (digits === null || digits === undefined) digits = Math.abs(v) >= 1000 ? 0 : (Math.abs(v) >= 10 ? 1 : 2);
  return pyFormat(v, ',.' + digits + 'f').split(',').join(' ').split('.').join(',');
}

/** 2026-12-03 → 03.12.2026. */
function fmt_day(d) {
  if (!T(d)) return '—';
  d = srez(pyStr(d), 0, 10);
  return pct('%s.%s.%s', [srez(d, 8, 10), srez(d, 5, 7), srez(d, 0, 4)]);
}

/** Время с поясом → «03.12.2026 14:05» в поясе самого значения; строка — разобрать ISO, не вышло — как есть. */
function fmt_ts(ts) {
  if (ts === null || ts === undefined) return '—';
  if (typeof ts === 'string') {
    try {
      ts = dt.PyDateTime.fromisoformat(ts);
    } catch (e) {
      if (e instanceof PyError && e.pyType === 'ValueError') return ts;
      throw e;
    }
  }
  if (!(ts instanceof dt.PyDate)) throw new PyError('AttributeError', "'" + tipPy(ts) + "' object has no attribute 'strftime'");
  return ts.strftime('%d.%m.%Y %H:%M');
}

Object.assign(E, { parse_num, intish, N, fmt_num, fmt_day, fmt_ts });

// ---------------------------------------------------------------- даты и время

/** Дата или время по общему правилу (ДД.ММ.ГГГГ, ISO, число дней Excel); не дата — null. */
function _parse_dt(s) {
  try {
    return Z.vremya(s);
  } catch (e) {
    if (e instanceof Z.Otkaz) return null;
    throw e;
  }
}

function parse_date(s) {
  const d = _parse_dt(s);
  return d ? d.date() : null;
}

/** Время из выгрузки → время с поясом. Без пояса — в поясе источника tz. → [время, был_ли_пояс]. */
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

Object.assign(E, { _parse_dt, parse_date, parse_ts, pyInt, hm, valid_hm, norm_hm });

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
E.CITIES = new Map(Object.entries({
  'калининград': 'Europe/Kaliningrad', 'москва': 'Europe/Moscow', 'мск': 'Europe/Moscow',
  'санкт-петербург': 'Europe/Moscow', 'петербург': 'Europe/Moscow', 'нижний новгород': 'Europe/Moscow',
  'казань': 'Europe/Moscow', 'воронеж': 'Europe/Moscow', 'ростов-на-дону': 'Europe/Moscow',
  'волгоград': 'Europe/Volgograd', 'самара': 'Europe/Samara', 'тольятти': 'Europe/Samara',
  'саратов': 'Europe/Saratov', 'ульяновск': 'Europe/Ulyanovsk', 'ижевск': 'Europe/Samara',
  'екатеринбург': 'Asia/Yekaterinburg', 'челябинск': 'Asia/Yekaterinburg', 'пермь': 'Asia/Yekaterinburg',
  'уфа': 'Asia/Yekaterinburg', 'тюмень': 'Asia/Yekaterinburg', 'оренбург': 'Asia/Yekaterinburg',
  'курган': 'Asia/Yekaterinburg', 'омск': 'Asia/Omsk', 'новосибирск': 'Asia/Novosibirsk',
  'барнаул': 'Asia/Barnaul', 'томск': 'Asia/Tomsk', 'кемерово': 'Asia/Novokuznetsk',
  'новокузнецк': 'Asia/Novokuznetsk', 'красноярск': 'Asia/Krasnoyarsk', 'иркутск': 'Asia/Irkutsk',
  'чита': 'Asia/Chita', 'якутск': 'Asia/Yakutsk', 'владивосток': 'Asia/Vladivostok',
  'хабаровск': 'Asia/Vladivostok', 'магадан': 'Asia/Magadan', 'южно-сахалинск': 'Asia/Sakhalin',
  'петропавловск-камчатский': 'Asia/Kamchatka', 'анадырь': 'Asia/Anadyr',
}));

// пояс площадки словами, как говорят на производстве: «в 06:00 по Самаре»
E.PO_VREMENI = new Map(Object.entries({
  'Europe/Kaliningrad': 'по Калининграду', 'Europe/Moscow': 'по Москве', 'Europe/Volgograd': 'по Волгограду',
  'Europe/Kirov': 'по Кирову', 'Europe/Simferopol': 'по Симферополю', 'Europe/Samara': 'по Самаре',
  'Europe/Saratov': 'по Саратову', 'Europe/Ulyanovsk': 'по Ульяновску', 'Europe/Astrakhan': 'по Астрахани',
  'Asia/Yekaterinburg': 'по Екатеринбургу', 'Asia/Omsk': 'по Омску', 'Asia/Novosibirsk': 'по Новосибирску',
  'Asia/Barnaul': 'по Барнаулу', 'Asia/Tomsk': 'по Томску', 'Asia/Novokuznetsk': 'по Новокузнецку',
  'Asia/Krasnoyarsk': 'по Красноярску', 'Asia/Irkutsk': 'по Иркутску', 'Asia/Chita': 'по Чите',
  'Asia/Yakutsk': 'по Якутску', 'Asia/Vladivostok': 'по Владивостоку', 'Asia/Magadan': 'по Магадану',
  'Asia/Sakhalin': 'по Сахалину', 'Asia/Srednekolymsk': 'по Среднеколымску', 'Asia/Kamchatka': 'по Камчатке',
  'Asia/Anadyr': 'по Анадырю', 'UTC': 'по UTC', 'Etc/UTC': 'по UTC',
}));

/** Europe/Samara → «по Самаре»; незнакомый пояс — «по поясу <имя>». */
function po_vremeni(tz) {
  heshiruemoe(tz);
  return g(E.PO_VREMENI, tz) || pct('по поясу %s', [tz]);
}

/** «04.12.2026 18:40» → «04.12, 18:40», если год тот же, что у суток отчёта; иначе как есть. */
function kratko(ts, god = null) {
  const s = T(ts) ? strVse(ts) : '';
  const m = re.match('^(\\d\\d\\.\\d\\d)\\.(\\d{4})(?: (\\d\\d:\\d\\d))?$', s);
  if (!m || (T(god) && m.group(2) !== strVse(god))) return s;
  return m.group(1) + (m.group(3) ? ', ' + m.group(3) : '');
}

/** Слова человека о поясе → имя IANA или null. Понимает имя IANA, город, «МСК+2», «UTC+5», «+05:00». */
function resolve_zone(text) {
  const t = str.strip(T(text) ? text : '');
  if (!t) return null;
  for (const name of E.RU_OFFSETS.keys()) {
    if (str.lower(t) === str.lower(name)) return name;
  }
  let low = str.lower(t).split('ё').join('е');
  low = str.strip(re.sub('^(г\\.|город)\\s*', '', low), ' .');
  if (E.CITIES.has(low)) return E.CITIES.get(low);
  let m = re.match('^(?:мск|msk)\\s*([+-])\\s*(\\d{1,2})$', low.split(' ').join(''));
  if (m) {
    const off = 3 + (m.group(1) === '+' ? pyInt(m.group(2)) : -pyInt(m.group(2)));
    return g(E.BY_OFFSET, off);
  }
  m = re.match('^(?:utc|gmt)?\\s*([+-])\\s*(\\d{1,2})(?::?00)?$', low.split(' ').join(''));
  if (m) return g(E.BY_OFFSET, pyInt(m.group(2)) * (m.group(1) === '+' ? 1 : -1));
  if (re.match('^[A-Za-z]+/[A-Za-z_]+$', t) && E.USE_ZONEINFO) {
    try {
      dt.ZoneInfo(t);
      return t;
    } catch (e) {          // имя не найдено: человеку переспросить
      return null;
    }
  }
  return null;
}

/** Пояс по имени IANA: zoneinfo, а без базы поясов — постоянное смещение российского пояса. */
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
  throw new Refusal(10, 'TZ', work(pct('Пояс «%s» не найден на этой машине: нет базы поясов. Попроси человека назвать '
    + 'город или смещение от Москвы и запиши его командой profile set tz=…', [name])));
}

Object.assign(E, { po_vremeni, kratko, resolve_zone, get_tz });
