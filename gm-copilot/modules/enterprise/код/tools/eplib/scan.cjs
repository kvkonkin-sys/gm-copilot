'use strict';
// Онбординг от документов на JS — перенос scan.py (эталон — он, рядом): значения профиля, выведенные из файлов
// человека, — предложениями «выведено из файла — подтвердите». Что выводится и из чего — в шапке scan.py.
// Node 18+, CommonJS, без пакетов.
//
// Чем JS отличается от Python: предложения и файлы — Map (порядок ключей как у dict Python); кортежи — массивы.
// Обращения к данным из файлов модулей — строгие (pget, pidx, pitems): битый файл роняет JS там же, где Python.
const fs = require('fs');
const C = require('./common.cjs');
const Z = require('./razbor.cjs');
const MD = require('./model.cjs');
const { T, BY_OFFSET, data_dir, hm_minutes, mod_dir, norm_hm, read_json, show, valid_hm, write_json, lower, pyInt,
  pget, pidx, pitems, pobhod, heshiruemoe, vIn, pusto, pct, pjoin, cmpPy, os_ } = C;
const { NIGHT_TEXT, RATES, SCRAP, SYSTEMS, VOCAB, site_name } = MD;
const { PyError, re, str, dt, ospath } = C._sovm;

const E = module.exports;
const M = (pary) => new Map(pary);

E.EXT = ['.csv', '.txt', '.tsv'];

const RX_NE_SLOVO = re.compile(String.raw`[^\w%]+`);
const RX_PROBELY = re.compile(String.raw`\s+`);

function norm(h) {
  let t = lower(str.strip(T(h) ? h : '')).split('ё').join('е');
  t = RX_NE_SLOVO.sub(' ', t);
  return str.strip(RX_PROBELY.sub(' ', t));
}

/** Строки CSV по общему разбору набора (razbor): не таблица (одна колонка) или не читается — null. */
function read_rows(p, limit = 400) {
  let t;
  try {
    t = Z.chitat_csv(p);
  } catch (e) {
    if (e instanceof Z.Otkaz) return null;
    throw e;
  }
  if (!T(t.stroki) || t.stroki[0].length < 2) return null;
  return t.stroki.slice(0, limit);
}

// вид выгрузки по шапке: (вид, слова — все должны быть, хотя бы одно из, категория системы, что это словами)
E.KINDS = [
  ['output', ['shift|смена', 'good|годные|годных|выпуск'], 'mes', 'выпуск по сменам'],
  ['downtime', ['start|начало|начало простоя', 'end|окончание|конец|конец простоя',
    'asset|инв номер|оборудование'], 'mes', 'простои оборудования'],
  ['maintenance', ['заявка|номер заявки|maintenance wo', 'открыта|opened'], 'cmms', 'заявки на ремонт'],
  ['sensors', ['время|time', 'вибрац|температур|давлен'], 'historian', 'показания датчиков'],
  ['routings', ['операция|op seq', 'рабочий центр|work center|штучное мин'], 'erp', 'техпроцесс'],
  ['items', ['код|code', 'наименование', 'ед изм|единица|uom'], 'erp', 'номенклатура'],
  ['work_orders', ['номер|work order', 'номенклатура', 'количество', 'статус'], 'erp', 'заказы на производство'],
  ['plan', ['дата', 'номенклатура', 'количество', 'плановых часов|участок'], 'erp', 'план смены'],
  ['sales_orders', ['покупатель', 'номенклатура|количество'], 'erp', 'заказы покупателей'],
  ['ncrs', ['номер', 'заказчик|customer', 'партия|статус'], null, 'акты о несоответствии'],
  ['assets', ['инв номер|инвентарный номер', 'наименование'], null, 'справочник оборудования'],
  ['manifest', ['файл|file', 'сформирован|выгружен|дата выгрузки'], null, 'опись выгрузок'],
];
E.SHIFT_COLS = ['shift', 'смена'];
E.STAMP = re.compile(String.raw`^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2})?(Z|[+-]\d{2}:?\d{2})$`);
E.VOCAB_HEADERS = M([['area', ['участок', 'цех', 'передел', 'линия']], ['batch', ['партия', 'лот']],
  ['asset', ['оборудование', 'станок', 'агрегат']], ['work_center', ['рабочий центр', 'пост']]]);
E.COST_COLS = M([['plan_cost', ['плановая себестоимость', 'нормативная себестоимость']],
  ['actual_cost', ['фактическая себестоимость']]]);

const dlina = (s) => Array.from(s).length;

function _has(headers, alt) {
  const words = alt.split('|');
  return headers.some((h) => words.some((w) => h === w || h.startsWith(w + ' ') || (dlina(w) > 6 && h.includes(w))));
}

function kind_of(headers) {
  for (const [kind, need, cat, title] of E.KINDS) {
    if (need.every((a) => _has(headers, a))) return [kind, cat, title];
  }
  return [null, null, null];
}

// os.path.splitext(n)[1] для имени без ведущей точки
function rasshirenie(n) {
  let i = 0;
  while (i < n.length && n[i] === '.') i++;
  const k = n.lastIndexOf('.');
  return k > i ? n.slice(k) : '';
}

/** → [файлы: [{name, kind, cat, title, headers, raw, rows}], не прочитаны: [[имя, почему]]]. */
function scan_folder(folder) {
  const files = [], skipped = [];
  const names = os_(() => fs.readdirSync(folder)).filter((n) => !n.startsWith('.') && !n.startsWith('~$')).sort(cmpPy);
  for (const n of names) {
    const p = ospath.join(folder, n);
    if (!ospath.isfile(p)) continue;
    const ext = lower(rasshirenie(n));
    if (['.xlsx', '.xlsm', '.xls'].includes(ext)) {
      skipped.push([n, 'таблица Excel: сохраните её как CSV, чтобы программа прочитала шапку']);
      continue;
    }
    if (!E.EXT.includes(ext)) continue;
    const rows = read_rows(p);
    if (!T(rows)) {
      skipped.push([n, 'не похоже на таблицу']);
      continue;
    }
    const hi = rows.slice(0, 10).findIndex((r) => r.filter((c) => T(str.strip(c))).length >= 2);
    if (hi < 0) {
      skipped.push([n, 'нет шапки']);
      continue;
    }
    const raw = rows[hi].map((c) => str.strip(c));
    const headers = raw.map(norm);
    const [kind, cat, title] = kind_of(headers);
    if (!T(kind)) {
      skipped.push([n, 'шапка не похожа ни на одну известную выгрузку']);
      continue;
    }
    files.push(M([['name', n], ['kind', kind], ['cat', cat], ['title', title], ['headers', headers], ['raw', raw],
      ['rows', rows.slice(hi + 1)]]));
  }
  return [files, skipped];
}

E.SEEN_FILE = 'выгрузки.json';

/** Папки выгрузок, прочитанные scan, и что в них узнано — для карты пробелов. */
function remember(folders, files) {
  write_json(ospath.join(data_dir(), E.SEEN_FILE), M([
    ['at', dt.PyDateTime.now().replace({ microsecond: 0 }).isoformat()],
    ['folders', folders.map((d) => ospath.abspath(d))],
    ['files', files.map((f) => M([['name', f.get('name')], ['title', f.get('title')]]))]]));
}

function oshibkaChteniya(e) {
  return e instanceof PyError && (e.osError || ['ValueError', 'JSONDecodeError', 'UnicodeDecodeError'].includes(e.pyType));
}

/** Папки прошлых scan, где ещё есть файлы выгрузок. */
function seen_folders() {
  let d;
  try {
    d = read_json(ospath.join(data_dir(), E.SEEN_FILE));
  } catch (e) {
    if (oshibkaChteniya(e)) return [];
    throw e;
  }
  const names = new Set();
  for (const f of pobhod(T(pget(d, 'files')) ? pget(d, 'files') : [])) {
    const n = pget(f, 'name');
    heshiruemoe(n);
    names.add(n);
  }
  const out = [];
  for (const p of pobhod(T(pget(d, 'folders')) ? pget(d, 'folders') : [])) {
    if (ospath.isdir(p) && os_(() => fs.readdirSync(p)).some((n) => names.has(n))) out.push(p);
  }
  return out;
}

Object.assign(E, { norm, read_rows, _has, kind_of, scan_folder, remember, seen_folders });

function _col(f, names) {
  const h = f.get('headers');
  for (let i = 0; i < h.length; i++) if (names.includes(h[i])) return i;
  return null;
}

// int() цифр из среза отметки (цифры Юникода — как у Python)
const srez = (s, a, b) => Array.from(s).slice(a, b).join('');

/** Предложения из файлов: [{key, value, files, why, ask?}] — ещё без номеров и состояния. */
function derive(files) {
  const out = [];
  // смены — из выгрузки выпуска
  for (const f of files) {
    if (f.get('kind') !== 'output') continue;
    const i = _col(f, E.SHIFT_COLS);
    if (i === null) continue;
    const nabor = new Set();
    for (const r of f.get('rows')) if (i < r.length && valid_hm(r[i])) nabor.add(norm_hm(r[i]));
    const vals = [...nabor].sort((a, b) => hm_minutes(a) - hm_minutes(b));
    if (vals.length) {
      out.push(M([['key', 'shifts'], ['value', vals], ['files', [f.get('name')]],
        ['why', pct('смены начинаются в %s — по колонке «%s» выгрузки %s', [vals.join(' и '), f.get('raw')[i], f.get('name')])]]));
    }
  }
  // пояс часов системы — из отметок времени с поясом
  const zones = new Map();
  for (const f of files) {
    if (!T(f.get('cat'))) continue;
    const offs = new Set();
    for (const r of f.get('rows')) {
      for (const c of r) {
        const m = E.STAMP.match(str.strip(c));
        if (m) {
          const z = m.group(1);
          offs.add(z === 'Z' ? 0 : (z[0] === '+' ? 1 : -1) * (pyInt(srez(z, 1, 3)) * 60 + pyInt(srez(z, -2))));
        }
      }
    }
    if (offs.size === 1) C.setdefault(zones, f.get('cat'), []).push([f.get('name'), [...offs][0]]);
  }
  for (const [cat, got] of zones) {
    const o = got[0][1];
    if (new Set(got.map(([, x]) => x)).size !== 1 || o % 60 || !BY_OFFSET.has(Math.floor(o / 60))) continue;
    const name = BY_OFFSET.get(Math.floor(o / 60));
    out.push(M([['key', 'system.' + cat + '.zone'], ['value', name], ['files', got.map(([n]) => n)],
      ['why', pct('система «%s» пишет время с поясом UTC%+d — по отметкам времени в %s', [SYSTEMS.get(cat),
        Math.floor(o / 60), got.map(([n]) => n).join(', ')])]]));
  }
  // что такая система есть — по шапке; имя спросит человек
  const cats = new Map();
  for (const f of files) if (T(f.get('cat'))) C.setdefault(cats, f.get('cat'), []).push(f);
  for (const [cat, ff] of cats) {
    out.push(M([['key', 'system.' + cat], ['value', null], ['files', ff.map((f) => f.get('name'))], ['ask', true],
      ['why', pct('есть выгрузка «%s» (%s)', [SYSTEMS.get(cat), ff.map((f) => f.get('name') + ' — ' + f.get('title')).join(', ')])]]));
  }
  // ревизия чертежа — колонка «Ревизия» техпроцесса
  for (const f of files) {
    if (f.get('kind') === 'routings') {
      const i = _col(f, ['ревизия', 'изменение', 'revision']);
      if (i !== null) {
        const v = pct('колонка «%s» выгрузки %s', [f.get('raw')[i], f.get('name')]);
        out.push(M([['key', 'revision_in_1c'], ['value', v], ['files', [f.get('name')]],
          ['why', 'ревизия чертежа есть в выгрузке техпроцесса: ' + v]]));
        break;
      }
    }
  }
  // основа оценки брака — одна колонка себестоимости в номенклатуре
  for (const f of files) {
    if (f.get('kind') !== 'items') continue;
    const found = [];
    for (const [b, cols] of E.COST_COLS) {
      f.get('headers').forEach((h, i) => { if (cols.includes(h)) found.push([b, f.get('raw')[i]]); });
    }
    if (new Set(found.map(([b]) => b)).size === 1) {
      out.push(M([['key', 'scrap'], ['value', found[0][0]], ['files', [f.get('name')]],
        ['why', pct('в справочнике %s есть колонка «%s» — брак в рублях оценивать по ней (%s)', [f.get('name'),
          found[0][1], SCRAP.get(found[0][0])])]]));
      break;
    }
  }
  // слова предприятия — в шапке двух файлов и больше
  for (const [key, words] of E.VOCAB_HEADERS) {
    for (const w of words) {
      const where = files.filter((f) => f.get('headers').includes(w));
      if (where.length >= 2) {
        const raw = where[0].get('raw')[where[0].get('headers').indexOf(w)];
        out.push(M([['key', 'vocab.' + key], ['value', lower(raw)], ['files', where.map((f) => f.get('name'))],
          ['why', pct('в шапке %s стоит «%s» — так у вас называют то, что в общих словах — «%s»', [
            where.map((f) => f.get('name')).join(', '), raw, VOCAB.get(key)])]]));
        break;
      }
    }
  }
  return out;
}

Object.assign(E, { _col, derive });

// ---------------------------------------------------------------- настройки модулей до общего профиля

function _read(p) {
  try {
    return ospath.isfile(p) ? read_json(p) : null;
  } catch (e) {
    if (oshibkaChteniya(e)) return null;
    throw e;
  }
}

// a or b Python
const ili = (a, b) => (T(a) ? a : b);

/** Настройки, которые модули вели сами (отчёт цеха, поломка, продажи) → предложения перенести их в профиль. */
function from_modules(pr) {
  const out = [];
  for (const [mod, title] of [['shop-floor', 'настроек отчёта цеха'], ['breakdown', 'настроек поломки']]) {
    const p = ospath.join(mod_dir(mod), 'profile.json');
    const m = _read(p);
    if (!T(m)) continue;
    const src = pct('%s (%s)', [title, show(p)]);
    if (T(pget(m, 'company'))) {
      out.push(M([['key', 'company'], ['value', pidx(m, 'company')], ['files', [show(p)]],
        ['why', pct('предприятие — «%s», взято из %s', [pidx(m, 'company'), src])]]));
    }
    for (const [site, s] of pitems(ili(pget(m, 'sites'), new Map()))) {
      for (const [k, f, words] of [['tz', 'time_zone', 'пояс'], ['day_start', 'day_start', 'сутки с'],
        ['shifts', 'shifts', 'смены с'], ['night_shift', 'night_shift', '']]) {
        const v = pget(s, f);
        if (!T(v)) continue;
        const shown = k === 'night_shift' ? pget(NIGHT_TEXT, v, v) : Array.isArray(v) ? pjoin(', ', v) : v;
        out.push(M([['key', k], ['value', Array.isArray(v) ? pjoin(', ', v) : v], ['site', site], ['files', [show(p)]],
          ['module', true], ['why', pct('площадка «%s»: %s — взято из %s', [site, str.strip(pct('%s %s', [words, shown])), src])]]));
      }
    }
    const r = ili(pget(m, 'downtime_rate'), new Map());
    if (T(pget(r, 'rub_per_hour'))) {
      out.push(M([['key', 'rate.downtime'], ['value', pidx(r, 'rub_per_hour')], ['files', [show(p)]], ['module', true],
        ['rate', M([['date', pget(r, 'date')], ['source', pget(r, 'source')], ['by', pget(r, 'confirmed_by')]])],
        ['why', pct('стоимость часа простоя %s ₽/ч на %s (%s) — взято из %s', [pidx(r, 'rub_per_hour'),
          ili(pget(r, 'date'), 'дата не указана'), ili(pget(r, 'source'), 'источник не указан'), src])]]));
    }
  }
  const p = ospath.join(mod_dir('sales'), 'rates.json');
  const rates = ili(_read(p), new Map());
  for (const kind of ['labor', 'overhead', 'vat']) {
    const r = pget(rates, kind);
    if (T(r) && pget(r, 'value') !== null) {
      const extra = [['base', pget(r, 'base')], ['with_contributions', pget(r, 'with_contributions')], ['usn', pget(r, 'usn')]];
      const rate = M([['date', pget(r, 'date')], ['source', pget(r, 'source')], ['by', pget(r, 'by')],
        ['valid_until', pget(r, 'valid_until')], ['unit', pget(r, 'unit')]]);
      for (const [k, v] of extra) if (v !== null) rate.set(k, v);
      out.push(M([['key', 'rate.' + kind], ['value', pidx(r, 'value')], ['files', [show(p)]], ['module', true],
        ['rate', rate], ['why', pct('%s %s %s на %s — взято из настроек продаж (%s)', [RATES.get(kind), pidx(r, 'value'),
          ili(pget(r, 'unit'), ''), ili(pget(r, 'date'), '—'), show(p)])]]));
    }
  }
  const mg = pget(rates, 'margin');
  if (T(mg) && ['markup', 'share'].includes(pget(mg, 'kind'))) {
    out.push(M([['key', 'margin.kind'], ['value', pidx(mg, 'kind')], ['files', [show(p)]], ['module', true],
      ['why', pct('прибыль в цене — %s, взято из настроек продаж (%s)', [
        pidx(mg, 'kind') === 'markup' ? 'наценкой' : 'долей в цене', show(p)])]]));
  }
  if (T(mg) && pget(mg, 'default') !== null) {
    out.push(M([['key', 'margin.value'], ['value', pidx(mg, 'default')], ['files', [show(p)]], ['module', true],
      ['rate', M([['date', pget(mg, 'date')], ['source', pget(mg, 'source')], ['by', pget(mg, 'by')],
        ['valid_until', pget(mg, 'valid_until')]])],
      ['why', pct('прибыль по умолчанию %s %% — взято из настроек продаж (%s)', [pidx(mg, 'default'), show(p)])]]));
  }
  return out;
}

// cur = cur.get(k) if isinstance(cur, dict) else None — по пути через точку
function poPuti(pr, put) {
  let cur = pr;
  for (const k of put.split('.')) cur = cur instanceof Map ? (cur.has(k) ? cur.get(k) : null) : null;
  return cur;
}
// path.rsplit('.', 1)[0]
const roditel = (put) => (put.includes('.') ? put.slice(0, put.lastIndexOf('.')) : put);

/** Поле уже задано в профиле (слово человека главнее файла) или помечено «не знаю». */
function already(pr, prop) {
  const key = pidx(prop, 'key'), site = ili(pget(prop, 'site'), site_name(pr));
  const paths = M([['shifts', pct('sites.%s.shifts', [site])], ['tz', pct('sites.%s.time_zone', [site])],
    ['day_start', pct('sites.%s.day_start', [site])], ['night_shift', pct('sites.%s.night_shift', [site])],
    ['scrap', 'scrap_valuation'], ['company', 'company'], ['revision_in_1c', 'revision_in_1c'],
    ['margin.kind', 'margin.kind'], ['margin.value', 'margin.value']]);
  let path;
  if (key.startsWith('system.')) {
    const parts = key.split('.');
    path = 'systems.' + parts[1] + '.' + (parts.length === 3 ? 'zone' : 'name');
  } else if (key.startsWith('vocab.')) path = 'vocabulary.' + key.slice(6);
  else if (key.startsWith('rate.')) path = 'rates.' + key.slice(5) + '.value';
  else path = paths.has(key) ? paths.get(key) : key;
  const cur = poPuti(pr, path);
  const known = ili(pget(pr, 'not_known'), new Map());
  return !pusto(cur) || vIn(path, known) || vIn(roditel(path), known);
}

Object.assign(E, { _read, from_modules, poPuti, roditel, already });
