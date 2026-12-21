'use strict';
// Счёт утреннего отчёта цеха на JS — перенос compute.py (эталон — он, рядом): каждое число страницы считается здесь.
// Правила счёта и ссылки «pc:N» — в шапке и коде compute.py, здесь не повторяются.
//
// Числа: внутри счёта — числа JS; в модель и записи дней float Python кладётся обёрткой sovm.PyFloat (json печатает
// «1.0», как Python), intish — числом JS или PyFloat с дробью. Читая такие поля обратно, счёт берёт N(x). Словари
// модели — Map (порядок ключей — как у Python). Ключи-кортежи Python — строки JSON.stringify.
const fs = require('fs');
const C = require('./common.cjs');
const P = require('./profile.cjs');
const R = require('./readers.cjs');
const OF = require('./oformlenie.cjs');

const { PyError, PyFloat, pyRound, pyPercent, re, str, dt, ospath, json, csv } = C._sovm;
const { Refusal, T, g, G, I, M, N, setdefault, pct, cmpPy, srez, strVse, os_, fmt_day, fmt_num, fmt_ts, get_tz, hm,
  intish, kratko, norm_hm, parse_date, parse_num, parse_ts, po_vremeni, say, valid_hm, work } = C;
const { ROLE_NAMES, ROLE_ROD, disputed_question, load_exports } = R;

const E = module.exports;

E.ENGINE_VERSION = '0.1';
E.DAY_RECORD_VERSION = '1+ru.3';   // 1+ru.2: contract, loss_basis, unpriced пунктами; 1+ru.3: ставка «future»
E.DOWNTIME_RECORD_VERSION = '3+ru.2';
E.LOOKBACK_DAYS = 180;
E.SEIZURE_WORDS = ['заклин', 'закусил', 'задир', 'заед', 'сорвал', 'разруш'];
E.CORRECTIVE_KINDS = ['аварийный', 'аварийная', 'внеплановый', 'внеплановая', 'corrective'];
E.CLOSED_WO = ['закрыт', 'закрыт.', 'выполнен', 'завершен', 'завершён', 'отменен', 'отменён', 'closed', 'complete',
  'completed', 'cancelled', 'canceled'];
E.UNIT_ALIASES = M([['шт.', 'шт'], ['штук', 'шт'], ['штука', 'шт'], ['pcs', 'шт'], ['ea', 'шт'], ['each', 'шт'], ['упак.', 'упак'],
  ['уп', 'упак'], ['уп.', 'упак'], ['упаковка', 'упак'], ['кг.', 'кг']]);
E.NEED = ['plan', 'output', 'downtime'];
E.STALE_DAYS = M([['plan', 1], ['output', 1], ['downtime', 1]]);
E.STALE_OTHER = 7;
E.REASON_WORDS = M([['duplicate key', 'дубль ключа'], ['orphan', 'заказа нет в 1С'], ['unreadable', 'количество не читается'],
  ['negative', 'количество меньше нуля']]);
E.FLAG_WORDS = M([['no_start', 'нет начала'], ['ongoing', 'идёт'], ['end_before_start', 'конец раньше начала'],
  ['duration_mismatch', 'минуты не сходятся с началом и концом'], ['duplicate_conflict', 'дубль с разными минутами'],
  ['future', 'время из будущего'], ['negative', 'минуты меньше нуля']]);
E.QTY_WORDS = [['good', 'годные'], ['scrap', 'брак'], ['rework', 'доработка']];
E.STEP_WORDS = M([['pending', 'ждёт'], ['skipped', 'пропущен'], ['confirmed', 'подтверждён']]);

const NEED = E.NEED;
const ili = (x, d) => (T(x) ? x : d);
const nul = (x) => x === null || x === undefined;
/** float Python в модель: число — PyFloat, None — None. */
const fl = (x) => (nul(x) ? null : new PyFloat(N(x)));
/** round(x, n) Python для float — PyFloat. */
const rf = (x, n) => new PyFloat(pyRound(N(x), n));
const sum = (a) => a.reduce((s, x) => s + N(x), 0);
const upper1 = (s) => str.upper(srez(s, 0, 1)) + srez(s, 1);
const lower1 = (s) => str.lower(srez(s, 0, 1)) + srez(s, 1);
const kl = (...a) => JSON.stringify(a);                         // ключ-кортеж Python
const dney = (n) => new dt.PyTimedelta({ days: n });
const mi = (n) => new dt.PyTimedelta({ minutes: n });
const eqDt = (a, b) => (nul(a) ? nul(b) : !nul(b) && a.equals(b));
// max() / min() Python по ключу: первый из равных
function maxBy(a, key) { let b = a[0]; for (const x of a.slice(1)) if (key(x) > key(b)) b = x; return b; }
function minBy(a, key) { let b = a[0]; for (const x of a.slice(1)) if (key(x) < key(b)) b = x; return b; }
const strCmp = (a, b) => cmpPy(a, b);

/** Причина из записи поломки словами: подтверждённая — «подтвердил наладчик», иначе — догадка (правило в compute.py). */
function cause_words(dg) {
  let c = str.rstrip(str.strip(strVse(ili(G(dg, 'leading_cause'), ''))), '. ');
  c = re.sub('^наладчик\\s+(?:проверил|подтвердил|сказал|нашёл)\\s*[:,—-]\\s*', '', c, 0, re.I);
  c = upper1(c);
  if (C.ravno(G(dg, 'diagnosis_state'), 'technician_confirmed')) return pct('%s — подтвердил наладчик', [c]);
  const sl = M([['pending', 'наладчик ещё не смотрел'], ['skipped', 'наладчик не проверял']]);
  return pct('%s — предположение, %s', [c, g(sl, G(dg, 'technician_step'), 'наладчик не подтвердил')]);
}

E.RX_CYR = re.compile('[а-яё]', re.I);
E.RX_LAT = re.compile('[a-z]', re.I);

// ---------------------------------------------------------------- таблица чисел

/** Строка на каждое напечатанное число (pc:417). Страница печатает только отсюда. */
class Figures {
  constructor() {
    this.rows = new Map();
  }

  add(fid, label, value, source, filt, period = '', unit = '') {
    if (this.rows.has(fid)) throw new PyError('ValueError', 'повтор числа ' + strVse(fid));
    if (value instanceof PyFloat || (typeof value === 'number' && !Number.isInteger(value))) value = pyRound(N(value), 4);
    this.rows.set(fid, M([['id', fid], ['figure', label], ['value', intish(value)], ['unit', unit], ['period', period],
      ['source', source], ['filter', filt]]));
    return value;
  }

  /** Фраза кода с числами внутри — печатается дословно, сверяется дословно. */
  text(fid, label, text, source = 'этот прогон') {
    return this.add(fid, label, text, source, 'текст', '', 'текст');
  }

  write(put) {
    const stroki = [Figures.FIELDS.slice()];
    for (const r of this.rows.values()) {
      let v = r.get('value');
      if (nul(v)) v = 'не вычисляется';
      else if (v instanceof PyFloat) v = str.rstrip(str.rstrip(pyPercent('%.4f', [v.v]), '0'), '.');
      stroki.push(Figures.FIELDS.map((k) => (k === 'value' ? v : r.get(k))));
    }
    const t = csv.writeRows(stroki, { delimiter: ';' });
    os_(() => fs.writeFileSync(put, '\ufeff' + t), put);
  }
}
Figures.FIELDS = ['id', 'figure', 'value', 'unit', 'period', 'source', 'filter'];

/** Таблица чисел из файла: Map {id: строка}, строка — Map по шапке (csv.DictReader Python, разделитель «;»). */
function read_figures(put) {
  let b = os_(() => fs.readFileSync(put), put);
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) b = b.subarray(3);
  const rows = csv.reader(C.utf8Strogo(b), { delimiter: ';' });
  const out = new Map();
  let names = null;
  for (const row of rows) {
    if (names === null) {
      names = row;
      continue;
    }
    if (!row.length) continue;
    const d = new Map();
    names.forEach((n, j) => d.set(n, j < row.length ? row[j] : null));
    if (names.length < row.length) d.set(null, row.slice(names.length));
    out.set(I(d, 'id'), d);
  }
  return out;
}

/** Ранг 1, 2, 2, 4 (pc:512). */
function comp_rank(items, key) {
  const ranks = [];
  let prev = {}, r = 0;
  items.forEach((it, i) => {
    const k = key(it);
    if (k !== prev) {
      r = i + 1;
      prev = k;
    }
    ranks.push(r);
  });
  return ranks;
}

function norm_unit(u) {
  u = str.lower(str.strip(ili(u, '')));
  return g(E.UNIT_ALIASES, u, u);
}

const punct = (s) => re.sub('[^0-9A-ZА-ЯЁ]', '', str.upper(ili(s, '')));

// ---------------------------------------------------------------- лестница номенклатуры (pc:540, урезанная)

/** Сведение номенклатуры к коду справочника (классы — в compute.py). */
class Ladder {
  constructor(codes, articles, approved) {
    this.codes = [...codes];
    this.exact = new Map(this.codes.map((c) => [c, c]));
    for (const [code, art] of articles) if (T(art) && !this.exact.has(art)) this.exact.set(art, code);
    this.approved = ili(approved, new Map());
    this.cache = new Map();
  }

  match(raw) {
    if (!this.cache.has(raw)) this.cache.set(raw, this._match(raw));
    return this.cache.get(raw);
  }

  _match(raw) {
    if (!this.codes.length) return [raw, null, null];
    if (this.exact.has(raw)) return [this.exact.get(raw), null, null];
    const a = G(this.approved, raw);
    if (T(a)) {
      const to = a instanceof Map ? a.get('to') ?? null : a;
      C.heshiruemoe(to);
      if (this.exact.has(to)) return [this.exact.get(to), 'approved', 'одобренное приведение'];
    }
    const t = str.strip(raw);
    if (E.RX_CYR.search(t) && E.RX_LAT.search(t)) return [null, 1, 'в написании смешаны кириллица и латиница'];
    for (const [k, c] of this.exact) if (str.lower(t) === str.lower(k)) return [c, 5, 'пробелы и регистр'];
    const key = punct(t);
    const hits = [...new Set([...this.exact].filter(([k]) => punct(k) === key).map(([, c]) => c))].sort(strCmp);
    if (hits.length === 1) return [hits[0], 2, 'без знаков препинания'];
    if (hits.length > 1) return [null, 1, 'неоднозначно: ' + hits.join(', ')];
    if (str.isdigit(t)) {
      const lz = (s) => str.lstrip(s, '0');
      const pad = [...new Set(this.codes.filter((c) => lz(re.sub('\\D', '', c)) === lz(t)
        && Array.from(re.sub('\\D', '', c)).length > Array.from(t).length))].sort(strCmp);
      if (pad.length === 1) return [pad[0], 3, 'восстановлены ведущие нули'];
    }
    return [null, 1, 'нет в справочнике номенклатуры'];
  }
}

Object.assign(E, { cause_words, Figures, read_figures, comp_rank, norm_unit, punct, Ladder, fl, rf });

// ---------------------------------------------------------------- счёт

class Engine {
  /** exports — папка выгрузок; tables — готовые таблицы [Map, не взятое] (набор данных компании), origin — откуда
   *  они словами. Именованные — объектом: { day, run_time, breakdowns, tables, origin }. */
  constructor(exports, profile, site, { day = null, run_time = null, breakdowns = null, tables = null, origin = null } = {}) {
    this.exports = exports; this.profile = profile; this.site = site;
    this.origin = T(origin) ? origin : pct('выгрузки из папки %s', [strVse(exports).split(require('path').sep).join('/')]);
    const s = ili(G(ili(G(profile, 'sites'), new Map()), site), new Map());
    this.s = s;
    this.tzname = I(s, 'time_zone');
    this.tz = get_tz(this.tzname);
    this.day_start = I(s, 'day_start');
    this.night = I(s, 'night_shift');
    if (this.night === 'end' && hm(this.day_start) < 12 * 60) {
      throw new Refusal(10, 'DAYRULE', say(pct(
        'В настройках сутки начинаются в %s, а смена через полночь — «к суткам окончания». При начале суток '
        + 'утром ночная смена целиком внутри одних суток, и такое правило передвинет и дневную смену на '
        + 'завтра. Скажите, как правильно: сутки у вас начинаются вечером накануне (во сколько?) или ночная '
        + 'смена относится к суткам, в которые началась? Ничего не посчитано.', [this.day_start]),
      'Ответ человека запиши своим инструментом записи файла: время начала суток — в .backlog/vvod/'
        + 'day_start.txt и выполни shop.py profile set day_start=@day_start; «к суткам начала» — '
        + 'shop.py profile set night_shift=начала. Потом повтори shop.py day.\n'));
    }
    this.day_rule = pct('сутки с %s; %s', [this.day_start, I(P.NIGHT_TEXT, this.night)]);
    this.requested = day;
    if (T(run_time)) {
      const ts = parse_ts(run_time, this.tz)[0];
      if (ts === null) throw new PyError('AttributeError', "'NoneType' object has no attribute 'astimezone'");
      this.run_time = ts.astimezone(this.tz);
    } else {
      this.run_time = dt.PyDateTime.now(this.tz);
    }
    this.run_pday = this.prod_day(this.run_time);    // сутки, идущие в момент прогона; позже — будущее
    this.breakdowns = breakdowns;
    this.F = new Figures();
    this.model = new Map();
    this.checks = [];
    this.assumptions = [];
    this.shifts = [];
    if (tables !== null && tables !== undefined) {
      this.T = tables[0];
      this.skipped = [...tables[1]];
    } else {
      [this.T, this.skipped] = load_exports(exports);
    }
    const q = disputed_question(this.T);
    if (q) {
      throw new Refusal(10, 'NUMBER', pct('СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением, без своих добавлений:\n«%s»\n\n'
        + 'Когда человек ответит, исправь ячейку в выгрузке по его словам (или он исправит '
        + 'сам) и повтори shop.py day.\n', [q]));
    }
  }

  // -- служебное
  t(role) {
    return g(this.T, role);
  }

  check(ok, what) {
    this.checks.push(M([['check', what], ['ok', !!ok]]));
  }

  /** Пояс часов выгрузки: из профиля, иначе местное время площадки. */
  clock(role) {
    const z = G(ili(G(this.s, 'source_clocks'), new Map()), role);
    if (T(z) && z !== 'local') return [get_tz(z), z];
    return [this.tz, 'local'];
  }

  /** Производственные сутки времени площадки (pc:677) + наше правило «к суткам окончания». */
  prod_day(ts) {
    const loc = ts.astimezone(this.tz);
    const d = loc.sub(mi(hm(this.day_start))).date();
    return this.night === 'end' ? d.add(dney(1)) : d;
  }

  shift_of(ts) {
    if (!T(this.shifts)) return null;
    const loc = ts.astimezone(this.tz);
    const m = loc.hour * 60 + loc.minute;
    const prior = this.shifts.filter((x) => hm(x) <= m);
    return prior.length ? prior[prior.length - 1] : this.shifts[this.shifts.length - 1];
  }

  // -- контекст
  context() {
    const out = this.t('output');
    const seen = out && out.has('shift') ? [...new Set(out.rows.filter((r) => valid_hm(g(r, 'shift')))
      .map((r) => norm_hm(r.get('shift'))))].sort((a, b) => hm(a) - hm(b)) : [];
    this.shifts = [...C.pobhod(ili(G(this.s, 'shifts'), seen))];
    if (!T(G(this.s, 'shifts')) && seen.length) {
      this.assumptions.push(pct('Смены взяты из выгрузки выпуска (%s): в профиле они не заданы.', [seen.join(', ')]));
    }
    const clocks = () => ili(G(this.s, 'source_clocks'), new Map());
    for (const [role, col] of [['downtime', 'started_at'], ['maintenance', 'opened']]) {
      const tb = this.t(role);
      if (tb && tb.rows.length && tb.rows.every((r) => re.search('(?:[+-]\\d{2}:?\\d{2}|Z)$', ili(g(r, col), '')))) {
        continue;      // время в выгрузке с поясом (так пишет набор данных компании): допущения нет
      }
      if (tb && [null, 'local'].includes(G(clocks(), role))) {
        this.assumptions.push(pct('Время в выгрузке «%s» без часового пояса прочитано как местное, %s%s.', [
          ROLE_NAMES.get(role), po_vremeni(this.tzname),
          T(G(clocks(), role)) ? '' : ': часы выгрузки в профиле не заданы']));
      }
    }
    this.model.set('meta', M([
      ['engine_version', E.ENGINE_VERSION], ['site', this.site], ['company', G(this.profile, 'company')],
      ['time_zone', this.tzname], ['day_start', this.day_start], ['night_shift', this.night],
      ['day_boundary', this.day_rule], ['shifts', this.shifts],
      ['run_time', this.run_time.isoformat()], ['run_time_local', fmt_ts(this.run_time)],
      ['exports', strVse(this.exports).split(require('path').sep).join('/')], ['origin', this.origin],
      ['assumptions', this.assumptions],
      ['files_used', new Map([...this.T].map(([r, tb]) => [r, tb.name]))],
      ['files_not_used', this.skipped]]));
  }

  // -- номенклатура
  normalize() {
    const items = this.t('items');
    this.items = new Map();
    const articles = new Map();
    if (items) {
      for (const r of items.rows) {
        this.items.set(r.get('code'), r);
        articles.set(r.get('code'), g(r, 'article', ''));
      }
      this.master_source = pct('%s (справочник номенклатуры)', [items.name]);
    } else {
      this.master_source = null;
      for (const role of ['work_orders', 'plan']) {
        const tb = this.t(role);
        if (tb) {
          for (const r of tb.rows) setdefault(this.items, r.get('part_number'), new Map());
          this.master_source = pct('%s (справочника номенклатуры нет)', [tb.name]);
          break;
        }
      }
    }
    this.ladder = new Ladder(this.items.keys(), articles, G(this.profile, 'approved'));
    this.norm_log = new Map();
    this.unmatched = new Map();
    for (const role of ['plan', 'output', 'work_orders', 'ncrs', 'routings']) {
      const tb = this.t(role);
      if (!tb || !tb.has('part_number')) continue;
      for (const r of tb.rows) {
        const raw = r.get('part_number');
        const [canon, cls, rule] = this.ladder.match(raw);
        r.set('_part', canon !== null ? canon : raw);
        r.set('_class', cls);
        r.set('_provisional', [2, 3, 5].includes(cls));
        if ([2, 3, 5, 'approved'].includes(cls)) {
          const e = setdefault(this.norm_log, kl(tb.name, raw), M([
            ['source', tb.name], ['verbatim', raw], ['canonical', canon], ['class', cls], ['rule', rule],
            ['state', cls === 'approved' ? 'одобрено' : 'предложено, ждёт «да»'], ['rows', 0]]));
          e.set('rows', e.get('rows') + 1);
        } else if (cls === 1 && ['plan', 'output'].includes(role)) {
          const e = setdefault(this.unmatched, kl(tb.name, raw), M([
            ['source', tb.name], ['verbatim', raw], ['why', rule], ['rows', 0]]));
          e.set('rows', e.get('rows') + 1);
        }
      }
    }
    this.model.set('normalizations', [...this.norm_log.values()]);
  }

  /** Как показывать позицию человеку: артикул, если он есть, иначе код. */
  display(part) {
    const r = ili(g(this.items, part), new Map());
    return ili(g(r, 'article'), part);
  }

  // -- свежесть и покрытие (pc:707–855)
  freshness() {
    const cov = new Map();
    const unread = new Map();
    this.future = [];
    const [dclock] = this.clock('downtime');
    const COL = M([['plan', 'plan_date'], ['output', 'production_day'], ['downtime', 'started_at']]);
    for (const role of this.T.keys()) {
      const tb = this.t(role);
      const col = g(COL, role);
      if (!col || !tb.has(col)) continue;
      const days = [];
      for (const r of tb.rows) {
        const v = g(r, col, '');
        if (role === 'downtime') {
          const [ts] = parse_ts(v, dclock);
          if (ts === null) {
            if (T(v)) setdefault(unread, role, []).push(v);
            continue;
          }
          if (+ts > +this.run_time) {
            this.future.push(M([['source', tb.name], ['value', v], ['ref', tb.ref(r)], ['role', role],
              ['shown', fmt_ts(ts.astimezone(this.tz))]]));
            continue;
          }
          days.push(this.prod_day(ts));
        } else {
          const d = parse_date(v);
          if (d === null) {
            if (T(v)) setdefault(unread, role, []).push(v);
            continue;
          }
          if (role === 'output' && +d > +this.run_pday) {   // выпуск суток, которые ещё не начались
            this.future.push(M([['source', tb.name], ['value', v], ['ref', tb.ref(r)], ['role', role], ['shown', fmt_day(d)]]));
            continue;
          }
          days.push(d);
        }
      }
      if (days.length) {
        cov.set(role, M([['file', tb.name], ['first', minBy(days, (x) => +x).isoformat()],
          ['last', maxBy(days, (x) => +x).isoformat()], ['rows', tb.rows.length]]));
      }
    }
    // когда сформирована каждая выгрузка: манифест, иначе время файла
    const formed = new Map();
    const man = this.t('manifest');
    if (man) {
      for (const r of man.rows) {
        const [ts] = parse_ts(g(r, 'formed', ''), this.tz);
        if (ts) formed.set(str.strip(r.get('file')), [ts, 'манифест выгрузок']);
      }
    }
    const sources = [];
    const run_day = this.run_time.date();
    for (const [role, tb] of this.T) {
      if (role === 'manifest') continue;
      const fname = T(tb.file) ? tb.file : ospath.basename(tb.path);
      let [ts, basis] = g(formed, fname, [null, null]);
      if (ts === null) {
        ts = dt.PyDateTime.fromtimestamp(ospath.getmtime(tb.path), this.tz);
        basis = 'время файла';
      }
      const untrusted = this.future.some((f) => f.get('role') === role);
      const future_ts = +ts > +this.run_time;
      const age = untrusted || future_ts ? null : run_day.sub(ts.astimezone(this.tz).date()).days;
      const limit = g(E.STALE_DAYS, role, E.STALE_OTHER);
      sources.push(M([
        ['role', role], ['name', ROLE_NAMES.get(role)], ['file', tb.name], ['formed', ts.isoformat()],
        ['formed_basis', basis], ['age_days', age], ['stale', age !== null && age > limit],
        ['stale_limit_days', limit], ['untrusted', untrusted || future_ts],
        ['coverage', g(cov, role)], ['encoding', tb.enc]]));
    }
    // какие сутки (pc:797–810): заданы → берём; иначе последние, покрытые тремя выгрузками; никогда «сегодня»
    const iso = (s) => dt.PyDate.fromisoformat(s);
    const minD = (a, b) => (+a <= +b ? a : b);
    const newest = ['output', 'downtime'].filter((r) => cov.has(r)).map((r) => minD(iso(cov.get(r).get('last')), run_day));
    const newest_day = newest.length ? maxBy(newest, (x) => +x)
      : (cov.has('plan') ? minD(iso(cov.get('plan').get('last')), run_day) : null);
    let day;
    if (T(this.requested)) {
      day = parse_date(this.requested);
      if (!day) throw new Refusal(11, 'USAGE', work('Сутки задаются датой ГГГГ-ММ-ДД: day=2026-12-03.'));
      if (+day > +this.run_pday) {
        throw new Refusal(10, 'FUTUREDAY', say(pct('Сутки %s ещё не наступили — отчёт за них не строю: всё, что в '
          + 'выгрузках за эти сутки, — из будущего. Назовите прошедшие сутки.', [fmt_day(day)])));
      }
      this.day_source = 'заданы';
    } else {
      const ends = NEED.filter((r) => cov.has(r)).map((r) => iso(cov.get(r).get('last')));
      day = ends.length === NEED.length ? minBy(ends, (x) => +x) : newest_day;
      this.day_source = ends.length === NEED.length ? 'последние сутки, покрытые выгрузками плана, выпуска и простоев'
        : 'новейшие сутки выпуска или простоев (не все три выгрузки есть)';
    }
    if (day === null) {
      throw new Refusal(10, 'NODATA', say('В папке выгрузок нет ни плана, ни выпуска, ни простоев с читаемыми '
        + 'датами — отчёт не из чего строить. Ничего не посчитано.'));
    }
    this.day = day;
    const sday = day.isoformat();
    const gaps = [];
    for (const r of NEED) if (!this.T.has(r)) gaps.push(pct('не пришла выгрузка «%s»', [ROLE_NAMES.get(r)]));
    for (const r of NEED) {
      const c = cov.get(r);
      if (c && !(c.get('first') <= sday && sday <= c.get('last'))) {
        gaps.push(pct('выгрузка «%s» не покрывает %s (в ней %s — %s)', [ROLE_NAMES.get(r), fmt_day(day),
          fmt_day(c.get('first')), fmt_day(c.get('last'))]));
      }
    }
    for (const r of NEED) {
      if (T(g(unread, r))) {
        gaps.push(pct('в выгрузке «%s» даты не читаются в %d строк (первая: «%s»)', [ROLE_NAMES.get(r),
          unread.get(r).length, unread.get(r)[0]]));
      } else if (this.t(r) && this.t(r).rows.length && !cov.has(r)) {
        gaps.push(pct('в выгрузке «%s» нет колонки даты — строки не отнести к суткам', [ROLE_NAMES.get(r)]));
      }
    }
    this.cov = cov;
    const landed = sources.filter((s) => NEED.includes(s.get('role')) && !s.get('untrusted'))
      .map((s) => dt.PyDateTime.fromisoformat(s.get('formed')));
    const as_of = landed.length ? maxBy(landed, (x) => +x) : null;
    const age = newest_day ? run_day.sub(newest_day).days : null;
    this.model.set('freshness', M([
      ['production_day', sday], ['day_source', this.day_source],
      ['newest_production_day', newest_day ? newest_day.isoformat() : null], ['days_old', age],
      ['data_as_of', as_of ? as_of.isoformat() : null], ['gaps', gaps], ['sources', sources],
      ['future_timestamps', this.future], ['data_complete', !gaps.length]]));
  }

  /** Строка свежести — первым, что видит человек (только безопасность выше). */
  headline() {
    const fr = this.model.get('freshness');
    const F = this.F;
    const parts = [];   // [вид, номер строки таблицы чисел или выгрузка] — по порядку важности
    fr.get('gaps').filter((x) => x.startsWith('не пришла')).forEach((x, i) => {
      F.text(pct('fresh.missing.%d', [i]), 'Не пришла выгрузка', upper1(x));
      parts.push(['missing', pct('fresh.missing.%d', [i])]);
    });
    for (const s of fr.get('sources')) {
      if (s.get('untrusted')) {
        const mine = this.future.filter((f) => f.get('role') === s.get('role'));
        const last = mine.length ? maxBy(mine, (f) => f.get('value')).get('shown')
          : fmt_ts(parse_ts(s.get('formed'), this.tz)[0]);
        const fid = 'fresh.untrusted.' + s.get('role');
        F.text(fid, 'Источник не доверен: ' + s.get('name'), pct('В выгрузке «%s» %s из будущего (до %s): эти строки в '
          + 'счёт не вошли, возраст выгрузки не называем', [s.get('name'), s.get('role') === 'output' ? 'сутки' : 'время', last]));
        parts.push(['untrusted', fid]);
      }
    }
    for (const s of fr.get('sources')) {
      if (s.get('stale')) {
        F.add('fresh.age.' + s.get('role'), pct('Возраст выгрузки «%s», дней', [s.get('name')]), s.get('age_days'),
          s.get('file'), pct('сегодня − дата формирования (%s)', [s.get('formed_basis')]), '', 'дн.');
        parts.push(['stale', s.get('role')]);
      }
    }
    if (fr.get('days_old') !== null && fr.get('days_old') > 1) parts.push(['old', null]);
    fr.get('gaps').filter((x) => !x.startsWith('не пришла')).forEach((x, i) => {
      F.text(pct('fresh.gap.%d', [i]), 'Пробел данных', upper1(x));
      parts.push(['gap', pct('fresh.gap.%d', [i])]);
    });
    F.add('fresh.days_old', 'Дней от новейших суток в выгрузках до сегодня', fr.get('days_old'),
      'выгрузки выпуска и простоев', 'сегодня − новейшие сутки');
    F.add('fresh.future', 'Строк из будущего', this.future.length, 'выгрузки выпуска и простоев',
      'начало простоя позже текущего времени; сутки выпуска позже сегодняшних');
    fr.set('headline', parts);
  }

  // -- выпуск (pc:857–999)
  output() {
    const out = this.t('output'), wos = this.t('work_orders');
    this.WO = new Map();
    if (wos) for (const r of wos.rows) this.WO.set(r.get('production_wo'), r);
    this.out_rows = []; this.problems = []; this.dups = []; this.unit_conflicts = new Map();
    if (!out) return;
    const grain = new Map();
    for (const r of out.rows) {
      const part = ili(g(r, '_part'), g(r, 'part_number'));
      const good = parse_num(g(r, 'qty_good'));
      const scrap = out.has('qty_scrap') ? parse_num(I(r, 'qty_scrap')) : null;
      const unit = out.has('uom') ? norm_unit(g(r, 'uom')) : null;
      const iu = norm_unit(G(ili(g(this.items, part), new Map()), 'uom')) || null;
      const d = parse_date(g(r, 'production_day', ''));
      if (d && +d > +this.run_pday) continue;     // сутки ещё не начались: строка не доверена (названа в свежести)
      const rec = M([
        ['ref', out.ref(r)], ['work_order', I(r, 'production_wo')], ['part', part],
        ['part_verbatim', g(r, 'part_number')], ['class', g(r, '_class')],
        ['provisional', g(r, '_provisional', false)], ['good', good], ['scrap', scrap],
        ['scrap_recorded', scrap !== null],
        ['rework', out.has('qty_rework') ? parse_num(g(r, 'qty_rework')) : null],
        ['unit', unit], ['item_unit', iu], ['unit_conflict', !!(T(unit) && T(iu) && unit !== iu)],
        ['shift', valid_hm(g(r, 'shift')) ? norm_hm(r.get('shift')) : g(r, 'shift')],
        ['day', d ? d.isoformat() : null], ['lot', ili(g(r, 'lot_number'), null)],
        ['asset', ili(g(r, 'asset_id'), null)], ['in_erp', this.WO.has(I(r, 'production_wo'))],
        ['held_out', good !== null ? null : 'unreadable']]);
      // количество меньше нуля — не данные выпуска, а, похоже, сторно: строка вне итогов, OEE и рублей
      const neg = E.QTY_WORDS.filter(([k]) => rec.get(k) !== null && rec.get(k) < 0)
        .map(([k, w]) => pct('%s %s', [w, fmt_num(intish(rec.get(k)))]));
      if (neg.length) {
        rec.set('held_out', ili(rec.get('held_out'), 'negative'));
        this.problems.push(M([
          ['class', 'negative'], ['name', 'количество меньше нуля'], ['key', rec.get('work_order')],
          ['what', pct('%s (%s, сутки %s, смена %s): %s — меньше нуля, похоже на сторно; строка не взята ни в '
            + 'итоги, ни в OEE, ни в рубли, пока не скажут, что значит минус', [rec.get('work_order'),
            rec.get('part_verbatim'), fmt_day(rec.get('day')), rec.get('shift'), neg.join(', ')])]]));
      }
      this.out_rows.push(rec);
      const k = kl(rec.get('work_order'), rec.get('shift'), rec.get('day'));
      setdefault(grain, k, []).push(rec);
    }
    for (const [k, rs] of grain) {   // класс 8 на зерне «заказ, смена, сутки»
      if (rs.length <= 1) continue;
      const [wo, sh, d] = JSON.parse(k);
      for (const x of rs) x.set('held_out', 'duplicate key');
      const allrows = this.out_rows.filter((x) => x.get('work_order') === wo);
      const n = this.dups.length;
      this.dups.push(M([['work_order', wo], ['shift', sh], ['day', d]]));
      const vals = rs.map((x) => fmt_num(x.get('good'))).join(' / ');
      this.F.add(pct('dup.%d.values', [n]), 'Годные в спорных строках ' + wo,
        rs.map((x) => strVse(intish(x.get('good')))).join(' / '), out.name,
        'заказ, смена и сутки совпадают; ни одна не выбрана и не сложена');
      this.problems.push(M([
        ['class', 8], ['name', 'дубль ключа'], ['key', wo],
        ['what', pct('%s: строк у заказа %d, на %s смене %s спорных %d (годные %s); ни одна не взята в '
          + 'итоги, пока не скажут, какая верна', [wo, allrows.length, fmt_day(d), sh, rs.length, vals])]]));
    }
    if (wos) {
      for (const x of this.out_rows) {
        if (!x.get('in_erp')) {
          x.set('held_out', ili(x.get('held_out'), 'orphan'));
          this.problems.push(M([
            ['class', 1], ['name', 'сирота'], ['key', x.get('work_order')],
            ['what', pct('%s в выпуске MES (%s, сутки %s, смена %s) — заказа нет в выгрузке 1С', [
              x.get('work_order'), x.get('part_verbatim'), fmt_day(x.get('day')), x.get('shift')])]]));
        }
      }
    }
    const units = new Map();
    for (const x of this.out_rows) if (x.get('unit_conflict')) setdefault(units, x.get('part'), new Set()).add(x.get('unit'));
    for (const [part, us] of units) {
      const iu = this.out_rows.find((x) => x.get('part') === part).get('item_unit');
      const su = [...us].sort(strCmp);
      this.unit_conflicts.set(part, M([['export_units', su], ['item_unit', iu]]));
      this.problems.push(M([
        ['class', 'units'], ['name', 'разные единицы'], ['key', this.display(part)],
        ['what', pct('%s: в выпуске MES — %s, в справочнике 1С — %s; коэффициента пересчёта нет — ни '
          + 'отклонения, ни рублей', [this.display(part), su.join('/'), iu])]]));
    }
  }

  /** Сутки без обычной смены — неполные сутки (pc:2114). */
  shift_coverage() {
    const by_day = new Map();
    for (const x of this.out_rows) {
      if (x.get('day') && valid_hm(x.get('shift'))) setdefault(by_day, x.get('day'), new Set()).add(x.get('shift'));
    }
    this.partial = new Map();
    let usual;
    if (T(G(this.s, 'shifts'))) usual = [...C.pobhod(this.s.get('shifts'))];
    else if (by_day.size >= 3) {
      const counts = new Map();
      for (const v of by_day.values()) for (const sh of v) counts.set(sh, (counts.get(sh) || 0) + 1);
      usual = [...counts].filter(([, c]) => c * 2 > by_day.size).map(([sh]) => sh).sort((a, b) => hm(a) - hm(b));
    } else usual = [];
    for (const [d, have] of by_day) {
      if (have.size && usual.some((sh) => !have.has(sh))) {
        this.partial.set(d, pct('в выгрузке выпуска за %s есть только смена %s; обычные смены — %s', [
          fmt_day(d), [...have].sort((a, b) => hm(a) - hm(b)).join(', '), usual.join(', ')]));
      }
    }
    const gap = g(this.partial, this.day.isoformat());
    if (gap) {
      this.model.get('freshness').get('gaps').push(gap);
      this.model.get('freshness').set('data_complete', false);
    }
  }

  // -- простои (pc:1001–1031)
  downtime() {
    const dtb = this.t('downtime');
    this.events = [];
    if (!dtb) return;
    const [dclock] = this.clock('downtime');
    const ppr = new Set(C.pobhod(ili(G(this.profile, 'ppr_codes'), [])).map((c) => str.upper(c)));
    const uncoded = new Set(C.pobhod(ili(G(this.profile, 'uncoded_codes'), [])).map((c) => str.lower(c)));
    const seen = new Map();
    for (const r of dtb.rows) {
      let [s] = parse_ts(g(r, 'started_at', ''), dclock);
      let [e] = dtb.has('ended_at') ? parse_ts(g(r, 'ended_at', ''), dclock) : [null, false];
      s = s ? s.astimezone(this.tz) : null;
      e = e ? e.astimezone(this.tz) : null;
      const stated = dtb.has('minutes') ? parse_num(g(r, 'minutes')) : null;
      const code = str.strip(ili(g(r, 'reason_code'), ''));
      const flags = [];
      let minutes = null;
      if (s === null) flags.push('no_start');
      else if (+s > +this.run_time) flags.push('future');
      else if (stated !== null && stated < 0) flags.push('negative');    // минуты меньше нуля — вне сумм и рублей
      else if (e === null && !T(stated)) flags.push('ongoing');
      else if (e === null) minutes = stated;
      else {
        const span = e.sub(s).total_seconds() / 60.0;
        if (span < 0) flags.push('end_before_start');
        else if (stated !== null && Math.abs(stated - span) > 1) flags.push('duration_mismatch');
        else minutes = stated !== null ? stated : span;
      }
      const ev = M([
        ['ref', dtb.ref(r)], ['asset', g(r, 'asset_id', '')], ['start', s], ['end', e],
        ['start_local', s ? fmt_ts(s) : null], ['end_local', e ? fmt_ts(e) : null],
        ['day', s && !flags.includes('future') ? this.prod_day(s).isoformat() : null],
        ['shift', s ? this.shift_of(s) : null], ['stated_minutes', stated], ['minutes', minutes],
        ['flags', flags], ['code', code || '(пусто)'], ['uncoded', code === '' || uncoded.has(str.lower(code))],
        ['planned_stop', ppr.has(str.upper(code))], ['text', g(r, 'comment', '')], ['excluded', null],
        ['source', 'mes_export'], ['diagnosis', null]]);
      if (flags.includes('future')) ev.set('excluded', 'время из будущего');
      const key = kl(ev.get('asset'), s ? s.isoformat() : ev.get('ref'));
      const same = g(seen, key);
      if (same !== null && s !== null) {
        const ident = eqDt(same.get('end'), e) && C.ravno(same.get('stated_minutes'), stated) && same.get('code') === ev.get('code');
        ev.set('excluded', ident ? 'повтор строки' : 'дубль с разными минутами');
        if (!ident && !same.get('flags').includes('duplicate_conflict')) {
          same.get('flags').push('duplicate_conflict');
          same.set('minutes', null);
        }
        this.problems.push(M([
          ['class', 'dup_downtime'], ['name', 'повтор строки простоя'], ['key', ev.get('asset')],
          ['what', pct('%s, начало %s: строка простоя повторена (%s и %s)%s', [ev.get('asset'), ev.get('start_local'),
            same.get('ref'), ev.get('ref'), ident ? '; одинаковые — учтена один раз'
              : '; минуты разные — минуты события не доверены, событие учтено один раз'])]]));
      } else {
        seen.set(key, ev);
      }
      this.events.push(ev);
    }
  }

  /** События, которые считаются: не исключённые, не плановые остановки. */
  live(evs) {
    return evs.filter((e) => !T(e.get('excluded')) && !e.get('planned_stop'));
  }

  // -- записи поломок (pc:1638–1688; договор downtime-record)
  fold_breakdowns() {
    const blocked = [], flagged = [], matched = [], rejected = [], own = [], assessed = new Set();
    const recs = [];
    const folder = this.breakdowns;
    if (T(folder) && ospath.isdir(folder)) {
      for (const fn of os_(() => fs.readdirSync(folder), folder).sort(strCmp)) {
        if (!str.lower(fn).endsWith('.json')) continue;
        let d;
        try {
          d = C.loads_py(C.chitat_tekst(ospath.join(folder, fn), true));
        } catch (e) {
          if (!C.lovim(e, ['OSError', 'ValueError'])) throw e;
          rejected.push(M([['file', fn], ['why', 'файл не читается как JSON']]));
          continue;
        }
        (Array.isArray(d) ? d : [d]).forEach((rec, i) => {
          if (rec instanceof Map) recs.push([Array.isArray(d) ? pct('%s#%d', [fn, i + 1]) : fn, rec]);
        });
      }
    }
    const required = ['site', 'asset_id', 'asset_id_verbatim', 'source_system', 'source_ref', 'diagnosis_state',
      'technician_step'];
    const superseded = [];
    for (const [fn, rec] of recs) {
      if (T(rec.get('site')) && !C.ravno(rec.get('site'), this.site)) continue;
      if (C.ravno(g(rec, 'diagnosis_state'), 'superseded')) {   // заменена новым разбором той же остановки — не учитывается
        superseded.push(M([['file', fn], ['asset', g(rec, 'asset_id')], ['superseded_by', g(rec, 'superseded_by')]]));
        continue;
      }
      const [s, had_zone] = parse_ts(ili(g(rec, 'started_at'), ''), this.tz);
      const [e] = parse_ts(ili(g(rec, 'ended_at'), ''), this.tz);
      const pday = parse_date(ili(g(rec, 'production_day'), ''));
      const sf = g(rec, 'safety_flagged');
      const item = M([
        ['file', fn], ['asset', g(rec, 'asset_id')], ['start', s ? fmt_ts(s) : null],
        ['started_at', g(rec, 'started_at')],
        ['reason_code', g(rec, 'reason_code')], ['leading_cause', g(rec, 'leading_cause')],
        ['diagnosis_state', g(rec, 'diagnosis_state')], ['technician_step', g(rec, 'technician_step')],
        ['safety_flagged', typeof sf === 'boolean' ? sf : null], ['safety_reason', g(rec, 'safety_reason')]]);
      if (typeof sf !== 'boolean') {
        item.set('why', 'нет отметки о безопасности — безопасность неизвестна');
        blocked.push(item);
        continue;
      }
      const miss = required.filter((k) => !T(g(rec, k)));
      if (s === null || !had_zone) miss.push('started_at с поясом');
      if (pday === null) miss.push('production_day');
      if (miss.length) {
        item.set('why', 'не хватает: ' + miss.join(', '));
        rejected.push(item);
        if (sf) flagged.push(item);   // отметка прочитана до проверки полей: отклонённая запись с угрозой — всё равно угроза
        continue;
      }
      assessed.add(strVse(g(rec, 'asset_id')));
      if (sf) flagged.push(item);
      const stated = parse_num(g(rec, 'duration_minutes'));
      const span = e ? e.sub(s).total_seconds() / 60 : null;
      let rflags;
      if (e === null) rflags = ['ongoing'];
      else if (span < 0) rflags = ['end_before_start'];
      else if (stated !== null && stated < 0) rflags = ['negative'];
      else if (stated === null || Math.abs(stated - span) > 1) rflags = ['duration_mismatch'];
      else rflags = [];
      const mins = rflags.length ? null : stated;
      const sh = this.shift_of(s);
      const cand = this.events.filter((m) => m.get('source') === 'mes_export' && !T(m.get('excluded')) && m.get('start')
        && C.ravno(m.get('asset'), g(rec, 'asset_id')) && m.get('day') === pday.isoformat() && C.ravno(m.get('shift'), sh));
      if (cand.length) {   // та же остановка в выгрузке MES — учитывается один раз
        const m = minBy(cand, (x) => Math.abs(x.get('start').sub(s).total_seconds()));
        m.set('diagnosis', item);
        item.set('matched_mes_row', m.get('start_local'));
        item.set('mes_ref', m.get('ref'));
        if (e === null && m.get('end') !== null) {
          // запись поломки: станок стоит; MES: остановка закончена — расхождение называется, а не выбирается молча
          m.set('record_down', true);
          item.set('mes_end', m.get('end_local'));
        }
        matched.push(item);
        continue;
      }
      const s_loc = s.astimezone(this.tz);
      const unc = new Set(C.pobhod(ili(G(this.profile, 'uncoded_codes'), [])).map((c) => str.lower(c)));
      this.events.push(M([
        ['ref', 'поломки/' + fn], ['asset', g(rec, 'asset_id')], ['start', s_loc],
        ['end', e ? e.astimezone(this.tz) : null], ['start_local', fmt_ts(s_loc)],
        ['end_local', e ? fmt_ts(e.astimezone(this.tz)) : null], ['day', pday.isoformat()], ['shift', sh],
        ['stated_minutes', stated], ['minutes', mins], ['flags', rflags],
        ['code', ili(g(rec, 'reason_code'), '(пусто)')],
        ['uncoded', !T(g(rec, 'reason_code')) || unc.has(str.lower(strVse(rec.get('reason_code'))))],
        ['planned_stop', false], ['text', ili(g(rec, 'reason_text'), '')], ['excluded', null],
        ['source', 'breakdown_diagnosis'], ['diagnosis', item]]));
      own.push(item);
    }
    this.model.set('breakdowns', M([
      ['folder', T(folder) ? folder.split(require('path').sep).join('/') : null], ['records', recs.length],
      ['blocked_safety_unknown', blocked], ['safety_flagged', flagged], ['matched_to_mes_row', matched],
      ['own_rows', own], ['rejected', rejected], ['superseded', superseded],
      ['assets_with_record', [...assessed].sort(strCmp)]]));
  }

  /** Станок → последняя учтённая запись поломки с причиной (сопоставленная с MES или своей строкой). */
  record_causes() {
    const b = this.model.get('breakdowns');
    const best = new Map();
    for (const it of [...b.get('matched_to_mes_row'), ...b.get('own_rows')]) {
      if (!T(it.get('leading_cause'))) continue;
      const [s] = parse_ts(ili(it.get('started_at'), ''), this.tz);
      const was = g(best, it.get('asset'));
      if (was === null || (s && was[0] && +s > +was[0])) best.set(it.get('asset'), [s, it]);
    }
    return new Map([...best].map(([a, v]) => [a, v[1]]));
  }

  // -- рейтинги (pc:1055–1145)
  rank_events(evs, label, period) {
    const pool = this.live(evs);
    const trusted = pool.filter((e) => e.get('minutes') !== null);
    const agg = (key, rows_in) => {
      const grp = new Map();
      for (const e of rows_in) {
        const a = setdefault(grp, key(e), M([['key', key(e)], ['events', 0], ['minutes', 0.0], ['ongoing', 0], ['held_out', 0]]));
        a.set('events', a.get('events') + 1);
        if (e.get('flags').includes('ongoing')) a.set('ongoing', a.get('ongoing') + 1);
        else if (e.get('minutes') === null) a.set('held_out', a.get('held_out') + 1);
        else a.set('minutes', a.get('minutes') + e.get('minutes'));
      }
      const rows = [...grp.values()];
      for (const a of rows) a.set('minutes', intish(pyRound(a.get('minutes'), 2)));
      const mn = (a) => N(a.get('minutes'));
      const sk = (a) => strVse(a.get('key'));
      const by_min = rows.slice().sort((x, y) => mn(y) - mn(x) || y.get('events') - x.get('events') || strCmp(sk(x), sk(y)));
      const by_ev = rows.slice().sort((x, y) => y.get('events') - x.get('events') || mn(y) - mn(x) || strCmp(sk(x), sk(y)));
      const rm = new Map(by_min.map((a, i) => [a.get('key'), comp_rank(by_min, mn)[i]]));
      const re_ = new Map(by_ev.map((a, i) => [a.get('key'), comp_rank(by_ev, (x) => x.get('events'))[i]]));
      for (const a of rows) {
        a.set('rank_minutes', rm.get(a.get('key')));
        a.set('rank_events', re_.get(a.get('key')));
      }
      return [by_min, by_ev];
    };
    const [assets_m, assets_e] = agg((e) => e.get('asset'), pool);
    const [codes_m, codes_e] = agg((e) => e.get('code'), pool.filter((e) => !e.get('uncoded')));
    const other = pool.filter((e) => e.get('uncoded'));
    const out = M([
      ['label', label], ['events', pool.length], ['minutes', intish(pyRound(sum(trusted.map((e) => e.get('minutes'))), 2))],
      ['ongoing', pool.filter((e) => e.get('flags').includes('ongoing')).length],
      ['held_out', pool.filter((e) => e.get('minutes') === null && !e.get('flags').includes('ongoing'))
        .map((e) => M([['asset', e.get('asset')], ['start', e.get('start_local')], ['flags', e.get('flags')]]))],
      ['uncoded_events', other.length],
      ['uncoded_minutes', intish(pyRound(sum(other.filter((e) => e.get('minutes') !== null).map((e) => e.get('minutes'))), 2))],
      ['by_asset', assets_m], ['by_asset_events', assets_e], ['by_code', codes_m], ['by_code_events', codes_e]]);
    const f = this.F, p = 'dt.' + label;
    const ev = out.get('events'), om = N(out.get('minutes')), ue = out.get('uncoded_events'), um = N(out.get('uncoded_minutes'));
    f.add(p + '.events', pct('События простоя [%s]', [period]), ev, 'выгрузка простоев', period, label);
    f.add(p + '.minutes', pct('Минуты простоя, только доверенные [%s]', [period]), out.get('minutes'), 'выгрузка простоев',
      period + '; без идущих, «конец раньше начала», «минуты не сходятся» и ППР', label, 'мин');
    f.add(p + '.ongoing', pct('Идущие простои, длина неизвестна [%s]', [period]), out.get('ongoing'), 'выгрузка простоев',
      period, label);
    f.add(p + '.held', pct('События с недоверенными минутами [%s]', [period]), out.get('held_out').length,
      'выгрузка простоев', period, label);
    f.add(p + '.uncoded_events', pct('События с причиной «прочее» или пустой [%s]', [period]), ue,
      'выгрузка простоев', period, label);
    f.add(p + '.uncoded_minutes', pct('Минуты с причиной «прочее» или пустой [%s]', [period]), out.get('uncoded_minutes'),
      'выгрузка простоев', period, label, 'мин');
    f.add(p + '.uncoded_share', pct('Доля событий «прочее» [%s]', [period]), ev ? rf(ue / ev, 4) : null,
      'выгрузка простоев', 'прочее / все события', label, 'доля');
    f.add(p + '.uncoded_min_share', pct('Доля минут «прочее» [%s]', [period]), om ? rf(um / om, 4) : null,
      'выгрузка простоев', 'прочее / доверенные минуты; не вычисляется без минут', label, 'доля');
    for (const [kind, rows] of [['asset', assets_m], ['code', codes_m]]) {
      for (const a of rows) {
        for (const fld of ['events', 'minutes', 'ongoing', 'held_out', 'rank_minutes', 'rank_events']) {
          f.add(pct('%s.%s.%s.%s', [p, kind, a.get('key'), fld]), pct('%s %s, %s [%s]', [
            kind === 'asset' ? 'Станок' : 'Причина', a.get('key'), fld, period]), a.get(fld),
          'выгрузка простоев', period, label);
        }
      }
    }
    this.check(sum(assets_m.map((a) => a.get('events'))) === ev, label + ': события станков = итог');
    this.check(Math.abs(sum(assets_m.map((a) => a.get('minutes'))) - om) < 1e-6, label + ': минуты станков = итог');
    this.check(sum(codes_m.map((a) => a.get('events'))) + ue === ev, label + ': с причиной + без причины = итог');
    return out;
  }

  // -- сутки (pc:1146–1395)
  days() {
    const plan = this.t('plan'), rout = this.t('routings');
    this.plan_rows = [];
    if (plan) {
      for (const r of plan.rows) {
        const d = parse_date(g(r, 'plan_date', ''));
        this.plan_rows.push(M([
          ['part', ili(g(r, '_part'), I(r, 'part_number'))], ['part_verbatim', I(r, 'part_number')],
          ['provisional', g(r, '_provisional', false)], ['qty', parse_num(g(r, 'qty'))],
          ['day', d ? d.isoformat() : null], ['asset', ili(g(r, 'asset_id'), null)],
          ['work_center', ili(g(r, 'work_center'), null)],
          ['planned_hours', plan.has('planned_hours') ? parse_num(g(r, 'planned_hours')) : null]]));
      }
    }
    this.ideal = new Map();
    if (rout) {
      const [col, factor] = rout.has('run_min') ? ['run_min', 1.0] : (rout.has('run_hours') ? ['run_hours', 60.0] : [null, null]);
      if (col) {
        for (const r of rout.rows) {
          const v = parse_num(g(r, col));
          if (v !== null) {
            const k = kl(ili(g(r, '_part'), I(r, 'part_number')), ili(g(r, 'work_center'), null));
            this.ideal.set(k, g(this.ideal, k, 0.0) + v * factor);
          }
        }
      }
    }
    this.asset_wc = new Map();
    if (this.t('assets')) {
      for (const r of this.t('assets').rows) if (T(g(r, 'work_center'))) this.asset_wc.set(r.get('asset_id'), r.get('work_center'));
    }
    const [rate, rs, rn] = P.resolve_rate(this.profile, this.run_time.date());
    this.rate = nul(rate) ? null : N(rate); this.rate_source = rs; this.rate_note = rn;
    const vse = new Set();
    for (const x of [...this.out_rows, ...this.plan_rows, ...this.events]) if (T(x.get('day'))) vse.add(x.get('day'));
    this.perday = new Map([...vse].sort(strCmp).map((d) => [d, this.one_day(d)]));
  }

  /** Остановки, по которым станок стоит к концу суток d (правило — в compute.py). */
  standing(d) {
    const live = this.live(this.events).filter((e) => T(e.get('day')) && e.get('start'));
    const out = [];
    for (const e of live) {
      if (e.get('day') > d || !(e.get('flags').includes('ongoing') || T(e.get('record_down')))) continue;
      if (e.get('day') < d && live.some((x) => x.get('asset') === e.get('asset') && +x.get('start') > +e.get('start')
          && x.get('day') <= d)) continue;
      out.push(e);
    }
    return out;
  }

  /** Остановки, начатые раньше суток d и не закончившиеся: станок стоит и в сутки d. */
  carried_open(d) {
    const live = this.live(this.events).filter((e) => T(e.get('day')) && e.get('start'));
    const out = [];
    for (const e of live) {
      if (!e.get('flags').includes('ongoing') || e.get('day') >= d) continue;
      if (!live.some((x) => x.get('asset') === e.get('asset') && +x.get('start') > +e.get('start') && x.get('day') <= d)) out.push(e);
    }
    return out;
  }

  covers(role, day) {
    const c = g(this.cov, role);
    return !!(c && c.get('first') <= day && day <= c.get('last')) && this.T.has(role);
  }

  one_day(d) {
    const outs = this.out_rows.filter((x) => x.get('day') === d);
    const plans = this.plan_rows.filter((x) => x.get('day') === d);
    const evs_all = this.events.filter((e) => e.get('day') === d && !T(e.get('excluded')));
    const evs = this.live(evs_all);
    const has_dt = this.covers('downtime', d);      // выгрузки нет или она не покрывает сутки — простоев не видно, не 0
    const has_out = this.covers('output', d);
    const carried = this.carried_open(d);
    const parts = new Map();
    const nova = (part) => M([['part', part], ['display', this.display(part)], ['planned', null], ['good', null],
      ['rows_counted', 0], ['plan_spellings', new Set()], ['mes_spellings', new Set()], ['units', new Set()],
      ['provisional', false], ['held_out_rows', []], ['status', null], ['variance', null], ['variance_pct', null]]);
    for (const x of plans) {
      const a = setdefault(parts, x.get('part'), nova(x.get('part')));
      a.set('planned', ili(a.get('planned'), 0) + ili(x.get('qty'), 0));
      a.get('plan_spellings').add(x.get('part_verbatim'));
      a.set('provisional', T(a.get('provisional')) || T(x.get('provisional')));
    }
    for (const x of plans) if (x.get('qty') === null) parts.get(x.get('part')).set('planned', null);   // нечитаемый план — не 0
    for (const x of outs) {
      const a = setdefault(parts, x.get('part'), nova(x.get('part')));
      a.get('mes_spellings').add(x.get('part_verbatim'));
      a.set('provisional', T(a.get('provisional')) || T(x.get('provisional')));
      a.get('units').add(x.get('unit'));
      if (T(x.get('held_out'))) {
        a.get('held_out_rows').push(M([['work_order', x.get('work_order')], ['good', intish(x.get('good'))],
          ['shift', x.get('shift')], ['why', x.get('held_out')]]));
        continue;
      }
      a.set('good', ili(a.get('good'), 0) + ili(x.get('good'), 0));
      a.set('rows_counted', a.get('rows_counted') + 1);
    }
    for (const [part, a] of parts) {
      const iu = norm_unit(G(ili(g(this.items, part), new Map()), 'uom')) || null;
      a.set('item_unit', iu);
      a.set('unit_conflict', [...a.get('units')].some((u) => T(u) && T(iu) && u !== iu));
      // дубль или минус в сутках — сравнения плана нет: без отложенной строки сумма позиции не та
      const dup_day = a.get('held_out_rows').some((h) => ['duplicate key', 'negative'].includes(h.get('why')));
      if (a.get('planned') !== null && a.get('held_out_rows').length && (a.get('rows_counted') === 0 || dup_day)) a.set('status', 'held out');
      else if (a.get('unit_conflict')) a.set('status', 'unit conflict');
      else if (a.get('planned') === null) a.set('status', 'no plan');
      else if (a.get('rows_counted') === 0) a.set('status', 'no output');
      else {
        a.set('status', 'comparable');
        a.set('variance', intish(a.get('good') - a.get('planned')));
        a.set('variance_pct', T(a.get('planned')) ? rf(100.0 * (a.get('good') - a.get('planned')) / a.get('planned'), 1) : null);
      }
      for (const k of ['plan_spellings', 'mes_spellings', 'units']) a.set(k, [...a.get(k)].filter((x) => T(x)).sort(strCmp));
      a.set('planned', a.get('planned') !== null ? intish(a.get('planned')) : null);
      a.set('good', a.get('good') !== null ? intish(a.get('good')) : null);
    }
    const planned_qty = new Map(), actual_qty = new Map();
    for (const [part, a] of parts) {
      if (a.get('planned') !== null && a.get('status') !== 'held out') {
        const k = ili(a.get('item_unit'), 'ед.');
        planned_qty.set(k, g(planned_qty, k, 0.0) + N(a.get('planned')));
      }
      for (const x of outs) {
        if (x.get('part') === part && !T(x.get('held_out'))) {
          const k = ili(ili(a.get('unit_conflict') ? x.get('unit') : a.get('item_unit'), x.get('unit')), 'ед.');
          actual_qty.set(k, g(actual_qty, k, 0.0) + ili(x.get('good'), 0));
        }
      }
    }
    // OEE по станкам (pc:1250–1318)
    const assets = new Map();
    for (const x of plans) {
      if (!T(x.get('asset'))) continue;
      const a = setdefault(assets, x.get('asset'), { planned_minutes: 0.0, work_center: x.get('work_center') });
      if (x.get('planned_hours') === null) a.planned_minutes = null;
      else if (a.planned_minutes !== null) a.planned_minutes += x.get('planned_hours') * 60;
    }
    const oee_rows = [], tech = new Map();
    for (const [asset, a] of assets) {
      const ev = [...evs.filter((e) => e.get('asset') === asset), ...carried.filter((e) => e.get('asset') === asset)];
      const ppr = evs_all.filter((e) => e.get('asset') === asset && e.get('planned_stop'));
      const ppr_open = ppr.some((e) => e.get('minutes') === null);     // ППР без окончания — плановое время неизвестно
      const ppr_min = sum(ppr.filter((e) => e.get('minutes') !== null).map((e) => e.get('minutes')));
      const mine = outs.filter((x) => x.get('asset') === asset);
      const held = ev.filter((e) => e.get('minutes') === null);
      const down = sum(ev.filter((e) => e.get('minutes') !== null).map((e) => e.get('minutes')));
      const pm = T(a.planned_minutes) ? a.planned_minutes - ppr_min : null;
      const row = M([['asset', asset], ['planned_minutes', T(a.planned_minutes) ? intish(a.planned_minutes) : null],
        ['planned_stop_minutes', ppr_open || !has_dt ? null : intish(ppr_min)],
        ['downtime_minutes', has_dt ? intish(down) : null],
        ['availability', null], ['performance', null], ['quality', null], ['oee', null], ['why_not', []]]);
      const why_not = row.get('why_not');
      let av = null, pf = null, q = null;
      if (!mine.length) why_not.push('нет выпуска по станку за сутки');
      if (!has_dt) {
        why_not.push(this.t('downtime') === null ? 'нет выгрузки простоев — доступность не считается'
          : 'выгрузка простоев не покрывает сутки — доступность не считается');
      } else if (a.planned_minutes === null) why_not.push('нет планового времени в плане');
      else if (ppr_open) why_not.push('плановая остановка (ППР) без окончания — плановое время неизвестно, доступность не считается');
      else if (pm === null || pm <= 0) why_not.push('плановые остановки (ППР) занимают всё плановое время');
      else if (held.length) {
        why_not.push(pct('минуты простоя не доверены или простой идёт (%s)', [held.map((e) => pct('%s: %s', [
          e.get('start_local'), e.get('flags').map((f) => g(E.FLAG_WORDS, f, f)).join(', ')])).join(', ')]));
      } else if (down > pm) {
        why_not.push(pct('простой за сутки (%s мин) больше планового времени (%s мин): остановка выходит за сутки', [
          fmt_num(intish(down)), fmt_num(intish(pm))]));
      } else av = pyRound((pm - down) / pm, 4);
      const counted = mine.filter((x) => !T(x.get('held_out')));
      if (mine.length && counted.length < mine.length) {
        why_not.push('строки выпуска отложены (повтор, нет заказа в 1С, количество не читается или меньше нуля)');
      }
      const vse_brak = counted.every((x) => x.get('scrap_recorded'));
      if (counted.length && vse_brak && counted.length === mine.length) {
        const gs = sum(counted.map((x) => ili(x.get('good'), 0)));
        const ss = sum(counted.map((x) => ili(x.get('scrap'), 0)));
        const rw = sum(counted.map((x) => ili(x.get('rework'), 0)));
        if (gs + ss + rw) q = pyRound(gs / (gs + ss + rw), 4);
      } else if (counted.length && !vse_brak) why_not.push('брак не записан (пусто — не ноль): качество не считается');
      if (av !== null && counted.length && counted.length === mine.length) {
        const wc = ili(g(this.asset_wc, asset), a.work_center);
        let ideal = 0.0, why = null;
        if (!vse_brak) why = 'брак не записан — сколько изделий сделано, неизвестно (пусто — не ноль)';
        for (const x of counted) {
          const k = kl(x.get('part'), wc);
          if (why) break;
          if (!this.ideal.has(k) || x.get('unit_conflict')) {
            why = !this.ideal.size ? 'нет выгрузки техпроцесса — нет нормы штучного времени'
              : 'нет нормы штучного времени для изделия на рабочем центре станка или разные единицы';
            break;
          }
          // тот же счёт, что у качества: годные + брак + доработка — всё, на что ушло время станка
          ideal += this.ideal.get(k) * (ili(x.get('good'), 0) + ili(x.get('scrap'), 0) + ili(x.get('rework'), 0));
        }
        const run = pm - down;
        if (!why && run > 0) pf = pyRound(ideal / run, 4);
        else if (why) why_not.push('производительность не считается: ' + why);
      }
      const oe = av !== null && pf !== null && q !== null ? pyRound(av * pf * q, 4) : null;
      row.set('availability', fl(av)); row.set('performance', fl(pf)); row.set('quality', fl(q)); row.set('oee', fl(oe));
      tech.set(row, { av, pf, q, run: av !== null ? pm - down : null, pm });
      oee_rows.push(row);
    }
    const reported = new Set(outs.map((x) => x.get('asset')));
    const av = oee_rows.filter((r) => tech.get(r).av !== null && reported.has(r.get('asset')));
    const site_av = av.length ? pyRound(sum(av.map((r) => tech.get(r).run)) / sum(av.map((r) => tech.get(r).pm)), 4) : null;
    const pf = oee_rows.filter((r) => tech.get(r).pf !== null);
    const site_pf = pf.length ? pyRound(sum(pf.map((r) => tech.get(r).pf * tech.get(r).run)) / sum(pf.map((r) => tech.get(r).run)), 4) : null;
    const qq = oee_rows.filter((r) => tech.get(r).q !== null);
    let site_q = null;
    if (qq.length) {
      let gs = 0.0, ts = 0.0;
      for (const r of qq) {
        for (const x of outs) {
          if (x.get('asset') === r.get('asset') && !T(x.get('held_out'))) {
            gs += ili(x.get('good'), 0);
            ts += ili(x.get('good'), 0) + ili(x.get('scrap'), 0) + ili(x.get('rework'), 0);
          }
        }
      }
      site_q = ts ? pyRound(gs / ts, 4) : null;
    }
    const spisok = (a) => a.map((r) => r.get('asset')).join('\u0000');
    const same = spisok(av) === spisok(pf) && spisok(pf) === spisok(qq);
    const tri = site_av !== null && site_pf !== null && site_q !== null;
    const site_oee = same && tri ? pyRound(site_av * site_pf * site_q, 4) : null;
    const excluded = oee_rows.filter((r) => r.get('why_not').length).map((r) => pct('%s (%s)', [r.get('asset'),
      r.get('why_not').join('; ')]));
    if (!same && tri) excluded.push('OEE площадки: составляющие посчитаны на разном оборудовании');
    return this.one_day_dengi(d, { outs, evs, evs_all, has_dt, has_out, carried, parts, planned_qty, actual_qty, oee_rows,
      site_av, site_pf, site_q, site_oee, excluded });
  }

  /** Брак и деньги суток (pc:1339–1380) и запись суток — вторая половина one_day у Python. */
  one_day_dengi(d, x0) {
    const { outs, evs, evs_all, has_dt, has_out, carried, parts, planned_qty, actual_qty, oee_rows, excluded } = x0;
    const scrap_parts = new Map();
    const unpriced = [], items = [];      // строки для человека и те же пункты по договору: {kind, item, why}
    const miss = (kind, item, why, first = false) => {
      const s = pct('%s: %s', [item, why]);
      const row = M([['kind', kind], ['item', item], ['why', why]]);
      if (first) { unpriced.unshift(s); items.unshift(row); } else { unpriced.push(s); items.push(row); }
    };
    const sv = new Map();   // брак позиции числом, пока не записан в модель
    for (const x of outs) {
      if (T(x.get('held_out'))) continue;
      const sp = setdefault(scrap_parts, x.get('part'), M([
        ['part', x.get('part')], ['display', this.display(x.get('part'))], ['scrap', 0.0], ['unit', x.get('unit')],
        ['recorded', true], ['unit_conflict', false], ['scrap_rub', null], ['share_of_priced', null]]));
      if (!x.get('scrap_recorded')) {
        sp.set('recorded', false);
        continue;
      }
      sp.set('scrap', sp.get('scrap') + ili(x.get('scrap'), 0));
      sp.set('unit_conflict', T(sp.get('unit_conflict')) || T(x.get('unit_conflict')));
    }
    let priced = 0.0;
    for (const [part, sp] of scrap_parts) {
      const cost = parse_num(G(ili(g(this.items, part), new Map()), 'std_cost'));
      sp.set('scrap', sp.get('recorded') ? intish(sp.get('scrap')) : null);
      if (!sp.get('recorded')) miss('scrap', 'брак ' + sp.get('display'), 'не записан в выгрузке выпуска (пусто — не ноль)');
      else if (sp.get('unit_conflict')) {
        miss('scrap', 'брак ' + sp.get('display'), pct('разные единицы (MES %s, 1С %s)', [
          sp.get('unit'), norm_unit(G(ili(g(this.items, part), new Map()), 'uom'))]));
      } else if (cost === null) miss('scrap', 'брак ' + sp.get('display'), 'нет плановой себестоимости');
      else {
        const rub = pyRound(N(sp.get('scrap')) * cost, 2);
        sv.set(sp, rub);
        sp.set('scrap_rub', fl(rub));
        priced += rub;
      }
    }
    const any_priced = [...scrap_parts.values()].some((sp) => sp.get('scrap_rub') !== null);
    for (const sp of scrap_parts.values()) {
      if (sp.get('scrap_rub') !== null && priced) sp.set('share_of_priced', rf(sv.get(sp) / priced, 4));
    }
    const held = [...new Set(outs.filter((x) => T(x.get('held_out'))).map((x) => x.get('work_order')))].sort(strCmp);
    if (held.length) miss('scrap', pct('отложенные строки выпуска (%s)', [held.join(', ')]), 'ни одна не учтена');
    if (this.t('output') === null) miss('scrap', 'весь брак', 'нет выгрузки выпуска');
    else if (!has_out) miss('scrap', 'весь брак', 'выгрузка выпуска не покрывает сутки');
    else if (!any_priced && !items.some((i) => i.get('kind') === 'scrap')) miss('scrap', 'весь брак', 'за сутки в выгрузке выпуска нет строк');
    const trusted = evs.filter((e) => e.get('minutes') !== null);
    const down_total = sum(trusted.map((e) => e.get('minutes')));
    const down_rub = this.rate !== null && has_dt ? pyRound(down_total / 60.0 * this.rate, 2) : null;
    if (!has_dt) {
      miss('downtime', 'весь простой', this.t('downtime') === null ? 'нет выгрузки простоев'
        : 'выгрузка простоев не покрывает сутки', true);
    } else if (this.rate !== null && trusted.length < evs.length) {
      miss('downtime', pct('простой без доверенных минут (событий: %d)', [evs.length - trusted.length]),
        'минуты не доверены или остановка не закончилась — в рубли не вошли');
    }
    if (this.rate !== null && has_dt) {
      for (const e of carried) {
        miss('downtime', pct('остановка станка %s с %s', [e.get('asset'), e.get('start_local')]),
          'не закончилась — минуты неизвестны, в рубли не вошли');
      }
    }
    if (this.rate === null) miss('downtime', 'весь простой', this.rate_note, true);
    const rework_col = this.t('output') !== null && this.t('output').has('qty_rework');
    const uncoded = evs.filter((e) => e.get('uncoded'));
    const ppr = evs_all.filter((e) => e.get('planned_stop'));
    const iq = (m) => new Map([...m].map(([k, v]) => [k, intish(v)]));
    return M([
      ['day', d], ['output_rows', outs.length], ['downtime_rows', evs_all.length], ['parts', parts],
      ['planned_qty', iq(planned_qty)], ['actual_qty', iq(actual_qty)],
      ['output_provisional', [...parts.values()].some((a) => T(a.get('provisional')))],
      ['oee_by_asset', oee_rows], ['availability', fl(x0.site_av)], ['performance', fl(x0.site_pf)],
      ['quality', fl(x0.site_q)], ['oee', fl(x0.site_oee)], ['oee_excluded', excluded],
      ['quality_convention', rework_col ? 'годные ÷ (годные + брак + доработка)'
        : 'годные ÷ (годные + брак); колонки доработки нет, выход с первого предъявления не применён'],
      ['performance_convention', pct('норма штучного времени × (годные + брак%s) ÷ время работы — тот же счёт '
        + 'изделий, что у качества', [rework_col ? ' + доработка' : ''])],
      ['scrap', [...scrap_parts.values()]], ['scrap_priced_rub', any_priced ? rf(priced, 2) : null],
      ['downtime_rub', fl(down_rub)], ['rate_source', this.rate_source], ['unpriced', unpriced],
      ['unpriced_items', items], ['downtime_minutes', has_dt ? intish(pyRound(down_total, 2)) : null],
      ['planned_stop_minutes', has_dt && ppr.every((e) => e.get('minutes') !== null)
        ? intish(sum(ppr.map((e) => e.get('minutes')))) : null],
      ['events', has_dt ? evs.length : null],
      ['open_outages', this.standing(d).length],
      ['carried_open', carried.map((e) => M([['asset', e.get('asset')], ['since', e.get('start_local')]]))],
      ['uncoded_share', has_dt ? M([
        ['events', uncoded.length], ['minutes', intish(sum(uncoded.filter((e) => e.get('minutes') !== null).map((e) => e.get('minutes'))))],
        ['of_events', evs.length], ['of_minutes', intish(pyRound(down_total, 2))]]) : null],
    ]);
  }

  // -- проблемы данных (pc:1508–1530)
  classes() {
    const rod = new Map([...this.T].map(([r, tb]) => [tb.name, g(ROLE_ROD, r) || pct('«%s»', [g(ROLE_NAMES, r, r)])]));
    for (const e of this.unmatched.values()) {
      this.problems.push(M([
        ['class', 1], ['name', 'не сведено'], ['key', e.get('verbatim')],
        ['what', pct('В выгрузке %s «%s» (строк: %d): %s', [g(rod, e.get('source'), e.get('source')), e.get('verbatim'),
          e.get('rows'), e.get('why')])]]));
    }
    for (const e of this.norm_log.values()) {
      if (e.get('class') !== 'approved') {
        this.problems.push(M([
          ['class', e.get('class')], ['name', 'приведение ждёт «да»'], ['key', e.get('verbatim')],
          ['what', pct('В выгрузке %s «%s» читаем как %s (%s; строк: %d) — предварительно, пока не скажете «да»', [
            g(rod, e.get('source'), e.get('source')), e.get('verbatim'), this.display(e.get('canonical')), e.get('rule'),
            e.get('rows')])]]));
      }
    }
    const order = new Map([[1, 1], [2, 2], [3, 3], [5, 5], [8, 8], ['negative', 8.5], ['dup_downtime', 9], ['units', 10]]);
    const numbered = this.problems.slice().sort((a, b) => g(order, a.get('class'), 99) - g(order, b.get('class'), 99)
      || strCmp(strVse(a.get('key')), strVse(b.get('key'))));
    numbered.forEach((x, i) => {
      x.set('n', i + 1);
      this.F.text(pct('problem.%d', [i + 1]), pct('Проблема с данными %d', [i + 1]), x.get('what'));
    });
    this.F.add('problems.count', 'Проблем с данными в таблице', numbered.length, 'выгрузки', 'строки таблицы');
    const dt_flags = this.events.filter((e) => e.get('flags').some((f) => ['end_before_start', 'duration_mismatch', 'negative'].includes(f)));
    dt_flags.forEach((e, i) => {
      this.F.text(pct('integrity.dt.%d', [i]), 'Минуты простоя не доверены', pct('%s, начало %s: %s — минуты вне сумм, '
        + 'событие в счёте', [e.get('asset'), e.get('start_local'), e.get('flags').map((f) => g(E.FLAG_WORDS, f, f)).join(', ')]));
    });
    const checked = [];
    for (const [role, clean] of [['output', !this.dups.length], ['downtime', !numbered.some((p) => p.get('class') === 'dup_downtime')]]) {
      const tb = this.t(role);
      if (tb && clean) {
        const n = tb.rows.length;
        checked.push(pct('%s — %d %s', [ROLE_NAMES.get(role), n, n % 10 === 1 && n % 100 !== 11 ? 'строка'
          : (n % 10 >= 2 && n % 10 <= 4 && !(n % 100 >= 12 && n % 100 <= 14) ? 'строки' : 'строк')]));
      }
    }
    checked.forEach((c, i) => this.F.text(pct('checked.%d', [i]), 'Проверено, всё в порядке', c));
    this.model.set('data_problems', M([
      ['numbered', numbered], ['count', numbered.length], ['downtime_flags', dt_flags.length],
      ['checked_ok', checked], ['unit_conflicts', this.unit_conflicts]]));
  }

  // -- исключения (pc:1553–1636)
  exceptions() {
    const wos = this.t('work_orders'), ncrs = this.t('ncrs');
    const d = this.day.isoformat();
    const exc = [];
    const so_col = wos !== null && wos.has('sales_order');
    const good_by_wo = new Map(), unclear = new Set();
    for (const x of this.out_rows) {
      if (T(x.get('day')) && x.get('day') > d) continue;
      if (T(x.get('held_out')) || x.get('unit_conflict')) {
        unclear.add(x.get('work_order'));
        if (T(x.get('held_out'))) continue;
      }
      good_by_wo.set(x.get('work_order'), g(good_by_wo, x.get('work_order'), 0.0) + ili(x.get('good'), 0));
    }
    const impact = (wo_list) => {
      if (!so_col) return 'не прослеживается: в выгрузке заказов нет связи с заказом клиента';
      const so = [...new Set(wo_list.map((w) => G(ili(g(this.WO, w), new Map()), 'sales_order')))]
        .filter((x) => x !== null && x !== '').sort(strCmp);
      return so.length ? 'заказ клиента ' + so.join(', ') : 'не прослеживается: у заказа нет заказа клиента';
    };
    const late = [];
    let cannot = [];
    const out_from = G(ili(g(this.cov, 'output'), new Map()), 'first');
    for (const [wo, r] of this.WO) {
      if (E.CLOSED_WO.includes(str.lower(str.strip(ili(g(r, 'status'), ''))))) continue;
      const due = parse_date(g(r, 'due_date', ''));
      if (!due || due.isoformat() > d) continue;
      if (unclear.has(wo)) {
        cannot.push([wo, 'строки выпуска отложены или единицы разные']);
        continue;
      }
      const opened = parse_date(g(r, 'date', ''));
      if (out_from === null) {
        cannot.push([wo, 'выгрузки выпуска нет — сколько сделано, не видно']);
        continue;
      }
      const gg = g(good_by_wo, wo, 0.0), q = parse_num(g(r, 'qty_ordered'));
      if (opened && opened.isoformat() < out_from) {   // выпуск до начала выгрузки не виден: годных не 0, а неизвестно
        if (q !== null && gg >= q) continue;            // и без ранних суток сделано всё — не опаздывает
        cannot.push([wo, pct('заказ открыт %s, а выгрузка выпуска начинается с %s, выпуска до неё не видно; в '
          + 'выгрузке годных %s из %s', [fmt_day(opened), fmt_day(out_from), fmt_num(intish(gg)),
          q !== null ? fmt_num(intish(q)) : '—'])]);
        continue;
      }
      if (q === null) {       // пустое — не ноль: сколько заказано, не видно — и опоздание не судится
        cannot.push([wo, pct('срок %s, а количество заказа в выгрузке пусто или не читается — сколько '
          + 'заказано, не видно (годных %s)', [fmt_day(due), fmt_num(intish(gg))])]);
        continue;
      }
      if (gg < q) {
        late.push(M([['work_order', wo], ['part', g(r, '_part')], ['ordered', intish(q)], ['good', intish(gg)],
          ['due', due.isoformat()]]));
      }
    }
    for (const x of late) {
      const wo = x.get('work_order');
      this.F.add(pct('exc.late.%s.good', [wo]), 'Годных по заказу ' + wo, x.get('good'), 'выпуск MES',
        'все сутки до отчётных, без отложенных строк');
      this.F.add(pct('exc.late.%s.ordered', [wo]), 'Заказано по ' + wo, x.get('ordered'), 'заказы на производство 1С', 'Количество');
      exc.push(M([['kind', 'late_order'], ['ref', wo], ['detail', x], ['commitment_impact', impact([wo])]]));
    }
    cannot.forEach(([wo, why], i) => {
      this.F.text(pct('exc.cannot.%d', [i]), 'Заказ не оценён', pct('%s: срок наступил, но выполнение не оцениваем — %s', [wo, why]));
    });
    cannot = cannot.map(([wo]) => wo);
    for (const e of this.standing(d)) {
      const wos_on = this.out_rows.filter((x) => x.get('asset') === e.get('asset')).map((x) => x.get('work_order'));
      exc.push(M([['kind', 'machine_down'], ['ref', e.get('asset')],
        ['detail', M([['down_since', e.get('start_local')], ['code', e.get('code')], ['diagnosis', e.get('diagnosis')],
          ['mes_end', T(e.get('record_down')) ? e.get('end_local') : null]])],
        ['commitment_impact', wos_on.length ? impact(wos_on.slice(-1)) : 'не прослеживается: по станку нет выпуска с номером заказа']]));
    }
    if (ncrs) {
      for (const r of ncrs.rows) {
        const st = str.lower(str.strip(ili(g(r, 'status'), 'открыт')));
        if ((st.startsWith('откр') || st.startsWith('open')) && T(g(r, 'customer'))) {
          exc.push(M([['kind', 'quality_hold'], ['ref', I(r, 'ncr_id')],
            ['detail', M([['customer', r.get('customer')], ['work_order', g(r, 'production_wo')], ['part', g(r, '_part')],
              ['lot', g(r, 'lot_number')]])],
            ['commitment_impact', 'заказчик ' + r.get('customer')]]));
        }
      }
    }
    const conflicts = exc.filter((x) => x.get('kind') === 'machine_down' && T(x.get('detail').get('mes_end')));
    this.F.add('dt.record_down', 'Станков стоит по записи поломки, а в MES остановка закончена', conflicts.length,
      'записи поломок и выгрузка простоев', 'в записи конца нет, в строке MES той же остановки — есть');
    for (const x of conflicts) {
      const ot = kratko(x.get('detail').get('down_since'), this.day.year);
      let dd = kratko(x.get('detail').get('mes_end'), this.day.year);
      if (ot.includes(', ') && dd.includes(', ') && ot.split(', ')[0] === dd.split(', ')[0]) dd = 'в ' + dd.split(', ')[1];
      this.F.text(pct('exc.conflict.%s', [x.get('ref')]), 'Расхождение записи поломки и MES',
        pct('по записи о поломке станок стоит с %s, а в MES эта остановка закончена %s. Уточните у '
          + 'мастера, стоит ли станок', [ot, dd]));
    }
    for (const [asset, dg] of this.record_causes()) this.F.text(pct('cause.%s', [asset]), 'Причина по записи поломки', cause_words(dg), 'записи поломок');
    this.F.add('exc.count', 'Исключений', exc.length, 'этот прогон', exc.map((x) => pct('%s %s', [x.get('kind'), x.get('ref')])).join(', '));
    const hist = new Map();
    const mt = this.t('maintenance');
    if (mt) {
      const lo = this.day.sub(dney(E.LOOKBACK_DAYS));
      for (const r of mt.rows) {
        const od = parse_date(g(r, 'opened', ''));
        if (od && +od < +lo) continue;
        const h = setdefault(hist, I(r, 'asset_id'), M([['records', 0], ['corrective', 0], ['seizure', []]]));
        h.set('records', h.get('records') + 1);
        if (E.CORRECTIVE_KINDS.includes(str.lower(str.strip(ili(g(r, 'kind'), ''))))) h.set('corrective', h.get('corrective') + 1);
        const note = str.lower([ili(g(r, 'note'), ''), ili(g(r, 'cause'), '')].join(' '));
        if (E.SEIZURE_WORDS.some((w) => note.includes(w))) h.get('seizure').push(I(r, 'maintenance_wo'));
      }
    }
    this.model.set('exceptions', M([['items', exc], ['late', late], ['late_undeterminable', cannot],
      ['sales_order_link', so_col], ['maintenance_history', hist]]));
  }

  // -- неделя к неделе (pc:1690–1717)
  week_over_week() {
    const window = (a, b) => {
      const ds = [];
      for (let i = a; i < b; i++) ds.push(this.day.sub(dney(i)).isoformat());
      const recs = ds.filter((x) => this.perday.has(x) && !this.partial.has(x)).map((x) => this.perday.get(x));
      const cmp = (k) => sum(recs.flatMap((r) => [...r.get('parts').values()].filter((p) => p.get('status') === 'comparable')
        .map((p) => p.get(k))));
      const cmp_plan = cmp('planned'), cmp_good = cmp('good');
      const av = recs.map((r) => r.get('availability')).filter((x) => x !== null);
      const q = recs.map((r) => r.get('quality')).filter((x) => x !== null);
      const dm = recs.filter((r) => r.get('downtime_minutes') !== null);
      const sr = recs.filter((r) => r.get('scrap_priced_rub') !== null);
      return M([
        ['from', ds[ds.length - 1]], ['to', ds[0]], ['days', recs.length],
        ['output_vs_plan', cmp_plan ? rf(cmp_good / cmp_plan, 4) : null],
        ['availability', av.length ? rf(sum(av) / av.length, 4) : null], ['availability_days', av.length],
        ['quality', q.length ? rf(sum(q) / q.length, 4) : null], ['quality_days', q.length],
        ['downtime_minutes', dm.length ? intish(sum(dm.map((r) => r.get('downtime_minutes')))) : null],
        ['scrap_rub', sr.length ? rf(sum(sr.map((r) => r.get('scrap_priced_rub'))), 2) : null]]);
    };
    const tw = window(0, 7), prev = window(7, 14);
    this.model.set('week_over_week', M([
      ['basis', 'посчитано по нынешним выгрузкам, не из истории записей; неполные сутки не входят'],
      ['this_week', tw], ['last_week', prev], ['skip', prev.get('days') === 0]]));
    for (const [lab, w] of [['this', tw], ['prev', prev]]) {
      for (const k of ['days', 'output_vs_plan', 'availability', 'availability_days', 'quality', 'quality_days',
        'downtime_minutes', 'scrap_rub']) {
        let v = w.get(k);
        if (k === 'scrap_rub' && v !== null) v = pyRound(N(v));
        this.F.add(pct('wow.%s.%s', [lab, k]), pct('Неделя к неделе, %s: %s', [lab, k]), v, 'суточные числа прогона',
          pct('%s — %s', [w.get('from'), w.get('to')]));
      }
    }
  }

  // -- решения сегодня (pc:1911–1988)
  decisions() {
    const fr = this.model.get('freshness'), ex = this.model.get('exceptions');
    const out = [];
    const missing = fr.get('gaps').filter((x) => x.startsWith('не пришла'));
    const stale = fr.get('sources').filter((s) => s.get('stale') && NEED.includes(s.get('role')));
    const untrusted = fr.get('sources').filter((s) => s.get('untrusted'));
    if (missing.length || stale.length || untrusted.length || (fr.get('days_old') !== null && fr.get('days_old') > 1)) {
      out.push(M([['kind', 'export'], ['missing', missing], ['stale', stale.map((s) => s.get('role'))],
        ['untrusted', untrusted.map((s) => s.get('role'))]]));
    }
    const rk = g(this.model.get('downtime'), 'month');
    if (rk && rk.get('by_asset').length && T(rk.get('by_asset')[0].get('minutes'))) {
      const worst = rk.get('by_asset')[0];
      const a = worst.get('key');
      const evs = this.live(this.events).filter((e) => e.get('asset') === a && T(e.get('day')) && e.get('day') <= this.day.isoformat())
        .map((e, i) => [e, i]).sort((x, y) => (+x[0].get('start') - +y[0].get('start')) || x[1] - y[1]).map(([e]) => e);
      const open_ev = evs.slice().reverse().find((e) => e.get('flags').includes('ongoing') || T(e.get('record_down'))) || null;
      const has_cause = this.record_causes().has(a);
      const texts = new Map();
      for (const e of evs) if (T(e.get('text'))) texts.set(e.get('text'), (texts.get(e.get('text')) || 0) + 1);
      const hist = g(ex.get('maintenance_history'), a, new Map());
      const assessed = this.model.get('breakdowns').get('assets_with_record').includes(a);
      const repeat = g(hist, 'corrective', 0) >= 2;
      const seized = g(hist, 'seizure', []);
      const precaution = !assessed && (repeat || seized.length > 0);
      const share = T(rk.get('minutes')) ? rf(N(worst.get('minutes')) / N(rk.get('minutes')), 4) : null;
      this.F.add('decision.machine.share', pct('Доля минут простоя станка %s за месяц', [a]), share,
        'выгрузка простоев', 'минуты станка / все доверенные минуты, месяц до даты', rk.get('label'), 'доля');
      this.F.add('decision.machine.corrective', pct('Аварийных ремонтов %s за %d дн.', [a, E.LOOKBACK_DAYS]),
        g(hist, 'corrective', 0), 'ремонты (ТОиР)', 'вид «аварийный» или «внеплановый»');
      if (texts.size) {
        let best = null, bn = 0;
        for (const [t, n] of texts) if (n > bn) { best = t; bn = n; }
        this.F.text('decision.machine.text', 'Чаще всего записано по станку', best, 'выгрузка простоев');
      }
      const sf = this.model.get('breakdowns').get('safety_flagged').find((x) => C.ravno(x.get('asset'), a));
      out.push(M([
        ['kind', 'machine'], ['asset', a], ['minutes_key', pct('dt.%s.asset.%s.minutes', [rk.get('label'), a])],
        ['approximate', worst.get('held_out') > 0], ['has_text', texts.size > 0 && !has_cause],
        ['has_cause', has_cause], ['down_by_record', !!(open_ev && T(open_ev.get('record_down')))],
        ['down_since', open_ev ? open_ev.get('start_local') : null], ['assessed', assessed],
        ['safety', sf ? sf.get('safety_reason') : null],
        ['precaution', precaution], ['repeat_failure', repeat], ['seizure', seized.length ? seized[seized.length - 1] : null],
        ['maintenance_known', this.t('maintenance') !== null]]));
    }
    for (const h of ex.get('items').filter((x) => x.get('kind') === 'quality_hold')) {
      out.push(M([['kind', 'quality_hold'], ['ncr', h.get('ref')], ['customer', h.get('detail').get('customer')],
        ['work_order', h.get('detail').get('work_order')], ['lot', h.get('detail').get('lot')]]));
    }
    const late = ex.get('late');
    if (late.length) {
      const costs = late.map((x) => parse_num(G(ili(g(this.items, x.get('part')), new Map()), 'std_cost')));
      const short = sum(late.map((x) => N(x.get('ordered')) - N(x.get('good'))));
      const rub = costs.every((c) => c !== null)
        ? pyRound(sum(late.map((x, i) => (N(x.get('ordered')) - N(x.get('good'))) * costs[i]))) : null;
      this.F.add('decision.late.count', 'Опаздывающих заказов на производство', late.length, '1С и MES',
        'срок ≤ сутки отчёта; годных меньше заказанного');
      this.F.add('decision.late.units', 'Недостаёт единиц по опаздывающим заказам', intish(short), '1С и MES',
        'Σ(заказано − годных)');
      this.F.add('decision.late.rub', 'Недостача по опаздывающим заказам, руб. по плановой себестоимости', rub,
        '1С: номенклатура', 'Σ(заказано − годных) × себестоимость; округлено до рубля', '', 'руб.');
      out.push(M([['kind', 'late_orders'], ['work_orders', late.map((x) => x.get('work_order'))], ['rub_known', rub !== null]]));
    }
    this.model.set('decisions', M([['shown', out.slice(0, 3)], ['rest', out.slice(3).map((x) => x.get('kind'))]]));
  }

  // -- числа суток отчёта и записи дней (pc:1990–2101)
  emit() {
    const d = this.day.isoformat();
    const F = this.F;
    const rk = new Map();
    if (this.covers('downtime', d)) {     // выгрузка не покрывает сутки — рейтинга нет, а не «0 мин»
      rk.set('day', this.rank_events(this.events.filter((e) => e.get('day') === d), d, 'сутки ' + fmt_day(d)));
      const ms = this.day.replace({ day: 1 });
      const msi = ms.isoformat();
      const mlabel = pct('%s..%s', [msi, d]);
      rk.set('month', +ms === +this.day ? rk.get('day') : this.rank_events(
        this.events.filter((e) => T(e.get('day')) && msi <= e.get('day') && e.get('day') <= d), mlabel,
        pct('месяц до даты: %s — %s', [fmt_day(msi), fmt_day(d)])));
      const month_days = [...this.perday.keys()].filter((x) => msi <= x && x <= d);
      this.check(C.ravno(rk.get('month').get('minutes'), intish(pyRound(sum(month_days.map((x) =>
        ili(this.perday.get(x).get('downtime_minutes'), 0))), 2))), 'месяц = сумма суток (минуты простоя)');
    }
    this.model.set('downtime', rk);
    const today = g(this.perday, d);
    if (today) {
      for (const [part, a] of today.get('parts')) {
        const k = pct('out.%s.%s', [d, part]);
        F.add(k + '.planned', pct('План, %s, %s', [a.get('display'), d]), a.get('planned'), 'план', 'Дата = ' + d, d,
          ili(a.get('item_unit'), ''));
        F.add(k + '.good', pct('Годные, %s, %s', [a.get('display'), d]), a.get('good'), 'выпуск MES',
          pct('сутки = %s; без отложенных строк', [d]), d, a.get('units').join(', '));
        F.add(k + '.variance', pct('Отклонение, %s, %s', [a.get('display'), d]), a.get('variance'), 'план и выпуск',
          'годные − план', d);
        F.add(k + '.variance_pct', pct('Отклонение %%, %s, %s', [a.get('display'), d]), a.get('variance_pct'),
          'план и выпуск', '(годные − план) / план × 100', d, '%');
      }
      for (const [unit, v] of today.get('planned_qty')) {
        F.add(pct('total.%s.planned.%s', [d, unit]), 'План за сутки, ' + unit, v, 'план', 'Σ по позициям', d, unit);
      }
      for (const [unit, v] of today.get('actual_qty')) {
        F.add(pct('total.%s.good.%s', [d, unit]), 'Годные за сутки, ' + unit, v, 'выпуск MES', 'Σ без отложенных строк', d, unit);
      }
      // выводы заголовка — из сопоставимых позиций (план и выпуск в одной единице), а не из итогов
      const cmp_units = new Map();
      for (const a of today.get('parts').values()) {
        if (a.get('status') === 'comparable') {
          const u = ili(a.get('item_unit'), 'ед.');
          const c = setdefault(cmp_units, u, { planned: 0, good: 0, variance: 0 });
          c.planned += N(a.get('planned'));
          c.good += N(a.get('good'));
          c.variance += N(a.get('variance'));
        }
      }
      for (const [unit, c] of cmp_units) {
        F.add(pct('cmp.%s.planned.%s', [d, unit]), 'План сопоставимых позиций, ' + unit, intish(c.planned), 'план',
          'Σ по позициям, где есть и план, и выпуск в одной единице', d, unit);
        F.add(pct('cmp.%s.good.%s', [d, unit]), 'Годные сопоставимых позиций, ' + unit, intish(c.good),
          'выпуск MES', 'Σ по тем же позициям', d, unit);
        F.add(pct('cmp.%s.variance.%s', [d, unit]), 'Отклонение сопоставимых позиций, ' + unit,
          intish(c.variance), 'план и выпуск', 'Σ (годные − план) по тем же позициям', d, unit);
        F.add(pct('cmp.%s.share.%s', [d, unit]), 'Выполнение плана сопоставимых позиций, ' + unit,
          c.planned ? new PyFloat(c.good / c.planned) : null, 'план и выпуск', 'годные ÷ план', d, 'доля');
      }
      today.set('comparable_units', [...cmp_units.keys()]);
      for (const comp of ['availability', 'performance', 'quality', 'oee']) {
        F.add(pct('oee.%s.%s', [d, comp]), 'Площадка: ' + comp, today.get(comp), 'план, выпуск, простои, техпроцесс',
          'доступность — по времени; производительность — норма ÷ время работы; качество — по годным', d, 'доля');
      }
      for (const r of today.get('oee_by_asset')) {
        for (const comp of ['availability', 'performance', 'quality', 'oee']) {
          F.add(pct('oee.%s.%s.%s', [d, r.get('asset'), comp]), pct('%s: %s', [r.get('asset'), comp]), r.get(comp),
            'план, выпуск, простои, техпроцесс', pct('станок %s', [r.get('asset')]), d, 'доля');
        }
        r.get('why_not').forEach((w, i) => F.text(pct('oee.%s.%s.why.%d', [d, r.get('asset'), i]),
          pct('Почему не посчитано, %s', [r.get('asset')]), w));
      }
      today.get('oee_excluded').forEach((x, i) => F.text(pct('oee.%s.excluded.%d', [d, i]), 'Исключено из OEE площадки', x));
      F.text(pct('oee.%s.convention', [d]), 'Формула качества', today.get('quality_convention'));
      for (const sp of today.get('scrap')) {
        F.add(pct('scrap.%s.%s', [d, sp.get('part')]), 'Брак, ' + sp.get('display'), sp.get('scrap'), 'выпуск MES',
          pct('сутки = %s; без отложенных строк', [d]), d, ili(sp.get('unit'), ''));
        F.add(pct('scraprub.%s.%s', [d, sp.get('part')]), 'Брак, руб., ' + sp.get('display'),
          sp.get('scrap_rub') !== null ? pyRound(N(sp.get('scrap_rub'))) : null, 'выпуск × себестоимость 1С',
          'плановая себестоимость без НДС; округлено до рубля', d, 'руб.');
        F.add(pct('scrapshare.%s.%s', [d, sp.get('part')]), 'Доля в оценённом браке, ' + sp.get('display'),
          sp.get('share_of_priced'), 'этот прогон', 'руб. позиции / Σ оценённого', d, 'доля');
      }
      const spr = today.get('scrap_priced_rub'), drub = today.get('downtime_rub');
      F.add(pct('scraprub.%s.total', [d]), 'Брак, руб., всего оценённого', spr !== null ? pyRound(N(spr)) : null,
        'выпуск × себестоимость 1С', 'Σ по позициям', d, 'руб.');
      F.add(pct('dtrub.%s', [d]), 'Простой, руб.', drub !== null ? pyRound(N(drub)) : null,
        'доверенные минуты × ставка', this.rate_source, d, 'руб.');
      F.add(pct('ratio.%s.downtime_vs_scrap', [d]), 'Во сколько раз простой дороже брака',
        OF.vo_skolko_raz(drub, spr), 'этот прогон',
        'простой, руб. ÷ брак, руб.; до целого; меньше полутора раз или нет рублей — не считается', d, 'раз');
      F.add(pct('ppr.%s', [d]), 'Плановые остановки (ППР), мин', today.get('planned_stop_minutes'), 'выгрузка простоев',
        'код причины из списка ППР профиля', d, 'мин');
      F.add(pct('dt.open.%s', [d]), 'Остановок, не закончившихся к концу суток', today.get('open_outages'),
        'выгрузка простоев и записи поломок', 'начаты в эти сутки или раньше, конца нет', d);
      F.text(pct('oee.%s.perf_convention', [d]), 'Формула производительности', today.get('performance_convention'));
      today.get('unpriced').forEach((u, i) => F.text(pct('unpriced.%s.%d', [d, i]), 'Не оценено', u));
      this.check(Math.abs(sum(today.get('scrap').map((sp) => ili(sp.get('scrap_rub'), 0))) - ili(N(spr), 0)) <= 0.005,
        'брак в рублях по позициям = итог');
    }
    this.model.set('today', today);
    this.emit_records(d);
  }

  /** Записи дней (договор pulse-day-record) и самопроверки — конец emit у Python. */
  emit_records(d) {
    const records = [];
    for (const [day, r] of this.perday) {
      if (!(this.covers('output', day) || this.covers('downtime', day))) continue;   // сутки только из плана — записи нет
      let complete = NEED.every((role) => this.covers(role, day));
      const gaps = complete ? [] : NEED.filter((role) => !this.covers(role, day)).map((role) => (!this.T.has(role)
        ? pct('не пришла выгрузка «%s»', [ROLE_NAMES.get(role)]) : pct('выгрузка «%s» не покрывает %s', [ROLE_NAMES.get(role), day])));
      if (this.partial.has(day)) {
        complete = false;
        gaps.push(this.partial.get(day));
      }
      if (day === d && this.future.length) {
        complete = false;
        for (const role of [...new Set(this.future.map((f) => f.get('role')))].sort(strCmp)) {
          gaps.push(pct('в выгрузке «%s» строки из будущего — не доверены и в счёт не вошли', [ROLE_NAMES.get(role)]));
        }
      }
      const reasons = new Map();
      for (const e of this.live(this.events.filter((x) => x.get('day') === day))) {
        if (e.get('uncoded')) continue;
        const a = setdefault(reasons, e.get('code'), { reason_code: e.get('code'), minutes: 0, events: 0, held: 0 });
        a.events += 1;
        if (e.get('minutes') === null) a.held += 1;
        else a.minutes += e.get('minutes');
      }
      const by_reason = [...reasons.values()].sort((x, y) => y.minutes - x.minutes).map((a) => M([
        ['reason_code', a.reason_code], ['minutes', a.held ? null : intish(pyRound(a.minutes, 2))], ['events', a.events]]));
      const has_dt = this.covers('downtime', day);
      const exc = day === d ? this.model.get('exceptions').get('items').map((x) => M([['ref', x.get('ref')],
        ['kind', x.get('kind')], ['commitment_impact', x.get('commitment_impact')],
        ...(x.get('kind') === 'machine_down' && T(x.get('detail').get('mes_end')) ? [['mes_end', x.get('detail').get('mes_end')]] : [])])) : [];
      records.push(M([
        ['contract', 'pulse-day-record'], ['contract_version', E.DAY_RECORD_VERSION], ['record_key', pct('%s_%s', [this.site, day])],
        ['site', this.site], ['production_day', day], ['day_boundary', this.day_rule],
        ['time_zone', this.tzname], ['run_timestamp', this.run_time.isoformat()],
        ['data_as_of', this.model.get('freshness').get('data_as_of')], ['data_complete', complete], ['gaps', gaps],
        ['backfilled', day !== d],
        ['planned_qty', this.covers('plan', day) ? r.get('planned_qty') : null],
        ['actual_qty', this.covers('output', day) ? r.get('actual_qty') : null],
        ['output_provisional', r.get('output_provisional')],
        ['oee', r.get('oee')], ['availability', r.get('availability')], ['performance', r.get('performance')],
        ['quality', r.get('quality')], ['quality_convention', r.get('quality_convention')],
        ['oee_basis', 'по станкам, взвешено временем; исключено: ' + (r.get('oee_excluded').join('; ') || 'ничего')],
        ['downtime_by_reason', has_dt ? by_reason : null],
        ['downtime_minutes_total', r.get('downtime_minutes')],
        ['planned_stop_minutes', r.get('planned_stop_minutes')],
        ['open_outages', r.get('open_outages')], ['uncoded_share', r.get('uncoded_share')],
        ['blocked_safety_unknown', this.model.get('breakdowns').get('blocked_safety_unknown').length],
        ['loss_rub', M([['scrap', r.get('scrap_priced_rub')], ['downtime', r.get('downtime_rub')], ['currency', 'RUB']])],
        ['loss_basis', this.loss_basis()],
        ['rate_source', r.get('rate_source')], ['unpriced', r.get('unpriced_items')],
        ['exceptions', exc],
        ['data_problems_count', this.model.get('data_problems').get('count')]]));
    }
    for (const [day, r] of this.perday) {   // самопроверки (pc:2088–2098)
      for (const [part, a] of r.get('parts')) {
        if (a.get('status') === 'comparable') {
          this.check(C.ravno(a.get('variance'), intish(N(a.get('good')) - N(a.get('planned')))),
            pct('%s %s: отклонение = факт − план', [day, part]));
        }
      }
    }
    for (const rec of records) {
      const key = rec.get('record_key');
      for (const k of ['availability', 'performance', 'quality', 'oee']) this.check(rec.get(k) === null || N(rec.get(k)) >= 0, pct('%s: %s не отрицательна', [key, k]));
      for (const k of ['availability', 'quality']) this.check(rec.get(k) === null || N(rec.get(k)) <= 1, pct('%s: %s не больше 100 %%', [key, k]));
      for (const k of ['scrap', 'downtime']) {
        const v = rec.get('loss_rub').get(k);
        this.check(v === null || N(v) >= 0, pct('%s: рубли «%s» не отрицательны', [key, k]));
      }
      this.check(rec.get('downtime_minutes_total') === null || N(rec.get('downtime_minutes_total')) >= 0,
        pct('%s: минуты простоя не отрицательны', [key]));
      if (rec.get('oee') !== null) {
        this.check(['availability', 'performance', 'quality'].every((k) => rec.get(k) !== null),
          pct('%s: OEE только при трёх составляющих', [key]));
      }
    }
    this.records = records;
  }

  /** Основа рублей по видам (договор, «Деньги»): значение ставки не пишется. */
  loss_basis() {
    const items = this.t('items');
    const costed = items !== null && items.has('std_cost');
    const r = ili(G(this.profile, 'downtime_rate'), new Map());
    return M([
      ['scrap', M([['state', costed ? 'accounting' : 'unset'],
        ['source', costed ? 'плановая себестоимость, ' + strVse(this.master_source) : null]])],
      ['downtime', M([['state', this.rate_source],
        ['source', ['confirmed', 'placeholder'].includes(this.rate_source) ? ili(G(r, 'source'), 'источник не указан') : null]])]]);
  }

  safety_figures() {
    const b = this.model.get('breakdowns');
    const F = this.F;
    F.add('safety.blocked', 'Записей поломок без отметки о безопасности', b.get('blocked_safety_unknown').length,
      'записи поломок', 'нет отметки «да» или «нет»');
    F.add('safety.records', 'Записей поломок прочитано', b.get('records'), 'записи поломок', 'файлы *.json');
    b.get('safety_flagged').forEach((it, i) => F.text(pct('safety.flag.%d', [i]), 'Угроза безопасности', pct('%s: %s', [
      it.get('asset'), ili(it.get('safety_reason'), 'причина не записана')]), 'записи поломок'));
    b.get('rejected').forEach((it, i) => F.text(pct('breakdown.rejected.%d', [i]), 'Запись поломки не учтена', pct('%s: %s', [
      g(it, 'file'), g(it, 'why')]), 'записи поломок'));
    ili(b.get('superseded'), []).forEach((it, i) => F.text(pct('breakdown.superseded.%d', [i]), 'Запись поломки заменена',
      pct('%s: заменена новым разбором той же остановки (%s) — не учтена', [it.get('file'), ili(it.get('superseded_by'), 'ссылки нет')]),
      'записи поломок'));
    b.get('matched_to_mes_row').forEach((it, i) => F.text(pct('breakdown.matched.%d', [i]), 'Запись разбора сопоставлена',
      pct('Запись о поломке %s сведена со строкой MES по станку и времени начала и учтена один раз', [it.get('asset')]),
      'записи поломок'));
    F.text('source.origin', 'Откуда данные отчёта', upper1(this.origin));
    this.assumptions.forEach((a, i) => F.text(pct('assumption.%d', [i]), 'Допущение', a));
    this.skipped.forEach((s, i) => F.text(pct('skipped.%d', [i]), 'Файл не взят', pct('Файл %s не взят: %s', [I(s, 'file'), I(s, 'why')])));
  }

  run() {
    this.context();
    this.normalize();
    this.freshness();
    this.output();
    this.shift_coverage();
    this.downtime();
    this.fold_breakdowns();
    this.days();
    this.classes();
    this.exceptions();
    this.week_over_week();
    this.emit();
    this.decisions();
    this.headline();
    this.safety_figures();
    this.model.set('checks', M([['run', this.checks.length],
      ['failed', this.checks.filter((c) => !c.get('ok')).map((c) => c.get('check'))]]));
    this.model.set('records', this.records.map((r) => r.get('record_key')));
    this.F.add('figures.rows', 'Строк в таблице чисел, эта включена', this.F.rows.size + 1, 'этот файл', 'счёт строк');
    return this.model;
  }
}

function jsonable(o) {
  if (o instanceof dt.PyDate) return o.isoformat();
  if (o instanceof Set) return [...o].map((x) => strVse(x)).sort(strCmp);
  throw new PyError('TypeError', String(o));
}

function save_model(model, put) {
  const tmp = put + '.tmp';
  os_(() => fs.writeFileSync(tmp, json.dumps(model, { ensureAscii: false, indent: 1, default: jsonable })), tmp);
  os_(() => fs.renameSync(tmp, put), tmp, put);
}

Object.assign(E, { Engine, jsonable, save_model });
