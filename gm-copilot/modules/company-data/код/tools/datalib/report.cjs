'use strict';
// Отчёт «что сведено и что нет» (Markdown), набор по договору (JSON) и проверка документа на JS — перенос report.py
// (эталон — он, рядом; правило — в его шапке): строка свежести первой, каждое число — из расчёта, ноль — только с
// источником.
const o = require('./obshchee.cjs');
const K = require('./keys.cjs');
const RL = require('./roles.cjs');
const C = require('./consolidate.cjs');

const { PyError, re, str, json } = o._sovm;
const { T, N, I, g, G, D, keys, items, values, sorted, pct, strPy } = o;
const { fmt } = C;

const E = module.exports;
o.M.report = E;

E.CONTRACT_VERSION = '6+ru.1';
E.CLASS_NAME = { 1: 'Нет пары', 2: 'Другое написание', 3: 'Потерянные ведущие нули', 4: 'Суффикс ревизии',
  5: 'Регистр и пробелы', 6: 'Записи без пары — так и бывает', 7: 'Вне окна', 8: 'Дубль ключа' };
E.CLASS_FIX = {
  1: 'без автоисправления: это вопрос — работа без заказа, удалённая запись или выгрузки за разные дни',
  2: 'привести написание — только после «да»',
  3: 'восстановить нули до ширины справочника — только после «да»',
  4: 'снять ревизию в свою колонку — только после «да»',
  5: 'убрать лишние пробелы и привести буквы к одному регистру — только после «да»',
  6: 'исправлять нечего',
  7: 'два пути на выбор человека: сузить окно или дождаться выгрузки',
  8: 'без автоисправления, никогда: какая строка настоящая — скажет человек; не складываю и не выбираю большую',
};
E.CLASS_MEANS = {
  1: 'запись ссылается на ключ, которого нет там, где он заводится',
  2: 'одно и то же записано по-разному — для дела ничего не значит',
  3: 'нули съела таблица при открытии CSV — ошибка инструмента, не ввода',
  4: 'одна система ведёт ревизию в номере, другая нет',
  5: 'ручная выгрузка с лишними пробелами или другим регистром',
  6: 'обычно всё в порядке: позиция в справочнике не обязана выпускаться',
  7: 'вопрос покрытия выгрузок, а не данных',
  8: 'настоящий дубль, исправление, дописанное вместо замены, или один номер у двух разных вещей',
};
E.KIND_TITLE = { activity: 'события, считаем в окне', commitment: 'заказы, по статусу', history: 'история, вне итогов окна',
  master: 'справочник' };
E.SYSTEM_WORD = { '1c_export': '1С', odata_1c: '1С (OData)', mes_export: 'MES', cmms_export: 'ТОиР',
  historian_export: 'история датчиков', qms_export: 'система качества',
  planning_export: 'планирование', bank_export: 'банк', manual: 'ручная таблица' };
E.STATUS_WORD = { full: 'периоды выгрузок совпадают', narrowed: 'сужено по решению человека',
  single: 'одна выгрузка действий — окно по ней', absent: 'выгрузок действий нет — итогов по периоду нет' };

/** «Свежесть: …» — первой строкой (правило — в report.py). */
function freshness_line(res) {
  const vse = I(res, 'freshness');
  const norm = vse.filter((f) => f.trusted && f.age_days !== null && !f.stale);
  const vozrast = o.unikalnye(norm.map((f) => f.age_days));
  if (norm.length > 1 && vozrast.length === 1) {
    const prob = vse.filter((f) => !norm.includes(f));
    if (!prob.length) {
      const dni = o.unikalnye(norm.map((f) => o.srez(strPy(o.or(g(f, 'formed'), '')), 0, 10)));
      if (dni.length === 1 && !dni.includes('')) {
        return pct('Свежесть: все выгрузки сформированы %s — %d дн. назад.', [dmy(dni[0]), norm[0].age_days]);
      }
      return pct('Свежесть: все выгрузки — %d дн.', [norm[0].age_days]);
    }
    const head = o.srez(freshness_line(o.kopiya(res, D([['freshness', prob]]))), 0, -1);
    return pct('%s; остальные выгрузки — %d дн.', [head, norm[0].age_days]);
  }
  const parts = [];
  for (const f of vse) {
    if (!f.trusted) {
      parts.push(pct('%s — источник не доверен: дата из будущего %s, возраст не называю', [f.file, o.or(f.future_latest, '')]));
    } else if (f.age_days === null) parts.push(pct('%s — когда сформирован, неизвестно', [f.file]));
    else if (f.stale) parts.push(pct('%s — %d дн., устарел', [f.file, f.age_days]));
    else parts.push(pct('%s — %d дн.', [f.file, f.age_days]));
  }
  const stale = parts.filter((p) => p.includes('не доверен') || p.includes('устарел'));
  const rest = parts.filter((p) => !stale.includes(p));
  const line = 'Свежесть: ' + stale.concat(rest).join('; ');
  return line.endsWith('.') ? line : line + '.';
}

function qty_text(q) {
  const t = sorted(items(q)).map(([u, v]) => pct('%s %s', [fmt(v), u])).join(', ');
  return T(t) ? ', количество: ' + t : '';
}

const cap = (s) => str.upper(o.srez(s, 0, 1)) + o.srez(s, 1);

/** Блок решения по одному приведению. */
function proposal_text(p) {
  if (p.kind === 'units') {
    return pct('Пересчёт единиц позиции %s: в выпуске %s, в справочнике %s; коэффициент %s из `%s`. '
      + 'Строк: %d%s. Примеры: %s. «Да» — строки пересчитываются в %s, '
      + 'исходные количество и единица остаются рядом, коэффициент и ваше имя запоминаются. «Нет» — единицы '
      + 'остаются разными, итога по позиции нет, пересчёт больше не предлагается.', [
      p.part, p.from, p.to, fmt(p.factor), p.factor_ref, p.rows, qty_text(p.qty),
      p.examples.map((e) => pct('`%s` %s → %s', [e.ref, e.was, e.becomes])).join('; '), p.to]);
  }
  const pairs = p.pairs.slice(0, 6).map(([a, b]) => pct('`%s` → `%s`', [a, b])).join('; ');
  const more = T(p.pairs_more) ? pct(' и ещё %d', [p.pairs_more]) : '';
  const rev = T(g(p, 'revisions')) ? pct(' Ревизия уйдёт в свою колонку: %s.', [p.revisions.join(', ')]) : '';
  return pct('%s: %s (класс %d). Пары: %s%s. Строк: %d%s. Примеры: %s.%s «Да» — строки сводятся, '
    + 'написание источника остаётся рядом, правило запоминается и в следующий раз применяется само. «Нет» — '
    + 'строки остаются несведёнными, это приведение больше не предлагается.', [
    cap(RL.KEY_TITLE[p.key_type]), K.RULE_TITLE[p.rule], p.cls, pairs, more, p.rows,
    qty_text(p.qty), p.examples.map((e) => pct('`%s`', [e.ref])).join('; '), rev]);
}

const RAZD = { ';': '«;»', ',': '«,»', '\t': 'табуляция' };
function razdelitel(d) {
  if (d === null) return 'лист XLSX';
  if (typeof d === 'string' && o.own(RAZD, d)) return RAZD[d];
  throw new PyError('KeyError', o.reprPy(d));
}

function render(res, comp_path, set_path) {
  const L = ['# Данные компании: что сведено и что нет', '', freshness_line(res), ''];
  L.push(pct('Собрано: `company-data 0.1`, %s. Площадка: %s%s. Расчёт: `%s`. Набор: `%s`.', [
    res.built_at.split('T').join(' '), res.site, res.site_set ? '' : ' (название не задано)', comp_path, set_path]));
  L.push('');
  // решения
  L.push('## Нужно решение: принять или отклонить');
  L.push('');
  if (res.proposals.length) {
    for (const p of res.proposals) L.push(pct('- **НУЖНО РЕШЕНИЕ: ПРИНЯТЬ ИЛИ ОТКЛОНИТЬ** `%s` — %s', [p.id, proposal_text(p)]));
  } else L.push('Решений не ждёт ничего.');
  L.push('');
  // вопросы без автоисправления
  const q = res.questions;
  L.push('## Вопросы без автоисправления');
  L.push('');
  L.push('Их не закрывает никакое «да» приведению: на каждый отвечает человек.');
  L.push('');
  const n0 = L.length;
  for (const d of q.duplicates) {
    L.push(pct('- Дубль (класс 8), %s `%s`, по «%s»: строк с этим ключом %d, совпали %d — %s.', [
      d.tab, d.key, d.grain, d.rows_at_key, d.collided, d.rows.map((r) => pct('`%s` %s', [r.ref, brief(r)])).join('; ')]));
  }
  for (const c of q.contradicted) {
    L.push(pct('- Запись опровергнута другой выгрузкой (класс 6): `%s` %s — опровергает `%s`.', [c.ref, o.or(c.record, ''), c.by]));
  }
  for (const x of q.orphans) {
    L.push(pct('- Нет пары (класс 1), %s: `%s` в `%s`%s.', [x.key, x.value, x.ref, T(x.note) ? ' — ' + x.note : '']));
  }
  for (const a of q.ambiguous) {
    L.push(pct('- Неоднозначно (класс 1), %s: `%s` в `%s` — подходят: %s.', [a.key, a.value, a.ref, a.candidates.join(', ')]));
  }
  for (const u of q.units_no_factor) {
    L.push(pct('- Разные единицы без коэффициента: позиция %s, `%s` — %s против %s в справочнике; не складываю и '
      + 'не пересчитываю.', [u.part, u.ref, u.from, u.to]));
  }
  for (const c of res.clock_checks) {
    if (c.state === 'skew') {
      L.push(pct('- Часы: `%s` и `%s` расходятся ровно на %d ч по %d парам событий — похоже, пояс одной системы '
        + 'указан неверно; события этих выгрузок по времени не сопоставляю.', [c.sources[0], c.sources[1], c.offset_hours, c.pairs_count]));
    }
  }
  if (L.length === n0) L.push('Вопросов нет.');
  L.push('');
  // окно
  const w = res.window;
  L.push('## Окно');
  L.push('');
  if (T(g(w, 'from'))) {
    L.push(pct('%s — %s: %s%s. Все итоги ниже — в этом окне.', [
      dmy(w.from), dmy(w.to), g(E.STATUS_WORD, w.state, w.state),
      T(g(w, 'by')) ? pct(', решил %s %s', [w.by, dmy(o.srez(w.at, 0, 10))]) : '']));
    for (const s of w.sources) L.push(pct('- `%s`: %s — %s', [s.file, dmy(s.first), dmy(s.last)]));
  } else L.push(E.STATUS_WORD.absent + '.');
  L.push('');
  // источники
  L.push('## Источники');
  L.push('');
  L.push('| Файл | Что это | Система | Пояс | Кодировка и разделитель | Строк | Период | Сформирован |');
  L.push('|---|---|---|---|---|---|---|---|');
  for (const f of res.freshness) {
    L.push(pct('| `%s` | %s (%s) | %s%s | %s | %s, %s%s | %d | %s | %s |', [
      f.file, f.title, I(E.KIND_TITLE, f.kind), g(E.SYSTEM_WORD, f.system, f.system),
      f.system_inferred ? ' (по виду файла)' : '', f.zone_label, f.encoding, razdelitel(f.delimiter),
      T(f.comma_decimal) ? ', десятичная запятая' : '', f.rows,
      T(f.first) ? pct('%s — %s', [dmy(f.first), dmy(f.last)]) : '—',
      T(f.formed) ? pct('%s (%s)', [dmy(o.srez(f.formed, 0, 10)) + o.srez(f.formed, 10, 16).split('T').join(' '), f.formed_how])
        : 'неизвестно']));
  }
  for (const e of res.errors) {
    L.push('');
    L.push(pct('Не использован `%s`: %s.', [e.file, e.why]));
  }
  L.push('');
  // строки по вкладкам
  L.push('## Строки по вкладкам');
  L.push('');
  L.push('| Вкладка | Файл | Строк | Сведено точно | После приведения | Ждут «да» | Не сведено |');
  L.push('|---|---|---|---|---|---|---|');
  for (const tab of RL.TAB_ORDER) {
    const f = g(res.figures, tab);
    if (!T(f)) continue;
    L.push(pct('| `%s` | `%s` | %d | %d | %d | %d | %d |', [tab, f.file, f.rows, f.matched, f.normalized,
      f.proposed_normalization, f.not_joined]));
  }
  L.push('');
  // классы
  L.push('## Несведённое по классам');
  L.push('');
  const cs = res.class_summary;
  if (!keys(cs).length) L.push('Несведённого нет.');
  for (const key of sorted(keys(cs), (x) => [x !== '7' ? 1 : 0, o.intPy(x)])) {
    const c = o.intPy(key), s = cs[key];
    L.push(pct('### %s (класс %d)', [E.CLASS_NAME[c], c]));
    L.push('');
    L.push(pct('Строк: %d%s. Что делать: %s. Что это значит: %s.', [
      s.rows, T(s.pending) ? pct('; из них ждут «да»: %d', [s.pending]) : '', E.CLASS_FIX[c], E.CLASS_MEANS[c]]));
    for (const e of s.examples) L.push(pct('- `%s` — %s', [e.ref, (T(e.join_notes) ? e.join_notes : ['—']).join('; ')]));
    L.push('');
  }
  // применённые
  L.push('## Применённые приведения');
  L.push('');
  if (res.applied.length) {
    for (const a of res.applied) {
      const e = a.example;
      L.push(pct('- %s, %s (класс %d): строк %d, одобрил %s %s; пример `%s`: `%s` → `%s`.', [
        RL.KEY_TITLE[a.key_type], K.RULE_TITLE[a.rule], a.cls, a.rows, a.by, dmy(o.srez(a.at, 0, 10)),
        e.ref, e.was, e.becomes]));
    }
    L.push('');
    L.push(pct('Написание из выгрузки сохранено рядом с приведённым: строку `%s` найдёт и поиск по «%s».', [
      res.applied[0].example.ref, res.applied[0].example.was]));
  } else L.push('Не применено ни одного: одобренных приведений нет.');
  L.push('');
  // проверки строк
  L.push('## Проверки строк');
  L.push('');
  if (keys(res.integrity).length) {
    for (const [flag, s] of sorted(items(res.integrity))) {
      L.push(pct('- `%s`: строк %d; %s.', [flag, s.count, s.examples.map((e) => pct('`%s` %s', [e.ref, e.note])).join('; ')]));
    }
  } else L.push('Замечаний к строкам нет.');
  L.push('');
  // выпуск
  L.push('## Выпуск в окне по позициям');
  L.push('');
  if (res.totals.length) {
    L.push('| Позиция | Источник | Строк | Годные | Брак | Ед. | Почему итога нет | Предварительно, с ждущими «да» |');
    L.push('|---|---|---|---|---|---|---|---|');
    const src = g(g(res.figures, 'production_output', {}), 'file');
    for (const t of res.totals) {
      L.push(pct('| `%s` | `%s` | %d | %s | %s | %s | %s | %s |', [
        t.part, src, t.rows, t.good !== null ? fmt(t.good) : 'не посчитано',
        t.scrap !== null ? fmt(t.scrap) : (T(g(t, 'scrap_blank_rows'))
          ? pct('не записан в строках: %d (пусто — не ноль)', [t.scrap_blank_rows]) : 'не посчитано'),
        o.or(t.uom, '—'), o.or(t.refused.join(', '), '—'),
        T(t.provisional_rows) ? pct('%s (строк ждут «да»: %d)', [fmt(t.provisional_good), t.provisional_rows]) : '—']));
    }
  } else L.push('Выгрузки выпуска нет — итогов выпуска нет.');
  L.push('');
  // часы
  L.push('## Сверка часов');
  L.push('');
  if (!res.clock_checks.length) L.push('Нет двух систем с одним событием (простой и заявка на ремонт) — часы не сверялись.');
  const SLOVO = { ok: 'часы сходятся', skew: 'сдвиг ровно на целые часы — пояс, похоже, указан неверно',
    confirmed: 'сдвиг подтверждён человеком', not_checked: 'не сверялись' };
  for (const c of res.clock_checks) {
    const word = I(SLOVO, c.state);
    let dop;
    if (c.state === 'ok' && ravnoNol(c.offset_hours) && T(c.pairs_count)) {
      dop = pct(' (сверено по %d %s)', [c.pairs_count, N(c.pairs_count) === 1 ? 'паре событий' : 'парам событий']);
    } else dop = c.offset_hours !== null ? pct(', сдвиг %d ч, пар %d', [c.offset_hours, c.pairs_count]) : '';
    L.push(pct('`%s` и `%s`: %s%s%s.', [c.sources[0], c.sources[1], word, dop, T(g(c, 'why')) ? ' — ' + c.why : '']));
  }
  L.push('');
  // чего нет
  L.push('## Чего нет');
  L.push('');
  const ne_sobiraet = new Map(RL.NOT_BUILT);
  for (const a of res.absent_tabs) {
    if (o.own(RL.ROLES, a.tab)) L.push(pct('- %s — выгрузки нет.', [cap(RL.ROLES[a.tab].title)]));
    else if (ne_sobiraet.has(a.tab)) L.push(pct('- %s — свод их пока не собирает.', [cap(ne_sobiraet.get(a.tab))]));
    else L.push(pct('- `%s` — %s.', [a.tab, a.why]));
  }
  L.push('');
  return L.join('\n');
}

const ravnoNol = (x) => x !== null && o.isNum(x) && N(x) === 0;

function brief(r) {
  const ks = ['wo', 'part', 'shift', 'day', 'good', 'scrap', 'uom', 'number', 'date', 'qty'].filter((k) => o.own(r, k));
  return ks.map((k) => strPy(r[k])).join(', ');
}

const RX_ISO = re.compile(String.raw`^(\d{4})-(\d{2})-(\d{2})`);

function dmy(s) {
  if (!T(s)) return '—';
  const m = RX_ISO.match(s);
  return m ? pct('%s.%s.%s', [m.group(3), m.group(2), m.group(1)]) : s;
}

function dataset(res) {
  const w = res.window;
  return D([
    ['contract', 'consolidated-dataset'], ['contract_version', E.CONTRACT_VERSION], ['built_at', res.built_at],
    ['site', res.site],
    ['window', D([['from', g(w, 'from')], ['to', g(w, 'to')], ['state', w.state], ['by', g(w, 'by')], ['at', g(w, 'at')]])],
    ['freshness', res.freshness.map((f) => D(['file', 'role', 'system', 'zone_label', 'formed', 'age_days', 'trusted',
      'stale', 'first', 'last'].map((k) => [k, I(f, k)])))],
    ['absent_tabs', res.absent_tabs], ['clock_checks', res.clock_checks], ['tabs', res.tabs],
  ]);
}

// ---------------------------------------------------------------- проверка документа

E.TEXT_KEYS = ['note', 'why', 'join_notes', 'uom_conversion', 'grain', 'revisions', 'was', 'becomes'];
E.RX_NUM = re.compile(String.raw`(?<![\d,.])(\d{1,3}(?:[ \u00a0]\d{3})+|\d+)(?:,(\d+))?(?![\d])`);
E.RX_SKIP = [
  re.compile('`[^`]*`'),
  re.compile(String.raw`\d{1,2}\.\d{1,2}\.\d{4}(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?`),
  re.compile(String.raw`\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?(?:[+-]\d{2}:\d{2}|Z)?)?`),
  re.compile(String.raw`\b\d{1,2}:\d{2}(?::\d{2})?\b`),
  re.compile(String.raw`UTC[+-]\d{1,2}(?::\d{2})?`),
  re.compile(String.raw`[\w-]*[A-Za-zА-Яа-яЁё][\w-]*?\d[\w./-]*|\d[\w-]*[A-Za-zА-Яа-яЁё][\w-]*`),
  re.compile(String.raw`класс[а-я]*\s+\d`, re.I),
  re.compile(String.raw`\b[1-6]\.\s`),
];
E.RX_SOURCE = re.compile(String.raw`\.(?:csv|xlsx|xlsm)\b|\(источник:`, re.I);
const RX_PROBEL = re.compile('[ \u00a0]');
const RX_KOD = re.compile('`[a-z_]+`');

/** float('цифры.цифры') Python: цифры Юникода — как ASCII. */
const floatCifr = (whole, frac) => o.intPy(whole + '.' + (T(frac) ? frac : '0'));

/** Числа записи (сведение.json) — множество (массив) float; в текстовых полях — числа текста. */
function numbers_of(obj, out, key = null) {
  if (typeof obj === 'boolean' || obj === null || obj === undefined) return;
  if (o.jeChislo(obj)) {
    const x = N(obj);
    if (Number.isFinite(x) && !out.has(x)) out.add(x);
  } else if (typeof obj === 'string') {
    if (E.TEXT_KEYS.includes(key)) {
      for (const m of E.RX_NUM.finditer(obj)) out.add(floatCifr(RX_PROBEL.sub('', m.group(1)), m.group(2)));
    }
  } else if (o.isDict(obj)) {
    for (const [k, v] of items(obj)) numbers_of(v, out, k);
  } else if (Array.isArray(obj)) {
    for (const v of obj) numbers_of(v, out, key);
  }
}

/** str.splitlines() Python */
function splitlines(t) {
  const out = t.split(/\r\n|[\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/);
  if (out.length && out[out.length - 1] === '') out.pop();
  return out;
}

/** Замечания к документу: [] — готов. comp — расчёт (сведение.json) или null. */
function check_text(text, comp) {
  const errs = [];
  const lines = splitlines(text);
  const body = lines.filter((s) => T(str.strip(s)) && !s.startsWith('# '));
  if (!body.length || !body[0].startsWith('Свежесть:')) {
    errs.push('первой строкой после заголовка нет строки «Свежесть: …» — без неё документ не показывают');
  }
  const known = new Set();
  if (comp !== null && comp !== undefined) numbers_of(comp, known);
  else errs.push('расчёт не найден: числа не с чем сверить');
  const known_ = [...known];
  for (let n = 1; n <= lines.length; n++) {
    const s = lines[n - 1];
    if (s.startsWith('#')) continue;
    let t = s;
    for (const rx of E.RX_SKIP) t = rx.sub(' ', t);
    for (const m of E.RX_NUM.finditer(t)) {
      const whole = RX_PROBEL.sub('', m.group(1));
      const frac = m.group(2) || '';
      const x = floatCifr(whole, frac);
      if (x === 0 && !(E.RX_SOURCE.search(s) || RX_KOD.search(s))) {
        errs.push(pct('строка %d: ноль без источника — назовите файл или вкладку, откуда он, или напишите, '
          + 'чего нет: пустое — не ноль', [n]));
        continue;
      }
      if (comp !== null && comp !== undefined) {
        const tol = 0.5 * Number('1e-' + o.dlina(frac));
        if (!known_.some((c) => Math.abs(x - Math.abs(c)) <= Math.max(tol, 1e-9))) {
          errs.push(pct('строка %d: числа «%s» нет в расчёте — числа берутся только из расчёта', [n, str.strip(m.group(0))]));
        }
      }
    }
  }
  return errs.slice(0, 30);
}

const dump = (obj) => json.dumps(obj, { ensureAscii: false, indent: 1 });

Object.assign(E, { freshness_line, qty_text, cap, proposal_text, razdelitel, render, brief, dmy, dataset, numbers_of,
  splitlines, check_text, dump });
