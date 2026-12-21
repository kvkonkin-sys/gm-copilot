'use strict';
// Откуда программа поломки берёт данные — перенос sources.py (эталон — он, рядом): профиль площадки и выгрузки.
// Правила порядка (общий профиль предприятия → профиль отчёта цеха → свой; exports= → своя папка → набор данных
// компании → выгрузки отчёта цеха) — в шапке sources.py. Словари — Map, как в common.cjs.
const fs = require('fs');
const C = require('./common.cjs');

const { PyError, json, re, str, dt, ospath } = C._sovm;
const Z = C.Z;
const { Refusal, T, g, G, I, M, setdefault, vIn, pobhod, pitems, pct, pjoin, cmpPy, os_, lovim, data_dir, ensure,
  get_tz, launcher, mod_dir, norm_hm, parse_dt, read_json, resolve_zone, say, shop_dir, show, strOs, valid_hm, work,
  write_json } = C;

const E = module.exports;

E.NIGHT_TEXT = M([['start', 'ночная смена — к суткам начала'], ['end', 'ночная смена — к суткам окончания']]);
E.DATASET_VERSION = '6+ru.1';

// ---------------------------------------------------------------- профиль площадки

E.SITE_FIELDS = ['time_zone', 'day_start', 'shifts', 'night_shift'];
E.ROLE_SYSTEM = M([['downtime', 'mes'], ['maintenance', 'cmms'], ['sensors', 'historian']]);
E.WHOSE_TEXT = M([['enterprise', 'общий профиль предприятия; чего в нём нет — из профиля отчёта цеха или своего'],
  ['shop', 'ведёт утренний отчёт цеха'], ['own', 'свой']]);

const enterprise_path = () => ospath.join(mod_dir('enterprise'), 'profile.json');

/** → [путь, чей]: профиль отчёта цеха, если он есть, иначе свой. */
function base_where() {
  const shop = ospath.join(shop_dir(), 'profile.json');
  if (ospath.exists(shop)) return [shop, 'shop'];
  return [ospath.join(data_dir(), 'profile.json'), 'own'];
}

/** → [путь профиля, чей]: общий профиль предприятия; нет его — профиль отчёта цеха; нет и его — свой. */
function profile_where() {
  const e = enterprise_path();
  if (ospath.exists(e)) return [e, 'enterprise'];
  return base_where();
}

function _read_profile(p, what) {
  let pr;
  try {
    pr = read_json(p);
  } catch (e) {
    if (!lovim(e, ['OSError', 'ValueError'])) throw e;
    const t = C.oshibkaOs(e) ? strOs(e) : String(e.message);
    throw new Refusal(10, 'PROFILE', say(pct('%s %s не читается (%s). Исправьте файл или удалите его.', [what, show(p), t])));
  }
  return pr instanceof Map ? pr : new Map();
}

/** dict(x) Python для значения профиля: копия словаря; не словарь — ошибка, как у Python. */
function dictKopiya(x) {
  if (x instanceof Map) return new Map(x);
  if (Array.isArray(x) && !x.length) return new Map();
  throw new PyError(typeof x === 'string' ? 'ValueError' : 'TypeError', 'dict(): не словарь');
}

function _rate_from_enterprise(r) {
  const out = M([['rub_per_hour', I(r, 'value')], ['source', G(r, 'source')],
    ['kind', G(r, 'state') === 'confirmed' && T(G(r, 'by')) ? 'confirmed' : 'placeholder']]);
  let d;
  try {
    d = dt.PyDate.fromisoformat(T(G(r, 'date')) ? G(r, 'date') : '');
  } catch (e) {
    if (lovim(e, ['ValueError'])) return out;
    throw e;
  }
  out.set('date', d.isoformat());
  try {
    const until = dt.PyDate.fromisoformat(T(G(r, 'valid_until')) ? G(r, 'valid_until') : '');
    out.set('valid_days', until.sub(d).days);
  } catch (e) {
    if (!lovim(e, ['ValueError'])) throw e;
    out.set('valid_days', 90);
  }
  if (G(r, 'state') === 'expired' || out.get('valid_days') <= 0) out.set('valid_days', -1);   // 0 читался бы как «срок по умолчанию»
  return out;
}

/** Профиль площадки (цеха или свой) + общий профиль предприятия: общее — из общего, где оно задано. */
function merge_enterprise(base, ent) {
  const pr = new Map(base);
  const sites = new Map();
  for (const [k, v] of pitems(T(G(base, 'sites')) ? G(base, 'sites') : new Map())) sites.set(k, dictKopiya(v));
  pr.set('sites', sites);
  if (T(G(ent, 'company'))) pr.set('company', I(ent, 'company'));
  if (T(G(ent, 'default_site'))) pr.set('default_site', I(ent, 'default_site'));
  const ili = (x) => (T(x) ? x : new Map());
  for (const [site, es] of pitems(ili(G(ent, 'sites')))) {
    const s = setdefault(sites, site, new Map());
    for (const f of E.SITE_FIELDS) {
      if (T(G(es, f))) s.set(f, I(es, f));
    }
    for (const [role, cat] of E.ROLE_SYSTEM) {
      const z = G(ili(G(ili(G(ent, 'systems')), cat)), 'zone');
      if (T(z)) setdefault(s, 'source_clocks', new Map()).set(role, z);
    }
  }
  const r = ili(G(ili(G(ent, 'rates')), 'downtime'));
  if (G(r, 'value') !== null) pr.set('downtime_rate', _rate_from_enterprise(r));
  return pr;
}

/** → [профиль, путь, чей]. Общий профиль предприятия — поверх профиля цеха или своего. */
function load_profile() {
  const [bp, bwhose] = base_where();
  const base = ospath.exists(bp) ? _read_profile(bp, 'Профиль площадки') : new Map();
  const e = enterprise_path();
  if (!ospath.exists(e)) return [base, bp, bwhose];
  return [merge_enterprise(base, _read_profile(e, 'Профиль предприятия')), e, 'enterprise'];
}

function site_name(pr, wanted = null) {
  const sites = T(G(pr, 'sites')) ? G(pr, 'sites') : new Map();
  if (T(wanted)) {
    if (!vIn(wanted, sites)) {
      throw new Refusal(10, 'SITE', say(pct('Площадки «%s» нет в профиле. Есть: %s.', [wanted, pjoin(', ', sites) || 'ни одной'])));
    }
    return wanted;
  }
  if (T(G(pr, 'default_site'))) return G(pr, 'default_site');
  return T(sites) ? pobhod(sites)[0] : null;
}

E.QUESTIONS = M([
  ['site', 'Как называется площадка (цех, производство), где стоит станок?'],
  ['tz', 'В каком часовом поясе работает площадка? Назовите смещение от Москвы, например «МСК+2», или имя пояса.'],
  ['day_start', 'Во сколько начинаются производственные сутки? Например, 08:00.'],
]);

/** Первое, чего нет в профиле для записи простоя → [ключ, вопрос] или null. */
function missing(pr, site) {
  const s0 = G(T(G(pr, 'sites')) ? G(pr, 'sites') : new Map(), site);
  const s = T(s0) ? s0 : new Map();
  if (!T(site)) return ['site', E.QUESTIONS.get('site')];
  if (!T(G(s, 'time_zone'))) return ['tz', E.QUESTIONS.get('tz')];
  if (!valid_hm(G(s, 'day_start'))) return ['day_start', E.QUESTIONS.get('day_start')];
  return null;
}

Object.assign(E, { enterprise_path, base_where, profile_where, _read_profile, _rate_from_enterprise, merge_enterprise,
  load_profile, site_name, missing });

const NOCH = M([['начала', 'start'], ['start', 'start'], ['окончания', 'end'], ['end', 'end']]);

/** Записать свой профиль; профиль отчёта цеха не трогаем — его правит сам отчёт. */
function apply_set(kv) {
  const [p, whose] = profile_where();
  if (whose === 'enterprise') {
    const run = launcher('enterprise', 'profile.cjs');
    throw new Refusal(10, 'ENTERPRISE', work(pct(
      'Площадку, пояс, сутки, смены и часы систем ведёт общий профиль предприятия (%s). %s — те же ключи site, '
      + 'tz, day_start, shifts, night_shift; часы выгрузки простоев — system.mes.zone, ремонтов — system.cmms.zone, '
      + 'датчиков — system.historian.zone. Потом повтори прежнюю команду.', [show(p), run ? pct('Запиши туда: %s set …', [run])
        : 'Программы, которая его пишет, в этой папке набора нет: покажи человеку путь к профилю'])));
  }
  if (whose === 'shop') {
    const run = launcher('shop-floor', 'shop.cjs');
    throw new Refusal(10, 'SHOPPROFILE', work(pct('Профиль площадки ведёт утренний отчёт цеха (%s). %s', [show(p), run
      ? pct('Правь его командой отчёта: %s profile set …', [run])
      : 'Программы отчёта в этой папке набора нет: покажи человеку путь к профилю.'])));
  }
  const pr = ospath.exists(p) ? read_json(p) : M([['profile_version', 1], ['sites', new Map()]]);
  let site = G(kv, 'site');
  if (!T(site)) site = G(pr, 'default_site');
  if (!T(site)) {
    const sp = G(pr, 'sites');
    site = T(sp) ? pobhod(sp)[0] : null;
  }
  if (!T(site)) throw new Refusal(10, 'ASK', 'нужна площадка');
  const sites = setdefault(pr, 'sites', new Map());
  if (!(sites instanceof Map)) throw new PyError('AttributeError', "'" + C.tipPy(sites) + "' object has no attribute 'setdefault'");
  setdefault(sites, site, new Map());
  setdefault(pr, 'default_site', site);
  const s = I(sites, site);
  const changed = [pct('площадка «%s»', [site])];
  if (kv.has('tz')) {
    const z = resolve_zone(kv.get('tz'));
    if (!T(z)) {
      throw new Refusal(10, 'TZ', work(pct('«%s» — не пояс. Спроси человека ещё раз: смещение от Москвы, например '
        + '«МСК+2».', [kv.get('tz')])));
    }
    get_tz(z);
    s.set('time_zone', z);
    changed.push(pct('пояс %s', [z]));
  }
  if (kv.has('day_start')) {
    if (!valid_hm(kv.get('day_start'))) {
      throw new Refusal(10, 'TIME', work(pct('«%s» — не время ЧЧ:ММ. Спроси человека ещё раз.', [kv.get('day_start')])));
    }
    s.set('day_start', norm_hm(kv.get('day_start')));
    changed.push(pct('сутки с %s', [s.get('day_start')]));
  }
  if (kv.has('shifts')) {
    const sh = re.split('[,; ]+', kv.get('shifts')).filter((x) => str.strip(x)).map((x) => str.strip(x));
    if (!sh.length || !sh.every((x) => valid_hm(x))) {
      throw new Refusal(10, 'TIME', work('Смены — начала через запятую, ЧЧ:ММ, например 08:00,20:00.'));
    }
    s.set('shifts', [...new Set(sh.map(norm_hm))].sort(cmpPy));
    changed.push(pct('смены %s', [s.get('shifts').join(', ')]));
  }
  if (kv.has('night_shift')) {
    const v = g(NOCH, kv.get('night_shift'));
    if (!T(v)) throw new Refusal(10, 'NIGHT', work('night_shift — «начала» или «окончания».'));
    s.set('night_shift', v);
    changed.push(E.NIGHT_TEXT.get(v));
  }
  for (const [k, v] of kv) {
    if (k.startsWith('clock.')) {
      const role = k.slice(k.indexOf('.') + 1);
      if (!['downtime', 'maintenance', 'sensors'].includes(role)) {
        throw new Refusal(11, 'USAGE', work('clock.<выгрузка>: downtime, maintenance или sensors.'));
      }
      const z = v === 'local' || v === 'местное' ? 'local' : resolve_zone(v);
      if (!T(z)) throw new Refusal(10, 'TZ', work(pct('«%s» — не пояс: local, UTC или «МСК+N».', [v])));
      setdefault(s, 'source_clocks', new Map()).set(role, z);
      changed.push(pct('часы выгрузки %s: %s', [role, z]));
    }
  }
  ensure(ospath.dirname(p));
  write_json(p, pr);
  return [p, changed];
}

const smenaKlyuch = (x) => C.pyInt(C.srez(x, 0, 2)) * 60 + C.pyInt(C.srez(x, 3));

/** Правила площадки для счёта: пояс, сутки, смены, часы выгрузок. */
function site_rules(pr, site) {
  const s0 = G(T(G(pr, 'sites')) ? G(pr, 'sites') : new Map(), site);
  const s = T(s0) ? s0 : new Map();
  const tzname = I(s, 'time_zone');
  const tz = get_tz(tzname);
  const day = I(s, 'day_start');
  const sh = T(G(s, 'shifts')) ? pobhod(G(s, 'shifts')).slice() : [];
  const kl = sh.map((x) => [smenaKlyuch(x), x]);
  kl.sort((a, b) => a[0] - b[0]);
  return M([['site', site], ['tzname', tzname], ['tz', tz], ['day_start', day],
    ['night', T(G(s, 'night_shift')) ? G(s, 'night_shift') : 'start'], ['night_given', T(G(s, 'night_shift'))],
    ['shifts', kl.map((x) => x[1])], ['clocks', T(G(s, 'source_clocks')) ? G(s, 'source_clocks') : new Map()]]);
}

/** Пояс часов выгрузки → [пояс или null, слова]. Не объявлен — null: по времени с другими не сопоставлять. */
function clock(rules, role) {
  const z = G(I(rules, 'clocks'), role);
  if (!T(z)) return [null, 'не объявлены в профиле'];
  if (z === 'local') return [I(rules, 'tz'), pct('местное время площадки (%s)', [I(rules, 'tzname')])];
  return [get_tz(z), z];
}

Object.assign(E, { apply_set, site_rules, clock });

// ---------------------------------------------------------------- чтение таблиц

function fold(name) {
  const t = str.lower(str.strip(C.strVse(name))).split('ё').join('е');
  return str.strip(re.sub('[^0-9a-zа-я]+', ' ', t));
}

/** CSV по общему разбору набора (razbor): кодировка и разделитель — по файлу; пустые строки — прочь. sep — список,
 *  куда положить разделитель (по нему — знак дроби файла: «;» — запятая). */
function read_csv(put, sep = null) {
  const t = Z.chitat_csv(put);
  if (sep !== null) sep.push(t.razdelitel);
  return t.stroki.filter((r) => r.some((c) => str.strip(c)));
}

/** Каждый лист XLSX — своя таблица, по общему разбору набора (с защитой от «бомб»). */
function read_xlsx(put) {
  return Z.chitat_knigu(put).map(([imya, rows]) => [pct('%s:%s', [ospath.basename(put), imya]), rows]);
}

E.HEADS = M([
  ['ticket', ['заявка', 'номер заявки', 'maintenance wo', 'заявка на ремонт']],
  ['asset', ['инв номер', 'инвентарный номер', 'asset', 'asset id', 'оборудование']],
  ['kind', ['вид', 'вид ремонта', 'kind']],
  ['opened', ['открыта', 'дата открытия', 'opened', 'opened at']],
  ['closed', ['закрыта', 'дата закрытия', 'closed', 'closed at']],
  ['reason', ['причина', 'reason', 'reason code', 'код причины']],
  ['notes', ['что сделано', 'closeout notes', 'выполненные работы', 'описание работ']],
  ['name', ['наименование', 'description', 'name', 'название']],
  ['model', ['модель', 'model', 'марка']],
  ['area', ['участок', 'area']],
  ['start', ['start', 'начало', 'started at', 'время начала']],
  ['end', ['end', 'окончание', 'ended at', 'конец', 'время окончания']],
  ['minutes', ['minutes', 'минут', 'минуты', 'длительность мин']],
  ['comment', ['comment', 'комментарий', 'reason text']],
  ['file', ['файл']],
  ['formed', ['сформирован', 'сформирована']],
  ['time', ['время', 'time', 'timestamp', 'метка времени']],
]);

function columns(header) {
  const cols = new Map();
  header.forEach((h, i) => {
    const f = fold(h);
    for (const [field, names] of E.HEADS) {
      if (names.includes(f) && !cols.has(field)) cols.set(field, i);
    }
  });
  return cols;
}

function role_of(cols) {
  const est = (...k) => k.every((x) => cols.has(x));
  if (est('file', 'formed')) return 'manifest';
  if (est('ticket', 'asset', 'opened')) return 'maintenance';
  if (est('asset', 'start')) return 'downtime';
  if (est('asset', 'name')) return 'assets';
  if (cols.has('time')) return 'sensors';
  return null;
}

Object.assign(E, { fold, read_csv, read_xlsx, columns, role_of });

/** Выгрузки одной папки или набора: заявки на ремонт, справочник оборудования, простои, датчики, манифест. */
class Sources {
  constructor() {
    this.origin = '';
    this.maintenance = []; this.downtime = []; this.sensors = [];
    this.assets = new Map();
    this.has_model = false;
    this.files = new Map(); this.paths = new Map(); this.formed = new Map(); this.skew = [];
  }

  /** Когда сформирована выгрузка → [наивное время, откуда известно] или [null, '']. */
  formed_at(role) {
    const name = g(this.files, role);
    if (!T(name)) return [null, ''];
    if (this.formed.has(name)) return [this.formed.get(name), 'по описи выгрузок'];
    const p = g(this.paths, role);
    if (T(p) && ospath.exists(p)) return [dt.PyDateTime.fromtimestamp(ospath.getmtime(p)), 'по времени файла'];
    return [null, ''];
  }

  /** Сверка часов набора нашла сдвиг между этими выгрузками → описание или null. */
  skewed(...roles) {
    const names = new Set(roles.map((r) => g(this.files, r)).filter((x) => x !== null));
    for (const c of this.skew) {
      const src = T(G(c, 'sources')) ? pobhod(G(c, 'sources')) : [];
      src.forEach(C.heshiruemoe);
      if (src.some((x) => names.has(x)) || !names.size) {
        return pct('сверка часов набора данных нашла сдвиг %s ч между %s', [G(c, 'offset_hours'), pjoin(' и ', src)]);
      }
    }
    return null;
  }
}
E.Sources = Sources;

function _cell(row, cols, field) {
  const i = g(cols, field);
  return i !== null && i < row.length ? str.strip(row[i]) : '';
}

function load_folder(folder) {
  const src = new Sources();
  src.origin = pct('папка выгрузок %s', [show(folder)]);
  const tables = [];
  for (const fn of os_(() => fs.readdirSync(folder), folder).sort(cmpPy)) {
    const p = ospath.join(folder, fn);
    const low = str.lower(fn);
    try {
      if (low.endsWith('.csv') || low.endsWith('.txt')) {
        const sep = [];
        tables.push([fn, read_csv(p, sep), p, sep[0]]);
      } else if (low.endsWith('.xlsx')) {
        for (const [n, rows] of read_xlsx(p)) tables.push([n, rows, p, null]);
      }
    } catch (e) {     // Z.Otkaz — ValueError: нечитаемый файл не берём
      if (lovim(e, ['OSError', 'ValueError', 'KeyError']) || (e && typeof e.code === 'string')) continue;
      throw e;
    }
  }
  for (const [name, rows, put, razd] of tables) {
    if (!rows.length) continue;
    const cols = columns(rows[0]);
    const role = role_of(cols);
    if (role === null) continue;
    const signs = role === 'sensors' ? Z.znaki_stolbcov(rows.slice(1), razd) : new Map();
    if (role !== 'sensors' && !src.files.has(role)) {
      src.files.set(role, name);
      src.paths.set(role, put);
    }
    const zanyato = new Set(cols.values());
    rows.slice(1).forEach((r, k) => {
      const ref = pct('%s:%d', [name, k + 2]);
      const c = (f) => _cell(r, cols, f);
      if (role === 'manifest') {
        const d = parse_dt(c('formed'));
        if (c('file') && d) src.formed.set(c('file'), d);
      } else if (role === 'maintenance') {
        src.maintenance.push(M([['ticket', c('ticket')], ['asset', c('asset')], ['kind', c('kind')], ['opened', c('opened')],
          ['closed', c('closed')], ['reason', c('reason')], ['notes', c('notes')], ['ref', ref]]));
      } else if (role === 'assets') {
        src.has_model = src.has_model || cols.has('model');
        setdefault(src.assets, c('asset'), M([['name', c('name')], ['model', c('model')], ['area', c('area')], ['ref', ref]]));
      } else if (role === 'downtime') {
        src.downtime.push(M([['asset', c('asset')], ['start', c('start')], ['end', c('end')], ['minutes', c('minutes')],
          ['reason', c('reason')], ['comment', c('comment')], ['ref', ref]]));
      } else if (role === 'sensors') {
        // значение по знаку дроби столбца («1,250» рядом с «0,875» — дробь); спорное без подсказки не
        // выбрасывается молча, а называется в разборе (проверка Fable 07.12)
        const vals = new Map(), spor = new Map();
        rows[0].forEach((h, i) => {
          if (zanyato.has(i) || i >= r.length || !str.strip(r[i])) return;
          let v;
          try {
            v = Z.chislo(r[i], g(signs, i));
          } catch (e) {
            if (!(e instanceof Z.Otkaz)) throw e;
            if (Z.chteniya(r[i]).length === 2) spor.set(str.strip(h), str.strip(r[i]));
            return;
          }
          if (v !== null && v !== undefined) vals.set(str.strip(h), v);
        });
        src.sensors.push(M([['file', name], ['time', c('time')], ['asset', c('asset')], ['values', vals], ['disputed', spor],
          ['ref', ref]]));
      }
    });
  }
  return src;
}

const ili = (x, d) => (T(x) ? x : d);

/** Набор данных компании (договор consolidated-dataset) → те же поля, что из папки. */
function load_dataset(put) {
  const d = read_json(put);
  if (!C.ravno(G(d, 'contract_version'), E.DATASET_VERSION)) {
    throw new Refusal(10, 'DATASET', say(pct('Набор данных компании %s — версии %s, программа знает %s. Пересоберите набор '
      + 'командой модуля данных компании.', [show(put), G(d, 'contract_version'), E.DATASET_VERSION])));
  }
  const src = new Sources();
  src.origin = pct('набор данных компании %s', [show(put)]);
  const tabs = ili(G(d, 'tabs'), new Map());
  for (const f of pobhod(ili(G(d, 'freshness'), []))) {
    const when = parse_dt(G(f, 'formed'));
    if (T(G(f, 'file')) && when) src.formed.set(I(f, 'file'), when.replace({ tzinfo: null }));
  }
  const fname = (row) => {
    const s = C.strVse(ili(G(row, 'source_ref'), ''));
    const i = s.lastIndexOf(':');
    return i < 0 ? s : s.slice(0, i);
  };
  for (const r of pobhod(ili(G(tabs, 'maintenance_work_orders'), []))) {
    setdefault(src.files, 'maintenance', fname(r));
    src.maintenance.push(M([
      ['ticket', ili(G(r, 'maintenance_wo'), '')], ['asset', ili(G(r, 'asset_id'), ili(G(r, 'asset_id_verbatim'), ''))],
      ['kind', ili(G(r, 'kind'), '')], ['opened', ili(G(r, 'opened_at'), '')], ['closed', ili(G(r, 'closed_at'), '')],
      ['reason', ili(G(r, 'reason'), '')], ['notes', ili(G(r, 'closeout_notes'), '')], ['ref', G(r, 'source_ref')]]));
  }
  for (const r of pobhod(ili(G(tabs, 'assets'), []))) {
    src.has_model = true;
    setdefault(src.assets, G(r, 'asset_id'), M([['name', ili(G(r, 'description'), '')], ['model', ili(G(r, 'model'), '')],
      ['area', ili(G(r, 'area'), '')], ['ref', G(r, 'source_ref')]]));
  }
  for (const r of pobhod(ili(G(tabs, 'downtime_events'), []))) {
    setdefault(src.files, 'downtime', fname(r));
    src.downtime.push(M([
      ['asset', ili(G(r, 'asset_id'), ili(G(r, 'asset_id_verbatim'), ''))], ['start', ili(G(r, 'started_at'), '')],
      ['end', ili(G(r, 'ended_at'), '')], ['minutes', G(r, 'minutes')], ['reason', ili(G(r, 'reason_code'), '')],
      ['comment', ili(G(r, 'comment'), '')], ['ref', G(r, 'source_ref')]]));
  }
  for (const c of pobhod(ili(G(d, 'clock_checks'), []))) {
    if (G(c, 'state') === 'skew') src.skew.push(c);
  }
  return src;
}

/** По порядку: exports=, своя папка выгрузок, набор данных компании, выгрузки отчёта цеха. */
function find_sources(kv) {
  if (T(G(kv, 'exports'))) {
    if (!ospath.isdir(kv.get('exports'))) throw new Refusal(12, 'ENV', say(pct('Папки с выгрузками нет: %s.', [show(kv.get('exports'))])));
    return load_folder(kv.get('exports'));
  }
  const pusta = (p) => !ospath.isdir(p) || !os_(() => fs.readdirSync(p), p).length;
  const own = ospath.join(data_dir(), 'выгрузки');
  if (!pusta(own)) return load_folder(own);
  const ds = ospath.join(mod_dir(C.DATA), 'набор.json');
  if (ospath.exists(ds)) return load_dataset(ds);
  const shop = ospath.join(shop_dir(), 'выгрузки');
  if (!pusta(shop)) return load_folder(shop);
  const src = new Sources();
  src.origin = 'выгрузок нет';
  return src;
}

function file_age_days(formed, now_naive) {
  if (formed === null || formed === undefined) return null;
  return now_naive.date().sub(formed.date()).days;
}

function now_local(kv, tz) {
  if (T(G(kv, 'now'))) {
    const d = parse_dt(kv.get('now'));
    if (d === null) throw new Refusal(11, 'USAGE', work('now= — время с поясом, например 2026-12-05T07:30:00+05:00.'));
    return (d.tzinfo ? d : d.replace({ tzinfo: tz })).astimezone(tz);
  }
  return dt.PyDateTime.now(tz);
}

Object.assign(E, { _cell, load_folder, load_dataset, find_sources, file_age_days, now_local });
