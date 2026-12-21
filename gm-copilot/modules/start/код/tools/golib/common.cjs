'use strict';
// Общее для программы входа на JS — перенос common.py (эталон — он, рядом): отказ, ответ по протоколу, слова человека
// файлом, вопрос с вариантами в файле. Node 18+, CommonJS, без пакетов. Правила — в шапке common.py.
//
// Чем JS отличается от Python и как это держится:
// - Файл вопроса читается в Map (json.loads sovm, числа с точкой — PyFloat): обращения к нему строгие (pget, pidx,
//   pobhod) — битый файл роняет JS там же, где Python, с тем же именем ошибки.
// - Ошибки ОС — объекты Node (code, syscall); strOs() пишет их как str(OSError) Python для open():
//   «[Errno N] текст: 'путь'». У ошибок Win32 (WinError) Python пишет текст Windows на языке системы — его JS не
//   повторяет.
// - Строгие ходы Python (T, pget, pidx, pobhod, pyStrVse, pct, pjoin) — свои, малые: программа входа не зависит от
//   модуля «Профиль предприятия» (его может не быть в наборе).
const fs = require('fs');
const path = require('path');

// sovm: в исходниках — co-cpo/backlog/js/sovm/, в пакете — backlog/tools/sovm/ (кладёт сборка) или рядом (sovm/).
function najtiSovm() {
  let d = __dirname;
  for (;;) {
    for (const k of [['sovm'], ['backlog', 'tools', 'sovm'], ['js', 'sovm'], ['tools', 'sovm']]) {
      const p = path.join(d, ...k, 'sovm.cjs');
      if (fs.existsSync(p)) return p;
    }
    const v = path.dirname(d);
    if (v === d) throw new Error('golib/common.cjs: не найден модуль совместимости sovm (sovm/sovm.cjs)');
    d = v;
  }
}
const sovm = require(najtiSovm());
const { PyError, PyFloat, pyPercent, pyPrint, pyStr, pyRepr, json, re, str, ospath } = sovm;

const E = module.exports;
E._sovm = sovm;                      // модулям golib и start.cjs — тот же модуль совместимости
const WIN = process.platform === 'win32';

E.PROTOCOL = 'GO';
E.DIR = '.start';                    // ответ программы и последний заданный вопрос — служебное, не данные предприятия
E.ANSWER_FILE = 'otvet.md';
E.QUESTION_FILE = 'vopros.json';
// модуль «Профиль предприятия» — соседняя папка модулей: в исходниках postavka/, в пакете modules/ (как в start.py)
E.ENTERPRISE = path.join(__dirname, '..', '..', '..', '..', 'enterprise', 'код', 'tools');

/** Команда не выполнена: код протокола, слово и текст ответа. */
class Refusal extends Error {
  constructor(code, word, text) {
    super(text);
    this.name = 'Refusal';
    this.code = code; this.word = word; this.text = text;
  }
}
E.Refusal = Refusal;

// ---------------------------------------------------------------- как у Python: истинность, равенство, обращения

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
  return a === b;
}

function heshiruemoe(k) {
  if (Array.isArray(k) || k instanceof Map || k instanceof Set) throw new PyError('TypeError', "unhashable type: '" + tipPy(k) + "'");
}

/** x.get(k) Python: не словарь — AttributeError. */
function pget(x, k, d = null) {
  if (!(x instanceof Map)) throw new PyError('AttributeError', "'" + tipPy(x) + "' object has no attribute 'get'");
  heshiruemoe(k);
  return x.has(k) ? x.get(k) : d;
}

/** x[k] Python со строковым ключом: словарь без ключа — KeyError; не словарь — TypeError. */
function pidx(x, k) {
  if (!(x instanceof Map)) throw new PyError('TypeError', "'" + tipPy(x) + "' object is not subscriptable by key");
  heshiruemoe(k);
  if (!x.has(k)) throw new PyError('KeyError', pyStrVse(k));
  return x.get(k);
}

/** for x in c: словарь — ключи, строка — символы, список — элементы; прочее — TypeError. */
function pobhod(c) {
  if (Array.isArray(c)) return c;
  if (c instanceof Map) return [...c.keys()];
  if (typeof c === 'string') return Array.from(c);
  throw new PyError('TypeError', "'" + tipPy(c) + "' object is not iterable");
}

/** len(x) Python. */
function plen(x) {
  if (typeof x === 'string') return Array.from(x).length;
  if (Array.isArray(x)) return x.length;
  if (x instanceof Map) return x.size;
  throw new PyError('TypeError', "object of type '" + tipPy(x) + "' has no len()");
}

/** str() Python: списки и словари — их repr (строки внутри — в кавычках). */
function pyStrVse(v) {
  if (Array.isArray(v)) return '[' + v.map(pyReprVse).join(', ') + ']';
  if (v instanceof Map) return '{' + [...v].map(([k, x]) => pyReprVse(k) + ': ' + pyReprVse(x)).join(', ') + '}';
  return pyStr(v === undefined ? null : v);
}
function pyReprVse(v) { return typeof v === 'string' ? pyRepr(v) : pyStrVse(v); }

/** '…' % (…) Python: списки и словари под %s — их repr; под %d такой аргумент — TypeError, как у Python. */
function pct(fmt, args) {
  const a = (Array.isArray(args) ? args : [args]).map((v) => {
    if (Array.isArray(v) || v instanceof Map) {
      const s = new String(pyStrVse(v));               // объект-строка: %s даёт текст, %d — TypeError
      s.toString = () => pyStrVse(v);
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
function cmpPy(a, b) {
  const x = Array.from(a), y = Array.from(b);
  for (let i = 0; i < x.length && i < y.length; i++) {
    const p = x[i].codePointAt(0), q = y[i].codePointAt(0);
    if (p !== q) return p < q ? -1 : 1;
  }
  return x.length - y.length;
}

/** x.lower() Python: не строка — AttributeError; строка — str.lower sovm (конечная сигма, Юникод Python 3.13). */
function lower(x) {
  if (typeof x !== 'string') throw new PyError('AttributeError', "'" + tipPy(x) + "' object has no attribute 'lower'");
  return str.lower(x);
}

Object.assign(E, { tipPy, T, ravno, heshiruemoe, pget, pidx, pobhod, plen, pyStrVse, pct, pjoin, cmpPy, lower });

// ---------------------------------------------------------------- ошибки ОС

/** OSError Python — ошибка файловой системы: PyError с osError (из eplib) или ошибка fs Node (code и syscall). */
const oshibkaOs = (e) => !!e && ((e instanceof PyError && e.osError === true)
  || (typeof e.code === 'string' && typeof e.syscall === 'string'));

/** Вызов fs: ошибка Node помнит путь, как его передал код (у Python он в str(OSError); Node пишет свой). */
function os_(fn, put, put2) {
  try {
    return fn();
  } catch (e) {
    if (e && typeof e.code === 'string' && e.syscall) { e.filename = put; e.filename2 = put2; }
    throw e;
  }
}

// str(OSError) Python: «[Errno N] текст: 'путь'». Номера и тексты — C-библиотеки (open() у Python и на Windows идёт
// через неё); каталог вместо файла на Windows — «Permission denied», как у Python.
const ERRNO = { EPERM: [1, 'Operation not permitted'], ENOENT: [2, 'No such file or directory'],
  EACCES: [13, 'Permission denied'], EEXIST: [17, 'File exists'], ENOTDIR: [20, 'Not a directory'],
  EISDIR: [21, 'Is a directory'], EINVAL: [22, 'Invalid argument'] };

function strOs(e) {
  const kod = e.code === 'EISDIR' && WIN ? 'EACCES' : e.code;
  const z = ERRNO[kod];
  if (!z) return String(e.message);
  const f = e.filename !== undefined ? e.filename : e.path;
  const f2 = e.filename2 !== undefined ? e.filename2 : e.dest;
  let s = '[Errno ' + z[0] + '] ' + z[1];
  if (typeof f === 'string') s += ': ' + pyRepr(f) + (typeof f2 === 'string' ? ' -> ' + pyRepr(f2) : '');
  return s;
}

// traceback.format_exc(limit=3) Python — здесь стек JS: три кадра и последняя строка «Тип: текст»
function formatExc(e) {
  const tip = e instanceof PyError ? e.pyType : (e && e.name) || 'Error';
  const text = e && e.message !== undefined ? String(e.message) : String(e);
  const kadry = String((e && e.stack) || '').split('\n').filter((s) => /^\s+at /.test(s)).slice(0, 3).reverse()
    .map((s) => {
      const m = /^\s+at (?:(.*?) \()?(.*?):(\d+):\d+\)?$/.exec(s);
      return m ? '  File "' + m[2] + '", line ' + m[3] + ', in ' + (m[1] || '<module>') + '\n' : '  ' + s.trim() + '\n';
    });
  return 'Traceback (most recent call last):\n' + kadry.join('') + tip + (text ? ': ' + text : '') + '\n';
}

Object.assign(E, { oshibkaOs, os_, strOs, formatExc });

// ---------------------------------------------------------------- ответ по протоколу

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

/** Ответ по протоколу: файл ответа и строка «GO <код> <слово> <файл>». */
function answer(code, word, text) {
  os_(() => fs.mkdirSync(E.DIR, { recursive: true }), E.DIR);
  const p = ospath.join(E.DIR, E.ANSWER_FILE);
  os_(() => fs.writeFileSync(p, str.rstrip(text) + '\n'), p);
  pyPrint(pyPercent('%s %d %s %s', [E.PROTOCOL, code, word, show(p)]));
  return code;
}

const say = (text, then = '') => pyPercent('СКАЖИ ЧЕЛОВЕКУ дословно:\n«%s»\n\n%s', [text, T(then) ? then : 'Больше ничего не делай.\n']);
const ask = (question, then) => pyPercent('СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением, без своих добавлений:\n«%s»\n\n%s', [question, then]);
const work = (text) => pyPercent('ТВОЯ РАБОТА, человека не спрашивай.\n%s\n', [text]);

Object.assign(E, { show, answer, say, ask, work });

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

// bytes.decode('utf-8') строго; sig — одна метка снимается (utf-8-sig)
function utf8(b, sig) {
  if (sig && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) b = b.subarray(3);
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(b);
  } catch (e) {
    return null;
  }
}

/** «@ключ» — текст файла .backlog/vvod/<ключ>.txt (слова человека не идут через оболочку); иначе — как есть. */
function vvod(value) {
  const m = E.RX_VVOD.match(T(value) ? value : '');
  if (!m) return value;
  const p = ospath.join('.backlog', 'vvod', m.group(1) + '.txt');
  const pp = p.split(ospath.SEP).join('/');
  let b;
  try {
    b = fs.readFileSync(p);
  } catch (e) {
    if (!oshibkaOs(e)) throw e;
    throw new Refusal(10, 'VVOD', work(pyPercent('Нет файла %s — запиши в него слова человека как есть своим инструментом '
      + 'записи файла и повтори команду.', [pp])));
  }
  const t = (b[0] === 0xff && b[1] === 0xfe) || (b[0] === 0xfe && b[1] === 0xff) ? utf16(b) : utf8(b, true);
  if (t === null) {
    throw new Refusal(10, 'VVOD', work(pyPercent('Файл %s не в UTF-8 — запиши его заново инструментом записи файла.', [pp])));
  }
  return str.strip(t.split('\r\n').join('\n'));
}

const RX_KV = re.compile('^([a-z]+)=(.*)$', re.S);

/** ключ=значение (значение «@ключ» — из файла); ключ не из allowed — отказ 11. → Map. */
function parse_kv(args, allowed) {
  const kv = new Map();
  for (const a of args) {
    const m = RX_KV.match(a);
    if (!m || !allowed.includes(m.group(1))) {
      throw new Refusal(11, 'USAGE', work(pyPercent('Неверный вызов: «%s». Можно: %s.', [
        a, allowed.map((k) => k + '=…').join(', ')])));
    }
    kv.set(m.group(1), vvod(m.group(2)));
  }
  return kv;
}

Object.assign(E, { vvod, parse_kv });

// ---------------------------------------------------------------- вопрос с вариантами

/** Варианты последнего вопроса человеку: [{n, target, words}] — их разбирает команда pick. */
function save_question(kind, options, words = '') {
  os_(() => fs.mkdirSync(E.DIR, { recursive: true }), E.DIR);
  const p = ospath.join(E.DIR, E.QUESTION_FILE);
  const tmp = p + '.tmp';
  const q = new Map([['kind', kind], ['words', words], ['options', options]]);
  os_(() => fs.writeFileSync(tmp, json.dumps(q, { ensureAscii: false, indent: 1 })), tmp);
  os_(() => fs.renameSync(tmp, p), tmp, p);
}

/** Последний вопрос из файла: словарь с options-списком или null (нет файла, битый, не той формы). */
function load_question() {
  const p = ospath.join(E.DIR, E.QUESTION_FILE);
  let q;
  try {
    const t = utf8(fs.readFileSync(p), false);
    if (t === null) return null;                               // UnicodeDecodeError — ValueError у Python
    q = json.loads(t.replace(/\r\n?/g, '\n'), { floats: 'tag', maps: true });
  } catch (e) {
    if (oshibkaOs(e) || (e instanceof PyError && e.pyType === 'JSONDecodeError')) return null;
    throw e;
  }
  return q instanceof Map && Array.isArray(q.get('options')) ? q : null;
}

function clear_question() {
  try {
    fs.unlinkSync(ospath.join(E.DIR, E.QUESTION_FILE));
  } catch (e) {
    if (!oshibkaOs(e)) throw e;
  }
}

Object.assign(E, { save_question, load_question, clear_question });
