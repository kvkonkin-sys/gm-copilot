'use strict';
// Лестница нормо-часов по операции — перенос ladder.py (эталон — он, рядом). Ступени: 1 — техпроцесс, 2 — факт
// закрытых заказов, 3 — расчёт по подтверждённой оценке, «2н» — факт, похожий на норматив, 4 — оценка человека.
// Часы, что уходят в запись КП, — float Python (PyFloat); часы оценки человека — как записаны в его файле.
const C = require('./common.cjs');
const TB = require('./tables.cjs');
const { current_routing } = require('./estimate.cjs');

const { PyError, pyRound } = C._sovm;
const { num, norm_key, fmt, T, N, fl, g, G, I, D, pct, sorted, srez, keys } = C;

const E = module.exports;

E.DEFAULT_THRESHOLD = 15.0;
E.RANK = { 1: 1, 2: 2, 3: 3, '2н': 4, 4: 5 };
E.RUNG_TITLE = { 1: 'техпроцесс', 2: 'факт закрытых заказов', 3: 'расчёт по оценке операций',
  '2н': 'факт, похожий на норматив', 4: 'оценка человека' };

function _time(row, col, unit, want) {
  const v = col ? num(g(row, col)) : null;
  if (v === null) return null;
  if (unit === want) return v;
  return unit === 'ч' && want === 'мин' ? v * 60 : v / 60;
}

const _same_op = (a, b) => C._sovm.str.lstrip(norm_key(a), '0') === C._sovm.str.lstrip(norm_key(b), '0');

function routing_rung(line, op, routing) {
  const notes = [];
  if (!T(routing)) return [null, notes];
  const sets = current_routing(line, routing);
  for (const r of sets.superseded) {
    if (_same_op(g(r, 'оп'), I(op, 'op'))) {
      notes.push(pct('техпроцесс изм. %s — заменён, не используется (%s:строка %d)', [g(r, 'изм'), routing.file, r._row]));
    }
  }
  const [tpz_c, tpz_u] = TB.unit_col(I(routing, 'header'), 'тпз');
  const [tsh_c, tsh_u] = TB.unit_col(routing.header, 'тшт');
  for (const r of sets.current) {
    if (!_same_op(g(r, 'оп'), op.op)) continue;
    if ((tpz_c && !tpz_u) || (tsh_c && !tsh_u)) {
      notes.push('в техпроцессе единица времени не объявлена (столбец без «_ч» или «_мин») — не используется');
      return [null, notes];
    }
    const tpz = _time(r, tpz_c, tpz_u, 'ч'), tsh = _time(r, tsh_c, tsh_u, 'мин');
    if (sets.unrecorded.includes(r)) {
      notes.push(pct('изменение в техпроцессе не записано — подтвердите, что он для изм. %s', [g(line, 'revision')]));
    }
    if (tpz === null || tsh === null) {
      notes.push(pct('в техпроцессе у операции нет Тпз или Тшт (%s:строка %d)', [routing.file, r._row]));
      return [null, notes];
    }
    return [D([['rung', '1'], ['tpz_h', fl(tpz)], ['tsht_min', fl(tsh)], ['spread', 'норма техпроцесса, разброса нет'],
      ['sources', [pct('%s:строка %d', [routing.file, r._row])]]]), notes];
  }
  return [null, notes];
}

function median(sp) {
  const a = sp.slice().sort((x, y) => x - y);
  const n = a.length;
  if (!n) throw new PyError('StatisticsError', 'no median for empty data');
  return n % 2 ? a[(n - 1) / 2] : (a[n / 2 - 1] + a[n / 2]) / 2;
}
const minA = (a) => a.reduce((m, x) => (x < m ? x : m));
const maxA = (a) => a.reduce((m, x) => (x > m ? x : m));

/** → [ступень 2, ступень «2н», заметки]. */
function actuals_rung(line, op, actuals, routing_tsht) {
  const notes = [];
  if (!T(actuals)) return [null, null, notes];
  const h = I(actuals, 'header');
  const [pz_c, pz_u] = TB.unit_col(h, 'факт_пз');
  const [sh_c, sh_u] = TB.unit_col(h, 'факт_шт');
  const [tot_c, tot_u] = TB.unit_col(h, 'факт_всего');
  const rev = norm_key(g(line, 'revision'));
  const split = [];
  for (const r of actuals.rows) {
    if (norm_key(g(r, 'деталь')) !== norm_key(g(line, 'part_number')) || !_same_op(g(r, 'оп'), I(op, 'op'))) continue;
    const src = pct('%s:строка %d (заказ %s)', [actuals.file, r._row, g(r, 'заказ')]);
    if (T(g(r, 'изм')) && norm_key(g(r, 'изм')) !== rev) {
      notes.push(pct('факт заказа %s — прежнее изменение %s, только для сверки', [g(r, 'заказ'), g(r, 'изм')]));
      continue;
    }
    const qty = num(g(r, 'кол_во'));
    const pz = pz_u ? _time(r, pz_c, pz_u, 'ч') : null;
    const sh_total = sh_u ? _time(r, sh_c, sh_u, 'ч') : null;
    if (pz === null || sh_total === null || !T(qty)) {
      const tot = tot_u ? _time(r, tot_c, tot_u, 'ч') : null;
      if (tot !== null) {
        notes.push(pct('заказ %s: только общий итог %s ч на %s шт — разделение на наладку и штучное неизвестно, '
          + 'на штуку не делится', [g(r, 'заказ'), fmt(tot), fmt(qty)]));
      }
      continue;
    }
    split.push({ order: g(r, 'заказ'), tpz: pz, tsht: sh_total * 60 / qty, src });
  }
  if (!split.length) return [null, null, notes];
  const rt = routing_tsht === null ? null : N(routing_tsht);
  for (const s of split) s.probable = rt !== null && Math.abs(s.tsht - rt) <= 0.01 * rt;
  for (const a of split) {
    for (const b of split) {
      if (a !== b && Math.abs(a.tsht - b.tsht) <= 0.01 * Math.max(a.tsht, b.tsht)) a.probable = b.probable = true;
    }
  }
  const out = {};
  for (const [flag, key] of [[false, '2'], [true, '2н']]) {
    const grp = split.filter((s) => s.probable === flag);
    if (!grp.length) continue;
    const ts = grp.map((s) => s.tsht);
    out[key] = D([['rung', key], ['tpz_h', fl(median(grp.map((s) => s.tpz)))], ['tsht_min', fl(median(ts))],
      ['spread', pct('мин %s · медиана %s · макс %s мин/шт по %d заказам', [fmt(minA(ts)), fmt(median(ts)),
        fmt(maxA(ts)), grp.length])],
      ['sources', grp.map((s) => s.src)]]);
    if (flag) {
      notes.push(pct('факт заказов %s совпадает с нормой или между собой в пределах 1 %% — похоже на норматив под '
        + 'видом факта, ниже расчёта', [C.pjoin(', ', grp.map((s) => s.order))]));
    }
  }
  return [out['2'] || null, out['2н'] || null, notes];
}

function calc_rung(line, op, est, profile) {
  const notes = [];
  if (!T(est) || I(I(est, 'approval'), 'status') !== 'confirmed') {
    return [null, T(est) && T(g(op, 'mode')) ? ['оценка операций не подтверждена на точке 3 — расчёта нет'] : []];
  }
  const mode = g(op, 'mode') || {};
  if (!['D', 'L'].every((k) => T(G(mode, k)))) return [null, notes];
  const setup = G(G(profile, 'setup_hours_by_class') || {}, I(op, 'machine_class'));
  let cut = null;
  const cutting = G(profile, 'cutting') || {};
  for (const mat of keys(cutting)) {
    if (norm_key(g(line, 'material')).includes(norm_key(mat))) cut = G(cutting[mat], op.machine_class);
  }
  if (setup === null || !T(cut) || !T(G(cut, 'V')) || !T(G(cut, 'Sz'))) {
    notes.push(pct('для операции %s нет режимов резания или Тпз класса «%s» в профиле — расчёта нет', [op.op,
      op.machine_class]));
    return [null, notes];
  }
  const V = N(cut.V), Sz = N(cut.Sz), Dm = N(mode.D), L = N(mode.L);
  const z = T(G(mode, 'z')) ? N(mode.z) : 1, passes = T(G(mode, 'passes')) ? N(mode.passes) : 1;
  const n = 1000.0 * V / (Math.PI * Dm);
  const feed = n * Sz * z;
  const tsht = passes * L / feed;
  return [D([['rung', '3'], ['tpz_h', fl(C.floatPy(setup))], ['tsht_min', fl(tsht)],
    ['spread', pct('расчёт: n = 1000·%s/(π·%s) = %s об/мин, F = n·%s·%s = %s мм/мин, t = %s·%s/F', [fmt(V), fmt(Dm),
      fmt(n, 1), fmt(Sz, 3), fmt(z), fmt(feed, 1), fmt(passes), fmt(L)])],
    ['sources', ['оценка операций (точка 3)', 'профиль: режимы резания и Тпз по классам станков']]]), notes];
}

function hand_rung(op, hand) {
  const h = G(hand || {}, I(op, 'op'));
  if (!T(h)) return null;
  return D([['rung', '4'], ['tpz_h', I(h, 'tpz_h')], ['tsht_min', I(h, 'tsht_min')],
    ['spread', 'от допущений оценщика, разброса нет'],
    ['sources', [pct('оценка: %s, %s; уточнит: %s', [I(h, 'by'), srez(I(h, 'at'), 0, 10), I(h, 'refine')])]]]);
}

/** Рабочий центр операции — тот, по которому выгружена загрузка цеха. → [центр или None, откуда словами]. */
function work_center(line, op, routing, named) {
  if (T(g(op, 'work_center'))) return [op.work_center, null];
  const cls = g(op, 'machine_class');
  const n = G(named || {}, norm_key(cls));
  if (T(n)) {
    return [I(n, 'center'), pct('рабочий центр %s для класса «%s» назван человеком (%s, %s)', [n.center, cls, I(n, 'by'),
      srez(I(n, 'at'), 0, 10)])];
  }
  if (T(routing)) {
    const ok = (r) => {
      const rc = norm_key(g(r, 'рц'));
      return rc && rc !== 'сторонняя' && (!T(g(r, 'класс')) || norm_key(r['класс']) === norm_key(cls));
    };
    const same = routing.rows.filter((r) => ok(r) && norm_key(g(r, 'деталь')) === norm_key(g(line, 'part_number'))
      && _same_op(g(r, 'оп'), I(op, 'op')));
    if (new Set(same.map((r) => norm_key(I(r, 'рц')))).size === 1) {
      const r = same[0];
      return [r['рц'], pct('рабочий центр %s — по техпроцессу той же операции, изм. %s (%s:строка %d)', [r['рц'],
        g(r, 'изм') || 'не записано', routing.file, r._row])];
    }
    const by_cls = routing.rows.filter((r) => ok(r) && T(g(r, 'класс')));
    const cs = C.sortedSet(by_cls.map((r) => I(r, 'рц')));
    if (cs.length === 1) {
      return [cs[0], pct('рабочий центр %s — единственный центр класса «%s» в техпроцессе (%s:строка %d)', [cs[0], cls,
        routing.file, by_cls[0]._row])];
    }
    if (cs.length > 1) {
      return [null, pct('класс «%s» в техпроцессе %s — на центрах %s: какой взять, не угадываю', [cls, routing.file,
        cs.join(', ')])];
    }
    return [null, pct('класса «%s» в техпроцессе %s нет — рабочий центр не назван', [cls, routing.file])];
  }
  return [null, pct('техпроцесса в выгрузках нет — рабочий центр для класса «%s» не назван', [cls])];
}

/** Где искали нормы времени операции и что нашли. */
function searched(line, op, routing, actuals, notes) {
  const part = g(line, 'part_number') || '—', rev = g(line, 'revision') || 'не указано';
  const out = [];
  if (!T(routing)) out.push('техпроцесса в выгрузках нет');
  else if (!routing.rows.some((r) => norm_key(g(r, 'деталь')) === norm_key(g(line, 'part_number')))) {
    out.push(pct('в техпроцессе %s детали %s нет (строк %d)', [routing.file, part, routing.rows.length]));
  } else {
    out.push(pct('в техпроцессе %s у детали %s нет операции %s изменения %s', [routing.file, part, op.op, rev]));
  }
  if (!T(actuals)) out.push('факта закрытых заказов в выгрузках нет');
  else {
    out.push(pct('в факте закрытых заказов %s по детали %s, операции %s, изменению %s заказов нет', [actuals.file, part,
      op.op, rev]));
  }
  return out.concat(notes.filter((n) => !out.includes(n)));
}

function _div(other, base) {
  if (other === null || other === undefined || !T(base)) return null;
  return fl(pyRound((N(other) - N(base)) / N(base) * 100, 1));
}

/** Записи операций для калькуляции. → [операции, порог]. */
function ladder(line, est, inputs, profile, hand) {
  profile = T(profile) ? profile : {};
  let threshold = G(profile, 'variance_threshold_pct'), th_note = null;
  if (threshold === null) {
    threshold = fl(E.DEFAULT_THRESHOLD);
    th_note = '15 % — порог по умолчанию, не задан предприятием';
  }
  const routing = g(inputs, 'routing'), actuals = g(inputs, 'actuals');
  const ops = [];
  for (const op of I(est, 'operations')) {
    const rec = D([['op', I(op, 'op')], ['description', I(op, 'description')], ['machine_class', I(op, 'machine_class')],
      ['work_center', null], ['outside', I(op, 'outside')], ['notes', []]]);
    if (T(op.outside)) {
      Object.assign(rec, { rung: null, tpz_h: null, tsht_min: null });
      ops.push(rec);
      continue;
    }
    const [wc, wc_note] = work_center(line, op, routing, g(inputs, 'centers'));
    rec.work_center = wc;
    if (T(wc_note)) {
      rec.notes.push(wc_note);
      if (!T(rec.work_center)) rec.work_center_missing = wc_note;
    }
    const [r1, n1] = routing_rung(line, op, routing);
    rec.notes.push(...n1);
    const [r2, r2n, n2] = actuals_rung(line, op, actuals, r1 ? r1.tsht_min : null);
    rec.notes.push(...n2);
    const [r3, n3] = calc_rung(line, op, est, profile);
    rec.notes.push(...n3);
    const r4 = hand_rung(op, hand);
    const found = sorted([r1, r2, r3, r2n, r4].filter((r) => r), (r) => E.RANK[r.rung]);
    if (!found.length) {
      Object.assign(rec, { rung: null, tpz_h: null, tsht_min: null,
        searched: searched(line, op, routing, actuals, n1.concat(n2, n3)),
        blocked: pct('для операции %s нет ни техпроцесса, ни факта, ни расчёта — нужна оценка человека и кто её '
          + 'уточнит', [op.op]) });
      ops.push(rec);
      continue;
    }
    const base = found[0];
    Object.assign(rec, { rung: base.rung, rung_title: E.RUNG_TITLE[base.rung], tpz_h: base.tpz_h,
      tsht_min: base.tsht_min, spread: base.spread, sources: base.sources, checks: [] });
    if (base.rung !== '1') {
      const why = [];
      if (!r1) why.push('техпроцесса текущего изменения нет');
      if (['2н', '4'].includes(base.rung) && !r3) why.push('расчёта нет');
      if (r2n && base.rung === '2н') why.push('факт похож на норматив');
      rec.rung_note = why.join('; ');
    }
    for (const other of found.slice(1)) {
      const d_tpz = _div(other.tpz_h, base.tpz_h), d_tsh = _div(other.tsht_min, base.tsht_min);
      const over = [d_tpz, d_tsh].some((d) => d !== null && Math.abs(N(d)) > N(threshold));
      rec.checks.push(D([['rung', other.rung], ['title', E.RUNG_TITLE[other.rung]], ['tpz_h', other.tpz_h],
        ['tsht_min', other.tsht_min], ['div_tpz_pct', d_tpz], ['div_tsht_pct', d_tsh], ['over_threshold', over],
        ['sources', other.sources]]));
    }
    if (th_note && rec.checks.length) rec.notes.push(th_note);
    ops.push(rec);
  }
  return [ops, threshold];
}

Object.assign(E, { _time, _same_op, routing_rung, median, actuals_rung, calc_rung, hand_rung, work_center,
  searched, _div, ladder });
