'use strict';
// Калькуляция по разрывам количества и проверка срока по загрузке цеха — перенос costing.py (эталон — он, рядом).
// Формулы и правила — в шапке costing.py. Деньги и часы, что уходят в запись КП, — float Python (PyFloat); ставки и
// цены из файлов человека — как записаны (PyFloat или int), как их кладёт Python.
const C = require('./common.cjs');
const VY = require('./vybor.cjs');

const { PyError, PyFloat, dt } = C._sovm;
const { refuse, num, num_prichina, date, norm_key, fmt, add_workdays, is_workday, kop, T, N, fl, g, G, I, D, pct,
  keys, pset, sortedSet, maxKey } = C;

const E = module.exports;

E.DEFAULT_RATE_DAYS = 90;
E.DEFAULT_PRICE_AGE = 90;
E.PLACEHOLDER = 'условное значение, не подтверждено';
E.TITLES = { labor: 'ставка труда', overhead: 'ставка накладных', margin: 'правило прибыли', vat: 'НДС' };
E.ASK_USN = 'НДС записан двояко: упрощённая система без НДС и ставка %s %% — цену не считаю и не угадываю. Спросите: '
  + '«НДС вы не платите вовсе или платите — по какой ставке?»';
E.ASK_CONTRIB = 'ставка труда — без взносов, а процент взносов не назван: без него себестоимость занижена, цену не '
  + 'считаю и процент не придумываю — назовите, какой процент страховых взносов начисляете на зарплату';

const dmy = (d) => d.strftime('%d.%m.%Y');
const dney = (a, b) => a.toordinal() - b.toordinal();
const isF = (x) => x instanceof PyFloat || (typeof x === 'number' && !Number.isInteger(x));

/** int(x) Python для чисел дней: float — к нулю, строка — целое число. */
function intPy(x) {
  if (C.isNum(x)) return Math.trunc(N(x));
  if (typeof x === 'string' && /^\s*[+-]?\d+\s*$/.test(x)) return Number(x);
  if (typeof x === 'string') throw new PyError('ValueError', "invalid literal for int() with base 10: " + C._sovm.pyRepr(x));
  throw new PyError('TypeError', "int() argument must be a string, a bytes-like object or a real number, not '"
    + C.tipPy(x) + "'");
}

/** → [запись, пометка, почему блок]. */
function rate(rates, key, today) {
  const r = G(T(rates) ? rates : {}, key);
  if (T(r) && T(G(r, 'conflict'))) return [null, null, r.conflict];
  let value = !T(r) ? null : (key === 'margin' ? G(r, 'default') : G(r, 'value'));
  if (key === 'vat' && T(r) && T(G(r, 'usn'))) {
    const nv = num(value);
    if (nv !== null && nv !== 0) return [null, null, pct(E.ASK_USN, [fmt(nv)])];
    value = 0;
  }
  if (!T(r) || value === null) return [null, null, pct('%s не задана', [E.TITLES[key]])];
  if (!T(G(r, 'date')) || !T(G(r, 'source'))) return [null, null, pct('у записи «%s» нет даты или источника', [E.TITLES[key]])];
  const d = date(r.date);
  if (d && +d > +today) {
    return [null, null, pct('%s от %s — дата позже сегодняшней: ставка ещё не действует, не взята', [E.TITLES[key], dmy(d)])];
  }
  const until = T(G(r, 'valid_until')) ? date(r.valid_until) : (d ? d.add(new dt.PyTimedelta({ days: E.DEFAULT_RATE_DAYS })) : null);
  if (until === null || +until < +today) {
    return [null, null, pct('%s истекла %s — подтвердите заново', [E.TITLES[key], until ? until.isoformat() : '?'])];
  }
  const label = G(r, 'state') !== 'confirmed' || !T(G(r, 'by')) ? E.PLACEHOLDER : null;
  return [r, label, null];
}

/** Правила, без которых счёт неверен при любых числах: отказ, а не пометка. */
function check_rules(rates) {
  const errs = [];
  const R = T(rates) ? rates : {};
  const m = G(R, 'margin');
  if (T(m) && !T(G(m, 'conflict')) && !['markup', 'share'].includes(G(m, 'kind'))) {
    errs.push('в правиле прибыли не сказано, наценка это (цена = себестоимость × (1 + m)) или доля в цене '
      + '(цена = себестоимость / (1 − m)): «kind»: «markup» или «share». Одно и то же число даёт две '
      + 'разные цены — спросите у предприятия, как у них принято');
  }
  const lab = G(R, 'labor');
  if (T(lab) && typeof G(lab, 'with_contributions') !== 'boolean') {
    errs.push('в ставке труда не сказано, с взносами она или без: «with_contributions»: true или false');
  }
  const ov = G(R, 'overhead');
  if (T(ov) && !['machine_hour', 'labor_percent'].includes(G(ov, 'base'))) {
    errs.push('у ставки накладных не названа база: «base»: «machine_hour» (₽ за час) или «labor_percent» '
      + '(% от зарплаты)');
  }
  if (errs.length) throw refuse('правила ставок в rates.json неполные:\n- ' + errs.join('\n- '));
}

/** Взносы к зарплате, если ставка без них: → [процент или None, почему блок или None]. */
function contributions(lab) {
  if (!T(lab) || G(lab, 'with_contributions') !== false) return [null, null];
  const p = num(G(lab, 'contributions_pct'));
  if (p === null || !(p > 0 && p < 100)) return [null, E.ASK_CONTRIB];
  return [p, null];
}

function margin_pct(rule, customer, job_type = null) {
  const bc = G(rule, 'by_customer') || {};
  for (const name of keys(bc)) {
    if (norm_key(name) === norm_key(customer)) return [C.floatPy(bc[name]), 'для заказчика'];
  }
  const bj = G(rule, 'by_job_type') || {};
  if (T(job_type) && C.own(bj, job_type)) return [C.floatPy(bj[job_type]), 'по виду работ'];
  return [C.floatPy(I(rule, 'default')), 'общее'];
}

function price_rows(prices, name) {
  if (!T(prices)) return [];
  return I(prices, 'rows').filter((r) => norm_key(g(r, 'материал')) === norm_key(name));
}

const vBudushchem = (r, today) => { const d = date(g(r, 'дата')); return !!d && +d > +today; };

/** Строки цены с датой позже сегодняшней: называем, что не взяли. */
function future_rows(prices, name, today) {
  return price_rows(prices, name).filter((r) => vBudushchem(r, today)).map((r) => pct(
    'цена «%s» от %s (%s) — дата позже сегодняшней, не взята', [name, dmy(date(g(r, 'дата'))),
      g(r, '_file') || g(T(prices) ? prices : {}, 'file') || 'выгрузка']));
}

/** Ячейка записана, а числа в ней нет: причина блока с файлом, строкой и столбцом или None. */
function unreadable(prices, rows, cols) {
  for (const r of rows) {
    for (const c of cols) {
      const v = g(r, c);
      if (v !== null && v !== '' && !C.isNum(v) && C._sovm.str.strip(C._sovm.pyStr(v)) && num(v) === null) {
        const why = num_prichina(v) || 'не число';
        return pct('«%s» в %s, строка %s, столбец «%s» — не прочитать однозначно (%s); ни эту строку, ни другую '
          + 'цену вместо неё не беру — спросите человека, какое это число', [C._sovm.str.strip(C._sovm.pyStr(v)),
          g(r, '_file') || g(T(prices) ? prices : {}, 'file') || 'выгрузке', g(r, '_row'), c, why]);
      }
    }
  }
  return null;
}

function material_price(prices, name, uom, today, max_age) {
  const bad = unreadable(prices, price_rows(prices, name).filter((r) => !vBudushchem(r, today)), ['цена_без_ндс']);
  if (bad) return [null, pct('цена «%s»: %s', [name, bad])];
  const rows = price_rows(prices, name).filter((r) => date(g(r, 'дата')) && num(g(r, 'цена_без_ндс')) !== null
    && +date(g(r, 'дата')) <= +today);
  if (!rows.length) {
    return [null, pct('цены «%s» нет в документах закупки%s', [name,
      future_rows(prices, name, today).length ? ' с датой не позже сегодняшней' : ''])];
  }
  const r = maxKey(rows, (x) => date(I(x, 'дата')));
  if (norm_key(g(r, 'ед')) !== norm_key(uom)) {
    return [null, pct('единица цены «%s» (%s) не совпадает с единицей нормы (%s) — не пересчитываю', [name, g(r, 'ед'), uom])];
  }
  const d = date(r['дата']);
  let note = null;
  if (dney(today, d) > N(max_age)) note = pct('цена %s от %s старше %d дн. — срок действия КП короче', [name, d.isoformat(), max_age]);
  let doc;
  if (T(g(r, '_manual'))) {
    doc = pct('со слов человека: %s от %s, записал %s %s (%s)', [g(r, 'документ'), dmy(d), I(r._manual, 'by'),
      C.srez(I(r._manual, 'at'), 0, 10), I(r, '_file')]);
  } else {
    doc = pct('%s № %s от %s, %s', [g(r, 'документ'), g(r, 'номер') || 'б/н', dmy(d), g(r, '_file') || I(prices, 'file')]);
  }
  return [D([['price', num(I(r, 'цена_без_ндс'))], ['doc', doc], ['supplier', g(r, 'поставщик')], ['date', d.isoformat()],
    ['row', I(r, '_row')]]), note];
}

function outside_price(prices, op, q, today = null) {
  const ne = (r) => !(today && vBudushchem(r, today));
  const desc = I(op, 'description');
  const bad = unreadable(prices, price_rows(prices, desc).filter(ne), ['цена_без_ндс', 'от_кол_во']);
  if (bad) return [null, pct('сторонняя операция %s «%s» не оценена: %s', [I(op, 'op'), desc, bad])];
  const rows = price_rows(prices, desc).filter((r) => num(g(r, 'цена_без_ндс')) !== null && ne(r));
  if (!rows.length) return [null, pct('сторонняя операция %s «%s» не оценена: нет предложения поставщика', [op.op, desc])];
  const ot = (r) => num(g(r, 'от_кол_во')) || 0;
  const fit = rows.filter((r) => ot(r) <= N(q));
  if (!fit.length) {
    return [null, pct('для %s шт у поставщика нет ступени цены («%s» — от %s шт), между ступенями цену не угадываю', [
      fmt(q), desc, fmt(Math.min(...rows.map(ot)))])];
  }
  const r = maxKey(fit, (x) => [ot(x), date(g(x, 'дата')) || dt.PyDate.fromordinal(1)]);
  return [D([['price', num(I(r, 'цена_без_ндс'))], ['supplier', g(r, 'поставщик')], ['lead', num(g(r, 'срок_рд'))],
    ['doc', pct('%s № %s от %s, %s', [g(r, 'документ'), g(r, 'номер') || 'б/н', g(r, 'дата'), I(prices, 'file')])]]), null];
}

/** Разрывы количества строки → список разрывов (договор quote, breaks[]). */
function calc_line(line, est, ops, inputs, rates, profile, customer, today, margin_override = null) {
  profile = T(profile) ? profile : {};
  const out = [];
  const [lab, lab_l, lab_b] = rate(rates, 'labor', today);
  const [ov, ov_l, ov_b] = rate(rates, 'overhead', today);
  const [mg, mg_l, mg_b] = rate(rates, 'margin', today);
  const [vat, vat_l, vat_b] = rate(rates, 'vat', today);
  const [contrib, contrib_b] = contributions(lab);
  const labels = sortedSet([['labor', lab_l], ['overhead', ov_l], ['margin', mg_l], ['vat', vat_l]]
    .filter(([, l]) => l).map(([k, l]) => pct('%s: %s', [E.TITLES[k], l])));
  const prices = g(inputs, 'prices');
  const hist = g(G(inputs, 'actuals') || {}, 'rows', []).filter((r) => norm_key(g(r, 'деталь')) === norm_key(g(line, 'part_number'))
    && T(num(g(r, 'кол_во')))).map((r) => num(g(r, 'кол_во')));
  for (const qd of g(line, 'quantities') || []) {
    const q = G(qd, 'qty') !== null ? qd.qty : G(qd, 'max');
    if (q === null || N(q) <= 0) {
      throw refuse(pct('позиция %s: количество «%s %s» — не больше нуля, считать нечего. Спроси человека: «Какое '
        + 'количество рассчитать для позиции %s?» — исправь строку количества в извлечении и выполни put.', [
        g(line, 'line_no'), q !== null ? fmt(q) : '—', G(qd, 'uom') || '', g(line, 'line_no')]));
    }
    const Q = N(q);
    const b = D([['qty', q], ['uom', I(qd, 'uom')], ['blocked', []], ['notes', []], ['labels', labels]]);
    for (const why of [lab_b, ov_b, mg_b, vat_b, contrib_b]) if (why) b.blocked.push(why);
    for (const o of ops) if (T(g(o, 'blocked'))) b.blocked.push(o.blocked);
    const mn = g(est, 'material_norm');
    b.material_rub = null;
    if (!T(mn)) b.blocked.push('норма расхода материала не задана');
    else {
      b.future = future_rows(prices, I(mn, 'material'), today);
      const [mp, note] = material_price(prices, mn.material, I(mn, 'uom'), today,
        G(profile, 'material_price_max_age_days') || E.DEFAULT_PRICE_AGE);
      if (mp) {
        b.material_rub = fl(N(I(mn, 'qty')) * mp.price * Q);
        b.material_doc = mp.doc;
        b.material_supplier = mp.supplier;
        b.material_date = mp.date;
        b.material_name = mn.material;
        if (note) b.notes.push(note);
      } else b.blocked.push(note);
    }
    const nashi = ops.filter((o) => !T(I(o, 'outside')));
    const [hours] = C.pySum(nashi.map((o) => fl((N(o.tpz_h) || 0) + (N(o.tsht_min) || 0) * Q / 60)));
    const [setup_h] = C.pySum(nashi.map((o) => (T(o.tpz_h) ? o.tpz_h : 0)));
    const hoursF = nashi.length > 0;          // sum([]) у Python — int 0, иначе float (деление на 60)
    b.hours = hoursF ? fl(hours) : 0;
    const k = 1 + (contrib || 0) / 100.0;
    const lv = lab ? N(I(lab, 'value')) : null;
    const wage = lab ? hours * lv : null;
    b.contributions_pct = fl(contrib);
    b.contributions_rub = lab && T(contrib) ? fl(wage * contrib / 100.0) : null;
    b.labor_rub = lab ? fl(wage * k) : null;
    b.setup_rub = lab ? fl(setup_h * lv * k) : null;
    b.setup_per_unit_rub = lab ? fl(N(b.setup_rub) / Q) : null;
    const tk = D([]);
    for (const o of nashi) {
      if (G(o, 'tsht_min') === null) continue;
      if (o.tpz_h === null) throw new PyError('TypeError', "unsupported operand type(s) for *: 'NoneType' and 'int'");
      pset(tk, o.op, fl(N(o.tsht_min) + N(o.tpz_h) * 60 / Q));
    }
    b.tsht_k = tk;
    if (T(contrib)) {
      b.notes.push(pct('ставка труда без взносов — взносы %s %% сверху: %s ₽ в зарплате', [fmt(contrib),
        fmt(b.contributions_rub)]));
    }
    if (ov && lab) {
      if (I(ov, 'base') === 'machine_hour') {
        const x = hours * N(I(ov, 'value'));
        b.overhead_rub = hoursF || isF(ov.value) ? fl(x) : x;
      } else b.overhead_rub = fl(wage * N(I(ov, 'value')) / 100);
    } else b.overhead_rub = null;
    let outside_rub = 0.0;
    b.outside_rub = fl(0.0);
    b.outside = [];
    for (const o of ops) {
      if (!T(I(o, 'outside'))) continue;
      let [p, why, notes] = VY.cena(g(inputs, 'awards'), g(line, 'line_no'), o, q, today);
      b.notes.push(...notes);
      if (p === null && why === null) {
        [p, why] = outside_price(prices, o, q, today);
        if (p) {
          p = D([['op', o.op], ['price', fl(p.price)], ['supplier', p.supplier], ['doc', p.doc], ['lead', fl(p.lead)],
            ['source', 'документ закупки']]);
        }
      }
      if (p) {
        outside_rub += N(p.price) * Q + (N(G(p, 'tooling_rub')) || 0);
        b.outside.push(p);
      } else b.blocked.push(why);
    }
    b.outside_rub = fl(outside_rub);
    if (hist.length && Q > 10 * Math.max(...hist)) {
      b.notes.push(pct('партия %s шт больше наибольшей в истории (%s шт) в десять с лишним раз — цена за пределами опыта',
        [fmt(q), fmt(Math.max(...hist))]));
    }
    for (const k of ['cost_rub', 'margin_rub', 'price_total_rub', 'price_unit_rub', 'vat_rub', 'total_with_vat_rub']) {
      b[k] = null;   // a = b = … = None у Python — слева направо: порядок ключей записи
    }
    if (!b.blocked.length) {
      const cost = N(b.material_rub) + N(b.labor_rub) + N(b.overhead_rub) + outside_rub;
      const [pc, basis] = margin_override !== null ? [N(margin_override), 'изменено в редакции'] : margin_pct(mg, customer);
      const m = pc / 100;
      if (I(mg, 'kind') === 'share' && m >= 1) throw refuse(pct('доля прибыли в цене %s %% — не меньше 100 %%, цены нет', [fmt(pc)]));
      if (mg.kind === 'markup' && m <= -1) {
        throw refuse(pct('наценка %s %% — цена выходит не больше нуля, цены нет. Наценка должна быть больше '
          + '−100 %%: переспроси человека, какую наценку он имел в виду', [fmt(pc)]));
      }
      const price = mg.kind === 'markup' ? cost * (1 + m) : cost / (1 - m);
      const vr = T(G(vat, 'usn')) ? 0 : I(vat, 'value');
      const unit = kop(price / Q);
      const total = kop(unit * Q);
      const vat_rub = kop(total * N(vr) / 100.0);
      Object.assign(b, { cost_rub: fl(cost), margin_pct: fl(pc), margin_basis: basis, margin_kind: mg.kind,
        margin_rub: fl(total - cost), price_total_rub: fl(total), price_unit_rub: fl(unit), vat_rate: vr,
        usn: T(G(vat, 'usn')), vat_rub: fl(vat_rub), total_with_vat_rub: fl(kop(total + vat_rub)) });
    }
    out.push(b);
  }
  return out;
}

function _load_row(load, center, d) {
  for (const r of I(load, 'rows')) {
    if (norm_key(g(r, 'рц')) !== norm_key(center)) continue;
    const a = date(g(r, 'с') || g(r, 'дата'));
    const z = date(g(r, 'по') || g(r, 'дата'));
    if (a && z && +a <= +d && +d <= +z) return [num(g(r, 'мощность_ч_в_день')), num(g(r, 'занято_ч_в_день'))];
  }
  return null;
}

/** Проверка загрузки, не расписание. → [дата или None, пояснение]. */
function finish_date(ops, q, inputs, profile, today, breaks_outside) {
  const load = g(inputs, 'load');
  if (!T(load)) return [null, 'не проверено по загрузке цеха: выгрузки загрузки нет'];
  const hol = new Set(G(profile, 'holidays') || []);
  const lead = G(profile, 'material_lead_workdays');
  const notes = [];
  let day;
  if (lead === null) {
    notes.push('срок поставки материала не задан в профиле — счёт от сегодняшнего дня');
    day = today;
  } else day = add_workdays(today, intPy(lead), hol);
  let bottleneck = null;
  const DEN = new dt.PyTimedelta({ days: 1 });
  for (const o of ops) {
    if (T(I(o, 'outside'))) {
      const x = breaks_outside.find((y) => C.ravno(I(y, 'op'), o.op) && T(G(y, 'lead')));
      const ld = (x ? x.lead : null) || G(profile, 'outside_lead_workdays');
      if (ld === null) {
        notes.push(pct('срок сторонней операции %s не задан — не учтён', [o.op]));
        continue;
      }
      day = add_workdays(day, intPy(ld), hol);
      continue;
    }
    let need = (N(I(o, 'tpz_h')) || 0) + (N(I(o, 'tsht_min')) || 0) * N(q) / 60;
    const center = g(o, 'work_center');
    if (!T(center)) {
      return [null, pct('срок не посчитан: операция %s — %s', [o.op, g(o, 'work_center_missing') || 'рабочий центр не назван'])];
    }
    let busy_days = 0;
    while (need > 1e-9) {
      if (is_workday(day, hol)) {
        const row = _load_row(load, center, day);
        if (row === null) return [null, pct('загрузка «%s» на %s не выгружена — срок проверен до этой даты', [center, dmy(day)])];
        const empty = ['мощность', 'занято'].filter((w, i) => row[i] === null);
        if (empty.length) {
          return [null, pct('загрузка «%s» на %s: %s — пусто, а пусто не ноль; срок от этого центра не считаю, '
            + 'проверен до этой даты', [center, dmy(day), empty.map((w) => pct('«%s»', [w])).join(' и ')])];
        }
        const free = Math.max(0.0, row[0] - row[1]);
        need -= free;
        busy_days += 1;
      }
      if (need > 1e-9) day = day.add(DEN);
    }
    if (bottleneck === null || busy_days > bottleneck[1]) bottleneck = [center, busy_days];
    day = add_workdays(day, 1, hol);
  }
  let text = pct('по загрузке цеха из %s', [I(load, 'file')]);
  if (bottleneck) text += pct('; держится на «%s» (%d раб. дн.)', bottleneck);
  if (notes.length) text += '; ' + notes.join('; ');
  return [day, text];
}

/** Сравнение с запрошенным сроком; required — список дат. */
function verdict(finish, required) {
  if (finish === null || !T(required)) return null;
  const late = required.filter((r) => +finish > +r);
  if (late.length) return pct('не выдерживаем %s, ближайший — %s', [late.map(dmy).join(' и '), dmy(finish)]);
  return pct('выдерживаем: готово к %s', [dmy(finish)]);
}

Object.assign(E, { intPy, rate, check_rules, contributions, margin_pct, price_rows, future_rows, unreadable, material_price,
  outside_price, calc_line, _load_row, finish_date, verdict });
void maxKey;
