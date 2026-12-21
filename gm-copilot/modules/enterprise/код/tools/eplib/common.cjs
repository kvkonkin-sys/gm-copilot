'use strict';
// Общее для программы профиля на JS — перенос common.py (эталон — он, рядом): отказ, папки, ответ по протоколу,
// слова человека файлом, числа, даты, пояса. Node 18+, CommonJS, без пакетов. Правила — в шапке common.py.
//
// Чем JS отличается от Python и как это держится:
// - Словари — Map (порядок вставки, ключи-числа на своих местах, ключ «__proto__» — обычный). read_json отдаёт Map и
//   PyFloat для чисел с точкой («1.0» остаётся float, как у json Python); kMap(x) переводит объект JS в такие Map.
// - Таблицы (RU_OFFSETS, BY_OFFSET, CITIES) — Map; BY_OFFSET — с ключами-числами.
// - TODAY и NOW — свойства module.exports, читаются в момент вызова: тесты ставят их, как common.TODAY = … в Python.
// - Ошибки ОС — PyError с pyType как type(e).__name__ у Python (FileNotFoundError, PermissionError…) и osError = true.
// - offset_hours по базе поясов (Intl) отдаёт PyFloat, как float Python; по таблице — целое.
// - Пояс по имени — ZoneInfo sovm: регистр и форма имени там как у Python машины («asia/kolkata» — нет такого).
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
const { PyError, PyFloat, pyPercent, pyPrint, pyStr, json, re, str, dt, ospath } = sovm;
const Z = require('./razbor.cjs');

const E = module.exports;
E._sovm = sovm;                      // модулям eplib — тот же модуль совместимости, без второго поиска
const WIN = process.platform === 'win32';

E.MODULE = 'enterprise';
E.KB = 'База-знаний-продукта';
E.FALLBACK_DIR = '.enterprise';      // и ответ программы, и запасная папка данных
E.ANSWER_FILE = 'otvet.md';
E.PROTOCOL = 'EP';
E.PROFILE_FILE = 'profile.json';
E.HISTORY_FILE = 'история.jsonl';
E.GAPS_FILE = 'пробелы.md';
E.TODAY = null;                      // тесты ставят день счёта (PyDate)
E.NOW = null;                        // тесты ставят «сейчас» (PyDateTime с поясом) — для правила «из будущего»
E.CMD = 'profile.py';

/** Команда не выполнена: код протокола, слово и текст ответа (с маркером для модели). */
class Refusal extends Error {
  constructor(code, word, text) {
    super(text);
    this.name = 'Refusal';
    this.code = code; this.word = word; this.text = text;
  }
}
E.Refusal = Refusal;

// ---------------------------------------------------------------- как у Python: истинность, равенство, int(), Map

/** Истинность Python: пустые строка, список, словарь, 0, 0.0, None — ложь. */
function T(x) {
  if (x === null || x === undefined || x === false) return false;
  if (typeof x === 'number') return x !== 0;                 // NaN — истина, как у Python
  if (x instanceof PyFloat) return x.v !== 0;
  if (typeof x === 'string' || Array.isArray(x)) return x.length > 0;
  if (x instanceof Map || x instanceof Set) return x.size > 0;
  if (typeof x === 'bigint') return x !== 0n;
  if (Object.getPrototypeOf(x) === Object.prototype) return Object.keys(x).length > 0;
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
  return a === b;
}

/** dict.setdefault */
function setdefault(m, k, v) {
  if (!m.has(k)) m.set(k, v);
  return m.get(k);
}

/** dict.get: нет ключа — null (None), а не undefined. Не словарь — null. */
function g(m, k, d = null) {
  if (!(m instanceof Map)) return d;
  return m.has(k) ? m.get(k) : d;
}

/** Объект JS (из json.loads со скрытым порядком ключей) → Map, вглубь; списки — вглубь. */
function kMap(x) {
  if (Array.isArray(x)) return x.map(kMap);
  if (x instanceof Map) return new Map([...x].map(([k, v]) => [k, kMap(v)]));
  if (x !== null && typeof x === 'object' && (Object.getPrototypeOf(x) === Object.prototype || Object.getPrototypeOf(x) === null)) {
    return new Map(json.orderedKeys(x).map((k) => [k, kMap(x[k])]));
  }
  return x;
}

// Значение цифры Юникода (\p{Nd}): цифры идут подряд блоками 0…9
const RX_CIFRA = /^\p{Nd}$/u;
function cifra(ch) {
  let c = ch.codePointAt(0), n = 0;
  while (RX_CIFRA.test(String.fromCodePoint(c - 1 - n))) n++;
  return n % 10;
}

/** int() Python: строка (пробелы по краям, знак, цифры Юникода, «_» между цифрами), число — отсечением к нулю. */
function pyInt(x) {
  const n = kakChislo(x);
  if (n !== null) {
    if (!Number.isFinite(n)) throw new PyError(Number.isNaN(n) ? 'ValueError' : 'OverflowError', 'cannot convert float to integer');
    const t = Math.trunc(n);
    return t === 0 ? 0 : t;
  }
  if (typeof x !== 'string') throw new PyError('TypeError', "int() argument must be a string or a real number");
  const s = str.strip(x);
  if (!/^[+-]?\p{Nd}+(?:_\p{Nd}+)*$/u.test(s)) {
    throw new PyError('ValueError', "invalid literal for int() with base 10: " + pyStr(JSON.stringify(x)));
  }
  let v = 0;
  for (const ch of s) if (RX_CIFRA.test(ch)) v = v * 10 + cifra(ch);
  return s[0] === '-' && v !== 0 ? -v : v;
}

/** str.lower() Python — из sovm (конечная сигма — по соседям, как у Python). */
const lower = str.lower;

E.T = T; E.ravno = ravno; E.setdefault = setdefault; E.g = g; E.kMap = kMap; E.pyInt = pyInt; E.lower = lower;

function today() {
  return E.TODAY || dt.PyDate.today();
}
E.today = today;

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
      o.osError = true; o.code = e.code; o.filename = put; o.filename2 = put2;   // пути — для str(OSError)
      throw o;
    }
    throw e;
  }
}
E.os_ = os_;
E.imyaOshibki = imyaOshibki;

// ---------------------------------------------------------------- папки и ответ

/** Папка данных мода imya — правило папки в common.py (база знаний, запасная «.<мод>» с данными, иначе по базе). */
function papka_moda(kb, imya) {
  const vBaze = ospath.join(kb, '_Моды', imya), zapas = '.' + imya;
  if (ospath.isdir(vBaze)) return vBaze;
  if (ospath.isdir(zapas) && os_(() => fs.readdirSync(zapas)).some((n) => n !== 'otvet.md' && !n.endsWith('.tmp'))) {
    return zapas;
  }
  return ospath.isdir(kb) ? vBaze : zapas;
}

const mod_dir = (module) => papka_moda(E.KB, module);
const data_dir = () => mod_dir(E.MODULE);
const profile_path = () => ospath.join(data_dir(), E.PROFILE_FILE);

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

/** Ответ по протоколу: файл ответа и строка «EP <код> <слово> <файл>». */
function answer(code, word, text) {
  os_(() => fs.mkdirSync(E.FALLBACK_DIR, { recursive: true }));
  const p = ospath.join(E.FALLBACK_DIR, E.ANSWER_FILE);
  os_(() => fs.writeFileSync(p, str.rstrip(text) + '\n'));
  pyPrint(pyPercent('%s %d %s %s', [E.PROTOCOL, code, word, show(p)]));
  return code;
}

const say = (text, then = '') => pyPercent('СКАЖИ ЧЕЛОВЕКУ дословно:\n«%s»\n\n%s', [text, T(then) ? then : 'Больше ничего не делай.\n']);
const ask = (question, then) => pyPercent('СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением, без своих добавлений:\n«%s»\n\n%s', [question, then]);
const work = (text) => pyPercent('ТВОЯ РАБОТА, человека не спрашивай.\n%s\n', [text]);

function makedirsRyadom(p) {
  const d = ospath.dirname(p) || '.';
  os_(() => fs.mkdirSync(d, { recursive: true }));
}

/** Атомарная запись: во временный файл рядом, затем замена — повтор перезаписывает целиком. */
function write_json(p, obj) {
  makedirsRyadom(p);
  const tmp = p + '.tmp';
  os_(() => fs.writeFileSync(tmp, json.dumps(obj, { ensureAscii: false, indent: 1 }) + '\n'), tmp);
  os_(() => fs.renameSync(tmp, p), tmp, p);
}

/** open(p, encoding='utf-8').read(): строгий UTF-8 (метка остаётся символом), концы строк — '\n'. */
function chitat_tekst(p) {
  const b = os_(() => fs.readFileSync(p), p);
  let t;
  try {
    t = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(b);
  } catch (e) {
    throw new PyError('UnicodeDecodeError', "'utf-8' codec can't decode bytes");
  }
  return t.replace(/\r\n?/g, '\n');
}

/** json.load: словари — Map (повтор ключа — на первом месте, как dict), числа с точкой — PyFloat. */
function read_json(p) {
  return json.loads(chitat_tekst(p), { floats: 'tag', maps: true });
}

function append_line(p, obj) {
  makedirsRyadom(p);
  os_(() => fs.appendFileSync(p, json.dumps(obj, { ensureAscii: false }) + '\n'));
}

Object.assign(E, { papka_moda, mod_dir, data_dir, profile_path, show, answer, say, ask, work, write_json, read_json,
  append_line, chitat_tekst });

// ---------------------------------------------------------------- слова человека файлом

const RX_VVOD = re.compile('^@([A-Za-z][A-Za-z0-9_-]{0,39})$');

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

// bytes.decode('utf-8-sig'): одна метка снимается, остальное — строгий UTF-8
function utf8sig(b) {
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) b = b.subarray(3);
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(b);
  } catch (e) {
    return null;
  }
}

/** «@ключ» — текст файла .backlog/vvod/<ключ>.txt (слова человека не идут через оболочку); иначе — как есть. */
function vvod(value) {
  const m = RX_VVOD.match(T(value) ? value : '');
  if (!m) return value;
  const p = ospath.join('.backlog', 'vvod', m.group(1) + '.txt');
  const pp = p.split(path.sep).join('/');
  let b;
  try {
    b = fs.readFileSync(p);
  } catch (e) {
    throw new Refusal(10, 'VVOD', work(pyPercent('Нет файла %s — запиши в него ответ человека своим инструментом записи '
      + 'файла и повтори команду.', [pp])));
  }
  const t = (b[0] === 0xff && b[1] === 0xfe) || (b[0] === 0xfe && b[1] === 0xff) ? utf16(b) : utf8sig(b);
  if (t === null) {
    throw new Refusal(10, 'VVOD', work(pyPercent('Файл %s не в UTF-8 — запиши его заново инструментом записи файла.', [pp])));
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

const RX_KV = re.compile('^([A-Za-z_][A-Za-z0-9_.]*)=(.*)$', re.S);

/** ключ=значение (значение «@ключ» — из файла) и позиционные слова → [Map, список]. */
function parse_kv(args) {
  const kv = new Map(), pos = [];
  for (const a of args) {
    const m = RX_KV.match(a);
    if (m) kv.set(m.group(1), vvod(m.group(2)));
    else pos.push(a);
  }
  return [kv, pos];
}

Object.assign(E, { RX_VVOD, vvod, snyat_kavychki, parse_kv });

// ---------------------------------------------------------------- числа, даты, время

E.NO_WORDS = ['нет', 'не знаю', 'незнаю', 'не знаем', 'неизвестно', 'не помню', 'нету', 'пока нет', 'нет такой',
  'нет такого', 'не ведём', 'не ведем', 'no', '-', '—'];

function is_no(text) {
  const t = str.strip(lower(str.strip(T(text) ? text : '')).split('ё').join('е'), ' .!');
  return E.NO_WORDS.includes(t);
}

/** Число в словах человека по общему правилу набора (razbor); нет числа или оно спорное — null. */
function parse_num(text) {
  try {
    return Z.pervoe_chislo(text);
  } catch (e) {
    if (e instanceof Z.Otkaz) return null;
    throw e;
  }
}

const RX_DATA = re.compile(String.raw`\b\d{1,2}\.\d{1,2}\.\d{2,4}\b|\b\d{4}-\d{1,2}-\d{1,2}\b`);
const RX_NOMER = re.compile(String.raw`(?:№|\bN\b|\bномер)\s*\d[\d/.-]*`, re.I);
const RX_GOD = re.compile(String.raw`\b(?:19|20)\d{2}\s*(?:год[а-я]*|г\.?)(?![а-я])`, re.I);
function _bez_sluzhebnyh(text) {
  return RX_GOD.sub(' ', RX_NOMER.sub(' ', RX_DATA.sub(' ', T(text) ? pyStr(text) : '')));
}

/** Числа в словах человека, кроме дат, номеров документов и лет; спорное сюда не входит. */
function num_candidates(text) {
  const out = [];
  for (const n of Z.najti_chisla(_bez_sluzhebnyh(text))) {
    if (!T(n.otkaz) && !out.some((x) => x === n.znachenie)) out.push(n.znachenie);
  }
  return out;
}

/** Спорные числа в словах человека: причины словами. */
function num_neyasnye(text) {
  const t = str.strip(_bez_sluzhebnyh(text));
  try {
    Z.chislo_i_edinica(t);
  } catch (e) {
    if (!(e instanceof Z.Otkaz)) throw e;
    if (Z.pohozhe_na_chislo(t)) return [e.prichina];
  }
  return Z.najti_chisla(t).filter((n) => T(n.otkaz)).map((n) => n.otkaz);
}

/** Единственное число → число; нет — null; спорное — 'unclear'; больше одного — 'many'. */
function parse_one_num(text) {
  if (num_neyasnye(text).length) return 'unclear';
  try {
    const v = Z.chislo_i_edinica(str.strip(_bez_sluzhebnyh(text)))[0];
    if (v !== null && v !== undefined) return v;
  } catch (e) {
    if (!(e instanceof Z.Otkaz)) throw e;
  }
  const c = num_candidates(text);
  if (!c.length) return null;
  return c.length === 1 ? c[0] : 'many';
}

Object.assign(E, { is_no, parse_num, RX_DATA, RX_NOMER, RX_GOD, _bez_sluzhebnyh, num_candidates, num_neyasnye,
  parse_one_num });

// ---------------------------------------------------------------- согласие и имя

E.SOGLASIE = ['да', 'согласен', 'согласна', 'подтверждаю', 'утверждаю', 'верно', 'так'];
E.OTKAZ = ['нет', 'не согласен', 'не согласна', 'не подтверждаю', 'неверно', 'не так'];
E.NE_IMYA = new Set(['да', 'нет', 'ок', 'окей', 'ok', 'продолжай', 'давай', 'дальше', 'го', 'я', 'мы', 'вы', 'ты', 'он',
  'она', 'они', 'не', 'скажу', 'знаю', 'согласен', 'согласна', 'подтверждаю', 'утверждаю', 'верно', 'менеджер',
  'начальник', 'директор', 'инженер', 'технолог', 'мастер', 'главный', 'заместитель', 'зам', 'руководитель',
  'специалист', 'оператор', 'бригадир', 'кладовщик', 'бухгалтер', 'экономист', 'снабженец', 'закупщик',
  'конструктор', 'контролер', 'контролёр', 'отк', 'цеха', 'отдела', 'генеральный', 'коммерческий',
  'производства', 'качеству', 'по', 'человек', 'клиент', 'заказчик', 'администратор', 'пользователь']);
E.RX_SLOVO = re.compile('^(?:[А-ЯЁ][а-яё]+|[A-Z][a-z]+)(?:-(?:[А-ЯЁ][а-яё]+|[A-Z][a-z]+))?$');
E.RX_INICIAL = re.compile(String.raw`^(?:[А-ЯЁ]|[A-Z])\.$`);

function bare(text) {
  let t = lower(str.strip(T(text) ? pyStr(text) : '')).split('ё').join('е');
  t = str.strip(re.sub('[.!…]+$', '', str.strip(t, ' \t\r\n«»"\'“”')));
  return re.sub(String.raw`\s+`, ' ', t);
}

/** → 'yes' — голое слово согласия; 'no' — голое слово отказа; иначе null. */
function soglasie(text) {
  const t = bare(text);
  if (E.SOGLASIE.map(bare).includes(t)) return 'yes';
  if (E.OTKAZ.map(bare).includes(t)) return 'no';
  return null;
}

/** Фамилия и имя (или фамилия с инициалами) человека; должность после запятой можно. Не имя — null. */
function imya(text) {
  const s = str.strip(T(text) ? pyStr(text) : '');
  const head = str.strip(re.split(String.raw`[,;(]|\s[—–-]\s`, s, 1)[0]);
  const toks = str.split(re.sub(String.raw`\.(?=\S)`, '. ', head));
  if (!(toks.length >= 2 && toks.length <= 4) || toks.some((t) => E.NE_IMYA.has(str.strip(lower(t), '.')))) return null;
  const words = toks.filter((t) => E.RX_SLOVO.match(t));
  const inits = toks.filter((t) => E.RX_INICIAL.match(t));
  if (words.length + inits.length !== toks.length || !words.length) return null;
  return s;
}

/** «1 значение», «2 значения», «5 значений». */
function plural(n, one, few, many) {
  n = Math.abs(pyInt(n));
  const w = n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && !(n % 100 >= 12 && n % 100 <= 14) ? few : many;
  return pyPercent('%d %s', [n, w]);
}

/** float без дроби → int (у JS: PyFloat → число; -0 → 0); прочее — как есть. */
function num_out(v) {
  if (v instanceof PyFloat) return Number.isInteger(v.v) ? (v.v === 0 ? 0 : v.v) : v;
  if (typeof v === 'number' && Number.isInteger(v)) return v === 0 ? 0 : v;
  return v;
}

/** Дата ДД.ММ.ГГГГ или ГГГГ-ММ-ДД по общему разбору; не дата — null. */
function parse_date(text) {
  try {
    return Z.data(text instanceof PyFloat ? text.v : text, false);
  } catch (e) {
    if (e instanceof Z.Otkaz) return null;
    throw e;
  }
}

const RX_HM = re.compile(String.raw`^([01]?\d|2[0-3]):[0-5]\d$`);
const valid_hm = (t) => !!RX_HM.match(str.strip(T(t) ? pyStr(t) : ''));

function dvaChasti(s) {
  const p = s.split(':');
  if (p.length !== 2) throw new PyError('ValueError', 'expected 2 values to unpack, got ' + p.length);
  return p;
}

function norm_hm(t) {
  const [h, m] = dvaChasti(str.strip(pyStr(t)));
  return pyPercent('%02d:%02d', [pyInt(h), pyInt(m)]);
}

function hm_minutes(t) {
  if (typeof t !== 'string') throw new PyError('TypeError', 'hm_minutes: нужна строка');
  const [h, m] = dvaChasti(t);
  return pyInt(h) * 60 + pyInt(m);
}

Object.assign(E, { bare, soglasie, imya, plural, num_out, parse_date, valid_hm, norm_hm, hm_minutes });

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
  'по москве': 'Europe/Moscow', 'московское': 'Europe/Moscow', 'московское время': 'Europe/Moscow',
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
E.LOCAL_WORDS = ['local', 'местное', 'местный', 'по местному', 'по местному времени', 'местное время',
  'местное время площадки', 'по местному времени площадки'];

// ZoneInfo(key) Python нашёл бы пояс? Как в common.py: любая ошибка ZoneInfo — нет пояса.
function zonaEst(key) {
  try {
    dt.ZoneInfo(key);
  } catch (e) {
    if (e instanceof PyError) return false;
    throw e;
  }
  return true;
}

/** Слова человека о поясе → имя IANA или null. Понимает имя IANA, город, «МСК+2», «UTC+5», «+05:00». */
function resolve_zone(text) {
  const t = str.strip(T(text) ? text : '');
  if (!t) return null;
  for (const name of E.RU_OFFSETS.keys()) {
    if (lower(t) === lower(name)) return name;
  }
  let low = lower(t).split('ё').join('е');
  low = str.strip(re.sub(String.raw`^(г\.|город)\s*`, '', low), ' .');
  if (E.CITIES.has(low)) return E.CITIES.get(low);
  let m = re.match(String.raw`^(?:мск|msk)\s*([+-])\s*(\d{1,2})$`, low.split(' ').join(''));
  if (m) return g(E.BY_OFFSET, 3 + (m.group(1) === '+' ? pyInt(m.group(2)) : -pyInt(m.group(2))));
  m = re.match(String.raw`^(?:utc|gmt)?\s*([+-])\s*(\d{1,2})(?::?00)?$`, low.split(' ').join(''));
  if (m) return g(E.BY_OFFSET, pyInt(m.group(2)) * (m.group(1) === '+' ? 1 : -1));
  if (re.match('^[A-Za-z]+/[A-Za-z_]+$', t)) return zonaEst(t) ? t : null;
  return null;
}

/** Пояс часов системы: «local» (местное время площадки) или имя IANA; не понято — null. */
function resolve_clock(text) {
  const t = str.strip(lower(str.strip(T(text) ? text : '')).split('ё').join('е'), ' .');
  if (E.LOCAL_WORDS.includes(t)) return 'local';
  return resolve_zone(text);
}

/** Смещение пояса от UTC в часах (для слов человеку); неизвестно — null. По базе поясов — PyFloat, как float Python. */
function offset_hours(name) {
  if (typeof name === 'string' && E.RU_OFFSETS.has(name)) return E.RU_OFFSETS.get(name);
  if (!zonaEst(name)) return null;
  const off = new dt.PyDateTime(2026, 1, 15, 12, 0, 0, 0, dt.ZoneInfo(name)).utcoffset();
  return new PyFloat(off.total_seconds() / 3600.0);
}

/** {площадка: пояс (PyTimezone)} из профиля; пояс, которого нет ни в таблице, ни в базе поясов, — пропуск. */
function zony_ploshchadok(pr) {
  const out = new Map();
  const sites = g(pr, 'sites');
  if (sites instanceof Map) {
    for (const [site, s] of sites) {
      const off = s instanceof Map && T(g(s, 'time_zone')) ? offset_hours(g(s, 'time_zone')) : null;
      if (off !== null) out.set(site, new dt.PyTimezone(new dt.PyTimedelta({ hours: sovm.asFloat(off).v })));
    }
  }
  return out;
}

/** Дата (или время с поясом) из будущего — правило набора razbor.iz_budushchego, пояс — площадки site или общий. */
function iz_budushchego(d, pr = null, site = null) {
  const zony = zony_ploshchadok(pr);
  let zona = null;
  if (T(site)) zona = g(zony, site);
  else {
    const raznye = new Set([...zony.values()].map((z) => z.utcoffset()._us));
    if (raznye.size === 1) zona = [...zony.values()][0];
  }
  return Z.iz_budushchego(d, zona, E.NOW || E.TODAY);
}

function zone_words(name) {
  if (name === 'local') return 'местное время площадки';
  const off = offset_hours(name);
  if (off === null) return name;
  return Number.isInteger(sovm.asFloat(off).v) ? pyPercent('%s (UTC%+d)', [name, off]) : pyPercent('%s (UTC%+.1f)', [name, off]);
}

Object.assign(E, { zonaEst, resolve_zone, resolve_clock, offset_hours, zony_ploshchadok, iz_budushchego, zone_words });

// ---------------------------------------------------------------- строгие ходы Python (для gaps, interview, scan)
// g() выше прощает «не словарь»; Python — нет: у списка или строки нет .get. Эти ходы падают там же, где Python,
// чтобы битый файл модуля ронял JS так же, как эталон.

/** x.get(k) Python: не словарь — AttributeError; ключ-список или словарь — TypeError (нехешируемый). */
function pget(x, k, d = null) {
  if (!(x instanceof Map)) throw new PyError('AttributeError', "'" + tipPy(x) + "' object has no attribute 'get'");
  heshiruemoe(k);
  return x.has(k) ? x.get(k) : d;
}

/** x[k] Python для словаря: нет ключа — KeyError; не словарь — TypeError. */
function pidx(x, k) {
  if (!(x instanceof Map)) throw new PyError('TypeError', "'" + tipPy(x) + "' object is not subscriptable by key");
  heshiruemoe(k);
  if (!x.has(k)) throw new PyError('KeyError', pyStrVse(k));
  return x.get(k);
}

/** x.items() Python: не словарь — AttributeError. */
function pitems(x) {
  if (!(x instanceof Map)) throw new PyError('AttributeError', "'" + tipPy(x) + "' object has no attribute 'items'");
  return [...x];
}

/** for x in c: словарь — ключи, строка — символы, список — элементы; число, None, bool — TypeError. */
function pobhod(c) {
  if (Array.isArray(c)) return c;
  if (c instanceof Map) return [...c.keys()];
  if (typeof c === 'string') return Array.from(c);
  throw new PyError('TypeError', "'" + tipPy(c) + "' object is not iterable");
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

/** x in c Python: словарь — по ключам (ключ — хешируемый), список — по ==, строка — подстрока (x — строка). */
function vIn(x, c) {
  if (c instanceof Map) {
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

/** x in (None, '', [], {}) — «пусто» в смысле профиля: 0 и False — не пусто. */
function pusto(x) {
  return x === null || x === undefined || x === '' || (Array.isArray(x) && x.length === 0) || (x instanceof Map && x.size === 0);
}

/** str() Python: списки и словари — их repr (строки внутри — в кавычках). */
function pyStrVse(v) {
  if (Array.isArray(v)) return '[' + v.map(pyReprVse).join(', ') + ']';
  if (v instanceof Map) return '{' + [...v].map(([k, x]) => pyReprVse(k) + ': ' + pyReprVse(x)).join(', ') + '}';
  return pyStr(v);
}
function pyReprVse(v) { return typeof v === 'string' ? sovm.pyRepr(v) : pyStrVse(v); }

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

Object.assign(E, { pget, pidx, pitems, pobhod, tipPy, heshiruemoe, vIn, pusto, pyStrVse, pct, pjoin, cmpPy });
