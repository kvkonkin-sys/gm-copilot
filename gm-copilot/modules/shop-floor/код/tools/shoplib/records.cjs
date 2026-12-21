'use strict';
// Записи дней цеха по договору pulse-day-record.md (версия 1+ru.3) на JS — перенос records.py (эталон — он, рядом):
// одна запись на площадку и сутки, ключ «<площадка>_<ГГГГ-ММ-ДД>», повтор перезаписывает файл целиком; полную запись
// неполной не заменяет. Запись — Map (из счёта или из json), проверки — как у Python (dict.get, in, isinstance).
const fs = require('fs');
const C = require('./common.cjs');

const { PyFloat, re, ospath } = C._sovm;
const { T, G, I, pct, pjoin, cmpPy, strVse, vIn, pobhod, lovim, makedirs, os_, write_json, read_json } = C;

const E = module.exports;

E.DAY_FIELDS = [
  'contract', 'contract_version', 'record_key', 'site', 'production_day', 'day_boundary', 'time_zone', 'run_timestamp',
  'data_as_of', 'data_complete', 'gaps', 'backfilled', 'planned_qty', 'actual_qty', 'output_provisional', 'oee',
  'availability', 'performance', 'quality', 'quality_convention', 'oee_basis', 'downtime_by_reason',
  'downtime_minutes_total', 'planned_stop_minutes', 'open_outages', 'uncoded_share', 'blocked_safety_unknown',
  'loss_rub', 'loss_basis', 'rate_source', 'unpriced', 'exceptions', 'data_problems_count'];
E.DAY_REQUIRED = ['contract', 'contract_version', 'record_key', 'site', 'production_day', 'day_boundary', 'time_zone',
  'run_timestamp', 'data_complete', 'gaps', 'backfilled', 'output_provisional', 'quality_convention',
  'oee_basis', 'open_outages', 'blocked_safety_unknown', 'loss_rub', 'loss_basis', 'rate_source', 'unpriced',
  'exceptions', 'data_problems_count'];
E.RATE_SOURCES = ['confirmed', 'placeholder', 'expired', 'undated', 'future', 'unset'];
E.SCRAP_BASES = ['accounting', 'unset'];
E.LOSS_KINDS = ['scrap', 'downtime'];
E.EXCEPTION_KINDS = ['late_order', 'machine_down', 'quality_hold'];
E.DOWNTIME_FIELDS = [
  'contract_version', 'site', 'asset_id', 'asset_id_verbatim', 'started_at', 'ended_at', 'duration_minutes',
  'reason_code', 'reason_text', 'production_wo', 'production_wo_verbatim', 'shift', 'production_day',
  'source_system', 'source_ref', 'diagnosis_ref', 'leading_cause', 'leading_cause_confidence', 'cited_work_orders',
  'safety_flagged', 'safety_reason', 'pm_adjustment_proposed', 'maintenance_wo', 'diagnosis_state',
  'technician_step', 'supersedes', 'superseded_by'];

const ili = (x, d) => (T(x) ? x : d);
const has = (m, k) => m instanceof Map && m.has(k);
const nul = (x) => x === null || x === undefined;
const jeChislo = (q) => typeof q === 'number' || typeof q === 'boolean' || q instanceof PyFloat;

/** Запись дня по договору → список нарушений (пустой — запись годна). */
function validate_day(rec) {
  const errs = [];
  const keys = pobhod(rec);
  const extra = [...new Set(keys.filter((k) => !E.DAY_FIELDS.includes(k)))].sort(cmpPy);
  const missing = E.DAY_FIELDS.filter((k) => !vIn(k, rec));
  if (extra.length) errs.push(pct('поля не из формы записи: %s', [pjoin(', ', extra)]));
  if (missing.length) errs.push(pct('нет полей формы записи: %s', [missing.join(', ')]));
  for (const k of E.DAY_REQUIRED) if (has(rec, k) && nul(rec.get(k))) errs.push(pct('обязательное поле пусто: %s', [k]));
  if (!C.ravno(G(rec, 'record_key'), pct('%s_%s', [G(rec, 'site'), G(rec, 'production_day')]))) {
    errs.push('ключ записи не равен «площадка_сутки»');
  }
  if (G(rec, 'data_complete') === true && T(G(rec, 'gaps'))) errs.push('сутки полные, а пробелы названы');
  if (G(rec, 'data_complete') === false && !T(G(rec, 'gaps'))) errs.push('сутки неполные, а пробелы не названы');
  if (!vIn(G(rec, 'rate_source'), E.RATE_SOURCES)) errs.push(pct('rate_source не по форме записи: %s', [G(rec, 'rate_source')]));
  if (!C.ravno(G(ili(G(rec, 'loss_rub'), new Map()), 'currency'), 'RUB')) errs.push('валюта потерь — не RUB');
  if (!C.ravno(G(rec, 'contract'), 'pulse-day-record')) errs.push(pct('форма записи не pulse-day-record: %s', [G(rec, 'contract')]));
  const basis = ili(G(rec, 'loss_basis'), new Map());
  const scrap = G(ili(G(basis, 'scrap'), new Map()), 'state');
  if (!vIn(scrap, E.SCRAP_BASES)) errs.push(pct('основа рублей брака не по форме записи: %s', [scrap]));
  if (!C.ravno(G(ili(G(basis, 'downtime'), new Map()), 'state'), G(rec, 'rate_source'))) {
    errs.push('основа рублей простоя не равна rate_source');
  }
  for (const x of pobhod(ili(G(rec, 'unpriced'), []))) {
    if (!(x instanceof Map) || !vIn(G(x, 'kind'), E.LOSS_KINDS) || !T(G(x, 'item')) || !T(G(x, 'why'))) {
      errs.push(pct('пункт «не оценено» не по форме записи: %s', [x]));
    }
  }
  for (const k of E.LOSS_KINDS) {
    if (nul(G(ili(G(rec, 'loss_rub'), new Map()), k))
        && !pobhod(ili(G(rec, 'unpriced'), [])).some((x) => x instanceof Map && C.ravno(G(x, 'kind'), k))) {
      errs.push(pct('рубли «%s» пусты, а в «не оценено» причины нет', [k]));
    }
  }
  if (!nul(G(rec, 'oee')) && [G(rec, 'availability'), G(rec, 'performance'), G(rec, 'quality')].some(nul)) {
    errs.push('OEE без одной из составляющих');
  }
  for (const x of pobhod(ili(G(rec, 'exceptions'), []))) {
    if (!vIn(G(x, 'kind'), E.EXCEPTION_KINDS)) errs.push(pct('вид исключения не по форме записи: %s', [G(x, 'kind')]));
  }
  for (const k of ['planned_qty', 'actual_qty']) {
    const v = G(rec, k);
    if (!nul(v) && !C.pitems(v).every(([, q]) => jeChislo(q))) errs.push(pct('%s: количество не числом', [k]));
  }
  return errs;
}

function file_name(key) {
  if (typeof key !== 'string') throw new C._sovm.PyError('TypeError', 'expected string or bytes-like object, got \'' + C.tipPy(key) + "'");
  return re.sub('[\\\\/:*?"<>|]+', '-', key) + '.json';
}

E.FULLNESS = ['planned_qty', 'actual_qty', 'oee', 'availability', 'performance', 'quality', 'downtime_minutes_total',
  'downtime_by_reason'];

/** Насколько запись полна: [сутки полные, сколько чисел и рублей есть] — для сравнения двух записей одних суток. */
function fullness(rec) {
  const money = G(rec, 'loss_rub') instanceof Map ? G(rec, 'loss_rub') : new Map();
  const n = E.FULLNESS.filter((k) => !nul(G(rec, k))).length + E.LOSS_KINDS.filter((k) => !nul(G(money, k))).length;
  return [G(rec, 'data_complete') === true, n];
}

// сравнение кортежей (bool, int) Python: a > b
const bolshe = (a, b) => (a[0] !== b[0] ? a[0] && !b[0] : a[1] > b[1]);

/** Записать записи; повтор перезаписывает — но полную запись неполной не заменяет. Запись не по договору не пишется,
 *  остальные пишутся. → [записано, [нарушения], [двойные ключи], [оставлены прежние: [ключ, почему]]]. */
function store(records, folder) {
  makedirs(folder);
  const bad = [], kept = [], written = [];
  for (const rec of records) {
    const e = validate_day(rec);
    if (e.length) {
      bad.push(pct('%s: %s', [G(rec, 'record_key'), e.join('; ')]));
      continue;
    }
    const p = ospath.join(folder, file_name(I(rec, 'record_key')));
    let old = null;
    if (ospath.exists(p)) {
      try {
        old = read_json(p);
      } catch (err) {
        if (!lovim(err, ['OSError', 'ValueError'])) throw err;
        old = null;
      }
    }
    if (old instanceof Map && !validate_day(old).length && bolshe(fullness(old), fullness(rec))) {
      kept.push([I(rec, 'record_key'), 'прежняя запись полнее' + (fullness(old)[0] && !fullness(rec)[0]
        ? ' (прежняя — полные сутки, новая — нет)' : '')]);
      continue;
    }
    write_json(p, rec);
    written.push(p);
  }
  return [written, bad, doubles(folder), kept];
}

/** Две записи с одним ключом (файл скопирован руками) — назвать обе, не брать ни одну. */
function doubles(folder) {
  const seen = new Map(), out = [];
  for (const fn of os_(() => fs.readdirSync(folder), folder).sort(cmpPy)) {
    if (!fn.endsWith('.json')) continue;
    let key;
    try {
      key = G(read_json(ospath.join(folder, fn)), 'record_key');
    } catch (e) {
      if (lovim(e, ['OSError', 'ValueError']) || (e instanceof C._sovm.PyError && e.pyType === 'AttributeError')) continue;
      throw e;
    }
    C.heshiruemoe(key);
    if (seen.has(key)) out.push([key, seen.get(key), fn]);
    else seen.set(key, fn);
  }
  return out;
}

Object.assign(E, { validate_day, file_name, fullness, store, doubles });
