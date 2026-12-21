'use strict';
// Вклады модулей набора в ход гипотез: данные модулей, которые программа читает сама, когда они есть. Перенос
// hyplib/vklady.py на JavaScript (эталон — vklady.py, сверка — js/sluchai/w1-16-hyp стендом js/stend/sverka.cjs).
// Формат vklad.json и смысл его частей — в vklady.py.
//
// Чем отличается от vklady.py:
//   - glob.glob Python — свой обход (glob): «*», «?», «[…]» в любой части пути, имена с точкой в начале — только если
//     часть шаблона с неё начинается, на Windows без учёта регистра (fnmatch через normcase);
//   - словари «путь → …» — Map: ключ-число не уходит вперёд.
const fs = require('fs');
const path = require('path');

function sovmPut() {  // как в kblib: в пакете — tools/sovm, в исходниках — js/sovm репозитория
  const vPakete = path.join(__dirname, '..', 'sovm', 'sovm.cjs');
  if (fs.existsSync(vPakete) || fs.existsSync(path.join(__dirname, '..', '..', '..', 'python.txt'))) return vPakete;
  return path.join(__dirname, '..', '..', '..', '..', 'js', 'sovm', 'sovm.cjs');
}
const { re, json, ospath, dt, pyStr, PyError, isFloat } = require(sovmPut());
const base = require('../kblib/base.cjs');

const V = module.exports;

const ZDES = ospath.dirname(ospath.abspath(__filename));
const KOREN = ospath.dirname(ospath.dirname(ospath.dirname(ZDES)));  // hyplib → tools → backlog → пакет
const MODULI = ospath.join(KOREN, 'modules');
const FAYL = 'vklad.json';
const RX_DATA = re.compile(String.raw`(?<![\d.-])(?:(20\d\d)-(\d\d)-(\d\d)|(\d\d)\.(\d\d)\.(20\d\d))(?![\d-])`);
const RX_ADRES = re.compile(String.raw`https?://\S+|www\.\S+|(?<![\w@.])[\w-]+(?:\.[\w-]+)*\.(?:ru|рф|su|com|org|net|io|info)\b`,
  re.I);

const est = (o, k) => o !== null && typeof o === 'object' && !Array.isArray(o) && Object.prototype.hasOwnProperty.call(o, k);
const get = (o, k, d = null) => (est(o, k) ? o[k] : d);
const slovar = (d) => d !== null && typeof d === 'object' && !Array.isArray(d) &&
  (Object.getPrototypeOf(d) === Object.prototype || Object.getPrototypeOf(d) === null);
const stroka_li = (x) => typeof x === 'string';
const celoe = (x) => typeof x === 'number' && Number.isInteger(x);
function bool(v) {
  if (v === null || v === undefined || v === false || v === '' || v === 0) return false;
  if (Array.isArray(v)) return v.length > 0;
  if (slovar(v)) return json.orderedKeys(v).length > 0;
  if (isFloat(v)) return v.v !== 0;  // PyFloat любой копии sovm — по метке класса
  return true;
}
/** for x in v Python: строка — по знакам, словарь — по ключам, список — как есть. */
function obhod(v) {
  if (Array.isArray(v)) return v;
  if (stroka_li(v)) return [...v];
  if (slovar(v)) return json.orderedKeys(v);
  const tip = v === true || v === false ? 'bool' : celoe(v) ? 'int' : 'float';
  throw new PyError('TypeError', "'" + tip + "' object is not iterable");
}

// ---------------------------------------------------------------- glob.glob

const MAGIC = /[*?[]/;
const normcase = ospath.normcase;

/** fnmatch.translate: шаблон части пути → RegExp. */
function shablon_rx(p) {
  let out = '';
  let i = 0;
  const n = p.length;
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  const escK = (s) => s.replace(/[\]\[\\^-]/g, '\\$&');  // внутри [...]
  while (i < n) {
    const ch = p[i];
    i += 1;
    if (ch === '*') {
      if (!out.endsWith('[\\s\\S]*')) out += '[\\s\\S]*';
    } else if (ch === '?') {
      out += '[\\s\\S]';
    } else if (ch === '[') {
      let j = i;
      if (j < n && p[j] === '!') j += 1;
      if (j < n && p[j] === ']') j += 1;
      while (j < n && p[j] !== ']') j += 1;
      if (j >= n) {
        out += '\\[';
      } else {
        let stuff = p.slice(i, j);
        i = j + 1;
        let neg = false;
        if (stuff.startsWith('!')) { neg = true; stuff = stuff.slice(1); }
        const chasti = [];
        let k = 0;
        while (k < stuff.length) {  // диапазоны «a-z» и одиночные знаки
          if (k + 2 < stuff.length && stuff[k + 1] === '-') {
            if (stuff[k] <= stuff[k + 2]) chasti.push(escK(stuff[k]) + '-' + escK(stuff[k + 2]));
            k += 3;
          } else {
            chasti.push(escK(stuff[k]));
            k += 1;
          }
        }
        if (!chasti.length) out += neg ? '[\\s\\S]' : '(?!)';
        else out += '[' + (neg ? '^' : '') + chasti.join('') + ']';
      }
    } else {
      out += esc(ch);
    }
  }
  return new RegExp('^(?:' + out + ')$', 'u');
}

function _spisok_papki(papka, tolko_papki) {
  let imena;
  try {
    imena = fs.readdirSync(papka || '.', { withFileTypes: true });
  } catch (e) {
    return [];
  }
  return imena.filter((x) => !tolko_papki || x.isDirectory() ||
    (x.isSymbolicLink() && ospath.isdir(ospath.join(papka, x.name)))).map((x) => x.name);
}

function _glob1(papka, chast, tolko_papki) {
  const rx = shablon_rx(normcase(chast));
  return _spisok_papki(papka, tolko_papki).filter((x) => (chast.startsWith('.') || !x.startsWith('.')) &&
    rx.test(normcase(x)));
}

function _glob0(papka, chast) {
  if (chast) return fs.existsSync(ospath.join(papka, chast)) ? [chast] : [];
  return ospath.isdir(papka) ? [chast] : [];
}

/** glob.glob(шаблон) без recursive: список путей в порядке обхода (вызывающий сортирует сам). */
function glob(shablon, tolko_papki = false) {
  const [papka, imya] = ospath.split(shablon);
  if (!MAGIC.test(shablon)) {
    if (imya) return fs.existsSync(shablon) ? [shablon] : [];
    return ospath.isdir(papka) ? [shablon] : [];
  }
  if (!papka) return _glob1(null, imya, tolko_papki);
  const papki = papka !== shablon && MAGIC.test(papka) ? glob(papka, true) : [papka];
  const out = [];
  for (const p of papki) {
    for (const x of MAGIC.test(imya) ? _glob1(p, imya, tolko_papki) : _glob0(p, imya)) out.push(ospath.join(p, x));
  }
  return out;
}

// ---------------------------------------------------------------- вклады

/** JSON файла, как json.load(open(p, encoding='utf-8')); null — не прочитался или не разобрался (OSError, ValueError). */
function _json(p) {
  try {
    const t = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(fs.readFileSync(p))
      .replace(/\r\n?/g, '\n');
    return { d: json.loads(t, { floats: 'tag' }) };
  } catch (e) {
    if (e && (e.code || e.pyType === 'JSONDecodeError' || e instanceof TypeError)) return null;
    throw e;
  }
}

/** [[модуль, вклад]] стоящих модулей с vklad.json, по имени модуля. */
function vse(moduli = null) {
  const papka = moduli || V.MODULI;  // как глобальная модуля Python: её можно сменить снаружи
  const out = [];
  let imena;
  try {
    imena = fs.readdirSync(papka).sort(json.cmpCodepoints);
  } catch (e) {
    return out;
  }
  for (const m of imena) {
    const p = ospath.join(papka, m, FAYL);
    if (!ospath.isfile(p)) continue;
    const r = _json(p);
    if (r && slovar(r.d)) out.push([m, r.d]);
  }
  return out;
}

function _spisok(d, k) {
  const v = get(d, k);
  return (Array.isArray(v) ? v : [v]).filter((x) => slovar(x) && bool(get(x, 'файлы')));
}

/** Map «путь от корня базы → полный путь» по шаблону от корня базы. */
function _fayly(rab, shablon) {
  const koren = base.root(rab);
  const out = new Map();
  for (const p of glob(ospath.join(koren, ...shablon.split('/'))).sort(json.cmpCodepoints)) {
    if (ospath.isfile(p)) out.set(base.nfc(base.rel(koren, p)), p);
  }
  return out;
}

function _srok(rab, v) {
  const s = get(v, 'срок_из');
  if (Array.isArray(s) && s.length === 2) {
    try {
      if (!stroka_li(s[0])) throw new PyError('AttributeError', 'split');
      const r = _json(ospath.join(base.root(rab), ...s[0].split('/')));
      if (r) {
        if (!slovar(r.d)) throw new PyError('AttributeError', 'get');
        const x = stroka_li(s[1]) ? get(r.d, s[1]) : null;
        if (celoe(x) && x > 0) return x;
      }
    } catch (e) {
      if (!(e && e.pyType === 'AttributeError')) throw e;
    }
  }
  return celoe(get(v, 'срок_дней')) ? get(v, 'срок_дней') : null;
}

/** Файлы модулей — источники улик сигналов: Map «путь от корня базы → {put, razdel, chto, modul, data_i_adres,
 * srok}». */
function istochniki(rab, moduli = null) {
  const out = new Map();
  for (const [m, d] of vse(moduli)) {
    for (const v of _spisok(d, 'сигналы')) {
      const razdel = bool(get(v, 'раздел')) ? pyStr(get(v, 'раздел')) : '';
      if (!est(base.FOLDERS, razdel)) continue;
      for (const [rel, p] of _fayly(rab, v['файлы'])) {
        out.set(rel, { put: p, razdel, chto: get(v, 'что') || '', modul: m, data_i_adres: bool(get(v, 'дата_и_адрес')),
          srok: _srok(rab, v) });
      }
    }
  }
  return out;
}

function _data(m) {
  const g = m.groups();
  try {
    return g[0] ? new dt.PyDate(base.pyInt(g[0]), base.pyInt(g[1]), base.pyInt(g[2]))
      : new dt.PyDate(base.pyInt(g[5]), base.pyInt(g[4]), base.pyInt(g[3]));
  } catch (e) {
    if (e && e.pyType === 'ValueError') return null;
    throw e;
  }
}

/** Строка файла, в которой стоит цитата (цитата через строки — весь текст). Цитату сверила улика; здесь — только
 * где она: в строке таблицы за числом цитаты может идти ячейка с числом, и границу числа сверка не признаёт. */
function stroka(tekst, tsitata) {
  const stroki = (tekst || '').split('\n');
  const n = base.norm(tsitata);
  const pervye = stroki.filter((s) => base.quote_ok(tsitata, s));
  const vtorye = pervye.length ? pervye : stroki.filter((s) => n && base.norm(s).includes(n));
  return vtorye.length ? vtorye[0] : (tekst || '');
}

/** [ошибка или '', дата устаревшего значения или ''] для улики из файла модуля. */
function proverit_stroku(ist, tekst, tsitata, segodnya = null) {
  if (!get(ist, 'data_i_adres')) return ['', ''];
  const s = stroka(tekst, tsitata);
  const daty = [...RX_DATA.finditer(s)].map(_data).filter((d) => d);
  if (!daty.length || !RX_ADRES.search(RX_DATA.sub(' ', s))) {
    return ['в строке нет адреса страницы и даты чтения — такое значение в сигнал не берётся', ''];
  }
  const data = daty.reduce((a, b) => (b.toordinal() > a.toordinal() ? b : a));
  const srok = get(ist, 'srok');
  if (srok && (segodnya || dt.PyDate.today()).sub(data).days > srok) return ['', data.isoformat()];
  return ['', ''];
}

/** Самый свежий файл эффекта гипотезы Г<n>: {file (от корня базы), put, nazvat, slova, navyk, pravilo} или null. */
function effekt(rab, n, moduli = null) {
  for (const [, d] of vse(moduli)) {
    for (const v of _spisok(d, 'эффект')) {
      if (!String(v['файлы']).includes('{N}')) continue;
      const fayly = _fayly(rab, v['файлы'].split('{N}').join(String(n)));
      if (fayly.size) {
        const rel = [...fayly.keys()].sort(json.cmpCodepoints).pop();
        const nazvat = obhod(get(v, 'назвать') || []).filter(stroka_li);
        const slova = obhod(get(v, 'слова') || []).filter(stroka_li);
        return { file: rel, put: fayly.get(rel), nazvat, slova: slova.length === nazvat.length ? slova : [],
          navyk: get(v, 'навык') || '', pravilo: stroka_li(get(v, 'правило')) ? v['правило'] : '' };
      }
    }
  }
  return null;
}

/** Навык модуля, который считает эффект гипотезы в деньгах, или ''. */
function navyk_effekta(moduli = null) {
  for (const [, d] of vse(moduli)) {
    for (const v of _spisok(d, 'эффект')) if (bool(get(v, 'навык'))) return v['навык'];
  }
  return '';
}

/** Документ модуля, названный в словах человека (путь от рабочей папки, от корня базы или имя файла):
 * {file (от корня базы), put, chto} или null. */
function dokument_intenta(rab, tekst, moduli = null) {
  const t = base.nfc(tekst || '').split('\\').join('/');
  for (const [, d] of vse(moduli)) {
    for (const v of _spisok(d, 'интент')) {
      const fayly = _fayly(rab, v['файлы']);
      const po_dline = [...fayly.entries()].sort((a, b) => [...b[0]].length - [...a[0]].length);
      for (const [rel, p] of po_dline) {
        const imya = ospath.basename(rel);
        const odno = [...fayly.keys()].filter((x) => ospath.basename(x) === imya).length === 1;
        if (t.includes(rel) || (odno && re.search(String.raw`(?<![\w.-])` + re.escape(imya) + String.raw`(?![\w.-])`, t))) {
          return { file: rel, put: p, chto: get(v, 'что') || '' };
        }
      }
    }
  }
  return null;
}

Object.assign(V, {
  ZDES, KOREN, MODULI, FAYL, RX_DATA, RX_ADRES, vse, _spisok, _fayly, _srok, istochniki, _data, stroka, proverit_stroku,
  effekt, navyk_effekta, dokument_intenta,
  // помощники переноса
  glob, shablon_rx,
});
