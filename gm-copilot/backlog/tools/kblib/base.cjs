'use strict';
// Папки базы знаний, чтение файлов и проверки, которые держит код, а не модель. Перенос kblib/base.py на JavaScript
// (эталон — base.py, сверка — js/sluchai/w1-15-kb стендом js/stend/sverka.cjs). Имена и ответы — те же.
//
// Контракт — как в base.py: SECTIONS, DIALOG, FROM_FILES, LINKS; text_of(путь) -> [текст, ''] | [null, почему];
// doc_date(путь, текст) -> [ГГГГ-ММ-ДД, 'из шапки' | 'дата файла']; quote_ok, numbers_ok; load_store / save_store.
//
// Чем отличается от base.py:
//   - zip — разбор GM Copilot из bllib/istochnik.cjs (правила zipfile Python 3.13); не поддержаны zip64, bzip2 и lzma
//     (Python их читает) — такой файл «не открылся»;
//   - XML — свой разбор, как ET.fromstring (expat): тот же итог для правильного XML и ParseError для неправильного
//     (непарные теги, несвязанная приставка имён, неизвестная сущность, недопустимый знак, мусор после корня);
//     кодировки XML — UTF-8, UTF-16 (по метке), ISO-8859-1, US-ASCII, Windows-1251; сущности DTD — только простые
//     текстовые из внутреннего подмножества;
//   - имя ошибки в «файл не открылся (…)» — имя класса Python (FileNotFoundError, BadZipFile, KeyError, ParseError…);
//   - длинные пути Windows Node открывает сам — L() возвращает путь как есть.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function sovmPut() {  // как в bllib: в пакете — tools/sovm, в исходниках — js/sovm репозитория
  const vPakete = path.join(__dirname, '..', 'sovm', 'sovm.cjs');
  if (fs.existsSync(vPakete) || fs.existsSync(path.join(__dirname, '..', '..', '..', 'python.txt'))) return vPakete;
  return path.join(__dirname, '..', '..', '..', '..', 'js', 'sovm', 'sovm.cjs');
}
const { re, str, json, ospath, dt, PyError } = require(sovmPut());
const { _zip } = require('../bllib/istochnik.cjs');
const { pisat_tekst } = require('../bllib/svod.cjs')._py;

const B = module.exports;

const ROOT = 'База-знаний-продукта';
const SCHEMA = 9;  // схема базы GM Copilot той же раскладки: базы взаимно читаются
const OVERVIEW = '00-Обзор';
const MARKER = OVERVIEW + '/О-базе-знаний.md';
const REPORTS = '_Отчёты';
const STORE = REPORTS + '/факты.json';
const TOGETHER = 'составлено-вместе.md';  // файл раздела со словами человека из диалога

const SECTIONS = [
  ['01', '01-Видение'], ['02', '02-Аудитория-и-сегменты'], ['03', '03-Стратегия'], ['04', '04-Метрики-и-цели'],
  ['05', '05-Дорожная-карта'], ['06', '06-Бэклог'], ['07', '07-Гипотезы-и-эксперименты'],
  ['08', '08-Обратная-связь'], ['09', '09-Внутренние-соседи'], ['10', '10-Конкуренты'],
  ['11', '11-Тренды-и-рынок'], ['12', '12-Публикации-о-продукте'], ['13', '13-Исследования'],
];
// ключи «10»–«13» объект JS ставит вперёд — порядок разделов берётся только из KODY (SECTIONS), FOLDERS — для поиска
const KODY = SECTIONS.map((x) => x[0]);
const FOLDERS = Object.fromEntries(SECTIONS);
const OTHER_FOLDERS = [OVERVIEW, '14-Идеи-на-подумать', REPORTS, '_Интенты'];

// раздел → поля, которые человек может назвать в диалоге: [поле, вопрос, проверка формы или null]
const DIALOG = {
  '01': [['Описание', 'Что это за продукт — одной-двумя фразами?', null],
    ['Проблема', 'Какую проблему он решает и у кого?', null],
    ['Решение', 'Как продукт её решает?', null],
    ['Выгода', 'Что получает пользователь и что получает компания?', null]],
  '02': [['Основной сегмент', 'Кто основной сегмент пользователей?', null],
    ['Работа (JTBD)', 'Какую работу сегмент «нанимает» продукт сделать? Формула: «Когда [ситуация], я хочу ' +
      '[действие], чтобы [результат]».', 'когда.+хоч.+чтобы']],
  '03': [['Позиционирование', 'Как продукт позиционируется: для кого, чем отличается от альтернатив?', null],
    ['Цель периода', 'Какая цель продукта на ближайший период и как она связана с видением?', null]],
  '04': [['Главная метрика', 'Какая главная метрика продукта и что она показывает?', null],
    ['Значения', 'Какое у неё значение сейчас и какое целевое — с периодом?', null]],
  '05': [['Темы', 'Какие темы на дорожной карте и к какому сроку — по теме на строку: «тема — горизонт»?', null]],
  '06': [['Эпики', 'Какие крупные работы (эпики) сейчас в бэклоге: статус, приоритет и к какой цели или теме ' +
    'каждая привязана?', null]],
  '07': [['Гипотеза', 'Какая гипотеза у вас сейчас главная? Формула: «Мы верим, что [изменение] для [сегмент] ' +
    'приведёт к [результат], это покажет [метрика]».', 'верим']],
};
const DIALOG_KODY = ['01', '02', '03', '04', '05', '06', '07'];
const FROM_FILES = {
  '08': 'положите выгрузку обращений, отзывов или опросов ваших пользователей — в диалоге этот раздел не ' +
    'составляется никогда',
  '09': 'перечень продуктов вашей компании: кто рядом с вами и с кем вы делите клиента',
  '10': 'сравнение с конкурентами с датой и ссылкой — из открытых источников',
  '11': 'тренды и данные рынка с датой и ссылкой',
  '12': 'публикации о продукте с датой и ссылкой; раздел может остаться пустым',
  '13': 'исследования: метод, выборка, дата; раздел может остаться пустым',
};
const EMPTY_OK = ['12', '13'];
const WHERE = {};
for (const k of DIALOG_KODY) WHERE[k] = 'составим в диалоге или положите документ в папку раздела';
Object.assign(WHERE, FROM_FILES);
json.setOrder(FOLDERS, KODY);  // порядок ключей «01»…«13», как у dict Python (для печати и json)
json.setOrder(FROM_FILES, ['08', '09', '10', '11', '12', '13']);
json.setOrder(WHERE, DIALOG_KODY.concat(['08', '09', '10', '11', '12', '13']));

// 11 проверок связности: [номер, что сверяем, разделы одной стороны, разделы другой]
const LINKS = [
  [1, 'Видение ↔ Аудитория', ['01'], ['02']],
  [2, 'Видение ↔ Стратегия', ['01'], ['03']],
  [3, 'Аудитория ↔ Стратегия и гипотезы', ['02'], ['03', '07']],
  [4, 'Стратегия ↔ Метрики', ['03'], ['04']],
  [5, 'Стратегия и метрики ↔ Дорожная карта', ['03', '04'], ['05']],
  [6, 'Гипотезы ↔ Метрики и цели', ['07'], ['04']],
  [7, 'Дорожная карта ↔ Бэклог', ['05'], ['06']],
  [8, 'Обратная связь ↔ Бэклог', ['08'], ['06']],
  [9, 'Стратегия ↔ Внутренние соседи и конкуренты', ['03'], ['09', '10']],
  [10, 'Публикации о продукте ↔ Стратегия и метрики', ['12'], ['03', '04']],
  [11, 'Видение, сегменты и гипотезы ↔ Исследования', ['01', '02', '07'], ['13']],
];

const TEXT = ['.md', '.txt', '.csv', '.tsv', '.json'];
const OFFICE = ['.docx', '.pptx', '.xlsx'];
const SKIP_DIRS = ['.git', '.gigacode', '.backlog', '.portfel', '.intent-to-spec', '.bz', '__pycache__', 'node_modules',
  'skills', 'gm-copilot'];

const WIN = process.platform === 'win32';
const est = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

/** s[a:b] Python — по кодовым точкам (b = null — до конца). */
function kus(s, a, b = null) {
  const k = [...s];
  return k.slice(a, b === null ? undefined : b).join('');
}

function now() {
  return dt.PyDateTime.now().strftime('%Y-%m-%d %H:%M');
}

function today() {
  return dt.PyDate.today().isoformat();
}

function root(rab) {
  return ospath.join(rab, ROOT);
}

function rel(base, p) {
  return ospath.relpath(p, base).split(path.sep).join('/');
}

/** Имя класса ошибки Python для текста «не открылся (…)»: ошибки ОС — по коду, zip и XML — по своему имени. */
function imya_oshibki(e) {
  if (e && e.pyType && e.pyType !== 'OSError') return e.pyType;
  const kod = e && e.code;
  if (kod === 'ENOENT' || kod === 'ENOTDIR' && !WIN) return kod === 'ENOENT' ? 'FileNotFoundError' : 'NotADirectoryError';
  if (kod === 'ENOTDIR') return 'FileNotFoundError';
  if (kod === 'EACCES' || kod === 'EPERM') return 'PermissionError';
  if (kod === 'EISDIR') return WIN ? 'PermissionError' : 'IsADirectoryError';
  if (kod === 'EEXIST') return 'FileExistsError';
  if (kod && /^Z_/.test(kod)) return 'error';  // zlib.error
  const m = /^(EOFError|NotImplementedError|RuntimeError)\b/.exec((e && e.message) || '');
  if (m) return m[1];
  if (/^(compressed patched|strong encryption|That compression method|zip64|zip file version)/.test((e && e.message) || '')) {
    return 'NotImplementedError';
  }
  if (/is encrypted, password required/.test((e && e.message) || '')) return 'RuntimeError';
  if (kod) return 'OSError';
  return (e && e.pyType) || 'Exception';
}

/** Ошибка ОС как OSError Python: pyType — имя класса, текст — как str(e) Python там, где он печатается. */
function os_oshibka(e) {
  if (!(e && e.code)) return e;
  const x = new PyError('OSError', String(e.message));
  x.code = e.code;
  x.imya = imya_oshibki(e);
  return x;
}

/** Папка — уже собранная база (а не материалы): отметка базы или папки разделов. */
function is_base(papka) {
  if (ospath.isfile(ospath.join(papka, ...MARKER.split('/')))) return true;
  let imena;
  try {
    imena = fs.readdirSync(papka);
  } catch (e) {
    return false;
  }
  const papki = new Set(SECTIONS.map((x) => x[1]));
  return imena.filter((d) => papki.has(d)).length >= 3;
}

/** Папки канона; существующее не трогается. → true, если базы не было (режим сбора). */
function init(rab) {
  const b = root(rab);
  const nov = !ospath.isfile(ospath.join(b, ...MARKER.split('/')));
  for (const d of SECTIONS.map((x) => x[1]).concat(OTHER_FOLDERS)) {
    fs.mkdirSync(ospath.join(b, d), { recursive: true });
  }
  return nov;
}

// ---------------------------------------------------------------- чтение файлов

/** Путь для открытия: Node сам открывает длинные пути Windows — как есть. */
function L(p) {
  return p;
}

function _local(tag) {
  const i = tag.lastIndexOf('}');
  return i < 0 ? tag : tag.slice(i + 1);
}

// ---------------------------------------------------------------- XML: как ET.fromstring (expat)

const parseError = (msg) => new PyError('ParseError', msg);

// cp1251 Python: 0x80–0xFF; 0x98 не определён (UnicodeDecodeError), \u0000 — его место в таблице
const CP1251 = '\u0402\u0403\u201a\u0453\u201e\u2026\u2020\u2021\u20ac\u2030\u0409\u2039\u040a\u040c\u040b\u040f' +
  '\u0452\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u0000\u2122\u0459\u203a\u045a\u045c\u045b\u045f' +
  '\u00a0\u040e\u045e\u0408\u00a4\u0490\u00a6\u00a7\u0401\u00a9\u0404\u00ab\u00ac\u00ad\u00ae\u0407' +
  '\u00b0\u00b1\u0406\u0456\u0491\u00b5\u00b6\u00b7\u0451\u2116\u0454\u00bb\u0458\u0405\u0455\u0457' +
  'АБВГДЕЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯабвгдежзийклмнопрстуфхцчшщъыьэюя';

/** bytes.decode('cp1251'): неопределённый байт — null (UnicodeDecodeError у Python). */
function cp1251(b) {
  let out = '';
  for (const c of b) {
    if (c < 0x80) out += String.fromCharCode(c);
    else if (c === 0x98) return null;
    else out += CP1251[c - 0x80];
  }
  return out;
}

const strogo = (enc, b) => {
  try {
    return new TextDecoder(enc, { fatal: true }).decode(b);
  } catch (e) {
    return null;
  }
};

/** Байты документа XML → текст: метка, иначе кодировка из объявления, иначе UTF-8; не читается — ParseError. */
function xml_tekst(buf) {
  let enc = null;
  let telo = buf;
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) { enc = 'utf-8'; telo = buf.subarray(3); }
  else if (buf[0] === 0xff && buf[1] === 0xfe) { enc = 'utf-16le'; telo = buf.subarray(2); }
  else if (buf[0] === 0xfe && buf[1] === 0xff) { enc = 'utf-16be'; telo = buf.subarray(2); }
  else if (buf[0] === 0x3c && buf[1] === 0x00 && buf[2] === 0x3f && buf[3] === 0x00) enc = 'utf-16le';
  else if (buf[0] === 0x00 && buf[1] === 0x3c && buf[2] === 0x00 && buf[3] === 0x3f) enc = 'utf-16be';
  if (enc === null) {
    const golova = buf.subarray(0, 400).toString('latin1');
    const m = /^<\?xml\s[^>]*?encoding\s*=\s*(["'])([A-Za-z][A-Za-z0-9._-]*)\1/.exec(golova);
    const imya = m ? m[2].toLowerCase() : 'utf-8';
    if (imya === 'utf-8' || imya === 'utf8') enc = 'utf-8';
    else if (['iso-8859-1', 'latin-1', 'latin1', 'iso8859-1'].includes(imya)) return buf.toString('latin1');
    else if (imya === 'us-ascii' || imya === 'ascii') {
      if (buf.some((c) => c > 0x7f)) throw parseError('not well-formed (invalid token)');
      return buf.toString('latin1');
    } else if (imya === 'windows-1251' || imya === 'cp1251') {
      const t = cp1251(buf);
      if (t === null) throw parseError('not well-formed (invalid token)');
      return t;
    } else throw parseError('unknown encoding');
  }
  const t = strogo(enc, telo);
  if (t === null) throw parseError('not well-formed (invalid token)');
  return t;
}

class Element {
  constructor(tag, attrib) {
    this.tag = tag;
    this.attrib = attrib;  // Map: имя → значение
    this.text = null;
    this.tail = null;
    this.children = [];
  }

  get(k, d = null) {
    return this.attrib.has(k) ? this.attrib.get(k) : d;
  }

  /** Element.iter(): сам элемент и все потомки по порядку документа. */
  iter() {
    const out = [];
    const stek = [this];
    while (stek.length) {
      const e = stek.pop();
      out.push(e);
      for (let i = e.children.length - 1; i >= 0; i--) stek.push(e.children[i]);
    }
    return out;
  }
}

const RX_IMYA = /[:A-Z_a-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u02FF\u0370-\u037D\u037F-\u1FFF\u200C-\u200D\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD\u{10000}-\u{EFFFF}][:A-Z_a-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u02FF\u0370-\u037D\u037F-\u1FFF\u200C-\u200D\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD\u{10000}-\u{EFFFF}.0-9\u00B7\u0300-\u036F\u203F-\u2040-]*/uy;
const RX_ZNAK_NE_TOT = /[^\t\n\r\x20-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u;
const PROBEL = ' \t\n\r';
const XML_NS = 'http://www.w3.org/XML/1998/namespace';
const PROSTYE = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

/** Разбор XML: корень Element, иначе ParseError. Комментарии и инструкции не попадают в дерево (как TreeBuilder). */
function fromstring(buf) {
  let s = xml_tekst(Buffer.isBuffer(buf) ? buf : Buffer.from(String(buf), 'utf8'));
  s = s.replace(/\r\n?/g, '\n');
  if (RX_ZNAK_NE_TOT.test(s)) throw parseError('not well-formed (invalid token)');
  let i = 0;
  const sushch = Object.assign(Object.create(null), PROSTYE);
  const nelzya = () => { throw parseError('not well-formed (invalid token)'); };
  const probely = () => { while (i < s.length && PROBEL.includes(s[i])) i++; };
  const imya = () => {
    RX_IMYA.lastIndex = i;
    const m = RX_IMYA.exec(s);
    if (!m) nelzya();
    i += m[0].length;
    return m[0];
  };
  function ssylka() {  // на «&»: → текст ссылки
    const k = s.indexOf(';', i);
    if (k < 0) nelzya();
    const t = s.slice(i + 1, k);
    i = k + 1;
    if (t[0] === '#') {
      const m = /^#(?:x([0-9a-fA-F]+)|([0-9]+))$/.exec(t);
      if (!m) nelzya();
      const n = m[1] !== undefined ? parseInt(m[1], 16) : parseInt(m[2], 10);
      if (!(n === 9 || n === 10 || n === 13 || (n >= 0x20 && n <= 0xd7ff) || (n >= 0xe000 && n <= 0xfffd) ||
        (n >= 0x10000 && n <= 0x10ffff))) throw parseError('reference to invalid character number');
      return String.fromCodePoint(n);
    }
    if (!/^[:A-Z_a-z\u00C0-\uFFFD][^\s;&<>]*$/u.test(t)) nelzya();
    if (!(t in sushch)) throw parseError('undefined entity');
    return sushch[t];
  }
  function kommentariy() {  // на «<!--»
    const k = s.indexOf('-->', i + 4);
    if (k < 0) throw parseError('unclosed token');
    const telo = s.slice(i + 4, k);
    if (telo.includes('--') || telo.endsWith('-')) nelzya();
    i = k + 3;
  }
  function instrukciya() {  // на «<?»
    i += 2;
    const cel = imya();
    if (cel.toLowerCase() === 'xml') throw parseError('XML or text declaration not at start of entity');
    const k = s.indexOf('?>', i);
    if (k < 0) throw parseError('unclosed token');
    if (k > i && !PROBEL.includes(s[i])) nelzya();
    i = k + 2;
  }
  function doctype() {  // на «<!DOCTYPE»: простые текстовые сущности внутреннего подмножества — в словарь
    i += 9;
    if (!PROBEL.includes(s[i])) nelzya();
    probely();
    imya();
    let kav = null;
    for (; i < s.length; i++) {
      const c = s[i];
      if (kav) { if (c === kav) kav = null; continue; }
      if (c === '"' || c === "'") { kav = c; continue; }
      if (c === '[') {
        const k = s.indexOf(']', i);
        if (k < 0) throw parseError('unclosed token');
        const podm = s.slice(i + 1, k);
        for (const m of podm.matchAll(/<!ENTITY\s+([^\s%]\S*)\s+(?:"([^"]*)"|'([^']*)')\s*>/g)) {
          const v = m[2] !== undefined ? m[2] : m[3];
          if (!(m[1] in sushch) && !/[&<%]/.test(v)) sushch[m[1]] = v;
        }
        i = k;
        continue;
      }
      if (c === '>') { i++; return; }
    }
    throw parseError('unclosed token');
  }
  function znachenie() {  // значение атрибута в кавычках: табуляция и перевод строки — пробел, ссылки раскрываются
    const kav = s[i];
    if (kav !== '"' && kav !== "'") nelzya();
    i++;
    let v = '';
    for (;;) {
      if (i >= s.length) throw parseError('unclosed token');
      const c = s[i];
      if (c === kav) { i++; return v; }
      if (c === '<') nelzya();
      if (c === '&') { v += ssylka(); continue; }
      v += c === '\t' || c === '\n' ? ' ' : c;
      i++;
    }
  }
  const oblasti = [{ '': '', xml: XML_NS }];  // области имён: приставка → адрес
  function razreshit(qn, oblast, element) {  // имя с приставкой → «{адрес}имя»; приставки нет в области — ошибка
    const k = qn.indexOf(':');
    if (k < 0) {
      const u = element ? oblast[''] : '';
      return u ? '{' + u + '}' + qn : qn;
    }
    const pr = qn.slice(0, k);
    const loc = qn.slice(k + 1);
    if (!loc || loc.includes(':') || pr === 'xmlns' || !(pr in oblast)) throw parseError('unbound prefix');
    return '{' + oblast[pr] + '}' + loc;
  }
  function teg() {  // на «<» + имя: → [элемент, пустой ли, имя как в тексте]
    i++;
    const qn = imya();
    const syrye = [];
    let pustoy = false;
    for (;;) {
      const bylProbel = i < s.length && PROBEL.includes(s[i]);
      probely();
      if (s.startsWith('/>', i)) { i += 2; pustoy = true; break; }
      if (s[i] === '>') { i++; break; }
      if (i >= s.length) throw parseError('unclosed token');
      if (!bylProbel) nelzya();
      const an = imya();
      probely();
      if (s[i] !== '=') nelzya();
      i++;
      probely();
      const v = znachenie();
      if (syrye.some((x) => x[0] === an)) throw parseError('duplicate attribute');
      syrye.push([an, v]);
    }
    const prezhnyaya = oblasti[oblasti.length - 1];
    const oblast = Object.assign(Object.create(null), prezhnyaya);
    for (const [an, v] of syrye) {
      if (an === 'xmlns') oblast[''] = v;
      else if (an.startsWith('xmlns:')) {
        if (!v) throw parseError('must not undeclare prefix');
        oblast[an.slice(6)] = v;
      }
    }
    const attrib = new Map();
    for (const [an, v] of syrye) {
      if (an === 'xmlns' || an.startsWith('xmlns:')) continue;
      const k = razreshit(an, oblast, false);
      if (attrib.has(k)) throw parseError('duplicate attribute');
      attrib.set(k, v);
    }
    return [new Element(razreshit(qn, oblast, true), attrib), pustoy, qn, oblast];
  }

  // объявление XML — только в самом начале
  if (s.startsWith('<?xml') && (PROBEL.includes(s[5]) || s[5] === '?')) {
    const k = s.indexOf('?>');
    if (k < 0) throw parseError('unclosed token');
    if (!/\bversion\s*=/.test(s.slice(0, k))) throw parseError('XML declaration not well-formed');
    i = k + 2;
  }
  let korenEl = null;
  let bylDoctype = false;
  const stek = [];  // [элемент, имя как в тексте]
  let dannye = '';
  let posledniy = null;  // куда идёт текст: [элемент, 'text' | 'tail']
  const sbros = () => {
    if (dannye && posledniy) posledniy[0][posledniy[1]] = dannye;
    dannye = '';
  };
  while (i < s.length) {
    if (!stek.length) {  // вне корня: пробелы, комментарии, инструкции, DOCTYPE до корня
      if (PROBEL.includes(s[i])) { i++; continue; }
      if (s.startsWith('<!--', i)) { kommentariy(); continue; }
      if (s.startsWith('<?', i)) { instrukciya(); continue; }
      if (korenEl) throw parseError('junk after document element');
      if (s.startsWith('<!DOCTYPE', i) && !bylDoctype) { bylDoctype = true; doctype(); continue; }
      if (s[i] !== '<') nelzya();
      const [el, pustoy, qn, oblast] = teg();
      korenEl = el;
      posledniy = [el, 'text'];
      if (!pustoy) { stek.push([el, qn]); oblasti.push(oblast); }
      continue;
    }
    const c = s[i];
    if (c === '&') { dannye += ssylka(); continue; }
    if (c !== '<') {
      if (s.startsWith(']]>', i)) nelzya();
      dannye += c;
      i++;
      continue;
    }
    if (s.startsWith('</', i)) {
      i += 2;
      const qn = imya();
      probely();
      if (s[i] !== '>') nelzya();
      i++;
      const [el, otkryto] = stek[stek.length - 1];
      if (qn !== otkryto) throw parseError('mismatched tag');
      sbros();
      stek.pop();
      oblasti.pop();
      posledniy = [el, 'tail'];
      continue;
    }
    if (s.startsWith('<!--', i)) { kommentariy(); continue; }
    if (s.startsWith('<![CDATA[', i)) {
      const k = s.indexOf(']]>', i + 9);
      if (k < 0) throw parseError('unclosed CDATA section');
      dannye += s.slice(i + 9, k);
      i = k + 3;
      continue;
    }
    if (s.startsWith('<?', i)) { instrukciya(); continue; }
    if (s[i + 1] === '!') nelzya();
    sbros();
    const [el, pustoy, qn, oblast] = teg();
    stek[stek.length - 1][0].children.push(el);
    if (pustoy) posledniy = [el, 'tail'];
    else { posledniy = [el, 'text']; stek.push([el, qn]); oblasti.push(oblast); }
  }
  if (!korenEl || stek.length) throw parseError('no element found');
  return korenEl;
}

/** Значение цифры Юникода (Nd): цифры идут подряд десятками от нуля. */
function cifra(ch) {
  let cp = ch.codePointAt(0);
  const nd = (c) => /^\p{Nd}$/u.test(String.fromCodePoint(c));
  let nachalo = cp;
  while (nd(nachalo - 1)) nachalo--;
  return (cp - nachalo) % 10;
}

/** int(s) Python для строки: пробелы по краям, знак, цифры Юникода, «_» между цифрами; иначе ValueError. */
function pyInt(s) {
  const t = str.strip(s);
  if (!/^[+-]?\p{Nd}+(?:_\p{Nd}+)*$/u.test(t)) {
    throw new PyError('ValueError', "invalid literal for int() with base 10: " + JSON.stringify(s));
  }
  let n = 0;
  for (const ch of t.replace(/^[+-]/, '').replace(/_/g, '')) n = n * 10 + cifra(ch);
  return t[0] === '-' ? -n : n;
}

/** Текст абзацев XML Office: w:t / a:t — текст, w:tab — табуляция, w:br — перевод строки; удалённое в
 * рецензировании (w:delText) не берётся. XML не разбирается (файл собран не Office) — текст по тегам. */
function _abzacy(xml, abzac) {
  let kor;
  try {
    kor = fromstring(xml);
  } catch (e) {
    if (!(e && e.pyType === 'ParseError')) throw e;
    let t = new TextDecoder('utf-8', { ignoreBOM: true }).decode(xml);
    t = re.sub('<w:delText[^>]*>.*?</w:delText>', '', t, 0, re.S);
    t = re.sub('</w:p>|</a:p>|<w:br/>|<a:br/>', '\n', t);
    return str.strip(_zip.unescape(re.sub('<[^>]+>', '', t)), '\n');
  }
  const out = [];
  for (const p of kor.iter()) {
    if (_local(p.tag) !== abzac) continue;
    const chasti = [];
    for (const x of p.iter()) {
      const n = _local(x.tag);
      if (n === 't' && x.text) chasti.push(x.text);
      else if (n === 'tab') chasti.push('\t');
      else if (n === 'br' || n === 'cr') chasti.push('\n');
    }
    out.push(chasti.join(''));
  }
  return out.join('\n');
}

const RX_LIST = re.compile(String.raw`xl/worksheets/sheet\d+\.xml$`);
const RX_SLAYD = re.compile(String.raw`ppt/slides/slide\d+\.xml$`);
const pervoeChislo = (n) => re.findall(String.raw`\d+`, n)[0];
const poNomeru = (imena) => imena.map((n) => [n, pyInt(pervoeChislo(n))]).sort((a, b) => a[1] - b[1]).map((x) => x[0]);

function _xlsx(z) {
  const obshchie = [];
  if (z.imena.includes('xl/sharedStrings.xml')) {
    for (const si of fromstring(_zip.zipProchitat(z, 'xl/sharedStrings.xml')).children) {
      obshchie.push(si.iter().filter((x) => _local(x.tag) === 't').map((x) => x.text || '').join(''));
    }
  }
  const listy = poNomeru(z.imena.filter((n) => RX_LIST.match(n)));
  const out = [];
  for (const n of listy) {
    out.push('## Лист ' + pervoeChislo(n));
    for (const row of fromstring(_zip.zipProchitat(z, n)).iter()) {
      if (_local(row.tag) !== 'row') continue;
      const kletki = [];
      for (const c of row.children) {
        if (_local(c.tag) !== 'c') continue;
        const vv = c.children.find((x) => _local(x.tag) === 'v');
        const v = vv ? vv.text : null;
        if (c.get('t') === 's' && v !== null) {
          const i = pyInt(v);
          if (i < obshchie.length) {
            const j = i < 0 ? obshchie.length + i : i;
            if (j < 0) throw new PyError('IndexError', 'list index out of range');
            kletki.push(obshchie[j]);
          } else kletki.push('');
        } else if (c.get('t') === 'inlineStr') {
          kletki.push(c.iter().filter((x) => _local(x.tag) === 't').map((x) => x.text || '').join(''));
        } else kletki.push(v || '');
      }
      if (kletki.some((k) => str.strip(k))) out.push(kletki.map((k) => str.strip(k)).join(' | '));
    }
  }
  return out.join('\n');
}

const RX_NULI = re.compile(String.raw`[\x00-\x08\x0e-\x1f]`);

/** Байты текстового файла → [текст, кодировка] или [null, null]: метка UTF-16, UTF-8, иначе cp1251. */
function decode(b) {
  if ((b[0] === 0xff && b[1] === 0xfe) || (b[0] === 0xfe && b[1] === 0xff)) {
    const t = strogo(b[0] === 0xff ? 'utf-16le' : 'utf-16be', b.subarray(2));
    return t === null ? [null, null] : [t, 'utf-16'];
  }
  for (const enc of ['utf-8-sig', 'cp1251']) {
    const t = enc === 'cp1251' ? cp1251(b) : strogo('utf-8', b);  // TextDecoder снимает метку UTF-8, как utf-8-sig
    if (t === null) continue;
    if (RX_NULI.search(t)) return [null, null];  // UTF-16 без метки читается как текст с нулями
    return [t, enc];
  }
  return [null, null];
}

/** os.path.splitext */
function splitext(p) {
  const sep = Math.max(p.lastIndexOf('/'), WIN ? p.lastIndexOf('\\') : -1);
  const tochka = p.lastIndexOf('.');
  if (tochka > sep) {
    for (let i = sep + 1; i < tochka; i++) if (p[i] !== '.') return [p.slice(0, tochka), p.slice(tochka)];
  }
  return [p, ''];
}

function chitat(put) {
  try {
    return fs.readFileSync(L(put));
  } catch (e) {
    throw os_oshibka(e);
  }
}

/** [текст, ''] или [null, почему не читается]; with_enc — третьим кодировка ('utf-8-sig', 'cp1251', …, 'office'). */
function text_of(put, with_enc = false) {
  const ext = str.lower(splitext(put)[1]);
  let enc = 'office';
  let res;
  try {
    if (TEXT.includes(ext)) {
      let t;
      [t, enc] = decode(chitat(put));
      res = t !== null ? [t.split('\r\n').join('\n'), ''] : [null, 'кодировка не распознана'];
    } else if (OFFICE.includes(ext)) {
      const z = _zip.zipRazobrat(chitat(put));
      if (ext === '.docx') res = [_abzacy(_zip.zipProchitat(z, 'word/document.xml'), 'p'), ''];
      else if (ext === '.pptx') {
        const slaydy = poNomeru(z.imena.filter((n) => RX_SLAYD.match(n)));
        res = [slaydy.map((n) => '## Слайд ' + pervoeChislo(n) + '\n' + _abzacy(_zip.zipProchitat(z, n), 'p'))
          .join('\n\n'), ''];
      } else res = [_xlsx(z), ''];
    } else if (ext === '.pdf') {
      res = [null, 'PDF не читается — выложите текст файлом .md или .docx'];
    } else {
      res = [null, 'формат ' + (ext || 'без расширения') + ' не читается'];
    }
  } catch (e) {  // испорченный файл (zip, xml, сжатие) не роняет весь прогон
    res = [null, 'файл не открылся (' + (e && e.imya ? e.imya : imya_oshibki(e)) + ')'];
  }
  return with_enc ? res.concat([enc]) : res;
}

function sha(put) {
  return crypto.createHash('sha256').update(chitat(put)).digest('hex').slice(0, 16);
}

const MESYACY = ['январ', 'феврал', 'март', 'апрел', 'ма[йя]', 'июн', 'июл', 'август', 'сентябр', 'октябр', 'ноябр',
  'декабр'];
const MES_FORMY = '(?:ь|я|е|ю|ем|ём|а)?';  // январь, января, январе; март, марта; май, мая
const RX_ISO = re.compile(String.raw`(?<!\d)(20\d\d)-(\d\d)-(\d\d)(?!\d)`);
const RX_RU = re.compile(String.raw`(?<![\d.])(\d{1,2})\.(\d{1,2})\.(20\d\d)(?!\d)`);
const RX_MES = re.compile('(?<![а-яё])(' + MESYACY.map((x) => '(?:' + x + ')').join('|') + ')' + MES_FORMY +
  String.raw`\s+(20\d\d)(?!\d)`);
const RX_MESYACY = MESYACY.map((x) => re.compile(x));

const isoData = (g, m, d) => String(g).padStart(4, '0') + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0');

/** Дата документа — первая дата в шапке (первые 15 строк), не позже сегодняшнего дня (дата цели в будущем — не дата
 * документа); иначе дата изменения файла. → [дата, 'из шапки' | 'дата файла']. */
function doc_date(put, tekst) {
  const shapka = (tekst || '').split('\n').slice(0, 15).join('\n');
  const segodnya = dt.PyDate.today();
  const sego = isoData(segodnya.year, segodnya.month, segodnya.day);
  const nayd = [];
  for (const [rx, por] of [[RX_ISO, [0, 1, 2]], [RX_RU, [2, 1, 0]]]) {
    for (const m of rx.finditer(shapka)) {
      const g = m.groups();
      const [y, mm, d] = por.map((k) => pyInt(g[k]));
      if (y < 1 || y > 9999 || mm < 1 || mm > 12 || d < 1 || d > dt.daysInMonth(y, mm)) continue;
      const iso = isoData(y, mm, d);
      if (iso <= sego) nayd.push([m.start(), iso]);
    }
  }
  for (const m of RX_MES.finditer(str.lower(shapka))) {
    const n = RX_MESYACY.findIndex((rx) => rx.match(m.group(1))) + 1;
    const g = pyInt(m.group(2));
    if (g < segodnya.year || (g === segodnya.year && n <= segodnya.month)) {
      nayd.push([m.start(), m.group(2) + '-' + String(n).padStart(2, '0')]);
    }
  }
  if (nayd.length) {
    nayd.sort((a, b) => a[0] - b[0] || json.cmpCodepoints(a[1], b[1]));
    return [nayd[0][1], 'из шапки'];
  }
  try {
    const t = dt.PyDateTime.fromtimestamp(ospath.getmtime(L(put)));
    return [isoData(t.year, t.month, t.day), 'дата файла'];
  } catch (e) {
    if (!(e && e.code)) throw e;
    return [today(), 'дата файла'];
  }
}

// ---------------------------------------------------------------- проверки

function nfc(t) {
  return (t || '').normalize('NFC');
}

const RX_KAVYCHKI = re.compile('[«»“”„"\'`*_]');
const RX_TIRE = re.compile('[–—−]');
const RX_PROBELY = re.compile(String.raw`\s+`);

function norm(t) {
  t = str.lower(nfc(t)).split('ё').join('е').split('\u00a0').join(' ').split('\u202f').join(' ');
  t = RX_KAVYCHKI.sub('', t);
  t = RX_TIRE.sub('-', t);
  t = t.split('|').join(' ');  // ячейки таблицы: цитата строки — без разделителей
  return str.strip(RX_PROBELY.sub(' ', t), ' .,;:!?-');
}

// знак строки до позиции i и с позиции i — кодовой точкой, как s[i - 1] и s[i] у Python
function znakDo(s, i) {
  const c = s.charCodeAt(i - 1);
  return c >= 0xdc00 && c <= 0xdfff && i >= 2 && s.charCodeAt(i - 2) >= 0xd800 && s.charCodeAt(i - 2) <= 0xdbff
    ? s.slice(i - 2, i) : s[i - 1];
}
function znakS(s, i) {
  return String.fromCodePoint(s.codePointAt(i));
}

/** Цитата не режет слово или число: соседний знак — не буква и не цифра, и не часть числа («1 200», «15,5»). */
function _granica(s, i, vlevo) {
  if (vlevo) {
    if (i === 0) return true;
    const a = znakDo(s, i);
    if (str.isalnum(a)) return false;
    return !(' .,'.includes(a) && i >= 2 && str.isdigit(znakDo(s, i - 1)) && str.isdigit(znakS(s, i)));
  }
  if (i >= s.length) return true;
  const a = s[i];
  if (str.isalnum(znakS(s, i))) return false;
  return !(' .,'.includes(a) && i + 1 < s.length && str.isdigit(znakS(s, i + 1)) && str.isdigit(znakDo(s, i)));
}

/** Слова цитаты подряд есть в тексте, и цитата не начинается и не кончается посреди слова или числа. */
function quote_ok(tsitata, tekst) {
  const n = norm(tsitata);
  const t = norm(tekst);
  if ([...n].length < 2) return false;
  let i = t.indexOf(n);
  while (i >= 0) {
    if (_granica(t, i, true) && _granica(t, i + n.length, false)) return true;
    i = t.indexOf(n, i + 1);
  }
  return false;
}

function quote_short(tsitata) {
  const n = norm(tsitata);
  return [...n].length < 8 || str.split(n).length < 2;
}

const RX_CHISLO = re.compile(String.raw`(?<![\d.,])([-−–](?=\d))?(\d{1,3}(?:[ ` + '\u00a0\u202f' +
  String.raw`]\d{3})+(?!\d)|\d+)([.,]\d+)?`);
const RX_RAZRYADY = re.compile('[ \u00a0\u202f]');

/** Числа текста: «1 200 500» — одно число, «15,5» = «15.5», знак минуса учитывается («−12%» ≠ «12%»). */
function numbers(t) {
  const out = [];
  t = nfc(t || '');
  for (const m of RX_CHISLO.finditer(t)) {
    let znak = m.group(1) || '';
    // минус — только перед числом, отделённым от слова: «−12%», «( -3 )»; в «10-12» дефис — диапазон
    if (znak && m.start() > 0 && !str.isspace(znakDo(t, m.start())) && !'(:'.includes(znakDo(t, m.start()))) znak = '';
    const celoe = RX_RAZRYADY.sub('', m.group(2));
    out.push((znak ? '-' : '') + celoe + (m.group(3) || '').split(',').join('.'));
  }
  return out;
}

/** Числа факта, которых нет в цитате (пусто — всё на месте). */
function numbers_ok(fakt, tsitata) {
  const v = new Set(numbers(tsitata));
  return numbers(fakt).filter((x) => !v.has(x));
}

// ---------------------------------------------------------------- факты по файлам

/** Файл фактов базы испорчен: не разбирать базу заново молча (ValueError у Python). */
class StoreError extends Error {
  constructor(msg) { super(msg); this.name = 'StoreError'; this.pyType = 'StoreError'; }
}

const slovar = (d) => d !== null && typeof d === 'object' && !Array.isArray(d) &&
  (Object.getPrototypeOf(d) === Object.prototype || Object.getPrototypeOf(d) === null);

function load_store(rab) {
  const p = ospath.join(root(rab), ...STORE.split('/'));
  if (!ospath.isfile(p)) return json.setOrder({ 'формат': 1, files: json.setOrder({}, []) }, ['формат', 'files']);
  let d = null;
  try {
    const b = fs.readFileSync(p);
    const t = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(b).replace(/\r\n?/g, '\n');
    d = json.loads(t, { floats: 'tag' });
  } catch (e) {
    if (!(e && (e.code || e.pyType === 'JSONDecodeError' || e instanceof TypeError))) throw e;
    d = null;
  }
  if (!(slovar(d) && slovar(d.files))) {
    throw new StoreError('файл фактов ' + ROOT + '/' + STORE + ' испорчен — удалите его, и база разберётся заново');
  }
  return d;
}

/** json.dump(…, ensure_ascii=False, indent=1) в файл через open(…, 'w'): на Windows каждый «\n» — «\r\n». */
function dump_json(p, v) {
  pisat_tekst(p, json.dumps(v, { ensureAscii: false, indent: 1 }));
}

function save_store(rab, store) {
  const p = ospath.join(root(rab), ...STORE.split('/'));
  fs.mkdirSync(ospath.dirname(p), { recursive: true });
  const tmp = p + '.tmp';
  dump_json(tmp, store);
  fs.renameSync(tmp, p);  // целиком или никак: оборванная запись не портит факты
}

/** Код раздела по пути от корня базы: «03-Стратегия/x.md» → «03»; вне разделов — null. */
function section_of(relp) {
  const top = relp.split('/')[0];
  for (const [k, d] of SECTIONS) if (d === top) return k;
  return null;
}

/** os.walk: на Windows — от полного пути (как обход с \\?\ у Python), пути без приставки. */
function* walk(papka) {
  yield* ospath.walk(WIN ? ospath.abspath(papka) : papka);
}

/** Файлы, которые пишет программа гипотез (журнал, планы проверки), — не материалы: их текст не становится фактами
 * базы (проверка Fable 04.12: иначе слова модели из плана шли бы уликой и «известным» числом). */
function programmy_fayl(razdel, imya) {
  return razdel === FOLDERS['07'] && (imya === 'ГИПОТЕЗЫ.md' || imya.startsWith('ПЛАН-ПРОВЕРКИ-'));
}

const sluzhebnyy = (f) => f.startsWith('.') || f.startsWith('~$');

/** Файлы в папках разделов 01–13 (с вложенными): путь от корня базы → полный путь (порядок — как у dict Python). */
function base_files(rab) {
  const b = ospath.abspath(root(rab));
  const out = new Map();
  for (const [, d] of SECTIONS) {
    for (const [kor, papki, fayly] of walk(ospath.join(b, d))) {
      const ost = papki.filter((x) => !x.startsWith('.')).sort(json.cmpCodepoints);
      papki.splice(0, papki.length, ...ost);
      for (const f of fayly.slice().sort(json.cmpCodepoints)) {
        if (sluzhebnyy(f) || programmy_fayl(d, f)) continue;
        const p = ospath.join(kor, f);
        const k = nfc(rel(b, p));  // имя с Мака (NFD) и из ответа модели (NFC) — одно
        out.set(k, p);  // тот же ключ — место прежнее, как у dict
      }
    }
  }
  return out;
}

/** Файлы материалов в названной папке (с вложенными), без служебных папок и файлов навыков. */
function material_files(papka) {
  const out = [];
  for (const [kor, papki, fayly] of walk(papka)) {
    const ost = papki.filter((x) => !x.startsWith('.') && !SKIP_DIRS.includes(x) && x !== ROOT).sort(json.cmpCodepoints);
    papki.splice(0, papki.length, ...ost);
    for (const f of fayly.slice().sort(json.cmpCodepoints)) {
      if (sluzhebnyy(f) || f === 'SKILL.md' || f === 'ONBOARDING.md') continue;
      out.push(ospath.join(kor, f));
    }
  }
  return out;
}

function line_count(tekst) {
  return tekst ? tekst.split('\n').length : 0;
}

Object.assign(B, {
  ROOT, SCHEMA, OVERVIEW, MARKER, REPORTS, STORE, TOGETHER, SECTIONS, KODY, FOLDERS, OTHER_FOLDERS, DIALOG,
  DIALOG_KODY, FROM_FILES, EMPTY_OK, WHERE, LINKS, TEXT, OFFICE, SKIP_DIRS, now, today, root, rel, is_base, init, L,
  _local, _abzacy, _xlsx, decode, text_of, sha, MESYACY, MES_FORMY, doc_date, nfc, norm, _granica, quote_ok,
  quote_short, RX_CHISLO, numbers, numbers_ok, StoreError, load_store, save_store, section_of, walk, programmy_fayl,
  base_files, material_files, line_count,
  // помощники переноса: их берут flow.cjs и reports.cjs
  fromstring, Element, pyInt, kus, splitext, imya_oshibki, os_oshibka, dump_json, slovar, cp1251,
});
