'use strict';
// Профиль предприятия на JS — перенос model.py (эталон — он, рядом): форма (договор enterprise-profile), чтение и
// запись, «set» словами человека, состояние ставок, профиль словами. Node 18+, CommonJS, без пакетов. Что держит код —
// в шапке model.py, здесь не повторяется.
//
// Чем JS отличается от Python: профиль и его части — Map (как dict: порядок вставки, ключи-числа на своих местах);
// таблицы (SYSTEMS, RATES, NIGHT_TEXT…) — Map; kv для apply_set — Map из parse_kv (объект JS тоже принимается).
// Числа с точкой из файла профиля — PyFloat (read_json), поэтому «1.0» из файла и в ответе, и в записи — «1.0».
const C = require('./common.cjs');
const { Refusal, T, ravno, setdefault, g, kMap, pyInt, lower, append_line, ask, data_dir, imya, is_no, iz_budushchego,
  norm_hm, num_candidates, num_neyasnye, num_out, parse_date, parse_num, parse_one_num, plural, profile_path, read_json,
  resolve_clock, resolve_zone, say, show, today, valid_hm, work, write_json, zone_words, pget, pidx } = C;
const { PyError, PyFloat, pyPercent, re, str, dt, ospath } = C._sovm;

const E = module.exports;
const M = (o) => new Map(Object.entries(o));

E.CONTRACT = 'enterprise-profile';
E.CONTRACT_VERSION = '1+ru.3';      // 1+ru.3: взносы к ставке труда без взносов (rates.labor.contributions_pct)
E.ASK_NAME = 'Как вас зовут — фамилия и имя — и какая у вас должность? Имя пойдёт в записи о том, кто подтвердил '
  + 'настройки.';

/** «Менеджер», «да», «продолжай» — не имя: отказ с вопросом, ничего не записано. */
function name_refusal(said) {
  return new Refusal(10, 'BY', ask(E.ASK_NAME, pyPercent('«%s» — не имя человека: нужны фамилия и имя (или фамилия с '
    + 'инициалами); должность, «да» или «продолжай» — не имя. Ничего не записано. Ответ запиши как есть в '
    + '.backlog/vvod/kto.txt своим инструментом записи файла и повтори команду.\n', [said])));
}
E.name_refusal = name_refusal;
E.RATE_DAYS = 90;
E.SYSTEMS = M({ erp: 'учётная система (номенклатура, заказы, склад)', mes: 'учёт выпуска и простоев в цеху',
  cmms: 'учёт ремонтов оборудования', qms: 'система качества', historian: 'история датчиков', planning: 'планирование' });
E.VOCAB = M({ production_order: 'заказ на производство', area: 'участок', work_center: 'рабочий центр', batch: 'партия',
  asset: 'оборудование' });
E.RATES = M({ downtime: 'стоимость часа простоя', labor: 'ставка труда', overhead: 'накладные', vat: 'НДС' });
E.RATE_STATES = M({ confirmed: 'confirmed', 'подтверждена': 'confirmed', 'подтверждено': 'confirmed', 'да': 'confirmed',
  placeholder: 'placeholder', 'условная': 'placeholder', 'условное': 'placeholder', 'заглушка': 'placeholder',
  expired: 'expired', 'снята': 'expired', 'истекла': 'expired' });
E.NIGHT = M({ start: 'start', 'начала': 'start', 'начало': 'start', 'к суткам начала': 'start', 'старта': 'start',
  end: 'end', 'окончания': 'end', 'окончание': 'end', 'конца': 'end', 'к суткам окончания': 'end' });
E.NIGHT_TEXT = M({ start: 'ночная смена — к суткам начала', end: 'ночная смена — к суткам окончания' });
E.MARGIN_KIND = M({ markup: 'markup', 'наценка': 'markup', 'наценкой': 'markup', 'наценка на себестоимость': 'markup',
  share: 'share', 'доля': 'share', 'доля в цене': 'share', 'долей в цене': 'share', 'маржа в цене': 'share' });
E.MARGIN_TEXT = M({ markup: 'наценка: цена = себестоимость × (1 + m)', share: 'доля в цене: цена = себестоимость / (1 − m)' });
E.OVERHEAD_BASE = M({ machine_hour: 'machine_hour', 'машино-час': 'machine_hour', 'за машино-час': 'machine_hour',
  'машино-часы': 'machine_hour', 'рублей в час': 'machine_hour', 'в час': 'machine_hour',
  labor_percent: 'labor_percent', 'процент': 'labor_percent', 'процентом': 'labor_percent',
  'процент от зарплаты': 'labor_percent', 'процентом от зарплаты': 'labor_percent', '% от зарплаты': 'labor_percent' });
E.SCRAP = M({ plan_cost: 'плановая себестоимость', actual_cost: 'фактическая себестоимость', sale_price: 'цена продажи',
  material_cost: 'стоимость материала' });
E.SCRAP_WORDS = M({ 'плановая': 'plan_cost', 'плановой': 'plan_cost', 'нормативн': 'plan_cost', 'фактическ': 'actual_cost',
  'цене продажи': 'sale_price', 'цена продажи': 'sale_price', 'продажн': 'sale_price', 'материал': 'material_cost' });
E.DAY_KIND = M({ calendar: 'calendar', 'календарн': 'calendar', working: 'working', 'рабоч': 'working' });
E.DAY_KIND_TEXT = M({ calendar: 'календарных', working: 'рабочих' });
E.YES_WORDS = ['да', 'с взносами', 'со взносами', 'с учетом взносов', 'с учётом взносов', 'true', 'включая взносы'];
E.NOBOOL_WORDS = ['нет', 'без', 'без взносов', 'false'];
E.SITE_KEYS = ['tz', 'day_start', 'shifts', 'night_shift'];
E.SITE_QUESTION = 'Как называется площадка (производство, цех), которую настраиваем? Если площадок несколько — назовите '
  + 'основную, остальные добавим потом.';
E.FIELD_OF = M({ tz: 'time_zone', day_start: 'day_start', shifts: 'shifts', night_shift: 'night_shift' });

function empty() {
  return new Map([['contract', E.CONTRACT], ['contract_version', E.CONTRACT_VERSION], ['company', null],
    ['default_site', null], ['filled_by', null], ['sites', new Map()], ['systems', new Map()], ['vocabulary', new Map()],
    ['rates', new Map()], ['margin', null], ['revision_in_1c', null], ['complaint_window', null],
    ['scrap_valuation', null], ['confirmed', new Map()], ['not_known', new Map()], ['proposed', []]]);
}

const exists = () => ospath.exists(profile_path());

const OSHIBKI_ZNACHENIYA = ['ValueError', 'JSONDecodeError', 'UnicodeDecodeError'];

/** Профиль или пустая форма. Файл не читается — отказ с путём, ничего не записано. */
function load() {
  const p = profile_path();
  const base = empty();
  if (!ospath.exists(p)) return base;
  let pr;
  try {
    pr = read_json(p);
  } catch (e) {
    if (e instanceof PyError && (e.osError || OSHIBKI_ZNACHENIYA.includes(e.pyType))) {
      throw new Refusal(10, 'PROFILE', say(pyPercent('Профиль предприятия %s не читается (%s). Исправьте файл или '
        + 'удалите его — ничего не записано.', [show(p), e.pyType])));
    }
    throw e;
  }
  if (!(pr instanceof Map)) {
    throw new Refusal(10, 'PROFILE', say(pyPercent('Профиль предприятия %s — не объект JSON. Ничего не записано.', [show(p)])));
  }
  for (const [k, v] of pr) base.set(k, v);
  return base;
}

function save(pr) {
  const p = profile_path();
  pr.set('contract_version', E.CONTRACT_VERSION);   // прибавление полей: прежний профиль читается, пишется новой версией
  write_json(p, pr);
  return p;
}

function history(field, was, now, by, how) {
  const nul = (x) => (x === undefined ? null : x);
  append_line(ospath.join(data_dir(), C.HISTORY_FILE), new Map([
    ['at', dt.PyDateTime.now().replace({ microsecond: 0 }).isoformat()], ['field', field], ['was', nul(was)],
    ['now', nul(now)], ['by', nul(by)], ['how', nul(how)]]));
}

// len(x) и next(iter(x)) Python: словарь, список, строка (по кодовым точкам); прочее — TypeError, как у Python
function dlina(x) {
  if (x instanceof Map) return x.size;
  if (Array.isArray(x)) return x.length;
  if (typeof x === 'string') return Array.from(x).length;
  throw new PyError('TypeError', "object of type '" + C.tipPy(x) + "' has no len()");
}
const pervyy = (x) => (x instanceof Map ? x.keys().next().value : typeof x === 'string' ? Array.from(x)[0] : x[0]);

// Строго, как Python: профиль — словарь (.get), «sites» — то, у чего есть len (число — TypeError).
function site_name(pr, wanted = null) {
  if (T(wanted)) return wanted;
  if (T(pget(pr, 'default_site'))) return pidx(pr, 'default_site');
  const sites = pget(pr, 'sites');
  if (dlina(T(sites) ? sites : new Map()) === 1) return pervyy(pidx(pr, 'sites'));
  return null;
}

Object.assign(E, { empty, exists, load, save, history, site_name });

// ---------------------------------------------------------------- ставки

// Строго, как Python: запись ставки — словарь; строка, список или число вместо него — AttributeError (у них нет .get).
function rate_until(r) {
  if (T(pget(r, 'valid_until'))) return parse_date(pidx(r, 'valid_until'));
  const d = parse_date(T(pget(r, 'date')) ? pget(r, 'date') : '');
  return d ? d.add(new dt.PyTimedelta({ days: E.RATE_DAYS })) : null;
}

/** Состояние записи ставки или правила прибыли на день: ok / placeholder / expired / undated / nosource / missing / future. */
function rate_state(r, day = null, pr = null) {
  if (!T(r) || pget(r, 'value') === null) return 'missing';
  if (!T(pget(r, 'date'))) return 'undated';
  if (!T(pget(r, 'source'))) return 'nosource';
  const d = parse_date(T(pget(r, 'date')) ? pget(r, 'date') : '');
  if (d && (T(day) ? d.toordinal() > day.toordinal() : iz_budushchego(d, pr))) {
    return 'future';           // дата позже дня счёта (или «сегодня» площадки): не верим, ставка ещё не действует
  }
  const until = rate_until(r);
  if (ravno(pget(r, 'state'), 'expired') || until === null || until.toordinal() < (T(day) ? day : today()).toordinal()) return 'expired';
  if (!ravno(pget(r, 'state'), 'confirmed') || !T(pget(r, 'by'))) return 'placeholder';
  return 'ok';
}

E.RATE_STATE_TEXT = M({ ok: 'подтверждена', placeholder: 'условная, не подтверждена', expired: 'истекла',
  undated: 'без даты', nosource: 'без источника', missing: 'нет',
  future: 'дата позже сегодняшней — ещё не действует, не используется' });

/** Дата позже сегодняшней по поясу площадок — не верим: отказ с вопросом человеку, ничего не записано. */
function _ne_budushchaya(d, what, pr = null) {
  if (d && iz_budushchego(d, pr)) {
    throw new Refusal(10, 'FUTURE', work(pyPercent('%s: дата %s позже сегодняшней — такое число ещё не действует, его '
      + 'не беру. Спроси человека: «Какое значение действует сейчас и с какой даты?»', [what, d.strftime('%d.%m.%Y')])));
  }
  return d;
}

/** Ровно одно число в словах человека (даты, «№ 47» и «2026 год» не в счёт); иначе отказ — переспросить. */
function _odno_chislo(v, what, hint) {
  const n = parse_one_num(v);
  if (n === 'unclear') {
    throw new Refusal(10, 'UNCLEAR', work(pyPercent('В ответе «%s» для «%s» число не прочитать однозначно: %s. Ничего не '
      + 'записано. Спроси человека ещё раз: %s одним числом.', [v, what, num_neyasnye(v).join('; '), hint])));
  }
  if (n === 'many') {
    throw new Refusal(10, 'MANYNUM', work(pyPercent('В ответе «%s» для «%s» несколько чисел (%s) — какое из них значение, '
      + 'не угадываю, ничего не записано. Спроси человека ещё раз: %s одним числом.',
    [v, what, num_candidates(v).map((x) => C._sovm.pyStr(num_out(x))).join(', '), hint])));
  }
  return n;
}

Object.assign(E, { rate_until, rate_state, _ne_budushchaya, _odno_chislo });

// ---------------------------------------------------------------- set

/** Поле по пути «a.b.c» → было (стало — value). */
function _set_path(pr, path, value) {
  const parts = path.split('.');
  let cur = pr;
  for (const k of parts.slice(0, -1)) {
    if (!(g(cur, k) instanceof Map)) cur.set(k, new Map());
    cur = cur.get(k);
  }
  const k = parts[parts.length - 1];
  const was = g(cur, k);
  cur.set(k, value);
  return was;
}

function _get_path(pr, path) {
  let cur = pr;
  for (const k of path.split('.')) {
    if (!(cur instanceof Map)) return null;
    cur = g(cur, k);
  }
  return cur;
}

// (text or '').strip().lower().replace('ё', 'е').strip(' .')
const slovo = (text) => str.strip(lower(str.strip(T(text) ? text : '')).split('ё').join('е'), ' .');

function _bool(text, key) {
  const t = slovo(text);
  if (E.YES_WORDS.includes(t) || t.startsWith('с взнос') || t.startsWith('со взнос')) return true;
  if (E.NOBOOL_WORDS.includes(t) || t.startsWith('без')) return false;
  throw new Refusal(10, 'BOOL', work(pyPercent('«%s» для %s — ответ «с взносами» или «без взносов» (да или нет). Спроси '
    + 'человека ещё раз.', [text, key])));
}

function _word_map(text, table, key, hint) {
  const t = slovo(text);
  if (table.has(t)) return table.get(t);
  for (const [w, v] of table) {
    if (t.includes(w)) return v;
  }
  throw new Refusal(10, 'VALUE', work(pyPercent('«%s» для %s не понял. %s Спроси человека ещё раз.', [text, key, hint])));
}

/** Применяет «ключ=значение» к профилю; копит изменения для ответа и истории. */
class Setter {
  constructor(pr, by, how = 'сказал') {
    this.pr = pr; this.by = by === undefined ? null : by; this.how = how; this.changed = [];
  }

  put(path, value, words) {
    const was = _set_path(this.pr, path, value);
    if (!ravno(was, value)) history(path, was, value, this.by, this.how);
    setdefault(this.pr, 'confirmed', new Map()).set(path, new Map([
      ['by', this.by], ['at', today().isoformat()], ['how', this.how]]));
    (this.pr.has('not_known') ? this.pr.get('not_known') : new Map()).delete(path);
    this.changed.push(words);
  }

  unknown(key, words) {
    setdefault(this.pr, 'not_known', new Map()).set(key, new Map([['by', this.by], ['at', today().isoformat()]]));
    history(key, _get_path(this.pr, key), null, this.by, 'не знает');
    this.changed.push(pyPercent('%s: человек не знает — поле пустое, вопрос не повторяется', [words]));
  }
}

function _site_for(pr, kv) {
  const site = site_name(pr, g(kv, 'site'));
  if (!T(site)) {
    throw new Refusal(10, 'SITE', ask(E.SITE_QUESTION, 'Ответ запиши как есть в .backlog/vvod/site.txt своим '
      + 'инструментом записи файла, выполни profile.py set site=@site и потом повтори прежнюю команду.\n'));
  }
  return site;
}

Object.assign(E, { _set_path, _get_path, _bool, _word_map, Setter, _site_for });

const usage = (text) => new Refusal(11, 'USAGE', work(text));
const P = (fmt, ...args) => pyPercent(fmt, args);
const cmp = C._sovm.json.cmpCodepoints;
const SLOVA_PLOSHCHADKI = M({ tz: 'пояс', day_start: 'начало суток', shifts: 'смены', night_shift: 'ночная смена' });

// for k in sorted(kv): k.split('.') — ключи set приходят строками; ключ-не строка бывает из предложения в файле
// профиля (profile.py confirm). Python: строка рядом с не строкой — sorted() падает TypeError; одни не строки —
// AttributeError на .split.
function kluchiStrokami(kv) {
  const kl = [...kv.keys()];
  const ne = kl.filter((k) => typeof k !== 'string');
  if (!ne.length) return;
  const chislo = (k) => typeof k === 'number' || typeof k === 'boolean' || k instanceof PyFloat;
  if (kl.length > 1 && !kl.every(chislo)) {
    const a = kl.find((k) => typeof k === 'string') !== undefined ? 'str' : C.tipPy(kl[0]);
    throw new PyError('TypeError', "'<' not supported between instances of '" + a + "' and '" + C.tipPy(ne[0]) + "'");
  }
  throw new PyError('AttributeError', "'" + C.tipPy(ne[0]) + "' object has no attribute 'split'");
}

/** profile.py set ключ=значение … → список изменений словами. Неверное значение — отказ, ничего не записано. */
function apply_set(pr, kv, by, how = 'сказал') {
  if (!(kv instanceof Map)) kv = new Map(Object.entries(kv));
  const s = new Setter(pr, by, how);
  let known = false;
  if (kv.has('filled_by')) {
    known = true;
    if (!imya(kv.get('filled_by'))) throw name_refusal(kv.get('filled_by'));
    s.put('filled_by', kv.get('filled_by'), P('заполняет профиль: %s', kv.get('filled_by')));
  }
  if (kv.has('company')) {
    known = true;
    if (is_no(kv.get('company'))) s.unknown('company', 'название предприятия');
    else s.put('company', kv.get('company'), P('предприятие: %s', kv.get('company')));
  }
  if (T(g(kv, 'site')) && is_no(kv.get('site'))) {    // «не знаю» — не имя площадки
    known = true;
    s.unknown('default_site', 'площадка');
  } else if (T(g(kv, 'site'))) {
    known = true;
    const site = kv.get('site');
    if (!(T(g(pr, 'sites')) ? pr.get('sites') : new Map()).has(site)) {
      setdefault(pr, 'sites', new Map()).set(site, new Map());
      history(P('sites.%s', site), null, new Map(), by, how);
    }
    if (!T(g(pr, 'default_site'))) s.put('default_site', site, P('площадка по умолчанию: %s', site));
    else s.changed.push(P('площадка: %s', site));
  }
  for (const key of E.SITE_KEYS) {
    if (!kv.has(key)) continue;
    known = true;
    const site = _site_for(pr, kv);
    const path = P('sites.%s.%s', site, E.FIELD_OF.get(key));
    const v = kv.get(key);
    if (is_no(v)) {
      s.unknown(path, P('площадка «%s», %s', site, SLOVA_PLOSHCHADKI.get(key)));
      continue;
    }
    if (key === 'tz') {
      const z = resolve_zone(v);
      if (!z) {
        throw new Refusal(10, 'TZ', work(P('Пояс «%s» не понят. Спроси человека ещё раз: город площадки, смещение '
          + 'от Москвы («МСК+2») или имя пояса («Asia/Yekaterinburg»).', v)));
      }
      s.put(path, z, P('пояс площадки «%s»: %s', site, zone_words(z)));
    } else if (key === 'day_start') {
      if (!valid_hm(v)) {
        throw new Refusal(10, 'TIME', work(P('Начало суток — время ЧЧ:ММ, например 08:00; «%s» не время. Спроси '
          + 'человека ещё раз.', v)));
      }
      s.put(path, norm_hm(v), P('площадка «%s»: сутки с %s', site, norm_hm(v)));
    } else if (key === 'shifts') {
      const sh = v.split(';').join(',').split(' и ').join(',').split(',').map((x) => str.strip(x)).filter((x) => x);
      if (!sh.length || !sh.every((x) => valid_hm(x))) {
        throw new Refusal(10, 'TIME', work(P('Смены — начала через запятую, ЧЧ:ММ: 08:00, 20:00. «%s» не так. '
          + 'Спроси человека ещё раз.', v)));
      }
      const val = [...new Set(sh.map(norm_hm))].sort(cmp);
      s.put(path, val, P('площадка «%s»: смены с %s', site, val.join(', ')));
    } else if (key === 'night_shift') {
      const n = g(E.NIGHT, lower(str.strip(v)));
      if (!n) {
        throw new Refusal(10, 'NIGHT', work(P('Ночная смена — одно слово: «начала» или «окончания». «%s» не так. '
          + 'Спроси человека ещё раз.', v)));
      }
      s.put(path, n, P('площадка «%s»: %s', site, E.NIGHT_TEXT.get(n)));
    }
  }
  kluchiStrokami(kv);
  for (const k of [...kv.keys()].sort(cmp)) {
    const parts = k.split('.');
    if (parts[0] === 'system') {
      known = true;
      _set_system(pr, s, parts, kv.get(k));
    } else if (parts[0] === 'vocab') {
      known = true;
      if (parts.length !== 2 || !E.VOCAB.has(parts[1])) throw usage(P('Ключ словаря — vocab.<слово>: %s.', [...E.VOCAB.keys()].join(', ')));
      if (is_no(kv.get(k))) s.unknown(P('vocabulary.%s', parts[1]), P('слово «%s»', E.VOCAB.get(parts[1])));
      else s.put(P('vocabulary.%s', parts[1]), kv.get(k), P('«%s» у вас — «%s»', E.VOCAB.get(parts[1]), kv.get(k)));
    } else if (parts[0] === 'rate') {
      known = true;
      _set_rate(pr, s, parts, kv.get(k), by);
    } else if (parts[0] === 'margin') {
      known = true;
      _set_margin(pr, s, parts, kv.get(k), by);
    }
  }
  if (kv.has('revision_in_1c')) {
    known = true;
    if (is_no(kv.get('revision_in_1c'))) s.unknown('revision_in_1c', 'место ревизии чертежа');
    else s.put('revision_in_1c', kv.get('revision_in_1c'), P('ревизия чертежа: %s', kv.get('revision_in_1c')));
  }
  if ([...kv.keys()].some((k) => k === 'complaint' || k.startsWith('complaint.'))) {
    known = true;
    _set_complaint(pr, s, kv);
  }
  if (kv.has('scrap')) {
    known = true;
    const v = kv.get('scrap');
    if (is_no(v)) s.unknown('scrap_valuation', 'основа оценки брака');
    else {
      const b = E.SCRAP.has(v) ? v : _word_map(v, E.SCRAP_WORDS, 'основы оценки брака',
        'Основа — плановая себестоимость, фактическая себестоимость, цена продажи или стоимость материала.');
      s.put('scrap_valuation', new Map([['basis', b]]), P('брак в рублях — по: %s', E.SCRAP.get(b)));
    }
  }
  const svoi = ['filled_by', 'company', 'site', 'revision_in_1c', 'scrap', 'by', ...E.SITE_KEYS];
  const unknown = [...kv.keys()].filter((k) => !svoi.includes(k)
    && !['system', 'vocab', 'rate', 'margin', 'complaint'].includes(k.split('.')[0]));
  if (unknown.length || !known) {
    throw usage(P('Неизвестные ключи: %s. Ключи — в README модуля и в навыке.', unknown.join(', ') || 'ни одного ключа'));
  }
  return s.changed;
}

function _set_system(pr, s, parts, v) {
  if (parts.length < 2 || !E.SYSTEMS.has(parts[1]) || (parts.length === 3 && parts[2] !== 'zone') || parts.length > 3) {
    throw usage(P('Система — system.<вид>=<имя словами человека> или system.<вид>.zone=<пояс>; вид: %s.',
      [...E.SYSTEMS.keys()].join(', ')));
  }
  const cat = parts[1];
  if (parts.length === 2) {
    if (is_no(v)) {
      (pr.has('systems') ? pr.get('systems') : new Map()).delete(cat);
      s.unknown(P('systems.%s', cat), E.SYSTEMS.get(cat));
      return;
    }
    s.put(P('systems.%s.name', cat), v, P('%s: «%s»', E.SYSTEMS.get(cat), v));
    return;
  }
  if (is_no(v)) {
    s.unknown(P('systems.%s.zone', cat), P('пояс системы «%s»', E.SYSTEMS.get(cat)));
    return;
  }
  const z = resolve_clock(v);
  if (!z) {
    throw new Refusal(10, 'TZ', work(P('Пояс системы «%s» не понят: «местное», город, «МСК+2» или имя пояса. Спроси '
      + 'человека ещё раз.', v)));
  }
  const sy = g(pr.has('systems') ? pr.get('systems') : new Map(), cat);
  const imyaSistemy = T(sy) ? g(sy, 'name') : null;
  s.put(P('systems.%s.zone', cat), z, P('время системы «%s» — %s', T(imyaSistemy) ? imyaSistemy : E.SYSTEMS.get(cat),
    zone_words(z)));
}

Object.assign(E, { apply_set, _set_system });

const RX_DATA_SLOV = re.compile(String.raw`\b(\d{1,2}\.\d{1,2}\.\d{4}|\d{4}-\d{2}-\d{2})\b`);
const plus90 = (d) => d.add(new dt.PyTimedelta({ days: E.RATE_DAYS }));

/** Дата — день слов человека; источник — его слова; срок — 90 дней; подтверждена — если назван подтверждающий. */
function _rate_defaults(r, by, said, pr = null) {
  if (!T(g(r, 'date'))) {
    // Дата, названная человеком («расчёт ПЭО от 01.10.2026»), а не день записи; будущая — не верим: отказ.
    const m = RX_DATA_SLOV.search(T(said) ? said : '');
    const d = _ne_budushchaya(m ? parse_date(m.group(1)) : null, P('«%s»', said), pr);
    r.set('date', (d || today()).isoformat());
  }
  if (!T(g(r, 'source'))) r.set('source', T(by) ? P('со слов %s: «%s»', by, said) : P('со слов человека: «%s»', said));
  if (!T(g(r, 'valid_until'))) r.set('valid_until', plus90(parse_date(r.get('date'))).isoformat());
  if (T(by) && !T(g(r, 'by'))) r.set('by', by);
  setdefault(r, 'state', T(g(r, 'by')) ? 'confirmed' : 'placeholder');
}

E.RATE_FIELD_WORDS = M({ date: 'дата', source: 'источник', until: 'срок', state: 'состояние', unit: 'единица',
  base: 'база (машино-час или процент от зарплаты)', with_contributions: 'с взносами ли', usn: 'упрощённая система',
  contributions: 'процент взносов' });
const EDINICY = M({ downtime: '₽/ч', labor: '₽/ч', vat: '%' });
const POLYA_ZAPISI = ['date', 'source', 'valid_until', 'state', 'by'];

function _set_rate(pr, s, parts, v, by) {
  if (parts.length < 2 || !E.RATES.has(parts[1]) || parts.length > 3) {
    throw usage(P('Ставка — rate.<вид>=<число> или rate.<вид>.<поле>; вид: %s.', [...E.RATES.keys()].join(', ')));
  }
  const kind = parts[1];
  const path = P('rates.%s', kind);
  const bylo = _get_path(pr, path);
  const r = new Map(T(bylo) ? bylo : []);
  const title = E.RATES.get(kind);
  if (parts.length === 2) {
    if (is_no(v)) {
      s.unknown(path, title);
      return;
    }
    for (const f of POLYA_ZAPISI) r.delete(f);     // новое число — новая запись ставки
    const low = lower(v).split('ё').join('е');
    const usn = kind === 'vat' && ['усн', 'без ндс', 'упрощ', 'не облага', 'не плат'].some((w) => low.includes(w));
    if (usn && num_candidates(v).length) {
      // «УСН, но НДС платим 5 процентов»: и «без НДС», и число — не угадываю, переспрашиваю
      throw new Refusal(10, 'VAT', work(P('В ответе «%s» и упрощённая система (без НДС), и число — что из этого ставка '
        + 'НДС, не угадываю, ничего не записано. Спроси человека: «НДС вы не платите вовсе — тогда ответьте «без НДС»; '
        + 'платите — назовите ставку НДС в процентах одним числом, например 5.»', v)));
    }
    if (usn) {
      r.set('value', 0); r.set('usn', true); r.set('unit', '%');
    } else {
      const n = _odno_chislo(v, title, kind !== 'vat' ? 'рублей в час' : 'ставка в процентах или «УСН»');
      if (n === null || n < 0 || (n === 0 && kind !== 'vat')) {
        throw new Refusal(10, 'RATE', work(P('В ответе «%s» нет числа для «%s». Спроси человека ещё раз: число%s.', v,
          title, kind !== 'vat' ? ' рублей в час' : ' процентов или «УСН»')));
      }
      r.set('value', num_out(n));
      if (kind === 'vat') r.set('usn', false);
      const base = g(r, 'base');
      r.set('unit', g(EDINICY, kind) || (base === 'labor_percent' ? '%' : T(base) ? '₽/ч' : null));
    }
    _rate_defaults(r, by, v, pr);
    const wasState = r.get('state');
    s.put(path, r, P('%s: %s %s, на %s, %s', title, num_out(r.get('value')), T(g(r, 'unit')) ? r.get('unit') : '',
      parse_date(r.get('date')).strftime('%d.%m.%Y'),
      wasState === 'confirmed' ? P('подтверждена (%s)', r.get('by')) : 'условная: не назван, кто подтверждает'));
    return;
  }
  const field = parts[2];
  if (is_no(v)) {    // «не знаю» на любое поле ставки — записано, вопрос не повторяется (а не отказ по кругу)
    s.unknown(P('%s.%s', path, field), P('%s, %s', title, g(E.RATE_FIELD_WORDS, field, field)));
    return;
  }
  let words;
  if (field === 'date') {
    const d = parse_date(v);
    if (!d) throw new Refusal(10, 'DATE', work(P('Дата ставки — ГГГГ-ММ-ДД или ДД.ММ.ГГГГ; «%s» не так.', v)));
    _ne_budushchaya(d, title, pr);
    r.set('date', d.isoformat());
    r.set('valid_until', plus90(d).isoformat());
    words = P('%s: дата %s', title, r.get('date'));
  } else if (field === 'source') {
    r.set('source', v);
    words = P('%s: источник — %s', title, v);
  } else if (field === 'until') {
    const d = parse_date(v);
    if (!d) throw new Refusal(10, 'DATE', work(P('Срок ставки — ГГГГ-ММ-ДД или ДД.ММ.ГГГГ; «%s» не так.', v)));
    r.set('valid_until', d.isoformat());
    words = P('%s: действует до %s', title, r.get('valid_until'));
  } else if (field === 'state') {
    const st = g(E.RATE_STATES, lower(str.strip(v)));
    if (!st) {
      throw new Refusal(10, 'STATE', work('Состояние ставки — confirmed (подтверждена), placeholder (условная) или '
        + 'expired (снята).'));
    }
    if (st === 'confirmed') {
      if (!T(by)) throw new Refusal(10, 'BY', work('Подтверждённая ставка — с именем: добавь by=@kto (имя человека).'));
      r.set('by', by);
    }
    r.set('state', st);
    words = P('%s: %s', title, g(E.RATE_STATE_TEXT, st === 'confirmed' ? 'ok' : st, st));
  } else if (field === 'base' && kind === 'overhead') {
    const b = _word_map(v, E.OVERHEAD_BASE, 'базы накладных', 'База — «за машино-час» или «процент от зарплаты».');
    r.set('base', b);
    if (g(r, 'value') !== null) r.set('unit', b === 'labor_percent' ? '%' : '₽/ч');
    words = P('накладные — %s', b === 'machine_hour' ? 'за машино-час' : 'процент от зарплаты');
  } else if (field === 'with_contributions' && kind === 'labor') {
    r.set('with_contributions', _bool(v, 'ставки труда'));
    if (r.get('with_contributions')) r.delete('contributions_pct');
    words = P('ставка труда — %s', r.get('with_contributions') ? 'с взносами' : 'без взносов');
  } else if (field === 'contributions' && kind === 'labor') {
    // Ставка без взносов — процент взносов называет человек; не придумываем
    const n = _odno_chislo(v, 'процент страховых взносов', 'процент взносов');
    if (n === null || !(n > 0 && n < 100)) {
      throw new Refusal(10, 'RATE', work(P('В ответе «%s» нет процента взносов (число больше 0 и меньше 100). Спроси '
        + 'человека ещё раз: какой процент страховых взносов начисляете на зарплату?', v)));
    }
    r.set('contributions_pct', num_out(n));
    r.set('with_contributions', false);
    words = P('ставка труда — без взносов, взносы %s %% сверху', num_out(n));
  } else if (field === 'usn' && kind === 'vat') {
    r.set('usn', _bool(v, 'НДС'));
    words = P('НДС — %s', r.get('usn') ? 'упрощённая система, без НДС' : 'общая система');
  } else if (field === 'unit') {
    r.set('unit', v);
    words = P('%s: единица %s', title, v);
  } else {
    throw usage('Поле ставки — date, source, until, state, unit; у overhead ещё base, у labor — with_contributions и '
      + 'contributions (процент взносов), у vat — usn.');
  }
  s.put(path, r, words);
}

function _set_margin(pr, s, parts, v, by) {
  const field = parts.length > 1 ? parts[1] : 'value';
  const m = new Map(T(g(pr, 'margin')) ? pr.get('margin') : []);
  if (is_no(v)) {
    s.unknown(P('margin.%s', field === 'kind' ? 'kind' : 'value'), 'правило прибыли');
    return;
  }
  let words;
  if (field === 'kind') {
    const k = v === 'markup' || v === 'share' ? v : _word_map(v, E.MARGIN_KIND, 'вида прибыли', 'Вид — «наценка» или «доля в цене».');
    m.set('kind', k);
    words = P('прибыль в цене — %s', E.MARGIN_TEXT.get(k));
  } else if (field === 'value') {
    const n = _odno_chislo(v, 'процент прибыли', 'процент прибыли');
    if (n === null || n < 0 || n >= 100) {
      throw new Refusal(10, 'MARGIN', work(P('Процент прибыли — число от 0 до 100; в «%s» его нет. Спроси человека '
        + 'ещё раз.', v)));
    }
    m.set('value', num_out(n));
    m.set('unit', '%');
    for (const f of POLYA_ZAPISI) m.delete(f);
    _rate_defaults(m, by, v, pr);
    words = P('прибыль по умолчанию: %s %%, %s', m.get('value'),
      m.get('state') === 'confirmed' ? P('подтверждено (%s)', m.get('by')) : 'условное, не подтверждено');
  } else if (field === 'date' || field === 'until') {
    const d = parse_date(v);
    if (!d) throw new Refusal(10, 'DATE', work(P('Дата — ГГГГ-ММ-ДД или ДД.ММ.ГГГГ; «%s» не так.', v)));
    if (field === 'date') {
      _ne_budushchaya(d, 'правило прибыли', pr);
      m.set('date', d.isoformat());
      m.set('valid_until', plus90(d).isoformat());
    } else {
      m.set('valid_until', d.isoformat());
    }
    words = P('правило прибыли: %s %s', field === 'date' ? 'дата' : 'действует до', d.isoformat());
  } else if (field === 'source') {
    m.set('source', v);
    words = P('правило прибыли: источник — %s', v);
  } else if (field === 'state') {
    const st = g(E.RATE_STATES, lower(str.strip(v)));
    if (!st) throw new Refusal(10, 'STATE', work('Состояние — confirmed, placeholder или expired.'));
    if (st === 'confirmed') {
      if (!T(by)) throw new Refusal(10, 'BY', work('Подтверждённое правило — с именем: добавь by=@kto.'));
      m.set('by', by);
    }
    m.set('state', st);
    words = P('правило прибыли: %s', st);
  } else {
    throw usage('Правило прибыли — margin.kind, margin.value, margin.date, margin.source, margin.until, margin.state.');
  }
  s.put('margin', m, words);
}

E.RX_HOURS = re.compile(String.raw`(\d+)\s*(?:час|ч\b|ч\.)`);
E.RX_DAYS = re.compile(String.raw`(\d+)\s*(?:[а-я]+\s+)?(?:дн|день|дня|сут)`);

/** Окно уведомления словами: «24 ч», «3 календарных дн.» или «не задано». */
function complaint_words(c) {
  if (T(C.pget(c, 'hours'))) return C.pct('%s ч', [c.get('hours')]);
  if (T(C.pget(c, 'days'))) return C.pct('%s %s дн.', [c.get('days'), C.pget(E.DAY_KIND_TEXT, C.pget(c, 'day_kind'), '')]);
  return 'не задано';
}

function _set_complaint(pr, s, kv) {
  const c = new Map(T(g(pr, 'complaint_window')) ? pr.get('complaint_window') : []);
  const said = T(g(kv, 'complaint')) ? kv.get('complaint') : g(kv, 'complaint.days');
  if (said !== null) {
    if (is_no(said)) {
      s.unknown('complaint_window', 'срок уведомления о браке');
      return;
    }
    const t = lower(said).split('ё').join('е');
    const mh = E.RX_HOURS.search(t), md = E.RX_DAYS.search(t);
    for (const f of ['days', 'hours', 'day_kind', 'source']) c.delete(f);   // новый ответ — новая запись окна
    if (mh && (!md || mh.start() < md.start()) && !kv.has('complaint.days')) {
      // «24 часа» — срок в часах, подряд, без календарных и рабочих: дней из часов не делаем
      c.set('hours', pyInt(mh.group(1)));
      c.set('days', null);
      c.set('day_kind', null);
    } else {
      const n = md ? pyInt(md.group(1)) : parse_num(said);
      if (n === null || n <= 0 || !Number.isInteger(n)) {
        throw new Refusal(10, 'DAYS', work(P('В ответе «%s» нет целого числа дней или часов. Спроси человека ещё '
          + 'раз: сколько дней (или часов) на уведомление заказчика о браке.', said)));
      }
      c.set('days', pyInt(n));
      c.set('hours', null);
      for (const [w, v] of E.DAY_KIND) {
        if (t.includes(w)) c.set('day_kind', v);
      }
      if (md && md.group(0).includes('сут') && !T(g(c, 'day_kind'))) c.set('day_kind', 'calendar');   // сутки — календарные
    }
    if (kv.has('complaint') && !T(g(kv, 'complaint.source'))) {
      setdefault(c, 'source', P('со слов %s: «%s»', T(s.by) ? s.by : 'человека', said));
    }
  }
  if (T(g(kv, 'complaint.kind')) && !T(g(c, 'hours'))) {
    c.set('day_kind', _word_map(kv.get('complaint.kind'), E.DAY_KIND, 'вида дней', 'Дни — календарные или рабочие.'));
  }
  if (T(g(kv, 'complaint.source'))) c.set('source', kv.get('complaint.source'));
  if (T(g(c, 'days')) && !T(g(c, 'day_kind'))) {
    throw new Refusal(10, 'DAYKIND', work(P('Не сказано, календарных или рабочих дней %d. Спроси человека: «%d дней — '
      + 'календарных или рабочих?» — и повтори команду с complaint.kind=@kind.', c.get('days'), c.get('days'))));
  }
  s.put('complaint_window', c, P('уведомить заказчика о браке — за %s%s', complaint_words(c),
    T(g(c, 'source')) ? P(' (%s)', c.get('source')) : ''));
}

Object.assign(E, { _rate_defaults, _set_rate, _set_margin, complaint_words, _set_complaint });

// ---------------------------------------------------------------- профиль словами

function cap(t) {
  const cp = Array.from(t);
  return cp.slice(0, 1).join('').toUpperCase() + cp.slice(1).join('');
}

// {True: …, False: …}.get(x, d): True == 1 == 1.0, False == 0; список или словарь — TypeError (нехешируемый)
function poBulevu(x, da, net, d) {
  C.heshiruemoe(x);
  const n = x === true ? 1 : x === false ? 0 : x instanceof PyFloat ? x.v : typeof x === 'number' ? x : null;
  return n === 1 ? da : n === 0 ? net : d;
}
const ili = (x, d) => (T(x) ? x : d);
const Q = (fmt, ...args) => C.pct(fmt, args);      // '%s' % x Python: списки и словари — их repr

// Строго, как Python: части профиля — словари (.get, .items), иначе AttributeError там же, где у Python.
function summary(pr, day = null) {
  const { pget, pidx, pitems, pobhod, vIn, pjoin } = C;
  const lines = [Q('Профиль предприятия: %s', show(profile_path()))];
  lines.push(Q('Предприятие: %s', ili(pget(pr, 'company'), 'не задано')));
  if (T(pget(pr, 'filled_by'))) lines.push(Q('Заполняет: %s', pidx(pr, 'filled_by')));
  const sites = ili(pget(pr, 'sites'), new Map());
  if (!T(sites)) lines.push('Площадок нет.');
  for (const [name, s] of pitems(sites)) {
    const def = ravno(name, pget(pr, 'default_site')) ? ' (по умолчанию)' : '';
    const tz = T(pget(s, 'time_zone')) ? zone_words(pidx(s, 'time_zone')) : 'НЕ ЗАДАН';
    const ds = ili(pget(s, 'day_start'), 'НЕ ЗАДАНО');
    const night = pget(E.NIGHT_TEXT, pget(s, 'night_shift'), 'правило ночной смены НЕ ЗАДАНО');
    lines.push(Q('Площадка «%s»%s: пояс %s; сутки с %s; %s; смены %s', name, def, tz, ds, night,
      pjoin(', ', ili(pget(s, 'shifts'), [])) || 'не заданы'));
  }
  const systems = ili(pget(pr, 'systems'), new Map());
  for (const [cat, title] of E.SYSTEMS) {
    const sy = pget(systems, cat);
    if (T(sy)) {
      const nm = T(pget(sy, 'name')) ? Q('«%s»', pidx(sy, 'name')) : 'имя не названо';
      lines.push(Q('%s: %s; время — %s', cap(title), nm, T(pget(sy, 'zone')) ? zone_words(pidx(sy, 'zone')) : 'пояс НЕ ЗАДАН'));
    }
  }
  const voc = ili(pget(pr, 'vocabulary'), new Map());
  if (T(voc)) {
    lines.push(Q('Словарь: %s', pitems(voc).filter(([k]) => vIn(k, E.VOCAB))
      .map(([k, v]) => Q('%s — «%s»', E.VOCAB.get(k), v)).join('; ')));
  }
  for (const [kind, title] of E.RATES) {
    const r = pget(ili(pget(pr, 'rates'), new Map()), kind);
    const st = rate_state(r, day, pr);
    if (st === 'missing') {
      lines.push(Q('%s: нет', cap(title)));
      continue;
    }
    let extra = '';
    if (kind === 'overhead') {
      extra = Q('; база %s', pget(M({ machine_hour: 'машино-час', labor_percent: '% от зарплаты' }), pget(r, 'base'), 'НЕ НАЗВАНА'));
    }
    if (kind === 'labor') {
      const net = Q('без взносов, взносы %s', pget(r, 'contributions_pct') !== null
        ? Q('%s %% сверху', pidx(r, 'contributions_pct')) : 'НЕ НАЗВАНЫ');
      extra = Q('; %s', poBulevu(pget(r, 'with_contributions'), 'с взносами', net, 'с взносами или без — НЕ СКАЗАНО'));
    }
    lines.push(Q('%s: есть; на %s; до %s; источник — %s; %s%s', cap(title), ili(pget(r, 'date'), '—'),
      ili(rate_until(r), '—'), ili(pget(r, 'source'), '—'), E.RATE_STATE_TEXT.get(st), extra));
  }
  const m = ili(pget(pr, 'margin'), new Map());
  const vid = pget(E.MARGIN_TEXT, pget(m, 'kind'), 'вид НЕ ЗАДАН (наценка или доля в цене)');
  lines.push(Q('Правило прибыли: %s; %s', vid,
    pget(m, 'value') !== null ? Q('по умолчанию %s %%, %s', pidx(m, 'value'), E.RATE_STATE_TEXT.get(rate_state(m, day, pr)))
      : 'процент не задан'));
  lines.push(Q('Ревизия чертежа в учётной системе: %s', ili(pget(pr, 'revision_in_1c'), 'место не задано')));
  const c = ili(pget(pr, 'complaint_window'), new Map());
  lines.push(Q('Срок уведомления о браке: %s', complaint_words(c)));
  const sv = ili(pget(pr, 'scrap_valuation'), new Map());
  lines.push(Q('Брак в рублях — по: %s', pget(E.SCRAP, pget(sv, 'basis'), 'не задано')));
  const waiting = pobhod(ili(pget(pr, 'proposed'), [])).filter((p) => vIn(pget(p, 'state'), ['pending', 'shown']));
  if (waiting.length) {
    lines.push(Q('Ждут подтверждения: %s из файлов (не используются, пока вы не скажете «да»)',
      plural(waiting.length, 'значение', 'значения', 'значений')));
  }
  return lines.join('\n');
}

Object.assign(E, { cap, summary });
