'use strict';
// Наружная проверка КП — перенос outward.py (эталон — он, рядом): читается только блок «КП ЗАКАЗЧИКУ — МОЖНО
// ОТПРАВЛЯТЬ»; внутреннее в нём, чужие имена, цены не из калькуляции — находки. Правила — в шапке outward.py.
// Как у Python: параметр own (своё название) в check перекрывается набором своих цен, поэтому своё название
// в «мои» не попадает (эталон ведёт себя так же).
const C = require('./common.cjs');
const { KP_OPEN, END } = require('./documents.cjs');

const { re, str, pyRound } = C._sovm;
const { num, norm_key, fmt, rub, T, N, g, G, I, pct, sorted, cmpVal, splitlines, ravno, srez } = C;

const E = module.exports;

E.WORDS = [
  ['прибыль и правило цены', String.raw`марж|наценк|рентабельн|прибыл|по умолчанию|правил[оау]\b|скидк\w* для`],
  ['себестоимость и её статьи', String.raw`себестоим|накладн|зарплат|\bОПР\b|\bОХР\b|ставк\w* труда|машино-?час`],
  ['часы и нормы', String.raw`нормо-?час|трудо[её]мк|техпроцесс|норматив|ступен|расхожден|\bТпз\b|\bТшт\b|наладк`],
  ['идеи удешевления', 'удешевл'],
];
E.RX_HOURS = re.compile(String.raw`\d+(?:[.,]\d+)?\s*(?:ч\b|час|мин\b|минут|н\.?\s?/?ч\b)`, re.I);
E.RX_MONEY = re.compile(String.raw`(?<![\w.,/-])(\d{1,3}(?:[ \xa0]\d{3})+(?:,\d+)?|\d+(?:,\d+)?)(?![\w,/-]|\.\w|\s*(?:шт|мм|кг|м\b|%|дн|`
  + String.raw`календ|раб|г\.|год))`);
E.RX_PCT = re.compile(String.raw`(?<![\w.,])(\d+(?:,\d+)?)\s*%`);
E.ORG = re.compile(String.raw`\b(?:ООО|ОАО|ЗАО|ПАО|АО|ИП|ФГУП|МУП)\b`, re.I);
E.RX_POS = re.compile(String.raw`^Позиция\s+(\d+)\.`);
E.RX_ROW = re.compile(String.raw`^\|\s*(\d[\d  ]*(?:,\d+)?)\s+([^|]*?)\s*\|(.*)\|\s*$`);
E.RX_RUB = re.compile(String.raw`(?<![\w.,/-])(\d{1,3}(?:[  ]\d{3})+(?:,\d+)?|\d+(?:,\d+)?)\s*(?:₽|руб)`, re.I);
E.RX_ORDINAL = re.compile(String.raw`(?:позици|редакци|изменени|вопрос|пункт)\w*\s*(?:№\s*)?(?:\d+\s*(?:,|и)\s*)*$|№\s*$|`
  + String.raw`\bп\.\s*$`, re.I);
E.CELLS = [['price_unit_rub', 'цена за единицу'], ['price_total_rub', 'сумма без НДС'], ['vat_rub', 'НДС'],
  ['total_with_vat_rub', 'сумма с НДС']];

const RX_FLAT = re.compile(String.raw`[\s  ]`);
const _flat = (s) => RX_FLAT.sub('', C._sovm.pyStr(s));

/** Внутреннее число iv записано в КП как raw (v — его значение) с точностью записи. */
function _same(raw, v, iv) {
  const d = raw.includes(',') ? Array.from(raw.split(',')[1]).length : 0;
  return Math.abs(pyRound(N(iv), d) - N(v)) < 0.5 * (1 / 10 ** d);
}

/** Цены и суммы калькуляции, как они печатаются в КП (набор). */
function own_figures(rev) {
  const out = new Set();
  for (const ln of I(rev, 'lines')) {
    for (const b of g(ln, 'breaks') || []) {
      for (const [k] of E.CELLS) if (G(b, k) !== null) out.add(_flat(rub(b[k])));
    }
  }
  return out;
}

/** Цены и суммы КП против калькуляции этой редакции → находки. */
function prices(body, rev) {
  const found = [];
  const by_line = new Map();
  for (const ln of I(rev, 'lines')) {
    const bs = new Map();
    for (const b of g(ln, 'breaks') || []) bs.set(N(I(b, 'qty')), b);
    by_line.set(N(I(ln, 'line_no')), bs);
  }
  const seen = new Set();
  let line = null;
  const own = own_figures(rev);
  for (let s of splitlines(body)) {
    s = str.strip(s);
    let m = E.RX_POS.match(s);
    if (m) {
      line = Number(m.group(1));
      continue;
    }
    m = E.RX_ROW.match(s);
    if (!m) {
      for (const r of E.RX_RUB.finditer(s)) {
        if (!own.has(_flat(r.group(1)))) found.push(pct('сумма «%s» в тексте КП не из калькуляции', [str.strip(r.group(0))]));
      }
      continue;
    }
    const qty = num(m.group(1));
    const where = pct('позиция %s, %s %s', [line !== null ? line : '?', str.strip(m.group(1)), m.group(2)]);
    const b = (by_line.get(line) || new Map()).get(qty);
    if (b === undefined) {
      found.push(pct('%s: такого количества в калькуляции нет', [where]));
      continue;
    }
    seen.add(line + '|' + qty);
    const cells = m.group(3).split('|').map((c) => str.strip(c));
    const want = G(b, 'price_unit_rub') === null ? ['по запросу', '—', '—', '—'] : E.CELLS.map(([k]) => rub(I(b, k)));
    want.forEach((w, i) => {
      const title = E.CELLS[i][1];
      const got = i < cells.length ? cells[i] : '';
      if (_flat(got) !== _flat(w)) found.push(pct('%s, %s: в КП «%s», в калькуляции %s', [where, title, got, w]));
    });
  }
  for (const ln_no of [...by_line.keys()].sort((a, b) => a - b)) {
    const bs = by_line.get(ln_no);
    for (const q of [...bs.keys()].sort((a, b) => cmpVal(a, b))) {
      const b = bs.get(q);
      if (G(b, 'price_unit_rub') !== null && !seen.has(ln_no + '|' + q)) {
        found.push(pct('позиция %d, %s %s: цена из калькуляции в КП не показана', [ln_no, fmt(q), I(b, 'uom')]));
      }
    }
  }
  return found;
}

function block(text) {
  const i = text.indexOf(KP_OPEN);
  if (i < 0) return null;
  const j = text.indexOf(END, i);
  if (j < 0) return null;
  return text.slice(i + KP_OPEN.length, j);
}

function core(name) {
  const s = E.ORG.sub(' ', C._sovm.pyStr(T(name) ? name : ''));
  return str.strip(norm_key(s), ' -');
}

/** Внутренние числа редакции: ставки, часы, ставка × часы, статьи и прибыль. → [[число, что]]. */
function internal_numbers(rev, rates) {
  const out = [];
  const lab = G(G(T(rates) ? rates : {}, 'labor') || {}, 'value');
  const ov = G(G(T(rates) ? rates : {}, 'overhead') || {}, 'value');
  for (const [v, what] of [[lab, 'ставка труда'], [ov, 'ставка накладных']]) {
    if (T(v)) out.push([C.floatPy(v), what]);
  }
  for (const ln of I(rev, 'lines')) {
    for (const o of g(ln, 'ops') || []) {
      for (const [h, what] of [[G(o, 'tpz_h'), 'Тпз'], [G(o, 'tsht_min'), 'Тшт']]) {
        if (!T(h)) continue;
        out.push([N(h), pct('%s оп %s', [what, I(o, 'op')])]);
        for (const [v, rw] of [[lab, 'ставка труда'], [ov, 'ставка накладных']]) {
          if (T(v)) out.push([N(h) * N(v), pct('%s × %s оп %s', [rw, what, o.op])]);
        }
      }
    }
    for (const b of g(ln, 'breaks') || []) {
      for (const [k, what] of [['material_rub', 'материал'], ['labor_rub', 'зарплата'], ['overhead_rub', 'накладные'],
        ['outside_rub', 'сторонние'], ['cost_rub', 'себестоимость'], ['margin_rub', 'прибыль'], ['setup_rub', 'наладка'],
        ['setup_per_unit_rub', 'наладка на штуку'], ['hours', 'часы партии']]) {
        if (T(G(b, k))) out.push([N(b[k]), pct('%s, %s шт', [what, fmt(I(b, 'qty'))])]);
      }
      if (T(G(b, 'cost_rub'))) out.push([N(b.cost_rub) / N(I(b, 'qty')), pct('себестоимость на штуку, %s шт', [fmt(b.qty)])]);
      for (const x of g(b, 'outside') || []) {
        out.push([N(I(x, 'price')), pct('цена поставщика оп %s', [I(x, 'op')])]);
        out.push([N(x.price) * N(b.qty), pct('сторонние оп %s, %s шт', [x.op, fmt(b.qty)])]);
      }
      if (T(lab) && T(G(b, 'hours'))) out.push([N(b.hours) * N(lab), pct('ставка труда × часы, %s шт', [fmt(b.qty)])]);
    }
  }
  return out.filter(([v]) => T(v) && v >= 1);
}

/** → список находок; пусто — можно показывать на точке 4. */
function check(text, rev, rates, addressee, others, path_a, own = null) {
  void own;   // у Python своё название перекрыто набором цен ниже — в «мои» оно не попадает
  const body = block(text);
  if (body === null) return [pct('нет блока «%s» … «%s» — наружу уходит только он', [KP_OPEN, END])];
  const found = [];
  for (const [title, rx] of E.WORDS) {
    const m = re.search(rx, body, re.I);
    if (m) found.push(pct('%s: «%s»', [title, m.group(0)]));
  }
  let m = E.RX_HOURS.search(body);
  if (m) found.push(pct('часы или минуты: «%s»', [m.group(0)]));
  const vse = I(rev, 'lines').flatMap((ln) => g(ln, 'breaks') || []);
  const margin = vse.map((b) => G(b, 'margin_pct')).filter((x) => T(x));
  const vat = vse.map((b) => G(b, 'vat_rate'));
  for (const mm of E.RX_PCT.finditer(body)) {
    const v = num(mm.group(1));
    const ctx = body.slice(Math.max(0, mm.start() - 6), mm.start());
    if (C.vIn(v, margin) && !(ctx.includes('НДС') && C.vIn(v, vat))) found.push(pct('процент прибыли: «%s»', [mm.group(0)]));
  }
  found.push(...prices(body, rev));
  const nums = internal_numbers(rev, rates);
  const ownf = own_figures(rev);
  const seen = new Set();
  for (const mm of E.RX_MONEY.finditer(body)) {
    const raw = mm.group(1);
    const v = num(raw);
    if (v === null || v < 1 || ownf.has(_flat(raw))) continue;
    const ctx = body.slice(Math.max(0, mm.start() - 24), mm.start());
    if (E.RX_ORDINAL.search(ctx)) continue;
    for (const [iv, what] of nums) {
      if (_same(raw, v, iv) && !seen.has(raw + '\u0000' + what)) {
        seen.add(raw + '\u0000' + what);
        found.push(pct('внутреннее число «%s» = %s', [raw, what]));
        break;
      }
    }
  }
  const low = norm_key(body);
  const mine = new Set([core(addressee)]);
  for (const name of others) {
    const c = core(name);
    if (Array.from(c).length >= 3 && !mine.has(c) && re.search(String.raw`(?<![\w-])` + re.escape(c) + String.raw`(?![\w-])`, low)) {
      found.push(pct('чужое имя: «%s»', [name]));
    }
  }
  if (!re.search(String.raw`редакция\s+\d+`, body, re.I)) found.push('нет строки «редакция N»');
  if (path_a && !body.includes('Бюджетная оценка')) found.push('путь A без заголовка «Бюджетная оценка»');
  return found;
}

Object.assign(E, { _flat, _same, own_figures, prices, block, core, internal_numbers, check });
void sorted; void ravno; void srez;
