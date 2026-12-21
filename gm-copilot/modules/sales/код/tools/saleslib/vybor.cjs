'use strict';
// Сторонняя операция по выбору закупщика — перенос vybor.py (эталон — он, рядом): договор supplier-bid. Правила
// чтения записи выбора — в шапке vybor.py. Цена, оснастка, партия — как записаны в файлах закупки (PyFloat или int).
const fs = require('fs');
const C = require('./common.cjs');

const { PyError, re, ospath, pyStr } = C._sovm;
const { date, fmt, norm_key, T, N, g, G, I, D, pct, srez, sorted, sortedSet, ravno, maxKey } = C;

const E = module.exports;

E.PAPKI = [ospath.join('База-знаний-продукта', '_Моды', 'supply'), '.supply'];
E.ISTOCHNIK = 'выбор закупщика';

/** json.load (utf-8-sig); не читается или не JSON — None. */
function _json(p) {
  let b;
  try {
    b = fs.readFileSync(p);
  } catch (e) {
    return null;
  }
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) b = b.subarray(3);
  let t;
  try {
    t = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(b);
  } catch (e) {
    return null;
  }
  try {
    return C._sovm.json.loads(t, { floats: 'tag' });
  } catch (e) {
    if (e instanceof PyError) return null;
    throw e;
  }
}

/** События закупки от КП ref: [{event, folder, trigger, choice}]. */
function sobytiya(ref) {
  const out = [];
  for (const koren of E.PAPKI) {
    if (!ospath.isdir(koren)) continue;
    for (const ev of sorted(fs.readdirSync(koren))) {
      const P = ospath.join(koren, ev);
      const z = ospath.isdir(P) ? _json(ospath.join(P, 'zapros.json')) : null;
      const t = G(T(z) ? z : {}, 'triggered_by') || {};
      if (G(t, 'kind') !== 'quote' || norm_key(G(t, 'inquiry_ref')) !== norm_key(ref)) continue;
      out.push({ event: ev, folder: P, trigger: t, choice: _json(ospath.join(P, 'выбор.json')) });
    }
  }
  return out;
}

function _predlozhenie(P, bid_ref) {
  for (const fn of sorted(fs.readdirSync(P))) {
    if (fn.startsWith('предложение-') && fn.endsWith('.json')) {
      const b = _json(ospath.join(P, fn));
      if (T(b) && ravno(G(b, 'bid_ref'), bid_ref)) return b;
    }
  }
  return null;
}

function _ta_operaciya(t, line_no, op) {
  if (G(t, 'line_no') !== null && pyStr(G(t, 'line_no')) !== pyStr(line_no)) return false;
  return [norm_key(g(op, 'description')), norm_key(g(op, 'op'))].includes(norm_key(G(t, 'operation')));
}

const RX_DNI = re.compile(String.raw`(\d+)\s*(?:рабоч|р\.\s*д)`, re.I);

function _rabochie_dni(s) {
  const m = RX_DNI.search(pyStr(T(s) ? s : ''));
  return m ? Number(m.group(1)) : null;
}

const RESHENIE = { no_award: 'никого', rebid: 'запросить заново' };

/** Цена сторонней операции по записи выбора. → [строка outside[] или None, почему нет цены или None, пометки]. */
function cena(events, line_no, op, q, today) {
  const notes = [];
  const mine = (events || []).filter((e) => _ta_operaciya(e.trigger, line_no, op));
  for (const e of mine) {
    if (!T(e.choice)) notes.push(pct('по закупке %s выбор поставщика не сделан — цена из документов закупки', [e.event]));
  }
  const done = mine.filter((e) => T(e.choice));
  if (!done.length) return [null, null, notes];
  const e = maxKey(done, (x) => G(x.choice, 'decided_at') || '');
  const ch = e.choice;
  if (['no_award', 'rebid'].includes(G(ch, 'decision')) || !T(G(ch, 'awarded'))) {
    const dec = G(ch, 'decision');
    return [null, pct('сторонняя операция %s «%s»: по закупке %s решено «%s» (%s, %s) — цены нет, событие открыто', [
      I(op, 'op'), I(op, 'description'), e.event, Object.prototype.hasOwnProperty.call(RESHENIE, dec) ? RESHENIE[dec] : dec,
      G(ch, 'decided_by'), srez(pyStr(G(ch, 'decided_at')), 0, 10)]), notes];
  }
  let a = null, br = null;
  for (a of I(ch, 'awarded')) {
    br = (G(a, 'breaks') || []).find((x) => ravno(G(x, 'quantity'), q)) || null;
    if (br) break;
  }
  if (!br) {
    const est = sortedSet(ch.awarded.flatMap((x) => (G(x, 'breaks') || []).map((y) => G(y, 'quantity'))));
    return [null, pct('сторонняя операция %s: у выбранного по закупке %s поставщика нет цены на %s шт (ступени цены: %s) — '
      + 'между ступенями цену не угадываю', [op.op, e.event, fmt(q), est.map((x) => fmt(x)).join(', ')]), notes];
  }
  if (G(br, 'unit_price') === null) {
    return [null, pct('сторонняя операция %s: в выбранном предложении цена на %s шт не за единицу («%s»)', [op.op, fmt(q),
      G(br, 'as_quoted')]), notes];
  }
  if (G(br, 'currency') !== 'RUB') {
    return [null, pct('сторонняя операция %s: цена поставщика в %s — калькуляция в рублях, пересчёт не делаю', [op.op,
      G(br, 'currency') || 'неизвестной валюте']), notes];
  }
  const do_ = date(G(a, 'validity_until'));
  if (do_ && +do_ < +today) {
    return [null, pct('сторонняя операция %s: цена %s действовала до %s — просрочена к дате КП', [op.op,
      G(a, 'supplier_name'), do_.isoformat()]), notes];
  }
  if (!do_) notes.push(pct('срок действия цены %s не указан', [G(a, 'supplier_name')]));
  const bid = _predlozhenie(e.folder, G(a, 'bid_ref')) || {};
  if (G(bid, 'moq') !== null && N(bid.moq) > N(q)) {
    notes.push(pct('минимальная партия %s — %s %s, больше количества %s шт', [G(a, 'supplier_name'), fmt(bid.moq),
      G(bid, 'moq_uom') || '', fmt(q)]));
  }
  const tooling = G(a, 'tooling_price');
  if (tooling === null) notes.push(pct('оснастка у %s не указана — в цене не учтена', [G(a, 'supplier_name')]));
  else if (T(tooling)) notes.push(pct('оснастка %s — %s ₽ разово, в этой партии', [G(a, 'supplier_name'), fmt(tooling)]));
  const received = G(bid, 'received_at') || 'дата получения не указана';
  const line = D([['op', op.op], ['price', I(br, 'unit_price')], ['supplier', G(a, 'supplier_name')],
    ['lead', _rabochie_dni(G(a, 'lead_time_production'))], ['tooling_rub', T(tooling) ? tooling : 0],
    ['doc', pct('%s по закупке %s: %s, ИНН %s, %s, получено %s; решение — %s, %s; НДС поставщика: %s', [E.ISTOCHNIK,
      e.event, G(a, 'bid_ref'), G(a, 'supplier_inn'), G(br, 'as_quoted'), received, G(ch, 'decided_by'),
      srez(pyStr(G(ch, 'decided_at')), 0, 10), G(br, 'vat_status') || 'не указан'])],
    ['source', E.ISTOCHNIK], ['event_ref', e.event], ['bid_ref', G(a, 'bid_ref')], ['supplier_inn', G(a, 'supplier_inn')],
    ['received_at', G(bid, 'received_at')], ['decided_by', G(ch, 'decided_by')], ['decided_at', G(ch, 'decided_at')],
    ['vat_status', G(br, 'vat_status')]]);
  return [line, null, notes];
}

/** Имена поставщиков из записей выбора — в КП заказчику не попадают. */
function imena(events) {
  const out = [];
  for (const e of events || []) {
    if (!T(e.choice)) continue;
    for (const a of G(e.choice, 'awarded') || []) if (T(G(a, 'supplier_name'))) out.push(a.supplier_name);
  }
  return sortedSet(out);
}

Object.assign(E, { _json, sobytiya, _predlozhenie, _ta_operaciya, _rabochie_dni, cena, imena });
