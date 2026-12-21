'use strict';
// Разбор входа на JS — перенос razbor.py (эталон — он, рядом). Одно правило набора для чисел, дат и таблиц;
// описание правил — в шапке razbor.py, здесь не повторяется. Node 18+, CommonJS, без пакетов.
//
// Отказ — исключение Otkaz (наследник PyError с pyType 'ValueError'): .prichina — фраза для человека, .stroka — что
// пришло. Те же имена функций, те же фразы, тот же итог, что у Python. Отличия от Python, которые остаются:
// - Nahodka.nachalo/konec — позиции в единицах UTF-16 (строки JS): ими режут ту же строку JS. У Python — кодовые
//   точки; для текста без символов вне BMP это одно и то же.
// - Числа — number JS: float и int Python не различаются (chislo всегда «float»).
// - Moment, Nahodka — объекты с полями и обходом [...x] в порядке полей кортежа Python.
// - znaki_stolbcov → Map {номер столбца → ',' | '.' | null} (у Python — dict, .get(j) тот же).
// - Пределы PREDEL_* читаются из module.exports в момент вызова: их можно сменить, как r.PREDEL_XML = … в Python.
// - zipfile и xml.etree в Node нет — здесь свои: ZipFile (чтение: каталог, zip64, CRC, фразы ошибок zipfile) и
//   разбор XML с фразами expat. xml_iz_arhiva(z, …) берёт z из _otkryt_zip(), возвращает Element (tag, attrib,
//   text, tail, children; get, items, iter). Чего нет: сжатие bzip2/lzma (Python читает), DTD внутри XML в UTF-16
//   (Python разбирает), кодировки XML кроме UTF-8, UTF-16, US-ASCII, ISO-8859-1 и Windows-1251.
// - Текст ошибки ОС («не открывается: …») — по коду Node текстом C-библиотеки, как у Python на POSIX; у Python на
//   Windows os.stat несуществующего файла даёт системную фразу на языке Windows.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

// sovm: в исходниках — co-cpo/backlog/js/sovm/, в пакете — backlog/tools/sovm/ (кладёт сборка) или рядом (sovm/).
// Копии razbor лежат в модулях на разной глубине, поэтому ищем вверх от своей папки.
function najtiSovm() {
  let d = __dirname;
  for (;;) {
    for (const k of [['sovm'], ['backlog', 'tools', 'sovm'], ['js', 'sovm'], ['tools', 'sovm']]) {
      const p = path.join(d, ...k, 'sovm.cjs');
      if (fs.existsSync(p)) return p;
    }
    const v = path.dirname(d);
    if (v === d) throw new Error('razbor.cjs: не найден модуль совместимости sovm (sovm/sovm.cjs)');
    d = v;
  }
}
const sovm = require(najtiSovm());
const { PyError, PyFloat, floatRepr, pyStr, pyPercent, pyRound, re, str, dt } = sovm;
const { PyDate, PyDateTime, PyTimedelta, PyTimezone, PyZoneInfo } = dt;

const E = module.exports;

E.PREDEL_XML = 64 * 1024 * 1024;
E.PREDEL_KNIGI = 256 * 1024 * 1024;
E.PREDEL_FAYLA = 64 * 1024 * 1024;
E.PREDEL_STOLBCOV = 16384;           // столбцов в листе Excel: A…XFD
E.PREDEL_YACHEEK = 10 * 1000 * 1000; // ячеек в книге, считая пустые внутри строк

const PROBELY = '\u00a0\u202f\u2009\u2007\u2002\u2003\u2004\u2005\u2006\u2008\u200a'; // неразрывный, узкий, тонкий…
const MINUSY = '-\u2212\u2013\u2012\ufe63\uff0d'; // дефис-минус, минус, короткое тире, цифровое тире, малый и широкий минус
const TIRE = '\u2014'; // длинное тире
const PROCHERKI = ['', '-', '\u2212', '\u2013', TIRE, '\u2012'];
const _PROBEL_RX = re.compile('[' + PROBELY + '\t]');
const _TELO = re.compile(String.raw`^\d[\d., ]*$`);
const _EXP = re.compile(String.raw`^\d+(?:\.\d+)?[eE][+-]?\d+$`);
const _RAZRYADY_PROBEL = re.compile(String.raw`^\d{1,3}(?: \d{3})+(?:[.,]\d+)?$`);
const _CHISLO_V_NACHALE = re.compile(String.raw`^(\(?[` + re.escape(MINUSY) + TIRE + String.raw`+]?\s?\d(?:[\d., ]*\d)?\)?)(.*)$`, re.S);
const _PROBELY_SERIYA = re.compile(' +');

class Otkaz extends PyError {
  constructor(prichina, stroka = null) {
    super('ValueError', prichina);
    this.name = 'Otkaz';
    this.prichina = prichina;
    this.stroka = stroka === undefined ? null : stroka;
  }
}

// ---------------------------------------------------------------- как у Python: строки, цифры, float()

const cps = (s) => Array.from(s);                 // кодовые точки: len(), s[0], s[-1] Python
const dlina = (s) => cps(s).length;
const pervyy = (s) => (s ? String.fromCodePoint(s.codePointAt(0)) : '');
function posledniy(s) { const a = cps(s); return a.length ? a[a.length - 1] : ''; }
const vNabore = (ch, nabor) => ch !== '' && nabor.includes(ch);

// Цифра Юникода (Nd) → ASCII: цифры идут подряд десятками от нуля, поэтому значение — шаг от начала серии.
const RX_ND = /^\p{Nd}$/u;
function cifraAscii(ch) {
  const c = ch.codePointAt(0);
  if (c >= 0x30 && c <= 0x39) return ch;
  let n = c;
  while (n > 0 && RX_ND.test(String.fromCodePoint(n - 1))) n--;
  return String((c - n) % 10);
}
function ascii(s) {
  let out = '';
  for (const ch of s) out += RX_ND.test(ch) ? cifraAscii(ch) : ch;
  return out;
}

// int(s) для строки из цифр Юникода
const pyInt = (s) => Number(ascii(s));

// float(s) как у Python: пробелы по краям, знак, цифры с «_», «.5», «5.», показатель, inf/infinity/nan
const RX_FLOAT = /^[+-]?(?:(?:\d(?:_?\d)*)(?:\.(?:\d(?:_?\d)*)?)?|\.\d(?:_?\d)*)(?:[eE][+-]?\d(?:_?\d)*)?$/;
const RX_FLOAT_NE = /^([+-]?)(inf|infinity|nan)$/i;
function pyFloat(v) {
  if (v === null || v === undefined) throw new PyError('TypeError', "float() argument must be a string or a real number, not 'NoneType'");
  if (v instanceof PyFloat) return v.v;
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  const s = String(v);
  const t = ascii(str.strip(s));
  if (RX_FLOAT.test(t)) return Number(t.replace(/_/g, ''));
  const m = RX_FLOAT_NE.exec(t);
  if (m) return m[2].toLowerCase() === 'nan' ? NaN : (m[1] === '-' ? -Infinity : Infinity);
  throw new PyError('ValueError', 'could not convert string to float: ' + sovm.pyRepr(s));
}

// repr(bytes) Python: b'…' с экранированием; кавычки — двойные, если внутри есть ' и нет "
function bytesRepr(b) {
  const est = (c) => b.includes(c);
  const q = est(0x27) && !est(0x22) ? '"' : "'";
  let out = 'b' + q;
  for (const c of b) {
    if (c === 0x5c) out += '\\\\';
    else if (c === q.charCodeAt(0)) out += '\\' + q;
    else if (c === 0x09) out += '\\t';
    else if (c === 0x0a) out += '\\n';
    else if (c === 0x0d) out += '\\r';
    else if (c < 0x20 || c >= 0x7f) out += '\\x' + c.toString(16).padStart(2, '0');
    else out += String.fromCharCode(c);
  }
  return out + q;
}

const jeSlovar = (v) => v instanceof Map || (v !== null && typeof v === 'object' && !Array.isArray(v)
  && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null));

// repr(x) Python для элемента списка или словаря: строка — в кавычках, вложенные — так же вглубь
function pyR(v) {
  if (typeof v === 'string') return sovm.pyRepr(v);
  if (v instanceof PyDate && !(v instanceof PyDateTime)) return 'datetime.date(' + v.year + ', ' + v.month + ', ' + v.day + ')';
  return pyS(v);
}

// str(x) Python для значений, которые попадают во фразы: список, словарь и bytes — их repr, как у Python
function pyS(v) {
  if (v instanceof Uint8Array) return bytesRepr(v);                 // Buffer — тоже Uint8Array
  if (Array.isArray(v)) return '[' + v.map(pyR).join(', ') + ']';
  if (jeSlovar(v)) {
    const pary = v instanceof Map ? [...v] : sovm.json.orderedKeys(v).map((k) => [k, v[k]]);
    return '{' + pary.map(([k, x]) => pyR(k) + ': ' + pyR(x)).join(', ') + '}';
  }
  return pyStr(v);
}

const jeChislo = (s) => typeof s === 'number' || s instanceof PyFloat;

// bool(v) Python для значений, которые сюда приходят
function pyBool(v) {
  if (v === null || v === undefined || v === false || v === '') return false;
  if (jeChislo(v)) return Number(v) !== 0;
  if (Array.isArray(v) || v instanceof Uint8Array) return v.length > 0;
  return true;
}

// ---------------------------------------------------------------- числа

function _probely(s) {
  return _PROBEL_RX.sub(' ', s);
}

function _ne_chislo(isk) {
  if (re.match(String.raw`^\d{1,2}[./]\d{1,2}[./]\d{2,4}$`, isk)) return '«' + isk + '» — дата, а не число';
  return '«' + isk + '» — не число';
}

function _razryady(s, razd) {
  const chasti = s.split(razd);
  const p = chasti[0];
  const n = dlina(p);
  return (1 <= n && n <= 3 && str.isdigit(p) && !(n > 1 && pervyy(p) === '0')
    && chasti.slice(1).every((c) => dlina(c) === 3 && str.isdigit(c)));
}

function _protivorechie(isk, d) {
  return new Otkaz('«' + isk + '»: в этом столбце дробь пишут ' + (d === ',' ? 'запятой' : 'точкой')
    + ', а здесь знаки стоят иначе — какое число, не угадываю; уточните у человека', isk);
}

function _dvusmyslenno(isk, cel, drob) {
  const tys = cel + drob;
  const dr = cel + ',' + drob;
  return new Otkaz('«' + isk + '» — двусмысленно: ' + tys + ' или ' + dr + '? Точкой и запятой пишут и дробь, и разряды — '
    + 'не угадываю. Уточните у человека или запишите без разделителя разрядов', isk);
}

const schet = (s, ch) => s.split(ch).length - 1;

function _bez_znaka(t, isk, d) {
  if (t.includes(' ')) {
    if (!_RAZRYADY_PROBEL.match(t)) {
      throw new Otkaz('«' + isk + '»: пробел внутри числа делит только разряды по три цифры («1 234 567») — какое здесь '
        + 'число, не угадываю', isk);
    }
    const znak = t.includes(',') ? ',' : (t.includes('.') ? '.' : null);
    if (d && znak && znak !== d) throw _protivorechie(isk, d);
    return pyFloat(t.split(' ').join('').split(',').join('.'));
  }
  const zap = schet(t, ','), toch = schet(t, '.');
  if (!zap && !toch) return pyFloat(t);
  if (zap && toch) {
    const dr = t.lastIndexOf(',') > t.lastIndexOf('.') ? ',' : '.';
    const tys = dr === ',' ? '.' : ',';
    if (schet(t, dr) !== 1) throw new Otkaz(_ne_chislo(isk), isk);
    const [cel, drob] = t.split(dr);
    if (!drob || !_razryady(cel, tys)) throw new Otkaz(_ne_chislo(isk), isk);
    if (d && d !== dr) throw _protivorechie(isk, d);
    return pyFloat(cel.split(tys).join('') + '.' + drob);
  }
  const znak = zap ? ',' : '.';
  if ((zap || toch) > 1) {
    if (!_razryady(t, znak)) throw new Otkaz(_ne_chislo(isk), isk);
    if (d === znak) throw _protivorechie(isk, d);
    return pyFloat(t.split(znak).join(''));
  }
  const [cel, drob] = t.split(znak);
  if (!cel || !drob) throw new Otkaz(_ne_chislo(isk), isk);
  if (d) {
    if (znak === d) return pyFloat(cel + '.' + drob);
    if (_razryady(t, znak)) return pyFloat(cel + drob);
    throw _protivorechie(isk, d);
  }
  if (dlina(drob) !== 3 || dlina(cel) > 3 || cel.startsWith('0')) return pyFloat(cel + '.' + drob);
  throw _dvusmyslenno(isk, cel, drob);
}

const _HVOST = re.compile(String.raw`^[\d., ]*\d\s*(\D.*)$`);
const _EST_CIFRA = re.compile(String.raw`\d`);
const _EDINICA = re.compile(String.raw`[^\W\d_]|[%‰°₽$€¥]`);

function _isk(s) {
  return str.strip(_PROBELY_SERIYA.sub(' ', _probely(pyS(s))));
}

function chislo(s, desyatichnaya = null) {
  if (s === null || s === undefined) return null;
  if (typeof s === 'boolean') throw new Otkaz('«' + pyStr(s) + '» — да или нет, а не число', s);
  if (jeChislo(s)) {
    const v = Number(s);
    if (!Number.isFinite(v)) throw new Otkaz('«' + floatRepr(v) + '» — не число', s);
    return v;
  }
  if (desyatichnaya === undefined) desyatichnaya = null;
  if (![null, ',', '.'].includes(desyatichnaya)) throw new PyError('ValueError', 'desyatichnaya: «,», «.» или None');
  const isk = _isk(s);
  if (PROCHERKI.includes(isk)) return null;
  let t = isk, minus = false;
  const t0 = pervyy(t);
  if (t.startsWith('(') && t.endsWith(')')) {
    t = str.strip(t.slice(1, -1));
    if (t && vNabore(pervyy(t), MINUSY + TIRE + '+')) {
      throw new Otkaz('«' + isk + '» — минус и скобки сразу: какое число имелось в виду, не угадываю', isk);
    }
    minus = true;
  } else if (t0 === TIRE && dlina(t) > 1) {
    throw new Otkaz('«' + isk + '»: длинное тире перед числом — это минус или прочерк? Не угадываю: запишите минус знаком «-»', isk);
  } else if (vNabore(t0, MINUSY) || t0 === '+') {
    minus = t0 !== '+';
    t = str.lstrip(t.slice(t0.length));
  }
  if (!t) throw new Otkaz(_ne_chislo(isk), isk);
  let v;
  if (_EXP.match(t)) {
    v = pyFloat(t);
  } else if (_TELO.match(t) && str.isdigit(posledniy(t))) {
    v = _bez_znaka(t, isk, desyatichnaya);
  } else {
    const hvost = _HVOST.match(t);
    if (hvost && !_EST_CIFRA.search(hvost.group(1)) && _EDINICA.search(hvost.group(1))) {
      throw new Otkaz('«' + isk + '» — число с единицей «' + str.strip(hvost.group(1)) + '»; здесь нужно число без единицы', isk);
    }
    throw new Otkaz(_ne_chislo(isk), isk);
  }
  if (!Number.isFinite(v)) throw new Otkaz(_ne_chislo(isk), isk);
  return minus ? -v : v;
}

function chislo_ili_net(s, desyatichnaya = null) {
  try {
    return [chislo(s, desyatichnaya), ''];
  } catch (e) {
    if (e instanceof Otkaz) return [null, e.prichina];
    throw e;
  }
}

function chislo_i_edinica(s, desyatichnaya = null) {
  if (s === null || s === undefined || jeChislo(s) || typeof s === 'boolean') return [chislo(s), ''];
  const isk = _isk(s);
  if (PROCHERKI.includes(isk)) return [null, ''];
  if (_EXP.match(isk)) return [pyFloat(isk), ''];
  const m = _CHISLO_V_NACHALE.match(isk);
  if (!m) throw new Otkaz(_ne_chislo(isk), isk);
  const edinica = str.strip(m.group(2));
  if (edinica && vNabore(pervyy(edinica), MINUSY + TIRE)) {
    throw new Otkaz('«' + isk + '»: минус после числа — так пишут отрицательное в некоторых учётных системах; не угадываю, '
      + 'запишите минус перед числом', isk);
  }
  if (_EST_CIFRA.search(edinica)) throw new Otkaz('в «' + isk + '» больше одного числа — какое из них значение, не угадываю', isk);
  return [chislo(m.group(1), desyatichnaya), edinica];
}

const _PROC = re.compile('^проц');

function procent(s, desyatichnaya = null) {
  const [v, ed] = chislo_i_edinica(s, desyatichnaya);
  if (!['', '%', '％'].includes(ed) && !_PROC.match(ed.toLowerCase())) {
    throw new Otkaz('«' + str.strip(pyS(s)) + '» — не процент: единица «' + ed + '»', s);
  }
  return v;
}

function chteniya(s) {
  try {
    const v = chislo(s);
    return v === null ? [] : [v];
  } catch (e) {
    if (!(e instanceof Otkaz)) throw e;
    const out = [];
    for (const d of [',', '.']) {
      let x;
      try {
        x = chislo(s, d);
      } catch (e2) {
        if (e2 instanceof Otkaz) continue;
        throw e2;
      }
      if (x !== null && !out.some((y) => y === x)) out.push(x);
    }
    return out;
  }
}

const _ZNAKI = re.escape(MINUSY) + TIRE;
const _POHOZHE = re.compile(String.raw`^[(` + _ZNAKI + String.raw`+]?\s?[\d., ]+\)?\s*[%` + _ZNAKI + ']?$');

function pohozhe_na_chislo(s) {
  const t = str.strip(_PROBELY_SERIYA.sub(' ', _probely(pyS(pyBool(s) ? s : ''))));
  return !!_EST_CIFRA.search(t) && !!_POHOZHE.match(t);
}

function _golos(v) {
  if (typeof v !== 'string') return null;
  const t = str.strip(str.lstrip(str.strip(str.strip(_PROBELY_SERIYA.sub(' ', _probely(v))), '()'), MINUSY + '+'));
  if (!t || !_TELO.match(t) || !str.isdigit(posledniy(t))) return null;
  const zap = schet(t, ','), toch = schet(t, '.');
  if (t.includes(' ')) return ((zap + toch) === 1 && _RAZRYADY_PROBEL.match(t)) ? (zap ? ',' : '.') : null;
  if (zap && toch) {
    const dr = t.lastIndexOf(',') > t.lastIndexOf('.') ? ',' : '.';
    const cel = t.slice(0, t.lastIndexOf(dr));
    return schet(t, dr) === 1 && _razryady(cel, dr === ',' ? '.' : ',') ? dr : null;
  }
  if (zap > 1 || toch > 1) return _razryady(t, zap ? ',' : '.') ? (zap ? '.' : ',') : null;
  if (zap || toch) {
    const [cel, drob] = t.split(zap ? ',' : '.');
    if (cel && drob && (dlina(drob) !== 3 || dlina(cel) > 3 || cel.startsWith('0'))) return zap ? ',' : '.';
  }
  return null;
}

// множество голосов в порядке появления (у Python set из одного элемента — тот же ответ)
function golosa(znacheniya) {
  const g = new Set();
  for (const v of znacheniya) { const x = _golos(v); if (x) g.add(x); }
  return g;
}

function desyatichnaya_znak(znacheniya) {
  const g = golosa(znacheniya);
  return g.size === 1 ? [...g][0] : null;
}

function znak_fayla(stroki, razdelitel_ = null) {
  const g = golosa([].concat(...stroki.map((r) => Array.from(r))));
  if (g.size === 1) return [...g][0];
  if (!g.size && razdelitel_ === ';') return ',';
  return null;
}

function znaki_stolbcov(stroki, razdelitel_ = null) {
  const fayl = znak_fayla(stroki, razdelitel_);
  const shirina = stroki.reduce((m, r) => Math.max(m, r.length), 0);
  const out = new Map();
  for (let j = 0; j < shirina; j++) {
    const g = golosa(stroki.filter((r) => j < r.length).map((r) => r[j]));
    out.set(j, g.size === 1 ? [...g][0] : (!g.size ? fayl : null));
  }
  return out;
}

class Nahodka {
  constructor(nachalo, konec, tekst, znachenie, otkaz) {
    this.nachalo = nachalo; this.konec = konec; this.tekst = tekst; this.znachenie = znachenie; this.otkaz = otkaz;
    Object.freeze(this);
  }
  *[Symbol.iterator]() { yield this.nachalo; yield this.konec; yield this.tekst; yield this.znachenie; yield this.otkaz; }
}

const RX_DATY_V_TEKSTE = re.compile(String.raw`(?<![\d.,])(?:\d{1,2}\.\d{1,2}\.(?:\d{4}|\d{2})(?![\d]|[.,]\d)`
  + String.raw`|\d{4}-\d{2}-\d{2}(?:[T ]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?`
  + String.raw`|\d{1,2}:\d{2}(?::\d{2})?(?!\d))`);
const RX_CHISLO_V_TEKSTE = re.compile(
  String.raw`(?<![\w.,/])(?<![^\W\d_][-\u2013])`
  + String.raw`(?P<znak>[` + re.escape(MINUSY) + String.raw`+](?=\d))?`
  + String.raw`(?P<ch>\d{1,3}(?:[ ` + PROBELY + String.raw`]\d{3}(?!\d))+(?:[.,]\d+)?|\d+(?:[.,]\d+)*)(?!\d)`);

function bez_dat(tekst) {
  // пробелы той же длины в кодовых точках, как у Python
  return RX_DATY_V_TEKSTE.sub((m) => ' '.repeat(dlina(m.group(0))), tekst);
}

function najti_chisla(tekst, s_datami = false, desyatichnaya = null) {
  let t = pyS(pyBool(tekst) ? tekst : '');
  if (!s_datami) t = bez_dat(t);
  const out = [];
  for (const m of RX_CHISLO_V_TEKSTE.finditer(t)) {
    const tok = m.group(0);
    try {
      out.push(new Nahodka(m.start(), m.end(), tok, chislo(tok, desyatichnaya), ''));
    } catch (e) {
      if (!(e instanceof Otkaz)) throw e;
      out.push(new Nahodka(m.start(), m.end(), tok, null, e.prichina));
    }
  }
  return out;
}

function pervoe_chislo(tekst, desyatichnaya = null) {
  if (tekst === null || tekst === undefined || jeChislo(tekst) || typeof tekst === 'boolean') return chislo(tekst);
  try {
    return chislo_i_edinica(tekst, desyatichnaya)[0];
  } catch (e) {
    if (!(e instanceof Otkaz)) throw e;
    if (pohozhe_na_chislo(tekst)) throw e;
  }
  const n = najti_chisla(tekst, false, desyatichnaya);
  if (!n.length) return null;
  if (n[0].otkaz) throw new Otkaz(n[0].otkaz, tekst);
  return n[0].znachenie;
}

// ---------------------------------------------------------------- даты и время

const EXCEL_NOL = new PyDateTime(1899, 12, 30);

class Moment {
  constructor(dt_, s_vremenem, s_poyasom) {
    this.dt = dt_; this.s_vremenem = s_vremenem; this.s_poyasom = s_poyasom;
    Object.freeze(this);
  }
  *[Symbol.iterator]() { yield this.dt; yield this.s_vremenem; yield this.s_poyasom; }
}

const _DATA = String.raw`(?:(?P<d>\d{1,2})\.(?P<m>\d{1,2})\.(?P<g>\d{4})|(?P<G>\d{4})-(?P<M>\d{1,2})-(?P<D>\d{1,2}))`;
const _VREMYA = String.raw`(?:(?:[T ]|\s+)(?P<h>\d{1,2}):(?P<mi>\d{2})(?::(?P<s>\d{2})(?:[.,](?P<f>\d+))?)?`
  + String.raw`\s*(?P<tz>Z|UTC|GMT|[+-]\d{2}(?::?\d{2})?)?)?`;
const RX_MOMENT = re.compile('^' + _DATA + _VREMYA + '$');
const RX_SERIYNOE = re.compile(String.raw`^\d{5}(?:[.,]\d+)?$`);
const _PROBELY_VSE = re.compile(String.raw`\s+`);

const jePoyas = (s) => s instanceof PyTimezone || s instanceof PyZoneInfo;

function poyas(s) {
  if (jePoyas(s)) return s;
  let t = _PROBELY_VSE.sub('', pyS(pyBool(s) ? s : '')).toUpperCase();
  if (!t) return null;
  let msk = 0;
  if (t.startsWith('МСК') || t.startsWith('MSK')) {
    t = t.slice(3); msk = 3;
  } else {
    t = re.sub('^(UTC|GMT)', '', t);
  }
  if (t === '' || t === 'Z') return msk ? new PyTimezone(new PyTimedelta({ hours: msk })) : dt.UTC;
  const m = re.fullmatch(String.raw`([+-])(\d{1,2})(?::?(\d{2}))?`, t);
  if (!m || pyInt(m.group(2)) > 14 || pyInt(m.group(3) || '0') > 59) return null;
  const zn = m.group(1) === '+' ? 1 : -1;
  const sdvig = new PyTimedelta({ hours: msk }).add(
    new PyTimedelta({ hours: pyInt(m.group(2)), minutes: pyInt(m.group(3) || '0') }).mul(zn));
  return sdvig._us === 0n ? dt.UTC : new PyTimezone(sdvig);
}

const jeVremya = (s) => s instanceof PyDateTime;
const jeData = (s) => s instanceof PyDate && !(s instanceof PyDateTime);
const _GOD_2 = re.compile(String.raw`^\d{1,2}\.\d{1,2}\.\d{2}(?:\s|$)`);
const _KOSAYA = re.compile(String.raw`^\d{1,2}/\d{1,2}/\d{2,4}`);

function moment(s, poyas_ = null, excel = true) {
  if (s === null || s === undefined) return null;
  if (poyas_ === undefined) poyas_ = null;
  if (jeVremya(s)) {
    const est = s.tzinfo !== null && s.tzinfo !== undefined;
    return new Moment(est || poyas_ === null ? s : s.replace({ tzinfo: poyas_ }), true, est);
  }
  if (s instanceof PyDate) return new Moment(new PyDateTime(s.year, s.month, s.day), false, false);
  const isk = str.strip(_PROBELY_VSE.sub(' ', _probely(pyS(s))));
  if (PROCHERKI.includes(isk)) return null;
  const m = RX_MOMENT.match(isk);
  if (m) {
    const g = m.group('d');
    const [god, mes, den] = g ? [pyInt(m.group('g')), pyInt(m.group('m')), pyInt(g)]
      : [pyInt(m.group('G')), pyInt(m.group('M')), pyInt(m.group('D'))];
    const f = cps(m.group('f') || '').slice(0, 6).join('').padEnd(6, '0');
    let d;
    try {
      d = new PyDateTime(god, mes, den, pyInt(m.group('h') || '0'), pyInt(m.group('mi') || '0'),
        pyInt(m.group('s') || '0'), pyInt(f));
    } catch (e) {
      if (e instanceof PyError && e.pyType === 'ValueError') throw new Otkaz('«' + isk + '» — такой даты или времени нет', isk);
      throw e;
    }
    const tz = m.group('tz');
    if (tz) {
      const p = poyas(tz);
      if (p === null) {  // пояс в строке есть, но такого не бывает: время без пояса под видом поясного — нет
        throw new Otkaz('«' + isk + '»: часовой пояс «' + tz + '» непонятный — сдвиг бывает от −14:00 до +14:00, минуты до 59', isk);
      }
      d = d.replace({ tzinfo: p });
    } else if (poyas_ !== null) {
      d = d.replace({ tzinfo: poyas_ });
    }
    return new Moment(d, m.group('h') !== null, !!tz);
  }
  if (excel && RX_SERIYNOE.match(isk)) {
    const dni = pyFloat(isk.split(',').join('.'));
    if (dni >= 20000 && dni <= 80000) {  // число дней Excel: 1954–2119 годы
      let d = EXCEL_NOL.add(new PyTimedelta({ seconds: pyRound(dni * 86400) }));
      if (poyas_ !== null) d = d.replace({ tzinfo: poyas_ });
      return new Moment(d, !Number.isInteger(dni), false);
    }
  }
  if (_GOD_2.match(isk)) {
    throw new Otkaz('«' + isk + '»: год двумя цифрами — какой век, не угадываю; нужен год целиком: '
      + re.sub(String.raw`^(\d{1,2}\.\d{1,2}\.)(\d{2})`, String.raw`\g<1>20\2`, isk), isk);
  }
  if (_KOSAYA.match(isk)) {
    throw new Otkaz('«' + isk + '»: дата через косую черту — день первым или месяц, не угадываю; нужно ДД.ММ.ГГГГ или '
      + 'ГГГГ-ММ-ДД', isk);
  }
  throw new Otkaz('«' + isk + '» — не дата. Ждал ДД.ММ.ГГГГ, ГГГГ-ММ-ДД или с временем: 05.12.2026 10:30, '
    + '2026-12-05T10:30+05:00', isk);
}

function vremya(s, poyas_ = null, excel = true) {
  const m = moment(s, poyas_, excel);
  return m ? m.dt : null;
}

function data(s, excel = true) {
  if (jeData(s)) return s;
  const m = moment(s, null, excel);
  return m ? m.dt.date() : null;
}

function excel_den(d) {
  return new PyDateTime(d.year, d.month, d.day).sub(EXCEL_NOL).days;
}

const ZAPAS_CHASOV = new PyTimedelta({ minutes: 5 });                  // часы машины и площадки расходятся на минуты
const RANNIY_POYAS = new PyTimezone(new PyTimedelta({ hours: 14 }));   // UTC+14: новый день на Земле наступает здесь первым

const pozzheDaty = (a, b) => a.toordinal() > b.toordinal();

function iz_budushchego(v, poyas_ = null, seychas = null) {
  if (v === null || v === undefined) return false;
  if (poyas_ === undefined) poyas_ = null;
  const s_poyasom = jeVremya(v) && v.tzinfo !== null && v.tzinfo !== undefined;
  let d = jeVremya(v) ? v.date() : v;
  if (jeData(seychas)) {
    if (s_poyasom && poyas_ !== null) d = v.astimezone(poyas_).date();
    return pozzheDaty(d, seychas);
  }
  const s = seychas !== null && seychas !== undefined ? seychas : PyDateTime.now().astimezone();
  if (s_poyasom) return v.sub(s.add(ZAPAS_CHASOV))._us > 0n;
  return pozzheDaty(d, s.astimezone(poyas_ || RANNIY_POYAS).date());
}

// ---------------------------------------------------------------- таблицы

const NS = {
  m: 'http://schemas.openxmlformats.org/spreadsheetml/2006/main',
  r: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
};
const _RID = '{' + NS.r + '}id';

class Tablica {
  constructor(stroki, kodirovka, razdelitel_, vid, list_ = null) {
    this.stroki = stroki;            // список строк, строка — список ячеек-строк
    this.kodirovka = kodirovka;      // 'utf-8', 'utf-8-sig', 'utf-16', 'cp1251' или 'xlsx'
    this.razdelitel = razdelitel_;   // ';', ',', '\t' или null у XLSX
    this.vid = vid;                  // 'csv' или 'xlsx'
    this.list = list_;               // имя листа XLSX
  }
}

const jeBayty = (x) => x instanceof Uint8Array;   // Buffer — тоже Uint8Array

function _imya(istochnik) {
  return typeof istochnik === 'string' ? sovm.ospath.basename(istochnik) : 'файл';
}

// e.strerror Python по коду ошибки Node: тексты C-библиотеки (как у Python на POSIX и у open() на Windows)
const STRERROR = {
  ENOENT: 'No such file or directory', EACCES: 'Permission denied', EPERM: 'Operation not permitted',
  EISDIR: 'Is a directory', ENOTDIR: 'Not a directory', EMFILE: 'Too many open files', ENAMETOOLONG: 'File name too long',
  ELOOP: 'Too many levels of symbolic links', EINVAL: 'Invalid argument', EBUSY: 'Device or resource busy',
};
function strerror(e) {
  if (e && e.code === 'EISDIR' && process.platform === 'win32') return 'Permission denied';
  return (e && STRERROR[e.code]) || (e && e.message) || String(e);
}
// OSError Python — ошибка файловой системы Node (у ошибок zlib тоже есть code и errno, но это zlib.error)
const jeOsOshibka = (e) => !!e && typeof e.code === 'string' && typeof e.errno === 'number' && typeof e.syscall === 'string';

function _bayty(istochnik) {
  if (jeBayty(istochnik)) return Buffer.from(istochnik);
  try {
    if (fs.statSync(istochnik).size > E.PREDEL_FAYLA) {
      throw new Otkaz('«' + _imya(istochnik) + '» больше ' + Math.floor(E.PREDEL_FAYLA / (1024 * 1024))
        + ' МБ — такой файл не читаю; выгрузите период короче', istochnik);
    }
    return fs.readFileSync(istochnik);
  } catch (e) {
    if (jeOsOshibka(e)) throw new Otkaz('файл «' + pyS(istochnik) + '» не открывается: ' + strerror(e), istochnik);
    throw e;
  }
}

// Windows-1251 как кодек cp1251 Python: байт 0x98 не определён — ошибка (у WHATWG он — U+0098)
const CP1251 = '\u0402\u0403\u201a\u0453\u201e\u2026\u2020\u2021\u20ac\u2030\u0409\u2039\u040a\u040c\u040b\u040f'
  + '\u0452\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u0000\u2122\u0459\u203a\u045a\u045c\u045b\u045f'
  + '\u00a0\u040e\u045e\u0408\u00a4\u0490\u00a6\u00a7\u0401\u00a9\u0404\u00ab\u00ac\u00ad\u00ae\u0407'
  + '\u00b0\u00b1\u0406\u0456\u0491\u00b5\u00b6\u00b7\u0451\u2116\u0454\u00bb\u0458\u0405\u0455\u0457'
  + '\u0410\u0411\u0412\u0413\u0414\u0415\u0416\u0417\u0418\u0419\u041a\u041b\u041c\u041d\u041e\u041f'
  + '\u0420\u0421\u0422\u0423\u0424\u0425\u0426\u0427\u0428\u0429\u042a\u042b\u042c\u042d\u042e\u042f'
  + '\u0430\u0431\u0432\u0433\u0434\u0435\u0436\u0437\u0438\u0439\u043a\u043b\u043c\u043d\u043e\u043f'
  + '\u0440\u0441\u0442\u0443\u0444\u0445\u0446\u0447\u0448\u0449\u044a\u044b\u044c\u044d\u044e\u044f';
// cp437 — имена файлов zip без флага UTF-8 (как у zipfile Python)
const CP437 = '\u00c7\u00fc\u00e9\u00e2\u00e4\u00e0\u00e5\u00e7\u00ea\u00eb\u00e8\u00ef\u00ee\u00ec\u00c4\u00c5'
  + '\u00c9\u00e6\u00c6\u00f4\u00f6\u00f2\u00fb\u00f9\u00ff\u00d6\u00dc\u00a2\u00a3\u00a5\u20a7\u0192'
  + '\u00e1\u00ed\u00f3\u00fa\u00f1\u00d1\u00aa\u00ba\u00bf\u2310\u00ac\u00bd\u00bc\u00a1\u00ab\u00bb'
  + '\u2591\u2592\u2593\u2502\u2524\u2561\u2562\u2556\u2555\u2563\u2551\u2557\u255d\u255c\u255b\u2510'
  + '\u2514\u2534\u252c\u251c\u2500\u253c\u255e\u255f\u255a\u2554\u2569\u2566\u2560\u2550\u256c\u2567'
  + '\u2568\u2564\u2565\u2559\u2558\u2552\u2553\u256b\u256a\u2518\u250c\u2588\u2584\u258c\u2590\u2580'
  + '\u03b1\u00df\u0393\u03c0\u03a3\u03c3\u00b5\u03c4\u03a6\u0398\u03a9\u03b4\u221e\u03c6\u03b5\u2229'
  + '\u2261\u00b1\u2265\u2264\u2320\u2321\u00f7\u2248\u00b0\u2219\u00b7\u221a\u207f\u00b2\u25a0\u00a0';

// Однобайтовая кодировка по таблице верхней половины; неопределённый байт → null (ошибка)
function odnobaytovaya(b, tablica) {
  let out = '';
  for (const x of b) {
    if (x < 0x80) { out += String.fromCharCode(x); continue; }
    const c = tablica[x - 0x80];
    if (c === '\u0000') return null;
    out += c;
  }
  return out;
}

function utf8(b) {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(b);
  } catch (e) {
    return null;
  }
}

function utf16(b) {
  const be = b[0] === 0xfe && b[1] === 0xff;
  try {
    return new TextDecoder(be ? 'utf-16be' : 'utf-16le', { fatal: true, ignoreBOM: true }).decode(b.subarray(2));
  } catch (e) {
    return null;
  }
}

function dekodirovat(b) {
  b = Buffer.from(b);
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) {
    const t = utf8(b.subarray(3));
    if (t === null) throw new Otkaz('файл помечен как UTF-8, но байты не UTF-8 — пересохраните его');
    return [t, 'utf-8-sig'];
  }
  if ((b[0] === 0xff && b[1] === 0xfe) || (b[0] === 0xfe && b[1] === 0xff)) {
    const t = utf16(b);
    if (t === null) throw new Otkaz('файл помечен как UTF-16, но байты не UTF-16 — пересохраните его');
    return [t, 'utf-16'];
  }
  const t = utf8(b);
  if (t !== null) return [t, 'utf-8'];
  const w = odnobaytovaya(b, CP1251);
  if (w === null) throw new Otkaz('кодировка файла не UTF-8 и не Windows-1251 — сохраните его как «CSV UTF-8»');
  return [w, 'cp1251'];
}

// str.splitlines() Python: концы строк \n \r \r\n \v \f \x1c \x1d \x1e \x85 \u2028 \u2029
function splitlines(t) {
  const out = t.split(/\r\n|[\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/);
  if (out.length && out[out.length - 1] === '') out.pop();
  return out;
}

function razdelitel(tekst) {
  const stroki = splitlines(tekst).filter((s) => str.strip(s)).slice(0, 10);
  if (!stroki.length) return ',';
  const kandidaty = [';', '\t'].filter((d) => stroki.filter((s) => s.includes(d)).length * 2 >= stroki.length);
  if (!kandidaty.length) return ',';
  let luchshiy = kandidaty[0], max = -1;
  for (const d of kandidaty) {
    const n = stroki.reduce((a, s) => a + s.split(d).length - 1, 0);
    if (n > max) { max = n; luchshiy = d; }
  }
  return luchshiy;
}

function chitat_csv(istochnik) {
  const [tekst, kod] = dekodirovat(_bayty(istochnik));
  const razd = razdelitel(tekst);
  let stroki;
  try {
    stroki = sovm.csv.reader(tekst, { delimiter: razd });
  } catch (e) {
    if (e instanceof PyError && e.pyType === 'csv.Error') {
      throw new Otkaz('«' + _imya(istochnik) + '» не читается как CSV: ' + e.message, istochnik);
    }
    throw e;
  }
  return new Tablica(stroki, kod, razd, 'csv');
}

// ---------------------------------------------------------------- zip: чтение, как zipfile Python 3.13

class BadZipFile extends Error { constructor(m) { super(m); this.name = 'BadZipFile'; } }
class ZipNeTo extends Error { constructor(tip, m) { super(m); this.name = tip; this.pyType = tip; } }  // NotImplementedError, RuntimeError

let CRC_TAB = null;
function crc32(b) {
  if (!CRC_TAB) {
    CRC_TAB = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      CRC_TAB[n] = c;
    }
  }
  let c = -1;
  for (let i = 0; i < b.length; i++) c = CRC_TAB[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

const IMENA_SZHATIYA = { 0: 'store', 1: 'shrink', 2: 'reduce', 3: 'reduce', 4: 'reduce', 5: 'reduce', 6: 'implode',
  7: 'tokenize', 8: 'deflate', 9: 'deflate64', 10: 'implode', 12: 'bzip2', 14: 'lzma', 18: 'terse', 19: 'lz77',
  97: 'wavpack', 98: 'ppmd' };

function filemode(mode) {
  const tip = [[0o120000, 'l'], [0o140000, 's'], [0o100000, '-'], [0o060000, 'b'], [0o040000, 'd'], [0o020000, 'c'],
    [0o010000, 'p']].find(([bit]) => (mode & bit) === bit);
  const tri = (r, w, x, sp, s1, s2) => ((mode & r) ? 'r' : '-') + ((mode & w) ? 'w' : '-')
    + ((mode & (x | sp)) === (x | sp) ? s1 : (mode & sp) ? s2 : (mode & x) ? 'x' : '-');
  return (tip ? tip[1] : '?') + tri(0o400, 0o200, 0o100, 0o4000, 's', 'S') + tri(0o40, 0o20, 0o10, 0o2000, 's', 'S')
    + tri(0o4, 0o2, 0o1, 0o1000, 't', 'T');
}

class ZipInfo {
  // repr как у Python: попадает во фразу «File <ZipInfo …> is encrypted»
  toString() {
    const r = ['<ZipInfo filename=' + sovm.pyRepr(this.filename)];
    if (this.compress_type !== 0) r.push(' compress_type=' + (IMENA_SZHATIYA[this.compress_type] || this.compress_type));
    const hi = Math.floor(this.external_attr / 65536), lo = this.external_attr & 0xffff;
    if (hi) r.push(' filemode=' + sovm.pyRepr(filemode(hi)));
    if (lo) r.push(' external_attr=0x' + lo.toString(16));
    const papka = this.filename.endsWith('/');
    if (!papka || this.file_size) r.push(' file_size=' + this.file_size);
    if ((!papka || this.compress_size) && (this.compress_type !== 0 || this.file_size !== this.compress_size)) {
      r.push(' compress_size=' + this.compress_size);
    }
    return r.join('') + '>';
  }
}

const u64 = (b, o) => Number(b.readBigUInt64LE(o));

function _sanitize(imya) {
  const k = imya.indexOf('\u0000');
  if (k >= 0) imya = imya.slice(0, k);
  if (process.platform === 'win32') imya = imya.split('\\').join('/');
  return imya;
}

function imyaZip(b, flagi) {
  if (flagi & 0x800) {
    const t = utf8(b);
    if (t === null) throw new PyError('UnicodeDecodeError', "'utf-8' codec can't decode bytes in zip file name");
    return t;
  }
  return odnobaytovaya(b, CP437);
}

// zipfile._EndRecData (+ _EndRecData64) → { size, offset, location, zip64 } или null
function konecArhiva(b) {
  const n = b.length;
  let rec = null;
  if (n >= 22 && b.readUInt32LE(n - 22) === 0x06054b50 && b[n - 2] === 0 && b[n - 1] === 0) {
    rec = n - 22;
  } else {
    const start = Math.max(n - 65535 - 22, 0);
    const k = b.subarray(start).lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'));
    if (k < 0) return null;
    rec = start + k;
    if (n - rec < 22) return null;
  }
  const out = { size: b.readUInt32LE(rec + 12), offset: b.readUInt32LE(rec + 16), location: rec, zip64: false };
  const lok = rec - 20;
  if (lok < 0 || b.readUInt32LE(lok) !== 0x07064b50) return out;
  if (b.readUInt32LE(lok + 4) !== 0 || b.readUInt32LE(lok + 16) > 1) {
    throw new BadZipFile('zipfiles that span multiple disks are not supported');
  }
  const e64 = lok - 56;
  if (e64 < 0 || b.readUInt32LE(e64) !== 0x06064b50) return out;
  return { size: u64(b, e64 + 40), offset: u64(b, e64 + 48), location: rec, zip64: true };
}

function _decodeExtra(x, imyaCrc) {
  let ex = x.extra;
  while (ex.length >= 4) {
    const tp = ex.readUInt16LE(0), ln = ex.readUInt16LE(2);
    if (ln + 4 > ex.length) {
      throw new BadZipFile('Corrupt extra field ' + tp.toString(16).padStart(4, '0') + ' (size=' + ln + ')');
    }
    let d = ex.subarray(4, ln + 4);
    if (tp === 0x0001) {
      const vzyat = (pole) => {
        if (d.length < 8) throw new BadZipFile('Corrupt zip64 extra field. ' + pole + ' not found.');
        const v = u64(d, 0); d = d.subarray(8); return v;
      };
      if (x.file_size === 0xffffffff) x.file_size = vzyat('File size');
      if (x.compress_size === 0xffffffff) x.compress_size = vzyat('Compress size');
      if (x.header_offset === 0xffffffff) x.header_offset = vzyat('Header offset');
    } else if (tp === 0x7075) {
      if (d.length < 5) throw new BadZipFile('Corrupt unicode path extra field (0x7075)');
      if (d[0] === 1 && d.readUInt32LE(1) === imyaCrc) {
        const t = utf8(d.subarray(5));
        if (t === null) throw new BadZipFile('Corrupt unicode path extra field (0x7075): invalid utf-8 bytes');
        if (t) x.filename = _sanitize(t);
      }
    }
    ex = ex.subarray(ln + 4);
  }
}

class ZipFile {
  constructor(b) {
    this.b = b;
    this.filelist = [];
    this.NameToInfo = new Map();
    const kon = konecArhiva(b);
    if (!kon) throw new BadZipFile('File is not a zip file');
    let concat = kon.location - kon.size - kon.offset;
    if (kon.zip64) concat -= 56 + 20;
    const startDir = kon.offset + concat;
    if (startDir < 0) throw new BadZipFile('Bad offset for central directory');
    const cd = b.subarray(startDir, startDir + kon.size);
    let p = 0;
    while (p < kon.size) {
      if (cd.length - p < 46) throw new BadZipFile('Truncated central directory');
      if (cd.readUInt32LE(p) !== 0x02014b50) throw new BadZipFile('Bad magic number for central directory');
      const fnl = cd.readUInt16LE(p + 28), exl = cd.readUInt16LE(p + 30), kml = cd.readUInt16LE(p + 32);
      const imyaB = cd.subarray(p + 46, p + 46 + fnl);
      const x = new ZipInfo();
      x.flag_bits = cd.readUInt16LE(p + 8);
      x.orig_filename = imyaZip(imyaB, x.flag_bits);
      x.filename = _sanitize(x.orig_filename);
      x.extra = cd.subarray(p + 46 + fnl, p + 46 + fnl + exl);
      x.header_offset = cd.readUInt32LE(p + 42);
      x.extract_version = cd[p + 6];
      x.compress_type = cd.readUInt16LE(p + 10);
      x.CRC = cd.readUInt32LE(p + 16);
      x.compress_size = cd.readUInt32LE(p + 20);
      x.file_size = cd.readUInt32LE(p + 24);
      x.external_attr = cd.readUInt32LE(p + 38);
      if (x.extract_version > 63) {
        throw new ZipNeTo('NotImplementedError', 'zip file version ' + pyPercent('%.1f', [x.extract_version / 10]));
      }
      _decodeExtra(x, crc32(imyaB));
      x.header_offset += concat;
      this.filelist.push(x);
      this.NameToInfo.set(x.filename, x);
      p += 46 + fnl + exl + kml;
    }
    let konec = startDir;
    for (const x of [...this.filelist].sort((a, c) => a.header_offset - c.header_offset).reverse()) {
      x._end_offset = konec;
      konec = x.header_offset;
    }
  }

  namelist() { return this.filelist.map((x) => x.filename); }

  getinfo(imya) {
    const x = this.NameToInfo.get(imya);
    if (!x) throw new ZipNeTo('KeyError', "There is no item named " + sovm.pyRepr(imya) + ' in the archive');
    return x;
  }

  close() {}

  // ZipFile.open(info).read(n): проверки заголовка, распаковка, CRC — с теми же фразами, что у Python
  prochitat(x, n) {
    const b = this.b;
    const h = x.header_offset;
    if (h < 0 || b.length - h < 30) throw new BadZipFile('Truncated file header');
    if (b.readUInt32LE(h) !== 0x04034b50) throw new BadZipFile('Bad magic number for file header');
    const fnl = b.readUInt16LE(h + 26), exl = b.readUInt16LE(h + 28);
    const imyaB = b.subarray(h + 30, h + 30 + fnl);
    if (x.flag_bits & 0x20) throw new ZipNeTo('NotImplementedError', 'compressed patched data (flag bit 5)');
    if (x.flag_bits & 0x40) throw new ZipNeTo('NotImplementedError', 'strong encryption (flag bit 6)');
    if (imyaZip(imyaB, b.readUInt16LE(h + 6)) !== x.orig_filename) {
      throw new BadZipFile('File name in directory ' + sovm.pyRepr(x.orig_filename) + ' and header '
        + reprBayt(imyaB) + ' differ.');
    }
    const nachalo = h + 30 + fnl + exl;
    if (x._end_offset !== undefined && nachalo + x.compress_size > x._end_offset && x._end_offset !== x.header_offset) {
      throw new BadZipFile('Overlapped entries: ' + sovm.pyRepr(x.orig_filename) + ' (possible zip bomb)');
    }
    if (x.flag_bits & 0x1) throw new ZipNeTo('RuntimeError', 'File ' + x + ' is encrypted, password required for extraction');
    if (![0, 8, 12, 14].includes(x.compress_type)) throw new ZipNeTo('NotImplementedError', 'That compression method is not supported');
    if (x.compress_type !== 0 && x.compress_type !== 8) {   // bzip2 и lzma Python читает, в Node их нет
      throw new ZipNeTo('NotImplementedError', 'compression type ' + x.compress_type + ' (' + IMENA_SZHATIYA[x.compress_type]
        + ') — в JS не поддержано');
    }
    const szhato = b.subarray(Math.min(nachalo, b.length), Math.min(nachalo + x.compress_size, b.length));
    let dannye;
    if (x.compress_type === 0) {
      dannye = szhato;
    } else {
      try {
        dannye = zlib.inflateRawSync(szhato, { finishFlush: zlib.constants.Z_SYNC_FLUSH, maxOutputLength: x.file_size + 1 });
      } catch (e) {
        if (!(e instanceof RangeError) && e.code !== 'ERR_BUFFER_TOO_LARGE') throw e;   // испорченный поток — zlib.error
        dannye = null;   // больше, чем обещано: Python обрежет до file_size и не сойдётся CRC
      }
    }
    if (dannye === null) throw new BadZipFile('Bad CRC-32 for file ' + sovm.pyRepr(x.filename));
    if (dannye.length > x.file_size) dannye = dannye.subarray(0, x.file_size);
    else if (dannye.length < x.file_size && szhato.length < x.compress_size) {
      const e = new Error('EOFError');   // архив обрезан раньше конца части — у Python EOFError, не пойман
      e.name = 'EOFError';
      throw e;
    }
    if (crc32(dannye) !== x.CRC) throw new BadZipFile('Bad CRC-32 for file ' + sovm.pyRepr(x.filename));
    return n === undefined || n === null ? dannye : dannye.subarray(0, n);
  }
}

// repr(bytes) Python
function reprBayt(b) {
  const q = b.includes(0x27) && !b.includes(0x22) ? '"' : "'";
  let out = 'b' + q;
  for (const x of b) {
    if (x === 0x5c) out += '\\\\';
    else if (x === q.charCodeAt(0)) out += '\\' + q;
    else if (x === 9) out += '\\t';
    else if (x === 10) out += '\\n';
    else if (x === 13) out += '\\r';
    else if (x < 0x20 || x >= 0x7f) out += '\\x' + x.toString(16).padStart(2, '0');
    else out += String.fromCharCode(x);
  }
  return out + q;
}

const MB = 1024 * 1024;

function xml_iz_arhiva(z, imya, predel = null) {
  predel = predel || E.PREDEL_XML;
  let info;
  try {
    info = z.getinfo(imya);
  } catch (e) {
    if (e.pyType === 'KeyError') throw new Otkaz('в файле нет части ' + imya + ' — он не из Excel или Word, или испорчен');
    throw e;
  }
  if (info.file_size > predel) {
    throw new Otkaz('часть ' + imya + ' распаковывается в ' + Math.floor(info.file_size / MB) + ' МБ — больше предела '
      + Math.floor(predel / MB) + ' МБ; файл не читаю');
  }
  let b;
  try {
    b = z.prochitat(info, predel + 1);
  } catch (e) {
    if (e instanceof BadZipFile || jeOsOshibka(e) || ['RuntimeError', 'NotImplementedError'].includes(e.pyType)) {
      throw new Otkaz('часть ' + imya + ' не распаковывается: ' + e.message);
    }
    throw e;
  }
  if (b.length > predel) {
    throw new Otkaz('часть ' + imya + ' распаковывается больше чем в ' + Math.floor(predel / MB) + ' МБ — файл не читаю');
  }
  if (b.includes('<!DOCTYPE') || b.includes('<!ENTITY')) {
    throw new Otkaz('в части ' + imya + ' объявления DTD (служебная разметка) — в настоящей книге Excel их не бывает; файл не читаю');
  }
  try {
    return razobratXml(b);
  } catch (e) {
    if (e instanceof ParseError) throw new Otkaz('часть ' + imya + ' испорчена: ' + e.message);
    throw e;
  }
}

function _otkryt_zip(istochnik) {
  if (typeof istochnik === 'string' && !sovm.ospath.isfile(istochnik)) throw new Otkaz('файла «' + istochnik + '» нет', istochnik);
  try {
    return new ZipFile(jeBayty(istochnik) ? Buffer.from(istochnik) : fs.readFileSync(istochnik));
  } catch (e) {
    if (e instanceof BadZipFile || jeOsOshibka(e)) {
      throw new Otkaz('«' + _imya(istochnik) + '» не открывается как .xlsx: старый .xls или книгу под паролем сохраните как .xlsx без '
        + 'пароля или как CSV', istochnik);
    }
    throw e;
  }
}

// ---------------------------------------------------------------- XML: разбор, как xml.etree.ElementTree поверх expat
// Дерево — Element с полями tag ('{пространство}имя', как у ET), attrib (объект, порядок документа), text, tail,
// children; get(), items(), iter(tag), обход детей for…of. Ошибки — ParseError с текстом expat
// («not well-formed (invalid token): line 1, column 5»). Комментарии и инструкции обработки в дерево не попадают.

class ParseError extends Error { constructor(m) { super(m); this.name = 'ParseError'; } }

class Element {
  constructor(tag, attrib) {
    this.tag = tag; this.attrib = attrib; this.text = null; this.tail = null; this.children = [];
  }
  get(k, inache = null) { return Object.prototype.hasOwnProperty.call(this.attrib, k) ? this.attrib[k] : inache; }
  items() { return Object.keys(this.attrib).map((k) => [k, this.attrib[k]]); }
  get length() { return this.children.length; }
  [Symbol.iterator]() { return this.children[Symbol.iterator](); }
  *iter(tag = null) {
    if (tag === null || tag === '*' || this.tag === tag) yield this;
    for (const c of this.children) yield* c.iter(tag);
  }
}

const XML_NS = 'http://www.w3.org/XML/1998/namespace';
const RX_NAME_START = /[:A-Z_a-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u02FF\u0370-\u037D\u037F-\u1FFF\u200C\u200D\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD\u{10000}-\u{EFFFF}]/u;
const RX_NAME = /[-.0-9\u00B7\u0300-\u036F\u203F\u2040:A-Z_a-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u02FF\u0370-\u037D\u037F-\u1FFF\u200C\u200D\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD\u{10000}-\u{EFFFF}]/u;
const jeSimvolXml = (c) => c === 9 || c === 10 || c === 13 || (c >= 0x20 && c <= 0xd7ff) || (c >= 0xe000 && c <= 0xfffd)
  || (c >= 0x10000 && c <= 0x10ffff);
const PROBEL_XML = ' \t\r\n';
const SUSHCHNOSTI = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const NEPOLNYY = '\uDBFF';   // метка в тексте: здесь байты кончились посреди символа (у expat — «partial character»)
const NEVERNYY = '\uFFFF';   // метка: здесь байт, который не символ кодировки

// Байты → текст по кодировке документа; первый неверный байт — метка, дальше текст обрезан
function tekstXml(b) {
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return utf8Xml(b.subarray(3));
  if ((b[0] === 0xff && b[1] === 0xfe) || (b[0] === 0xfe && b[1] === 0xff)) {
    const be = b[0] === 0xfe;
    return new TextDecoder(be ? 'utf-16be' : 'utf-16le', { ignoreBOM: true }).decode(b.subarray(2));
  }
  const m = /^<\?xml[^>]*?encoding\s*=\s*["']([A-Za-z][A-Za-z0-9._-]*)["']/.exec(b.subarray(0, 512).toString('latin1'));
  const kod = m ? m[1].toLowerCase().replace(/_/g, '-') : 'utf-8';
  if (['utf-8', 'utf8'].includes(kod)) return utf8Xml(b);
  if (['us-ascii', 'ascii'].includes(kod)) {
    const k = b.findIndex((x) => x >= 0x80);
    return k < 0 ? b.toString('latin1') : b.subarray(0, k).toString('latin1') + NEVERNYY;
  }
  if (['iso-8859-1', 'latin-1', 'latin1', 'iso8859-1', 'l1'].includes(kod)) return b.toString('latin1');
  if (['windows-1251', 'cp1251'].includes(kod)) {
    let out = '';
    for (const x of b) {
      if (x < 0x80) { out += String.fromCharCode(x); continue; }
      const c = CP1251[x - 0x80];
      if (c === '\u0000') return out + NEVERNYY;
      out += c;
    }
    return out;
  }
  const e = new Error('unknown encoding: ' + m[1] + ' — в JS читаются UTF-8, UTF-16, US-ASCII, ISO-8859-1 и Windows-1251');
  e.name = 'LookupError';
  throw e;
}

function utf8Xml(b) {
  const t = utf8(b);
  if (t !== null) return t;
  // первый неверный байт: всё до него — текст, сам он — метка
  let i = 0;
  while (i < b.length) {
    const x = b[i];
    const n = x < 0x80 ? 1 : (x >= 0xc2 && x <= 0xdf) ? 2 : (x >= 0xe0 && x <= 0xef) ? 3 : (x >= 0xf0 && x <= 0xf4) ? 4 : 0;
    if (!n) break;
    if (i + n > b.length) {   // байты кончились посреди символа — «partial character», если хвост — его начало
      let nachalo = true;
      for (let k = i + 1; k < b.length; k++) if ((b[k] & 0xc0) !== 0x80) nachalo = false;
      if (nachalo) return utf8(b.subarray(0, i)) + NEPOLNYY;
      break;
    }
    if (utf8(b.subarray(i, i + n)) === null) break;
    i += n;
  }
  return utf8(b.subarray(0, i)) + NEVERNYY;
}

class RazborXml {
  constructor(s) { this.s = s; this.i = 0; }

  oshibka(chto, gde) {
    const s = this.s;
    let stroka = 1, stolbec = 0;
    for (let k = 0; k < gde && k < s.length; k++) {
      const ch = s[k];
      if (ch === '\r') { if (s[k + 1] === '\n') continue; stroka++; stolbec = 0; } else if (ch === '\n') { stroka++; stolbec = 0; } else if (ch >= '\uDC00' && ch <= '\uDFFF' && k > 0 && s[k - 1] >= '\uD800' && s[k - 1] <= '\uDBFF') { /* вторая половина пары */ } else stolbec++;
    }
    return new ParseError(chto + ': line ' + stroka + ', column ' + stolbec);
  }
  plokho(gde) {
    if (this.s[gde] === NEPOLNYY && gde === this.s.length - 1) return this.oshibka('partial character', gde);
    return this.oshibka('not well-formed (invalid token)', gde);
  }
  kp(k) { return this.s.codePointAt(k); }
  dl(k) { const c = this.kp(k); return c > 0xffff ? 2 : 1; }
  jeImyaStart(k) { return k < this.s.length && RX_NAME_START.test(String.fromCodePoint(this.kp(k))); }
  jeImya(k) { return k < this.s.length && RX_NAME.test(String.fromCodePoint(this.kp(k))); }
  probel(k) { return k < this.s.length && PROBEL_XML.includes(this.s[k]); }
  // символ годится в тексте документа? нет — ошибка в этом месте
  proverit(k) {
    const c = this.kp(k);
    if (!jeSimvolXml(c) || this.s[k] === NEPOLNYY || (c >= 0xd800 && c <= 0xdfff)) throw this.plokho(k);
  }
  imya(k) {
    let j = k;
    while (this.jeImya(j)) j += this.dl(j);
    return j;
  }

  // &…; → [текст, позиция после]; teg — начало тега, если ссылка в атрибуте: неизвестную сущность expat
  // называет там местом тега, а не ссылки
  ssylka(k, teg = null) {
    const s = this.s;
    let j = k + 1;
    if (j >= s.length) throw this.oshibka('unclosed token', k);
    if (s[j] === '#') {
      j++;
      const hex = s[j] === 'x';
      if (hex) j++;
      const rx = hex ? /[0-9a-fA-F]/ : /[0-9]/;
      const nachalo = j;
      while (j < s.length && rx.test(s[j])) j++;
      if (j >= s.length) throw this.oshibka('unclosed token', k);
      if (j === nachalo || s[j] !== ';') { this.proverit(j); throw this.plokho(j); }
      const n = parseInt(s.slice(nachalo, j), hex ? 16 : 10);
      if (!(n <= 0x10ffff) || !jeSimvolXml(n) || (n >= 0xd800 && n <= 0xdfff)) {
        throw this.oshibka('reference to invalid character number', k);
      }
      return [String.fromCodePoint(n), j + 1];
    }
    if (!this.jeImyaStart(j)) { this.proverit(j); throw this.plokho(j); }
    const kon = this.imya(j);
    if (kon >= s.length) throw this.oshibka('unclosed token', k);
    if (s[kon] !== ';') { this.proverit(kon); throw this.plokho(kon); }
    const imya = s.slice(j, kon);
    if (!Object.prototype.hasOwnProperty.call(SUSHCHNOSTI, imya)) throw this.oshibka('undefined entity', teg === null ? k : teg);
    return [SUSHCHNOSTI[imya], kon + 1];
  }

  // <!-- … --> начиная с k → позиция после
  kommentariy(k) {
    const s = this.s;
    let j = k + 4;
    for (;;) {
      if (j >= s.length) throw this.oshibka('unclosed token', k);
      if (s[j] === '-' && s[j + 1] === '-') {
        if (j + 2 >= s.length) throw this.oshibka('unclosed token', k);
        if (s[j + 2] === '>') return j + 3;
        throw this.plokho(j + 2);
      }
      this.proverit(j);
      j += this.dl(j);
    }
  }

  // <? … ?> начиная с k → позиция после
  instrukciya(k) {
    const s = this.s;
    if (!this.jeImyaStart(k + 2)) {
      if (k + 2 >= s.length) throw this.oshibka('unclosed token', k);
      this.proverit(k + 2); throw this.plokho(k + 2);
    }
    const kon = this.imya(k + 2);
    if (s.slice(k + 2, kon).toLowerCase() === 'xml') throw this.oshibka('XML or text declaration not at start of entity', k);
    let j = kon;
    if (j >= s.length) throw this.oshibka('unclosed token', k);
    if (!(s[j] === '?' && s[j + 1] === '>') && !this.probel(j)) {
      if (s[j] === '?' && j + 1 >= s.length) throw this.oshibka('unclosed token', k);
      this.proverit(j); throw this.plokho(j);
    }
    for (;;) {
      if (j >= s.length) throw this.oshibka('unclosed token', k);
      if (s[j] === '?' && s[j + 1] === '>') return j + 2;
      this.proverit(j);
      j += this.dl(j);
    }
  }

  // <имя атрибуты> или <имя …/> начиная с k → { imya, attrs: [[имя, значение, позиция]], pustoy, dalee }
  otkryvayushchiy(k) {
    const s = this.s;
    const kon = this.imya(k + 1);
    const imya = s.slice(k + 1, kon);
    const attrs = [];
    const bylo = new Set();
    let j = kon;
    for (;;) {
      const doProbela = j;
      while (this.probel(j)) j++;
      if (j >= s.length) throw this.oshibka('unclosed token', k);
      if (s[j] === '>') return { imya, attrs, pustoy: false, dalee: j + 1 };
      if (s[j] === '/') {
        if (j + 1 >= s.length) throw this.oshibka('unclosed token', k);
        if (s[j + 1] === '>') return { imya, attrs, pustoy: true, dalee: j + 2 };
        this.proverit(j + 1); throw this.plokho(j + 1);
      }
      if (!this.jeImyaStart(j) || j === doProbela) { this.proverit(j); throw this.plokho(j); }
      const nachalo = j;
      const ak = this.imya(j);
      const an = s.slice(j, ak);
      j = ak;
      while (this.probel(j)) j++;
      if (j >= s.length) throw this.oshibka('unclosed token', k);
      if (s[j] !== '=') { this.proverit(j); throw this.plokho(j); }
      j++;
      while (this.probel(j)) j++;
      if (j >= s.length) throw this.oshibka('unclosed token', k);
      const kav = s[j];
      if (kav !== '"' && kav !== "'") { this.proverit(j); throw this.plokho(j); }
      j++;
      let v = '';
      for (;;) {
        if (j >= s.length) throw this.oshibka('unclosed token', k);
        const ch = s[j];
        if (ch === kav) { j++; break; }
        if (ch === '<') throw this.plokho(j);
        if (ch === '&') { const [t, d] = this.ssylka(j, k); v += t; j = d; continue; }
        this.proverit(j);
        if (ch === '\r') { v += ' '; j += s[j + 1] === '\n' ? 2 : 1; continue; }
        if (ch === '\n' || ch === '\t') { v += ' '; j++; continue; }
        const n = this.dl(j);
        v += s.slice(j, j + n);
        j += n;
      }
      if (bylo.has(an)) throw this.oshibka('duplicate attribute', nachalo);
      bylo.add(an);
      attrs.push([an, v]);
    }
  }

  // пространства имён, как expat с разделителем «}» и ET: {uri}имя; xmlns-атрибуты в attrib не попадают
  element(otkr, k, roditelskie) {
    let ns = roditelskie;
    for (const [an, v] of otkr.attrs) {
      if (an === 'xmlns' || an.startsWith('xmlns:')) {
        if (ns === roditelskie) ns = Object.assign(Object.create(null), roditelskie);
        ns[an === 'xmlns' ? '' : an.slice(6)] = v;
      }
    }
    const polnoe = (imya, dlyaElementa) => {
      const d = imya.indexOf(':');
      if (d < 0) {
        const u = dlyaElementa ? ns[''] : '';
        return u ? '{' + u + '}' + imya : imya;
      }
      const pref = imya.slice(0, d);
      const u = pref === 'xml' ? XML_NS : ns[pref];
      if (!u) throw this.oshibka('unbound prefix', k);
      return '{' + u + '}' + imya.slice(d + 1);
    };
    const tag = polnoe(otkr.imya, true);
    const attrib = {};
    for (const [an, v] of otkr.attrs) {
      if (an === 'xmlns' || an.startsWith('xmlns:')) continue;
      const p = polnoe(an, false);
      if (Object.prototype.hasOwnProperty.call(attrib, p)) throw this.oshibka('duplicate attribute', k);
      attrib[p] = v;
    }
    const el = new Element(tag, attrib);
    el._imya = otkr.imya;
    el._ns = ns;
    return el;
  }

  // вне корня: пробелы, комментарии, инструкции; posle — уже после корня
  vne(posle) {
    const s = this.s;
    for (;;) {
      while (this.probel(this.i)) this.i++;
      const k = this.i;
      if (k >= s.length) {
        if (posle) return null;
        throw this.oshibka('no element found', k);
      }
      if (s.startsWith('<!--', k)) { this.i = this.kommentariy(k); continue; }
      if (s.startsWith('<?', k)) { this.i = this.instrukciya(k); continue; }
      if (posle) {
        this.proverit(k);
        throw this.oshibka('junk after document element', k);
      }
      if (s.startsWith('<!DOCTYPE', k)) {
        const e = new Error('объявление DOCTYPE — в JS не разбирается (у Python его разбирает expat)');
        e.name = 'NotImplementedError';
        throw e;
      }
      if (s[k] === '<') {
        if (k + 1 >= s.length) throw this.oshibka('unclosed token', k);
        if (this.jeImyaStart(k + 1)) return k;
        if (s[k + 1] === '!') throw this.oshibka('syntax error', k);
        this.proverit(k + 1); throw this.plokho(k + 1);
      }
      this.proverit(k);
      throw this.oshibka('syntax error', k);
    }
  }

  dobavitTekst(el, t) {
    if (!t) return;
    if (el.children.length) {
      const p = el.children[el.children.length - 1];
      p.tail = (p.tail || '') + t;
    } else el.text = (el.text || '') + t;
  }

  razobrat() {
    const s = this.s;
    if (s.startsWith('<?xml') && (this.probel(5) || s[5] === '?')) {
      const kon = s.indexOf('?>', 5);
      if (kon < 0) throw this.oshibka('unclosed token', 0);
      this.i = kon + 2;
    }
    let k = this.vne(false);
    let otkr = this.otkryvayushchiy(k);
    const koren = this.element(otkr, k, Object.create(null));
    this.i = otkr.dalee;
    if (otkr.pustoy) { this.vne(true); return koren; }
    const stek = [koren];
    let tekst = '';
    const sbrosit = () => { this.dobavitTekst(stek[stek.length - 1], tekst); tekst = ''; };
    while (stek.length) {
      const j = this.i;
      if (j >= s.length) throw this.oshibka('no element found', j);
      const ch = s[j];
      if (ch === '<') {
        if (s.startsWith('</', j)) {
          sbrosit();
          const tek = stek[stek.length - 1];
          if (!this.jeImyaStart(j + 2)) {
            if (j + 2 >= s.length) throw this.oshibka('unclosed token', j);
            this.proverit(j + 2); throw this.plokho(j + 2);
          }
          const kon = this.imya(j + 2);
          let q = kon;
          while (this.probel(q)) q++;
          if (q >= s.length) throw this.oshibka('unclosed token', j);
          if (s[q] !== '>') { this.proverit(q); throw this.plokho(q); }
          if (s.slice(j + 2, kon) !== tek._imya) throw this.oshibka('mismatched tag', j + 2);
          stek.pop();
          this.i = q + 1;
          continue;
        }
        if (s.startsWith('<!--', j)) { this.i = this.kommentariy(j); continue; }
        if (s.startsWith('<![CDATA[', j)) {
          const kon = s.indexOf(']]>', j + 9);
          const do_ = kon < 0 ? s.length : kon;
          for (let q = j + 9; q < do_; q += this.dl(q)) this.proverit(q);
          if (kon < 0) throw this.oshibka('unclosed CDATA section', s.length);
          tekst += s.slice(j + 9, kon).replace(/\r\n?/g, '\n');
          this.i = kon + 3;
          continue;
        }
        if (s.startsWith('<?', j)) { this.i = this.instrukciya(j); continue; }
        if (j + 1 >= s.length) throw this.oshibka('unclosed token', j);
        if (!this.jeImyaStart(j + 1)) { this.proverit(j + 1); throw this.plokho(j + 1); }
        sbrosit();
        otkr = this.otkryvayushchiy(j);
        const rod = stek[stek.length - 1];
        const el = this.element(otkr, j, rod._ns);
        rod.children.push(el);
        this.i = otkr.dalee;
        if (!otkr.pustoy) stek.push(el);
        continue;
      }
      if (ch === '&') {
        const [t, d] = this.ssylka(j);
        tekst += t;
        this.i = d;
        continue;
      }
      if (ch === ']' && s.startsWith(']]>', j)) throw this.plokho(j + 2);
      this.proverit(j);
      if (ch === '\r') { tekst += '\n'; this.i = j + (s[j + 1] === '\n' ? 2 : 1); continue; }
      const n = this.dl(j);
      tekst += s.slice(j, j + n);
      this.i = j + n;
    }
    this.vne(true);
    return koren;
  }
}

function razobratXml(b) {
  const koren = new RazborXml(tekstXml(Buffer.from(b))).razobrat();
  for (const el of koren.iter()) { delete el._imya; delete el._ns; }
  return koren;
}

// ---------------------------------------------------------------- книга xlsx

// int(s) для строки, у которой str.isdigit() Python — правда: «²» isdigit, но int() его не берёт
function intIsdigit(s) {
  if (/^\p{Nd}+$/u.test(s)) return pyInt(s);
  throw new PyError('ValueError', "invalid literal for int() with base 10: " + sovm.pyRepr(s));
}

const _CELOE = re.compile(String.raw`-?\d+`);

function _excel_chislo(t) {
  let v;
  try {
    v = pyFloat(t);
  } catch (e) {
    if (e instanceof PyError && (e.pyType === 'TypeError' || e.pyType === 'ValueError')) return t || '';
    throw e;
  }
  if (!Number.isFinite(v)) return t;
  if (Number.isInteger(v) && Math.abs(v) < 1e15) return String(Math.trunc(v)).replace(/^-0$/, '0');
  if (_CELOE.fullmatch(str.strip(t))) return str.strip(t);     // длинное целое из ячейки — как записано
  let s = floatRepr(v);
  if (s.includes('e') || s.includes('E')) {
    const f = str.rstrip(str.rstrip(pyPercent('%.15f', [v]), '0'), '.');
    // без показателя — только если не теряет число («1e-20» → «0» — неправда); иначе показатель, его читает chislo
    if (pyFloat(f) === v) s = f;
  }
  const bez = str.lstrip(s, '-');
  const k = bez.indexOf('.');
  const cel = k < 0 ? bez : bez.slice(0, k), drob = k < 0 ? '' : bez.slice(k + 1);
  if (drob.length === 3 && cel.length <= 3 && !cel.startsWith('0')) s += '0';
  return s;
}

function _stolbec(ref) {
  const m = /^[A-Z]+/.exec(ref || '');
  if (!m) return null;
  let n = 0;
  for (const c of m[0]) n = n * 26 + c.charCodeAt(0) - 64;
  return n - 1;
}

function _imya_tega(el) {
  if (typeof el.tag !== 'string') return '';
  const k = el.tag.lastIndexOf('}');
  return k < 0 ? el.tag : el.tag.slice(k + 1);
}

const _deti = (el, imya) => el.children.filter((x) => _imya_tega(x) === imya);
const _rebenok = (el, imya) => el.children.find((x) => _imya_tega(x) === imya) || null;

function _tekst_si(si) {
  const out = [];
  for (const x of si.children) {
    if (_imya_tega(x) === 't') out.push(x.text || '');
    else if (_imya_tega(x) === 'r') for (const t of x.iter()) if (_imya_tega(t) === 't') out.push(t.text || '');
  }
  return out.join('');
}

const _LIST_PO_NOMERU = re.compile(String.raw`xl/worksheets/sheet(\d+)\.xml$`);

class _Kniga {
  constructor(z) {
    this.z = z;
    this.ostatok = E.PREDEL_KNIGI;
    this.yacheek = E.PREDEL_YACHEEK;
    this.obshchie = [];
    const imena = z.namelist();
    if (imena.includes('xl/sharedStrings.xml')) this.obshchie = _deti(this.xml('xl/sharedStrings.xml'), 'si').map(_tekst_si);
    this.listy = [];
    if (imena.includes('xl/workbook.xml')) {
      const kniga = this.xml('xl/workbook.xml');
      const svyazi = new Map();
      if (imena.includes('xl/_rels/workbook.xml.rels')) {
        for (const r of this.xml('xl/_rels/workbook.xml.rels').children) svyazi.set(r.get('Id'), r.get('Target'));
      }
      const listy = _rebenok(kniga, 'sheets');
      for (const sh of (listy !== null ? _deti(listy, 'sheet') : [])) {
        let rid = sh.get(_RID);
        if (!rid) {
          const k = Object.keys(sh.attrib).find((a) => a.slice(a.lastIndexOf('}') + 1) === 'id');
          rid = k === undefined ? null : sh.attrib[k];
        }
        let cel = svyazi.get(rid) || '';
        cel = cel.startsWith('/') ? str.lstrip(cel, '/') : 'xl/' + cel;
        this.listy.push([sh.get('name') || '', cel]);
      }
    } else {  // книга без описания (её пишут простые программы): листы по номерам файлов
      const nomera = [];
      for (const n of imena) { const m = _LIST_PO_NOMERU.match(n); if (m) nomera.push(pyInt(m.group(1))); }
      nomera.sort((a, b) => a - b);
      this.listy = nomera.map((n) => ['Лист' + n, 'xl/worksheets/sheet' + n + '.xml']);
    }
    if (!this.listy.length) throw new Otkaz('в книге нет листов');
  }

  xml(imya) {
    const info = this.z.namelist().includes(imya) ? this.z.getinfo(imya) : null;
    if (info !== null) {
      this.ostatok -= info.file_size;
      if (this.ostatok < 0) throw new Otkaz('книга распаковывается больше чем в ' + Math.floor(E.PREDEL_KNIGI / MB) + ' МБ — не читаю');
    }
    return xml_iz_arhiva(this.z, imya);
  }

  stroki(cel) {
    const out = [];
    for (const row of this.xml(cel).iter()) {
      if (_imya_tega(row) !== 'row') continue;
      const yach = new Map();
      let sled = 0, max = -1;
      for (const c of _deti(row, 'c')) {
        let j = _stolbec(c.get('r'));
        j = j === null ? sled : j;
        if (j >= E.PREDEL_STOLBCOV) {
          throw new Otkaz('в листе ячейка ' + (c.get('r') || 'без адреса') + ' — дальше последнего столбца Excel (XFD, '
            + E.PREDEL_STOLBCOV + '-й); такую книгу не читаю: пересохраните её в Excel или выгрузите в CSV');
        }
        sled = j + 1;
        const t = c.get('t'), v = _rebenok(c, 'v');
        let znach;
        if (t === 'inlineStr') {
          const is_ = _rebenok(c, 'is');
          znach = is_ !== null ? _tekst_si(is_) : '';
        } else if (v === null) {
          znach = '';
        } else if (t === 's') {
          const i = str.isdigit(v.text || '') ? intIsdigit(v.text) : -1;
          znach = i >= 0 && i < this.obshchie.length ? this.obshchie[i] : '';
        } else if (t === null || t === 'n') {
          znach = _excel_chislo(v.text);
        } else {  // str — текст формулы, b — 1/0, e — ошибка вида #ДЕЛ/0!, d — дата ISO
          znach = v.text || '';
        }
        yach.set(j, znach);
        if (j > max) max = j;
      }
      if (yach.size) {
        this.yacheek -= max + 1;
        if (this.yacheek < 0) {
          throw new Otkaz('в книге больше ' + Math.floor(E.PREDEL_YACHEEK / 1000000) + ' млн ячеек — такую не читаю: '
            + 'выгрузите период короче или нужные столбцы');
        }
        const ryad = [];
        for (let i = 0; i <= max; i++) ryad.push(yach.has(i) ? yach.get(i) : '');
        out.push(ryad);
      }
    }
    return out;
  }
}

function _norm_lista(s) {
  return _PROBELY_VSE.sub(' ', str.strip(pyS(pyBool(s) ? s : '')).toLowerCase().split('ё').join('е'));
}

function chitat_xlsx(istochnik, list_ = null) {
  const z = _otkryt_zip(istochnik);
  const k = new _Kniga(z);
  let imya, cel;
  if (list_ === null || list_ === undefined || list_ === '') {
    [imya, cel] = k.listy[0];
  } else if ((typeof list_ === 'number' && Number.isInteger(list_)) || typeof list_ === 'boolean'
             || (typeof list_ === 'string' && str.isdigit(list_))) {
    const n = typeof list_ === 'string' ? intIsdigit(list_) : Number(list_);
    if (!(n >= 1 && n <= k.listy.length)) {
      throw new Otkaz('в книге «' + _imya(istochnik) + '» листов ' + k.listy.length + ', а нужен ' + n + '-й', istochnik);
    }
    [imya, cel] = k.listy[n - 1];
  } else {
    const nayden = k.listy.filter((l) => _norm_lista(l[0]) === _norm_lista(list_));
    if (!nayden.length) {
      throw new Otkaz('в книге «' + _imya(istochnik) + '» нет листа «' + pyS(list_) + '»; есть: '
        + k.listy.map((l) => l[0]).join(', '), istochnik);
    }
    [imya, cel] = nayden[0];
  }
  return new Tablica(k.stroki(cel), 'xlsx', null, 'xlsx', imya);
}

function chitat_knigu(istochnik) {
  const k = new _Kniga(_otkryt_zip(istochnik));
  return k.listy.map(([imya, cel]) => [imya, k.stroki(cel)]);
}

function chitat_tablicu(put, list_ = null) {
  if (!pyBool(put) || !sovm.ospath.isfile(put)) throw new Otkaz('файла «' + pyS(put) + '» нет', put);
  const nizh = put.toLowerCase();
  if (nizh.endsWith('.xlsx') || nizh.endsWith('.xlsm')) return chitat_xlsx(put, list_);
  if (nizh.endsWith('.xls')) throw new Otkaz('«' + sovm.ospath.basename(put) + '» — старый формат .xls: сохраните как .xlsx или CSV', put);
  return chitat_csv(put);
}

// ---------------------------------------------------------------- экспорт

Object.assign(E, {
  PROBELY, MINUSY, TIRE, PROCHERKI, Otkaz,
  chislo, chislo_ili_net, chislo_i_edinica, procent, chteniya, pohozhe_na_chislo,
  desyatichnaya_znak, znak_fayla, znaki_stolbcov, Nahodka, RX_DATY_V_TEKSTE, RX_CHISLO_V_TEKSTE,
  bez_dat, najti_chisla, pervoe_chislo,
  EXCEL_NOL, Moment, RX_MOMENT, RX_SERIYNOE, poyas, moment, vremya, data, excel_den,
  ZAPAS_CHASOV, RANNIY_POYAS, iz_budushchego,
  NS, Tablica, dekodirovat, razdelitel, chitat_csv, xml_iz_arhiva, chitat_xlsx, chitat_knigu, chitat_tablicu,
  Element, ParseError, ZipFile, BadZipFile, _otkryt_zip, _excel_chislo, _stolbec, _imya_tega, _tekst_si, _Kniga,
  _norm_lista, _bayty, _imya, crc32,
  // служебное, которое зовут модули и тесты
  _probely, _golos, _razryady, pyFloat,
});
