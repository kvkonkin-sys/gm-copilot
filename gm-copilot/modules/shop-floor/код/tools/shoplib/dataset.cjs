'use strict';
// Набор данных компании (договор consolidated-dataset.md, версия 6+ru.1) как источник утреннего отчёта — перенос
// dataset.py (эталон — он, рядом; правила — в его шапке). Вкладки набора ложатся в те же поля, что и разобранные
// выгрузки; техпроцесс и рабочий центр станка — из папок, откуда данные компании собрали набор (источники.json).
const fs = require('fs');
const C = require('./common.cjs');
const R = require('./readers.cjs');

const { PyError, PyFloat, pyStr, ospath } = C._sovm;
const { T, g, G, I, M, Refusal, papka_moda, say, show, pct, strVse, srez, lovim, chitat_tekst, loads_py } = C;

const E = module.exports;

E.DATASET_VERSION = '6+ru.1';
E.DATA_MODULE = 'company-data';
E.SETTLED = ['matched', 'normalized'];

// вкладка набора → [роль отчёта, Map {поле отчёта: поле набора}]
E.TABS = M([
  ['parts', ['items', M([['code', 'part_number'], ['article', 'part_article'], ['name', 'description'],
    ['uom', 'uom'], ['std_cost', 'amount']])]],
  ['production_work_orders', ['work_orders', M([
    ['production_wo', 'production_wo'], ['date', 'doc_date'], ['part_number', '@part'], ['qty_ordered', 'qty'],
    ['due_date', 'due_date'], ['status', 'status'], ['sales_order', 'sales_order']])]],
  ['assets', ['assets', M([['asset_id', 'asset_id'], ['name', 'description'], ['area', 'area'],
    ['model', 'model']])]],
  ['production_output', ['output', M([
    ['production_wo', 'production_wo'], ['part_number', '@part'], ['shift', 'shift'],
    ['production_day', 'production_day'], ['qty_good', 'qty_good'], ['qty_scrap', 'qty_scrap'], ['uom', 'uom'],
    ['lot_number', 'lot_number'], ['asset_id', 'asset_id']])]],
  ['downtime_events', ['downtime', M([
    ['asset_id', 'asset_id'], ['started_at', 'started_at'], ['ended_at', 'ended_at'], ['minutes', 'minutes'],
    ['reason_code', 'reason_code'], ['comment', 'comment']])]],
  ['plan', ['plan', M([['plan_date', 'plan_date'], ['part_number', '@part'], ['qty', 'qty'],
    ['asset_id', 'asset_id'], ['area', 'area'], ['planned_hours', 'planned_hours']])]],
  ['maintenance_work_orders', ['maintenance', M([
    ['maintenance_wo', 'maintenance_wo'], ['asset_id', 'asset_id'], ['kind', 'kind'], ['opened', 'opened_at'],
    ['closed', 'closed_at'], ['cause', 'reason'], ['note', 'closeout_notes']])]],
  ['ncrs', ['ncrs', M([['ncr_id', 'ncr_id'], ['date', 'ncr_date'], ['production_wo', 'production_wo'],
    ['part_number', '@part'], ['lot_number', 'lot_number'], ['customer', 'customer'],
    ['status', 'status']])]],
]);
E.NOT_IN_DATASET = ['routings'];     // роли, которых в наборе нет по договору: берутся из папок выгрузок набора

const data_folder = () => papka_moda(C.KB, E.DATA_MODULE);
const dataset_path = () => ospath.join(data_folder(), 'набор.json');

/** str(v) Python для поля набора: None — '', float без дроби — целым. */
function _text(v) {
  if (v === null || v === undefined) return '';
  if (v instanceof PyFloat && Number.isInteger(v.v)) return pyStr(Math.trunc(v.v) === 0 ? 0 : v.v);
  return strVse(v);
}

const ili = (x, d) => (T(x) ? x : d);

function _part(row) {
  if (E.SETTLED.includes(G(row, 'join_status')) && T(G(row, 'part_number'))) return I(row, 'part_number');
  return ili(G(row, 'part_number_verbatim'), ili(G(row, 'part_number'), ''));
}

function _file_line(row) {
  const ref = strVse(ili(G(row, 'source_ref'), ''));
  const i = ref.lastIndexOf(':');
  const [name, line] = i < 0 ? ['', ref] : [ref.slice(0, i), ref.slice(i + 1)];
  return C._sovm.str.isdigit(line) && line ? [name, C.pyInt(line)] : [ref, 0];
}

// json.load (utf-8, как open(p, encoding=…) Python)
function chitat(put, sig) {
  const t = chitat_tekst(put, sig);
  if (!sig && t.startsWith('\ufeff')) {
    throw new PyError('JSONDecodeError', 'Unexpected UTF-8 BOM (decode using utf-8-sig): line 1 column 1 (char 0)');
  }
  return loads_py(t);
}

/** Папки, из которых данные компании собрали набор (источники.json): там и выгрузки, которых в наборе нет. */
function source_folders() {
  const p = ospath.join(data_folder(), 'источники.json');
  let reg;
  try {
    reg = chitat(p, false);
  } catch (e) {
    if (lovim(e, ['OSError', 'ValueError'])) return [];
    throw e;
  }
  const out = [];
  for (const s of C.pobhod(ili(G(reg, 'sources'), []))) {
    const d = ospath.dirname(ili(G(s, 'path'), ''));
    if (d && ospath.isdir(d) && !out.includes(d)) out.push(d);
  }
  return out;
}

/** Набор → [Map {роль: таблица}, [не взятое с причиной], откуда словами]. Другая версия или площадка — отказ. */
function load(put, site) {
  let d;
  try {
    d = chitat(put, true);
  } catch (e) {
    if (lovim(e, ['OSError', 'ValueError'])) {
      throw new Refusal(10, 'DATASET', say(pct('Набор данных компании %s не читается (%s). Пересоберите его в данных '
        + 'компании или положите выгрузки в папку отчёта цеха.', [show(put), C.oshibkaOs(e) ? C.strOs(e) : e.message])));
    }
    throw e;
  }
  if (!C.ravno(G(d, 'contract_version'), E.DATASET_VERSION)) {
    throw new Refusal(10, 'DATASET', say(pct('Набор данных компании %s — версии %s, отчёт цеха читает версию %s. '
      + 'Пересоберите набор в данных компании.', [show(put), G(d, 'contract_version'), E.DATASET_VERSION])));
  }
  if (T(G(d, 'site')) && !C.ravno(I(d, 'site'), site)) {
    throw new Refusal(10, 'DATASET', say(pct('Набор данных компании %s собран для площадки «%s», а отчёт — для «%s». '
      + 'Пересоберите набор для этой площадки или положите выгрузки в папку отчёта цеха.', [show(put), I(d, 'site'), site])));
  }
  const tabs = ili(G(d, 'tabs'), new Map());
  const tables = new Map(), skipped = [];
  for (const [tab, [role, fields]] of E.TABS) {
    const rows = C.pobhod(ili(G(tabs, tab), [])).filter((r) => r instanceof Map && C.ravno(G(r, 'site', site), site));
    if (!rows.length) continue;
    const recs = [], files = [];
    for (const r of rows) {
      const [fn, line] = _file_line(r);
      if (!files.includes(fn)) files.push(fn);
      const rec = new Map();
      for (const [k, src] of fields) rec.set(k, C._sovm.str.strip(strip_ok(src === '@part' ? _part(r) : _text(G(r, src)))));
      rec.set('_line', line);
      rec.set('_file', fn);
      recs.push(rec);
    }
    tables.set(role, R.Table.from_records(files.join(', '), put, role, recs, [...fields.keys()], files[0]));
  }
  const formed = [];
  C.pobhod(ili(G(d, 'freshness'), [])).forEach((f, i) => {
    if (T(G(f, 'file')) && T(G(f, 'formed'))) {
      formed.push(M([['file', ili(G(f, 'file'), '')], ['formed', _text(G(f, 'formed'))], ['_line', i + 1], ['_file', 'набор']]));
    }
  });
  if (formed.length) {
    tables.set('manifest', R.Table.from_records('свежесть из набора данных компании', put, 'manifest', formed,
      ['file', 'formed'], 'набор.json'));
  }
  for (const a of C.pobhod(ili(G(d, 'absent_tabs'), []))) {
    if (E.TABS.has(G(a, 'tab'))) {
      skipped.push(M([['file', 'набор.json'], ['why', pct('вкладки «%s» нет: %s', [I(a, 'tab'), ili(G(a, 'why'), '')])]]));
    }
  }
  // чего в наборе нет по договору — из папок, откуда он собран
  const wc = new Map();
  for (const folder of source_folders()) {
    const [more] = R.load_exports(folder);
    for (const role of E.NOT_IN_DATASET) if (more.has(role) && !tables.has(role)) tables.set(role, more.get(role));
    const a = more.get('assets');
    if (a && a.has('work_center')) {
      for (const r of a.rows) if (T(r.get('work_center')) && !wc.has(r.get('asset_id'))) wc.set(r.get('asset_id'), r.get('work_center'));
    }
  }
  if (wc.size && tables.has('assets')) {
    const t = tables.get('assets');
    t.cols.set('work_center', t.cols.size);
    for (const r of t.rows) r.set('work_center', g(wc, r.get('asset_id'), ''));
  }
  const built = _text(G(d, 'built_at'));
  const when = Array.from(built).length >= 16 ? pct('%s.%s.%s %s', [srez(built, 8, 10), srez(built, 5, 7), srez(built, 0, 4),
    srez(built, 11, 16)]) : 'когда — не сказано';
  const origin = pct('набор данных компании (собран %s)%s', [when, tables.has('routings')
    ? '; техпроцесс — из папки выгрузок, откуда собран набор' : '']);
  return [tables, skipped, origin];
}

// .strip() Python у значения поля: не строка — AttributeError
function strip_ok(x) {
  if (typeof x !== 'string') throw new PyError('AttributeError', "'" + C.tipPy(x) + "' object has no attribute 'strip'");
  return x;
}

Object.assign(E, { data_folder, dataset_path, _text, _part, _file_line, source_folders, load });
