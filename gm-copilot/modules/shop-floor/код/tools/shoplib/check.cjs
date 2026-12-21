'use strict';
// Проверка страницы отчёта перед показом человеку на JS — перенос check.py (эталон — он, рядом; что проверяется —
// в его шапке). Позиции в тексте — единицы UTF-16 строки JS (indexOf и начала совпадений sovm.re — в одних единицах),
// поэтому порядок разделов сравнивается так же, как у Python.
const C = require('./common.cjs');

const { PyError, re, str, html } = C._sovm;
const { Z, T, g, G, I, pct, strVse, cmpPy, po_vremeni } = C;

const E = module.exports;

E.RX_NUM_RU = re.compile('[-\u2212]?\\d{1,3}(?:[ \u00a0\u202f]\\d{3})+(?:,\\d+)?|[-\u2212]?\\d+(?:,\\d+)?');
E.RX_NUM_MACHINE = re.compile('-?\\d+(?:\\.\\d+)?');
E.RX_DATES = re.compile('\\d{4}-\\d{2}-\\d{2}(?:[T ]\\d{2}:\\d{2}(?::\\d{2})?(?:[+-]\\d{2}:\\d{2}|Z)?)?'
  + '|\\b\\d{1,2}\\.\\d{1,2}\\.\\d{4}\\b|\\b\\d{1,2}:\\d{2}\\b'
  + '|\\b(?:0[1-9]|[12]\\d|3[01])\\.(?:0[1-9]|1[0-2])\\b(?![.,]\\d)');   // «04.12» — дата без года
E.FORBIDDEN = ['обновлено', 'отправлено', 'запланировано'];
E.ORDER = new Map([['export', 1], ['machine', 2], ['quality_hold', 3], ['late_orders', 4]]);
E.TOLERANCE = 0.051;
E.WORDS = new Set(['1С', '1C']);   // слова с цифрой, которые не числа

const ili = (x, d) => (T(x) ? x : d);
const len = (s) => Array.from(s).length;

// float(x) Python для строки числа
function pyFloat(x) {
  if (typeof x === 'number') return x;
  if (x instanceof C._sovm.PyFloat) return x.v;
  return Z.pyFloat(strVse(x));
}

/** Число нашего отчёта: дробь всегда запятой (fmt_num) — правило набора с этим знаком. */
const ru_to_float = (s) => Z.chislo(s, ',');

function reddish(hexcode) {
  let h = str.lstrip(hexcode, '#');
  if (len(h) === 3) h = Array.from(h).map((c) => c + c).join('');
  const r = parseInt(h.slice(0, 2), 16), gg = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
  return r >= 0x99 && gg <= 0x66 && b <= 0x66 && r - Math.max(gg, b) >= 0x50;
}

function red_colours(page) {
  const out = [];
  const low = str.lower(page);
  for (const w of re.findall('\\b(?:red|crimson|darkred|firebrick|indianred|tomato|orangered)\\b', low)) out.push(w);
  for (const h of re.findall('#(?:[0-9a-f]{6}|[0-9a-f]{3})\\b', low)) if (reddish(h)) out.push(h);
  for (const [r, gg, b] of re.findall('rgba?\\(\\s*(\\d+)\\s*,\\s*(\\d+)\\s*,\\s*(\\d+)', low)) {
    const hx = (v) => C.pyInt(v).toString(16).padStart(2, '0');
    if (reddish('#' + hx(r) + hx(gg) + hx(b))) out.push(pct('rgb(%s,%s,%s)', [r, gg, b]));
  }
  return out;
}

/** Строки модели без пробелов и с цифрой — номера, коды, имена файлов: печатаются как есть, это не числа. */
function identifiers(model) {
  const out = new Set();
  function walk(o) {
    if (typeof o === 'string') {
      for (let tok of re.split('[\\s,;«»()]+', o)) {
        tok = str.strip(tok, '.:');
        if (len(tok) >= 3 && re.search('\\d', tok) && re.search('[^\\d.,:\\s-]', tok)) out.add(tok);
        else if (re.match('^\\d{2,}-\\d+$', tok)) out.add(tok);    // код 1С без букв: 00-00001234
      }
    } else if (o instanceof Map) {
      for (const [k, v] of o) {
        walk(k);
        walk(v);
      }
    } else if (Array.isArray(o)) {
      for (const v of o) walk(v);
    }
  }
  walk(new Map(C.pitems(model).filter(([k]) => k !== 'checks')));
  for (const w of E.WORDS) out.add(w);
  return out;
}

/** Есть ли за сутки отчёта хоть одна строка выпуска или простоя: без них отчёт — о пустом дне. */
function has_production(model) {
  const t = ili(G(model, 'today'), new Map());
  return T(ili(G(t, 'output_rows'), G(t, 'downtime_rows')));
}

/** Показывать ли безопасность первой: угроза, заблокированная или отклонённая запись поломки. */
function threat(model) {
  const b = ili(G(model, 'breakdowns'), new Map());
  return T(G(b, 'blocked_safety_unknown')) || T(G(b, 'safety_flagged')) || T(G(b, 'rejected'));
}

const bezTegov = (s, na = ' ') => re.sub('<[^>]+>', na, s);

function check_page(page, figs, model) {
  const errs = [];
  if (!has_production(model)) errs.push('за сутки отчёта нет ни выпуска, ни простоев — отчёт о пустом дне не показывается');
  const text = re.sub('<style\\b.*?</style>|<script\\b.*?</script>', '', page, 0, re.S | re.I);
  for (const c of red_colours(page)) errs.push(pct('красный цвет на странице: %s', [c]));
  const low = str.lower(html.unescape(bezTegov(text)));
  for (const w of E.FORBIDDEN) if (low.includes(w)) errs.push(pct('слово «%s»: отчёт только читает данные', [w]));
  // числа: каждое — своя строка таблицы чисел
  for (let [fid, scale, shown] of re.findall('<span class="n" data-fig="([^"]+)"(?: data-scale="([^"]+)")?>([^<]*)</span>', text)) {
    fid = html.unescape(fid);
    const row = g(figs, fid);
    if (row === null) {
      errs.push(pct('число %r без строки в таблице чисел (%s)', [shown, fid]));
      continue;
    }
    const sk = pyFloat(scale || 1);
    const vals = E.RX_NUM_MACHINE.findall(I(row, 'value')).map((x) => pyFloat(x) * sk);
    const got = E.RX_NUM_RU.findall(html.unescape(shown)).map(ru_to_float);
    if (!got.length || !got.every((gv) => vals.some((v) => Math.abs(gv - v) < E.TOLERANCE))) {
      errs.push(pct('число %r не равно строке %s (%s)', [shown, fid, I(row, 'value')]));
    }
  }
  for (const [fid, shown] of re.findall('<span class="ft" data-figtext="([^"]+)">([^<]*)</span>', text)) {
    const row = g(figs, html.unescape(fid));
    if (row === null || html.unescape(shown) !== I(row, 'value')) {
      errs.push(pct('фраза %s не совпадает со строкой таблицы чисел', [html.unescape(fid)]));
    }
  }
  // голые цифры
  let bare = re.sub('<span class="(?:n|ft)"[^>]*>[^<]*</span>|<code[^>]*>[^<]*</code>|<title>.*?</title>', ' ', text, 0, re.S);
  bare = html.unescape(bezTegov(bare));
  bare = E.RX_DATES.sub(' ', bare);
  const idents = [...identifiers(model)].sort((a, b) => len(b) - len(a) || cmpPy(a, b));
  for (const ident of idents) {
    if (bare.includes(ident)) bare = re.sub('(?<![\\w-])' + re.escape(ident) + '(?![\\w])', ' ', bare);
  }
  const stray = [...new Set(re.findall('\\S*\\d\\S*', bare))].sort(cmpPy);
  if (stray.length) errs.push(pct('цифры без строки в таблице чисел: %s', [stray.slice(0, 15).join(', ')]));
  // порядок: заголовок → безопасность → свежесть → остальное
  const pos = new Map([['h1', '<h1>'], ['safety', 'id="safety"'], ['fresh', '<p class="fresh"'], ['key', 'id="key"'],
    ['decisions', 'id="decisions"']].map(([k, v]) => [k, text.indexOf(v)]));
  const P = (k) => pos.get(k);
  if (Math.min(...pos.values()) < 0) {
    errs.push(pct('нет обязательного раздела: %s', [[...pos].filter(([, v]) => v < 0).map(([k]) => k).join(', ')]));
  } else if (!(P('h1') < P('fresh') && P('fresh') < P('key') && P('key') < P('decisions')) || P('safety') < P('h1')) {
    errs.push('порядок: заголовок, свежесть, главное, решения — нарушен');
  } else if (threat(model) && !(P('safety') < P('fresh'))) {
    errs.push('угроза или заблокированная запись поломки — а безопасность не выше свежести');
  }
  const other = [...re.finditer('<section id="(?!safety)', text)].map((m) => m.start());
  if (P('fresh') >= 0 && other.length && Math.min(...other) < P('fresh')) {
    errs.push('выше строки свежести есть раздел, кроме безопасности');
  }
  const fresh = re.search('<p class="fresh">(.*?)</p>', text, re.S);
  const tz = I(I(model, 'meta'), 'time_zone');
  if (fresh && !C.vIn(tz, fresh.group(1)) && !fresh.group(1).includes(po_vremeni(tz))) {
    errs.push('строка свежести не называет пояс площадки');
  }
  // безопасность
  const b = ili(G(model, 'breakdowns'), new Map());
  const sec = re.search('<section id="safety">(.*?)</section>', text, re.S);
  const st = sec ? html.unescape(bezTegov(sec.group(1))) : '';
  if (T(G(b, 'blocked_safety_unknown')) && !st.includes('Заблокировано: безопасность неизвестна')) {
    errs.push('запись поломки без отметки о безопасности не показана первой');
  }
  if (!T(G(b, 'records')) && !st.includes('не оценивалась')) errs.push('нет записей поломок, а страница не говорит «не оценивалась»');
  // решения
  const dsec = re.search('<section id="decisions">(.*?)</section>', text, re.S);
  const kinds = dsec ? re.findall('<li data-kind="([a-z_]+)"', dsec.group(1)) : [];
  const ord = kinds.map((k) => g(E.ORDER, k, 9));
  if (kinds.length > 3 || ord.join(',') !== ord.slice().sort((a, x) => a - x).join(',')) {
    errs.push(pct('решения не по порядку важности или их больше трёх: %s', [kinds]));
  }
  const mach = C.pobhod(I(I(model, 'decisions'), 'shown')).find((x) => C.ravno(I(x, 'kind'), 'machine')) || null;
  if (mach && dsec) {
    const li = re.search('<li data-kind="machine">(.*?)</li>', dsec.group(1), re.S);
    const body = li ? html.unescape(bezTegov(li.group(1), '')) : '';
    if (!T(I(mach, 'assessed')) && !T(I(mach, 'safety')) && !body.includes('Безопасность не оценивалась')) {
      errs.push('у станка нет «Безопасность не оценивалась», хотя записи поломки нет');
    }
    const est = body.includes('наряду-допуску');
    if (est !== T(I(mach, 'precaution'))) errs.push('строка про наряд-допуск не следует признаку (повторные аварии или заклинивание)');
    if (est && !body.includes('Предосторожность, не вывод')) errs.push('наряд-допуск без пометки «Предосторожность, не вывод»');
    const prose = re.sub('«[^»]*»|\\([^()]*\\)', '', body);
    const n = re.split('(?<=[.!?])\\s+(?=[А-ЯЁA-Z])', str.strip(prose)).filter((x) => str.strip(x)).length;
    if (n > 4) errs.push(pct('решение по станку длиннее четырёх предложений (%d)', [n]));
  }
  const today = ili(G(model, 'today'), new Map());
  if (T(G(today, 'output_provisional')) && !low.includes('предварительно')) {
    errs.push('выпуск стоит на неодобренном приведении, а пометки «предварительно» нет');
  }
  for (const [sid, body] of re.findall('<section id="([^"]+)">(.*?)</section>', text, re.S)) {
    if (!re.sub('<h2>.*?</h2>|<[^>]+>|\\s', '', body)) errs.push(pct('пустой раздел %s без фразы, чего не видно', [sid]));
  }
  return errs;
}

Object.assign(E, { pyFloat, ru_to_float, reddish, red_colours, identifiers, has_production, threat, check_page });
void PyError;
