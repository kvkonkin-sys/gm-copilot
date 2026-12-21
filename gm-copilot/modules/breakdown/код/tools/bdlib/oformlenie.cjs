'use strict';
// Оформление документов набора на JS — перенос oformlenie.py (эталон — он, рядом). Один отрисовщик на все модули;
// поля документа, блоки и правила — в шапке oformlenie.py, здесь не повторяются. Node 18+, CommonJS, без пакетов.
//
// Те же имена функций, те же строки HTML и DOCX, те же фразы. Как переносится Python:
// - Документ — обычный объект JS (dict), блоки — массивы (кортежи). doc.get('x') — свойство; нет его или undefined —
//   None. Обязательное поле, которого нет, — PyError KeyError, как d['x'] у Python.
// - Числа — number JS. float, который Python печатает с «.0» (str(2.0) = «2.0»), приходит обёрткой sovm.PyFloat:
//   так str() клетки таблицы или flex у «gde» печатает то же, что Python. Без обёртки целое — int.
// - Html(s) — готовая разметка (у Python — подкласс str); зовётся с new и без. В строку — .toString().
// - Внутренние вызовы brauzery(), BRAUZERY, ZHDAT_BRAUZER идут через module.exports: их можно подменить, как
//   of.brauzery = … в тестах Python.
// - pdf() и snimok() синхронные, как у Python: браузер ждёт сторож — отдельный процесс Node (spawnSync), он же снимает
//   зависший браузер вместе с дочерними.
// - docx(): zip без сжатия, как zipfile Python (ZipInfo → ZIP_STORED); crc32 — из razbor.cjs (рядом или ../razbor/).
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');

// sovm: в исходниках — co-cpo/backlog/js/sovm/, в пакете — backlog/tools/sovm/ (кладёт сборка) или рядом (sovm/).
// Копии oformlenie лежат в модулях на разной глубине, поэтому ищем вверх от своей папки (как razbor.cjs).
function najtiSovm() {
  let d = __dirname;
  for (;;) {
    for (const k of [['sovm'], ['backlog', 'tools', 'sovm'], ['js', 'sovm'], ['tools', 'sovm']]) {
      const p = path.join(d, ...k, 'sovm.cjs');
      if (fs.existsSync(p)) return p;
    }
    const v = path.dirname(d);
    if (v === d) throw new Error('oformlenie.cjs: не найден модуль совместимости sovm (sovm/sovm.cjs)');
    d = v;
  }
}
const sovm = require(najtiSovm());
const { PyError, PyFloat, floatRepr, pyStr, pyRepr, pyPercent, pyRound, re, str: S, dt, ospath } = sovm;
const { PyDate, PyTimedelta } = dt;

const E = module.exports;

// ---------- как у Python: истинность, str(), float(), int(), dict.get, min и max ----------

function Html(s) {
  if (!(this instanceof Html)) return new Html(s);
  this.s = String(s);
}
Html.prototype.toString = function () { return this.s; };
Html.prototype.valueOf = function () { return this.s; };
Object.defineProperty(Html.prototype, 'length', { get() { return this.s.length; } });

const isNum = (x) => typeof x === 'number' || typeof x === 'boolean' || x instanceof PyFloat;  // isinstance(x, (int, float))
// число для арифметики; не число — TypeError, как «unsupported operand type(s)» у Python
function N(x) {
  if (typeof x === 'number') return x;
  if (x instanceof PyFloat) return x.v;
  if (typeof x === 'boolean') return x ? 1 : 0;
  throw new PyError('TypeError', "unsupported operand type(s): '" + tipName(x) + "'");
}
const isStr = (x) => typeof x === 'string' || x instanceof Html;

function truthy(x) {
  if (x === null || x === undefined) return false;
  if (typeof x === 'boolean') return x;
  if (typeof x === 'number') return x !== 0;
  if (x instanceof PyFloat) return x.v !== 0;
  if (typeof x === 'string') return x.length > 0;
  if (x instanceof Html) return x.s.length > 0;
  if (Array.isArray(x) || Buffer.isBuffer(x)) return x.length > 0;
  if (x instanceof Map || x instanceof Set) return x.size > 0;
  if (x instanceof PyDate) return true;
  if (typeof x === 'object') return Object.keys(x).length > 0;
  return true;
}
const or = (...v) => { for (let i = 0; i < v.length - 1; i++) if (truthy(v[i])) return v[i]; return v[v.length - 1]; };

function reprAny(x) {
  if (typeof x === 'string') return pyRepr(x);
  if (x instanceof Html) return pyRepr(x.s);
  return strAny(x);
}
// str(x) Python: и для списков и словарей (repr содержимого)
function strAny(x) {
  if (x === undefined) x = null;
  if (typeof x === 'string') return x;
  if (x instanceof Html) return x.s;
  if (Array.isArray(x)) return '[' + x.map(reprAny).join(', ') + ']';
  if (x instanceof Map) return '{' + [...x].map(([k, v]) => reprAny(k) + ': ' + reprAny(v)).join(', ') + '}';
  if (x !== null && typeof x === 'object' && !(x instanceof PyFloat) && !(x instanceof PyDate) &&
      Object.getPrototypeOf(x) === Object.prototype) {
    return '{' + Object.keys(x).map((k) => reprAny(k) + ': ' + reprAny(x[k])).join(', ') + '}';
  }
  return pyStr(x);
}

const tipName = (x) => (x === null || x === undefined ? 'NoneType' : typeof x === 'string' || x instanceof Html ? 'str'
  : typeof x === 'boolean' ? 'bool' : x instanceof PyFloat ? 'float' : typeof x === 'number' ? (Number.isInteger(x) ? 'int' : 'float')
    : Array.isArray(x) ? 'list' : 'dict');

function get(o, k, d = null) {
  if (o === null || o === undefined) throw new PyError('AttributeError', "'NoneType' object has no attribute 'get'");
  if (o instanceof Map) return o.has(k) && o.get(k) !== undefined ? o.get(k) : d;
  if (typeof o !== 'object' || Array.isArray(o)) throw new PyError('AttributeError', "'" + tipName(o) + "' object has no attribute 'get'");
  return Object.prototype.hasOwnProperty.call(o, k) && o[k] !== undefined ? o[k] : d;
}
function req(o, k) {
  if (o === null || o === undefined) throw new PyError('TypeError', "'NoneType' object is not subscriptable");
  if (Array.isArray(o)) {
    if (typeof k !== 'number') throw new PyError('TypeError', 'list indices must be integers or slices, not str');
    const i = k < 0 ? o.length + k : k;
    if (i < 0 || i >= o.length) throw new PyError('IndexError', 'list index out of range');
    return o[i] === undefined ? null : o[i];
  }
  const NET = {};
  const v = get(o, k, NET);
  if (v === NET) throw new PyError('KeyError', reprAny(k));
  return v;
}
const at = (a, i) => req(a, i);
const len = (x) => {
  if (x === null || x === undefined) throw new PyError('TypeError', "object of type 'NoneType' has no len()");
  if (typeof x === 'string' || Array.isArray(x)) return typeof x === 'string' ? [...x].length : x.length;
  if (x instanceof Html) return [...x.s].length;
  if (typeof x === 'object') return Object.keys(x).length;
  throw new PyError('TypeError', "object of type '" + tipName(x) + "' has no len()");
};
// min/max Python: первый из равных, NaN не вытесняет
const pmin = (a) => a.reduce((m, x) => (x < m ? x : m));
const pmax = (a) => a.reduce((m, x) => (x > m ? x : m));
function seq(x) {
  if (Array.isArray(x)) return x;
  if (typeof x === 'string') return [...x];
  if (x === null || x === undefined) throw new PyError('TypeError', "'NoneType' object is not iterable");
  if (typeof x === 'object' && !(x instanceof PyFloat)) return Object.keys(x);
  throw new PyError('TypeError', "'" + tipName(x) + "' object is not iterable");
}

// Цифра Юникода (Nd) → значение: цифры идут подряд десятками от нуля, значение — шаг от начала серии.
const RX_ND = /^\p{Nd}$/u;
function asciiCifry(s) {
  let out = '';
  for (const ch of s) {
    if (!RX_ND.test(ch) || (ch >= '0' && ch <= '9')) { out += ch; continue; }
    let c = ch.codePointAt(0), nachalo = c;
    while (RX_ND.test(String.fromCodePoint(nachalo - 1))) nachalo--;
    c = (c - nachalo) % 10;
    out += String(c);
  }
  return out;
}

// float(x)
function pyFloat(x) {
  if (x instanceof PyFloat) return x.v;
  if (typeof x === 'number') return x;
  if (typeof x === 'boolean') return x ? 1 : 0;
  if (isStr(x)) {
    const t = asciiCifry(S.strip(String(x)));
    if (/^[+-]?(?:\d(?:_?\d)*(?:\.(?:\d(?:_?\d)*)?)?|\.\d(?:_?\d)*)(?:[eE][+-]?\d(?:_?\d)*)?$/.test(t)) return Number(t.split('_').join(''));
    const m = /^([+-]?)(inf|infinity|nan)$/i.exec(t);
    if (m) return m[2].toLowerCase() === 'nan' ? NaN : (m[1] === '-' ? -Infinity : Infinity);
    throw new PyError('ValueError', 'could not convert string to float: ' + pyRepr(String(x)));
  }
  throw new PyError('TypeError', "float() argument must be a string or a real number, not '" + tipName(x) + "'");
}

// int(x)
function pyInt(x) {
  if (typeof x === 'boolean') return x ? 1 : 0;
  if (typeof x === 'number' || x instanceof PyFloat) {
    const v = N(x);
    if (Number.isNaN(v)) throw new PyError('ValueError', 'cannot convert float NaN to integer');
    if (!Number.isFinite(v)) throw new PyError('OverflowError', 'cannot convert float infinity to integer');
    const t = Math.trunc(v);
    return t === 0 ? 0 : t;
  }
  if (isStr(x)) {
    const t = asciiCifry(S.strip(String(x)));
    if (/^[+-]?\d(?:_?\d)*$/.test(t)) { const v = Number(t.split('_').join('')); return v === 0 ? 0 : v; }
    throw new PyError('ValueError', 'invalid literal for int() with base 10: ' + pyRepr(String(x)));
  }
  throw new PyError('TypeError', "int() argument must be a string, a bytes-like object or a real number, not '" + tipName(x) + "'");
}

// html.escape(s, quote)
function escape(s, quote = true) {
  s = s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return quote ? s.replace(/"/g, '&quot;').replace(/'/g, '&#x27;') : s;
}
function reSub(rx, repl, s) {
  if (!isStr(s)) throw new PyError('TypeError', "expected string or bytes-like object, got '" + tipName(s) + "'");
  return rx.sub(repl, String(s));
}

E.VERSIYA = '6.1';

// ---------- токены ----------

const CVET = {
  chernila: '#1B1E22', vtoroy: '#4D545C', tihiy: '#6B7179', liniya: '#D5D8DC', liniya_t: '#9AA0A8',
  bumaga: '#FFFFFF', stol: '#E6E8EB', podlozhka: '#F3F4F6',
  akcent: '#1F4E79', akcent_f: '#E3EBF3',      // синька: выбор, факт, пройденный шаг
  vnimanie: '#8A5A12', vnimanie_f: '#F6EEDF',  // охра: отклонение
  stop: '#4E3420', stop_f: '#EDE5DD',          // умбра: стоит, срок прошёл
  net: '#6B7179',                              // нет данных, не проверено
};
const METKA = { vnimanie: '▲', stop: '■', net: '○' };
const KLASS_METKI = { '▲': 'och', '■': 'umb', '○': 'gry' };
// у Python ключи None и '' — здесь null/undefined дают '' в klassVida()
const KLASS_VIDA = { vnimanie: 'och', stop: 'umb', net: 'gry', info: 'blu', '': '' };
const klassVida = (v, d) => (v === null || v === undefined ? '' : Object.prototype.hasOwnProperty.call(KLASS_VIDA, v) ? KLASS_VIDA[v] : d);
const SHRIFT = '"PT Sans","Segoe UI","Helvetica Neue",Arial,sans-serif';
const SHRIFT_CHISEL = '"PT Sans Narrow","Arial Narrow","PT Sans","Segoe UI",Arial,sans-serif';
const SHRIFT_DOCX = 'Arial';
const POLYA_MM = { verh: 20, pravo: 15, niz: 20, levo: 25 };       // ГОСТ Р 7.0.97-2025, п. 6.1
const POLYA_ALBOM_MM = { verh: 12, pravo: 12, niz: 12, levo: 15 };
const KEGL = { pismo: 12, otchet: 10.5, tablica: 9.5, meta: 8.5, h1: 16, h2: 12, h3: 10.5 };
const PAPKA_DOKUMENTOV = 'Документы';
// 8D: названия шагов с мягким переносом — длинные слова в узкой колонке пути
const SHY = '\u00ad';
const SHAGI_8D = { D1: 'Команда', D2: 'Проблема', D3: 'Сдержи' + SHY + 'вание', D4: 'Причина', D5: 'Действие',
  D6: 'Внедрение', D7: 'Предупре' + SHY + 'ждение', D8: 'Закрытие' };
const hasKey = (o, k) => k !== null && k !== undefined && Object.prototype.hasOwnProperty.call(o, k);

// ---------- числа и даты ----------

const NBSP = '\u00a0';
const UZKIY = '\u202f';  // узкий неразрывный: в крупных числах узкого шрифта обычный пробел слишком широк
const MINUS = '\u2212';
const MESYACY = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь',
  'ноябрь', 'декабрь'];

function chislo(x, znakov = null, v_tablice = true) {
  // 1234567.891 → «1 234 567,89». Разряды — неразрывным пробелом; в тексте четырёхзначные не делятся
  // (1250, но 12 500), в таблице делятся все. Минус — настоящий минус.
  if (znakov === null || znakov === undefined) znakov = Number.isInteger(pyFloat(x)) ? 0 : 2;
  if (!isNum(x)) throw new PyError('TypeError', "bad operand type for abs(): 'str'");
  const s = pyPercent('%.*f', [znakov, Math.abs(N(x))]);
  const t = s.indexOf('.');
  let cel = t < 0 ? s : s.slice(0, t);
  const drob = t < 0 ? '' : s.slice(t + 1);
  if (truthy(v_tablice) || cel.length > 4) {
    const gr = [];
    while (cel.length > 3) {
      gr.unshift(cel.slice(-3));
      cel = cel.slice(0, -3);
    }
    gr.unshift(cel);
    cel = gr.join(NBSP);
  }
  return (N(x) < 0 && pyFloat(s) !== 0 ? MINUS : '') + cel + (drob ? ',' + drob : '');
}

function dengi(x, znakov = 2, znak = true) {
  return chislo(x, znakov) + (truthy(znak) ? NBSP + '₽' : '');
}

function procent(dolya, znakov = 1) {
  // 0.6738 → «67,4 %» (доля → проценты, пробел перед знаком); ровно 1 → «100 %».
  const d = N(dolya);
  if (Math.abs(d - 1) < 1e-9 || d === 0) znakov = 0;
  return chislo(d * 100, znakov) + NBSP + '%';
}

const RX_ISO = re.compile(String.raw`(?<![\d.-])(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}:\d{2})(?::\d{2})?(?:[+-]\d{2}:?\d{2}|Z)?)?(?![\d-])`);

function data_gost(s) {
  // «2026-12-11» → «11.12.2026»; «2026-12-07T11:22+04:00» → «07.12.2026 11:22» (ГОСТ Р 7.0.97-2025, п. 5.10).
  return reSub(RX_ISO, (m) => m.group(3) + '.' + m.group(2) + '.' + m.group(1) + (m.group(4) ? ' ' + m.group(4) : ''),
    or(s, ''));
}

const RX_DATA_ISO = re.compile(String.raw`^(\d{4})-(\d{2})-(\d{2})`);
const RX_DATA_RU = re.compile(String.raw`^(\d{2})\.(\d{2})\.(\d{4})`);

function data(s) {
  // ISO-дата или «ДД.ММ.ГГГГ» → PyDate; не дата — null.
  if (s instanceof PyDate) return s;
  s = S.strip(strAny(or(s, '')));
  let m = RX_DATA_ISO.match(s);
  try {
    if (m) return new PyDate(pyInt(m.group(1)), pyInt(m.group(2)), pyInt(m.group(3)));
    m = RX_DATA_RU.match(s);
    if (m) return new PyDate(pyInt(m.group(3)), pyInt(m.group(2)), pyInt(m.group(1)));
  } catch (e) {
    if (e instanceof PyError && e.pyType === 'ValueError') return null;
    throw e;
  }
  return null;
}

const RX_DEFIS = re.compile(String.raw`(?<=\s)-(?=\s)`);

function tipograf(s) {
  // Типографика без смены смысла: даты ISO — по ГОСТ, дефис между словами — тире.
  s = data_gost(s);
  return RX_DEFIS.sub('—', s);
}

// ---------- выводы: считает код из данных, а не пишет текст ----------

const _SLOVA = { 1: ['один', 'одна', 'одно'], 2: ['два', 'две', 'два'], 3: ['три', 'три', 'три'],
  4: ['четыре', 'четыре', 'четыре'], 5: ['пять', 'пять', 'пять'], 6: ['шесть', 'шесть', 'шесть'],
  7: ['семь', 'семь', 'семь'], 8: ['восемь', 'восемь', 'восемь'], 9: ['девять', 'девять', 'девять'],
  10: ['десять', 'десять', 'десять'] };

function forma(n, odin, dva, pyat) {
  // Согласование с числом: 1 дело, 2 дела, 5 дел; 21 дело, 11 дел.
  n = Math.abs(pyInt(n));
  if (n % 10 === 1 && n % 100 !== 11) return odin;
  if (n % 10 >= 2 && n % 10 <= 4 && !(n % 100 >= 12 && n % 100 <= 14)) return dva;
  return pyat;
}

function skolko(n, odin, dva, pyat, rod = 'm') {
  // «три дела», «одно дело», «12 дел»: до десяти — словом, дальше — цифрами. rod: m, f, n.
  n = pyInt(n);
  const i = req({ m: 0, f: 1, n: 2 }, rod);
  const slovo = hasKey(_SLOVA, n) ? _SLOVA[n][i] : chislo(n, 0, false);
  return strAny(slovo) + ' ' + strAny(forma(n, odin, dva, pyat));
}

function vo_skolko_raz(a, b) {
  // Во сколько раз a больше b, округлено до целого; нет данных, ноль или меньше полутора раз — null.
  try {
    a = pyFloat(a); b = pyFloat(b);
  } catch (e) {
    if (e instanceof PyError && (e.pyType === 'TypeError' || e.pyType === 'ValueError')) return null;
    throw e;
  }
  if (a <= 0 || b <= 0 || a / b < 1.5) return null;
  return pyRound(a / b);
}

const DOLI = [[1 / 4, 'четверть'], [1 / 3, 'треть'], [1 / 2, 'половина'], [2 / 3, 'две трети'], [3 / 4, 'три четверти'],
  [1.0, 'всё']];

function dolya_slovami(chast, celoe, dopusk = 0.03) {
  // 154 из 202 → «три четверти»: только если доля близка к простой дроби (±3 пункта), иначе null.
  let x;
  try {
    if (!truthy(celoe) || pyFloat(celoe) <= 0) return null;
    x = pyFloat(chast) / pyFloat(celoe);
  } catch (e) {
    if (e instanceof PyError && (e.pyType === 'TypeError' || e.pyType === 'ValueError')) return null;
    throw e;
  }
  for (const [d, slovo] of DOLI) if (Math.abs(x - d) <= N(dopusk)) return slovo;
  return null;
}

function deshevle_na(dorogo, deshevo) {
  // Цена большей партии против меньшей: на сколько процентов дешевле (доля 0…1); нет данных или не дешевле — null.
  let a, b;
  try {
    a = pyFloat(dorogo); b = pyFloat(deshevo);
  } catch (e) {
    if (e instanceof PyError && (e.pyType === 'TypeError' || e.pyType === 'ValueError')) return null;
    throw e;
  }
  if (a <= 0 || b >= a) return null;
  return (a - b) / a;
}

function dney_mezhdu(ranshe, pozzhe) {
  // Сколько дней от ranshe до pozzhe (ISO или ДД.ММ.ГГГГ); нет даты — null.
  const a = data(ranshe), b = data(pozzhe);
  if (!a || !b) return null;
  return b.sub(a).days;
}

function oee_poteri(dostupnost, proizvoditelnost, kachestvo) {
  // Ступени OEE: сколько пунктов планового времени забрал каждый шаг. Нет составляющей — null.
  if ([dostupnost, proizvoditelnost, kachestvo].some((x) => x === null || x === undefined)) return null;
  const a = N(dostupnost);
  const ap = a * N(proizvoditelnost);
  const apq = ap * N(kachestvo);
  return { ostanovki: 1 - a, medlennaya: a - ap, brak: ap - apq, oee: apq, stupeni: [1.0, a, ap, apq] };
}

function punktov(x) {
  // Доля 0…1 → «22 пункта», «меньше одного» — для подписи под ступенями.
  const p = N(x) * 100;
  if (p < 1) return 'меньше одного';
  const n = pyRound(p);
  return n + ' ' + forma(n, 'пункт', 'пункта', 'пунктов');
}

// ---------- таблицы: где числа ----------

const RX_CHISLO_YACHEYKI = re.compile(
  String.raw`^[−\-+]?\d[\d\u00a0\u202f ]*(?:[.,]\d+)?(?:\s?(?:%|₽|руб\.?|шт\.?|кг|т|мм|мин|ч|дн\.?|σ))?` +
  String.raw`(?:\s?\([−\-+]?\d[\d\u00a0 ]*(?:[.,]\d+)?\))?$|^\d{2}\.\d{2}\.\d{4}$`);
const PUSTO = ['', '—', '–', '-', 'нет', 'н/д'];

function chislovaya(yach) {
  return !!RX_CHISLO_YACHEYKI.match(S.strip(strAny(yach)));
}

function chislovye_stolbcy(shapka, stroki) {
  // Номера столбцов, где числа: не меньше двух третей непустых клеток — числа.
  const out = [];
  for (let i = 1; i < len(shapka); i++) {  // первый столбец — названия строк, всегда слева
    const kl = seq(stroki).filter((r) => i < len(r) && !PUSTO.includes(S.strip(strAny(seq(r)[i]))))
      .map((r) => S.strip(strAny(seq(r)[i])));
    if (kl.length && kl.filter((k) => chislovaya(k)).length * 3 >= kl.length * 2) out.push(i);
  }
  return out;
}

// ---------- строка текста → HTML ----------

const RX_METKA = re.compile(String.raw`(?:^|(?<=[\s(;,—]))([▲■○])[ \u00a0]?(?:\*\*(.+?)\*\*)?`);
const RX_SOSTAV_CHISLA = re.compile(String.raw`(?<![\w,])[−\-]?\d{1,3}(?:[ \u00a0]\d{3})+(?:,\d+)?(?:[ \u00a0](?:%|₽|руб\.|шт|кг|мм|мин|т))?` +
  String.raw`|(?<![\w,])[−\-]?\d+(?:,\d+)?[ \u00a0](?:%|₽|шт|кг|мм|мин|т)(?!\w)`);
const RX_ZHIRNOE = re.compile(String.raw`\*\*(.+?)\*\*`);
const RX_KOD = re.compile('`([^`]+)`');

function _e(s) {
  return escape(strAny(s), true);
}

function _chisla_html(s) {
  const out = [];
  let p = 0;
  for (const n of RX_SOSTAV_CHISLA.finditer(s)) {
    out.push(_e(s.slice(p, n.start())));
    let t = n.group(0);
    if (t.startsWith('-')) t = MINUS + t.slice(1);
    out.push('<span class="nw">' + _e(t) + '</span>');
    p = n.end();
  }
  out.push(_e(s.slice(p)));
  return out.join('');
}

function stroka_html(s) {
  // Экранирование, **жирное**, числа с единицами — без переноса; отметка ▲ ■ ○ — значок своим цветом, жирная
  // фраза сразу за ним — тем же цветом. Html(...) вставляется как есть.
  if (s instanceof Html) return s.s;
  s = tipograf(s === null || s === undefined ? '' : strAny(s));
  const out = [];
  let poz = 0;
  for (const m of RX_METKA.finditer(s)) {
    out.push(_chisla_html(s.slice(poz, m.start())));
    const kl = KLASS_METKI[m.group(1)];
    out.push('<span class="mk ' + kl + '">' + m.group(1) + '</span>');
    if (m.group(2)) out.push('<b class="' + kl + '">' + _chisla_html(m.group(2)) + '</b>');
    poz = m.end();
  }
  out.push(_chisla_html(s.slice(poz)));
  let t = out.join('');
  t = RX_ZHIRNOE.sub('<b>\\1</b>', t);
  return RX_KOD.sub('<span class="nw">\\1</span>', t);
}

function _proc_css(x) {
  const v = N(x) * 100;
  const m = v < 100.0 ? v : 100.0;                                            // min(100.0, v)
  return pyPercent('%.1f%%', [m > 0.0 ? m : 0.0]);                            // max(0.0, …)
}

Object.assign(E, {
  Html, CVET, METKA, KLASS_METKI, KLASS_VIDA, SHRIFT, SHRIFT_CHISEL, SHRIFT_DOCX, POLYA_MM, POLYA_ALBOM_MM, KEGL,
  PAPKA_DOKUMENTOV, SHY, SHAGI_8D, NBSP, UZKIY, MINUS, MESYACY, chislo, dengi, procent, RX_ISO, data_gost, data, tipograf,
  forma, skolko, vo_skolko_raz, DOLI, dolya_slovami, deshevle_na, dney_mezhdu, oee_poteri, punktov, RX_CHISLO_YACHEYKI,
  PUSTO, chislovaya, chislovye_stolbcy, RX_METKA, RX_SOSTAV_CHISLA, _e, _chisla_html, stroka_html, _proc_css,
});

// ---------- CSS: общий стиль макетов (maket/base.css) и компоненты главных графиков ----------
// Строки — те же, что CSS_OSNOVA и CSS_ALBOM в oformlenie.py (перенесены машиной, построчно).

const CSS_OSNOVA = [
  "",
  ":root{color-scheme:light dark;",
  "--desk:light-dark(#e6e8eb,#0f1113);--paper:light-dark(#ffffff,#1a1d21);",
  "--ink:light-dark(#1b1e22,#e9ebee);--ink2:light-dark(#4d545c,#b4bac2);--ink3:light-dark(#6b7179,#949aa3);",
  "--line:light-dark(#d5d8dc,#33383f);--line2:light-dark(#9aa0a8,#5a6069);--tint:light-dark(#f3f4f6,#22262b);",
  "--blue:light-dark(#1f4e79,#8fb6de);--blue-bg:light-dark(#e3ebf3,#1d2a38);",
  "--och:light-dark(#8a5a12,#dcae63);--och-bg:light-dark(#f6eedf,#33291a);",
  "--umb:light-dark(#4e3420,#cfae92);--umb-bg:light-dark(#ede5dd,#30261e);",
  "--hatch:repeating-linear-gradient(-45deg,var(--och-bg) 0 4px,transparent 4px 8px)}",
  "*{box-sizing:border-box;min-width:0}",
  "html{scroll-padding-top:24px}",
  "body{margin:0;background:var(--desk);color:var(--ink);font:16px/1.5 @@SHRIFT@@;overflow-x:clip;-webkit-text-size-adjust:100%}",
  ".sheet{max-width:var(--w,900px);margin:clamp(0px,3vw,40px) auto;background:var(--paper);padding:clamp(24px,5vw,64px) max(4.5vw,16px);box-shadow:0 1px 2px rgba(0,0,0,.06),0 8px 24px rgba(0,0,0,.06)}",
  "h1,h2,h3{font-weight:700;margin:0;text-wrap:balance}",
  "h1{font-size:clamp(28px,4.4vw,40px);line-height:1.08;letter-spacing:-.02em}",
  "h2{font-size:20px;line-height:1.25;margin:40px 0 12px}",
  "h3{font-size:16px;line-height:1.35;margin:20px 0 6px}",
  "p{margin:0 0 10px;max-width:70ch}",
  ".lead{font-size:18px;line-height:1.45;margin-top:14px;max-width:62ch}",
  ".meta,.small{font-size:13px;color:var(--ink3);line-height:1.45}",
  ".meta{margin-top:10px}",
  ".ink2{color:var(--ink2)}.centr{text-align:center;max-width:none}",
  ".num,td.n,th.n{font-variant-numeric:tabular-nums;text-align:right;white-space:nowrap}",
  ".nw{white-space:nowrap}",
  "b,strong{font-weight:700}",
  ".blue{color:var(--blue)}",
  ".mk{font-family:Arial,\"Segoe UI\",sans-serif;font-size:.9em;display:inline-block;width:1.1em;margin-right:.2em;font-style:normal}",
  ".och{color:var(--och)}.umb{color:var(--umb)}.gry{color:var(--ink3)}.blu{color:var(--blue)}",
  ".flag{padding:10px 14px;border-left:3px solid currentColor;margin:12px 0}",
  ".flag.och{background:var(--och-bg)}.flag.umb{background:var(--umb-bg)}.flag.gry{background:var(--tint)}.flag.blu{background:var(--blue-bg)}",
  ".flag>span{color:var(--ink)}.flag>span.mk{color:inherit}.flag p{margin:0;max-width:none;color:var(--ink)}",
  "code{font:inherit;white-space:nowrap}",
  ".kind{font-size:14px;color:var(--ink3);margin-bottom:8px}",
  ".draft{font-size:14px;color:var(--ink2);padding:8px 12px;border:1px dashed var(--line2);display:inline-block;margin-bottom:16px}",
  ".blank{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:16px 32px;padding-bottom:20px;border-bottom:1px solid var(--line);margin-bottom:28px}",
  ".org{font-weight:700;font-size:17px;line-height:1.3}",
  ".org>span{display:block;font-weight:400;font-size:13px;color:var(--ink3)}",
  ".reg{font-size:15px;line-height:1.5}",
  ".to{justify-self:end;text-align:left;font-size:16px;line-height:1.4;max-width:280px}",
  ".hello{text-align:center;margin:18px 0 12px}",
  ".sign-row{display:grid;grid-template-columns:auto minmax(60px,1fr) auto;align-items:end;gap:0;margin-top:36px;break-inside:avoid}",
  ".sign-row .ln{border-bottom:1px solid var(--line2);height:22px;margin:0 20px}",
  ".scroll{overflow-x:auto}",
  "table{border-collapse:collapse;width:100%;font-size:14px;line-height:1.4}",
  "th{font-weight:700;color:var(--ink2);text-align:left;vertical-align:bottom;padding:8px 10px 6px;border-bottom:1px solid var(--line2)}",
  "td{padding:8px 10px;border-bottom:1px solid var(--line);vertical-align:top}",
  "th:first-child,td:first-child{padding-left:0}th:last-child,td:last-child{padding-right:0}",
  "tr.total td{font-weight:700;border-top:1px solid var(--line2);border-bottom:0}",
  "th.pk{color:var(--blue);border-bottom:2px solid var(--blue)}td.pk{background:var(--blue-bg)}",
  ".tcap{font-size:13px;color:var(--ink2);margin:0 0 4px}",
  "thead{display:table-header-group}tr{break-inside:avoid}",
  ".dl{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:6px 20px;margin:0 0 10px;font-size:15px}",
  ".dl dt{color:var(--ink2)}.dl dd{margin:0}",
  ".fill{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:0 20px;font-size:15px;margin:0 0 10px}",
  ".fill dt{color:var(--ink2);padding:14px 0 4px}.fill dd{margin:0;border-bottom:1px solid var(--line2);min-height:28px}",
  ".fill dd small{display:block;font-size:12px;color:var(--ink3);padding-top:30px}",
  "ul.l,ol.l{margin:6px 0 10px;padding-left:1.2em;max-width:70ch}ul.l li,ol.l li{margin:4px 0}",
  "ul.mks{list-style:none;padding-left:0}ul.mks li{padding-left:1.2em;text-indent:-1.2em}",
  ".stamp{display:grid;grid-template-columns:repeat(var(--k,6),minmax(0,1fr));border:1px solid var(--line2);margin-top:40px;font-size:13px;break-inside:avoid}",
  ".stamp div{padding:6px 8px;border-left:1px solid var(--line)}.stamp div:first-child{border-left:0}",
  ".stamp div>b{display:block;font-weight:400;color:var(--ink3);font-size:12px}",
  ".sender{max-width:var(--w,900px);margin:0 auto 40px;padding:16px max(4.5vw,16px);font-size:14px;color:var(--ink2);border-top:1px dashed var(--line2)}",
  ".sender h2{font-size:15px;margin:0 0 6px;color:var(--ink2)}",
  ".sender p{margin:4px 0}",
  ".foot{margin-top:28px;font-size:13px;color:var(--ink3)}.foot p{margin:2px 0;max-width:none}",
  "/* условия, просьба, вывод */",
  ".terms{display:grid;grid-template-columns:repeat(var(--k,4),minmax(0,1fr));gap:0;border-top:1px solid var(--line2);border-bottom:1px solid var(--line2);margin:28px 0 12px}",
  ".terms div{padding:12px 16px 12px 0;font-size:15px;line-height:1.35;overflow-wrap:anywhere}",
  ".terms div+div{padding-left:16px;border-left:1px solid var(--line)}",
  ".terms div>b{display:block;font-size:13px;font-weight:400;color:var(--ink3);margin-bottom:2px}",
  ".ask{display:grid;grid-template-columns:minmax(0,1fr);gap:0;margin:8px 0 10px;padding:0;list-style:none;counter-reset:q}",
  ".ask li{counter-increment:q;display:grid;grid-template-columns:28px minmax(0,1fr);padding:10px 0;border-bottom:1px solid var(--line)}",
  ".ask li::before{content:counter(q)\".\";font-weight:700}",
  ".key{margin:20px 0 10px;padding:12px 16px;background:var(--blue-bg);font-size:16px;max-width:none}",
  "/* ряд крупных чисел */",
  ".figs{display:grid;grid-template-columns:repeat(var(--k,4),minmax(0,1fr));border-top:1px solid var(--line2);border-bottom:1px solid var(--line2);margin:24px 0 0}",
  ".figs div{padding:12px 16px 12px 0;font-size:14px;color:var(--ink2);line-height:1.35}",
  ".figs div+div{padding-left:16px;border-left:1px solid var(--line)}",
  ".figs div>b{display:block;font:700 clamp(28px,3.4vw,40px)/1.05 @@SHRIFT_CHISEL@@;color:var(--ink);font-variant-numeric:tabular-nums;white-space:nowrap}",
  ".figs .o>b{color:var(--blue)}.figs .w>b{color:var(--och)}.figs .u>b{color:var(--umb)}",
  ".figs .g>b{font:700 18px/1.3 @@SHRIFT@@;color:var(--ink3);white-space:normal;padding:6px 0 4px}",
  "/* КП: цена и полоса срока на шкале времени против сроков запроса */",
  ".ladder{margin:28px 0 8px;border-top:1px solid var(--line2)}",
  ".rung{display:grid;grid-template-columns:minmax(150px,1.1fr) minmax(150px,1fr) minmax(0,3fr);gap:8px 24px;align-items:center;padding:16px 0;border-bottom:1px solid var(--line)}",
  ".what{font-size:15px;line-height:1.3}.what>b{display:block;font-size:20px}",
  ".price{font-size:clamp(26px,3.4vw,34px);font-weight:700;line-height:1;color:var(--blue);font-variant-numeric:tabular-nums;white-space:nowrap}",
  ".price small{display:block;font-size:13px;font-weight:400;color:var(--ink3);margin-top:6px;letter-spacing:0;white-space:normal}",
  ".track{position:relative;height:44px}",
  ".track .base{position:absolute;left:0;right:0;top:20px;height:1px;background:var(--line)}",
  ".track .bar{position:absolute;left:0;top:14px;height:12px;background:var(--blue)}",
  ".track .end{position:absolute;top:11px;font-size:14px;line-height:18px;white-space:nowrap;padding:0 6px 0 10px;color:var(--ink2);background:var(--paper);z-index:1}",
  ".track .end.l{padding:0 10px 0 6px;transform:translateX(-100%)}",
  ".track .end b{color:var(--ink)}",
  ".track .dd{position:absolute;top:-16px;bottom:-16px;border-left:1px dashed var(--och)}",
  ".track .none{position:absolute;left:0;top:10px;font-size:14px;background:var(--paper);padding-right:8px;z-index:1}",
  ".scale{display:grid;grid-template-columns:minmax(150px,1.1fr) minmax(150px,1fr) minmax(0,3fr);gap:0 24px;padding-top:6px}",
  ".axis{position:relative;height:40px;font-size:12px;color:var(--ink3)}",
  ".axis>span{position:absolute;top:0;transform:translateX(-50%);white-space:nowrap}",
  ".axis>span.f{transform:none}",
  ".axis>i{position:absolute;top:18px;transform:translateX(-50%);white-space:nowrap;font-style:normal;color:var(--och)}",
  ".axis>i.r{transform:translateX(-100%)}",
  "/* уведомление: поле допуска и замеры */",
  ".fit{margin:28px 0 6px;border-top:1px solid var(--line2);padding-top:14px}",
  ".fit-h,.fit .row,.fitwrap{display:grid;grid-template-columns:120px minmax(0,1fr) 90px;gap:0 16px}",
  ".fit-h{font-size:13px;color:var(--ink3)}",
  ".fit .row{align-items:center;height:44px;border-bottom:1px solid var(--line)}",
  ".fit .lab{font-size:14px;color:var(--ink2)}",
  ".fit .val{font-size:18px;font-weight:700;font-variant-numeric:tabular-nums;text-align:right;white-space:nowrap}",
  ".lane{position:relative;height:100%}",
  ".zone{position:absolute;top:0;bottom:0;background:var(--blue-bg);border-left:2px solid var(--blue);border-right:2px solid var(--blue)}",
  ".dot{position:absolute;top:50%;width:14px;height:14px;margin:-7px 0 0 -7px;background:var(--och);clip-path:polygon(50% 0,100% 100%,0 100%)}",
  ".dot.in{background:var(--blue);clip-path:circle(45%)}",
  ".ticks{position:relative;height:40px;font-size:13px;color:var(--ink2)}",
  ".ticks span{position:absolute;top:6px;transform:translateX(-50%);white-space:nowrap;font-variant-numeric:tabular-nums}",
  ".zlab{position:absolute;top:24px;text-align:center;color:var(--blue);font-weight:700;font-size:13px;white-space:nowrap}",
  ".parts{display:flex;flex-wrap:wrap;gap:6px;margin:20px 0 6px}",
  ".parts i{width:22px;height:22px;border:1.5px solid var(--line2);border-radius:3px}",
  ".parts i.bad{background:var(--och);border-color:var(--och)}",
  "/* 8D: путь D1–D8 и где лежат детали */",
  ".route{display:grid;grid-template-columns:repeat(var(--k,8),minmax(0,1fr));margin:36px 0 8px;position:relative;padding:24px 0 20px;border-top:1px solid var(--line2)}",
  ".st{position:relative;padding:0 10px 0 0}",
  ".st::before{content:\"\";position:absolute;top:18px;left:0;right:0;height:3px;background:var(--blue)}",
  ".st.todo::before{background:none;border-top:2px dashed var(--line2)}",
  ".st:last-child::before{right:auto;width:38px}",
  ".st .c{position:relative;width:38px;height:38px;border-radius:50%;background:var(--blue);color:var(--paper);font-weight:700;font-size:14px;font-style:normal;display:grid;place-items:center}",
  ".st.todo .c{background:var(--paper);color:var(--ink2);border:2px dashed var(--line2)}",
  ".st>b{display:block;margin-top:12px;font-size:17px;line-height:1.2;hyphens:manual}",
  ".st>span{display:block;font-size:14px;line-height:1.35;color:var(--ink2);margin-top:6px}",
  ".st.todo>span{color:var(--ink3)}",
  ".where{margin:20px 0 4px}",
  ".wbar{display:flex;height:34px;border:1px solid var(--line2)}",
  ".wbar div{display:flex;align-items:center;padding:0 10px;font-size:14px;font-weight:700;white-space:nowrap;overflow:hidden}",
  ".wbar div:nth-child(1){background:var(--blue-bg)}.wbar div+div{background:var(--tint);border-left:1px solid var(--line2)}",
  ".wlab{display:flex;font-size:13px;color:var(--ink2);margin-top:6px}.wlab div{padding-right:10px}",
  ".cands{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:24px;margin-top:8px}",
  ".cand{border-top:3px solid var(--line2);padding-top:12px}.cand.lead{border-top-color:var(--blue)}",
  ".cand h3{margin-top:0}",
  ".link{margin:12px 0;font-size:15px}.link p{margin:2px 0}",
  ".pro,.con{display:grid;grid-template-columns:76px minmax(0,1fr);font-size:14px}",
  ".pro em,.con em{font-style:normal;color:var(--ink3)}",
  ".test{font-size:14px;color:var(--ink2);border-top:1px solid var(--line);padding-top:8px}",
  "/* утро цеха: план против факта со штриховкой недобора; полосы одного масштаба */",
  ".pf{margin:28px 0 6px}",
  ".pf-row{display:grid;grid-template-columns:150px minmax(0,1fr) 150px;gap:16px;align-items:center;padding:10px 0;border-bottom:1px solid var(--line)}",
  ".pf-row .nm{font-weight:700;font-size:15px}",
  ".pf-row .nm>span{display:block;font-weight:400;font-size:13px;color:var(--ink3)}",
  ".bars{position:relative;height:30px}",
  ".plan{position:absolute;left:0;top:0;bottom:0;border:1.5px solid var(--line2);background:var(--hatch)}",
  ".fact{position:absolute;left:0;top:0;bottom:0;background:var(--blue)}",
  ".pf-row .d{font-variant-numeric:tabular-nums;text-align:right;font-size:14px;color:var(--ink2);white-space:nowrap}",
  ".pf-row .d>b{display:block;font-size:18px;color:var(--och)}.pf-row .d>b.ok{color:var(--ink)}",
  ".legend{display:flex;flex-wrap:wrap;gap:6px 20px;font-size:13px;color:var(--ink2);margin-top:10px}",
  ".legend i{display:inline-block;width:18px;height:12px;vertical-align:-1px;margin-right:6px}",
  ".legend i.f{background:var(--blue)}.legend i.p{border:1.5px solid var(--line2);background:var(--hatch)}",
  ".hbw h3{margin:0 0 8px;font-size:15px}",
  ".hb{display:grid;grid-template-columns:110px minmax(0,1fr) 64px;gap:12px;align-items:center;padding:6px 0;font-size:14px;border-bottom:1px solid var(--line)}",
  ".hb .t{height:14px;background:var(--line)}",
  ".hb .t i{display:block;height:100%;background:var(--ink2)}",
  ".hb .t i.u{background:var(--umb)}.hb .t i.o{background:var(--och)}.hb .t i.b{background:var(--blue)}",
  ".hb .v{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}",
  ".hb.head{color:var(--ink3);font-size:13px;border-bottom:1px solid var(--line2)}",
  ".decide{list-style:none;padding:0;margin:0}",
  ".decide li{display:grid;grid-template-columns:28px minmax(0,1fr);padding:12px 0;border-bottom:1px solid var(--line);font-size:16px}",
  ".decide li>.mk{font-size:16px;padding-top:2px}",
  ".decide p{margin:2px 0 0;font-size:14px;color:var(--ink2)}",
  ".decide .act{display:block;margin-top:4px;font-size:14px;color:var(--ink2)}",
  ".two{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:24px 48px}",
  "/* «Предприятие сегодня»: решить сегодня, ступени OEE, колонки */",
  ".svezh{display:flex;flex-wrap:wrap;gap:4px 18px;font-size:13px;color:var(--ink2);padding:10px 0;border-top:1px solid var(--line);border-bottom:1px solid var(--line);margin-top:16px}",
  ".today{list-style:none;padding:0;margin:0;display:grid;grid-template-columns:repeat(var(--k,3),minmax(0,1fr));gap:0;border-top:3px solid var(--ink)}",
  ".today li{padding:14px 20px 14px 0;font-size:16px;line-height:1.35}",
  ".today li+li{padding-left:20px;border-left:1px solid var(--line)}",
  ".today li>b{display:block;font-size:18px;margin-bottom:4px}",
  ".today .act{display:block;margin-top:6px;font-size:14px;color:var(--ink2)}",
  ".cols{display:grid;grid-template-columns:minmax(0,1.35fr) minmax(0,1fr);gap:32px 48px;margin-top:8px}",
  ".steps{margin-top:18px}",
  ".step{display:grid;grid-template-columns:170px minmax(0,1fr) 64px;gap:12px;align-items:center;padding:7px 0}",
  ".step .l{font-size:14px;line-height:1.25}.step .l>span{display:block;font-size:12.5px;color:var(--ink3)}",
  ".step .t{position:relative;height:26px}",
  ".step .t i{position:absolute;top:0;bottom:0;left:0;background:var(--line2)}",
  ".step .t s{position:absolute;top:0;bottom:0;background:var(--hatch);border:1px solid var(--och);text-decoration:none}",
  ".step .v{text-align:right;font-variant-numeric:tabular-nums;font-weight:700;white-space:nowrap}",
  ".step.oee .t i{background:var(--blue)}.step.oee .v{color:var(--blue);font-size:22px}",
  ".side section{padding:12px 0;border-bottom:1px solid var(--line)}",
  ".side section:first-child{padding-top:0}",
  ".side h3{margin:0 0 6px;font-size:16px}",
  ".side p{margin:4px 0;font-size:14.5px;line-height:1.45}",
  "/* сравнение: суммы в одном масштабе, решение на столбце */",
  ".vols{display:grid;grid-template-columns:repeat(var(--k,2),minmax(0,1fr));gap:24px 48px;margin-top:28px}",
  ".vol h3{margin:0 0 4px;font-size:18px}",
  ".vol .sub{font-size:13px;color:var(--ink3);margin-bottom:12px}",
  ".chart{display:grid;grid-template-columns:repeat(var(--n,2),minmax(0,1fr));gap:20px;align-items:end;height:250px;border-bottom:1.5px solid var(--ink2);padding:0 8px}",
  ".col{display:flex;flex-direction:column;justify-content:flex-end;height:100%}",
  ".col .sum{font:700 clamp(22px,2.6vw,30px)/1.05 @@SHRIFT_CHISEL@@;font-variant-numeric:tabular-nums;white-space:nowrap;margin-bottom:6px}",
  ".col .sum small{display:block;font:400 12.5px/1.3 @@SHRIFT@@;color:var(--ink3);white-space:normal}",
  ".col .b{background:var(--line2);min-height:2px}",
  ".col.pick .b{background:var(--blue)}.col.pick .sum{color:var(--blue)}",
  ".col.na .b{background:none;border:1.5px dashed var(--line2);border-bottom:0}",
  ".col.na .sum{color:var(--ink3)}",
  ".names{display:grid;grid-template-columns:repeat(var(--n,2),minmax(0,1fr));gap:20px;padding:8px 8px 0;font-size:14px;line-height:1.3}",
  ".names div>b{display:block;font-size:15px}",
  ".verdict{display:block;margin-top:4px;font-size:13px}",
  "@media(max-width:900px){.today{grid-template-columns:minmax(0,1fr)}.today li+li{padding-left:0;border-left:0;border-top:1px solid var(--line)}.cols,.two{grid-template-columns:minmax(0,1fr)}}",
  "@media(max-width:760px){.vols{grid-template-columns:minmax(0,1fr)}.chart{height:200px}}",
  "@media(max-width:720px){",
  " .rung{grid-template-columns:minmax(0,1fr) auto}.track{grid-column:1/-1}",
  " .scale{grid-template-columns:minmax(0,1fr)}.scale>div:not(.axis){display:none}",
  " .terms{grid-template-columns:repeat(2,minmax(0,1fr))}.terms div:nth-child(odd){border-left:0;padding-left:0}",
  " .route{grid-template-columns:minmax(0,1fr);gap:0}",
  " .st{display:grid;grid-template-columns:38px minmax(0,1fr);column-gap:14px;padding:0 0 16px}",
  " .st::before{top:0;bottom:0;left:17px;right:auto;width:3px;height:auto}",
  " .st.todo::before{border-top:0;border-left:2px dashed var(--line2);width:0}",
  " .st:last-child::before{display:none}",
  " .st>b{margin-top:4px;grid-column:2}.st>span{grid-column:2}.st .c{grid-row:1/3}",
  " .cands{grid-template-columns:minmax(0,1fr)}",
  "}",
  "@media(max-width:600px){",
  " body{font-size:16px}.sheet{margin:0;box-shadow:none}",
  " .blank{grid-template-columns:minmax(0,1fr)}.to{justify-self:start}",
  " table{font-size:13px}th,td{padding:6px 4px}",
  " .stack thead{display:none}.stack tr{display:grid;padding-block:8px;border-bottom:1px solid var(--line)}.stack td{display:flex;justify-content:space-between;gap:12px;border:0;padding:2px 0;text-align:right}.stack td::before{content:attr(data-l);color:var(--ink3);text-align:left}",
  " .stamp{grid-template-columns:repeat(2,minmax(0,1fr))}.stamp div{border-left:0;border-top:1px solid var(--line)}",
  " .dl,.fill{grid-template-columns:minmax(0,1fr)}.dl dd{margin-bottom:8px}",
  " .figs{grid-template-columns:repeat(2,minmax(0,1fr))}.figs div:nth-child(n){border-left:0;padding-left:0;border-top:1px solid var(--line)}.figs div:nth-child(even){padding-left:12px;border-left:1px solid var(--line)}",
  " .fit-h,.fit .row,.fitwrap{grid-template-columns:76px minmax(0,1fr) 64px;gap:0 8px}.fit .val{font-size:15px}",
  " .pf-row{grid-template-columns:minmax(0,1fr) auto}.bars{grid-column:1/-1;grid-row:2}",
  " .hb{grid-template-columns:84px minmax(0,1fr) 56px}",
  " .step{grid-template-columns:minmax(0,1fr) 56px}.step .t{grid-column:1/-1;grid-row:2}",
  "}",
  "@page{size:A4;margin:20mm 15mm 20mm 25mm;@bottom-left{content:\"@@KOLONTITUL@@\";font:8pt Arial,sans-serif;color:#6b7179}@bottom-right{content:\"лист \" counter(page) \" из \" counter(pages);font:8pt Arial,sans-serif;color:#6b7179}@top-center{content:counter(page);font:9pt Arial,sans-serif}}",
  "@page:first{@top-center{content:none}}",
  "@media print{",
  " :root{color-scheme:light}",
  " body{background:#fff;font-size:10.5pt;line-height:1.4}",
  " .sheet{max-width:none;margin:0;padding:0;box-shadow:none}",
  " .sender,.noprint{display:none}",
  " h1{font-size:20pt}h2{font-size:13pt;margin-top:16pt;break-after:avoid}h3{font-size:11pt;break-after:avoid}",
  " .lead{font-size:11.5pt}table{font-size:9.5pt}a{color:inherit;text-decoration:none}",
  " .razryv{break-after:page}",
  " .flag,.track .bar,.zone,.dot,.parts i.bad,.st .c,.st::before,.wbar div,.key,.fact,.plan,.hb .t i,.step .t i,.step .t s,.col .b,td.pk,.legend i{print-color-adjust:exact;-webkit-print-color-adjust:exact}",
  " .ladder{margin-top:14pt}.rung{padding:8pt 0}.price{font-size:20pt}.terms{margin-top:14pt}",
  " .fit{margin-top:12pt}.figs div>b{font-size:22pt}.pf{margin-top:12pt}",
  " .route{margin-top:16pt}.st .c{width:24pt;height:24pt;font-size:9pt}.st::before{top:11pt}.st>b{font-size:10pt}.st>span{font-size:8.5pt}",
  " .cand,section,.vol{break-inside:avoid}.chart{height:150pt}.col .sum{font-size:16pt}",
  "}",
  "",
].join('\n');

const CSS_ALBOM = [
  "",
  "@page{size:A4 landscape;margin:12mm 12mm 12mm 15mm;@bottom-left{content:\"@@KOLONTITUL@@\";font:7.5pt Arial,sans-serif;color:#6b7179}@bottom-right{content:\"лист \" counter(page) \" из \" counter(pages);font:7.5pt Arial,sans-serif;color:#6b7179}@top-center{content:none}}",
  "@media print{body{font-size:9pt}h1{font-size:17pt}h2{font-size:11pt;margin:8pt 0 4pt}.svezh{font-size:7.5pt;padding:4pt 0;margin-top:6pt}.today li{font-size:9pt;padding-top:6pt;padding-bottom:6pt}.today li>b{font-size:10pt}.today .act{font-size:8pt}.figs div>b{font-size:18pt}.figs div{font-size:7.5pt}.step{padding:2pt 0}.step .t{height:14pt}.step .l{font-size:8.5pt}.step .l>span{font-size:7.5pt}.side p{font-size:8.5pt}.side h3{font-size:9.5pt}.side section{padding:5pt 0}.cols{gap:10pt 24pt}table{font-size:8.5pt}td,th{padding:3pt 6pt}.decide li{font-size:10pt}}",
  "",
].join('\n');

const zamenit = (s, a, b) => s.split(a).join(b);
const RX_PROBELY = re.compile(String.raw`\s+`);
const RX_KOLONTITUL = re.compile(String.raw`[^\w .,·№'«»()%+:/\\–—-]`);

function css(doc) {
  const t = CSS_OSNOVA + (truthy(get(doc, 'albom')) ? CSS_ALBOM : '') + strAny(or(get(doc, 'css'), ''));
  let kol = or(get(doc, 'kolontitul'), get(or(get(doc, 'blank'), {}), 'nomer'), get(doc, 'vid'), '');
  // колонтитул несёт данные (имя площадки, номер): в строку CSS — только буквы, цифры и спокойная пунктуация,
  // чтобы ни «";}», ни «</style>» не вышли из строки content и не стали правилом; обратная косая из номера
  // («ЗП\2026\15») остаётся — экранированной, как требует строка CSS
  kol = RX_KOLONTITUL.sub('', RX_PROBELY.sub(' ', zamenit(tipograf(kol), '"', "'")));
  kol = zamenit(kol, '\\', '\\\\');
  return zamenit(zamenit(zamenit(t, '@@SHRIFT_CHISEL@@', SHRIFT_CHISEL), '@@SHRIFT@@', SHRIFT), '@@KOLONTITUL@@', kol);
}

// ---------- блоки → HTML ----------

const isInt = (x) => typeof x === 'boolean' || (typeof x === 'number' && Number.isInteger(x));   // isinstance(x, int)
const ravno = (a, b) => (isNum(a) && isNum(b) ? N(a) === N(b) : a === b);                       // a == b
function naborChisel(sp) {
  const n = new Set();
  for (const x of seq(sp)) n.add(isNum(x) ? N(x) : x);
  return n;
}
// распаковка (a, b) = x
function para(x, n = 2) {
  const a = seq(x);
  if (a.length > n) throw new PyError('ValueError', 'too many values to unpack (expected ' + n + ')');
  if (a.length < n) throw new PyError('ValueError', 'not enough values to unpack (expected ' + n + ', got ' + a.length + ')');
  return a;
}

function _chislovye(t, shapka, stroki, itog) {
  return naborChisel(get(t, 'chislovye') !== null ? req(t, 'chislovye')
    : chislovye_stolbcy(shapka, seq(stroki).concat(truthy(itog) ? [itog] : [])));
}

function _tablica_html(t) {
  const shapka = req(t, 'shapka'), stroki = req(t, 'stroki'), itog = get(t, 'itog');
  const ch = _chislovye(t, shapka, stroki, itog);
  const vyb = get(t, 'vybran');
  const kl = (i) => {
    const k = [ch.has(i) ? 'n' : '', ravno(i, vyb) ? 'pk' : ''].filter(Boolean);
    return k.length ? ' class="' + k.join(' ') + '"' : '';
  };
  const sh = seq(shapka);
  const l = (i) => (i < sh.length && isStr(sh[i]) ? ' data-l="' + _e(tipograf(strAny(sh[i]))) + '"' : '');
  const th = sh.map((h, i) => '<th' + kl(i) + '>' + stroka_html(h) + '</th>').join('');
  let tr = seq(stroki).map((r) => '<tr>' + seq(r).map((c, i) => '<td' + kl(i) + l(i) + '>' + stroka_html(c) + '</td>').join('') + '</tr>').join('');
  if (truthy(itog)) tr += '<tr class="total">' + seq(itog).map((c, i) => '<td' + kl(i) + l(i) + '>' + stroka_html(c) + '</td>').join('') + '</tr>';
  const podp = truthy(get(t, 'podpis')) ? '<p class="tcap">' + stroka_html(req(t, 'podpis')) + '</p>' : '';
  return podp + '<div class="scroll"><table class="stack"><thead><tr>' + th + '</tr></thead><tbody>' + tr + '</tbody></table></div>';
}

function _pustoe(v) {
  v = strAny(or(v, ''));
  const s = S.strip(v);
  return !s || [...s].every((c) => c === '_');
}

const tretiy = (x) => len(x) > 2 && truthy(at(x, 2));

function _kv(pary) {
  pary = seq(pary);
  if (pary.length && pary.every((x) => _pustoe(at(x, 1)))) {
    return '<dl class="fill">' + pary.map((x) => '<dt>' + stroka_html(at(x, 0)) + '</dt><dd>' +
      (tretiy(x) ? '<small>' + stroka_html(at(x, 2)) + '</small>' : '') + '</dd>').join('') + '</dl>';
  }
  const out = [];
  for (const x of pary) {
    if (_pustoe(at(x, 1))) {
      out.push('<dt>' + stroka_html(at(x, 0)) + '</dt><dd class="pole" style="border-bottom:1px solid var(--line2);min-height:26px">' +
        (tretiy(x) ? '<span class="small">' + stroka_html(at(x, 2)) + '</span>' : '') + '</dd>');
    } else {
      out.push('<dt>' + stroka_html(at(x, 0)) + '</dt><dd>' + stroka_html(at(x, 1)) + '</dd>');
    }
  }
  return '<dl class="dl">' + out.join('') + '</dl>';
}

function _metka(vid, tekst) {
  const kl = klassVida(vid, 'gry');
  const znak = hasKey(METKA, vid) ? METKA[vid] : null;
  const t = stroka_html(tekst);
  return '<div class="flag ' + kl + '">' + (znak ? '<span class="mk">' + znak + '</span>' : '') + '<span>' + t + '</span></div>';
}

const RX_CIFRA = re.compile(String.raw`\d`);

function _cifry(cifry) {
  const vid = { vnimanie: ' class="w"', akcent: ' class="o"', stop: ' class="u"', net: ' class="g"' };
  // не число («○ не проверено») — мельче и серым, чтобы слово не спорило с числами ряда
  const kl = (c) => (!RX_CIFRA.search(strAny(req(c, 'chislo'))) ? vid.net : hasKey(vid, get(c, 'vid')) ? vid[get(c, 'vid')] : '');
  const sp = seq(cifry);
  return '<div class="figs" style="--k:' + sp.length + '">' + sp.map((c) => '<div' + kl(c) + '><b>' +
    zamenit(stroka_html(req(c, 'chislo')), NBSP, UZKIY) + '</b>' + stroka_html(get(c, 'podpis', '')) + '</div>').join('') + '</div>';
}

const do1 = (v) => { const m = v < 1.0 ? v : 1.0; return m > 0.0 ? m : 0.0; };   // max(0.0, min(1.0, v))
const sledMesyac = (m) => new PyDate(m.year + (m.month === 12 ? 1 : 0), m.month % 12 + 1, 1);

function _sroki(d) {
  // КП: полоса срока готовности на шкале времени от даты КП; пунктир — сроки из запроса.
  const ot = data(req(d, 'ot'));
  const metkiVse = seq(get(d, 'metki', []));
  let daty = seq(req(d, 'stroki')).map((s) => data(get(s, 'gotovo'))).concat(metkiVse.map((m) => data(at(m, 0))));
  daty = daty.filter((x) => x && ot && x > ot);
  let konec = null;
  if (ot && daty.length) {
    const dney = pmax(daty).sub(ot).days;
    konec = ot.add(new PyTimedelta({ days: Math.max(14, Math.trunc(dney * 1.06) + 1) }));
  }
  const poz = (x) => {
    x = data(x);
    if (!konec || !x) return null;
    return do1(x.sub(ot).days / konec.sub(ot).days);
  };
  const metki = metkiVse.filter((m) => poz(at(m, 0)) !== null).map((m) => [poz(at(m, 0)), m]);
  const dd = metki.map(([p]) => '<i class="dd" style="left:' + _proc_css(p) + '"></i>').join('');
  const ryady = [];
  for (const s of seq(req(d, 'stroki'))) {
    const p = poz(get(s, 'gotovo'));
    let trek;
    if (p !== null) {
      const konecKl = p > 0.62 ? 'end l' : 'end';
      trek = '<div class="base"></div>' + dd + '<div class="bar" style="width:' + _proc_css(p) + '"></div><div class="' + konecKl +
        '" style="left:' + _proc_css(p) + '">готовы до <b>' + _e(data_gost(req(s, 'gotovo'))) + '</b></div>';
    } else {
      trek = '<div class="base"></div>' + dd + '<div class="none gry"><span class="mk">○</span>' +
        stroka_html(or(get(s, 'net'), 'срок изготовления не назван')) + '</div>';
    }
    const cena = isNum(get(s, 'cena')) ? zamenit(dengi(req(s, 'cena')), NBSP, UZKIY) : stroka_html(get(s, 'cena', ''));
    ryady.push('<div class="rung"><div class="what"><b>' + stroka_html(req(s, 'kolvo')) + '</b>' + stroka_html(get(s, 'chto', '')) +
      '</div><div class="price">' + cena + '<small>' + stroka_html(get(s, 'cena_pod', '')) + '</small></div><div class="track">' +
      trek + '</div></div>');
  }
  let os_ = '';
  if (konec) {
    const shtrihi = ['<span class="f" style="left:0">' + ot.strftime('%d.%m') + '</span>'];
    let m = sledMesyac(ot);
    const zanyato = [0.0];
    while (m < konec) {
      const p = poz(m);
      if (zanyato.every((z) => Math.abs(p - z) > 0.09) && p < 0.97) {
        shtrihi.push('<span style="left:' + _proc_css(p) + '">' + MESYACY[m.month - 1] + '</span>');
        zanyato.push(p);
      }
      m = sledMesyac(m);
    }
    const poPoryadku = metki.slice().sort((a, b) => (a[0] < b[0] ? -1 : b[0] < a[0] ? 1 : 0));
    poPoryadku.forEach(([p, m2], i) => {
      const podp = para(m2)[1];
      const sled = i + 1 < poPoryadku.length ? poPoryadku[i + 1][0] : null;
      const kl = sled !== null && sled - p < 0.15 ? ' class="r"' : '';
      shtrihi.push('<i' + kl + ' style="left:' + _proc_css(p) + '">' + stroka_html(podp) + '</i>');
    });
    os_ = '<div class="scale" aria-hidden="true"><div></div><div></div><div class="axis">' + shtrihi.join('') + '</div></div>';
  }
  return '<div class="ladwrap"><div class="ladder" role="img" aria-label="Цена за штуку и срок готовности">' + ryady.join('') + '</div>' +
    os_ + '</div>' + (truthy(get(d, 'podpis')) ? '<p class="small">' + stroka_html(req(d, 'podpis')) + '</p>' : '');
}

function _dopusk(d) {
  // Поле допуска и замеры. Замер вне поля — треугольник охрой, в поле — круг синькой.
  const niz = pyFloat(req(d, 'niz')), verh = pyFloat(req(d, 'verh'));
  const zamery = seq(req(d, 'zamery'));
  const zn = zamery.map((x) => pyFloat(para(x)[1]));
  let lo = pmin([niz].concat(zn)), hi = pmax([verh].concat(zn));
  const shir = or(hi - lo, Math.abs(verh - niz), 1.0);
  [lo, hi] = [lo - shir * 0.22, hi + shir * 0.22];
  const znakov = get(d, 'znakov', 3);
  const poz = (x) => (x - lo) / (hi - lo);
  const z0 = poz(niz), z1 = poz(verh);
  const zona = '<div class="zone" style="left:' + _proc_css(z0) + ';width:' + _proc_css(z1 - z0) + '"></div>';
  const ed = get(d, 'ed', 'мм');
  const ryady = ['<div class="fit-h"><span></span><span>' + stroka_html(strAny(get(d, 'velichina', 'Размер')) + ', ' + strAny(ed)) +
    '</span><span style="text-align:right">' + _e(ed) + '</span></div>'];
  zamery.forEach((zam, i) => {
    const podp = para(zam)[0], x = zn[i];
    const vne = x < niz || x > verh;
    ryady.push('<div class="row"><span class="lab">' + stroka_html(podp) + '</span><div class="lane">' + zona + '<i class="dot' +
      (vne ? '' : ' in') + '" style="left:' + _proc_css(poz(x)) + '" title="' + (vne ? 'вне допуска' : 'в допуске') +
      '"></i></div><span class="val">' + chislo(x, znakov) + '</span></div>');
  });
  const tiki = [], zanyato = [];
  const vneZn = zn.filter((x) => x < niz || x > verh);
  const tochki = [niz, verh].concat(vneZn.length && pmax(vneZn) > verh ? [pmax(vneZn)] : [])
    .concat(vneZn.length && pmin(vneZn) < niz ? [pmin(vneZn)] : []);
  for (const x of tochki) {
    const p = poz(x);
    if (zanyato.every((z) => Math.abs(p - z) > 0.08)) {
      tiki.push('<span style="left:' + _proc_css(p) + '">' + chislo(x, znakov) + '</span>');
      zanyato.push(p);
    }
  }
  tiki.push('<div class="zlab" style="left:' + _proc_css(z0) + ';width:' + _proc_css(z1 - z0) + '">допуск ' + _e(get(d, 'imya', '')) + '</div>');
  ryady.push('<div class="fitwrap"><span></span><div class="ticks">' + tiki.join('') + '</div><span></span></div>');
  const opis = 'Замеров ' + zn.length + ', вне допуска ' + vneZn.length;
  let out = '<div class="fit" role="img" aria-label="' + _e(opis) + '">' + ryady.join('') + '</div>';
  const proshli = get(d, 'proshli'), plohih = get(d, 'vne');
  if (isInt(proshli) && isInt(plohih) && N(proshli) > 0 && N(proshli) <= 60 && N(plohih) >= 0 && N(plohih) <= N(proshli)) {
    out += '<div class="parts" role="img" aria-label="Проверено ' + N(proshli) + ', вне допуска ' + N(plohih) + '">' +
      '<i class="bad"></i>'.repeat(N(plohih)) + '<i></i>'.repeat(N(proshli) - N(plohih)) + '</div>';
  }
  if (truthy(get(d, 'podpis'))) out += '<p class="small">' + stroka_html(req(d, 'podpis')) + '</p>';
  return out;
}

function _put(shagi) {
  const sp = seq(shagi);
  const gotovo = sp.filter((s) => truthy(get(s, 'gotovo'))).length;
  return '<div class="route" style="--k:' + sp.length + '" role="img" aria-label="Сделано шагов: ' + gotovo + ' из ' + sp.length + '">' +
    sp.map((s) => {
      const kod = req(s, 'kod');
      const imya = get(s, 'imya', hasKey(SHAGI_8D, kod) ? SHAGI_8D[kod] : '');
      return '<div class="st' + (truthy(get(s, 'gotovo')) ? '' : ' todo') + '"><i class="c">' + _e(kod) + '</i><b>' +
        zamenit(_e(imya), '\u00ad', '&shy;') + '</b><span>' + stroka_html(get(s, 'pod', '')) + '</span></div>';
    }).join('') + '</div>';
}

function _gde(chasti) {
  chasti = seq(chasti).filter((c) => isNum(get(c, 'kolvo')) && N(req(c, 'kolvo')) > 0);
  if (!chasti.length) return '';
  const nadpis = (c) => get(c, 'nadpis', req(c, 'kolvo'));
  return '<div class="where" role="img" aria-label="' +
    _e(chasti.map((c) => tipograf(strAny(nadpis(c))) + ' — ' + tipograf(strAny(get(c, 'pod', '')))).join('; ')) + '"><div class="wbar">' +
    chasti.map((c) => '<div style="flex:' + strAny(req(c, 'kolvo')) + '">' + stroka_html(get(c, 'nadpis', chislo(req(c, 'kolvo')))) + '</div>').join('') +
    '</div><div class="wlab">' +
    chasti.map((c) => '<div style="flex:' + strAny(req(c, 'kolvo')) + '">' + stroka_html(get(c, 'pod', '')) + '</div>').join('') + '</div></div>';
}

function _versii(versii) {
  const out = [];
  for (const v of seq(versii)) {
    const zv = seq(get(v, 'zvenya', [])).map((z) => '<div class="link"><p><b>' + stroka_html(get(z, 'zag', '')) + '</b></p>' +
      (truthy(get(z, 'za')) ? '<div class="pro"><em>за</em><span>' + stroka_html(req(z, 'za')) + '</span></div>' : '') +
      (truthy(get(z, 'protiv')) ? '<div class="con"><em>против</em><span>' + stroka_html(req(z, 'protiv')) + '</span></div>' : '') +
      '</div>').join('');
    out.push('<div class="cand' + (truthy(get(v, 'glavnaya')) ? ' lead' : '') + '"><h3>' + stroka_html(req(v, 'zag')) + '</h3>' + zv +
      (truthy(get(v, 'proverka')) ? '<div class="test">' + stroka_html(req(v, 'proverka')) + '</div>' : '') + '</div>');
  }
  return '<div class="cands">' + out.join('') + '</div>';
}

const max2 = (a, b) => (N(b) > N(a) ? b : a);   // max(a, b)

function _planfakt(d) {
  // План против факта. Масштаб — наибольший план или факт; недобор — штриховка охрой внутри контура плана.
  const vse = seq(req(d, 'stroki'));
  const stroki = vse.filter((s) => isNum(get(s, 'plan')));
  const sp = stroki.map((s) => max2(req(s, 'plan'), or(get(s, 'fakt'), 0)));
  const mx = sp.length ? sp.reduce((m, x) => max2(m, x)) : 0;
  const out = [];
  for (const s of vse) {
    let bary;
    if (truthy(mx) && isNum(get(s, 'plan'))) {
      bary = '<div class="plan" style="width:' + _proc_css(N(req(s, 'plan')) / N(mx)) + '"></div><div class="fact" style="width:' +
        _proc_css(N(or(get(s, 'fakt'), 0)) / N(mx)) + '"></div>';
    } else {
      bary = '<div class="none gry small"><span class="mk">○</span>плана нет</div>';
    }
    const ok = isNum(get(s, 'plan')) && N(or(get(s, 'fakt'), 0)) >= N(req(s, 'plan'));
    out.push('<div class="pf-row"><div class="nm">' + stroka_html(req(s, 'imya')) + '<span>' + stroka_html(get(s, 'pod', '')) +
      '</span></div><div class="bars">' + bary + '</div><div class="d"><b' + (ok ? ' class="ok"' : '') + '>' +
      stroka_html(get(s, 'raznica', '')) + '</b>' + stroka_html(get(s, 'raznica_pod', '')) + '</div></div>');
  }
  const leg = or(get(d, 'legenda'), ['годные', 'недобор до плана']);
  out.push('<div class="legend"><span><i class="f"></i>' + _e(at(leg, 0)) + '</span><span><i class="p"></i>' + _e(at(leg, 1)) + '</span>' +
    (truthy(get(d, 'primechanie')) ? '<span>' + stroka_html(req(d, 'primechanie')) + '</span>' : '') + '</div>');
  return '<div class="pf" role="img" aria-label="План и факт">' + out.join('') + '</div>';
}

function _stupeni(d) {
  // Ступени от 100 % планового времени к OEE. Нет составляющей — честная строка, а не график.
  const p = oee_poteri(get(d, 'dostupnost'), get(d, 'proizvoditelnost'), get(d, 'kachestvo'));
  if (!p) return _metka('net', or(get(d, 'net'), 'OEE не посчитан: нет одной из составляющих'));
  const st = p.stupeni;
  const ryady = [['Плановое время', 'без ППР', st[0], null, ''],
    ['Минус остановки', 'доступность ' + procent(req(d, 'dostupnost')), st[1], [st[1], st[0] - st[1]], ''],
    ['Минус медленная работа', 'производительность ' + procent(req(d, 'proizvoditelnost')), st[2], [st[2], st[1] - st[2]], ''],
    ['<b>Минус брак — OEE</b>', 'качество ' + procent(req(d, 'kachestvo')), st[3], [st[3], st[2] - st[3]], ' oee']];
  const out = [];
  for (const [l, pod, v, poter, kl] of ryady) {
    const s = poter && poter[1] > 0 ? '<s style="left:' + _proc_css(poter[0]) + ';width:' + _proc_css(poter[1]) + '"></s>' : '';
    out.push('<div class="step' + kl + '"><div class="l">' + (l.startsWith('<b>') ? l : _e(l)) + '<span>' + _e(pod) +
      '</span></div><div class="t"><i style="width:' + _proc_css(v) + '"></i>' + s + '</div><div class="v">' + procent(v) + '</div></div>');
  }
  return '<div class="steps" role="img" aria-label="От 100 % планового времени к OEE ' + procent(st[3]) + '">' + out.join('') + '</div>';
}

function stupeni_vyvod(dostupnost, proizvoditelnost, kachestvo) {
  // Подпись под ступенями: какая потеря больше всех — словами из чисел.
  const p = oee_poteri(dostupnost, proizvoditelnost, kachestvo);
  if (!p) return null;
  const imena = { ostanovki: 'остановки', medlennaya: 'медленная работа', brak: 'брак' };
  const rod = { ostanovki: 'забрали', medlennaya: 'забрала', brak: 'забрал' };
  const por = Object.keys(imena).sort((a, b) => (-p[a] < -p[b] ? -1 : -p[b] < -p[a] ? 1 : 0));
  const pervaya = por[0];
  const ost = por.slice(1).map((k) => imena[k] + ' — ' + punktov(p[k])).join(', ');
  return 'Штриховка — потерянная доля времени на каждом шаге. ' + imena[pervaya].slice(0, 1).toUpperCase() + imena[pervaya].slice(1) +
    ' ' + rod[pervaya] + ' ' + punktov(p[pervaya]) + ', ' + ost + '.';
}

function _polosy(d) {
  const stroki = seq(req(d, 'stroki'));
  const chisla = stroki.map((s) => at(s, 1)).filter(isNum);
  const mx = or(get(d, 'masshtab'), chisla.length ? chisla.reduce((m, x) => max2(m, x)) : 0);
  const kl = { stop: ' class="u"', vnimanie: ' class="o"', akcent: ' class="b"' };
  const sh = or(get(d, 'shapka'), ['', '']);
  const out = truthy(get(d, 'zag')) ? ['<h3>' + stroka_html(req(d, 'zag')) + '</h3>'] : [];
  out.push('<div class="hb head"><span>' + _e(at(sh, 0)) + '</span><span></span><span class="v">' + _e(at(sh, 1)) + '</span></div>');
  for (const s0 of stroki) {
    const s = seq(s0);
    const [imya, v, vid] = para(s.slice(0, 3), 3);
    const tekst = s.length > 3 ? s[3] : isNum(v) ? chislo(v) : v;
    const w = truthy(mx) && isNum(v) ? _proc_css(N(v) / N(mx)) : '0%';
    out.push('<div class="hb"><span>' + stroka_html(imya) + '</span><div class="t"><i' + (hasKey(kl, vid) ? kl[vid] : '') +
      ' style="width:' + w + '"></i></div><span class="v">' + stroka_html(tekst) + '</span></div>');
  }
  if (truthy(get(d, 'podpis'))) out.push('<p class="small" style="margin-top:8px">' + stroka_html(req(d, 'podpis')) + '</p>');
  return '<div class="hbw">' + out.join('') + '</div>';
}

function _stolbcy(d) {
  // Суммы поставщиков в одном масштабе на все группы. Несравнимое — пустым контуром со словом, а не столбцом наравне.
  const gruppy = seq(req(d, 'gruppy'));
  const vse = [];
  for (const g of gruppy) for (const s of seq(req(g, 'stolbcy'))) if (isNum(get(s, 'summa'))) vse.push(get(s, 'summa'));
  const mx = vse.length ? vse.reduce((m, x) => max2(m, x)) : 0;
  const out = [];
  for (const g of gruppy) {
    const st = seq(req(g, 'stolbcy'));
    const n = st.length;
    const cols = [], names = [];
    for (const s of st) {
      const kl = truthy(get(s, 'vybran')) ? ' pick' : truthy(get(s, 'nesravnim')) ? ' na' : '';
      const v = get(s, 'summa');
      const h = truthy(mx) && isNum(v) ? _proc_css(N(v) / N(mx) * 0.72) : '0%';
      cols.push('<div class="col' + kl + '"><div class="sum">' + (isNum(v) ? zamenit(chislo(v, 0), NBSP, UZKIY) : '—') + '<small>' +
        stroka_html(get(s, 'summa_pod', '')) + '</small></div><div class="b" style="height:' + h + '"></div></div>');
      names.push('<div><b>' + stroka_html(req(s, 'imya')) + '</b><span class="verdict' + (truthy(get(s, 'vybran')) ? ' blu' : '') + '">' +
        stroka_html(get(s, 'verdikt', '')) + '</span></div>');
    }
    out.push('<div class="vol"><h3>' + stroka_html(req(g, 'zag')) + '</h3><div class="sub">' + stroka_html(get(g, 'pod', '')) +
      '</div><div class="chart" style="--n:' + n + '">' + cols.join('') + '</div><div class="names" style="--n:' + n + '">' +
      names.join('') + '</div></div>');
  }
  return '<div class="vols" style="--k:' + gruppy.length + '">' + out.join('') + '</div>';
}

function _resheniya(sp, vid = 'spisok') {
  const klass = { stop: 'umb', vnimanie: 'och', net: 'gry' };
  const kls = (r) => (hasKey(klass, get(r, 'vid')) ? klass[get(r, 'vid')] : '');
  const akt = (r) => (truthy(get(r, 'sdelat')) ? '<span class="act">Сделать: ' + stroka_html(req(r, 'sdelat')) + '</span>' : '');
  sp = seq(sp);
  if (vid === 'ryad') {
    return '<ol class="today" style="--k:' + (Math.min(sp.length, 3) || 1) + '">' + sp.map((r) => '<li><b class="' + kls(r) + '">' +
      (hasKey(METKA, get(r, 'vid')) ? '<span class="mk">' + METKA[req(r, 'vid')] + '</span>' : '') + stroka_html(req(r, 'zag')) + '</b>' +
      stroka_html(get(r, 'tekst', '')) + akt(r) + '</li>').join('') + '</ol>';
  }
  return '<ol class="decide">' + sp.map((r) => '<li><span class="mk ' + kls(r) + '">' +
    (hasKey(METKA, get(r, 'vid')) ? METKA[get(r, 'vid')] : '·') + '</span><span><b class="' + (get(r, 'vid') === 'stop' ? kls(r) : '') +
    '">' + stroka_html(req(r, 'zag')) + '</b> ' + stroka_html(get(r, 'tekst', '')) + akt(r) +
    (truthy(get(r, 'pod')) ? '<p>' + stroka_html(req(r, 'pod')) + '</p>' : '') + '</span></li>').join('') + '</ol>';
}

function _svezhest(sp) {
  return '<div class="svezh" aria-label="Свежесть данных">' + seq(sp).map((x) => {
    const [v, t] = para(x);
    return '<span class="' + klassVida(v, '') + '">' + (hasKey(METKA, v) ? '<span class="mk">' + METKA[v] + '</span>' : '') +
      stroka_html(t) + '</span>';
  }).join('') + '</div>';
}

const RX_S_METKOY = re.compile(String.raw`^\s*[▲■○]`);
const pd = (x) => pyPercent('%d', [x]);

function bloki_html(bloki) {
  const out = [];
  for (const b0 of seq(bloki)) {
    const b = seq(b0);
    const k = at(b, 0);
    if (k === 'h') out.push('<h' + pd(at(b, 1)) + '>' + stroka_html(at(b, 2)) + '</h' + pd(at(b, 1)) + '>');
    else if (k === 'p') {
      const kl = b.length > 2 && truthy(b[2]) ? b[2] : '';
      out.push('<p' + (truthy(kl) ? ' class="' + strAny(kl) + '"' : '') + '>' + stroka_html(at(b, 1)) + '</p>');
    } else if (k === 'ul' || k === 'ol') {
      const sMetkami = k === 'ul' && truthy(at(b, 1)) && seq(b[1]).every((x) => RX_S_METKOY.match(strAny(x)));
      let kl = sMetkami ? 'l mks' : 'l';
      if (b.length > 2 && b[2] === 'melko') kl += ' small';
      out.push('<' + k + ' class="' + kl + '">' + seq(at(b, 1)).map((x) => '<li>' + stroka_html(x) + '</li>').join('') + '</' + k + '>');
    } else if (k === 'obrashchenie') out.push('<div class="hello">' + stroka_html(at(b, 1)) + '</div>');
    else if (k === 'table') out.push(_tablica_html(at(b, 1)));
    else if (k === 'kv') out.push(_kv(at(b, 1)));
    else if (k === 'metka') out.push(_metka(at(b, 1), at(b, 2)));
    else if (k === 'cifry') out.push(_cifry(at(b, 1)));
    else if (k === 'usloviya') {
      out.push('<div class="terms" style="--k:' + pd(b.length > 2 ? b[2] : Math.min(len(at(b, 1)), 4)) + '">' +
        seq(at(b, 1)).map((x) => '<div><b>' + stroka_html(at(x, 0)) + '</b>' + stroka_html(at(x, 1)) + '</div>').join('') + '</div>');
    } else if (k === 'prosim') out.push('<ol class="ask">' + seq(at(b, 1)).map((x) => '<li><span>' + stroka_html(x) + '</span></li>').join('') + '</ol>');
    else if (k === 'klyuch') out.push('<p class="key">' + stroka_html(at(b, 1)) + '</p>');
    else if (k === 'sroki') out.push(_sroki(at(b, 1)));
    else if (k === 'dopusk') out.push(_dopusk(at(b, 1)));
    else if (k === 'put') out.push(_put(at(b, 1)));
    else if (k === 'gde') out.push(_gde(at(b, 1)));
    else if (k === 'versii') out.push(_versii(at(b, 1)));
    else if (k === 'planfakt') out.push(_planfakt(at(b, 1)));
    else if (k === 'stupeni') out.push(_stupeni(at(b, 1)));
    else if (k === 'polosy') out.push(_polosy(at(b, 1)));
    else if (k === 'stolbcy') out.push(_stolbcy(at(b, 1)));
    else if (k === 'resheniya') out.push(_resheniya(at(b, 1), b.length > 2 ? b[2] : 'spisok'));
    else if (k === 'svezhest') out.push(_svezhest(at(b, 1)));
    else if (k === 'kolonki') out.push('<div class="cols"><div>' + bloki_html(at(b, 1)) + '</div><div class="side">' + bloki_html(at(b, 2)) + '</div></div>');
    else if (k === 'dva') out.push('<div class="two"><div>' + bloki_html(at(b, 1)) + '</div><div>' + bloki_html(at(b, 2)) + '</div></div>');
    else if (k === 'razdel') out.push('<section><h3>' + stroka_html(at(b, 1)) + '</h3>' + bloki_html(at(b, 2)) + '</section>');
    else if (k === 'shtamp') out.push(_shtamp(at(b, 1)));
    else if (k === 'html') out.push(strAny(at(b, 1)));
    else if (k === 'razryv') out.push('<div class="razryv"></div>');
    else throw new PyError('ValueError', 'неизвестный блок: ' + reprAny(k));
  }
  return out.join('\n');
}

function _shtamp(pary) {
  pary = seq(pary);
  return '<div class="stamp" style="--k:' + Math.min(pary.length, 6) + '">' + pary.map((x) => '<div><b>' + _e(at(x, 0)) + '</b>' +
    (!_pustoe(at(x, 1)) ? stroka_html(at(x, 1)) : '') + '</div>').join('') + '</div>';
}

function _blank(b) {
  let reg = '<span class="nw">' + _e(data_gost(get(b, 'data', ''))) + '</span> № <span class="nw">' + _e(get(b, 'nomer', '')) + '</span>';
  if (truthy(get(b, 'na_nomer'))) reg += '<br>На № ' + stroka_html(req(b, 'na_nomer'));
  return '<header class="blank"><div class="org">' + _e(get(b, 'org', '')) +
    (truthy(get(b, 'org_pod')) ? '<span>' + stroka_html(req(b, 'org_pod')) + '</span>' : '') + '</div><div class="to">' +
    seq(get(b, 'komu', [])).map((x) => stroka_html(x)).join('<br>') + '</div><div class="reg">' + reg + '</div></header>';
}

function html(doc) {
  // Документ → самодостаточная HTML-страница (стили внутри, без сети).
  const telo = [];
  if (truthy(get(doc, 'chernovik'))) telo.push('<div class="draft">' + stroka_html(req(doc, 'chernovik')) + '</div>');
  if (get(doc, 'tip') === 'pismo' && truthy(get(doc, 'blank'))) telo.push(_blank(req(doc, 'blank')));
  if (truthy(get(doc, 'vid'))) telo.push('<div class="kind">' + stroka_html(req(doc, 'vid')) + '</div>');
  if (truthy(get(doc, 'zagolovok'))) telo.push('<h1>' + stroka_html(req(doc, 'zagolovok')) + '</h1>');
  if (truthy(get(doc, 'sut'))) telo.push('<p class="lead">' + stroka_html(req(doc, 'sut')) + '</p>');
  if (truthy(get(doc, 'meta'))) telo.push('<p class="meta">' + stroka_html(req(doc, 'meta')) + '</p>');
  telo.push(bloki_html(get(doc, 'bloki', [])));
  if (truthy(get(doc, 'podpis'))) {
    const [dolzh, fio] = para(req(doc, 'podpis'));
    telo.push('<div class="sign-row"><span>' + stroka_html(or(dolzh, '')) + '</span><span class="ln"></span><span>' +
      stroka_html(or(fio, '')) + '</span></div>');
  }
  if (truthy(get(doc, 'shtamp'))) telo.push(_shtamp(req(doc, 'shtamp')));
  const podval = seq(or(get(doc, 'podval'), []));
  const uchebnyyVPodvale = truthy(get(doc, 'uchebnyy')) && !truthy(get(doc, 'otpravitelyu'));
  if (podval.length || uchebnyyVPodvale) {
    telo.push('<div class="foot">' + podval.map((x) => '<p>' + stroka_html(x) + '</p>').join('') +
      (uchebnyyVPodvale ? '<p class="noprint">' + stroka_html(req(doc, 'uchebnyy')) + '</p>' : '') + '</div>');
  }
  const shir = or(get(doc, 'shirina'), truthy(get(doc, 'albom')) ? 1240 : 900);
  let otpr = '';
  if (truthy(get(doc, 'otpravitelyu'))) {
    otpr = '<aside class="sender" style="--w:' + pd(shir) + 'px"><h2>' +
      stroka_html(or(get(doc, 'otpravitelyu_zag'), 'Отправителю — в документ не входит и на печать не выходит')) + '</h2>' +
      seq(req(doc, 'otpravitelyu')).map((x) => '<p>' + stroka_html(x) + '</p>').join('') +
      (truthy(get(doc, 'uchebnyy')) ? '<p class="meta">' + stroka_html(req(doc, 'uchebnyy')) + '</p>' : '') + '</aside>';
  }
  const zag = or(get(doc, 'okno'), get(doc, 'zagolovok'), get(or(get(doc, 'blank'), {}), 'nomer', ''));
  return '<!DOCTYPE html>\n<html lang="ru">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, ' +
    'initial-scale=1">\n<title>' + _e(tipograf(zag)) + '</title>\n<style>' + css(doc) + '</style>\n</head>\n<body>\n<main class="sheet" style="--w:' +
    pd(shir) + 'px">\n' + telo.filter((t) => t).join('\n') + '\n</main>\n' + otpr + '\n</body>\n</html>\n';
}

// ---------- markdown модулей → блоки (для разделов, которые модуль уже пишет текстом) ----------

function _yacheyki(s) {
  return S.strip(S.strip(s), '|').split('|').map((k) => S.strip(k));
}

const RX_KOMMENTARIY = re.compile('<!--.*?-->', re.S);
const RX_RAZDELITEL_TABL = re.compile('^:?-{2,}');
const RX_ZAG = re.compile(String.raw`^(#{1,3})\s+(.+)$`);
const RX_LI = re.compile(String.raw`^[-*]\s+(.+)$`);
const RX_OL = re.compile(String.raw`^\d+[.)]\s+(.+)$`);

function iz_markdown(tekst) {
  // Markdown, который пишут модули, → [заголовок # или '', блоки]. Таблицы, списки, ## и ### заголовки.
  let zag = '', spisok = null, tabl = [];
  const bloki = [], abzac = [];
  const sbros = () => {
    if (abzac.length) {
      bloki.push(['p', abzac.join(' ')]);
      abzac.length = 0;
    }
    if (spisok) {
      bloki.push(spisok);
      spisok = null;
    }
    if (tabl.length) {
      const stroki = tabl.slice(1).filter((r) => !RX_RAZDELITEL_TABL.match(r.length ? r[0] : ''));
      bloki.push(['table', { shapka: tabl[0], stroki, itog: null }]);
      tabl = [];
    }
  };
  if (!isStr(tekst)) throw new PyError('TypeError', "expected string or bytes-like object, got '" + tipName(tekst) + "'");
  tekst = RX_KOMMENTARIY.sub('', String(tekst));   // служебные метки модулей — не текст документа
  for (const s of S.lstrip(zamenit(tekst, '\r\n', '\n'), '\ufeff').split('\n')) {
    const st = S.strip(s);
    if (st.startsWith('|')) {
      if (abzac.length || spisok) {
        const t = tabl;
        tabl = [];
        sbros();
        tabl = t;
      }
      tabl.push(_yacheyki(st));
      continue;
    }
    if (tabl.length) sbros();
    const m = RX_ZAG.match(st);
    const li = RX_LI.match(st);
    const ol = RX_OL.match(st);
    if (m) {
      sbros();
      if (m.group(1).length === 1 && !zag) zag = S.strip(m.group(2));
      else bloki.push(['h', Math.max(2, m.group(1).length), S.strip(m.group(2))]);
    } else if (li || ol) {
      const vid = li ? 'ul' : 'ol';
      if (abzac.length) {
        bloki.push(['p', abzac.join(' ')]);
        abzac.length = 0;
      }
      if (spisok && spisok[0] !== vid) {
        bloki.push(spisok);
        spisok = null;
      }
      if (!spisok) spisok = [vid, []];
      spisok[1].push(S.strip((li || ol).group(1)));
    } else if (st) {
      if (spisok) {
        bloki.push(spisok);
        spisok = null;
      }
      abzac.push(st);
    } else {
      sbros();
    }
  }
  sbros();
  return [zag, bloki];
}

Object.assign(E, {
  CSS_OSNOVA, CSS_ALBOM, css, _tablica_html, _pustoe, _kv, _metka, _cifry, _sroki, _dopusk, _put, _gde, _versii, _planfakt,
  _stupeni, stupeni_vyvod, _polosy, _stolbcy, _resheniya, _svezhest, bloki_html, _shtamp, _blank, html, _yacheyki, iz_markdown,
});

// ---------- html.unescape Python: таблица html.entities.html5 (перенесена машиной, 2231 имён) ----------

const HTML5 = {
  "Aacute":"\u00c1","aacute":"\u00e1","Aacute;":"\u00c1","aacute;":"\u00e1","Abreve;":"\u0102","abreve;":"\u0103","ac;":"\u223e","acd;":"\u223f","acE;":"\u223e\u0333","Acirc":"\u00c2","acirc":"\u00e2","Acirc;":"\u00c2","acirc;":"\u00e2","acute":"\u00b4","acute;":"\u00b4","Acy;":"\u0410","acy;":"\u0430","AElig":"\u00c6","aelig":"\u00e6","AElig;":"\u00c6","aelig;":"\u00e6","af;":"\u2061","Afr;":"\ud835\udd04","afr;":"\ud835\udd1e","Agrave":"\u00c0","agrave":"\u00e0","Agrave;":"\u00c0","agrave;":"\u00e0","alefsym;":"\u2135","aleph;":"\u2135","Alpha;":"\u0391","alpha;":"\u03b1","Amacr;":"\u0100","amacr;":"\u0101","amalg;":"\u2a3f","AMP":"&","amp":"&","AMP;":"&","amp;":"&","And;":"\u2a53",
  "and;":"\u2227","andand;":"\u2a55","andd;":"\u2a5c","andslope;":"\u2a58","andv;":"\u2a5a","ang;":"\u2220","ange;":"\u29a4","angle;":"\u2220","angmsd;":"\u2221","angmsdaa;":"\u29a8","angmsdab;":"\u29a9","angmsdac;":"\u29aa","angmsdad;":"\u29ab","angmsdae;":"\u29ac","angmsdaf;":"\u29ad","angmsdag;":"\u29ae","angmsdah;":"\u29af","angrt;":"\u221f","angrtvb;":"\u22be","angrtvbd;":"\u299d","angsph;":"\u2222","angst;":"\u00c5","angzarr;":"\u237c","Aogon;":"\u0104","aogon;":"\u0105","Aopf;":"\ud835\udd38","aopf;":"\ud835\udd52","ap;":"\u2248","apacir;":"\u2a6f","apE;":"\u2a70","ape;":"\u224a","apid;":"\u224b","apos;":"'","ApplyFunction;":"\u2061","approx;":"\u2248","approxeq;":"\u224a","Aring":"\u00c5","aring":"\u00e5","Aring;":"\u00c5","aring;":"\u00e5",
  "Ascr;":"\ud835\udc9c","ascr;":"\ud835\udcb6","Assign;":"\u2254","ast;":"*","asymp;":"\u2248","asympeq;":"\u224d","Atilde":"\u00c3","atilde":"\u00e3","Atilde;":"\u00c3","atilde;":"\u00e3","Auml":"\u00c4","auml":"\u00e4","Auml;":"\u00c4","auml;":"\u00e4","awconint;":"\u2233","awint;":"\u2a11","backcong;":"\u224c","backepsilon;":"\u03f6","backprime;":"\u2035","backsim;":"\u223d","backsimeq;":"\u22cd","Backslash;":"\u2216","Barv;":"\u2ae7","barvee;":"\u22bd","Barwed;":"\u2306","barwed;":"\u2305","barwedge;":"\u2305","bbrk;":"\u23b5","bbrktbrk;":"\u23b6","bcong;":"\u224c","Bcy;":"\u0411","bcy;":"\u0431","bdquo;":"\u201e","becaus;":"\u2235","Because;":"\u2235","because;":"\u2235","bemptyv;":"\u29b0","bepsi;":"\u03f6","bernou;":"\u212c","Bernoullis;":"\u212c",
  "Beta;":"\u0392","beta;":"\u03b2","beth;":"\u2136","between;":"\u226c","Bfr;":"\ud835\udd05","bfr;":"\ud835\udd1f","bigcap;":"\u22c2","bigcirc;":"\u25ef","bigcup;":"\u22c3","bigodot;":"\u2a00","bigoplus;":"\u2a01","bigotimes;":"\u2a02","bigsqcup;":"\u2a06","bigstar;":"\u2605","bigtriangledown;":"\u25bd","bigtriangleup;":"\u25b3","biguplus;":"\u2a04","bigvee;":"\u22c1","bigwedge;":"\u22c0","bkarow;":"\u290d","blacklozenge;":"\u29eb","blacksquare;":"\u25aa","blacktriangle;":"\u25b4","blacktriangledown;":"\u25be","blacktriangleleft;":"\u25c2","blacktriangleright;":"\u25b8","blank;":"\u2423","blk12;":"\u2592","blk14;":"\u2591","blk34;":"\u2593","block;":"\u2588","bne;":"=\u20e5","bnequiv;":"\u2261\u20e5","bNot;":"\u2aed","bnot;":"\u2310","Bopf;":"\ud835\udd39","bopf;":"\ud835\udd53","bot;":"\u22a5","bottom;":"\u22a5","bowtie;":"\u22c8",
  "boxbox;":"\u29c9","boxDL;":"\u2557","boxDl;":"\u2556","boxdL;":"\u2555","boxdl;":"\u2510","boxDR;":"\u2554","boxDr;":"\u2553","boxdR;":"\u2552","boxdr;":"\u250c","boxH;":"\u2550","boxh;":"\u2500","boxHD;":"\u2566","boxHd;":"\u2564","boxhD;":"\u2565","boxhd;":"\u252c","boxHU;":"\u2569","boxHu;":"\u2567","boxhU;":"\u2568","boxhu;":"\u2534","boxminus;":"\u229f","boxplus;":"\u229e","boxtimes;":"\u22a0","boxUL;":"\u255d","boxUl;":"\u255c","boxuL;":"\u255b","boxul;":"\u2518","boxUR;":"\u255a","boxUr;":"\u2559","boxuR;":"\u2558","boxur;":"\u2514","boxV;":"\u2551","boxv;":"\u2502","boxVH;":"\u256c","boxVh;":"\u256b","boxvH;":"\u256a","boxvh;":"\u253c","boxVL;":"\u2563","boxVl;":"\u2562","boxvL;":"\u2561","boxvl;":"\u2524",
  "boxVR;":"\u2560","boxVr;":"\u255f","boxvR;":"\u255e","boxvr;":"\u251c","bprime;":"\u2035","Breve;":"\u02d8","breve;":"\u02d8","brvbar":"\u00a6","brvbar;":"\u00a6","Bscr;":"\u212c","bscr;":"\ud835\udcb7","bsemi;":"\u204f","bsim;":"\u223d","bsime;":"\u22cd","bsol;":"\\","bsolb;":"\u29c5","bsolhsub;":"\u27c8","bull;":"\u2022","bullet;":"\u2022","bump;":"\u224e","bumpE;":"\u2aae","bumpe;":"\u224f","Bumpeq;":"\u224e","bumpeq;":"\u224f","Cacute;":"\u0106","cacute;":"\u0107","Cap;":"\u22d2","cap;":"\u2229","capand;":"\u2a44","capbrcup;":"\u2a49","capcap;":"\u2a4b","capcup;":"\u2a47","capdot;":"\u2a40","CapitalDifferentialD;":"\u2145","caps;":"\u2229\ufe00","caret;":"\u2041","caron;":"\u02c7","Cayleys;":"\u212d","ccaps;":"\u2a4d","Ccaron;":"\u010c",
  "ccaron;":"\u010d","Ccedil":"\u00c7","ccedil":"\u00e7","Ccedil;":"\u00c7","ccedil;":"\u00e7","Ccirc;":"\u0108","ccirc;":"\u0109","Cconint;":"\u2230","ccups;":"\u2a4c","ccupssm;":"\u2a50","Cdot;":"\u010a","cdot;":"\u010b","cedil":"\u00b8","cedil;":"\u00b8","Cedilla;":"\u00b8","cemptyv;":"\u29b2","cent":"\u00a2","cent;":"\u00a2","CenterDot;":"\u00b7","centerdot;":"\u00b7","Cfr;":"\u212d","cfr;":"\ud835\udd20","CHcy;":"\u0427","chcy;":"\u0447","check;":"\u2713","checkmark;":"\u2713","Chi;":"\u03a7","chi;":"\u03c7","cir;":"\u25cb","circ;":"\u02c6","circeq;":"\u2257","circlearrowleft;":"\u21ba","circlearrowright;":"\u21bb","circledast;":"\u229b","circledcirc;":"\u229a","circleddash;":"\u229d","CircleDot;":"\u2299","circledR;":"\u00ae","circledS;":"\u24c8","CircleMinus;":"\u2296",
  "CirclePlus;":"\u2295","CircleTimes;":"\u2297","cirE;":"\u29c3","cire;":"\u2257","cirfnint;":"\u2a10","cirmid;":"\u2aef","cirscir;":"\u29c2","ClockwiseContourIntegral;":"\u2232","CloseCurlyDoubleQuote;":"\u201d","CloseCurlyQuote;":"\u2019","clubs;":"\u2663","clubsuit;":"\u2663","Colon;":"\u2237","colon;":":","Colone;":"\u2a74","colone;":"\u2254","coloneq;":"\u2254","comma;":",","commat;":"@","comp;":"\u2201","compfn;":"\u2218","complement;":"\u2201","complexes;":"\u2102","cong;":"\u2245","congdot;":"\u2a6d","Congruent;":"\u2261","Conint;":"\u222f","conint;":"\u222e","ContourIntegral;":"\u222e","Copf;":"\u2102","copf;":"\ud835\udd54","coprod;":"\u2210","Coproduct;":"\u2210","COPY":"\u00a9","copy":"\u00a9","COPY;":"\u00a9","copy;":"\u00a9","copysr;":"\u2117","CounterClockwiseContourIntegral;":"\u2233","crarr;":"\u21b5",
  "Cross;":"\u2a2f","cross;":"\u2717","Cscr;":"\ud835\udc9e","cscr;":"\ud835\udcb8","csub;":"\u2acf","csube;":"\u2ad1","csup;":"\u2ad0","csupe;":"\u2ad2","ctdot;":"\u22ef","cudarrl;":"\u2938","cudarrr;":"\u2935","cuepr;":"\u22de","cuesc;":"\u22df","cularr;":"\u21b6","cularrp;":"\u293d","Cup;":"\u22d3","cup;":"\u222a","cupbrcap;":"\u2a48","CupCap;":"\u224d","cupcap;":"\u2a46","cupcup;":"\u2a4a","cupdot;":"\u228d","cupor;":"\u2a45","cups;":"\u222a\ufe00","curarr;":"\u21b7","curarrm;":"\u293c","curlyeqprec;":"\u22de","curlyeqsucc;":"\u22df","curlyvee;":"\u22ce","curlywedge;":"\u22cf","curren":"\u00a4","curren;":"\u00a4","curvearrowleft;":"\u21b6","curvearrowright;":"\u21b7","cuvee;":"\u22ce","cuwed;":"\u22cf","cwconint;":"\u2232","cwint;":"\u2231","cylcty;":"\u232d","Dagger;":"\u2021",
  "dagger;":"\u2020","daleth;":"\u2138","Darr;":"\u21a1","dArr;":"\u21d3","darr;":"\u2193","dash;":"\u2010","Dashv;":"\u2ae4","dashv;":"\u22a3","dbkarow;":"\u290f","dblac;":"\u02dd","Dcaron;":"\u010e","dcaron;":"\u010f","Dcy;":"\u0414","dcy;":"\u0434","DD;":"\u2145","dd;":"\u2146","ddagger;":"\u2021","ddarr;":"\u21ca","DDotrahd;":"\u2911","ddotseq;":"\u2a77","deg":"\u00b0","deg;":"\u00b0","Del;":"\u2207","Delta;":"\u0394","delta;":"\u03b4","demptyv;":"\u29b1","dfisht;":"\u297f","Dfr;":"\ud835\udd07","dfr;":"\ud835\udd21","dHar;":"\u2965","dharl;":"\u21c3","dharr;":"\u21c2","DiacriticalAcute;":"\u00b4","DiacriticalDot;":"\u02d9","DiacriticalDoubleAcute;":"\u02dd","DiacriticalGrave;":"`","DiacriticalTilde;":"\u02dc","diam;":"\u22c4","Diamond;":"\u22c4","diamond;":"\u22c4",
  "diamondsuit;":"\u2666","diams;":"\u2666","die;":"\u00a8","DifferentialD;":"\u2146","digamma;":"\u03dd","disin;":"\u22f2","div;":"\u00f7","divide":"\u00f7","divide;":"\u00f7","divideontimes;":"\u22c7","divonx;":"\u22c7","DJcy;":"\u0402","djcy;":"\u0452","dlcorn;":"\u231e","dlcrop;":"\u230d","dollar;":"$","Dopf;":"\ud835\udd3b","dopf;":"\ud835\udd55","Dot;":"\u00a8","dot;":"\u02d9","DotDot;":"\u20dc","doteq;":"\u2250","doteqdot;":"\u2251","DotEqual;":"\u2250","dotminus;":"\u2238","dotplus;":"\u2214","dotsquare;":"\u22a1","doublebarwedge;":"\u2306","DoubleContourIntegral;":"\u222f","DoubleDot;":"\u00a8","DoubleDownArrow;":"\u21d3","DoubleLeftArrow;":"\u21d0","DoubleLeftRightArrow;":"\u21d4","DoubleLeftTee;":"\u2ae4","DoubleLongLeftArrow;":"\u27f8","DoubleLongLeftRightArrow;":"\u27fa","DoubleLongRightArrow;":"\u27f9","DoubleRightArrow;":"\u21d2","DoubleRightTee;":"\u22a8","DoubleUpArrow;":"\u21d1",
  "DoubleUpDownArrow;":"\u21d5","DoubleVerticalBar;":"\u2225","DownArrow;":"\u2193","Downarrow;":"\u21d3","downarrow;":"\u2193","DownArrowBar;":"\u2913","DownArrowUpArrow;":"\u21f5","DownBreve;":"\u0311","downdownarrows;":"\u21ca","downharpoonleft;":"\u21c3","downharpoonright;":"\u21c2","DownLeftRightVector;":"\u2950","DownLeftTeeVector;":"\u295e","DownLeftVector;":"\u21bd","DownLeftVectorBar;":"\u2956","DownRightTeeVector;":"\u295f","DownRightVector;":"\u21c1","DownRightVectorBar;":"\u2957","DownTee;":"\u22a4","DownTeeArrow;":"\u21a7","drbkarow;":"\u2910","drcorn;":"\u231f","drcrop;":"\u230c","Dscr;":"\ud835\udc9f","dscr;":"\ud835\udcb9","DScy;":"\u0405","dscy;":"\u0455","dsol;":"\u29f6","Dstrok;":"\u0110","dstrok;":"\u0111","dtdot;":"\u22f1","dtri;":"\u25bf","dtrif;":"\u25be","duarr;":"\u21f5","duhar;":"\u296f","dwangle;":"\u29a6","DZcy;":"\u040f","dzcy;":"\u045f","dzigrarr;":"\u27ff","Eacute":"\u00c9",
  "eacute":"\u00e9","Eacute;":"\u00c9","eacute;":"\u00e9","easter;":"\u2a6e","Ecaron;":"\u011a","ecaron;":"\u011b","ecir;":"\u2256","Ecirc":"\u00ca","ecirc":"\u00ea","Ecirc;":"\u00ca","ecirc;":"\u00ea","ecolon;":"\u2255","Ecy;":"\u042d","ecy;":"\u044d","eDDot;":"\u2a77","Edot;":"\u0116","eDot;":"\u2251","edot;":"\u0117","ee;":"\u2147","efDot;":"\u2252","Efr;":"\ud835\udd08","efr;":"\ud835\udd22","eg;":"\u2a9a","Egrave":"\u00c8","egrave":"\u00e8","Egrave;":"\u00c8","egrave;":"\u00e8","egs;":"\u2a96","egsdot;":"\u2a98","el;":"\u2a99","Element;":"\u2208","elinters;":"\u23e7","ell;":"\u2113","els;":"\u2a95","elsdot;":"\u2a97","Emacr;":"\u0112","emacr;":"\u0113","empty;":"\u2205","emptyset;":"\u2205","EmptySmallSquare;":"\u25fb",
  "emptyv;":"\u2205","EmptyVerySmallSquare;":"\u25ab","emsp13;":"\u2004","emsp14;":"\u2005","emsp;":"\u2003","ENG;":"\u014a","eng;":"\u014b","ensp;":"\u2002","Eogon;":"\u0118","eogon;":"\u0119","Eopf;":"\ud835\udd3c","eopf;":"\ud835\udd56","epar;":"\u22d5","eparsl;":"\u29e3","eplus;":"\u2a71","epsi;":"\u03b5","Epsilon;":"\u0395","epsilon;":"\u03b5","epsiv;":"\u03f5","eqcirc;":"\u2256","eqcolon;":"\u2255","eqsim;":"\u2242","eqslantgtr;":"\u2a96","eqslantless;":"\u2a95","Equal;":"\u2a75","equals;":"=","EqualTilde;":"\u2242","equest;":"\u225f","Equilibrium;":"\u21cc","equiv;":"\u2261","equivDD;":"\u2a78","eqvparsl;":"\u29e5","erarr;":"\u2971","erDot;":"\u2253","Escr;":"\u2130","escr;":"\u212f","esdot;":"\u2250","Esim;":"\u2a73","esim;":"\u2242","Eta;":"\u0397",
  "eta;":"\u03b7","ETH":"\u00d0","eth":"\u00f0","ETH;":"\u00d0","eth;":"\u00f0","Euml":"\u00cb","euml":"\u00eb","Euml;":"\u00cb","euml;":"\u00eb","euro;":"\u20ac","excl;":"!","exist;":"\u2203","Exists;":"\u2203","expectation;":"\u2130","ExponentialE;":"\u2147","exponentiale;":"\u2147","fallingdotseq;":"\u2252","Fcy;":"\u0424","fcy;":"\u0444","female;":"\u2640","ffilig;":"\ufb03","fflig;":"\ufb00","ffllig;":"\ufb04","Ffr;":"\ud835\udd09","ffr;":"\ud835\udd23","filig;":"\ufb01","FilledSmallSquare;":"\u25fc","FilledVerySmallSquare;":"\u25aa","fjlig;":"fj","flat;":"\u266d","fllig;":"\ufb02","fltns;":"\u25b1","fnof;":"\u0192","Fopf;":"\ud835\udd3d","fopf;":"\ud835\udd57","ForAll;":"\u2200","forall;":"\u2200","fork;":"\u22d4","forkv;":"\u2ad9","Fouriertrf;":"\u2131",
  "fpartint;":"\u2a0d","frac12":"\u00bd","frac12;":"\u00bd","frac13;":"\u2153","frac14":"\u00bc","frac14;":"\u00bc","frac15;":"\u2155","frac16;":"\u2159","frac18;":"\u215b","frac23;":"\u2154","frac25;":"\u2156","frac34":"\u00be","frac34;":"\u00be","frac35;":"\u2157","frac38;":"\u215c","frac45;":"\u2158","frac56;":"\u215a","frac58;":"\u215d","frac78;":"\u215e","frasl;":"\u2044","frown;":"\u2322","Fscr;":"\u2131","fscr;":"\ud835\udcbb","gacute;":"\u01f5","Gamma;":"\u0393","gamma;":"\u03b3","Gammad;":"\u03dc","gammad;":"\u03dd","gap;":"\u2a86","Gbreve;":"\u011e","gbreve;":"\u011f","Gcedil;":"\u0122","Gcirc;":"\u011c","gcirc;":"\u011d","Gcy;":"\u0413","gcy;":"\u0433","Gdot;":"\u0120","gdot;":"\u0121","gE;":"\u2267","ge;":"\u2265",
  "gEl;":"\u2a8c","gel;":"\u22db","geq;":"\u2265","geqq;":"\u2267","geqslant;":"\u2a7e","ges;":"\u2a7e","gescc;":"\u2aa9","gesdot;":"\u2a80","gesdoto;":"\u2a82","gesdotol;":"\u2a84","gesl;":"\u22db\ufe00","gesles;":"\u2a94","Gfr;":"\ud835\udd0a","gfr;":"\ud835\udd24","Gg;":"\u22d9","gg;":"\u226b","ggg;":"\u22d9","gimel;":"\u2137","GJcy;":"\u0403","gjcy;":"\u0453","gl;":"\u2277","gla;":"\u2aa5","glE;":"\u2a92","glj;":"\u2aa4","gnap;":"\u2a8a","gnapprox;":"\u2a8a","gnE;":"\u2269","gne;":"\u2a88","gneq;":"\u2a88","gneqq;":"\u2269","gnsim;":"\u22e7","Gopf;":"\ud835\udd3e","gopf;":"\ud835\udd58","grave;":"`","GreaterEqual;":"\u2265","GreaterEqualLess;":"\u22db","GreaterFullEqual;":"\u2267","GreaterGreater;":"\u2aa2","GreaterLess;":"\u2277","GreaterSlantEqual;":"\u2a7e",
  "GreaterTilde;":"\u2273","Gscr;":"\ud835\udca2","gscr;":"\u210a","gsim;":"\u2273","gsime;":"\u2a8e","gsiml;":"\u2a90","GT":">","gt":">","GT;":">","Gt;":"\u226b","gt;":">","gtcc;":"\u2aa7","gtcir;":"\u2a7a","gtdot;":"\u22d7","gtlPar;":"\u2995","gtquest;":"\u2a7c","gtrapprox;":"\u2a86","gtrarr;":"\u2978","gtrdot;":"\u22d7","gtreqless;":"\u22db","gtreqqless;":"\u2a8c","gtrless;":"\u2277","gtrsim;":"\u2273","gvertneqq;":"\u2269\ufe00","gvnE;":"\u2269\ufe00","Hacek;":"\u02c7","hairsp;":"\u200a","half;":"\u00bd","hamilt;":"\u210b","HARDcy;":"\u042a","hardcy;":"\u044a","hArr;":"\u21d4","harr;":"\u2194","harrcir;":"\u2948","harrw;":"\u21ad","Hat;":"^","hbar;":"\u210f","Hcirc;":"\u0124","hcirc;":"\u0125","hearts;":"\u2665",
  "heartsuit;":"\u2665","hellip;":"\u2026","hercon;":"\u22b9","Hfr;":"\u210c","hfr;":"\ud835\udd25","HilbertSpace;":"\u210b","hksearow;":"\u2925","hkswarow;":"\u2926","hoarr;":"\u21ff","homtht;":"\u223b","hookleftarrow;":"\u21a9","hookrightarrow;":"\u21aa","Hopf;":"\u210d","hopf;":"\ud835\udd59","horbar;":"\u2015","HorizontalLine;":"\u2500","Hscr;":"\u210b","hscr;":"\ud835\udcbd","hslash;":"\u210f","Hstrok;":"\u0126","hstrok;":"\u0127","HumpDownHump;":"\u224e","HumpEqual;":"\u224f","hybull;":"\u2043","hyphen;":"\u2010","Iacute":"\u00cd","iacute":"\u00ed","Iacute;":"\u00cd","iacute;":"\u00ed","ic;":"\u2063","Icirc":"\u00ce","icirc":"\u00ee","Icirc;":"\u00ce","icirc;":"\u00ee","Icy;":"\u0418","icy;":"\u0438","Idot;":"\u0130","IEcy;":"\u0415","iecy;":"\u0435","iexcl":"\u00a1",
  "iexcl;":"\u00a1","iff;":"\u21d4","Ifr;":"\u2111","ifr;":"\ud835\udd26","Igrave":"\u00cc","igrave":"\u00ec","Igrave;":"\u00cc","igrave;":"\u00ec","ii;":"\u2148","iiiint;":"\u2a0c","iiint;":"\u222d","iinfin;":"\u29dc","iiota;":"\u2129","IJlig;":"\u0132","ijlig;":"\u0133","Im;":"\u2111","Imacr;":"\u012a","imacr;":"\u012b","image;":"\u2111","ImaginaryI;":"\u2148","imagline;":"\u2110","imagpart;":"\u2111","imath;":"\u0131","imof;":"\u22b7","imped;":"\u01b5","Implies;":"\u21d2","in;":"\u2208","incare;":"\u2105","infin;":"\u221e","infintie;":"\u29dd","inodot;":"\u0131","Int;":"\u222c","int;":"\u222b","intcal;":"\u22ba","integers;":"\u2124","Integral;":"\u222b","intercal;":"\u22ba","Intersection;":"\u22c2","intlarhk;":"\u2a17","intprod;":"\u2a3c",
  "InvisibleComma;":"\u2063","InvisibleTimes;":"\u2062","IOcy;":"\u0401","iocy;":"\u0451","Iogon;":"\u012e","iogon;":"\u012f","Iopf;":"\ud835\udd40","iopf;":"\ud835\udd5a","Iota;":"\u0399","iota;":"\u03b9","iprod;":"\u2a3c","iquest":"\u00bf","iquest;":"\u00bf","Iscr;":"\u2110","iscr;":"\ud835\udcbe","isin;":"\u2208","isindot;":"\u22f5","isinE;":"\u22f9","isins;":"\u22f4","isinsv;":"\u22f3","isinv;":"\u2208","it;":"\u2062","Itilde;":"\u0128","itilde;":"\u0129","Iukcy;":"\u0406","iukcy;":"\u0456","Iuml":"\u00cf","iuml":"\u00ef","Iuml;":"\u00cf","iuml;":"\u00ef","Jcirc;":"\u0134","jcirc;":"\u0135","Jcy;":"\u0419","jcy;":"\u0439","Jfr;":"\ud835\udd0d","jfr;":"\ud835\udd27","jmath;":"\u0237","Jopf;":"\ud835\udd41","jopf;":"\ud835\udd5b","Jscr;":"\ud835\udca5",
  "jscr;":"\ud835\udcbf","Jsercy;":"\u0408","jsercy;":"\u0458","Jukcy;":"\u0404","jukcy;":"\u0454","Kappa;":"\u039a","kappa;":"\u03ba","kappav;":"\u03f0","Kcedil;":"\u0136","kcedil;":"\u0137","Kcy;":"\u041a","kcy;":"\u043a","Kfr;":"\ud835\udd0e","kfr;":"\ud835\udd28","kgreen;":"\u0138","KHcy;":"\u0425","khcy;":"\u0445","KJcy;":"\u040c","kjcy;":"\u045c","Kopf;":"\ud835\udd42","kopf;":"\ud835\udd5c","Kscr;":"\ud835\udca6","kscr;":"\ud835\udcc0","lAarr;":"\u21da","Lacute;":"\u0139","lacute;":"\u013a","laemptyv;":"\u29b4","lagran;":"\u2112","Lambda;":"\u039b","lambda;":"\u03bb","Lang;":"\u27ea","lang;":"\u27e8","langd;":"\u2991","langle;":"\u27e8","lap;":"\u2a85","Laplacetrf;":"\u2112","laquo":"\u00ab","laquo;":"\u00ab","Larr;":"\u219e","lArr;":"\u21d0",
  "larr;":"\u2190","larrb;":"\u21e4","larrbfs;":"\u291f","larrfs;":"\u291d","larrhk;":"\u21a9","larrlp;":"\u21ab","larrpl;":"\u2939","larrsim;":"\u2973","larrtl;":"\u21a2","lat;":"\u2aab","lAtail;":"\u291b","latail;":"\u2919","late;":"\u2aad","lates;":"\u2aad\ufe00","lBarr;":"\u290e","lbarr;":"\u290c","lbbrk;":"\u2772","lbrace;":"{","lbrack;":"[","lbrke;":"\u298b","lbrksld;":"\u298f","lbrkslu;":"\u298d","Lcaron;":"\u013d","lcaron;":"\u013e","Lcedil;":"\u013b","lcedil;":"\u013c","lceil;":"\u2308","lcub;":"{","Lcy;":"\u041b","lcy;":"\u043b","ldca;":"\u2936","ldquo;":"\u201c","ldquor;":"\u201e","ldrdhar;":"\u2967","ldrushar;":"\u294b","ldsh;":"\u21b2","lE;":"\u2266","le;":"\u2264","LeftAngleBracket;":"\u27e8","LeftArrow;":"\u2190",
  "Leftarrow;":"\u21d0","leftarrow;":"\u2190","LeftArrowBar;":"\u21e4","LeftArrowRightArrow;":"\u21c6","leftarrowtail;":"\u21a2","LeftCeiling;":"\u2308","LeftDoubleBracket;":"\u27e6","LeftDownTeeVector;":"\u2961","LeftDownVector;":"\u21c3","LeftDownVectorBar;":"\u2959","LeftFloor;":"\u230a","leftharpoondown;":"\u21bd","leftharpoonup;":"\u21bc","leftleftarrows;":"\u21c7","LeftRightArrow;":"\u2194","Leftrightarrow;":"\u21d4","leftrightarrow;":"\u2194","leftrightarrows;":"\u21c6","leftrightharpoons;":"\u21cb","leftrightsquigarrow;":"\u21ad","LeftRightVector;":"\u294e","LeftTee;":"\u22a3","LeftTeeArrow;":"\u21a4","LeftTeeVector;":"\u295a","leftthreetimes;":"\u22cb","LeftTriangle;":"\u22b2","LeftTriangleBar;":"\u29cf","LeftTriangleEqual;":"\u22b4","LeftUpDownVector;":"\u2951","LeftUpTeeVector;":"\u2960","LeftUpVector;":"\u21bf","LeftUpVectorBar;":"\u2958","LeftVector;":"\u21bc","LeftVectorBar;":"\u2952","lEg;":"\u2a8b","leg;":"\u22da","leq;":"\u2264","leqq;":"\u2266","leqslant;":"\u2a7d","les;":"\u2a7d",
  "lescc;":"\u2aa8","lesdot;":"\u2a7f","lesdoto;":"\u2a81","lesdotor;":"\u2a83","lesg;":"\u22da\ufe00","lesges;":"\u2a93","lessapprox;":"\u2a85","lessdot;":"\u22d6","lesseqgtr;":"\u22da","lesseqqgtr;":"\u2a8b","LessEqualGreater;":"\u22da","LessFullEqual;":"\u2266","LessGreater;":"\u2276","lessgtr;":"\u2276","LessLess;":"\u2aa1","lesssim;":"\u2272","LessSlantEqual;":"\u2a7d","LessTilde;":"\u2272","lfisht;":"\u297c","lfloor;":"\u230a","Lfr;":"\ud835\udd0f","lfr;":"\ud835\udd29","lg;":"\u2276","lgE;":"\u2a91","lHar;":"\u2962","lhard;":"\u21bd","lharu;":"\u21bc","lharul;":"\u296a","lhblk;":"\u2584","LJcy;":"\u0409","ljcy;":"\u0459","Ll;":"\u22d8","ll;":"\u226a","llarr;":"\u21c7","llcorner;":"\u231e","Lleftarrow;":"\u21da","llhard;":"\u296b","lltri;":"\u25fa","Lmidot;":"\u013f","lmidot;":"\u0140",
  "lmoust;":"\u23b0","lmoustache;":"\u23b0","lnap;":"\u2a89","lnapprox;":"\u2a89","lnE;":"\u2268","lne;":"\u2a87","lneq;":"\u2a87","lneqq;":"\u2268","lnsim;":"\u22e6","loang;":"\u27ec","loarr;":"\u21fd","lobrk;":"\u27e6","LongLeftArrow;":"\u27f5","Longleftarrow;":"\u27f8","longleftarrow;":"\u27f5","LongLeftRightArrow;":"\u27f7","Longleftrightarrow;":"\u27fa","longleftrightarrow;":"\u27f7","longmapsto;":"\u27fc","LongRightArrow;":"\u27f6","Longrightarrow;":"\u27f9","longrightarrow;":"\u27f6","looparrowleft;":"\u21ab","looparrowright;":"\u21ac","lopar;":"\u2985","Lopf;":"\ud835\udd43","lopf;":"\ud835\udd5d","loplus;":"\u2a2d","lotimes;":"\u2a34","lowast;":"\u2217","lowbar;":"_","LowerLeftArrow;":"\u2199","LowerRightArrow;":"\u2198","loz;":"\u25ca","lozenge;":"\u25ca","lozf;":"\u29eb","lpar;":"(","lparlt;":"\u2993","lrarr;":"\u21c6","lrcorner;":"\u231f",
  "lrhar;":"\u21cb","lrhard;":"\u296d","lrm;":"\u200e","lrtri;":"\u22bf","lsaquo;":"\u2039","Lscr;":"\u2112","lscr;":"\ud835\udcc1","Lsh;":"\u21b0","lsh;":"\u21b0","lsim;":"\u2272","lsime;":"\u2a8d","lsimg;":"\u2a8f","lsqb;":"[","lsquo;":"\u2018","lsquor;":"\u201a","Lstrok;":"\u0141","lstrok;":"\u0142","LT":"<","lt":"<","LT;":"<","Lt;":"\u226a","lt;":"<","ltcc;":"\u2aa6","ltcir;":"\u2a79","ltdot;":"\u22d6","lthree;":"\u22cb","ltimes;":"\u22c9","ltlarr;":"\u2976","ltquest;":"\u2a7b","ltri;":"\u25c3","ltrie;":"\u22b4","ltrif;":"\u25c2","ltrPar;":"\u2996","lurdshar;":"\u294a","luruhar;":"\u2966","lvertneqq;":"\u2268\ufe00","lvnE;":"\u2268\ufe00","macr":"\u00af","macr;":"\u00af","male;":"\u2642",
  "malt;":"\u2720","maltese;":"\u2720","Map;":"\u2905","map;":"\u21a6","mapsto;":"\u21a6","mapstodown;":"\u21a7","mapstoleft;":"\u21a4","mapstoup;":"\u21a5","marker;":"\u25ae","mcomma;":"\u2a29","Mcy;":"\u041c","mcy;":"\u043c","mdash;":"\u2014","mDDot;":"\u223a","measuredangle;":"\u2221","MediumSpace;":"\u205f","Mellintrf;":"\u2133","Mfr;":"\ud835\udd10","mfr;":"\ud835\udd2a","mho;":"\u2127","micro":"\u00b5","micro;":"\u00b5","mid;":"\u2223","midast;":"*","midcir;":"\u2af0","middot":"\u00b7","middot;":"\u00b7","minus;":"\u2212","minusb;":"\u229f","minusd;":"\u2238","minusdu;":"\u2a2a","MinusPlus;":"\u2213","mlcp;":"\u2adb","mldr;":"\u2026","mnplus;":"\u2213","models;":"\u22a7","Mopf;":"\ud835\udd44","mopf;":"\ud835\udd5e","mp;":"\u2213","Mscr;":"\u2133",
  "mscr;":"\ud835\udcc2","mstpos;":"\u223e","Mu;":"\u039c","mu;":"\u03bc","multimap;":"\u22b8","mumap;":"\u22b8","nabla;":"\u2207","Nacute;":"\u0143","nacute;":"\u0144","nang;":"\u2220\u20d2","nap;":"\u2249","napE;":"\u2a70\u0338","napid;":"\u224b\u0338","napos;":"\u0149","napprox;":"\u2249","natur;":"\u266e","natural;":"\u266e","naturals;":"\u2115","nbsp":"\u00a0","nbsp;":"\u00a0","nbump;":"\u224e\u0338","nbumpe;":"\u224f\u0338","ncap;":"\u2a43","Ncaron;":"\u0147","ncaron;":"\u0148","Ncedil;":"\u0145","ncedil;":"\u0146","ncong;":"\u2247","ncongdot;":"\u2a6d\u0338","ncup;":"\u2a42","Ncy;":"\u041d","ncy;":"\u043d","ndash;":"\u2013","ne;":"\u2260","nearhk;":"\u2924","neArr;":"\u21d7","nearr;":"\u2197","nearrow;":"\u2197","nedot;":"\u2250\u0338","NegativeMediumSpace;":"\u200b",
  "NegativeThickSpace;":"\u200b","NegativeThinSpace;":"\u200b","NegativeVeryThinSpace;":"\u200b","nequiv;":"\u2262","nesear;":"\u2928","nesim;":"\u2242\u0338","NestedGreaterGreater;":"\u226b","NestedLessLess;":"\u226a","NewLine;":"\n","nexist;":"\u2204","nexists;":"\u2204","Nfr;":"\ud835\udd11","nfr;":"\ud835\udd2b","ngE;":"\u2267\u0338","nge;":"\u2271","ngeq;":"\u2271","ngeqq;":"\u2267\u0338","ngeqslant;":"\u2a7e\u0338","nges;":"\u2a7e\u0338","nGg;":"\u22d9\u0338","ngsim;":"\u2275","nGt;":"\u226b\u20d2","ngt;":"\u226f","ngtr;":"\u226f","nGtv;":"\u226b\u0338","nhArr;":"\u21ce","nharr;":"\u21ae","nhpar;":"\u2af2","ni;":"\u220b","nis;":"\u22fc","nisd;":"\u22fa","niv;":"\u220b","NJcy;":"\u040a","njcy;":"\u045a","nlArr;":"\u21cd","nlarr;":"\u219a","nldr;":"\u2025","nlE;":"\u2266\u0338","nle;":"\u2270","nLeftarrow;":"\u21cd",
  "nleftarrow;":"\u219a","nLeftrightarrow;":"\u21ce","nleftrightarrow;":"\u21ae","nleq;":"\u2270","nleqq;":"\u2266\u0338","nleqslant;":"\u2a7d\u0338","nles;":"\u2a7d\u0338","nless;":"\u226e","nLl;":"\u22d8\u0338","nlsim;":"\u2274","nLt;":"\u226a\u20d2","nlt;":"\u226e","nltri;":"\u22ea","nltrie;":"\u22ec","nLtv;":"\u226a\u0338","nmid;":"\u2224","NoBreak;":"\u2060","NonBreakingSpace;":"\u00a0","Nopf;":"\u2115","nopf;":"\ud835\udd5f","not":"\u00ac","Not;":"\u2aec","not;":"\u00ac","NotCongruent;":"\u2262","NotCupCap;":"\u226d","NotDoubleVerticalBar;":"\u2226","NotElement;":"\u2209","NotEqual;":"\u2260","NotEqualTilde;":"\u2242\u0338","NotExists;":"\u2204","NotGreater;":"\u226f","NotGreaterEqual;":"\u2271","NotGreaterFullEqual;":"\u2267\u0338","NotGreaterGreater;":"\u226b\u0338","NotGreaterLess;":"\u2279","NotGreaterSlantEqual;":"\u2a7e\u0338","NotGreaterTilde;":"\u2275","NotHumpDownHump;":"\u224e\u0338","NotHumpEqual;":"\u224f\u0338","notin;":"\u2209",
  "notindot;":"\u22f5\u0338","notinE;":"\u22f9\u0338","notinva;":"\u2209","notinvb;":"\u22f7","notinvc;":"\u22f6","NotLeftTriangle;":"\u22ea","NotLeftTriangleBar;":"\u29cf\u0338","NotLeftTriangleEqual;":"\u22ec","NotLess;":"\u226e","NotLessEqual;":"\u2270","NotLessGreater;":"\u2278","NotLessLess;":"\u226a\u0338","NotLessSlantEqual;":"\u2a7d\u0338","NotLessTilde;":"\u2274","NotNestedGreaterGreater;":"\u2aa2\u0338","NotNestedLessLess;":"\u2aa1\u0338","notni;":"\u220c","notniva;":"\u220c","notnivb;":"\u22fe","notnivc;":"\u22fd","NotPrecedes;":"\u2280","NotPrecedesEqual;":"\u2aaf\u0338","NotPrecedesSlantEqual;":"\u22e0","NotReverseElement;":"\u220c","NotRightTriangle;":"\u22eb","NotRightTriangleBar;":"\u29d0\u0338","NotRightTriangleEqual;":"\u22ed","NotSquareSubset;":"\u228f\u0338","NotSquareSubsetEqual;":"\u22e2","NotSquareSuperset;":"\u2290\u0338","NotSquareSupersetEqual;":"\u22e3","NotSubset;":"\u2282\u20d2","NotSubsetEqual;":"\u2288","NotSucceeds;":"\u2281","NotSucceedsEqual;":"\u2ab0\u0338","NotSucceedsSlantEqual;":"\u22e1","NotSucceedsTilde;":"\u227f\u0338","NotSuperset;":"\u2283\u20d2","NotSupersetEqual;":"\u2289","NotTilde;":"\u2241",
  "NotTildeEqual;":"\u2244","NotTildeFullEqual;":"\u2247","NotTildeTilde;":"\u2249","NotVerticalBar;":"\u2224","npar;":"\u2226","nparallel;":"\u2226","nparsl;":"\u2afd\u20e5","npart;":"\u2202\u0338","npolint;":"\u2a14","npr;":"\u2280","nprcue;":"\u22e0","npre;":"\u2aaf\u0338","nprec;":"\u2280","npreceq;":"\u2aaf\u0338","nrArr;":"\u21cf","nrarr;":"\u219b","nrarrc;":"\u2933\u0338","nrarrw;":"\u219d\u0338","nRightarrow;":"\u21cf","nrightarrow;":"\u219b","nrtri;":"\u22eb","nrtrie;":"\u22ed","nsc;":"\u2281","nsccue;":"\u22e1","nsce;":"\u2ab0\u0338","Nscr;":"\ud835\udca9","nscr;":"\ud835\udcc3","nshortmid;":"\u2224","nshortparallel;":"\u2226","nsim;":"\u2241","nsime;":"\u2244","nsimeq;":"\u2244","nsmid;":"\u2224","nspar;":"\u2226","nsqsube;":"\u22e2","nsqsupe;":"\u22e3","nsub;":"\u2284","nsubE;":"\u2ac5\u0338","nsube;":"\u2288","nsubset;":"\u2282\u20d2",
  "nsubseteq;":"\u2288","nsubseteqq;":"\u2ac5\u0338","nsucc;":"\u2281","nsucceq;":"\u2ab0\u0338","nsup;":"\u2285","nsupE;":"\u2ac6\u0338","nsupe;":"\u2289","nsupset;":"\u2283\u20d2","nsupseteq;":"\u2289","nsupseteqq;":"\u2ac6\u0338","ntgl;":"\u2279","Ntilde":"\u00d1","ntilde":"\u00f1","Ntilde;":"\u00d1","ntilde;":"\u00f1","ntlg;":"\u2278","ntriangleleft;":"\u22ea","ntrianglelefteq;":"\u22ec","ntriangleright;":"\u22eb","ntrianglerighteq;":"\u22ed","Nu;":"\u039d","nu;":"\u03bd","num;":"#","numero;":"\u2116","numsp;":"\u2007","nvap;":"\u224d\u20d2","nVDash;":"\u22af","nVdash;":"\u22ae","nvDash;":"\u22ad","nvdash;":"\u22ac","nvge;":"\u2265\u20d2","nvgt;":">\u20d2","nvHarr;":"\u2904","nvinfin;":"\u29de","nvlArr;":"\u2902","nvle;":"\u2264\u20d2","nvlt;":"<\u20d2","nvltrie;":"\u22b4\u20d2","nvrArr;":"\u2903","nvrtrie;":"\u22b5\u20d2",
  "nvsim;":"\u223c\u20d2","nwarhk;":"\u2923","nwArr;":"\u21d6","nwarr;":"\u2196","nwarrow;":"\u2196","nwnear;":"\u2927","Oacute":"\u00d3","oacute":"\u00f3","Oacute;":"\u00d3","oacute;":"\u00f3","oast;":"\u229b","ocir;":"\u229a","Ocirc":"\u00d4","ocirc":"\u00f4","Ocirc;":"\u00d4","ocirc;":"\u00f4","Ocy;":"\u041e","ocy;":"\u043e","odash;":"\u229d","Odblac;":"\u0150","odblac;":"\u0151","odiv;":"\u2a38","odot;":"\u2299","odsold;":"\u29bc","OElig;":"\u0152","oelig;":"\u0153","ofcir;":"\u29bf","Ofr;":"\ud835\udd12","ofr;":"\ud835\udd2c","ogon;":"\u02db","Ograve":"\u00d2","ograve":"\u00f2","Ograve;":"\u00d2","ograve;":"\u00f2","ogt;":"\u29c1","ohbar;":"\u29b5","ohm;":"\u03a9","oint;":"\u222e","olarr;":"\u21ba","olcir;":"\u29be",
  "olcross;":"\u29bb","oline;":"\u203e","olt;":"\u29c0","Omacr;":"\u014c","omacr;":"\u014d","Omega;":"\u03a9","omega;":"\u03c9","Omicron;":"\u039f","omicron;":"\u03bf","omid;":"\u29b6","ominus;":"\u2296","Oopf;":"\ud835\udd46","oopf;":"\ud835\udd60","opar;":"\u29b7","OpenCurlyDoubleQuote;":"\u201c","OpenCurlyQuote;":"\u2018","operp;":"\u29b9","oplus;":"\u2295","Or;":"\u2a54","or;":"\u2228","orarr;":"\u21bb","ord;":"\u2a5d","order;":"\u2134","orderof;":"\u2134","ordf":"\u00aa","ordf;":"\u00aa","ordm":"\u00ba","ordm;":"\u00ba","origof;":"\u22b6","oror;":"\u2a56","orslope;":"\u2a57","orv;":"\u2a5b","oS;":"\u24c8","Oscr;":"\ud835\udcaa","oscr;":"\u2134","Oslash":"\u00d8","oslash":"\u00f8","Oslash;":"\u00d8","oslash;":"\u00f8","osol;":"\u2298",
  "Otilde":"\u00d5","otilde":"\u00f5","Otilde;":"\u00d5","otilde;":"\u00f5","Otimes;":"\u2a37","otimes;":"\u2297","otimesas;":"\u2a36","Ouml":"\u00d6","ouml":"\u00f6","Ouml;":"\u00d6","ouml;":"\u00f6","ovbar;":"\u233d","OverBar;":"\u203e","OverBrace;":"\u23de","OverBracket;":"\u23b4","OverParenthesis;":"\u23dc","par;":"\u2225","para":"\u00b6","para;":"\u00b6","parallel;":"\u2225","parsim;":"\u2af3","parsl;":"\u2afd","part;":"\u2202","PartialD;":"\u2202","Pcy;":"\u041f","pcy;":"\u043f","percnt;":"%","period;":".","permil;":"\u2030","perp;":"\u22a5","pertenk;":"\u2031","Pfr;":"\ud835\udd13","pfr;":"\ud835\udd2d","Phi;":"\u03a6","phi;":"\u03c6","phiv;":"\u03d5","phmmat;":"\u2133","phone;":"\u260e","Pi;":"\u03a0","pi;":"\u03c0",
  "pitchfork;":"\u22d4","piv;":"\u03d6","planck;":"\u210f","planckh;":"\u210e","plankv;":"\u210f","plus;":"+","plusacir;":"\u2a23","plusb;":"\u229e","pluscir;":"\u2a22","plusdo;":"\u2214","plusdu;":"\u2a25","pluse;":"\u2a72","PlusMinus;":"\u00b1","plusmn":"\u00b1","plusmn;":"\u00b1","plussim;":"\u2a26","plustwo;":"\u2a27","pm;":"\u00b1","Poincareplane;":"\u210c","pointint;":"\u2a15","Popf;":"\u2119","popf;":"\ud835\udd61","pound":"\u00a3","pound;":"\u00a3","Pr;":"\u2abb","pr;":"\u227a","prap;":"\u2ab7","prcue;":"\u227c","prE;":"\u2ab3","pre;":"\u2aaf","prec;":"\u227a","precapprox;":"\u2ab7","preccurlyeq;":"\u227c","Precedes;":"\u227a","PrecedesEqual;":"\u2aaf","PrecedesSlantEqual;":"\u227c","PrecedesTilde;":"\u227e","preceq;":"\u2aaf","precnapprox;":"\u2ab9","precneqq;":"\u2ab5",
  "precnsim;":"\u22e8","precsim;":"\u227e","Prime;":"\u2033","prime;":"\u2032","primes;":"\u2119","prnap;":"\u2ab9","prnE;":"\u2ab5","prnsim;":"\u22e8","prod;":"\u220f","Product;":"\u220f","profalar;":"\u232e","profline;":"\u2312","profsurf;":"\u2313","prop;":"\u221d","Proportion;":"\u2237","Proportional;":"\u221d","propto;":"\u221d","prsim;":"\u227e","prurel;":"\u22b0","Pscr;":"\ud835\udcab","pscr;":"\ud835\udcc5","Psi;":"\u03a8","psi;":"\u03c8","puncsp;":"\u2008","Qfr;":"\ud835\udd14","qfr;":"\ud835\udd2e","qint;":"\u2a0c","Qopf;":"\u211a","qopf;":"\ud835\udd62","qprime;":"\u2057","Qscr;":"\ud835\udcac","qscr;":"\ud835\udcc6","quaternions;":"\u210d","quatint;":"\u2a16","quest;":"?","questeq;":"\u225f","QUOT":"\"","quot":"\"","QUOT;":"\"","quot;":"\"",
  "rAarr;":"\u21db","race;":"\u223d\u0331","Racute;":"\u0154","racute;":"\u0155","radic;":"\u221a","raemptyv;":"\u29b3","Rang;":"\u27eb","rang;":"\u27e9","rangd;":"\u2992","range;":"\u29a5","rangle;":"\u27e9","raquo":"\u00bb","raquo;":"\u00bb","Rarr;":"\u21a0","rArr;":"\u21d2","rarr;":"\u2192","rarrap;":"\u2975","rarrb;":"\u21e5","rarrbfs;":"\u2920","rarrc;":"\u2933","rarrfs;":"\u291e","rarrhk;":"\u21aa","rarrlp;":"\u21ac","rarrpl;":"\u2945","rarrsim;":"\u2974","Rarrtl;":"\u2916","rarrtl;":"\u21a3","rarrw;":"\u219d","rAtail;":"\u291c","ratail;":"\u291a","ratio;":"\u2236","rationals;":"\u211a","RBarr;":"\u2910","rBarr;":"\u290f","rbarr;":"\u290d","rbbrk;":"\u2773","rbrace;":"}","rbrack;":"]","rbrke;":"\u298c","rbrksld;":"\u298e",
  "rbrkslu;":"\u2990","Rcaron;":"\u0158","rcaron;":"\u0159","Rcedil;":"\u0156","rcedil;":"\u0157","rceil;":"\u2309","rcub;":"}","Rcy;":"\u0420","rcy;":"\u0440","rdca;":"\u2937","rdldhar;":"\u2969","rdquo;":"\u201d","rdquor;":"\u201d","rdsh;":"\u21b3","Re;":"\u211c","real;":"\u211c","realine;":"\u211b","realpart;":"\u211c","reals;":"\u211d","rect;":"\u25ad","REG":"\u00ae","reg":"\u00ae","REG;":"\u00ae","reg;":"\u00ae","ReverseElement;":"\u220b","ReverseEquilibrium;":"\u21cb","ReverseUpEquilibrium;":"\u296f","rfisht;":"\u297d","rfloor;":"\u230b","Rfr;":"\u211c","rfr;":"\ud835\udd2f","rHar;":"\u2964","rhard;":"\u21c1","rharu;":"\u21c0","rharul;":"\u296c","Rho;":"\u03a1","rho;":"\u03c1","rhov;":"\u03f1","RightAngleBracket;":"\u27e9","RightArrow;":"\u2192",
  "Rightarrow;":"\u21d2","rightarrow;":"\u2192","RightArrowBar;":"\u21e5","RightArrowLeftArrow;":"\u21c4","rightarrowtail;":"\u21a3","RightCeiling;":"\u2309","RightDoubleBracket;":"\u27e7","RightDownTeeVector;":"\u295d","RightDownVector;":"\u21c2","RightDownVectorBar;":"\u2955","RightFloor;":"\u230b","rightharpoondown;":"\u21c1","rightharpoonup;":"\u21c0","rightleftarrows;":"\u21c4","rightleftharpoons;":"\u21cc","rightrightarrows;":"\u21c9","rightsquigarrow;":"\u219d","RightTee;":"\u22a2","RightTeeArrow;":"\u21a6","RightTeeVector;":"\u295b","rightthreetimes;":"\u22cc","RightTriangle;":"\u22b3","RightTriangleBar;":"\u29d0","RightTriangleEqual;":"\u22b5","RightUpDownVector;":"\u294f","RightUpTeeVector;":"\u295c","RightUpVector;":"\u21be","RightUpVectorBar;":"\u2954","RightVector;":"\u21c0","RightVectorBar;":"\u2953","ring;":"\u02da","risingdotseq;":"\u2253","rlarr;":"\u21c4","rlhar;":"\u21cc","rlm;":"\u200f","rmoust;":"\u23b1","rmoustache;":"\u23b1","rnmid;":"\u2aee","roang;":"\u27ed","roarr;":"\u21fe",
  "robrk;":"\u27e7","ropar;":"\u2986","Ropf;":"\u211d","ropf;":"\ud835\udd63","roplus;":"\u2a2e","rotimes;":"\u2a35","RoundImplies;":"\u2970","rpar;":")","rpargt;":"\u2994","rppolint;":"\u2a12","rrarr;":"\u21c9","Rrightarrow;":"\u21db","rsaquo;":"\u203a","Rscr;":"\u211b","rscr;":"\ud835\udcc7","Rsh;":"\u21b1","rsh;":"\u21b1","rsqb;":"]","rsquo;":"\u2019","rsquor;":"\u2019","rthree;":"\u22cc","rtimes;":"\u22ca","rtri;":"\u25b9","rtrie;":"\u22b5","rtrif;":"\u25b8","rtriltri;":"\u29ce","RuleDelayed;":"\u29f4","ruluhar;":"\u2968","rx;":"\u211e","Sacute;":"\u015a","sacute;":"\u015b","sbquo;":"\u201a","Sc;":"\u2abc","sc;":"\u227b","scap;":"\u2ab8","Scaron;":"\u0160","scaron;":"\u0161","sccue;":"\u227d","scE;":"\u2ab4","sce;":"\u2ab0",
  "Scedil;":"\u015e","scedil;":"\u015f","Scirc;":"\u015c","scirc;":"\u015d","scnap;":"\u2aba","scnE;":"\u2ab6","scnsim;":"\u22e9","scpolint;":"\u2a13","scsim;":"\u227f","Scy;":"\u0421","scy;":"\u0441","sdot;":"\u22c5","sdotb;":"\u22a1","sdote;":"\u2a66","searhk;":"\u2925","seArr;":"\u21d8","searr;":"\u2198","searrow;":"\u2198","sect":"\u00a7","sect;":"\u00a7","semi;":";","seswar;":"\u2929","setminus;":"\u2216","setmn;":"\u2216","sext;":"\u2736","Sfr;":"\ud835\udd16","sfr;":"\ud835\udd30","sfrown;":"\u2322","sharp;":"\u266f","SHCHcy;":"\u0429","shchcy;":"\u0449","SHcy;":"\u0428","shcy;":"\u0448","ShortDownArrow;":"\u2193","ShortLeftArrow;":"\u2190","shortmid;":"\u2223","shortparallel;":"\u2225","ShortRightArrow;":"\u2192","ShortUpArrow;":"\u2191","shy":"\u00ad",
  "shy;":"\u00ad","Sigma;":"\u03a3","sigma;":"\u03c3","sigmaf;":"\u03c2","sigmav;":"\u03c2","sim;":"\u223c","simdot;":"\u2a6a","sime;":"\u2243","simeq;":"\u2243","simg;":"\u2a9e","simgE;":"\u2aa0","siml;":"\u2a9d","simlE;":"\u2a9f","simne;":"\u2246","simplus;":"\u2a24","simrarr;":"\u2972","slarr;":"\u2190","SmallCircle;":"\u2218","smallsetminus;":"\u2216","smashp;":"\u2a33","smeparsl;":"\u29e4","smid;":"\u2223","smile;":"\u2323","smt;":"\u2aaa","smte;":"\u2aac","smtes;":"\u2aac\ufe00","SOFTcy;":"\u042c","softcy;":"\u044c","sol;":"/","solb;":"\u29c4","solbar;":"\u233f","Sopf;":"\ud835\udd4a","sopf;":"\ud835\udd64","spades;":"\u2660","spadesuit;":"\u2660","spar;":"\u2225","sqcap;":"\u2293","sqcaps;":"\u2293\ufe00","sqcup;":"\u2294","sqcups;":"\u2294\ufe00",
  "Sqrt;":"\u221a","sqsub;":"\u228f","sqsube;":"\u2291","sqsubset;":"\u228f","sqsubseteq;":"\u2291","sqsup;":"\u2290","sqsupe;":"\u2292","sqsupset;":"\u2290","sqsupseteq;":"\u2292","squ;":"\u25a1","Square;":"\u25a1","square;":"\u25a1","SquareIntersection;":"\u2293","SquareSubset;":"\u228f","SquareSubsetEqual;":"\u2291","SquareSuperset;":"\u2290","SquareSupersetEqual;":"\u2292","SquareUnion;":"\u2294","squarf;":"\u25aa","squf;":"\u25aa","srarr;":"\u2192","Sscr;":"\ud835\udcae","sscr;":"\ud835\udcc8","ssetmn;":"\u2216","ssmile;":"\u2323","sstarf;":"\u22c6","Star;":"\u22c6","star;":"\u2606","starf;":"\u2605","straightepsilon;":"\u03f5","straightphi;":"\u03d5","strns;":"\u00af","Sub;":"\u22d0","sub;":"\u2282","subdot;":"\u2abd","subE;":"\u2ac5","sube;":"\u2286","subedot;":"\u2ac3","submult;":"\u2ac1","subnE;":"\u2acb",
  "subne;":"\u228a","subplus;":"\u2abf","subrarr;":"\u2979","Subset;":"\u22d0","subset;":"\u2282","subseteq;":"\u2286","subseteqq;":"\u2ac5","SubsetEqual;":"\u2286","subsetneq;":"\u228a","subsetneqq;":"\u2acb","subsim;":"\u2ac7","subsub;":"\u2ad5","subsup;":"\u2ad3","succ;":"\u227b","succapprox;":"\u2ab8","succcurlyeq;":"\u227d","Succeeds;":"\u227b","SucceedsEqual;":"\u2ab0","SucceedsSlantEqual;":"\u227d","SucceedsTilde;":"\u227f","succeq;":"\u2ab0","succnapprox;":"\u2aba","succneqq;":"\u2ab6","succnsim;":"\u22e9","succsim;":"\u227f","SuchThat;":"\u220b","Sum;":"\u2211","sum;":"\u2211","sung;":"\u266a","sup1":"\u00b9","sup1;":"\u00b9","sup2":"\u00b2","sup2;":"\u00b2","sup3":"\u00b3","sup3;":"\u00b3","Sup;":"\u22d1","sup;":"\u2283","supdot;":"\u2abe","supdsub;":"\u2ad8","supE;":"\u2ac6",
  "supe;":"\u2287","supedot;":"\u2ac4","Superset;":"\u2283","SupersetEqual;":"\u2287","suphsol;":"\u27c9","suphsub;":"\u2ad7","suplarr;":"\u297b","supmult;":"\u2ac2","supnE;":"\u2acc","supne;":"\u228b","supplus;":"\u2ac0","Supset;":"\u22d1","supset;":"\u2283","supseteq;":"\u2287","supseteqq;":"\u2ac6","supsetneq;":"\u228b","supsetneqq;":"\u2acc","supsim;":"\u2ac8","supsub;":"\u2ad4","supsup;":"\u2ad6","swarhk;":"\u2926","swArr;":"\u21d9","swarr;":"\u2199","swarrow;":"\u2199","swnwar;":"\u292a","szlig":"\u00df","szlig;":"\u00df","Tab;":"\t","target;":"\u2316","Tau;":"\u03a4","tau;":"\u03c4","tbrk;":"\u23b4","Tcaron;":"\u0164","tcaron;":"\u0165","Tcedil;":"\u0162","tcedil;":"\u0163","Tcy;":"\u0422","tcy;":"\u0442","tdot;":"\u20db","telrec;":"\u2315",
  "Tfr;":"\ud835\udd17","tfr;":"\ud835\udd31","there4;":"\u2234","Therefore;":"\u2234","therefore;":"\u2234","Theta;":"\u0398","theta;":"\u03b8","thetasym;":"\u03d1","thetav;":"\u03d1","thickapprox;":"\u2248","thicksim;":"\u223c","ThickSpace;":"\u205f\u200a","thinsp;":"\u2009","ThinSpace;":"\u2009","thkap;":"\u2248","thksim;":"\u223c","THORN":"\u00de","thorn":"\u00fe","THORN;":"\u00de","thorn;":"\u00fe","Tilde;":"\u223c","tilde;":"\u02dc","TildeEqual;":"\u2243","TildeFullEqual;":"\u2245","TildeTilde;":"\u2248","times":"\u00d7","times;":"\u00d7","timesb;":"\u22a0","timesbar;":"\u2a31","timesd;":"\u2a30","tint;":"\u222d","toea;":"\u2928","top;":"\u22a4","topbot;":"\u2336","topcir;":"\u2af1","Topf;":"\ud835\udd4b","topf;":"\ud835\udd65","topfork;":"\u2ada","tosa;":"\u2929","tprime;":"\u2034",
  "TRADE;":"\u2122","trade;":"\u2122","triangle;":"\u25b5","triangledown;":"\u25bf","triangleleft;":"\u25c3","trianglelefteq;":"\u22b4","triangleq;":"\u225c","triangleright;":"\u25b9","trianglerighteq;":"\u22b5","tridot;":"\u25ec","trie;":"\u225c","triminus;":"\u2a3a","TripleDot;":"\u20db","triplus;":"\u2a39","trisb;":"\u29cd","tritime;":"\u2a3b","trpezium;":"\u23e2","Tscr;":"\ud835\udcaf","tscr;":"\ud835\udcc9","TScy;":"\u0426","tscy;":"\u0446","TSHcy;":"\u040b","tshcy;":"\u045b","Tstrok;":"\u0166","tstrok;":"\u0167","twixt;":"\u226c","twoheadleftarrow;":"\u219e","twoheadrightarrow;":"\u21a0","Uacute":"\u00da","uacute":"\u00fa","Uacute;":"\u00da","uacute;":"\u00fa","Uarr;":"\u219f","uArr;":"\u21d1","uarr;":"\u2191","Uarrocir;":"\u2949","Ubrcy;":"\u040e","ubrcy;":"\u045e","Ubreve;":"\u016c","ubreve;":"\u016d",
  "Ucirc":"\u00db","ucirc":"\u00fb","Ucirc;":"\u00db","ucirc;":"\u00fb","Ucy;":"\u0423","ucy;":"\u0443","udarr;":"\u21c5","Udblac;":"\u0170","udblac;":"\u0171","udhar;":"\u296e","ufisht;":"\u297e","Ufr;":"\ud835\udd18","ufr;":"\ud835\udd32","Ugrave":"\u00d9","ugrave":"\u00f9","Ugrave;":"\u00d9","ugrave;":"\u00f9","uHar;":"\u2963","uharl;":"\u21bf","uharr;":"\u21be","uhblk;":"\u2580","ulcorn;":"\u231c","ulcorner;":"\u231c","ulcrop;":"\u230f","ultri;":"\u25f8","Umacr;":"\u016a","umacr;":"\u016b","uml":"\u00a8","uml;":"\u00a8","UnderBar;":"_","UnderBrace;":"\u23df","UnderBracket;":"\u23b5","UnderParenthesis;":"\u23dd","Union;":"\u22c3","UnionPlus;":"\u228e","Uogon;":"\u0172","uogon;":"\u0173","Uopf;":"\ud835\udd4c","uopf;":"\ud835\udd66","UpArrow;":"\u2191",
  "Uparrow;":"\u21d1","uparrow;":"\u2191","UpArrowBar;":"\u2912","UpArrowDownArrow;":"\u21c5","UpDownArrow;":"\u2195","Updownarrow;":"\u21d5","updownarrow;":"\u2195","UpEquilibrium;":"\u296e","upharpoonleft;":"\u21bf","upharpoonright;":"\u21be","uplus;":"\u228e","UpperLeftArrow;":"\u2196","UpperRightArrow;":"\u2197","Upsi;":"\u03d2","upsi;":"\u03c5","upsih;":"\u03d2","Upsilon;":"\u03a5","upsilon;":"\u03c5","UpTee;":"\u22a5","UpTeeArrow;":"\u21a5","upuparrows;":"\u21c8","urcorn;":"\u231d","urcorner;":"\u231d","urcrop;":"\u230e","Uring;":"\u016e","uring;":"\u016f","urtri;":"\u25f9","Uscr;":"\ud835\udcb0","uscr;":"\ud835\udcca","utdot;":"\u22f0","Utilde;":"\u0168","utilde;":"\u0169","utri;":"\u25b5","utrif;":"\u25b4","uuarr;":"\u21c8","Uuml":"\u00dc","uuml":"\u00fc","Uuml;":"\u00dc","uuml;":"\u00fc","uwangle;":"\u29a7",
  "vangrt;":"\u299c","varepsilon;":"\u03f5","varkappa;":"\u03f0","varnothing;":"\u2205","varphi;":"\u03d5","varpi;":"\u03d6","varpropto;":"\u221d","vArr;":"\u21d5","varr;":"\u2195","varrho;":"\u03f1","varsigma;":"\u03c2","varsubsetneq;":"\u228a\ufe00","varsubsetneqq;":"\u2acb\ufe00","varsupsetneq;":"\u228b\ufe00","varsupsetneqq;":"\u2acc\ufe00","vartheta;":"\u03d1","vartriangleleft;":"\u22b2","vartriangleright;":"\u22b3","Vbar;":"\u2aeb","vBar;":"\u2ae8","vBarv;":"\u2ae9","Vcy;":"\u0412","vcy;":"\u0432","VDash;":"\u22ab","Vdash;":"\u22a9","vDash;":"\u22a8","vdash;":"\u22a2","Vdashl;":"\u2ae6","Vee;":"\u22c1","vee;":"\u2228","veebar;":"\u22bb","veeeq;":"\u225a","vellip;":"\u22ee","Verbar;":"\u2016","verbar;":"|","Vert;":"\u2016","vert;":"|","VerticalBar;":"\u2223","VerticalLine;":"|","VerticalSeparator;":"\u2758",
  "VerticalTilde;":"\u2240","VeryThinSpace;":"\u200a","Vfr;":"\ud835\udd19","vfr;":"\ud835\udd33","vltri;":"\u22b2","vnsub;":"\u2282\u20d2","vnsup;":"\u2283\u20d2","Vopf;":"\ud835\udd4d","vopf;":"\ud835\udd67","vprop;":"\u221d","vrtri;":"\u22b3","Vscr;":"\ud835\udcb1","vscr;":"\ud835\udccb","vsubnE;":"\u2acb\ufe00","vsubne;":"\u228a\ufe00","vsupnE;":"\u2acc\ufe00","vsupne;":"\u228b\ufe00","Vvdash;":"\u22aa","vzigzag;":"\u299a","Wcirc;":"\u0174","wcirc;":"\u0175","wedbar;":"\u2a5f","Wedge;":"\u22c0","wedge;":"\u2227","wedgeq;":"\u2259","weierp;":"\u2118","Wfr;":"\ud835\udd1a","wfr;":"\ud835\udd34","Wopf;":"\ud835\udd4e","wopf;":"\ud835\udd68","wp;":"\u2118","wr;":"\u2240","wreath;":"\u2240","Wscr;":"\ud835\udcb2","wscr;":"\ud835\udccc","xcap;":"\u22c2","xcirc;":"\u25ef","xcup;":"\u22c3","xdtri;":"\u25bd","Xfr;":"\ud835\udd1b",
  "xfr;":"\ud835\udd35","xhArr;":"\u27fa","xharr;":"\u27f7","Xi;":"\u039e","xi;":"\u03be","xlArr;":"\u27f8","xlarr;":"\u27f5","xmap;":"\u27fc","xnis;":"\u22fb","xodot;":"\u2a00","Xopf;":"\ud835\udd4f","xopf;":"\ud835\udd69","xoplus;":"\u2a01","xotime;":"\u2a02","xrArr;":"\u27f9","xrarr;":"\u27f6","Xscr;":"\ud835\udcb3","xscr;":"\ud835\udccd","xsqcup;":"\u2a06","xuplus;":"\u2a04","xutri;":"\u25b3","xvee;":"\u22c1","xwedge;":"\u22c0","Yacute":"\u00dd","yacute":"\u00fd","Yacute;":"\u00dd","yacute;":"\u00fd","YAcy;":"\u042f","yacy;":"\u044f","Ycirc;":"\u0176","ycirc;":"\u0177","Ycy;":"\u042b","ycy;":"\u044b","yen":"\u00a5","yen;":"\u00a5","Yfr;":"\ud835\udd1c","yfr;":"\ud835\udd36","YIcy;":"\u0407","yicy;":"\u0457","Yopf;":"\ud835\udd50",
  "yopf;":"\ud835\udd6a","Yscr;":"\ud835\udcb4","yscr;":"\ud835\udcce","YUcy;":"\u042e","yucy;":"\u044e","yuml":"\u00ff","Yuml;":"\u0178","yuml;":"\u00ff","Zacute;":"\u0179","zacute;":"\u017a","Zcaron;":"\u017d","zcaron;":"\u017e","Zcy;":"\u0417","zcy;":"\u0437","Zdot;":"\u017b","zdot;":"\u017c","zeetrf;":"\u2128","ZeroWidthSpace;":"\u200b","Zeta;":"\u0396","zeta;":"\u03b6","Zfr;":"\u2128","zfr;":"\ud835\udd37","ZHcy;":"\u0416","zhcy;":"\u0436","zigrarr;":"\u21dd","Zopf;":"\u2124","zopf;":"\ud835\udd6b","Zscr;":"\ud835\udcb5","zscr;":"\ud835\udccf","zwj;":"\u200d","zwnj;":"\u200c",
};

const NEVERNYE_SSYLKI = { 0x00: '\ufffd', 0x0d: '\r', 0x80: '\u20ac', 0x81: '\x81', 0x82: '\u201a', 0x83: '\u0192', 0x84: '\u201e',
  0x85: '\u2026', 0x86: '\u2020', 0x87: '\u2021', 0x88: '\u02c6', 0x89: '\u2030', 0x8a: '\u0160', 0x8b: '\u2039', 0x8c: '\u0152',
  0x8d: '\x8d', 0x8e: '\u017d', 0x8f: '\x8f', 0x90: '\x90', 0x91: '\u2018', 0x92: '\u2019', 0x93: '\u201c', 0x94: '\u201d',
  0x95: '\u2022', 0x96: '\u2013', 0x97: '\u2014', 0x98: '\u02dc', 0x99: '\u2122', 0x9a: '\u0161', 0x9b: '\u203a', 0x9c: '\u0153',
  0x9d: '\x9d', 0x9e: '\u017e', 0x9f: '\u0178' };
// _invalid_codepoints Python: 0x1–0x8, 0xB, 0xE–0x1F, 0x7F–0x9F, 0xFDD0–0xFDEF и xFFFE/xFFFF каждой плоскости
const nevernayaTochka = (n) => (n >= 0x1 && n <= 0x8) || n === 0xb || (n >= 0xe && n <= 0x1f) || (n >= 0x7f && n <= 0x9f) ||
  (n >= 0xfdd0 && n <= 0xfdef) || (n & 0xfffe) === 0xfffe;
const RX_SSYLKA = /&(#[0-9]+;?|#[xX][0-9a-fA-F]+;?|[^\t\n\f <&#;]{1,32};?)/gu;
const est = (k) => Object.prototype.hasOwnProperty.call(HTML5, k);

function unescape(s) {
  // html.unescape(s) Python 3.13
  if (!s.includes('&')) return s;
  return s.replace(RX_SSYLKA, (vse, t) => {
    if (t[0] === '#') {
      const num = t[1] === 'x' || t[1] === 'X' ? parseInt(t.slice(2).replace(/;$/, ''), 16) : parseInt(t.slice(1).replace(/;$/, ''), 10);
      if (Object.prototype.hasOwnProperty.call(NEVERNYE_SSYLKI, num)) return NEVERNYE_SSYLKI[num];
      if ((num >= 0xd800 && num <= 0xdfff) || num > 0x10ffff) return '\ufffd';
      if (nevernayaTochka(num)) return '';
      return String.fromCodePoint(num);
    }
    if (est(t)) return HTML5[t];
    const a = Array.from(t);
    for (let x = a.length - 1; x > 1; x--) {
      const k = a.slice(0, x).join('');
      if (est(k)) return HTML5[k] + a.slice(x).join('');
    }
    return '&' + t;
  });
}

// ---------- DOCX: то же содержание текстом и таблицами (графика — таблицей чисел) ----------

const _NE_XML = /[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g;

function _x(s) {
  // Текст в XML документа Word: управляющие символы XML 1.0 запрещает — Word такой файл не откроет; они становятся пробелом.
  return escape(String(s).replace(_NE_XML, ' '), false);
}
const _twip = (mm) => pyRound(N(mm) * 1440 / 25.4);
const _kegl = (pt) => String(pyRound(N(pt) * 2));
const _hex = (c) => S.lstrip(c, '#').toUpperCase();

const CVET_METKI = { '▲': CVET.vnimanie, '■': CVET.stop, '○': CVET.net };
const RX_TEG = re.compile('<[^>]+>');

function _runy(s, razmer = null, cvet = null, zhirnyy = false) {
  // Строка → прогоны w:r: **жирное**, отметка — значок своим цветом, жирная фраза за ним — тем же цветом.
  if (s instanceof Html) s = unescape(RX_TEG.sub('', s.s));
  s = zamenit(zamenit(tipograf(s === null || s === undefined ? '' : strAny(s)), '`', ''), '\u00ad', '');
  s = RX_SOSTAV_CHISLA.sub((m) => zamenit(m.group(0), ' ', NBSP), s);
  const kuski = [];
  let poz = 0;
  const prostoy = (x, cv = null) => {
    RX_ZHIRNOE.split(x).forEach((k, i) => { if (k) kuski.push([k, i % 2 === 1, cv]); });
  };
  for (const m of RX_METKA.finditer(s)) {
    prostoy(s.slice(poz, m.start()));
    const cv = CVET_METKI[m.group(1)];
    kuski.push([m.group(1) + NBSP, false, cv]);
    if (m.group(2)) kuski.push([m.group(2), true, cv]);
    poz = m.end();
  }
  prostoy(s.slice(poz));
  const out = [];
  for (const [t, zh, cv] of kuski) {
    let rpr = '';
    if (zh || truthy(zhirnyy)) rpr += '<w:b/>';
    if (truthy(cv) || truthy(cvet)) rpr += '<w:color w:val="' + _hex(or(cv, cvet)) + '"/>';
    if (truthy(razmer)) rpr += '<w:sz w:val="' + _kegl(razmer) + '"/><w:szCs w:val="' + _kegl(razmer) + '"/>';
    out.push('<w:r>' + (rpr ? '<w:rPr>' + rpr + '</w:rPr>' : '') + '<w:t xml:space="preserve">' + _x(t) + '</w:t></w:r>');
  }
  return out.join('');
}

const nol = (x) => x === null || x === undefined;

function _abz(runy, o = {}) {
  // o: stil, vyr, posle, do, otstup, sohr_s_sled, ramka, zalivka — ключевые слова Python
  let ppr = '';
  if (truthy(o.stil)) ppr += '<w:pStyle w:val="' + strAny(o.stil) + '"/>';
  if (truthy(o.sohr_s_sled)) ppr += '<w:keepNext/>';
  if (truthy(o.ramka)) ppr += '<w:pBdr><w:left w:val="single" w:sz="18" w:space="6" w:color="' + _hex(o.ramka) + '"/></w:pBdr>';
  if (truthy(o.zalivka)) ppr += '<w:shd w:val="clear" w:color="auto" w:fill="' + _hex(o.zalivka) + '"/>';
  if (!nol(o.posle) || !nol(o.do)) {
    ppr += '<w:spacing' + (!nol(o.do) ? ' w:before="' + pd(o.do) + '"' : '') + (!nol(o.posle) ? ' w:after="' + pd(o.posle) + '"' : '') + '/>';
  }
  if (!nol(o.otstup)) ppr += '<w:ind w:firstLine="' + pd(o.otstup) + '"/>';
  if (truthy(o.vyr)) ppr += '<w:jc w:val="' + strAny(o.vyr) + '"/>';
  return '<w:p>' + (ppr ? '<w:pPr>' + ppr + '</w:pPr>' : '') + runy + '</w:p>';
}

const RAZDELITEL = '<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="120" w:lineRule="exact"/></w:pPr></w:p>';

function _granica(storony, sz = 4, cvet = null) {
  return seq(storony).map((s) => '<w:' + s + ' w:val="single" w:sz="' + pd(sz) + '" w:space="0" w:color="' + _hex(or(cvet, CVET.liniya)) + '"/>').join('');
}

function _tablica_docx(t, shirina_mm = 170) {
  const shapka = req(t, 'shapka'), stroki = req(t, 'stroki'), itog = get(t, 'itog');
  const ch = _chislovye(t, shapka, stroki, itog);
  const kegl = KEGL.tablica;
  const vyb = get(t, 'vybran');
  const yach = (tekst, i, { verh = false, niz_sz = 4, niz_cvet = null, verh_sz = 0, zhirnyy = false } = {}) => {
    const gr = '<w:tcBorders>' + (verh_sz ? _granica(['top'], verh_sz, CVET.chernila) : '') + _granica(['bottom'], niz_sz, niz_cvet) + '</w:tcBorders>';
    const zal = ravno(i, vyb) && !verh ? '<w:shd w:val="clear" w:color="auto" w:fill="' + _hex(CVET.akcent_f) + '"/>' : '';
    const vyr = ch.has(i) ? 'right' : 'left';
    return '<w:tc><w:tcPr>' + gr + zal + '<w:tcMar><w:left w:w="0" w:type="dxa"/><w:right w:w="113" w:type="dxa"/></w:tcMar>' +
      (verh ? '<w:vAlign w:val="bottom"/>' : '') + '</w:tcPr>' +
      _abz(_runy(tekst, kegl, verh ? CVET.vtoroy : null, zhirnyy || verh), { vyr, posle: 40, do: 40 }) + '</w:tc>';
  };
  const sh = seq(shapka);
  const rows = ['<w:tr><w:trPr><w:tblHeader/><w:cantSplit/></w:trPr>' +
    sh.map((h, i) => yach(h, i, { verh: true, niz_sz: 6, niz_cvet: CVET.liniya_t })).join('') + '</w:tr>'];
  for (const r of seq(stroki)) rows.push('<w:tr><w:trPr><w:cantSplit/></w:trPr>' + seq(r).map((c, i) => yach(c, i)).join('') + '</w:tr>');
  if (truthy(itog)) {
    rows.push('<w:tr><w:trPr><w:cantSplit/></w:trPr>' + seq(itog).map((c, i) => yach(c, i, { verh_sz: 6, niz_sz: 0, zhirnyy: true })).join('') + '</w:tr>');
  }
  const out = [];
  if (truthy(get(t, 'podpis'))) out.push(_abz(_runy(req(t, 'podpis'), KEGL.meta, CVET.vtoroy), { posle: 40, sohr_s_sled: true }));
  const kol = Math.floor(_twip(shirina_mm) / Math.max(1, sh.length));
  out.push('<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblLayout w:type="autofit"/><w:tblCellMar><w:left w:w="0" w:type="dxa"/>' +
    '</w:tblCellMar></w:tblPr><w:tblGrid>' + sh.map(() => '<w:gridCol w:w="' + kol + '"/>').join('') + '</w:tblGrid>' + rows.join('') + '</w:tbl>');
  out.push(RAZDELITEL);
  return out.join('');
}

function _kv_docx(pary, shtamp = false) {
  const sht = truthy(shtamp);
  const rows = [];
  for (const x of seq(pary)) {
    const a = at(x, 0), v = at(x, 1);
    const pole = _pustoe(v);
    const podskazka = pole && tretiy(x) ? _runy(at(x, 2), KEGL.meta, CVET.tihiy) : '';
    rows.push('<w:tr><w:trPr><w:cantSplit/>' + (pole ? '<w:trHeight w:val="454"/>' : '') + '</w:trPr><w:tc><w:tcPr><w:tcW w:w="' +
      _twip(!sht ? 48 : 30) + '" w:type="dxa"/><w:tcBorders>' + _granica(['bottom'], 4) + '</w:tcBorders></w:tcPr>' +
      _abz(_runy(a, !sht ? KEGL.tablica : KEGL.meta, CVET.vtoroy), { posle: 30, do: 30 }) + '</w:tc><w:tc><w:tcPr><w:tcBorders>' +
      _granica(['bottom'], pole ? 6 : 4, pole ? CVET.liniya_t : null) + '</w:tcBorders></w:tcPr>' +
      _abz(pole ? podskazka : _runy(v, !sht ? KEGL.tablica : KEGL.meta), { posle: 30, do: 30 }) + '</w:tc></w:tr>');
  }
  const tbl = '<w:tbl><w:tblPr><w:tblW w:w="' + (sht ? _twip(120) : 4500) + '" w:type="' + (sht ? 'dxa' : 'pct') + '"/>' +
    (sht ? '<w:jc w:val="right"/>' : '') + '<w:tblCellMar><w:left w:w="57" w:type="dxa"/><w:right w:w="57" w:type="dxa"/></w:tblCellMar>' +
    (sht ? '<w:tblBorders>' + _granica(['top', 'left', 'bottom', 'right'], 6, CVET.liniya_t) + '</w:tblBorders>' : '') +
    '</w:tblPr><w:tblGrid><w:gridCol w:w="' + _twip(!sht ? 48 : 30) + '"/><w:gridCol w:w="' + _twip(!sht ? 110 : 90) + '"/></w:tblGrid>' +
    rows.join('') + '</w:tbl>';
  return tbl + RAZDELITEL;
}

function _spisok_docx(punkty, numer = false, kegl = null) {
  const out = [];
  const rpr = truthy(kegl) ? '<w:rPr><w:sz w:val="' + _kegl(kegl) + '"/></w:rPr>' : '';
  seq(punkty).forEach((x, i0) => {
    const znak = truthy(numer) ? (i0 + 1) + '.' : '–';
    if (!truthy(numer) && RX_S_METKOY.match(strAny(x))) {
      out.push(_abz(_runy(x, kegl), { posle: 40 }));
      return;
    }
    out.push('<w:p><w:pPr><w:spacing w:after="40"/><w:ind w:left="' + _twip(6) + '" w:hanging="' + _twip(5) + '"/></w:pPr>' +
      '<w:r>' + rpr + '<w:t xml:space="preserve">' + znak + '\t</w:t></w:r>' + _runy(x, kegl) + '</w:p>');
  });
  return out.join('');
}

// a + b для строк, как у Python: не строка — TypeError
function cat(a, b) {
  if (!isStr(a)) throw new PyError('TypeError', "unsupported operand type(s) for +: '" + tipName(a) + "' and '" + tipName(b) + "'");
  if (!isStr(b)) throw new PyError('TypeError', 'can only concatenate str (not "' + tipName(b) + '") to str');
  return String(a) + String(b);
}

function bloki_docx(bloki, pismo = false) {
  const out = [];
  for (const b0 of seq(bloki)) {
    const b = seq(b0);
    const k = at(b, 0);
    if (k === 'h') {
      out.push(_abz(_runy(at(b, 2), ravno(at(b, 1), 2) ? KEGL.h2 : KEGL.h3, null, true), { stil: 'Heading' + pd(N(at(b, 1)) - 1), sohr_s_sled: true }));
    } else if (k === 'p') {
      const kl = b.length > 2 ? b[2] : '';
      out.push(_abz(_runy(at(b, 1), kl === 'small' ? KEGL.meta : null, kl === 'small' || kl === 'ink2' ? CVET.vtoroy : null),
        { vyr: kl === 'centr' ? 'center' : null, posle: 120 }));
    } else if (k === 'obrashchenie') out.push(_abz(_runy(at(b, 1)), { vyr: 'center', posle: 120, do: 120 }));
    else if (k === 'ul' || k === 'ol') out.push(_spisok_docx(at(b, 1), k === 'ol', b.length > 2 && b[2] === 'melko' ? KEGL.tablica : null));
    else if (k === 'prosim') out.push(_spisok_docx(at(b, 1), true));
    else if (k === 'table') out.push(_tablica_docx(at(b, 1)));
    else if (k === 'kv' || k === 'usloviya') out.push(_kv_docx(at(b, 1)));
    else if (k === 'shtamp') out.push(_kv_docx(at(b, 1), true));
    else if (k === 'metka') {
      const znak = hasKey(METKA, at(b, 1)) ? METKA[b[1]] : null;
      out.push(_abz(_runy(znak ? znak + ' ' + strAny(at(b, 2)) : at(b, 2)), { ramka: hasKey(CVET, b[1]) ? CVET[b[1]] : CVET.akcent, posle: 120, do: 60 }));
    } else if (k === 'klyuch') out.push(_abz(_runy(at(b, 1)), { ramka: CVET.akcent, posle: 120, do: 60 }));
    else if (k === 'cifry') out.push(_kv_docx(seq(at(b, 1)).map((c) => [get(c, 'podpis', ''), req(c, 'chislo')])));
    else if (k === 'sroki') {
      const d = at(b, 1);
      const stroki = seq(req(d, 'stroki')).map((s) => [
        truthy(get(s, 'chto')) ? cat(req(s, 'kolvo'), cat(' — ', req(s, 'chto'))) : cat(req(s, 'kolvo'), ''),
        isNum(get(s, 'cena')) ? dengi(req(s, 'cena')) : strAny(get(s, 'cena', '')),
        truthy(get(s, 'gotovo')) ? data_gost(req(s, 'gotovo')) : cat('○ ', or(get(s, 'net'), 'не назван'))]);
      out.push(_tablica_docx({ shapka: ['Партия', 'Цена за штуку без НДС', 'Готовы до'], stroki, chislovye: [1] }));
      if (truthy(get(d, 'podpis'))) out.push(_abz(_runy(req(d, 'podpis'), KEGL.meta, CVET.vtoroy), { posle: 120 }));
    } else if (k === 'dopusk') {
      const d = at(b, 1);
      const niz = pyFloat(req(d, 'niz')), verh = pyFloat(req(d, 'verh')), zn = get(d, 'znakov', 3);
      const stroki = seq(req(d, 'zamery')).map((x) => {
        const [p, v] = para(x);
        return [p, chislo(pyFloat(v), zn), !(niz <= pyFloat(v) && pyFloat(v) <= verh) ? '▲ вне допуска' : 'в допуске'];
      });
      out.push(_tablica_docx({ shapka: ['Замер', strAny(get(d, 'velichina', 'Размер')) + ', ' + strAny(get(d, 'ed', 'мм')),
        'Допуск ' + strAny(get(d, 'imya', '')) + ': ' + chislo(niz, zn) + '…' + chislo(verh, zn)], stroki, chislovye: [1] }));
      if (truthy(get(d, 'podpis'))) out.push(_abz(_runy(req(d, 'podpis'), KEGL.meta, CVET.vtoroy), { posle: 120 }));
    } else if (k === 'put') {
      const sp = seq(at(b, 1));
      out.push(_tablica_docx({ shapka: sp.map((s) => req(s, 'kod')),
        stroki: [sp.map((s) => or(get(s, 'imya'), hasKey(SHAGI_8D, req(s, 'kod')) ? SHAGI_8D[s.kod] : '')),
          sp.map((s) => (truthy(get(s, 'gotovo')) ? 'сделано' : '○ впишем, когда сделают'))], chislovye: [] }));
    } else if (k === 'gde') {
      out.push(_kv_docx(seq(at(b, 1)).filter((c) => isNum(get(c, 'kolvo')))
        .map((c) => { const def = chislo(req(c, 'kolvo')); return [get(c, 'pod', ''), get(c, 'nadpis', def)]; })));
    } else if (k === 'versii') {
      for (const v of seq(at(b, 1))) {
        out.push(_abz(_runy(req(v, 'zag'), KEGL.h3, null, true), { sohr_s_sled: true, do: 120, posle: 40, ramka: truthy(get(v, 'glavnaya')) ? CVET.akcent : null }));
        for (const z of seq(get(v, 'zvenya', []))) {
          out.push(_abz(_runy('**' + strAny(get(z, 'zag', '')) + '**'), { posle: 20 }));
          if (truthy(get(z, 'za'))) out.push(_abz(_runy(cat('за: ', req(z, 'za')), KEGL.tablica), { posle: 20 }));
          if (truthy(get(z, 'protiv'))) out.push(_abz(_runy(cat('против: ', req(z, 'protiv')), KEGL.tablica), { posle: 20 }));
        }
        if (truthy(get(v, 'proverka'))) out.push(_abz(_runy(req(v, 'proverka'), KEGL.meta, CVET.vtoroy), { posle: 120 }));
      }
    } else if (k === 'planfakt') {
      out.push(_tablica_docx({ shapka: ['Позиция', 'План', 'Факт', 'Разница'], stroki: seq(req(at(b, 1), 'stroki')).map((s) => [
        strAny(req(s, 'imya')), isNum(get(s, 'plan')) ? chislo(req(s, 'plan')) : '—', chislo(or(get(s, 'fakt'), 0)),
        RX_TEG.sub('', strAny(get(s, 'raznica', '')))]) }));
    } else if (k === 'stupeni') {
      const d = at(b, 1);
      const p = oee_poteri(get(d, 'dostupnost'), get(d, 'proizvoditelnost'), get(d, 'kachestvo'));
      if (p) {
        out.push(_kv_docx([['Плановое время', '100 %'], ['Минус остановки', procent(p.stupeni[1])],
          ['Минус медленная работа', procent(p.stupeni[2])], ['Минус брак — OEE', procent(p.oee)]]));
      }
    } else if (k === 'polosy') {
      const d = at(b, 1);
      if (truthy(get(d, 'zag'))) out.push(_abz(_runy(req(d, 'zag'), null, null, true), { posle: 40, sohr_s_sled: true }));
      out.push(_tablica_docx({ shapka: seq(or(get(d, 'shapka'), ['', ''])).slice(), stroki: seq(req(d, 'stroki')).map((s0) => {
        const s = seq(s0);
        return [strAny(at(s, 0)), s.length > 3 ? strAny(s[3]) : isNum(at(s, 1)) ? chislo(s[1]) : strAny(s[1])];
      }) }));
    } else if (k === 'stolbcy') {
      for (const g of seq(req(at(b, 1), 'gruppy'))) {
        out.push(_abz(_runy(req(g, 'zag'), null, null, true), { posle: 40, sohr_s_sled: true }));
        out.push(_tablica_docx({ shapka: ['Поставщик', 'Сумма без НДС, ₽', 'Решение'], stroki: seq(req(g, 'stolbcy')).map((s) => [
          req(s, 'imya'), isNum(get(s, 'summa')) ? chislo(req(s, 'summa'), 0) : '—', get(s, 'verdikt', '')]), chislovye: [1] }));
      }
    } else if (k === 'resheniya') {
      for (const r of seq(at(b, 1))) {
        const znak = hasKey(METKA, get(r, 'vid')) ? METKA[r.vid] : null;
        out.push(_abz(_runy((znak ? znak + ' ' : '') + '**' + strAny(req(r, 'zag')) + '** ' + strAny(get(r, 'tekst', ''))), { posle: 40 }));
        if (truthy(get(r, 'sdelat'))) out.push(_abz(_runy(cat('Сделать: ', req(r, 'sdelat')), KEGL.tablica, CVET.vtoroy), { posle: 120 }));
      }
    } else if (k === 'svezhest') {
      const chasti = seq(at(b, 1)).map((x) => {
        const [v, t] = para(x);
        if (hasKey(METKA, v)) return METKA[v] + ' ' + strAny(t);
        if (!isStr(t)) throw new PyError('TypeError', 'sequence item: expected str instance, ' + tipName(t) + ' found');
        return String(t);
      });
      out.push(_abz(_runy(chasti.join('; '), KEGL.meta, CVET.vtoroy), { posle: 120 }));
    } else if (k === 'kolonki' || k === 'dva') {
      out.push(bloki_docx(at(b, 1), pismo));
      out.push(bloki_docx(at(b, 2), pismo));
    } else if (k === 'razdel') {
      out.push(_abz(_runy(at(b, 1), KEGL.h3, null, true), { sohr_s_sled: true, do: 120 }));
      out.push(bloki_docx(at(b, 2), pismo));
    } else if (k === 'html') {
      // графика модуля — только на экране
    } else if (k === 'razryv') out.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
    else throw new PyError('ValueError', 'неизвестный блок: ' + reprAny(k));
  }
  return out.join('');
}

function _telo_docx(doc) {
  const out = [];
  if (truthy(get(doc, 'chernovik'))) out.push(_abz(_runy(req(doc, 'chernovik'), KEGL.meta, CVET.vtoroy, true), { posle: 200 }));
  const pismo = get(doc, 'tip') === 'pismo';
  if (pismo && truthy(get(doc, 'blank'))) {
    const b = req(doc, 'blank');
    out.push(_abz(_runy(get(b, 'org', ''), 13, null, true), { posle: 20 }));
    if (truthy(get(b, 'org_pod'))) out.push(_abz(_runy(req(b, 'org_pod'), KEGL.meta, CVET.vtoroy), { posle: 0 }));
    out.push('<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="4" w:space="1" w:color="' + _hex(CVET.liniya) + '"/></w:pBdr>' +
      '<w:spacing w:after="240"/></w:pPr></w:p>');
    const reg = [_abz(_runy(data_gost(get(b, 'data', '')) + ' № ' + strAny(get(b, 'nomer', '')), 10), { posle: 0 })];
    if (truthy(get(b, 'na_nomer'))) reg.push(_abz(_runy('На № ' + strAny(req(b, 'na_nomer')), 10), { posle: 0 }));
    const adr = seq(get(b, 'komu', [])).map((x) => _abz(_runy(x), { posle: 0 })).join('') || _abz('');
    const bez = '<w:tcBorders>' + ['top', 'left', 'bottom', 'right'].map((s) => '<w:' + s + ' w:val="nil"/>').join('') + '</w:tcBorders>';
    out.push('<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>' +
      '<w:gridCol w:w="' + _twip(90) + '"/><w:gridCol w:w="' + _twip(80) + '"/></w:tblGrid><w:tr><w:tc><w:tcPr><w:tcW w:w="' + _twip(90) +
      '" w:type="dxa"/>' + bez + '</w:tcPr>' + reg.join('') + '</w:tc><w:tc><w:tcPr>' + bez + '</w:tcPr>' + adr + '</w:tc></w:tr></w:tbl>');
    out.push(_abz('', { posle: 200 }));
  }
  if (truthy(get(doc, 'vid'))) out.push(_abz(_runy(req(doc, 'vid'), KEGL.meta, CVET.tihiy), { posle: 40 }));
  if (truthy(get(doc, 'zagolovok'))) out.push(_abz(_runy(req(doc, 'zagolovok'), !pismo ? KEGL.h1 : 13, null, true), { stil: 'Title', posle: 120 }));
  if (truthy(get(doc, 'sut'))) out.push(_abz(_runy(req(doc, 'sut'), !pismo ? 11.5 : null), { posle: 200 }));
  if (truthy(get(doc, 'meta'))) out.push(_abz(_runy(req(doc, 'meta'), KEGL.meta, CVET.tihiy), { posle: 200 }));
  out.push(bloki_docx(get(doc, 'bloki', []), pismo));
  if (truthy(get(doc, 'podpis'))) {
    const [dolzh, fio] = para(req(doc, 'podpis'));
    out.push(_abz('', { posle: 360 }));
    out.push('<w:p><w:pPr><w:tabs><w:tab w:val="left" w:pos="' + _twip(75) + '"/><w:tab w:val="right" w:pos="' + _twip(170) + '"/></w:tabs></w:pPr>' +
      _runy(or(dolzh, '')) + '<w:r><w:tab/><w:t xml:space="preserve">____________________</w:t><w:tab/></w:r>' + _runy(or(fio, '')) + '</w:p>');
  }
  if (truthy(get(doc, 'shtamp'))) {
    out.push(_abz('', { posle: 120 }));
    out.push(_kv_docx(req(doc, 'shtamp'), true));
  }
  for (const x of seq(or(get(doc, 'podval'), []))) out.push(_abz(_runy(x, KEGL.meta, CVET.tihiy), { posle: 20 }));
  return out.join('');
}

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

function kolontitul(doc) {
  return tipograf(or(get(doc, 'kolontitul'), get(or(get(doc, 'blank'), {}), 'nomer'), get(doc, 'vid'), ''));
}

// zip как zipfile Python 3.13 для ZipInfo(имя, (2026, 1, 1, 0, 0, 0)) и writestr в BytesIO: без сжатия, без дескриптора,
// права 0o600 << 16, система — 0 на Windows и 3 на POSIX; crc32 — из razbor.cjs
let _razbor = null;
function crc32(b) {
  if (!_razbor) {
    const p = [path.join(__dirname, 'razbor.cjs'), path.join(__dirname, '..', 'razbor', 'razbor.cjs')].find((x) => fs.existsSync(x));
    if (!p) throw new Error('oformlenie.cjs: для docx нужен razbor.cjs рядом (crc32)');
    _razbor = require(p);
  }
  return _razbor.crc32(b);
}

function zapisat_zip(chasti) {
  const DOS_DATA = ((2026 - 1980) << 9) | (1 << 5) | 1, DOS_VREMYA = 0;
  const SISTEMA = process.platform === 'win32' ? 0 : 3;
  const kuski = [], katalog = [];
  let smeshchenie = 0;
  for (const [imya, tekst] of chasti) {
    const im = Buffer.from(imya, 'utf8'), dannye = Buffer.from(tekst, 'utf8');
    const flag = /^[\x00-\x7f]*$/.test(imya) ? 0 : 0x800;
    const crc = crc32(dannye);
    const lok = Buffer.alloc(30);
    lok.writeUInt32LE(0x04034b50, 0); lok.writeUInt8(20, 4); lok.writeUInt8(0, 5); lok.writeUInt16LE(flag, 6);
    lok.writeUInt16LE(0, 8); lok.writeUInt16LE(DOS_VREMYA, 10); lok.writeUInt16LE(DOS_DATA, 12); lok.writeUInt32LE(crc, 14);
    lok.writeUInt32LE(dannye.length, 18); lok.writeUInt32LE(dannye.length, 22); lok.writeUInt16LE(im.length, 26); lok.writeUInt16LE(0, 28);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt8(20, 4); cen.writeUInt8(SISTEMA, 5); cen.writeUInt8(20, 6); cen.writeUInt8(0, 7);
    cen.writeUInt16LE(flag, 8); cen.writeUInt16LE(0, 10); cen.writeUInt16LE(DOS_VREMYA, 12); cen.writeUInt16LE(DOS_DATA, 14);
    cen.writeUInt32LE(crc, 16); cen.writeUInt32LE(dannye.length, 20); cen.writeUInt32LE(dannye.length, 24); cen.writeUInt16LE(im.length, 28);
    cen.writeUInt16LE(0, 30); cen.writeUInt16LE(0, 32); cen.writeUInt16LE(0, 34); cen.writeUInt16LE(0, 36);
    cen.writeUInt32LE((0o600 << 16) >>> 0, 38); cen.writeUInt32LE(smeshchenie, 42);
    kuski.push(lok, im, dannye);
    katalog.push(cen, im);
    smeshchenie += lok.length + im.length + dannye.length;
  }
  const razmerKataloga = katalog.reduce((s, b) => s + b.length, 0);
  const konec = Buffer.alloc(22);
  konec.writeUInt32LE(0x06054b50, 0); konec.writeUInt16LE(0, 4); konec.writeUInt16LE(0, 6); konec.writeUInt16LE(chasti.length, 8);
  konec.writeUInt16LE(chasti.length, 10); konec.writeUInt32LE(razmerKataloga, 12); konec.writeUInt32LE(smeshchenie, 16); konec.writeUInt16LE(0, 20);
  return Buffer.concat(kuski.concat(katalog, [konec]));
}

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

function docx(doc) {
  // Документ → байты .docx: A4 (или альбом), поля по ГОСТ, Arial, номер страницы со второй — вверху по центру.
  // Полоса «Отправителю» и учебная строка в DOCX не идут.
  const albom = truthy(get(doc, 'albom'));
  const p = albom ? POLYA_ALBOM_MM : POLYA_MM;
  const kegl = get(doc, 'tip') === 'pismo' ? KEGL.pismo : KEGL.otchet;
  const [w, h] = albom ? [16838, 11906] : [11906, 16838];
  const sect = '<w:sectPr><w:headerReference w:type="default" r:id="rIdH"/><w:footerReference w:type="default" r:id="rIdF"/>' +
    '<w:footerReference w:type="first" r:id="rIdF1"/><w:pgSz w:w="' + w + '" w:h="' + h + '"' + (albom ? ' w:orient="landscape"' : '') +
    '/><w:pgMar w:top="' + _twip(p.verh) + '" w:right="' + _twip(p.pravo) + '" w:bottom="' + _twip(p.niz) + '" w:left="' + _twip(p.levo) +
    '" w:header="567" w:footer="567" w:gutter="0"/><w:titlePg/></w:sectPr>';
  const document = XML + '<w:document ' + NS + '><w:body>' + _telo_docx(doc) + sect + '</w:body></w:document>';
  const rp = '<w:rPr><w:color w:val="' + _hex(CVET.tihiy) + '"/><w:sz w:val="16"/></w:rPr>';
  const pole = (kod) => '<w:r>' + rp + '<w:fldChar w:fldCharType="begin"/></w:r><w:r>' + rp + '<w:instrText xml:space="preserve"> ' + kod +
    ' </w:instrText></w:r><w:r>' + rp + '<w:fldChar w:fldCharType="separate"/></w:r><w:r>' + rp + '<w:t>1</w:t></w:r><w:r>' + rp +
    '<w:fldChar w:fldCharType="end"/></w:r>';
  const header = XML + '<w:hdr ' + NS + '><w:p><w:pPr><w:jc w:val="center"/><w:rPr><w:sz w:val="18"/></w:rPr></w:pPr>' + pole('PAGE') + '</w:p></w:hdr>';
  const footer = XML + '<w:ftr ' + NS + '><w:p><w:pPr><w:tabs><w:tab w:val="right" w:pos="' + _twip(170) + '"/></w:tabs></w:pPr>' +
    _runy(kolontitul(doc), KEGL.meta, CVET.tihiy) + '<w:r><w:rPr><w:color w:val="' + _hex(CVET.tihiy) + '"/><w:sz w:val="16"/></w:rPr><w:tab/>' +
    '<w:t xml:space="preserve">лист </w:t></w:r>' + pole('PAGE') + '<w:r><w:rPr><w:color w:val="' + _hex(CVET.tihiy) + '"/><w:sz w:val="16"/></w:rPr>' +
    '<w:t xml:space="preserve"> из </w:t></w:r>' + pole('NUMPAGES') + '</w:p></w:ftr>';
  const f = SHRIFT_DOCX;
  const styles = XML + '<w:styles ' + NS + '><w:docDefaults><w:rPrDefault><w:rPr>' +
    '<w:rFonts w:ascii="' + f + '" w:hAnsi="' + f + '" w:cs="' + f + '" w:eastAsia="' + f + '"/><w:color w:val="' + _hex(CVET.chernila) +
    '"/><w:sz w:val="' + _kegl(kegl) + '"/><w:szCs w:val="' + _kegl(kegl) + '"/><w:lang w:val="ru-RU"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr>' +
    '<w:spacing w:after="0" w:line="' + (kegl >= 12 ? 300 : 288) + '" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>' +
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/>' +
    '<w:qFormat/><w:pPr><w:keepNext/></w:pPr><w:rPr><w:b/><w:sz w:val="' + _kegl(KEGL.h1) + '"/></w:rPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/>' +
    '<w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="280" w:after="80"/><w:outlineLvl w:val="0"/></w:pPr>' +
    '<w:rPr><w:b/><w:sz w:val="' + _kegl(KEGL.h2) + '"/></w:rPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/>' +
    '<w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="200" w:after="60"/><w:outlineLvl w:val="1"/></w:pPr>' +
    '<w:rPr><w:b/><w:sz w:val="' + _kegl(KEGL.h3) + '"/></w:rPr></w:style></w:styles>';
  const settings = XML + '<w:settings ' + NS + '><w:defaultTabStop w:val="709"/><w:characterSpacingControl w:val="doNotCompress"/></w:settings>';
  const tipy = XML + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ' +
    'ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
    '<Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>' +
    '<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>' +
    '<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>' +
    '<Override PartName="/word/footer2.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>' +
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>';
  const rels = XML + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" ' +
    'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" ' +
    'Target="docProps/core.xml"/></Relationships>';
  const drels = XML + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdS" ' +
    'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rIdT" ' +
    'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/><Relationship Id="rIdH" ' +
    'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/><Relationship ' +
    'Id="rIdF" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>' +
    '<Relationship Id="rIdF1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer2.xml"/>' +
    '</Relationships>';
  const core = XML + '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ' +
    'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
    '<dc:title>' + _x(tipograf(or(get(doc, 'zagolovok'), ''))) + '</dc:title><dc:language>ru-RU</dc:language></cp:coreProperties>';
  return zapisat_zip([['[Content_Types].xml', tipy], ['_rels/.rels', rels], ['word/_rels/document.xml.rels', drels],
    ['word/document.xml', document], ['word/styles.xml', styles], ['word/settings.xml', settings], ['word/header1.xml', header],
    ['word/footer1.xml', footer], ['word/footer2.xml', footer], ['docProps/core.xml', core]]);
}

Object.assign(E, {
  unescape, _x, _twip, _kegl, _hex, CVET_METKI, _runy, _abz, RAZDELITEL, _granica, _tablica_docx, _kv_docx, _spisok_docx, bloki_docx,
  _telo_docx, NS, kolontitul, docx,
});

// ---------- PDF и снимок страницы — печатью установленного браузера ----------

E.BRAUZERY = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
];
const NET_BRAUZERA = 'нет браузера Edge или Chrome';
const oshibkaOs = (e) => e && typeof e === 'object' && typeof e.code === 'string' && !(e instanceof PyError);

function brauzery() {
  // Все установленные браузеры для печати — по порядку BRAUZERY, затем найденные по имени; без повторов.
  if (process.env.GM_BEZ_BRAUZERA) return [];
  const naydeno = seq(E.BRAUZERY).filter((p) => ospath.isfile(p));
  for (const imya of ['msedge', 'google-chrome', 'chromium', 'chromium-browser', 'chrome']) naydeno.push(ospath.which(imya));
  const vse = [], bylo = new Set();
  for (const p of naydeno) {
    const k = p && ospath.normcase(ospath.realpath(p));
    if (k && !bylo.has(k)) {
      bylo.add(k);
      vse.push(p);
    }
  }
  return vse;
}

function brauzer() {
  // Первый из установленных браузеров или null. Печать пробует все по очереди — brauzery().
  const b = E.brauzery();
  return b.length ? b[0] : null;
}

function imya_brauzera(put) {
  // Имя браузера для человека — по имени его программы.
  const n = ospath.basename(put).toLowerCase();
  for (const [klyuch, imya] of [['edge', 'Edge'], ['chromium', 'Chromium'], ['chrome', 'Chrome']]) if (n.includes(klyuch)) return imya;
  return 'браузер';
}

const BEZOPASNO = /^[A-Za-z0-9_.~\-/:]$/;
function quote(s) {
  // urllib.parse.quote(s, safe='/:')
  let out = '';
  for (const ch of s) {
    if (BEZOPASNO.test(ch)) { out += ch; continue; }
    for (const b of Buffer.from(ch, 'utf8')) out += '%' + b.toString(16).toUpperCase().padStart(2, '0');
  }
  return out;
}

function _uri(put) {
  // Адрес файла для браузера: путь кодируется — «#», «%», «?» в имени папки иначе обрезают адрес.
  return 'file:///' + quote(S.lstrip(zamenit(ospath.abspath(put), ospath.SEP, '/'), '/'));
}

E.ZHDAT_BRAUZER = 120;  // секунд на одну печать; дольше — браузер снимается вместе с дочерними процессами

const PNG_KONEC = Buffer.from([0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);

function _tselyy(put) {
  // Файл записан до конца: PDF кончается меткой %%EOF, PNG — блоком IEND. Код выхода браузера не в счёт.
  let hvost;
  try {
    const razmer = fs.statSync(put).size;
    if (razmer < 1000) return false;
    const fd = fs.openSync(put, 'r');
    try {
      const n = razmer - Math.max(0, razmer - 1024);
      hvost = Buffer.alloc(n);
      fs.readSync(fd, hvost, 0, n, Math.max(0, razmer - 1024));
    } finally { fs.closeSync(fd); }
  } catch (e) {
    if (oshibkaOs(e)) return false;
    throw e;
  }
  const rasshirenie = path.extname(put).toLowerCase();
  if (rasshirenie === '.pdf') return hvost.includes(Buffer.from('%%EOF'));
  if (rasshirenie === '.png') return hvost.length >= 8 && hvost.subarray(hvost.length - 8).equals(PNG_KONEC);
  return true;
}

// subprocess.list2cmdline Python: так CreateProcess получает строку команды
function list2cmdline(argi) {
  const out = [];
  for (const arg of argi) {
    let bs = '';
    let s = out.length ? ' ' : '';
    const kav = arg.includes(' ') || arg.includes('\t') || !arg;
    if (kav) s += '"';
    for (const c of arg) {
      if (c === '\\') bs += c;
      else if (c === '"') { s += '\\'.repeat(bs.length * 2) + '\\"'; bs = ''; } else { s += bs + c; bs = ''; }
    }
    s += bs;
    if (kav) s += bs + '"';
    out.push(s);
  }
  return out.join('');
}

// Сторож: отдельный процесс Node запускает браузер, ждёт срок, зависшего снимает деревом (Windows — taskkill /T /F,
// POSIX — вся группа процессов: браузер стартует в своей сессии, как start_new_session у Python). Выход сторожа:
// 0 — браузер вышел сам, 2 — не ответил в срок и снят, 3 — не запустился (OSError у Python).
const STOROZH = `
const cp = require('child_process');
const o = JSON.parse(process.argv[1]);
let ch, konec = false;
const vyhod = (k) => { if (!konec) { konec = true; process.exit(k); } };
try {
  ch = cp.spawn(o.komanda, o.argi, { stdio: 'ignore', detached: o.posix, windowsHide: true, windowsVerbatimArguments: o.doslovno });
} catch (e) { vyhod(3); }
ch.on('error', () => vyhod(3));
const t = setTimeout(() => {
  try {
    if (process.platform === 'win32') cp.spawnSync('taskkill', ['/T', '/F', '/PID', String(ch.pid)], { stdio: 'ignore', timeout: 30000, windowsHide: true });
    else process.kill(-ch.pid, 'SIGKILL');
  } catch (e) { /* уже вышел */ }
  try { ch.kill('SIGKILL'); } catch (e) { /* уже вышел */ }
  vyhod(2);
}, o.srok);
ch.on('exit', () => { clearTimeout(t); vyhod(0); });
`;

function zapustitBrauzer(b, argi) {
  // → 0 | 2 | 3, как выход сторожа. На Windows .cmd и .bat идут через cmd.exe — так их запускает CreateProcess у Python.
  let komanda = b, a = argi, doslovno = false;
  if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(b)) {
    if (!ospath.isfile(b)) return 3;
    komanda = process.env.ComSpec || 'cmd.exe';
    a = ['/d', '/s', '/c', '"' + list2cmdline([b].concat(argi)) + '"'];
    doslovno = true;
  }
  const srok = Math.max(0, N(E.ZHDAT_BRAUZER) * 1000);
  const r = cp.spawnSync(process.execPath, ['-e', STOROZH, JSON.stringify({ komanda, argi: a, srok, posix: process.platform !== 'win32', doslovno })],
    { stdio: 'ignore', windowsHide: true, timeout: srok + 60000 });
  if (r.error) throw r.error;
  return r.status === 2 || r.status === 3 ? r.status : 0;
}

function _ubrat_staryy(put) {
  // Прежний файл убрать перед печатью: '' — убран или его не было, иначе причина словами.
  try {
    if (fs.existsSync(put)) fs.unlinkSync(put);
    return '';
  } catch (e) {
    if (!oshibkaOs(e)) throw e;
    return 'прежний файл «' + ospath.basename(put) + '» открыт в другой программе — закройте его и повторите';
  }
}

function _zapusk(argi, rezultat, chto) {
  // Печать браузером: пробует установленные по очереди, пока один не запишет файл целиком. '' — готово, иначе
  // причина словами — без текста ошибки на английском и без служебных папок.
  const spisok = seq(E.brauzery());
  if (!spisok.length) return NET_BRAUZERA;
  const neudachi = [];
  for (const b of spisok) {
    _ubrat_staryy(rezultat);              // обрывок от прежнего браузера не должен сойти за готовый файл
    const profil = fs.mkdtempSync(path.join(os.tmpdir(), 'oformlenie-'));
    try {
      const kod = zapustitBrauzer(b, ['--headless=new', '--disable-gpu', '--no-first-run', '--user-data-dir=' + profil].concat(argi));
      if (kod === 2) neudachi.push(imya_brauzera(b) + ' не ответил за 2 минуты');
      else if (kod === 3) neudachi.push(imya_brauzera(b) + ' не запустился');
      else if (_tselyy(rezultat)) return '';
      else neudachi.push(imya_brauzera(b) + ' закрылся, не записав файл');
    } finally {
      try { fs.rmSync(profil, { recursive: true, force: true }); } catch (e) { /* ignore_errors=True */ }
    }
  }
  _ubrat_staryy(rezultat);                // битый обрывок в «Документах» хуже, чем честное «нет»
  return (spisok.length > 1 ? 'ни один браузер' : 'браузер') + ' не ' + (chto === 'PDF' ? 'напечатал' : 'сделал') + ' ' + chto + ': ' +
    neudachi.join('; ');
}

const PODSKAZKA_PDF = '. HTML готов — откройте его в браузере и сохраните в PDF через «Печать»';

function pdf(put_html, put_pdf, podskazka = PODSKAZKA_PDF) {
  // PDF печатью браузера: '' — готово, иначе причина словами. Колонтитулы — из @page документа.
  const zanyat = _ubrat_staryy(put_pdf);
  if (zanyat) return zanyat;
  let beda = _zapusk(['--no-pdf-header-footer', '--print-to-pdf=' + ospath.abspath(put_pdf), _uri(put_html)], put_pdf, 'PDF');
  if (beda && beda !== NET_BRAUZERA) beda = cat(beda, podskazka);
  return beda;
}

function snimok(put_html, put_png, shirina = 1280, vysota = 2000) {
  // Снимок страницы в PNG (для проверки глазами): '' — готово, иначе причина.
  const zanyat = _ubrat_staryy(put_png);
  if (zanyat) return zanyat;
  return _zapusk(['--hide-scrollbars', '--window-size=' + pd(shirina) + ',' + pd(vysota), '--screenshot=' + ospath.abspath(put_png),
    _uri(put_html)], put_png, 'снимок');
}

function papka_dokumentov(koren, vid) {
  // Видимая папка выпущенных документов: <рабочая папка>/Документы/<вид> (вид — «КП», «Качество», …).
  return ospath.join(koren, PAPKA_DOKUMENTOV, vid);
}

const RX_NE_V_IMENI = re.compile(String.raw`[\\/:*?"<>|\s]+`);

function imya_fayla(s) {
  // Номер документа → имя файла: без знаков, которые не любят Windows и macOS.
  return S.strip(RX_NE_V_IMENI.sub('-', tipograf(strAny(s))), '-.') || 'документ';
}

// x in formaty: у строки — подстрока, у списка — элемент
const vSpiske = (x, sp) => (isStr(sp) ? String(sp).includes(x) : seq(sp).some((y) => y === x));

function vypustit(doc, papka, imya, formaty = ['html', 'pdf']) {
  // Пишет документ в папку: html всегда (из него печатается PDF), pdf и docx — по списку.
  // Возвращает [[формат, путь]], [[формат, причина]] — то, что не вышло, с причиной словами.
  fs.mkdirSync(papka, { recursive: true });
  if (!ospath.isdir(papka)) {
    const e = new Error('EEXIST: file already exists, mkdir ' + JSON.stringify(papka));
    e.code = 'EEXIST'; e.syscall = 'mkdir';
    throw e;
  }
  const gotovo = [], net = [];
  const ph = ospath.join(papka, cat(imya, '.html'));
  let beda = _zapisat(ph, Buffer.from(html(doc), 'utf8'));
  if (beda) return [[], ['html'].concat(seq(formaty).filter((x) => x !== 'html')).map((f) => [f, beda])];
  gotovo.push(['html', ph]);
  if (vSpiske('pdf', formaty)) {
    const pp = ospath.join(papka, imya + '.pdf');
    beda = pdf(ph, pp);
    (beda ? net : gotovo).push(['pdf', beda || pp]);
  }
  if (vSpiske('docx', formaty)) {
    const pdx = ospath.join(papka, imya + '.docx');
    beda = _zapisat(pdx, docx(doc));
    (beda ? net : gotovo).push(['docx', beda || pdx]);
  }
  return [gotovo, net];
}

function _zapisat(put, bayty) {
  // Файл документа целиком: '' — записан, иначе причина словами (открыт в Word — «закройте его и повторите»).
  try {
    fs.writeFileSync(put, bayty);
    return '';
  } catch (e) {
    if (!oshibkaOs(e)) throw e;
    return 'файл «' + ospath.basename(put) + '» открыт в другой программе или недоступен для записи — закройте его и повторите';
  }
}

function itog_vypuska(gotovo, net) {
  // Строка человеку: какие форматы вышли и почему какого нет — без путей.
  let s = seq(gotovo).map((x) => strAny(at(x, 0)).toUpperCase()).join(', ');
  if (truthy(net)) s += '; ' + seq(net).map((x) => { const [f, p] = para(x); return strAny(f).toUpperCase() + ' не собран: ' + strAny(p); }).join('; ');
  return s;
}

Object.assign(E, {
  NET_BRAUZERA, brauzery, brauzer, imya_brauzera, _uri, _tselyy, _ubrat_staryy, _zapusk, PODSKAZKA_PDF, pdf, snimok, papka_dokumentov,
  imya_fayla, vypustit, _zapisat, itog_vypuska,
});
