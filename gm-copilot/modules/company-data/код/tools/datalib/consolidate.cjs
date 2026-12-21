'use strict';
// Сведение выгрузок в один набор на JS — перенос consolidate.py (эталон — он, рядом; правило — в его шапке): свежесть
// и окно первыми, лестница ключей, восемь классов расхождений, проверки строк, единицы, сверка часов, таблица чисел.
// Ничего не применяется без «да»: приведения — предложения, пока человек их не одобрил.
//
// Как JS держит Python здесь: кортеж — массив; словарь и множество с ключом-кортежем (канон заказа, пара единиц) —
// Map и Set по kluch(); словари с ключом-числом («1», «8» — классы) — pset, порядок вставки как у dict; float Python,
// который уходит в запись, — PyFloat (обратный коэффициент единиц 1.0 / f).
const crypto = require('crypto');
const fs = require('fs');
const o = require('./obshchee.cjs');
const K = require('./keys.cjs');
const R = require('./reader.cjs');
const RL = require('./roles.cjs');

const { PyError, PyFloat, pyRound, pyFormat, re, str, dt, ospath } = o._sovm;
const { PyDate, PyDateTime, PyTimedelta, PyTimezone, UTC } = dt;
const { T, N, I, g, G, D, pset, keys, items, values, kluch, ravno, vIn, sorted, pct, strPy, pySum, kopiya } = o;

const E = module.exports;
o.M.consolidate = E;
E.K = K; E.R = R; E.RL = RL;

E.FIELD_TITLE = { date: 'дата', day: 'сутки', start: 'начало', end: 'окончание', opened: 'открыта',
  closed: 'закрыта', due: 'срок', promised: 'срок отгрузки', qty: 'количество', good: 'годные',
  scrap: 'брак', minutes: 'минуты', cost: 'себестоимость', price: 'цена', amount: 'сумма',
  hours: 'плановых часов', factor: 'коэффициент' };
E.STALE_DAYS = 7;          // ставка: выгрузка старше недели — «устарела», громко в строке свежести
E.CLOCK_TOLERANCE = 15;    // минут: сдвиг «ровно N часов» — в пределах четверти часа от целого
E.CLOCK_PAIR_HOURS = 12;   // простой и заявка одного станка дальше 12 часов — не одно событие
E.CLOSED = re.compile('закрыт|выполнен|завершен|закончен|closed|done|complete', re.I);

/** Сводить нельзя: текст — для человека; kind — что за отказ. */
class Refuse extends Error {
  constructor(kind, text, data = null) {
    super(text);
    this.name = 'Refuse';
    this.kind = kind; this.text = text; this.data = T(data) ? data : {};
  }
}

/** Ошибка, которую Python ловит как (R.ReadError, OSError, IndexError). */
const chteniya = (e) => e instanceof R.ReadError || o.jeOs(e) || (e instanceof PyError && e.pyType === 'IndexError');
/** str(e) Python для такой ошибки. */
function strE(e) {
  if (e instanceof R.ReadError) return e.prichina;
  if (o.jeOs(e)) return o.strOs(e);
  return e instanceof PyError ? e.message : String(e && e.message);
}
/** type(e).__name__ */
function imyaE(e) {
  if (e instanceof R.ReadError) return 'Otkaz';
  if (e instanceof PyError) return e.pyType;
  if (o.oshibkaOs(e)) return o.imyaOs(e);
  return (e && e.name) || 'Error';
}

const tz = (offset_min) => new PyTimezone(new PyTimedelta({ minutes: N(offset_min) }));

/** Время с разностью: знак a − b (оба с поясом или оба без). */
const cmpDt = (a, b) => {
  const u = a.sub(b)._us;
  return u > 0n ? 1 : u < 0n ? -1 : 0;
};
const cmpDate = (a, b) => a.toordinal() - b.toordinal();

/** Stamp → время с поясом (из ячейки, иначе пояс источника) или null, если пояса нет. */
function aware(stamp, zone) {
  if (stamp === null || stamp === undefined) return null;
  const off = stamp.offset_min !== null && stamp.offset_min !== undefined ? stamp.offset_min : zone;
  if (off === null || off === undefined) return null;
  return stamp.dt.replace({ tzinfo: tz(off) });
}

/** Когда сформирована выгрузка — с поясом, если он известен; пояса нет — без пояса, как прочитано. */
function _formed_iso(stamp, zone) {
  if (stamp === null || stamp === undefined) return null;
  const a = aware(stamp, zone);
  return a !== null ? a.isoformat('T', 'minutes') : stamp.dt.strftime('%Y-%m-%dT%H:%M');
}

function is_future(stamp, zone, now) {
  if (stamp === null || stamp === undefined) return false;
  const a = aware(stamp, zone);
  if (a !== null) {
    if (stamp.has_time) return cmpDt(a, now) > 0;
    return cmpDate(a.date(), now.astimezone(a.tzinfo).date()) > 0;
  }
  // пояса нет: «будущее» только если позже, чем где-либо на Земле сейчас (UTC+14)
  const latest = now.astimezone(UTC).add(new PyTimedelta({ hours: 14 })).replace({ tzinfo: null });
  return stamp.has_time ? cmpDt(stamp.dt, latest) > 0 : cmpDate(stamp.date, latest.date()) > 0;
}

const iso_date = (d) => (T(d) ? d.isoformat() : null);
const ru_date = (d) => (T(d) ? d.strftime('%d.%m.%Y') : '—');

function short_hash(...parts) {
  return crypto.createHash('sha1').update(parts.map((p) => strPy(p)).join('|'), 'utf8').digest('hex').slice(0, 6);
}

// ---------------------------------------------------------------- чтение источников

/** Строка выгрузки по ходу сведения. */
class Item {
  constructor(src, line, raw) {
    this.src = src; this.line = line; this.raw = raw;
    this.ref = pct('%s:%d', [I(src, 'name'), line]);
    this.flags = []; this.notes = []; this.out = {}; this.flag_notes = {};
    this.stamps = {}; this.nums = {};
    this.date = null;
    this.status = null; this.cls = null; this.contradicted = null;
    this.extra = {};
  }

  flag(f, note = null) {
    if (!this.flags.includes(f)) {
      this.flags.push(f);
      this.flag_notes[f] = T(note) ? note : '';
    }
    if (T(note) && !this.notes.includes(note)) this.notes.push(note);
  }
}

const NUM_FIELDS = new Set(['qty', 'good', 'scrap', 'minutes', 'cost', 'price', 'amount', 'hours', 'factor']);
const STAMP_FIELDS = new Set(['date', 'due', 'day', 'start', 'end', 'opened', 'closed', 'promised']);
const jeValueError = (e) => e instanceof PyError && ['ValueError', 'JSONDecodeError', 'UnicodeDecodeError'].includes(e.pyType);

/** Ячейка строки: row[i], если есть и не None, иначе ''. */
const yacheyka = (row, i) => (N(i) < row.length && row[N(i)] !== null && row[N(i)] !== undefined ? row[N(i)] : '');

/** Источник → [Items, свежесть]. Ошибка чтения — исключение R.ReadError. */
function load_source(src, manifest, now) {
  const table = R.read_table(I(src, 'path'));
  const hr = N(I(src, 'header_row'));
  const fields = I(src, 'fields');
  const role = I(src, 'role');
  const spec = I(RL.ROLES, role);
  const items = [];
  const rows = table.rows.slice(hr + 1);
  for (let n = 0; n < rows.length; n++) {
    const k = hr + 2 + n, row = rows[n];
    if (!row.some((c) => T(str.strip(T(c) ? c : '')))) continue;
    const raw = D(items_(fields).map(([f, i]) => [f, yacheyka(row, i)]));
    const it = new Item(src, k, raw);
    for (const f of keys(fields)) {
      if (NUM_FIELDS.has(f)) {
        try {
          it.nums[f] = R.clean_number(R.parse_number(raw[f], I(src, 'comma_decimal')));
        } catch (e) {
          if (!jeValueError(e)) throw e;
          it.nums[f] = null;
          it.flag('unreadable_value', pct('%s: %s — пусто, не ноль', [
            g(E.FIELD_TITLE, f, f), e.prichina !== undefined ? e.prichina : pct('«%s» не читается как число', [raw[f]])]));
        }
      } else if (STAMP_FIELDS.has(f)) {
        try {
          it.stamps[f] = R.parse_stamp(raw[f]);
        } catch (e) {
          if (!jeValueError(e)) throw e;
          it.stamps[f] = null;
          it.flag('unreadable_value', pct('%s: %s — пусто', [
            g(E.FIELD_TITLE, f, f), e.prichina !== undefined ? e.prichina : pct('«%s» не читается как дата', [raw[f]])]));
        }
      }
    }
    if (T(spec.date) && T(g(it.stamps, spec.date))) it.date = it.stamps[spec.date].date;
    for (const f of spec.stamps) {
      if (is_future(g(it.stamps, f), I(src, 'zone'), now)) {
        it.flag('future_timestamp', pct('%s: %s — позже времени сведения', [g(E.FIELD_TITLE, f, f), raw[f]]));
      }
    }
    items.push(it);
  }
  // свежесть
  const m = manifest.has(src.name) ? manifest.get(src.name) : null;
  let formed = null, formed_how = null, formed_zone = I(src, 'zone');
  if (T(m) && T(g(m, 'formed'))) {
    // время в описи — по часам того, кто её составил, а не по часам выгрузки
    formed = m.formed; formed_how = 'опись выгрузок'; formed_zone = g(m, 'zone');
  } else {
    try {
      const ts = fs.statSync(src.path).mtimeMs / 1000;
      formed = new R.Stamp(PyDateTime.fromtimestamp(ts, UTC).replace({ tzinfo: null }), true, 0);
      formed_zone = 0;
      formed_how = 'время файла';
    } catch (e) {
      if (!o.oshibkaOs(e)) throw e;
    }
  }
  const dates = items.filter((it) => T(it.date) && !it.flags.includes('future_timestamp')).map((it) => it.date)
    .sort(cmpDate);
  const future = items.filter((it) => it.flags.includes('future_timestamp'));
  const formed_future = is_future(formed, formed_zone, now);
  const trusted = !future.length && !formed_future;
  src._formed = formed;
  const fr = D([
    ['file', src.name], ['role', role], ['title', spec.title], ['kind', spec.kind], ['rows', items.length],
    ['system', I(src, 'system')], ['system_inferred', !T(g(src, 'system_set'))], ['zone', src.zone],
    ['zone_label', RL.zone_label(src.zone)], ['encoding', I(src, 'encoding')], ['delimiter', I(src, 'delimiter')],
    ['comma_decimal', I(src, 'comma_decimal')],
    ['first', dates.length ? iso_date(dates[0]) : null], ['last', dates.length ? iso_date(dates[dates.length - 1]) : null],
    ['formed', _formed_iso(formed, formed_zone)], ['formed_how', formed_how],
    ['trusted', trusted], ['age_days', null], ['stale', false],
    ['future_latest', null],
  ]);
  if (!trusted) {
    const cand = [];
    for (const it of future) {
      for (const f of spec.stamps) if (is_future(g(it.stamps, f), src.zone, now)) cand.push(it.raw[f]);
    }
    if (formed_future) cand.push(formed.dt.strftime('%d.%m.%Y %H:%M'));
    fr.future_latest = cand.length ? cand[0] : null;
  } else if (T(formed)) {
    const local_now = formed_zone !== null && formed_zone !== undefined ? now.astimezone(tz(formed_zone)) : now;
    fr.age_days = cmpDate(local_now.date(), formed.date);
    fr.stale = fr.age_days > E.STALE_DAYS;
  }
  return [items, fr];
}

/** items() словаря полей источника: [поле, номер колонки]. */
function items_(fields) {
  if (!o.isDict(fields)) throw new PyError('AttributeError', "'" + o.tipPy(fields) + "' object has no attribute 'items'");
  return items(fields);
}

function read_manifest(sources) {
  const out = new Map();
  for (const src of sources) {
    if (I(src, 'role') !== 'manifest') continue;
    const table = R.read_table(I(src, 'path'));
    const f = I(src, 'fields');
    for (const row of table.rows.slice(N(I(src, 'header_row')) + 1)) {
      const cell = (name) => {
        const i = G(f, name);
        return i !== null && N(i) < row.length ? str.strip(row[N(i)]) : '';
      };
      const name = cell('file');
      if (!T(name)) continue;
      let st;
      try {
        st = R.parse_stamp(cell('formed'));
      } catch (e) {
        if (!jeValueError(e)) throw e;
        st = null;
      }
      out.set(name, D([['formed', st], ['zone', I(src, 'zone')], ['from', cell('period_from')], ['to', cell('period_to')]]));
    }
  }
  return out;
}

// ---------------------------------------------------------------- сведение

function consolidate(registry, decisions, now) {
  const sources = G(registry, 'sources', []);
  const site = o.or(G(registry, 'site'), 'Основная');
  const manifest = read_manifest(sources);
  const tabs = D([]), fresh = [], errors = [];
  for (let src of sources) {
    if (I(src, 'role') === 'manifest') continue;
    src = kopiya(src);
    if (!ospath.isfile(I(src, 'path'))) {
      errors.push(D([['file', I(src, 'name')], ['why', 'файла нет на месте']]));
      continue;
    }
    let items, fr;
    try {
      [items, fr] = load_source(src, manifest, now);
    } catch (e) {
      if (!chteniya(e)) throw e;
      errors.push(D([['file', src.name], ['why', o.or(strE(e), imyaE(e))]]));
      continue;
    }
    if (o.own(tabs, src.role)) {
      errors.push(D([['file', src.name], ['why', pct('вторая выгрузка того же вида (%s) — не сливаю: какая главная, '
        + 'скажет человек', [RL.ROLES[src.role].title])]]));
      continue;
    }
    pset(tabs, src.role, items);
    fresh.push(fr);
  }

  const window = compute_window(fresh, decisions);
  if (window.state === 'none') throw new Refuse('window_none', 'периоды выгрузок не пересекаются', window);
  if (window.state === 'pending') throw new Refuse('window_pending', 'периоды выгрузок пересекаются частично', window);

  const dec_norm = new Map();
  for (const d of G(decisions, 'normalizations', [])) {
    for (const para of I(d, 'pairs')) {
      const [v, t] = rasp2(para);
      dec_norm.set(kluch([I(d, 'key_type'), v]), kopiya(d, D([['target', t]])));
    }
  }
  const [matchers, wo_info] = build_matchers(tabs, dec_norm);

  const lo = T(G(window, 'from')) ? PyDate.fromisoformat(window.from) : null;
  const hi = T(G(window, 'to')) ? PyDate.fromisoformat(window.to) : null;
  for (const [role, its] of items(tabs)) {
    const kind = RL.ROLES[role].kind;
    for (const it of its) {
      it.scope = kind;
      if (kind === 'activity' && T(lo) && T(it.date) && !(cmpDate(lo, it.date) <= 0 && cmpDate(it.date, hi) <= 0)) {
        it.status = 'unmatched'; it.cls = 7;
        it.notes.push(pct('вне окна %s–%s', [ru_date(lo), ru_date(hi)]));
      }
      resolve_keys(role, it, matchers);
    }
  }

  integrity(tabs, wo_info);
  const units = check_units(tabs, decisions);
  set_statuses(tabs);
  const dups = find_duplicates(tabs);
  one_sided(tabs);
  const clock = clock_check(tabs, fresh, decisions);
  const proposals = collect_proposals(tabs, decisions).concat(units.proposals);
  const figures = count(tabs);
  reconcile(figures);
  const rows = D(items(tabs).map(([role, its]) => [role, its.map((it) => dataset_row(role, it, site))]));
  const absent = RL.TAB_ORDER.filter((t) => !o.own(tabs, t))
    .map((t) => D([['tab', t], ['why', pct('выгрузки нет (%s)', [RL.ROLES[t].title])]]));
  for (const [t, w] of RL.NOT_BUILT) absent.push(D([['tab', t], ['why', pct('%s: эту вкладку программа пока не собирает', [w])]]));
  return D([
    ['built_at', now.isoformat('T', 'seconds')], ['site', site], ['site_set', T(G(registry, 'site'))],
    ['freshness', fresh], ['errors', errors], ['window', window], ['clock_checks', clock],
    ['tabs', rows], ['absent_tabs', absent], ['figures', figures], ['proposals', proposals],
    ['questions', questions(tabs, dups, units)], ['applied', applied(tabs)], ['integrity', integrity_summary(tabs)],
    ['totals', output_totals(tabs)], ['units', units.summary], ['class_summary', class_summary(rows)],
  ]);
}

/** for v, t in pairs — распаковка пары, как у Python. */
function rasp2(x) {
  const a = o.seq(x);
  if (a.length < 2) throw new PyError('ValueError', pct('not enough values to unpack (expected 2, got %d)', [a.length]));
  if (a.length > 2) throw new PyError('ValueError', pct('too many values to unpack (expected 2, got %d)', [a.length]));
  return a;
}

function class_summary(rows) {
  const out = D([]);
  for (const role of RL.TAB_ORDER) {
    for (const r of g(rows, role, [])) {
      const c = r.mismatch_class;
      if (!T(c) || !['unmatched', 'duplicate', 'proposed_normalization'].includes(r.join_status)) continue;
      const s = o.setdefault(out, strPy(c), D([['rows', 0], ['pending', 0], ['examples', []]]));
      s.rows += 1;
      if (r.join_status === 'proposed_normalization') s.pending += 1;
      if (s.examples.length < 3) s.examples.push(D([['ref', r.source_ref], ['join_notes', r.join_notes]]));
    }
  }
  return out;
}

const maxStr = (sp) => sp.reduce((a, b) => (o.cmpVal(b, a) > 0 ? b : a));
const minStr = (sp) => sp.reduce((a, b) => (o.cmpVal(b, a) < 0 ? b : a));

function compute_window(fresh, decisions) {
  const act = fresh.filter((f) => f.kind === 'activity' && f.trusted && T(f.first));
  if (!act.length) return D([['state', 'absent'], ['from', null], ['to', null], ['sources', []]]);
  const lo = maxStr(act.map((f) => f.first));
  const hi = minStr(act.map((f) => f.last));
  const w = D([['from', lo], ['to', hi],
    ['sources', act.map((f) => D([['file', f.file], ['first', f.first], ['last', f.last]]))]]);
  if (act.length === 1) pset(w, 'state', 'single');
  else if (o.cmpVal(lo, hi) > 0) pset(w, 'state', 'none');
  else if (act.every((f) => f.first === lo && f.last === hi)) pset(w, 'state', 'full');
  else {
    const d = o.or(G(decisions, 'window'), {});
    if (ravno(G(d, 'from'), lo) && ravno(G(d, 'to'), hi)) {
      pset(w, 'state', 'narrowed'); pset(w, 'by', G(d, 'by')); pset(w, 'at', G(d, 'at'));
    } else pset(w, 'state', 'pending');
  }
  return w;
}

/** god даты строки или None */
const god = (d) => (T(d) ? d.year : null);

/** Справочники ключей: номенклатура (код и артикул), заказы (номер и год), оборудование, ИНН, партии из выпуска.
 *  → [матчеры, wo_info]; wo_info — Map kluch(канон заказа) → {date, item}. */
function build_matchers(tabs, dec_norm) {
  const entries = (role, ...fields) => {
    const out = [];
    for (const it of g(tabs, role, [])) {
      const canon = K.f_trim(g(it.raw, fields[0], ''));
      for (const f of fields) if (T(g(it.raw, f))) out.push([it.raw[f], canon]);
    }
    return out;
  };

  const wo_info = new Map();
  for (const it of g(tabs, 'production_work_orders', [])) {
    const d = it.date;
    const canon = [K.f_trim(I(it.raw, 'number')), god(d)];
    wo_info.set(kluch(canon), { date: d, item: it });
  }

  const doc_entries = (role) => g(tabs, role, []).map((it) => [I(it.raw, 'number'), [K.f_trim(I(it.raw, 'number')), god(it.date)]]);

  /** Номер 1С повторяется в разных годах: берём заказ, начатый не позже даты строки, если он один. */
  const pick_year = (canons, ctx) => {
    if (!T(ctx)) return canons;
    const before = canons.filter((c) => {
      if (c[1] === null || !(N(c[1]) <= ctx.year)) return false;
      const w = wo_info.get(kluch(c));
      const d = w && T(w.date) ? w.date : null;
      return d === null ? true : cmpDate(d, ctx) <= 0;
    });
    return before.length === 1 ? before : canons;
  };

  const lots = g(tabs, 'production_output', []).filter((it) => T(g(it.raw, 'lot')))
    .map((it) => [g(it.raw, 'lot', ''), K.f_trim(g(it.raw, 'lot', ''))]);
  const m = {
    part: new K.Matcher('part', entries('parts', 'code', 'article'), dec_norm),
    wo: new K.Matcher('wo', doc_entries('production_work_orders'), dec_norm, pick_year),
    asset: new K.Matcher('asset', entries('assets', 'asset'), dec_norm),
    inn: new K.Matcher('inn', entries('counterparties', 'inn'), dec_norm),
    lot: new K.Matcher('lot', lots, dec_norm),
  };
  if (!o.own(tabs, 'production_work_orders')) m.wo = new K.Matcher('wo', [], dec_norm);
  return [m, wo_info];
}

const RX_NE_CIFRA = re.compile(String.raw`\D`);

function resolve_keys(role, it, matchers) {
  for (const [field, key_type] of g(RL.REFS, role, [])) {
    if (role === 'production_output' && key_type === 'lot') continue;   // партия рождается в выпуске
    if (!o.own(it.raw, field)) continue;
    let oc = matchers[key_type].resolve(it.raw[field], it.date);
    if (oc.status === 'empty' && RL.ROLES[role].required.includes(field)) {
      oc = new K.Outcome('unmatched', 1, null, null, null, { note: 'ключ пуст' });
    }
    it.out[field] = [key_type, oc];
    if (T(oc.revision)) it.extra.part_revision = oc.revision;
  }
  // ИНН — длина
  for (const f of ['inn']) {
    const v = g(it.raw, f);
    if (T(v)) {
      const n = o.dlina(RX_NE_CIFRA.sub('', v));
      if (n !== 10 && n !== 12) it.flag('inn_length', pct('ИНН «%s» — не 10 и не 12 цифр', [v]));
    }
  }
}

/** Канон ключа строки, если он известен (точно, одобрено или предложено), иначе null. */
function canon_of(it, field) {
  if (!o.own(it.out, field)) return null;
  const oc = it.out[field][1];
  return ['exact', 'approved', 'proposed'].includes(oc.status) ? oc.canon : null;
}

/** Канон ключа, только если строка сведена по нему без ожидания «да». */
function firm_canon(it, field) {
  if (!o.own(it.out, field)) return null;
  const oc = it.out[field][1];
  return ['exact', 'approved'].includes(oc.status) ? oc.canon : null;
}

// ---------------------------------------------------------------- проверки строк

/** Минуты от начала до окончания с поясами ячеек; пояса нет ни у одной — по стенным часам; только у одной — null. */
function span_minutes(s, e, zone) {
  const sa = aware(s, zone), ea = aware(e, zone);
  if (sa !== null && ea !== null) return ea.sub(sa).total_seconds() / 60.0;
  if (sa === null && ea === null) return e.dt.sub(s.dt).total_seconds() / 60.0;
  return null;
}

/** abs() с типом Python: float остаётся float. */
const absPy = (x) => (x instanceof PyFloat ? new PyFloat(Math.abs(x.v)) : Math.abs(x));

function integrity(tabs, wo_info) {
  for (const it of g(tabs, 'downtime_events', [])) {
    const s = g(it.stamps, 'start'), e = g(it.stamps, 'end');
    const stated = g(it.nums, 'minutes');
    if (stated !== null && N(stated) < 0) {
      it.flag('duration_mismatch', pct('минуты %s — меньше нуля: минуты вне сумм, событие считается', [fmt(stated)]));
    }
    const comp = T(s) && T(e) ? span_minutes(s, e, g(it.src, 'zone')) : null;
    if (comp !== null) {
      it.extra.minutes_computed = R.clean_number(pyRound(comp, 2));
      if (comp < 0) it.flag('end_before_start', 'окончание раньше начала: минуты вне сумм, событие считается');
      else if (stated !== null && N(stated) >= 0 && Math.abs(N(stated) - comp) > 1) {
        it.flag('duration_mismatch', pct('минуты %s, а по началу и окончанию %s: минуты вне сумм', [fmt(stated), fmt(comp)]));
      }
    }
  }
  for (const it of g(tabs, 'production_output', [])) {
    const neg = ['good', 'scrap'].filter((f) => g(it.nums, f) !== null && N(it.nums[f]) < 0)
      .map((f) => pct('%s %s', [E.FIELD_TITLE[f], fmt(it.nums[f])]));
    if (neg.length) {
      it.flag('mixed_sign', pct('%s — меньше нуля, похоже на сторно: итога по позиции нет, пока предприятие не '
        + 'скажет, что значит минус', [neg.join(', ')]));
    }
  }
  for (const it of g(tabs, 'ncrs', [])) {
    const wo = firm_canon(it, 'wo');
    const part = firm_canon(it, 'part');
    if (T(wo) && T(part) && wo_info.has(kluch(wo))) {
      const wo_part = firm_canon(wo_info.get(kluch(wo)).item, 'part');
      if (T(wo_part) && !ravno(wo_part, part)) {
        it.flag('ncr_part_differs', pct('в акте %s, а у заказа %s — %s', [part, wo[0], wo_part]));
      }
    }
  }
  const so = g(tabs, 'sales_orders', []);
  const signs = so.filter((it) => T(g(it.nums, 'qty'))).map((it) => N(it.nums.qty));
  if (signs.length && signs.every((q) => q < 0)) {
    for (const it of so) {
      if (g(it.nums, 'qty') !== null) {
        it.extra.qty_verbatim = it.nums.qty;
        it.nums.qty = absPy(it.nums.qty);
        it.flag('sign_convention', 'количество в выгрузке со знаком минус — взято по модулю');
      }
    }
  } else if (signs.length && signs.some((q) => q < 0) && signs.some((q) => q > 0)) {
    for (const it of so) {
      it.flag('mixed_sign', 'знаки количеств вперемешку — итога нет, пока предприятие не скажет, что значит минус');
    }
  }
}

/** Единица строки против единицы справочника; коэффициент из выгрузки упаковок — предложение пересчёта (правило — в
 *  consolidate.py). */
function check_units(tabs, decisions) {
  const master = new Map();
  for (const it of g(tabs, 'parts', [])) master.set(K.f_trim(I(it.raw, 'code')), RL.norm_uom(g(it.raw, 'uom')));
  const factors = new Map();
  for (const it of g(tabs, 'uom_conversions', [])) {
    const part = firm_canon(it, 'part');
    const f = g(it.nums, 'factor');
    if (T(part) && T(f)) {
      const a = RL.norm_uom(g(it.raw, 'unit_from'));
      const b = o.or(RL.norm_uom(g(it.raw, 'base')), master.has(part) ? master.get(part) : null);
      if (T(a) && T(b)) {
        factors.set(kluch([part, a, b]), [f, it.ref]);
        factors.set(kluch([part, b, a]), [new PyFloat(1.0 / N(f)), it.ref]);
      }
    }
  }
  const approved = new Map(), rejected = new Set();
  for (const d of G(decisions, 'units', [])) {
    if (ravno(I(d, 'decision'), 'yes')) approved.set(kluch([I(d, 'part'), I(d, 'from'), I(d, 'to')]), d);
  }
  for (const d of G(decisions, 'units', [])) {
    if (ravno(I(d, 'decision'), 'no')) rejected.add(kluch([I(d, 'part'), I(d, 'from'), I(d, 'to')]));
  }
  const props = D([]), summary = [];
  const by_part = new Map();
  for (const it of g(tabs, 'production_output', [])) {
    const part = canon_of(it, 'part');
    const u = RL.norm_uom(g(it.raw, 'uom'));
    if (T(part) && T(u)) {
      if (!by_part.has(part)) by_part.set(part, []);
      by_part.get(part).push([it, u]);
    }
  }
  for (const part of sorted([...by_part.keys()])) {
    const lst = by_part.get(part);
    const target = master.has(part) ? master.get(part) : null;
    const units_seen = o.sortedSet(lst.map(([, u]) => u));
    if (target === null && units_seen.length < 2) continue;  // сравнивать не с чем
    for (const [it, u] of lst) {
      if (target !== null && u === target) continue;
      if (target === null) {
        it.flag('units_conflict', pct('у позиции %s в выпуске единицы %s, в справочнике единицы нет', [part, units_seen.join(', ')]));
        continue;
      }
      const key = kluch([part, u, target]);
      if (approved.has(key) && factors.has(key)) {
        const [f, ref] = factors.get(key);
        const d = approved.get(key);
        for (const q of ['good', 'scrap']) {
          if (g(it.nums, q) !== null) {
            it.extra['qty_' + q + '_verbatim'] = it.nums[q];
            it.nums[q] = R.clean_number(pyRound(N(it.nums[q]) * N(f), 6));
          }
        }
        it.extra.uom_verbatim = g(it.raw, 'uom');
        it.extra.uom = target;
        it.extra.uom_conversion = pct('%s → %s %s по %s; одобрил %s %s', [
          u, target, N(f) < 1 ? '÷' + fmt(1 / N(f)) : '×' + fmt(f), ref, I(d, 'by'),
          ru_date(PyDate.fromisoformat(o.srez(I(d, 'at'), 0, 10)))]);
        continue;
      }
      it.flag('units_conflict', pct('у позиции %s единица %s, в справочнике %s: не складываю и не пересчитываю', [part, u, target]));
      if (factors.has(key) && !rejected.has(key) && it.status !== 'unmatched') {
        const [f, ref] = factors.get(key);
        const pid = 'units.' + short_hash(part, u, target);
        const p = o.setdefault(props, pid, D([['id', pid], ['kind', 'units'], ['key_type', 'part'], ['part', part],
          ['from', u], ['to', target], ['factor', f], ['factor_ref', ref],
          ['rows', 0], ['qty', D([])], ['examples', []], ['pairs', [[part, u, target]]],
          ['cls', null], ['rule', 'units'], ['pairs_count', 1], ['pairs_more', 0]]));
        p.rows += 1;
        const q = o.or(g(it.nums, 'good'), 0);
        pset(p.qty, u, R.clean_number(N(g(p.qty, u, 0)) + N(q)));
        if (p.examples.length < 3) {
          p.examples.push(D([['ref', it.ref], ['was', pct('%s %s', [fmt(q), u])],
            ['becomes', pct('%s %s', [fmt(N(q) * N(f)), target])]]));
        }
      } else if (!factors.has(key)) {
        summary.push(D([['part', part], ['from', u], ['to', target], ['ref', it.ref], ['why', 'коэффициента нет']]));
      }
    }
  }
  return { proposals: sorted(values(props), (p) => p.id), summary };
}

function set_statuses(tabs) {
  for (const its of values(tabs)) {
    for (const it of its) {
      if (it.status === 'unmatched' && it.cls === 7) continue;
      const outs = values(it.out).map(([, oc]) => oc);
      const bad = outs.filter((oc) => ['unmatched', 'ambiguous', 'rejected'].includes(oc.status));
      const prop = outs.filter((oc) => oc.status === 'proposed');
      const appr = outs.filter((oc) => oc.status === 'approved');
      if (bad.length) { it.status = 'unmatched'; it.cls = bad[0].cls; }
      else if (prop.length) { it.status = 'proposed_normalization'; it.cls = prop[0].cls; }
      else if (appr.length) { it.status = 'normalized'; it.cls = appr[0].cls; }
      else { it.status = 'matched'; it.cls = null; }
      for (const [field, [kt, oc]] of items(it.out)) {
        const note = join_note(kt, g(it.raw, field), oc);
        if (T(note)) it.notes.push(note);
      }
    }
  }
}

function join_note(kt, v, oc) {
  const t = RL.KEY_TITLE[kt];
  if (oc.status === 'approved') {
    return pct('%s: %s → %s (%s), одобрено %s %s', [t, v, oc.target, K.RULE_TITLE[oc.rule], oc.by,
      ru_date(PyDate.fromisoformat(o.srez(oc.at, 0, 10)))]);
  }
  if (oc.status === 'proposed') return pct('%s: %s → %s (%s) — ждёт «да»', [t, v, oc.target, K.RULE_TITLE[oc.rule]]);
  if (oc.status === 'rejected') return pct('%s: %s — %s %s', [t, v, oc.note, oc.by]);
  if (oc.status === 'ambiguous') return pct('%s: %s — %s: %s', [t, v, oc.note, oc.candidates.map(cand_label).join(', ')]);
  if (oc.status === 'unmatched') return pct('%s: %s — пары нет%s', [t, v, T(oc.note) ? '; ' + oc.note : '']);
  if (oc.status === 'no_master') return pct('%s: %s — не с чем сверить, справочника нет', [t, v]);
  return null;
}

function cand_label(c) {
  if (Array.isArray(c)) return T(c[1]) ? pct('%s от %s года', [c[0], c[1]]) : c[0];
  return strPy(c);
}

const ft = (it, f) => K.f_trim(I(it.raw, f));
E.GRAIN = {
  parts: [(it) => ft(it, 'code'), 'код'],
  production_work_orders: [(it) => [ft(it, 'number'), god(it.date)], 'номер и год'],
  sales_orders: [(it) => [ft(it, 'number'), god(it.date), K.f_punct(I(it.raw, 'part'))], 'номер, год и позиция'],
  assets: [(it) => ft(it, 'asset'), 'инвентарный номер'],
  counterparties: [(it) => [ft(it, 'inn'), K.f_trim(g(it.raw, 'kpp', ''))], 'ИНН и КПП'],
  production_output: [(it) => [o.or(canon_of(it, 'wo'), ft(it, 'wo')), ft(it, 'shift'), it.date], 'заказ, смена и сутки'],
  downtime_events: [(it) => [o.or(canon_of(it, 'asset'), ft(it, 'asset')), I(it.raw, 'start')], 'оборудование и начало'],
  plan: [(it) => [it.date, o.or(canon_of(it, 'part'), K.f_punct(I(it.raw, 'part'))),
    o.or(canon_of(it, 'asset'), K.f_trim(g(it.raw, 'asset', '')))], 'дата, позиция и оборудование'],
  maintenance_work_orders: [(it) => ft(it, 'ticket'), 'номер заявки'],
  ncrs: [(it) => [ft(it, 'number'), god(it.date)], 'номер и год'],
  uom_conversions: [(it) => [K.f_punct(I(it.raw, 'part')), RL.norm_uom(I(it.raw, 'unit_from'))], 'позиция и единица'],
};
E.PRIMARY = { production_output: (it) => o.or(canon_of(it, 'wo'), ft(it, 'wo')) };

function find_duplicates(tabs) {
  const found = [];
  for (const [role, its] of items(tabs)) {
    if (!o.own(E.GRAIN, role)) continue;
    const [fn, grain] = E.GRAIN[role];
    const groups = new Map();
    for (const it of its) {
      if (it.cls === 7) continue;
      const gk = fn(it);
      const kk = kluch(gk);
      if (!groups.has(kk)) groups.set(kk, [gk, []]);
      groups.get(kk)[1].push(it);
    }
    for (const [gk, lst] of groups.values()) {
      if (lst.length < 2) continue;
      const prim = o.own(E.PRIMARY, role) ? E.PRIMARY[role] : null;
      const at_key = prim ? its.filter((x) => x.cls !== 7 && ravno(prim(x), prim(lst[0]))).length : lst.length;
      for (const it of lst) {
        it.status = 'duplicate'; it.cls = 8;
        it.notes.push(pct('дубль по «%s»: строк с этим ключом %d, совпали %d', [grain, at_key, lst.length]));
      }
      found.push(D([['tab', role], ['grain', grain], ['key', key_label(gk)], ['rows_at_key', at_key],
        ['collided', lst.length], ['rows', lst.map((x) => row_brief(role, x))]]));
    }
  }
  // партия на двух номенклатурах — тоже дубль
  const lots = new Map();
  for (const it of g(tabs, 'production_output', [])) {
    if (it.cls === 7 || !T(g(it.raw, 'lot'))) continue;
    const l = K.f_trim(it.raw.lot);
    if (!lots.has(l)) lots.set(l, []);
    lots.get(l).push(it);
  }
  for (const [lot, lst] of lots) {
    const parts = new Set(lst.map((x) => kluch(o.or(canon_of(x, 'part'), K.f_punct(I(x.raw, 'part'))))));
    if (parts.size > 1) {
      for (const it of lst) {
        it.status = 'duplicate'; it.cls = 8;
        it.notes.push(pct('партия %s на %d позициях', [lot, parts.size]));
      }
      found.push(D([['tab', 'production_output'], ['grain', 'партия на двух позициях'], ['key', lot],
        ['rows_at_key', lst.length], ['collided', lst.length], ['rows', lst.map((x) => row_brief('production_output', x))]]));
    }
  }
  return found;
}

function key_label(gk) {
  if (Array.isArray(gk)) {
    const out = [];
    for (const x of gk) {
      if (x === null || x === undefined || x === '') continue;
      if (x instanceof PyDate) out.push(ru_date(x));
      else if (Array.isArray(x)) out.push(cand_label(x));
      else out.push(strPy(x));
    }
    return out.join(' · ');
  }
  return strPy(gk);
}

function row_brief(role, it) {
  const b = D([['ref', it.ref]]);
  for (const f of ['wo', 'part', 'shift', 'day', 'good', 'scrap', 'uom', 'qty', 'number', 'date', 'asset', 'start']) {
    if (o.own(it.raw, f)) pset(b, f, o.own(it.nums, f) && it.nums[f] !== null ? it.nums[f] : it.raw[f]);
  }
  return b;
}

/** Класс 6: справочник и заказы без действия; заказ, закрытый без выпуска, на который ссылается акт, — «опровергнута
 *  записью». */
function one_sided(tabs) {
  const used = { part: new Set(), wo: new Set(), asset: new Set(), inn: new Set() };
  for (const [role, its] of items(tabs)) {
    for (const it of its) {
      for (const [kt, oc] of values(it.out)) {
        if (o.own(used, kt) && ['exact', 'approved', 'proposed'].includes(oc.status) && oc.canon !== null) {
          if (kt === 'wo' && role !== 'production_output') continue;
          used[kt].add(kluch(oc.canon));
        }
      }
    }
  }
  const ncr_by_wo = new Map();
  for (const it of g(tabs, 'ncrs', [])) {
    const c = canon_of(it, 'wo');
    if (T(c)) {
      if (!ncr_by_wo.has(kluch(c))) ncr_by_wo.set(kluch(c), []);
      ncr_by_wo.get(kluch(c)).push(it);
    }
  }
  const mark = (it, note) => {
    if (it.status === 'matched') {
      it.status = 'unmatched'; it.cls = 6;
      it.notes.push(note);
    }
  };
  for (const it of g(tabs, 'parts', [])) {
    if (!used.part.has(kluch(ft(it, 'code')))) mark(it, 'позиция нигде не встречается: не планировалась и не выпускалась');
  }
  for (const it of g(tabs, 'assets', [])) {
    if (!used.asset.has(kluch(ft(it, 'asset')))) mark(it, 'оборудование ни в выпуске, ни в простоях, ни в плане, ни в ремонтах');
  }
  for (const it of g(tabs, 'counterparties', [])) {
    if (!used.inn.has(kluch(ft(it, 'inn')))) mark(it, 'контрагент ни в заказах, ни в выписке');
  }
  for (const it of g(tabs, 'production_work_orders', [])) {
    const canon = kluch([ft(it, 'number'), god(it.date)]);
    if (used.wo.has(canon)) continue;
    if (E.CLOSED.search(g(it.raw, 'status', ''))) {
      mark(it, 'заказ закрыт, выпуска по нему нет');
      if (it.status === 'unmatched' && it.cls === 6 && ncr_by_wo.has(canon)) {
        const n = ncr_by_wo.get(canon)[0];
        it.contradicted = pct('%s %s', [n.src.name, I(n.raw, 'number')]);
      }
    } else it.notes.push('открытый заказ, выпуска пока нет — держится по статусу');
  }
}

/** Часы двух систем по событию, видному в обеих: простой станка и заявка на его ремонт. Сдвиг ровно на целые часы у
 *  всех пар — похоже, пояс одной из систем объявлен неверно. */
function clock_check(tabs, fresh, decisions) {
  const a_items = g(tabs, 'downtime_events', []), b_items = g(tabs, 'maintenance_work_orders', []);
  if (!a_items.length || !b_items.length) return [];
  const fa = fresh.find((f) => f.role === 'downtime_events');
  const fb = fresh.find((f) => f.role === 'maintenance_work_orders');
  const res = D([['sources', [fa.file, fb.file]], ['offset_hours', null], ['pairs', []], ['pairs_count', 0],
    ['state', 'not_checked']]);
  if (fa.zone === null || fb.zone === null) {
    pset(res, 'why', pct('пояс не задан: %s', [[fa, fb].filter((f) => f.zone === null).map((f) => f.file).join(', ')]));
    return [res];
  }
  if (!fa.trusted || !fb.trusted) {
    pset(res, 'why', 'в источнике даты из будущего — его часам не доверяю');
    return [res];
  }
  const opened = new Map();
  for (const it of b_items) {
    const a = aware(g(it.stamps, 'opened'), fb.zone);
    const c = o.or(canon_of(it, 'asset'), ft(it, 'asset'));
    if (a !== null && it.stamps.opened.has_time) {
      if (!opened.has(kluch(c))) opened.set(kluch(c), []);
      opened.get(kluch(c)).push([a, it]);
    }
  }
  const offs = [];
  for (const it of a_items) {
    const s = aware(g(it.stamps, 'start'), fa.zone);
    const c = o.or(canon_of(it, 'asset'), ft(it, 'asset'));
    if (s === null || !opened.has(kluch(c))) continue;
    const best = o.minKey(opened.get(kluch(c)), (x) => Math.abs(x[0].sub(s).total_seconds()));
    const diff = best[0].sub(s).total_seconds() / 60.0;
    if (Math.abs(diff) <= E.CLOCK_PAIR_HOURS * 60) {
      offs.push(diff);
      res.pairs.push(D([['event', it.ref], ['other', best[1].ref], ['offset_min', R.clean_number(pyRound(diff))]]));
    }
  }
  res.pairs_count = offs.length;
  if (!offs.length) {
    pset(res, 'why', 'нет событий, видных в обеих системах');
    return [res];
  }
  offs.sort((x, y) => x - y);
  const med = offs[Math.floor(offs.length / 2)];
  const h = pyRound(med / 60.0);
  res.offset_hours = h;
  if (h !== 0 && offs.every((x) => Math.abs(x - h * 60) <= E.CLOCK_TOLERANCE)) {
    res.state = 'skew';
    for (const d of G(decisions, 'clock', [])) {
      if (ravno(sorted(o.seq(I(d, 'sources'))), sorted(res.sources)) && ravno(G(d, 'offset_hours'), h)) {
        res.state = 'confirmed'; pset(res, 'by', I(d, 'by')); pset(res, 'at', I(d, 'at'));
      }
    }
  } else res.state = 'ok';
  return [res];
}

function collect_proposals(tabs, decisions) {
  const props = D([]);
  const order = keys(RL.KEY_TITLE);
  for (const role of RL.TAB_ORDER) {
    for (const it of g(tabs, role, [])) {
      if (it.cls === 7 || it.cls === 8) continue;
      for (const [field, [kt, oc]] of items(it.out)) {
        if (oc.status !== 'proposed') continue;
        const pid = kt + '.' + oc.rule;
        const p = o.setdefault(props, pid, D([['id', pid], ['kind', 'normalization'], ['key_type', kt], ['rule', oc.rule],
          ['cls', oc.cls], ['pairs', []], ['rows', 0], ['qty', D([])], ['examples', []], ['revisions', []]]));
        const pair = [it.raw[field], oc.target];
        if (!vIn(pair, p.pairs)) p.pairs.push(pair);
        if (T(oc.revision) && !p.revisions.includes(oc.revision)) p.revisions.push(oc.revision);
        p.rows += 1;
        const q = o.own(it.nums, 'good') ? it.nums.good : g(it.nums, 'qty');
        const u = o.or(RL.norm_uom(g(it.raw, 'uom')), 'ед. не указана');
        if (q !== null) pset(p.qty, u, R.clean_number(N(g(p.qty, u, 0)) + N(q)));
        if (p.examples.length < 3) p.examples.push(D([['ref', it.ref], ['was', it.raw[field]], ['becomes', oc.target]]));
      }
    }
  }
  for (const p of values(props)) {
    pset(p, 'pairs_count', p.pairs.length);
    pset(p, 'pairs_more', Math.max(0, p.pairs.length - 6));
  }
  return sorted(values(props), (p) => [order.indexOf(p.key_type),
    K.LADDERS.part.includes(p.rule) ? K.LADDERS.part.indexOf(p.rule) : 9]);
}

// ---------------------------------------------------------------- счёт

E.STATUSES = ['matched', 'normalized', 'proposed_normalization', 'unmatched', 'duplicate'];

/** d[k] = d.get(k, 0) + 1 с порядком вставки */
const plus1 = (d, k) => pset(d, k, g(d, k, 0) + 1);

function count(tabs) {
  const fig = D([]);
  for (const role of RL.TAB_ORDER) {
    if (!o.own(tabs, role)) continue;
    const its = tabs[role];
    const f = D([['file', its.length ? its[0].src.name : null], ['rows', its.length]]);
    for (const s of E.STATUSES) pset(f, s, its.filter((it) => it.status === s).length);
    pset(f, 'by_class', D([]));
    for (const it of its) if (['unmatched', 'duplicate'].includes(it.status)) plus1(f.by_class, strPy(it.cls));
    pset(f, 'normalized_by_class', D([]));
    pset(f, 'proposed_by_class', D([]));
    for (const it of its) {
      if (it.status === 'normalized') plus1(f.normalized_by_class, strPy(it.cls));
      if (it.status === 'proposed_normalization') plus1(f.proposed_by_class, strPy(it.cls));
    }
    pset(f, 'joined', f.matched + f.normalized);
    pset(f, 'not_joined', f.unmatched + f.duplicate);
    pset(f, 'contradicted', its.filter((it) => T(it.contradicted)).length);
    pset(fig, role, f);
  }
  return fig;
}

const summa = (d) => values(d).reduce((a, b) => a + N(b), 0);

/** Таблица чисел сходится сама с собой — иначе отчёта нет. */
function reconcile(fig) {
  for (const [role, f] of items(fig)) {
    const po = E.STATUSES.reduce((a, s) => a + N(f[s]), 0);
    if (po !== N(f.rows)) throw new Refuse('reconcile', pct('%s: строк %d, а по состояниям %d', [role, f.rows, po]));
    if (N(f.joined) !== N(f.matched) + N(f.normalized)) {
      throw new Refuse('reconcile', pct('%s: сведено не равно «точно» плюс «после приведения»', [role]));
    }
    if (summa(f.by_class) !== N(f.not_joined)) throw new Refuse('reconcile', pct('%s: сумма классов не равна числу несведённых', [role]));
    if (summa(f.normalized_by_class) !== N(f.normalized)) throw new Refuse('reconcile', pct('%s: приведённые не равны сумме классов 2–5', [role]));
    if (keys(f.normalized_by_class).some((k) => !['2', '3', '4', '5'].includes(k))) {
      throw new Refuse('reconcile', pct('%s: приведение вне классов 2–5', [role]));
    }
    if (summa(f.proposed_by_class) !== N(f.proposed_normalization)) {
      throw new Refuse('reconcile', pct('%s: предложенные не равны сумме своих классов', [role]));
    }
  }
}

/** sum() Python 3.12+ значений nums → clean_number */
const sumNums = (sp) => R.clean_number(pySum(sp)[0]);

/** Выпуск в окне по позициям: итог только по сведённым строкам; дубль, разные единицы — итога нет; строки, ждущие
 *  «да», — отдельно, «предварительно». */
function output_totals(tabs) {
  const rows = g(tabs, 'production_output', []).filter((it) => it.cls !== 7);
  const parts = new Map();
  for (const it of rows) {
    const p = canon_of(it, 'part');
    if (p === null) continue;
    if (!parts.has(p)) parts.set(p, []);
    parts.get(p).push(it);
  }
  const out = [];
  for (const p of sorted([...parts.keys()])) {
    const lst = parts.get(p);
    const t = D([['part', p], ['rows', lst.length], ['good', null], ['scrap', null], ['uom', null], ['provisional_good', null],
      ['provisional_rows', 0], ['refused', []]]);
    if (lst.some((it) => it.status === 'duplicate')) t.refused.push('дубль ключа');
    if (lst.some((it) => it.flags.includes('units_conflict'))) t.refused.push('разные единицы');
    if (lst.some((it) => it.flags.includes('mixed_sign'))) {
      t.refused.push(lst.some((it) => ['good', 'scrap'].some((f) => N(o.or(g(it.nums, f), 0)) < 0))
        ? 'количество меньше нуля (сторно?)' : 'знаки вперемешку');
    }
    const firm = lst.filter((it) => ['matched', 'normalized'].includes(it.status));
    const prov = lst.filter((it) => it.status === 'proposed_normalization');
    const uoms = o.unikalnye(firm.concat(prov).map((it) => o.or(g(it.extra, 'uom'), RL.norm_uom(g(it.raw, 'uom')))));
    if (uoms.length === 1) t.uom = uoms[0];
    if (!firm.length && !t.refused.length) t.refused.push('сведённых строк нет');
    if (firm.concat(prov).some((it) => g(it.nums, 'good') === null)) t.refused.push('не читается количество');
    if (firm.length && !t.refused.length) {
      t.good = sumNums(firm.map((it) => it.nums.good));
      const blank = firm.filter((it) => g(it.nums, 'scrap') === null);
      pset(t, 'scrap_blank_rows', blank.length);     // брак не записан — пусто, а не ноль: итога брака нет
      t.scrap = blank.length ? null : sumNums(firm.map((it) => it.nums.scrap));
    }
    const hard = t.refused.filter((r) => r !== 'сведённых строк нет');
    if (prov.length && !hard.length) {
      t.provisional_rows = prov.length;
      t.provisional_good = sumNums(firm.concat(prov).map((it) => it.nums.good));
    }
    pset(t, 'firm_rows', firm.length);
    out.push(t);
  }
  return out;
}

function questions(tabs, dups, units) {
  const q = D([['orphans', []], ['ambiguous', []], ['duplicates', dups], ['contradicted', []],
    ['units_no_factor', units.summary]]);
  for (const role of RL.TAB_ORDER) {
    for (const it of g(tabs, role, [])) {
      for (const [field, [kt, oc]] of items(it.out)) {
        if (it.cls === 7) continue;
        if (oc.status === 'unmatched') {
          q.orphans.push(D([['tab', role], ['ref', it.ref], ['key', RL.KEY_TITLE[kt]], ['value', it.raw[field]],
            ['note', oc.note]]));
        } else if (oc.status === 'ambiguous') {
          q.ambiguous.push(D([['tab', role], ['ref', it.ref], ['key', RL.KEY_TITLE[kt]], ['value', it.raw[field]],
            ['candidates', oc.candidates.map(cand_label)]]));
        }
      }
      if (T(it.contradicted)) {
        q.contradicted.push(D([['tab', role], ['ref', it.ref], ['record', g(it.raw, 'number')], ['by', it.contradicted]]));
      }
    }
  }
  return q;
}

function applied(tabs) {
  const out = D([]);
  for (const role of RL.TAB_ORDER) {
    for (const it of g(tabs, role, [])) {
      for (const [field, [kt, oc]] of items(it.out)) {
        if (oc.status !== 'approved') continue;
        const k = kt + '.' + oc.rule;
        const a = o.setdefault(out, k, D([['id', k], ['key_type', kt], ['rule', oc.rule], ['cls', oc.cls], ['rows', 0],
          ['example', null], ['by', oc.by], ['at', oc.at]]));
        a.rows += 1;
        if (a.example === null) a.example = D([['ref', it.ref], ['was', it.raw[field]], ['becomes', oc.target]]);
      }
    }
  }
  return values(out);
}

function integrity_summary(tabs) {
  const out = D([]);
  for (const role of RL.TAB_ORDER) {
    for (const it of g(tabs, role, [])) {
      for (const f of it.flags) {
        const s = o.setdefault(out, f, D([['count', 0], ['examples', []]]));
        s.count += 1;
        if (s.examples.length < 3) s.examples.push(D([['tab', role], ['ref', it.ref], ['note', g(it.flag_notes, f, '')]]));
      }
    }
  }
  return out;
}

/** Число по-русски: 1 260,5 — без 1e+06. */
function fmt(x) {
  if (x === null || x === undefined) return '—';
  const v = R.clean_number(pyRound(N(x), 4));
  const t = Number.isInteger(v) ? pyFormat(v, ',') : str.rstrip(str.rstrip(pyFormat(N(v), ',.4f'), '0'), '.');
  return t.split(',').join(' ').split('.').join(',');
}

// ---------------------------------------------------------------- строка набора по договору

const AS_OF = { production_output: ['day'], downtime_events: ['start'], maintenance_work_orders: ['opened'],
  ncrs: ['date'], bank_payments: ['date'], plan: ['date'] };
const RX_SMENA = re.compile(String.raw`^(\d{1,2}):(\d{2})`);

/** Когда источник записал строку: время действия у действий и истории, время выгрузки у справочников и заказов. */
function as_of(it) {
  const src = it.src;
  let st = null;
  for (const f of g(AS_OF, src.role, [])) st = g(it.stamps, f);
  if (src.role === 'production_output' && st !== null) {
    const m = RX_SMENA.match(g(it.raw, 'shift', ''));
    if (m) st = new R.Stamp(st.dt.replace({ hour: o.intPy(m.group(1)), minute: o.intPy(m.group(2)) }), true, st.offset_min);
  }
  if (st === null) st = g(it.src, '_formed');
  const flag = it.flags.includes('future_timestamp') ? 'untrusted' : null;
  if (st === null) return [null, o.or(flag, 'no_zone')];
  const a = aware(st, src.zone);
  if (a !== null) return [st.has_time ? a.isoformat('T', 'seconds') : a.date().isoformat(), flag];
  return [st.has_time ? st.dt.isoformat('T', 'seconds') : st.date.isoformat(), o.or(flag, 'no_zone')];
}

/** [приведённое, как в выгрузке] для ключа строки. */
function key_pair(it, field) {
  const v = o.or(g(it.raw, field), null);
  if (!o.own(it.out, field)) return [T(v) ? K.f_trim(v) : null, v];
  const oc = it.out[field][1];
  let c = ['exact', 'approved'].includes(oc.status) ? oc.canon : null;
  if (Array.isArray(c)) c = c[0];
  return [c, v];
}

function wo_year(it, field) {
  if (!o.own(it.out, field)) return null;
  const oc = it.out[field][1];
  return ['exact', 'approved'].includes(oc.status) && Array.isArray(oc.canon) ? oc.canon[1] : null;
}

/** r.update(k=v, …) — по порядку пар */
const upd = (r, pary) => { for (const [k, v] of pary) pset(r, k, v); };

function dataset_row(role, it, site) {
  const src = it.src;
  const [a, flag] = as_of(it);
  const r = D([
    ['site', site], ['source_system', src.system], ['source_ref', it.ref], ['as_of', a], ['as_of_flag', flag],
    ['window_scope', RL.ROLES[role].kind], ['join_status', it.status], ['mismatch_class', it.cls],
    ['contradicted_by', it.contradicted], ['integrity_flags', it.flags.length ? it.flags.slice() : null],
    ['join_notes', it.notes.length ? it.notes.slice() : null],
  ]);
  const n = it.nums, raw = it.raw, st = it.stamps;
  const nn = (f) => g(n, f);
  const rr = (f) => o.or(g(raw, f), null);
  const d = (f) => {
    const s = g(st, f);
    return T(s) ? s.date.isoformat() : null;
  };
  const t = (f) => {
    const s = g(st, f);
    if (s === null) return null;
    const x = aware(s, src.zone);
    return x !== null ? x.isoformat('T', 'seconds') : s.dt.isoformat('T', 'seconds');
  };
  const rev = g(it.extra, 'part_revision');
  if (role === 'parts') {
    upd(r, [['part_number', ft(it, 'code')], ['part_number_verbatim', raw.code], ['part_article', rr('article')],
      ['description', rr('name')], ['uom', RL.norm_uom(g(raw, 'uom'))], ['amount', nn('cost')],
      ['currency', nn('cost') !== null ? 'RUB' : null], ['vat', 'неизвестно']]);
  } else if (role === 'production_work_orders') {
    const [pn, pv] = key_pair(it, 'part');
    const so = rr('so');
    upd(r, [['production_wo', ft(it, 'number')], ['production_wo_verbatim', raw.number], ['production_wo_year', god(it.date)],
      ['doc_date', d('date')], ['part_number', pn], ['part_number_verbatim', pv], ['part_revision', rev], ['qty', nn('qty')],
      ['uom', null], ['due_date', d('due')], ['status', rr('status')], ['sales_order', T(so) ? K.f_trim(so) : null],
      ['sales_order_verbatim', so], ['sales_order_year', null]]);
  } else if (role === 'sales_orders') {
    const [pn, pv] = key_pair(it, 'part');
    const [inn, innv] = key_pair(it, 'inn');
    upd(r, [['sales_order', ft(it, 'number')], ['sales_order_verbatim', raw.number], ['sales_order_year', god(it.date)],
      ['doc_date', d('date')], ['customer', rr('customer')], ['inn', inn], ['inn_verbatim', innv], ['part_number', pn],
      ['part_number_verbatim', pv], ['part_revision', rev], ['qty', nn('qty')], ['qty_verbatim', g(it.extra, 'qty_verbatim')],
      ['uom', null], ['amount', nn('price')], ['currency', nn('price') !== null ? 'RUB' : null], ['vat', 'неизвестно'],
      ['promised_date', d('promised')]]);
  } else if (role === 'assets') {
    upd(r, [['asset_id', ft(it, 'asset')], ['asset_id_verbatim', raw.asset], ['description', rr('name')], ['area', rr('area')],
      ['model', rr('model')]]);
  } else if (role === 'counterparties') {
    upd(r, [['name', rr('cp_name')], ['inn', ft(it, 'inn')], ['inn_verbatim', raw.inn], ['kpp', rr('kpp')]]);
  } else if (role === 'uom_conversions') {
    const [pn, pv] = key_pair(it, 'part');
    upd(r, [['part_number', pn], ['part_number_verbatim', pv], ['uom_from', RL.norm_uom(g(raw, 'unit_from'))],
      ['uom_to', RL.norm_uom(g(raw, 'base'))], ['factor', nn('factor')]]);
  } else if (role === 'production_output') {
    const [wn, wv] = key_pair(it, 'wo');
    const [pn, pv] = key_pair(it, 'part');
    const [an, av] = key_pair(it, 'asset');
    const lot = rr('lot');
    upd(r, [['production_wo', wn], ['production_wo_verbatim', wv], ['production_wo_year', wo_year(it, 'wo')],
      ['part_number', pn], ['part_number_verbatim', pv], ['part_revision', rev], ['shift', g(raw, 'shift')],
      ['production_day', d('day')], ['qty_good', nn('good')], ['qty_scrap', nn('scrap')],
      ['qty_good_verbatim', g(it.extra, 'qty_good_verbatim')], ['qty_scrap_verbatim', g(it.extra, 'qty_scrap_verbatim')],
      ['uom', o.or(g(it.extra, 'uom'), RL.norm_uom(g(raw, 'uom')))], ['uom_verbatim', g(it.extra, 'uom_verbatim')],
      ['uom_conversion', g(it.extra, 'uom_conversion')], ['lot_number', T(lot) ? K.f_trim(lot) : null],
      ['lot_number_verbatim', lot], ['asset_id', an], ['asset_id_verbatim', av]]);
  } else if (role === 'downtime_events') {
    const [an, av] = key_pair(it, 'asset');
    upd(r, [['asset_id', an], ['asset_id_verbatim', av], ['started_at', t('start')], ['ended_at', t('end')],
      ['minutes', nn('minutes')], ['minutes_computed', g(it.extra, 'minutes_computed')], ['reason_code', rr('reason')],
      ['comment', rr('comment')]]);
  } else if (role === 'plan') {
    const [pn, pv] = key_pair(it, 'part');
    const [an, av] = key_pair(it, 'asset');
    upd(r, [['plan_date', d('date')], ['part_number', pn], ['part_number_verbatim', pv], ['part_revision', rev],
      ['qty', nn('qty')], ['uom', null], ['asset_id', an], ['asset_id_verbatim', av], ['area', rr('area')],
      ['planned_hours', nn('hours')]]);
  } else if (role === 'maintenance_work_orders') {
    const [an, av] = key_pair(it, 'asset');
    upd(r, [['maintenance_wo', ft(it, 'ticket')], ['asset_id', an], ['asset_id_verbatim', av], ['kind', rr('kind')],
      ['opened_at', t('opened')], ['closed_at', t('closed')], ['reason', rr('reason')], ['closeout_notes', rr('done')]]);
  } else if (role === 'ncrs') {
    const [wn, wv] = key_pair(it, 'wo');
    const [pn, pv] = key_pair(it, 'part');
    const [ln, lv] = key_pair(it, 'lot');
    upd(r, [['ncr_id', ft(it, 'number')], ['ncr_date', d('date')], ['production_wo', wn], ['production_wo_verbatim', wv],
      ['production_wo_year', wo_year(it, 'wo')], ['part_number', pn], ['part_number_verbatim', pv], ['part_revision', rev],
      ['lot_number', ln], ['lot_number_verbatim', lv], ['customer', rr('customer')], ['status', rr('status')]]);
  } else if (role === 'bank_payments') {
    const [inn, innv] = key_pair(it, 'inn');
    upd(r, [['pay_date', d('date')], ['inn', inn], ['inn_verbatim', innv], ['amount', nn('amount')], ['currency', 'RUB'],
      ['vat', 'неизвестно'], ['purpose', rr('purpose')]]);
  }
  return r;
}

Object.assign(E, { Refuse, tz, aware, _formed_iso, is_future, iso_date, ru_date, short_hash, Item, load_source,
  read_manifest, consolidate, class_summary, compute_window, build_matchers, resolve_keys, canon_of, firm_canon,
  span_minutes, integrity, check_units, set_statuses, join_note, cand_label, find_duplicates, key_label, row_brief,
  one_sided, clock_check, collect_proposals, count, reconcile, output_totals, questions, applied, integrity_summary, fmt,
  as_of, key_pair, wo_year, dataset_row });
