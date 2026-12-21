'use strict';
// Два документа — перенос documents.py (эталон — он, рядом): КП заказчику (наружу, в границах блока) и внутренняя
// калькуляция; запись эффекта для Co-CFO. Тексты — те же строки, что у Python.
const C = require('./common.cjs');
const { kak_chitaem } = require('./tolerances.cjs');

const { pyRound } = C._sovm;
const { rub, fmt, date, T, N, fl, g, G, I, D, pct, keys, sortedSet } = C;

const E = module.exports;

E.KP_OPEN = '=== КП ЗАКАЗЧИКУ — МОЖНО ОТПРАВЛЯТЬ ===';
E.CALC_OPEN = '=== ВНУТРЕННЯЯ КАЛЬКУЛЯЦИЯ — НЕ ДЛЯ ЗАКАЗЧИКА ===';
E.END = '=== КОНЕЦ ===';
E.STD_TITLES = { payment: 'Оплата', freight: 'Доставка', packaging: 'Упаковка', liability: 'Ответственность' };
E.CONTRACT_VERSION = '1+ru.6';
E.EFFECT_VERSION = '1+ru.5';
E.FILE_STALE_DAYS = 7;
E.RATE_TITLES = { labor: 'ставка труда', overhead: 'ставка накладных', margin: 'правило прибыли', vat: 'НДС' };

const dney = (a, b) => a.toordinal() - b.toordinal();   // (a - b).days
const dmy = (d) => d.strftime('%d.%m.%Y');

/** «Свежесть: <источник> — на <дата>[, устарело]; …» — устаревшее первым. tables: [[что, файл, дата файла]]. */
function freshness(rev, tables, rates, today, price_max_age) {
  const stale = [], ok = [];
  const put = (text, old, mark = ', устарело') => (old ? stale : ok).push(text + (old ? mark : ''));
  const seen = new Set();
  const age = N(price_max_age);
  for (const ln of I(rev, 'lines')) {
    for (const b of g(ln, 'breaks') || []) {
      for (const x of g(b, 'future') || []) {
        if (!seen.has('s\u0000' + x)) {
          seen.add('s\u0000' + x);
          put(x, true, '');
        }
      }
      let d = date(g(b, 'material_date'));
      const key = 'm\u0000' + C._sovm.pyStr(g(b, 'material_name')) + '\u0000' + (d ? d.isoformat() : '');
      if (d && !seen.has(key)) {
        seen.add(key);
        put(pct('цена «%s» — на %s', [g(b, 'material_name') || 'материала', dmy(d)]), dney(today, d) > age);
      }
      for (const x of g(b, 'outside', [])) {
        d = date(G(x, 'received_at') || G(x, 'doc'));
        const k2 = d ? 'o\u0000' + C._sovm.pyStr(I(x, 'op')) + '\u0000' + d.isoformat() : null;
        if (d && !seen.has(k2)) {
          seen.add(k2);
          put(pct('цена сторонней операции %s — на %s', [x.op, dmy(d)]), dney(today, d) > age);
        }
      }
    }
  }
  for (const [what, name, d] of tables) {
    put(pct('%s (%s) — на %s по дате файла', [what, name, dmy(d)]), dney(today, d) > E.FILE_STALE_DAYS);
  }
  for (const k of keys(E.RATE_TITLES)) {
    const title = E.RATE_TITLES[k];
    const r = G(T(rates) ? rates : {}, k) || {};
    const d = date(G(r, 'date'));
    if (d && +d > +today) put(pct('%s от %s — дата позже сегодняшней, не взята', [title, dmy(d)]), true, '');
    else if (d) {
      const until = date(G(r, 'valid_until'));
      put(pct('%s — на %s', [title, dmy(d)]), !!(until && +until < +today));
    }
  }
  if (!stale.length && !ok.length) return 'Свежесть: источников с датой нет — расчёт не на чем проверить по времени.';
  return 'Свежесть: ' + stale.concat(ok).join('; ') + '.';
}

/** Текст КП: цены по разрывам, срок, условия, допущения для заказчика. */
function kp(form, rev, profile, today) {
  const t = [E.KP_OPEN];
  const lines = I(rev, 'lines');
  const rom = lines.filter((ln) => T(g(ln, 'breaks'))).some((ln) => I(ln, 'path') === 'A');
  if (rom) t.push('Бюджетная оценка', 'Не оферта: твёрдое коммерческое предложение — по чертежу.', '');
  t.push(pct('Коммерческое предложение № КП-%s, редакция %d от %s', [I(form, 'ref'), I(rev, 'rev'), dmy(today)]));
  if (N(rev.rev) > 1) t.push(pct('Взамен редакции %d.', [N(rev.rev) - 1]));
  t.push(pct('Кому: %s', [I(form, 'customer')]));
  if (T(g(form, 'rfq_reference'))) t.push(pct('На запрос № %s', [form.rfq_reference]));
  t.push('');
  for (const ln of lines) {
    const head = pct('Позиция %d. %s %s', [I(ln, 'line_no'), I(ln, 'description'), g(ln, 'part_number') || '']);
    if (!T(g(ln, 'breaks'))) {
      t.push(C._sovm.str.strip(head), pct('Не предлагаем: %s.', [I(ln, 'not_quoted')]), '');
      continue;
    }
    t.push(C._sovm.str.strip(head) + pct(', %s, материал — %s.', [g(ln, 'path') === 'A' ? 'без чертежа'
      : pct('изменение чертежа %s', [g(ln, 'revision') || 'не указано']), g(ln, 'material')]));
    const b0 = ln.breaks[0];
    const vat_title = T(g(b0, 'usn')) ? 'без НДС (УСН)' : pct('НДС %s %%', [fmt(g(b0, 'vat_rate'))]);
    t.push(pct('| Количество | Цена за единицу без НДС, ₽ | Сумма без НДС, ₽ | %s, ₽ | Сумма с НДС, ₽ |', [vat_title]));
    t.push('|---|---|---|---|---|');
    for (const b of ln.breaks) {
      if (I(b, 'price_unit_rub') === null) {
        t.push(pct('| %s %s | по запросу | — | — | — |', [fmt(I(b, 'qty')), I(b, 'uom')]));
        continue;
      }
      t.push(pct('| %s %s | %s | %s | %s | %s |', [fmt(b.qty), b.uom, rub(b.price_unit_rub), rub(I(b, 'price_total_rub')),
        rub(I(b, 'vat_rub')), rub(I(b, 'total_with_vat_rub'))]));
    }
    for (const b of ln.breaks) {
      if (T(g(b, 'finish_date'))) {
        t.push(pct('Срок изготовления %s %s — до %s.', [fmt(b.qty), b.uom, dmy(date(b.finish_date))]));
      }
    }
    t.push('');
  }
  const std = G(T(profile) ? profile : {}, 'standard_terms') || {};
  const terms = [];
  for (const k of keys(E.STD_TITLES)) {
    const title = E.STD_TITLES[k];
    if (T(g(form, k))) terms.push(pct('%s — %s.', [title, form[k]]));
    else if (T(G(std, k))) terms.push(pct('%s — %s (наши стандартные условия).', [title, std[k]]));
  }
  if (terms.length) t.push('Условия:', ...terms.map((x) => '- ' + x), '');
  const assume = [];
  for (const ln of lines) {
    if (!T(g(ln, 'breaks'))) continue;
    if (g(ln, 'path') === 'A') {
      assume.push(pct('Позиция %d посчитана без чертежа, по вашему описанию: размеры и допуски — как сказаны там.',
        [ln.line_no]));
    } else {
      assume.push(pct('Позиция %d посчитана по чертежу %s, изменение %s.', [ln.line_no, g(ln, 'part_number') || '',
        g(ln, 'revision') || 'не указано']));
    }
    for (const s of g(ln, 'specs', [])) assume.push(kak_chitaem(s));
    for (const q of g(ln, 'open_for_customer', [])) if (!assume.includes(q)) assume.push(q);
  }
  if (assume.length) t.push('Допущения:', ...assume.map((x) => '- ' + x), '');
  if (T(g(rev, 'changes_for_customer'))) {
    t.push(pct('Изменения против редакции %d:', [N(rev.rev) - 1]), ...rev.changes_for_customer.map((x) => '- ' + x), '');
  }
  const valid = G(T(profile) ? profile : {}, 'quote_valid_days') || 30;
  t.push(pct('Предложение действительно %d календарных дней.', [valid]));
  t.push(E.END);
  return t.join('\n') + '\n';
}

/** Внутренняя калькуляция (текст md). */
function internal(form, rev, rates_note, threshold, fresh = null) {
  const t = [E.CALC_OPEN].concat(T(fresh) ? [fresh] : [], [pct('Калькуляция к КП-%s, редакция %d. Запрос: %s, заказчик — %s.',
    [I(form, 'ref'), I(rev, 'rev'), g(form, 'rfq_reference') || form.ref, I(form, 'customer')])]);
  if (T(g(rev, 'unconfirmed'))) {
    t.push(pct('Посчитано, не дожидаясь ответов заказчика, — так решил %s. Открытые вопросы — внизу по позициям.',
      [rev.unconfirmed]));
  }
  if (N(rev.rev) > 1) {
    t.push('', pct('Просьба заказчика: «%s»', [I(rev, 'request')]), pct('Почему изменилось: %s', [I(rev, 'reason')]));
    if (T(g(rev, 'declined'))) t.push(pct('Просили и не дали: %s', [rev.declined]));
    for (const c of I(rev, 'changes')) {
      t.push(pct('- позиция %s, %s шт, %s: было %s → стало %s', [I(c, 'line'), fmt(I(c, 'qty')), I(c, 'field'), I(c, 'was'),
        I(c, 'now')]));
    }
    if (T(g(rev, 'margin_moved'))) t.push(rev.margin_moved);
  }
  t.push('', 'Ставки: ' + rates_note);
  for (const ln of I(rev, 'lines')) {
    t.push('', pct('## Позиция %d — %s', [I(ln, 'line_no'), I(ln, 'description')]));
    if (!T(g(ln, 'breaks'))) {
      t.push(pct('Не считается: %s.', [I(ln, 'not_quoted')]));
      continue;
    }
    if (I(ln, 'path') === 'A') {
      t.push('Бюджетная оценка — путь A: только текст, без чертежа. Не твёрдое КП и не выпускается как твёрдое.');
    }
    t.push(pct('Оценка операций: %s.', [I(ln, 'estimate_state').split('_').join(' ')]));
    t.push('| Оп | Операция | Центр | Ступень | Тпз, ч | Тшт, мин/шт | Разброс | Источник |');
    t.push('|---|---|---|---|---|---|---|---|');
    for (const o of I(ln, 'ops')) {
      if (T(I(o, 'outside'))) {
        t.push(pct('| %s | %s | сторонняя | — | — | — | — | цена поставщика |', [I(o, 'op'), I(o, 'description')]));
        continue;
      }
      t.push(pct('| %s | %s | %s | %s | %s | %s | %s | %s |', [o.op, I(o, 'description'), g(o, 'work_center') || 'не назван',
        T(I(o, 'rung')) ? pct('%s — %s', [o.rung, g(o, 'rung_title')]) : 'нет', fmt(I(o, 'tpz_h')), fmt(I(o, 'tsht_min')),
        g(o, 'spread', '—'), g(o, 'sources', []).join('; ') || g(o, 'blocked', '')]));
    }
    for (const o of ln.ops) {
      for (const c of g(o, 'checks', [])) {
        t.push(pct('- оп %s, сверка «%s»: Тпз %s ч (%s %%), Тшт %s мин (%s %%)%s', [o.op, I(c, 'title'), fmt(I(c, 'tpz_h')),
          fmt(I(c, 'div_tpz_pct'), 1), fmt(I(c, 'tsht_min')), fmt(I(c, 'div_tsht_pct'), 1),
          T(I(c, 'over_threshold')) && !T(g(o, 'reason'))
            ? pct(' — выше порога %s %%, причина: не названа — уточнить у технолога', [fmt(threshold)]) : '']));
      }
      if (T(g(o, 'rung_note'))) t.push(pct('- оп %s: точнее оценки не посчитать — %s', [o.op, o.rung_note]));
      for (const n of g(o, 'notes', [])) t.push(pct('- оп %s: %s', [o.op, n]));
    }
    t.push('');
    t.push('| Кол-во | Материал | Зарплата | Наладка (на шт) | Накладные | Сторонние | Себестоимость | '
      + 'Прибыль | Цена без НДС | За шт | НДС | С НДС |');
    t.push('|---|---|---|---|---|---|---|---|---|---|---|---|');
    for (const b of ln.breaks) {
      t.push(pct('| %s | %s | %s | %s (%s) | %s | %s | %s | %s | %s | %s | %s | %s |', [fmt(I(b, 'qty')),
        rub(I(b, 'material_rub')), rub(I(b, 'labor_rub')), rub(I(b, 'setup_rub')), rub(I(b, 'setup_per_unit_rub')),
        rub(I(b, 'overhead_rub')), rub(I(b, 'outside_rub')), rub(I(b, 'cost_rub')), rub(I(b, 'margin_rub')),
        rub(I(b, 'price_total_rub')), rub(I(b, 'price_unit_rub')), rub(I(b, 'vat_rub')), rub(I(b, 'total_with_vat_rub'))]));
    }
    for (const b of ln.breaks) {
      const q = fmt(b.qty);
      if (G(b, 'margin_pct') !== null) {
        t.push(pct('- %s шт: прибыль %s %% (%s, %s) = %s ₽ отдельной строкой', [q, fmt(b.margin_pct),
          I(b, 'margin_kind') === 'markup' ? 'наценка' : 'доля в цене', I(b, 'margin_basis'), rub(b.margin_rub)]));
      }
      if (T(g(b, 'material_doc'))) t.push(pct('- %s шт: цена материала — %s', [q, b.material_doc]));
      for (const x of g(b, 'outside', [])) {
        t.push(pct('- %s шт: оп %s — %s ₽/шт, %s (%s)', [q, I(x, 'op'), rub(I(x, 'price')), I(x, 'supplier'), I(x, 'doc')]));
      }
      if (T(g(b, 'tsht_k'))) {
        t.push(pct('- %s шт: Тшт-к = Тшт + Тпз·60/Q: %s', [q, keys(b.tsht_k).map((k) => pct('оп %s — %s мин',
          [k, fmt(b.tsht_k[k])])).join(', ')]));
      }
      for (const x of I(b, 'blocked')) t.push(pct('- %s шт: НЕТ ЦЕНЫ — %s', [q, x]));
      for (const x of I(b, 'notes').concat(g(b, 'labels', []))) t.push(pct('- %s шт: %s', [q, x]));
      if (T(g(b, 'date_text'))) {
        t.push(pct('- %s шт: срок — %s%s', [q, b.date_text, T(g(b, 'verdict')) ? '; ' + b.verdict : '']));
      }
    }
    for (const x of g(ln, 'exclusions', [])) t.push(pct('- %s', [x]));
  }
  t.push(E.END);
  return t.join('\n') + '\n';
}

const kr = (x) => fl(pyRound(N(x), 2));   // round(x, 2) — float

/** Запись эффекта по выпущенной редакции rev (договор quote-effect). */
function effect(form, rev, written_at, draft_rev = null) {
  const variants = [];
  for (const ln of I(rev, 'lines')) {
    for (const b of g(ln, 'breaks') || []) {
      if (I(b, 'price_total_rub') === null) continue;
      variants.push(D([['line', I(ln, 'line_no')], ['qty', I(b, 'qty')], ['uom', I(b, 'uom')], ['summa', kr(b.price_total_rub)],
        ['nds', D([['stavka', I(b, 'vat_rate')], ['summa', kr(I(b, 'vat_rub'))], ['usn', T(g(b, 'usn'))]])],
        ['sebestoimost', kr(I(b, 'cost_rub'))], ['pribyl', kr(I(b, 'margin_rub'))]]));
    }
  }
  const labels = sortedSet(I(rev, 'lines').flatMap((ln) => (g(ln, 'breaks') || []).flatMap((b) => g(b, 'labels', []))));
  const order = g(rev, 'ordered');
  const d = date(g(rev, 'at'));
  return D([['contract', 'quote-effect'], ['contract_version', E.EFFECT_VERSION],
    ['istochnik', pct('kp:%s-%d', [I(form, 'ref'), I(rev, 'rev')])], ['rev', rev.rev], ['as_of', d ? d.isoformat() : null],
    ['written_at', written_at], ['draft_rev', draft_rev], ['site', g(form, 'site')], ['currency', 'RUB'],
    ['vid', 'vyruchka_ozhidaemaya'], ['varianty', variants], ['data', null],
    ['data_prichina', T(order) ? 'дата денег — по условиям оплаты заказа; в записи их нет'
      : 'дата денег — по условиям оплаты после заказа; заказа нет'],
    ['sostoyanie', T(order) ? 'podtverzhdeno' : 'ocenka'], ['order', order],
    ['osnova', 'цена = себестоимость и прибыль по правилу rates.json' + (labels.length ? '; ' + labels.join('; ') : '')]]);
}

Object.assign(E, { freshness, kp, internal, effect });
