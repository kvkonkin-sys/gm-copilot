'use strict';
// «Предприятие сегодня» на JS — перенос zavod.py (эталон — он, рядом): модель страницы из записей модулей производства
// (договор factory-today). Что читается и как связывается — в шапке zavod.py. Node 18+, CommonJS, без пакетов.
//
// Чем JS отличается от Python:
// - Записи и модель — Map (порядок ключей как у dict Python); числа с точкой — PyFloat (read_json common.cjs).
// - Обращения к записям — строгие (pget, pidx, pitems, pobhod): битая запись роняет JS там же, где Python.
// - Словари и множества Python с ключами из записей (ref, record_key, event_ref, (площадка, акт)) — PyDict: ключ по
//   правилу хеша Python (1 == 1.0 == True), список или словарь в ключе — TypeError. Кортеж-ключ — Tup.
// - Сравнения и сортировки — как у Python (pyLt): строка с не-строкой — TypeError; sorted(reverse=True) — устойчиво.
// - NOW — свойство module.exports: тесты ставят его, как zavod.NOW = … в Python.
const fs = require('fs');
const C = require('./common.cjs');
const Z = require('./razbor.cjs');
const { T, KB, today, zony_ploshchadok, pget, pidx, pitems, pobhod, heshiruemoe, ravno, pct, pyStrVse, cmpPy, os_ } = C;
const { PyError, PyFloat, pyRound, re, str, dt, ospath, json } = C._sovm;

const E = module.exports;
const M = (pary) => new Map(pary);

E.CONTRACT = 'factory-today';
E.VERSION = '3';
E.SROK = M([['shop_days', 3], ['finance', 7]]);
E.SROK_OBYCHNO = 30;
E.NOW = null;                              // тесты ставят своё «сейчас» (PyDateTime с поясом)
E.ZONY = new Map();                        // площадка → пояс из профиля предприятия; заполняет collect()

// ключ → (имя словами, модуль, части пути, где искали словами)
E.ISTOCHNIKI = [
  ['profile', 'профиль предприятия', 'enterprise', ['profile.json'], 'профиль предприятия'],
  ['shop_days', 'записи суток цеха', 'shop-floor', ['цех', 'дни', '*.json'], 'записи суток в папке данных утреннего отчёта цеха'],
  ['breakdowns', 'записи поломок', 'shop-floor', ['цех', 'поломки', '*.json'],
    'записи разбора поломок в папке данных утреннего отчёта цеха'],
  ['acts', 'акты о несоответствии', 'quality', ['реестр', '*.json'], 'реестр актов в папке данных качества'],
  ['scrap_money', 'деньги брака по актам', 'quality', ['effekt', 'akt-*.json'], 'записи денег брака в папке данных качества'],
  ['inquiries', 'запросы заказчиков', 'sales', ['запросы', '*', 'форма.json'], 'формы запросов в папке продаж'],
  ['quotes', 'КП', 'sales', ['запросы', '*', 'кп.json'], 'записи КП в папке продаж'],
  ['quote_money', 'ожидаемая выручка по КП', 'sales', ['запросы', '*', 'эффект.json'], 'записи ожидаемой выручки в папке продаж'],
  ['supply', 'выбор поставщика', 'supply', ['*', 'выбор.json'], 'записи выбора в папке запросов поставщикам'],
  ['bids', 'предложения поставщиков', 'supply', ['*', 'предложение-*.json'], 'разобранные предложения в папке запросов поставщикам'],
  ['requests', 'учёт ответов поставщиков', 'supply', ['*', 'учёт.json'], 'записи учёта ответов в папке запросов поставщикам'],
  ['finance', 'деньги производства у финансов', 'co-cfo', ['расчёты', 'производство-*.json'],
    'отчёты «деньги производства» в папке финансов компании'],
];
E.IMYA = M(E.ISTOCHNIKI.map(([k, n]) => [k, n]));
E.RX_PREDLOZHENIE = re.compile(String.raw`^предложение-\d{10}(?:\d{2})?\.json$`);

// ---------------------------------------------------------------- как у Python: ключи, сравнения, числа

/** Кортеж — ключ словаря Python (у списка JS хеша нет: это list). */
class Tup { constructor(...v) { this.v = v; } }

const isInt = (x) => (typeof x === 'number' && Number.isInteger(x)) || typeof x === 'bigint';
const isNum = (x) => typeof x === 'number' || typeof x === 'bigint' || x instanceof PyFloat;   // int, float без bool
const isNumB = (x) => isNum(x) || typeof x === 'boolean';                                       // isinstance(x, (int, float))
const chislo = (x) => (typeof x === 'boolean' ? (x ? 1 : 0) : typeof x === 'bigint' ? Number(x) : Number(x instanceof PyFloat ? x.v : x));

/** Ключ хеша Python: равные по == (1, 1.0, True) — один ключ; список и словарь — TypeError. */
function kluch(x) {
  if (x === null || x === undefined) return 'N';
  if (typeof x === 'string') return 's' + x;
  if (x instanceof Tup) return 't(' + x.v.map(kluch).join(',') + ')';
  if (typeof x === 'bigint') return 'n' + x.toString();
  if (isNumB(x)) {
    const n = chislo(x);
    if (Number.isNaN(n)) return 'nan';
    if (!Number.isFinite(n)) return n > 0 ? 'inf' : '-inf';
    return Number.isInteger(n) ? 'n' + BigInt(n).toString() : 'n' + String(n);
  }
  heshiruemoe(x);
  throw new PyError('TypeError', "unhashable type: '" + C.tipPy(x) + "'");
}

/** dict / set Python с ключами из записей: первый вставленный ключ остаётся, порядок — вставки. */
class PyDict {
  constructor() { this.m = new Map(); }
  has(k) { return this.m.has(kluch(k)); }
  get(k, d = null) { const e = this.m.get(kluch(k)); return e ? e[1] : d; }
  set(k, v) { const q = kluch(k), e = this.m.get(q); if (e) e[1] = v; else this.m.set(q, [k, v]); }
  setdefault(k, v) { const q = kluch(k); if (!this.m.has(q)) this.m.set(q, [k, v]); return this.m.get(q)[1]; }
  add(k) { this.setdefault(k, true); }
  items() { return [...this.m.values()].map(([k, v]) => [k, v]); }
  keys() { return [...this.m.values()].map((e) => e[0]); }
  values() { return [...this.m.values()].map((e) => e[1]); }
  get size() { return this.m.size; }
}

function tipLt(a, b) {
  return new PyError('TypeError', "'<' not supported between instances of '" + C.tipPy(a) + "' and '" + C.tipPy(b) + "'");
}

/** a < b Python: строки — по кодовым точкам, числа (и bool) — по значению, списки и кортежи — по порядку. */
function pyLt(a, b) {
  if (typeof a === 'string' && typeof b === 'string') return cmpPy(a, b) < 0;
  if (isNumB(a) && isNumB(b)) {
    if (typeof a === 'bigint' && typeof b === 'bigint') return a < b;
    return chislo(a) < chislo(b);
  }
  const A = a instanceof Tup ? a.v : a, B = b instanceof Tup ? b.v : b;
  if (Array.isArray(A) && Array.isArray(B) && (a instanceof Tup) === (b instanceof Tup)) {
    for (let i = 0; i < A.length && i < B.length; i++) {
      if (A[i] === B[i] || ravno(A[i], B[i])) continue;
      return pyLt(A[i], B[i]);
    }
    return A.length < B.length;
  }
  if (a instanceof dt.PyDate && b instanceof dt.PyDate) return +a < +b;
  throw tipLt(a, b);
}

/** sorted(a, key, reverse) Python: устойчиво; с reverse равные остаются в исходном порядке. */
function sortPy(a, key = (x) => x, reverse = false) {
  const d = a.map((x) => [key(x), x]);
  d.sort((p, q) => {
    const [x, y] = reverse ? [q[0], p[0]] : [p[0], q[0]];
    return pyLt(x, y) ? -1 : pyLt(y, x) ? 1 : 0;
  });
  return d.map((p) => p[1]);
}

/** max(a, key) Python: первый наибольший; пусто — ValueError. */
function maxPy(a, key = (x) => x) {
  if (!a.length) throw new PyError('ValueError', 'max() iterable argument is empty');
  let best = a[0], bk = key(a[0]);
  for (const x of a.slice(1)) {
    const k = key(x);
    if (pyLt(bk, k)) { best = x; bk = k; }
  }
  return best;
}

/** float(x) Python: числа, bool, строки; прочее — TypeError. */
function flt(x) {
  if (typeof x === 'bigint') {
    const n = Number(x);
    if (!Number.isFinite(n)) throw new PyError('OverflowError', 'int too large to convert to float');
    return n;
  }
  if (isNumB(x)) return chislo(x);
  if (typeof x === 'string') return Z.pyFloat(x);
  throw new PyError('TypeError', "float() argument must be a string or a real number, not '" + C.tipPy(x) + "'");
}

/** x + y Python для int и float: float, если хоть одно float. */
function plus(x, y) {
  if (x instanceof PyFloat || y instanceof PyFloat) return new PyFloat(chislo(x) + chislo(y));
  if (typeof x === 'bigint' || typeof y === 'bigint') return BigInt(x) + BigInt(y);
  return chislo(x) + chislo(y);
}

/** round(x, 2) Python: int остаётся int, float — float. */
function round2(x) {
  if (x instanceof PyFloat) return new PyFloat(pyRound(x.v, 2));
  return x;
}

/** str() Python для значений записей. */
const s_ = (x) => pyStrVse(x === undefined ? null : x);

Object.assign(E, { Tup, PyDict, kluch, pyLt, sortPy, maxPy, flt, plus, round2, isNum, isNumB, isInt, s_ });

// ---------------------------------------------------------------- время

function now() {
  return E.NOW || dt.PyDateTime.now().astimezone();
}

const RX_DEN = re.compile(String.raw`^\d{4}-\d{2}-\d{2}$`);
const RX_VREMYA = re.compile(String.raw`^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}`);

function nePrinyato(e) {
  return e instanceof PyError && e.pyType === 'ValueError';
}

/** Время с поясом → PyDateTime; дата → PyDate; иначе null. */
function parse_ts(v) {
  if (typeof v !== 'string') return null;
  const s = str.strip(v);
  if (RX_DEN.match(s)) {
    try {
      return dt.PyDate.fromisoformat(s);
    } catch (e) {
      if (nePrinyato(e)) return null;
      throw e;
    }
  }
  if (!RX_VREMYA.match(s)) return null;
  let t;
  try {
    t = dt.PyDateTime.fromisoformat(s.split('Z').join('+00:00'));
  } catch (e) {
    if (nePrinyato(e)) return null;
    throw e;
  }
  return t && t.tzinfo ? t : null;
}

function day_of(v) {
  const t = parse_ts(v);
  if (t instanceof dt.PyDateTime) return t.date();
  return t;
}

/** Пояс площадки записи по профилю предприятия; площадка или её пояс неизвестны — null. */
function zona(site) {
  return typeof site === 'string' && E.ZONY.has(site) ? E.ZONY.get(site) : null;
}

/** Из будущего — по правилу набора (razbor.iz_budushchego); подробно — в zavod.py. */
function from_future(v, site = null) {
  const t = parse_ts(v);
  if (t === null) return false;
  return Z.iz_budushchego(t, zona(site), E.NOW || C.NOW || C.TODAY);
}

Object.assign(E, { now, parse_ts, day_of, zona, from_future });

// ---------------------------------------------------------------- поиск и чтение записей

const WIN = process.platform === 'win32';
const nk = (p) => {
  if (typeof p !== 'string') throw new PyError('TypeError', 'expected str, bytes or os.PathLike object, not ' + C.tipPy(p));
  return ospath.normcase(ospath.abspath(p));
};

function module_dirs(module) {
  const out = [];
  for (const p of [ospath.join(KB, '_Моды', module), '.' + module]) {
    if (ospath.isdir(p) && !out.map(nk).includes(nk(p))) out.push(p);
  }
  return out;
}

// glob.glob Python для форм путей набора: «*» и «?» в части; «*» не берёт имён с точкой в начале; на Windows — без
// учёта регистра (fnmatch через normcase). Буквальные части перед маской не проверяются, последняя — по lexists.
const magic = (s) => /[*?[]/.test(s);

function fnmatch(name, pat) {
  const n = WIN ? ospath.normcase(name) : name, p = WIN ? ospath.normcase(pat) : pat;
  const rx = Array.from(p).map((ch) => (ch === '*' ? '[\\s\\S]*' : ch === '?' ? '[\\s\\S]'
    : ch.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&'))).join('');
  return new RegExp('^' + rx + '$', 'u').test(n);
}

function lexists(p) {
  try { fs.lstatSync(p); return true; } catch (e) { return false; }
}

function spisok(d, dironly) {
  let imena;
  try { imena = fs.readdirSync(d); } catch (e) { return []; }
  return dironly ? imena.filter((n) => ospath.isdir(ospath.join(d, n))) : imena;
}

function globPy(d, parts) {
  let cur = [d], bukv = [];
  parts.forEach((part, i) => {
    const posl = i === parts.length - 1;
    if (!magic(part)) {
      bukv.push(part);
      if (posl) cur = cur.map((p) => ospath.join(p, ...bukv)).filter(lexists);
      return;
    }
    const novye = [];
    for (const p0 of cur) {
      const p = bukv.length ? ospath.join(p0, ...bukv) : p0;
      for (const n of spisok(p, !posl)) {
        if (!part.startsWith('.') && n.startsWith('.')) continue;
        if (fnmatch(n, part)) novye.push(ospath.join(p, n));
      }
    }
    cur = novye;
    bukv = [];
  });
  return cur;
}

function files(module, parts) {
  const out = [], seen = new Set();
  for (const d of module_dirs(module)) {
    for (const f of globPy(d, parts).sort(cmpPy)) {
      if (parts[parts.length - 1].startsWith('предложение-') && !E.RX_PREDLOZHENIE.match(ospath.basename(f))) continue;
      const n = nk(f);
      if (!seen.has(n) && ospath.isfile(f)) {
        seen.add(n);
        out.push(f);
      }
    }
  }
  return out;
}

const rel = (p) => C.show(p);

function same_file(a, b) {
  return nk(a) === nk(b);
}

const OSHIBKI_CHTENIYA = ['ValueError', 'JSONDecodeError', 'UnicodeDecodeError'];

/** → [запись, null] или [null, почему не взята]. */
function read(f) {
  let z;
  try {
    let t = C.chitat_tekst(f);
    if (t.startsWith('\ufeff')) t = t.slice(1);                 // utf-8-sig
    z = json.loads(t, { floats: 'tag', maps: true });
  } catch (e) {
    if (e instanceof PyError && e.osError) return [null, pct('файл не открывается: %s', [e.pyType])];
    if (e instanceof PyError && OSHIBKI_CHTENIYA.includes(e.pyType)) return [null, 'файл испорчен: не читается как запись'];
    throw e;
  }
  if (!(z instanceof Map)) return [null, 'файл — не запись по форме набора'];
  return [z, null];
}

function major(v) {
  return s_(v).split('+')[0];
}

/** Нет обязательных полей договора → строка «нет полей: …», иначе null. */
function need(z, fields) {
  const net = fields.filter((p) => { const v = pget(z, p); return v === null || v === ''; });
  return net.length ? pct('нет обязательных полей формы записи: %s', [net.join(', ')]) : null;
}

Object.assign(E, { module_dirs, fnmatch, globPy, files, rel, same_file, read, major, need, _nk: nk });

// ---------------------------------------------------------------- разбор по договорам

const g = pget;
const nePusto = (v) => !(v === null || v === undefined);
const vOdnom = (v, ...dop) => dop.some((x) => (x === null ? v === null || v === undefined : v === x));

function chk_profile(z) {
  if (major(g(z, 'contract_version')) !== '1') return pct('версия профиля %s — читаю 1', [g(z, 'contract_version')]);
  return null;
}

function izBudushchego(z, kk) {
  for (const k of kk) {
    if (from_future(g(z, k), g(z, 'site'))) return pct('%s %s — из будущего: записи не доверяю', [k, g(z, k)]);
  }
  return null;
}

function chk_day(z) {
  if (!vOdnom(g(z, 'contract'), null, 'pulse-day-record')) return pct('запись другой формы: «%s»', [g(z, 'contract')]);
  if (major(g(z, 'contract_version')) !== '1') return pct('версия записи суток %s — читаю 1', [g(z, 'contract_version')]);
  const bad = need(z, ['record_key', 'site', 'production_day', 'run_timestamp']);
  if (bad) return bad;
  if (day_of(g(z, 'production_day')) === null) return pct('сутки «%s» — не дата', [g(z, 'production_day')]);
  if (!(g(z, 'loss_rub') instanceof Map) || !z.has('data_complete')) {
    return 'нет обязательных полей формы записи: loss_rub, data_complete';
  }
  return izBudushchego(z, ['production_day', 'run_timestamp', 'data_as_of']);
}

function chk_breakdown(z) {
  if (major(g(z, 'contract_version')) !== '3') return pct('версия записи поломки %s — читаю 3', [g(z, 'contract_version')]);
  const bad = need(z, ['site', 'asset_id', 'started_at', 'production_day', 'diagnosis_state', 'technician_step']);
  if (bad) return bad;
  if (!(parse_ts(g(z, 'started_at')) instanceof dt.PyDateTime)) {
    return pct('начало остановки «%s» без пояса или не читается', [g(z, 'started_at')]);
  }
  return izBudushchego(z, ['started_at', 'ended_at', 'production_day']);
}

function chk_act(z) {
  if (!['1', '2'].includes(major(g(z, 'contract_version')))) {
    return pct('версия строки реестра %s — читаю 1 и 2', [g(z, 'contract_version')]);
  }
  const bad = need(z, ['record_key', 'ncr_ref', 'site', 'found_at', 'status']);
  if (bad) return bad;
  return izBudushchego(z, ['found_at', 'last_written_at', 'first_recorded_at', 'notified_at']);
}

function chk_scrap(z) {
  if (!vOdnom(g(z, 'contract'), null, 'ncr-effect')) return pct('запись другой формы: «%s»', [g(z, 'contract')]);
  if (major(g(z, 'contract_version')) !== '1') return pct('версия денег брака %s — читаю 1', [g(z, 'contract_version')]);
  const bad = need(z, ['istochnik', 'site', 'data', 'sostoyanie', 'currency']);
  if (bad) return bad;
  if (!s_(pidx(z, 'istochnik')).startsWith('akt:')) return pct('источник «%s» — не акт', [pidx(z, 'istochnik')]);
  if (nePusto(g(z, 'summa')) && !isNumB(g(z, 'summa'))) return 'сумма — не число';
  if (from_future(g(z, 'data'), g(z, 'site'))) return pct('дата находки %s — из будущего: записи не доверяю', [g(z, 'data')]);
  return null;
}

function chk_inquiry(z) {
  if (s_(g(z, 'contract_version')) !== '7+ru.1') return pct('версия формы запроса %s — читаю 7+ru.1', [g(z, 'contract_version')]);
  const bad = need(z, ['ref', 'site', 'received_at']);
  if (bad) return bad;
  if (from_future(g(z, 'received_at'), g(z, 'site'))) {
    return pct('запрос получен %s — из будущего: записи не доверяю', [g(z, 'received_at')]);
  }
  return null;
}

function chk_quote(z) {
  if (!vOdnom(g(z, 'contract'), null, 'quote') || major(g(z, 'contract_version')) !== '1') {
    return pct('запись КП другой формы или версии: %s %s', [g(z, 'contract'), g(z, 'contract_version')]);
  }
  if (!T(g(z, 'ref')) || !Array.isArray(g(z, 'revisions'))) return 'нет обязательных полей формы записи: ref, revisions';
  for (const r of pidx(z, 'revisions')) {
    if (r instanceof Map && from_future(g(r, 'at'), g(z, 'site'))) {
      return pct('редакция %s от %s — из будущего: записи не доверяю', [g(r, 'rev'), g(r, 'at')]);
    }
    for (const [k, slovo] of [['released', 'выпущена'], ['ordered', 'заказ по ней получен'], ['refused', 'заказчик отказался']]) {
      const sob = r instanceof Map ? g(r, k) : null;
      if (sob instanceof Map && from_future(g(sob, 'at'), g(z, 'site'))) {
        return pct('редакция %s %s %s — из будущего: записи не доверяю', [g(r, 'rev'), slovo, g(sob, 'at')]);
      }
    }
  }
  return null;
}

function chk_effect(z) {
  if (!vOdnom(g(z, 'contract'), null, 'quote-effect') || major(g(z, 'contract_version')) !== '1') {
    return pct('эффект КП другой формы или версии: %s %s', [g(z, 'contract'), g(z, 'contract_version')]);
  }
  const bad = need(z, ['istochnik', 'vid', 'sostoyanie', 'currency']);
  if (bad) return bad;
  if (!Array.isArray(g(z, 'varianty'))) return 'нет вариантов по количеству';
  return izBudushchego(z, ['as_of', 'written_at']);
}

function chk_choice(z) {
  if (major(g(z, 'contract_version')) !== '1') return pct('версия записи выбора %s — читаю 1', [g(z, 'contract_version')]);
  const bad = need(z, ['event_ref', 'decision', 'decided_by', 'decided_at']);
  if (bad) return bad;
  if (from_future(g(z, 'decided_at'), g(z, 'site'))) return pct('решение %s — из будущего: записи не доверяю', [g(z, 'decided_at')]);
  return null;
}

function chk_bid(z) {
  if (major(g(z, 'contract_version')) !== '1') return pct('версия предложения %s — читаю 1', [g(z, 'contract_version')]);
  return need(z, ['event_ref', 'bid_ref', 'supplier_inn']);
}

function chk_tracking(z) {
  if (!vOdnom(g(z, 'contract'), null, 'supplier-bid') || major(g(z, 'contract_version')) !== '1') {
    return pct('учёт ответов другой формы или версии: %s %s', [g(z, 'contract'), g(z, 'contract_version')]);
  }
  const bad = need(z, ['event_ref', 'written_at']);
  if (bad) return bad;
  if (!Array.isArray(g(z, 'suppliers'))) return 'нет списка поставщиков (suppliers)';
  return izBudushchego(z, ['written_at', 'rfq_issued_at']);
}

/** Дата получения предложения из будущего: по договору supplier-bid предложение остаётся, не используется дата. */
function bid_future(z) {
  return g(z, 'received_at_from_future') === true || from_future(g(z, 'received_at'), g(z, 'site'));
}

function chk_finance(z) {
  if (g(z, 'id') !== 'производство' || g(z, 'вид') !== 'proizv') return 'не отчёт «деньги производства»';
  if (day_of(g(z, 'дата')) === null || !(g(z, 'итоги') instanceof Map) || !Array.isArray(g(z, 'записи'))) {
    return 'нет полей отчёта: дата, итоги, записи';
  }
  if (from_future(g(z, 'дата'))) return pct('отчёт от %s — из будущего: не доверяю', [g(z, 'дата')]);
  return null;
}

E.PROVERKA = M([['profile', chk_profile], ['shop_days', chk_day], ['breakdowns', chk_breakdown], ['acts', chk_act],
  ['scrap_money', chk_scrap], ['inquiries', chk_inquiry], ['quotes', chk_quote], ['quote_money', chk_effect],
  ['supply', chk_choice], ['bids', chk_bid], ['requests', chk_tracking], ['finance', chk_finance]]);

Object.assign(E, { chk_profile, chk_day, chk_breakdown, chk_act, chk_scrap, chk_inquiry, chk_quote, chk_effect, chk_choice,
  chk_bid, chk_tracking, bid_future, chk_finance });

const maxDat = (dd) => (dd.length ? maxPy(dd) : null);

/** Дата, на которую верна запись: по ней — свежесть источника. */
function as_of(key, z) {
  const ili = (...kk) => { for (const k of kk) { const d = day_of(g(z, k)); if (d) return d; } return null; };
  if (key === 'shop_days') return day_of(g(z, 'production_day'));
  if (key === 'breakdowns') return ili('ended_at', 'started_at');
  if (key === 'acts') return ili('last_written_at', 'found_at');
  if (key === 'scrap_money') return day_of(g(z, 'data'));
  if (key === 'inquiries') return day_of(g(z, 'received_at'));
  if (key === 'quotes') {
    const rr = T(g(z, 'revisions')) ? pobhod(g(z, 'revisions')) : [];
    return maxDat(rr.filter((r) => r instanceof Map).map((r) => day_of(g(r, 'at'))).filter((d) => d));
  }
  if (key === 'quote_money') return ili('as_of', 'written_at');
  if (key === 'supply') return day_of(g(z, 'decided_at'));
  if (key === 'bids') return bid_future(z) ? null : day_of(g(z, 'received_at'));
  if (key === 'requests') return day_of(g(z, 'written_at'));
  if (key === 'finance') return day_of(g(z, 'дата'));
  return null;
}

/** Все источники → [{ключ: [[файл, запись]]}, строки sources[], not_taken[]]. */
function collect() {
  const vzyato = new Map(), sources = [], ne = [];
  E.ZONY.clear();
  for (const [key, name, module, parts, where] of E.ISTOCHNIKI) {
    let took = [], bad = 0;
    const notes = [];
    for (const f of files(module, parts)) {
      let [z, why] = read(f);
      why = why || E.PROVERKA.get(key)(z);
      if (why) {
        bad += 1;
        ne.push(M([['source', name], ['file', rel(f)], ['why', why]]));
        continue;
      }
      took.push([f, z]);
      if (key === 'bids' && bid_future(z)) {
        notes.push(pct('предложение %s: дата получения %s позже сегодняшней — дата не принята, предложение учтено',
          [pidx(z, 'bid_ref'), fmt_ts(g(z, 'received_at'))]));
      }
    }
    if (key === 'profile' && took.length) {      // профиль — первый источник: по его поясам судят даты остальных
      for (const [k, v] of zony_ploshchadok(took[0][1])) E.ZONY.set(k, v);
    }
    if (key === 'shop_days') [took, bad] = _one_per_key(took, ne, name, bad);
    vzyato.set(key, took);
    const last = maxDat(took.map(([, z]) => as_of(key, z)).filter((d) => d));
    const srok = E.SROK.has(key) ? E.SROK.get(key) : E.SROK_OBYCHNO;
    const state = !took.length ? 'empty' : (key !== 'profile' && last && today().sub(last).days > srok ? 'stale' : 'ok');
    sources.push(M([['key', key], ['name', name], ['state', state], ['records', took.length],
      ['as_of', last ? last.isoformat() : null], ['where', where], ['not_taken', bad], ['notes', notes],
      ['srok_days', key === 'profile' ? null : srok]]));
  }
  return [vzyato, sources, ne];
}

/** Две записи суток с одним ключом (файл скопировали руками) — назвать обе, не брать ни одну (договор). */
function _one_per_key(took, ne, name, bad) {
  const by = new PyDict();
  for (const [f, z] of took) by.setdefault(pidx(z, 'record_key'), []).push([f, z]);
  const out = [];
  for (const [k, zz] of by.items()) {
    if (zz.length > 1) {
      for (const [f] of zz) {
        bad += 1;
        ne.push(M([['source', name], ['file', rel(f)], ['why', pct('две записи «%s» — не беру ни одну', [k])]]));
      }
    } else out.push(zz[0]);
  }
  return [out, bad];
}

Object.assign(E, { as_of, collect, _one_per_key });

// ---------------------------------------------------------------- числа и время словами (общие для модели и вида)

function rub(x) {
  if (x === null || x === undefined) return 'нет данных';
  const v = pyRound(flt(x), 2);
  const a = Math.abs(v);
  const cel = C.pyInt(a);
  const celS = (Number.isSafeInteger(cel) ? String(cel) : BigInt(Math.trunc(a)).toString()).replace(/\B(?=(\d{3})+$)/g, ' ');
  const drob = pyRound((a - Math.trunc(a)) * 100);
  return (v < 0 ? '-' : '') + celS + (drob ? pct(',%02d', [drob]) : '');
}

function fmt_ts(v) {
  const t = parse_ts(v);
  if (t instanceof dt.PyDateTime) return t.strftime('%d.%m.%Y %H:%M');
  if (t instanceof dt.PyDate) return t.strftime('%d.%m.%Y');
  return 'нет данных';
}

Object.assign(E, { rub, fmt_ts });

// ---------------------------------------------------------------- сборка модели

const I = pidx;
const geq = (a, b) => !pyLt(a, b);                     // a >= b: строки и числа — полный порядок
const leq = (a, b) => !pyLt(b, a);
const ili = (...v) => { for (let i = 0; i < v.length - 1; i++) if (T(v[i])) return v[i]; return v[v.length - 1]; };
const nn = (v) => (v === undefined ? null : v);

/** Модель страницы по договору factory-today. */
function build() {
  const [V, sources, not_taken] = collect();
  const prof = V.get('profile').length ? V.get('profile')[0][1] : new Map();
  const sites = g(prof, 'sites') instanceof Map ? [...g(prof, 'sites').keys()] : [];
  const days = sortPy(V.get('shop_days').map(([, z]) => z), (z) => new Tup(I(z, 'production_day'), I(z, 'site')), true);
  const last_day = days.length ? day_of(I(days[0], 'production_day')) : null;
  let period = null;
  if (last_day) {
    period = M([['day_from', last_day.sub(new dt.PyTimedelta({ days: 6 })).isoformat()], ['day_to', last_day.isoformat()]]);
  }
  for (const z of days) if (!C.vIn(I(z, 'site'), sites)) sites.push(I(z, 'site'));
  const fin = _finance(V.get('finance'));
  const in_fin = fin ? fin.files : null;
  const [breakdowns, safety, replaced, earlier] = _breakdowns(V.get('breakdowns'), period);
  not_taken.push(...replaced);
  const shop = days.filter((z) => period && geq(I(z, 'production_day'), period.get('day_from'))).map(_day);
  const money_by_act = _scrap_money(V.get('scrap_money'), in_fin);
  const acts = _acts(V.get('acts'), money_by_act);
  const sales = _sales(V.get('inquiries'), V.get('quotes'), V.get('quote_money'), in_fin);
  const supply = _supply(V.get('supply'), V.get('bids'), V.get('requests'));
  const m = M([['contract', E.CONTRACT], ['contract_version', E.VERSION], ['day', today().isoformat()],
    ['built_at', now().replace({ microsecond: 0 }).isoformat()], ['company', ili(g(prof, 'company'), null)],
    ['sites', sites], ['period', period], ['sources', sources], ['safety', safety], ['breakdowns', breakdowns],
    ['breakdowns_earlier', earlier], ['shop', shop], ['acts', acts], ['sales', sales], ['supply', supply]]);
  m.set('money', _money(fin, V, money_by_act, sales));
  m.set('links', _links(V, days, breakdowns, acts, sales, supply, fin));
  m.set('not_taken', not_taken);
  return m;
}

/** Самый свежий отчёт «деньги производства» → {день, устарел ли, итоги, записи, файлы записей} или null. */
function _finance(took) {
  if (!took.length) return null;
  const [, z] = maxPy(took, (fz) => new Tup(I(fz[1], 'дата'), fz[0]));
  const d = day_of(I(z, 'дата'));
  const files_ = new Map();
  for (const r of I(z, 'записи')) {
    if (r instanceof Map && T(g(r, 'файл'))) files_.set(nk(I(r, 'файл')), r);
  }
  return { day: d.isoformat(), stale: today().sub(d).days > E.SROK.get('finance'), itogi: I(z, 'итоги'),
    records: I(z, 'записи'), files: files_ };
}

/** Запись в отчёте финансов: true / false; отчёта нет — null. */
function _seen(in_fin, f) {
  if (in_fin === null || in_fin === undefined) return null;
  return in_fin.has(nk(f));
}

/** Живые записи поломок — правило в zavod.py (_breakdowns). */
function _breakdowns(took, period) {
  const safety = [], replaced = [];
  let out = [], earlier = 0;
  const nachalo = period ? period.get('day_from') : today().sub(new dt.PyTimedelta({ days: 6 })).isoformat();
  for (const [f, z] of took) {
    if (g(z, 'diagnosis_state') === 'superseded') {
      replaced.push(M([['source', E.IMYA.get('breakdowns')], ['file', rel(f)],
        ['why', pct('заменена новым разбором той же остановки (%s)', [ili(g(z, 'superseded_by'), 'чем — не записано')])]]));
      continue;
    }
    const sf = g(z, 'safety_flagged');
    const safe = sf === true ? 'threat' : sf === false ? 'none' : 'unknown';
    const is_open = !T(g(z, 'ended_at'));
    const recent = geq(I(z, 'production_day'), nachalo);
    if (!(is_open || recent || safe !== 'none' || I(z, 'technician_step') === 'pending')) {
      earlier += 1;
      continue;
    }
    const d = g(z, 'duration_minutes');
    const end = day_of(g(z, 'ended_at'));
    out.push(M([['asset', I(z, 'asset_id')], ['site', I(z, 'site')], ['started_at', I(z, 'started_at')],
      ['production_day', I(z, 'production_day')], ['open', is_open], ['end_day', end instanceof dt.PyDate ? end.isoformat() : null],
      ['duration_minutes', isNum(d) ? d : null], ['cause', ili(g(z, 'leading_cause'), null)],
      ['cause_state', I(z, 'diagnosis_state')], ['technician_step', I(z, 'technician_step')], ['safety', safe],
      ['file', rel(f)]]));
    if (safe !== 'none') {
      safety.push(M([['asset', I(z, 'asset_id')], ['site', I(z, 'site')], ['state', safe], ['started_at', I(z, 'started_at')],
        ['reason', ili(g(z, 'safety_reason'), null)]]));
    }
  }
  out = sortPy(out, (r) => new Tup(r.get('safety') === 'none', !r.get('open'), r.get('started_at')));
  const safety2 = sortPy(safety, (r) => new Tup(r.get('state') !== 'threat', r.get('started_at')));
  return [out, safety2, replaced, earlier];
}

function _num(v) {
  return isNum(v) ? v : null;
}

function _day(z) {
  const loss = ili(g(z, 'loss_rub'), new Map());
  const un = [];
  for (const x of pobhod(ili(g(z, 'unpriced'), []))) {
    un.push(x instanceof Map ? pct('%s: %s', [ili(g(x, 'item'), '?'), ili(g(x, 'why'), 'причина не названа')]) : s_(x));
  }
  const ex = pobhod(ili(g(z, 'exceptions'), [])).filter((x) => x instanceof Map).map((x) => M([['ref', g(x, 'ref')],
    ['kind', g(x, 'kind')], ['impact', g(x, 'commitment_impact')],
    ['mes_end', typeof g(x, 'mes_end') === 'string' ? g(x, 'mes_end') : null]]));
  const slov = (k) => (g(z, k) instanceof Map ? g(z, k) : null);
  return M([['site', I(z, 'site')], ['day', I(z, 'production_day')], ['complete', g(z, 'data_complete') === true],
    ['gaps', pobhod(ili(g(z, 'gaps'), [])).map(s_)], ['planned', slov('planned_qty')], ['actual', slov('actual_qty')],
    ['oee', _num(g(z, 'oee'))], ['availability', _num(g(z, 'availability'))], ['performance', _num(g(z, 'performance'))],
    ['quality', _num(g(z, 'quality'))], ['open_outages', _num(g(z, 'open_outages'))],
    ['downtime_minutes', _num(g(z, 'downtime_minutes_total'))], ['loss_scrap_rub', _num(g(loss, 'scrap'))],
    ['loss_downtime_rub', _num(g(loss, 'downtime'))], ['unpriced', un], ['exceptions', ex], ['data_as_of', g(z, 'data_as_of')]]);
}

Object.assign(E, { build, _finance, _seen, _breakdowns, _num, _day });

/** Деньги брака по номеру акта (из записи качества) — с пометкой, видел ли их отчёт финансов. Ключ — (площадка, акт). */
function _scrap_money(took, in_fin) {
  const out = new PyDict();
  for (const [f, z] of took) {
    const akt = s_(I(z, 'istochnik')).slice(4);
    out.set(new Tup(I(z, 'site'), akt), M([['summa', _num(g(z, 'summa'))], ['ne_menee', g(z, 'summa_ne_menee') === true],
      ['state', ravno(I(z, 'sostoyanie'), 'podtverzhdeno') ? 'confirmed' : 'estimate'], ['in_finance', _seen(in_fin, f)],
      ['file', rel(f)], ['osnova', g(z, 'osnova')]]));
  }
  return out;
}

function _acts(took, money) {
  let out = [];
  for (const [, z] of took) {
    const mo = money.get(new Tup(I(z, 'site'), I(z, 'ncr_ref')));
    out.push(M([['ncr_ref', I(z, 'ncr_ref')], ['site', I(z, 'site')],
      ['part', ili(g(z, 'part_number_verbatim'), g(z, 'part_number'), 'нет данных')],
      ['found_at', I(z, 'found_at')], ['summary', ili(g(z, 'summary'), 'нет данных')], ['status', I(z, 'status')],
      ['eight_d_step', ili(g(z, 'eight_d_step'), null)], ['leading_cause', ili(g(z, 'leading_cause'), null)],
      ['due_date', ili(g(z, 'due_date'), null)], ['owner', ili(g(z, 'owner'), null)],
      ['customers', pobhod(ili(g(z, 'customers'), [])).map(s_)], ['escape_clock', ili(g(z, 'escape_clock'), null)],
      ['escape_clock_unknown', g(z, 'escape_clock_unknown') === true],
      ['notified', T(g(z, 'notified_at')) ? M([['at', I(z, 'notified_at')], ['by', ili(g(z, 'notified_by'), null)]]) : null],
      ['effekt_ref', ili(g(z, 'effekt_ref'), null)], ['money', T(mo) ? new Map(mo) : null]]));
  }
  out = sortPy(out, (a) => a.get('found_at'), true);
  out = sortPy(out, (a) => a.get('status') === 'closed');      // открытые первыми, внутри — новые первыми
  return out;
}

const RX_KP = re.compile(String.raw`^kp:(.+)-(\d+)$`);

function _sales(forms, quotes, effects, in_fin) {
  const by = new PyDict();
  for (const [, z] of forms) by.setdefault(I(z, 'ref'), new Map()).set('form', z);
  for (const [, z] of quotes) by.setdefault(I(z, 'ref'), new Map()).set('kp', z);
  for (const [f, z] of effects) {
    const m = RX_KP.match(s_(I(z, 'istochnik')));
    if (m) by.setdefault(m.group(1), new Map()).set('eff', [f, z]);
  }
  let out = [];
  for (const [ref, d] of by.items()) {
    const form = ili(d.get('form') || null, new Map()), kp = ili(d.get('kp') || null, new Map()), eff = d.get('eff') || null;
    const released = pobhod(ili(g(kp, 'revisions'), [])).filter((r) => r instanceof Map && T(g(r, 'released')));
    let q = null;
    if (released.length) {
      const r = released[released.length - 1];
      q = M([['rev', g(r, 'rev')], ['released_at', g(I(r, 'released'), 'at')], ['released_by', g(I(r, 'released'), 'by')]]);
    }
    let refused = null;
    const rf = released.length ? g(released[released.length - 1], 'refused') : null;
    if (rf instanceof Map) refused = M([['at', g(rf, 'at')], ['by', g(rf, 'by')], ['reason', ili(g(rf, 'reason'), null)]]);
    let order = null;
    let od = eff ? g(eff[1], 'order') : null;
    if (!T(od)) {
      od = null;
      for (const r of [...released].reverse()) if (T(g(r, 'ordered'))) { od = g(r, 'ordered'); break; }
    }
    if (od instanceof Map) order = M(['line', 'qty', 'uom', 'by', 'at'].map((k) => [k, g(od, k)]));
    const variants = [];
    if (eff) {
      for (const v of pobhod(ili(g(eff[1], 'varianty'), []))) {
        if (v instanceof Map) {
          variants.push(M([['line', g(v, 'line')], ['qty', _num(g(v, 'qty'))], ['uom', ili(g(v, 'uom'), '')],
            ['summa', _num(g(v, 'summa'))]]));
        }
      }
    }
    const step = g(form, 'step');
    out.push(M([['ref', ref], ['customer', ili(g(form, 'customer'), g(kp, 'customer'), null)],
      ['site', ili(g(form, 'site'), eff ? g(eff[1], 'site') : null)], ['received_at', g(form, 'received_at')],
      ['deadline', g(form, 'response_deadline')], ['step', isInt(step) || typeof step === 'boolean' ? step : null],
      ['decision', ili(g(form, 'bid_decision_state'), null)], ['state', g(form, 'inquiry_state')],
      ['waiting_on', ili(g(form, 'waiting_on'), null)], ['quote', q], ['order', order], ['refused', refused],
      ['variants', variants], ['in_finance', eff ? _seen(in_fin, eff[0]) : null],
      ['effect_state', eff ? I(eff[1], 'sostoyanie') : null], ['effect_file', eff ? rel(eff[0]) : null]]));
  }
  out = sortPy(out, (s) => s_(ili(s.get('received_at'), '')), true);
  return out;
}

function _supply(choices, bids, requests = []) {
  const by = new PyDict();
  const nov = (z) => M([['bids', 0], ['site', g(z, 'site')]]);
  for (const [, z] of bids) {
    const d = by.setdefault(I(z, 'event_ref'), nov(z));
    d.set('bids', d.get('bids') + 1);
    C.setdefault(d, 'answered', new PyDict()).add(s_(g(z, 'supplier_inn')));
  }
  for (const [, z] of choices) by.setdefault(I(z, 'event_ref'), nov(z)).set('choice', z);
  for (const [, z] of requests) by.setdefault(I(z, 'event_ref'), nov(z)).set('uchet', z);
  const out = [];
  for (const [ev, d] of sortPy(by.items(), (kv) => new Tup(kv[0], kv[1]))) {
    const c = ili(d.get('choice') || null, new Map());
    const tr = g(c, 'triggered_by') instanceof Map ? g(c, 'triggered_by') : new Map();
    const row = M([['event_ref', ev], ['site', d.get('site')], ['decision', ili(g(c, 'decision'), null)],
      ['suppliers', pobhod(ili(g(c, 'awarded'), [])).filter((a) => a instanceof Map)
        .map((a) => s_(ili(g(a, 'supplier_name'), g(a, 'supplier_inn'))))],
      ['bids', d.get('bids')], ['trigger', ili(g(tr, 'kind'), null)],
      ['trigger_ref', ili(g(tr, 'inquiry_ref'), g(tr, 'ref'), null)], ['decided_by', g(c, 'decided_by')],
      ['decided_at', g(c, 'decided_at')], ['payment_terms', g(c, 'payment_terms')]]);
    for (const [k, v] of _otvety(d.get('uchet') || null, d.get('answered') || new PyDict())) row.set(k, v);
    out.push(row);
  }
  return out;
}

/** Учёт ответов поставщиков: кому запрос ушёл и кто к сроку не ответил (правило — в zavod.py, _otvety). */
function _otvety(u, answered) {
  if (!T(u)) return M([['requested', null], ['response_due', null], ['no_answer', []]]);
  const sent = I(u, 'suppliers').filter((s) => s instanceof Map && T(g(s, 'sent_at')));
  const molchat = [];
  for (const s of sent) {
    const srok = day_of(ili(g(s, 'due'), g(u, 'response_due')));
    if (answered.has(s_(g(s, 'inn'))) || T(g(s, 'declined')) || !srok || +srok >= +today()) continue;
    molchat.push(s_(ili(g(s, 'name'), g(s, 'inn'))));
  }
  return M([['requested', sent.length], ['response_due', ili(g(u, 'response_due'), null)], ['no_answer', molchat]]);
}

Object.assign(E, { _scrap_money, _acts, _sales, _supply, _otvety });

const sortItems = (m) => sortPy(pitems(m), (kv) => new Tup(kv[0], kv[1]));

function _money(fin, V, money_by_act, sales) {
  const m = M([['report_day', fin ? fin.day : null], ['report_stale', !!(fin && fin.stale)], ['shop', []], ['acts', null],
    ['checks', []], ['outside', []]]);
  if (fin) {
    for (const [site, it] of sortItems(ili(g(fin.itogi, 'цех'), new Map()))) {
      if (it instanceof Map) {
        m.get('shop').push(M([['site', site], ['confirmed', _num(g(it, 'подтверждено'))],
          ['days_confirmed', g(it, 'суток_подтверждено')], ['estimate', _num(g(it, 'оценка'))],
          ['days_estimate', g(it, 'суток_оценка')], ['days_unpriced', g(it, 'суток_не_оценено')]]));
      }
    }
    const a = g(fin.itogi, 'акты');
    if (a instanceof Map) {
      m.set('acts', M([['confirmed', _num(g(a, 'подтверждено'))], ['confirmed_min', g(a, 'подтверждено_не_менее') === true],
        ['estimate', _num(g(a, 'оценка'))], ['estimate_min', g(a, 'оценка_не_менее') === true], ['unpriced', g(a, 'не_оценено')]]));
    }
    m.set('checks', _checks(fin, V, money_by_act));
  }
  for (const [key, mo] of sortPy(money_by_act.items(), (kv) => new Tup(kv[0], kv[1]))) {
    if (mo.get('in_finance') === false) m.get('outside').push(pct('брак по акту %s', [key.v[1]]));
  }
  for (const s of sales) {
    if (s.get('in_finance') === false) m.get('outside').push(pct('ожидаемая выручка по КП %s', [s.get('ref')]));
  }
  for (const [f, z] of V.get('shop_days')) {
    if (fin && !_seen(fin.files, f)) m.get('outside').push(pct('сутки цеха «%s» %s', [I(z, 'site'), I(z, 'production_day')]));
  }
  return m;
}

function _close(a, b) {
  return a !== null && a !== undefined && b !== null && b !== undefined && Math.abs(flt(a) - flt(b)) < 0.005;
}

const plusRound = (s, x) => round2(plus(T(s) ? s : 0, x));

/** Суммы из записей модулей, которые отчёт финансов взял, — против его итогов (правило — в zavod.py, _checks). */
function _checks(fin, V, money_by_act) {
  const out = [];
  const state_of = new Map([...fin.files].map(([k, r]) => [k, s_(ili(g(r, 'состояние'), ''))]));
  const sverka = (sums, it, pary) => {
    for (const [kk, what] of pary) {
      if (sums[kk] !== null || nePusto(g(it, kk))) {
        out.push(M([['what', what], ['modules', sums[kk]], ['finance', _num(g(it, kk))],
          ['state', _close(sums[kk], g(it, kk)) ? 'match' : 'mismatch']]));
      }
    }
  };
  const a = g(fin.itogi, 'акты');
  if (a instanceof Map) {
    const sums = { 'подтверждено': null, 'оценка': null };
    for (const mo of money_by_act.values()) {
      const k = nk(mo.get('file'));
      if (state_of.has(k) && mo.get('summa') !== null) {
        const kk = state_of.get(k) === 'подтверждено' ? 'подтверждено' : 'оценка';
        sums[kk] = plusRound(sums[kk], mo.get('summa'));
      }
    }
    sverka(sums, a, [['подтверждено', 'брак по актам, подтверждено'], ['оценка', 'брак по актам, оценка']]);
  }
  const cex = ili(g(fin.itogi, 'цех'), new Map());
  for (const [site, it] of sortItems(cex)) {
    if (!(it instanceof Map)) continue;
    const sums = { 'подтверждено': null, 'оценка': null };
    for (const [f, z] of V.get('shop_days')) {
      const k = nk(f);
      if (!ravno(I(z, 'site'), site) || !state_of.has(k) || state_of.get(k) === 'не оценено') continue;
      const loss = ili(g(z, 'loss_rub'), new Map());
      let s = 0;
      for (const x of ['scrap', 'downtime']) if (_num(g(loss, x)) !== null) s = plus(s, new PyFloat(flt(I(loss, x))));
      const kk = state_of.get(k) === 'подтверждено' ? 'подтверждено' : 'оценка';
      sums[kk] = plusRound(sums[kk], s);
    }
    sverka(sums, it, [['подтверждено', pct('потери цеха «%s», подтверждено', [site])],
      ['оценка', pct('потери цеха «%s», оценка', [site])]]);
  }
  return out;
}

function _dd(v) {
  const d = day_of(v);
  return d ? d.strftime('%d.%m.%Y') : 'нет данных';
}

/** Момент для сравнения: время с поясом — секунды эпохи; без пояса или не время — 0. */
function _ts(v) {
  const t = parse_ts(v);
  return t instanceof dt.PyDateTime && t.tzinfo ? new PyFloat(t.timestamp()) : 0;
}

Object.assign(E, { _money, _close, _checks, _dd, _ts });

const svyaz = (kind, state, source, by, text) => M([['kind', kind], ['state', state], ['source', source], ['by', by], ['text', text]]);
const isklyucheniya = (z) => pobhod(ili(g(z, 'exceptions'), []));

function _links(V, days, breakdowns, acts, sales, supply, fin) {
  const L = [];
  const when = fin ? pct('в деньгах производства у финансов (отчёт от %s)', [_dd(fin.day)]) : null;
  // акт → деньги брака → деньги производства у финансов
  for (const a of acts) {
    const mo = I(a, 'money');
    if (!T(mo)) {
      L.push(svyaz('scrap_in_money', 'no', pct('акт %s', [I(a, 'ncr_ref')]), 'effekt_ref строки реестра',
        pct('Акт %s: записи денег брака нет — брак по акту в рублях не оценён.', [I(a, 'ncr_ref')])));
      continue;
    }
    const summa = I(mo, 'summa') === null ? 'нет данных'
      : pct('%s%s руб', [T(I(mo, 'ne_menee')) ? 'не менее ' : '', rub(I(mo, 'summa'))]);
    const sost = I(mo, 'state') === 'confirmed' ? 'подтверждено' : 'оценка';
    let t, st;
    if (I(mo, 'in_finance') === true) {
      [t, st] = [pct('Брак по акту %s — %s (%s) — уже %s.', [I(a, 'ncr_ref'), summa, sost, when]), 'yes'];
    } else if (I(mo, 'in_finance') === false) {
      [t, st] = [pct('Брак по акту %s — %s (%s) — ещё не в деньгах производства: отчёт финансов от %s его не видел.',
        [I(a, 'ncr_ref'), summa, sost, _dd(fin.day)]), 'no'];
    } else {
      [t, st] = [pct('Брак по акту %s — %s (%s) — в деньгах производства его нет: финансы деньги производства ещё ' +
        'не собирали.', [I(a, 'ncr_ref'), summa, sost]), 'no'];
    }
    L.push(svyaz('scrap_in_money', st, pct('акт %s', [I(a, 'ncr_ref')]),
      'effekt_ref строки реестра и файл записи в отчёте финансов', t));
  }
  // поломка → сутки цеха: исключение «станок стоит» с тем же станком; сутки — одной поломке (подробно — zavod.py)
  const chya = (z, asset) => {
    const cand = breakdowns.filter((x) => ravno(x.get('site'), I(z, 'site')) && ravno(x.get('asset'), asset) &&
      leq(x.get('production_day'), I(z, 'production_day')) &&
      (x.get('open') || geq(ili(x.get('end_day'), x.get('production_day')), I(z, 'production_day'))));
    return cand.length ? maxPy(cand, (x) => _ts(x.get('started_at'))) : null;
  };
  for (const b of breakdowns) {
    const hit = days.filter((z) => ravno(I(z, 'site'), b.get('site')) && geq(I(z, 'production_day'), b.get('production_day')) &&
      isklyucheniya(z).some((x) => x instanceof Map && g(x, 'kind') === 'machine_down' && ravno(g(x, 'ref'), b.get('asset'))) &&
      chya(z, b.get('asset')) === b);
    const same = days.filter((z) => ravno(I(z, 'site'), b.get('site')) && ravno(I(z, 'production_day'), b.get('production_day')));
    const src = pct('станок %s, поломка с %s', [b.get('asset'), fmt_ts(b.get('started_at'))]);
    if (hit.length) {
      const dd = sortPy(hit, (z) => I(z, 'production_day')).map((z) => _dd(I(z, 'production_day'))).join(', ');
      L.push(svyaz('breakdown_in_day', 'yes', src, 'exceptions[].ref записи суток = asset_id записи поломки',
        pct('Простой станка %s в сутках %s — из поломки %s: в записи суток он стоит.', [b.get('asset'), dd, fmt_ts(b.get('started_at'))])));
    } else if (same.length) {
      L.push(svyaz('breakdown_in_day', 'no', src, 'exceptions[].ref записи суток',
        pct('Поломка станка %s от %s: в записи суток %s этот станок не назван — связь по записям не прослеживается.',
          [b.get('asset'), fmt_ts(b.get('started_at')), _dd(b.get('production_day'))])));
    } else {
      L.push(svyaz('breakdown_in_day', 'no', src, 'production_day и site',
        pct('Поломка станка %s от %s: записи суток %s нет — утренний отчёт за эти сутки не записан.',
          [b.get('asset'), fmt_ts(b.get('started_at')), _dd(b.get('production_day'))])));
    }
  }
  // акт → удержание по качеству в записи суток
  for (const a of acts) {
    const hit = days.filter((z) => ravno(I(z, 'site'), I(a, 'site')) && isklyucheniya(z).some((x) => x instanceof Map &&
      g(x, 'kind') === 'quality_hold' && ravno(g(x, 'ref'), I(a, 'ncr_ref'))));
    if (hit.length) {
      const z = maxPy(hit, (z) => I(z, 'production_day'));
      const x = pobhod(I(z, 'exceptions')).find((x) => ravno(g(x, 'ref'), I(a, 'ncr_ref')) && g(x, 'kind') === 'quality_hold');
      L.push(svyaz('act_holds_order', 'yes', pct('акт %s', [I(a, 'ncr_ref')]), 'exceptions[].ref записи суток = ncr_ref',
        pct('Акт %s держит отгрузку: в записи суток %s — удержание по качеству (%s).',
          [I(a, 'ncr_ref'), _dd(I(z, 'production_day')), ili(g(x, 'commitment_impact'), 'кого касается — не записано')])));
    }
  }
  // КП → ожидаемая выручка у финансов
  for (const s of sales) {
    if (!T(s.get('effect_file'))) continue;            // КП не выпущено — ожидаемой выручки нет, связывать нечего
    const kp = pct('КП %s%s', [s.get('ref'), T(s.get('quote')) ? pct(', ред. %s', [I(s.get('quote'), 'rev')]) : '']);
    let t;
    if (s.get('in_finance') === true) {
      t = pct('%s — %s как ожидаемая выручка (%s).', [kp, when, T(s.get('order')) ? 'заказ получен' : 'оценка: заказа нет']);
    } else {
      t = fin ? pct('%s — ещё не в деньгах производства: отчёт финансов от %s его не видел.', [kp, _dd(fin.day)])
        : pct('%s — в деньгах производства нет: финансы деньги производства ещё не собирали.', [kp]);
    }
    L.push(svyaz('quote_in_money', s.get('in_finance') === true ? 'yes' : 'no', kp, 'файл эффекта КП в отчёте финансов', t));
  }
  // сутки цеха → деньги производства
  if (days.length) {
    const mnozh = new PyDict();
    for (const z of days) mnozh.add(I(z, 'site'));
    for (const site of sortPy(mnozh.keys())) {
      const zz = V.get('shop_days').filter(([, z]) => ravno(I(z, 'site'), site));
      if (fin) {
        const n = zz.filter(([f]) => _seen(fin.files, f)).length;
        L.push(svyaz('days_in_money', n === zz.length ? 'yes' : 'no', pct('цех «%s»', [site]),
          'файлы записей суток в отчёте финансов', pct('Сутки цеха «%s»: в деньгах производства %d из %d записанных.',
            [site, n, zz.length])));
      } else {
        L.push(svyaz('days_in_money', 'no', pct('цех «%s»', [site]), 'отчёт финансов',
          pct('Сутки цеха «%s» записаны, а деньги производства финансы ещё не собирали.', [site])));
      }
    }
  }
  // закупка → КП или акт
  const refs = new PyDict();
  for (const s of sales) refs.add(s.get('ref'));
  for (const p of supply) {
    if (p.get('trigger') === 'quote') {
      const est = refs.has(p.get('trigger_ref'));
      L.push(svyaz('purchase_for', est ? 'yes' : 'no', pct('закупка %s', [p.get('event_ref')]),
        'triggered_by.inquiry_ref записи выбора', pct('Закупка %s — для КП по запросу %s%s.',
          [p.get('event_ref'), p.get('trigger_ref'), est ? '' : ' (записи этого запроса нет)'])));
    } else if (p.get('trigger') === 'supplier_caused_flag') {
      L.push(svyaz('purchase_for', 'yes', pct('закупка %s', [p.get('event_ref')]), 'triggered_by.ref записи выбора',
        pct('Закупка %s — по отметке «вина поставщика» (%s).', [p.get('event_ref'), p.get('trigger_ref')])));
    }
  }
  return L;
}

Object.assign(E, { _links });
