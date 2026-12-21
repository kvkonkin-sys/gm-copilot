'use strict';
// Профиль для цеха на JS — перенос profile.py (эталон — он, рядом; правила — в его шапке): общее — из общего профиля
// предприятия (_Моды/enterprise/profile.json), где оно задано, иначе из своего profile.json; своё у цеха — коды
// плановых остановок, коды «без причины», одобренные приведения номенклатуры. Профиль — Map, как dict у Python;
// ставка, названная человеком (parse_num — float), пишется PyFloat: json печатает «12000.0», как Python.
const C = require('./common.cjs');
const { imya, otkaz, soglasie } = require('./soglasie.cjs');

const { PyError, PyFloat, str, dt, ospath } = C._sovm;
const { Refusal, T, g, G, I, M, setdefault, pct, strVse, cmpPy, lovim, ask, data_dir, papka_moda, norm_hm,
  parse_date, parse_num, read_json, resolve_zone, say, show, valid_hm, work, write_json, makedirs, N } = C;

const E = module.exports;

E.PROFILE_FILE = 'profile.json';
E.PROFILE_VERSION = 1;
E.RATE_DAYS = 90;                    // срок годности ставки простоя по умолчанию, как у ставок Co-CFO
E.NIGHT = M([['start', 'start'], ['начала', 'start'], ['начало', 'start'], ['к суткам начала', 'start'], ['старта', 'start'],
  ['end', 'end'], ['окончания', 'end'], ['окончание', 'end'], ['конца', 'end'], ['к суткам окончания', 'end']]);
E.NIGHT_TEXT = M([['start', 'ночная смена — к суткам начала'], ['end', 'ночная смена — к суткам окончания']]);
E.RATE_KINDS = M([['confirmed', 'confirmed'], ['подтверждена', 'confirmed'], ['placeholder', 'placeholder'],
  ['условная', 'placeholder'], ['заглушка', 'placeholder']]);
E.DEFAULT_PPR = ['ППР', 'ПЛАНОВЫЙ РЕМОНТ', 'ТО'];
E.DEFAULT_UNCODED = ['прочее', 'прочие', 'другое', 'другое (указать)', 'без причины', 'other', '-', '—'];
E.CLOCK_ROLES = ['downtime', 'output', 'maintenance', 'ncrs'];
E.LOCAL_KEYS = ['ppr_codes', 'uncoded_codes', 'approved'];     // своё у цеха: всегда в своём файле
E.SITE_FIELDS = ['time_zone', 'day_start', 'shifts', 'night_shift'];
E.ROLE_SYSTEM = M([['downtime', 'mes'], ['output', 'mes'], ['maintenance', 'cmms'], ['ncrs', 'qms']]);
// ключи своего «profile set» → ключи общего профиля предприятия
E.TO_ENTERPRISE = M([['company', 'company'], ['site', 'site'], ['tz', 'tz'], ['day_start', 'day_start'], ['shifts', 'shifts'],
  ['night_shift', 'night_shift'], ['rate', 'rate.downtime'], ['rate_date', 'rate.downtime.date'],
  ['rate_source', 'rate.downtime.source'], ['rate_kind', 'rate.downtime.state'], ['rate_by', 'by']]);
E.NEXT_DAY_TEXT = 'повтори shop.py day';

const ili = (x, d) => (T(x) ? x : d);
const nul = (x) => x === null || x === undefined;

// int(x) Python: float — к нулю, строка — по цифрам, иначе ValueError/TypeError
function pint(x) {
  if (typeof x === 'boolean') return x ? 1 : 0;
  if (x instanceof PyFloat || typeof x === 'number') return Math.trunc(N(x)) || 0;
  if (typeof x === 'string') return C.pyInt(x);
  throw new PyError('TypeError', "int() argument must be a string, a bytes-like object or a real number, not '" + C.tipPy(x) + "'");
}

const profile_path = () => ospath.join(data_dir(), E.PROFILE_FILE);
/** Общий профиль предприятия: в базе знаний продукта, иначе запасная папка рабочей папки. */
const enterprise_path = () => ospath.join(papka_moda(C.KB, 'enterprise'), 'profile.json');
const uses_enterprise = (pr) => T(G(ili(G(pr, '_sources'), new Map()), 'enterprise'));

/** Ставка простоя общего профиля → запись ставки цеха (руб/ч, дата, срок в днях, источник, условная или нет). */
function _rate_from_enterprise(r) {
  const out = M([['rub_per_hour', I(r, 'value')], ['source', G(r, 'source')], ['confirmed_by', G(r, 'by')],
    ['kind', C.ravno(G(r, 'state'), 'confirmed') && imya(G(r, 'by')) ? 'confirmed' : 'placeholder']]);
  const d = parse_date(ili(G(r, 'date'), ''));
  if (d) {
    out.set('date', d.isoformat());
    const until = parse_date(ili(G(r, 'valid_until'), ''));
    out.set('valid_days', until ? until.sub(d).days : E.RATE_DAYS);
    if (C.ravno(G(r, 'state'), 'expired') || out.get('valid_days') <= 0) out.set('valid_days', -1);   // снята человеком — то же, что истекла
  }
  return out;
}

// dict(v) Python: словарь — копия, иначе ошибка
function kopiya(v) {
  if (v instanceof Map) return new Map(v);
  if (Array.isArray(v)) {
    for (const x of v) {
      if (typeof x === 'string' ? Array.from(x).length !== 2 : !Array.isArray(x) || x.length !== 2) {
        throw new PyError('ValueError', 'dictionary update sequence element #0 has length ' + (typeof x === 'string'
          ? Array.from(x).length : Array.isArray(x) ? x.length : 1) + '; 2 is required');
      }
    }
    return new Map(v.map((x) => (typeof x === 'string' ? Array.from(x) : x)));
  }
  throw new PyError('TypeError', "'" + C.tipPy(v) + "' object is not iterable");
}

const SLOVA_POLEY = M([['time_zone', 'пояс'], ['day_start', 'начало суток'], ['shifts', 'смены'], ['night_shift', 'ночная смена']]);

/** Свой профиль цеха + общий профиль предприятия: общее — из общего, где оно задано; иначе — своё. */
function merge_enterprise(own, ent) {
  const pr = new Map(own);
  pr.set('sites', new Map(C.pitems(ili(G(own, 'sites'), new Map())).map(([k, v]) => [k, kopiya(v)])));
  const fields = [];
  if (T(G(ent, 'company'))) {
    pr.set('company', ent.get('company'));
    fields.push('предприятие');
  }
  if (T(G(ent, 'default_site'))) pr.set('default_site', ent.get('default_site'));
  for (const [site, es] of C.pitems(ili(G(ent, 'sites'), new Map()))) {
    const s = setdefault(pr.get('sites'), site, new Map());
    for (const f of E.SITE_FIELDS) {
      if (T(G(es, f))) {
        s.set(f, es.get(f));
        fields.push(pct('%s площадки «%s»', [SLOVA_POLEY.get(f), site]));
      }
    }
    for (const [role, cat] of E.ROLE_SYSTEM) {
      const z = G(ili(G(ili(G(ent, 'systems'), new Map()), cat), new Map()), 'zone');
      if (T(z)) setdefault(s, 'source_clocks', new Map()).set(role, z);
    }
  }
  const r = ili(G(ili(G(ent, 'rates'), new Map()), 'downtime'), new Map());
  if (!nul(G(r, 'value'))) {
    pr.set('downtime_rate', _rate_from_enterprise(r));
    fields.push('ставка простоя');
  }
  pr.set('_sources', M([['enterprise', enterprise_path()], ['own', profile_path()], ['fields', fields]]));
  return pr;
}

const empty = () => M([['profile_version', E.PROFILE_VERSION], ['company', null], ['default_site', null], ['sites', new Map()],
  ['downtime_rate', null], ['ppr_codes', E.DEFAULT_PPR.slice()], ['uncoded_codes', E.DEFAULT_UNCODED.slice()],
  ['approved', new Map()]]);

function load_own() {
  const p = profile_path();
  if (!ospath.exists(p)) return empty();
  let pr;
  try {
    pr = read_json(p);
  } catch (e) {
    if (!lovim(e, ['OSError', 'ValueError'])) throw e;
    pr = null;
  }
  if (!(pr instanceof Map)) {     // испорчен или поверх записан чужой файл: понятный отказ, а не сбой
    throw new Refusal(10, 'PROFILE', say(
      'Профиль цеха испорчен — его нельзя прочитать. Ничего не посчитано. Если есть копия профиля, верните '
      + 'её; если нет — настройки цеха (пояс, начало суток, смены, ставку простоя) нужно назвать заново.',
      pct('Для того, кто ведёт модуль (человеку не пересказывай): файл профиля — %s. Больше ничего не делай: '
        + 'профиль сам не переписывай и свои файлы в папку цеха не клади.\n', [show(p)])));
  }
  const base = empty();
  for (const [k, v] of pr) base.set(k, v);
  return base;
}

// type(e).__name__ ошибки чтения
function imyaOshibki(e) {
  if (e instanceof PyError) return e.pyType;
  if (C.oshibkaOs(e)) return C.imyaOshibki(e);
  return (e && e.name) || 'Error';
}

/** Профиль для счёта: общий профиль предприятия поверх своего файла; общего нет — свой файл, как раньше. */
function load() {
  const own = load_own();
  const e = enterprise_path();
  if (!ospath.exists(e)) {
    C.SETTER = 'shop.py profile set';
    return own;
  }
  let ent;
  try {
    ent = read_json(e);
  } catch (err) {
    if (!lovim(err, ['OSError', 'ValueError'])) throw err;
    throw new Refusal(10, 'PROFILE', say(pct('Профиль предприятия %s не читается (%s). Ничего не посчитано.', [
      show(e), imyaOshibki(err)])));
  }
  C.ENTERPRISE_SET = C.enterprise_set();
  C.SETTER = C.ENTERPRISE_SET;
  return merge_enterprise(own, ent instanceof Map ? ent : new Map());
}

/** Записать свой файл цеха. При общем профиле — только своё у цеха (коды и приведения). */
function save(pr) {
  const p = profile_path();
  makedirs(ospath.dirname(p));
  if (uses_enterprise(pr)) {
    const own = load_own();
    for (const k of E.LOCAL_KEYS) own.set(k, G(pr, k));
    write_json(p, own);
  } else {
    write_json(p, new Map([...pr].filter(([k]) => k !== '_sources')));
  }
  return p;
}

// a.split('=', 1)[1] Python: без «=» — IndexError
function znachenie(a) {
  const i = a.indexOf('=');
  if (i < 0) throw new PyError('IndexError', 'list index out of range');
  return a.slice(i + 1);
}

/** «profile set» с общими ключами при общем профиле → команда записи в профиль предприятия (или null). */
function enterprise_redirect(args) {
  const shared = [], rest = [];
  for (const a of args) {
    const k = a.split('=')[0];
    if (E.TO_ENTERPRISE.has(k)) shared.push(a.includes('=') ? pct('%s=%s', [E.TO_ENTERPRISE.get(k), znachenie(a)]) : a);
    else if (k.startsWith('clock.') && T(g(E.ROLE_SYSTEM, k.slice(6)))) {
      shared.push(pct('system.%s.zone=%s', [E.ROLE_SYSTEM.get(k.slice(6)), znachenie(a)]));
    } else if (k === 'rate_days') shared.push(pct('rate.downtime.until=<дата: дата ставки + %s дн.>', [znachenie(a)]));
    else rest.push(a);
  }
  if (!shared.length) return null;
  const cmd = C.ENTERPRISE_SET || C.enterprise_set();
  let t;
  if (cmd) {
    t = pct('Площадки, пояс, смены, часы систем и ставку простоя ведёт общий профиль предприятия (%s). Запиши туда: '
      + '%s %s', [show(enterprise_path()), cmd, shared.join(' ')]);
  } else {
    t = pct('Площадки, пояс, смены, часы систем и ставку простоя ведёт общий профиль предприятия (%s), а его '
      + 'программы в наборе нет — скажи человеку, что это записывается в профиль предприятия, и остановись.',
    [show(enterprise_path())]);
  }
  if (rest.length) t += '\nОстальное — своё у цеха: shop.py profile set ' + rest.join(' ');
  return t + '\nПотом повтори прежнюю команду цеха.';
}

function site_name(pr, wanted = null) {
  if (T(wanted)) return wanted;
  if (T(G(pr, 'default_site'))) return pr.get('default_site');
  const sites = ili(G(pr, 'sites'), new Map());
  if (C.pobhod(sites).length === 1) return C.pobhod(pr.get('sites'))[0];
  return null;
}

/** Первое, чего не хватает для отчёта, — вопросом человеку (по одному). null — всё есть. */
function missing_question(pr, site, then, shift_hint = null) {
  if (!T(site)) {
    return ask('Как называется площадка (цех, производство), по которой строим утренний отчёт? Имя пойдёт в названия '
      + 'файлов отчёта.', 'site', then);
  }
  const s = ili(G(ili(G(pr, 'sites'), new Map()), site), new Map());
  if (!T(G(s, 'time_zone'))) {
    return ask(pct('В каком часовом поясе работает площадка «%s»? Можно городом («Екатеринбург»), смещением от '
      + 'Москвы («МСК+2») или именем пояса («Asia/Yekaterinburg»). Без пояса сутки и смены не '
      + 'посчитать, а угадывать его я не буду.', [site]), 'tz', then);
  }
  if (!T(G(s, 'day_start'))) {
    const hint = T(shift_hint) ? pct(' В выгрузке выпуска смены начинаются в %s.', [C.pjoin(' и ', shift_hint)]) : '';
    return ask(pct('Во сколько начинаются производственные сутки на площадке «%s» (например, 08:00)?%s', [site, hint]),
      'day_start', then);
  }
  if (!T(G(s, 'night_shift'))) {
    return ask('Смена, которая переходит через полночь, относится к суткам, в которые она началась, или к '
      + 'суткам, в которые закончилась? Ответьте одним словом: «начала» или «окончания».', 'night_shift', then);
  }
  return null;
}

// x.strip() Python: не строка — AttributeError
function sstrip(x) {
  if (typeof x !== 'string') throw new PyError('AttributeError', "'" + C.tipPy(x) + "' object has no attribute 'strip'");
  return str.strip(x);
}

E.SET_KEYS = ['company', 'site', 'tz', 'day_start', 'shifts', 'night_shift', 'rate', 'rate_date', 'rate_source', 'rate_kind',
  'rate_days', 'rate_by', 'ppr_codes', 'uncoded_codes'];

/** profile set ключ=значение … → [профиль, что изменено]. Неверное значение — отказ с переспросом. */
function apply_set(pr, kv) {
  const changed = [];
  const site = ili(G(kv, 'site'), site_name(pr));
  if (kv.has('company')) {
    pr.set('company', kv.get('company'));
    changed.push(pct('предприятие: %s', [kv.get('company')]));
  }
  if (T(G(kv, 'site'))) {
    setdefault(setdefault(pr, 'sites', new Map()), site, new Map());
    if (!T(G(pr, 'default_site'))) pr.set('default_site', site);
    changed.push(pct('площадка: %s', [site]));
  }
  const site_keys = [...kv.keys()].filter((k) => ['tz', 'day_start', 'shifts', 'night_shift'].includes(k) || k.startsWith('clock.'));
  if (site_keys.length && !T(site)) {
    throw new Refusal(10, 'SITE', work('Площадка не задана: добавь в команду site=<имя площадки> (спроси человека, '
      + 'если имени нет).'));
  }
  const s = site_keys.length ? setdefault(setdefault(pr, 'sites', new Map()), site, new Map()) : null;
  if (kv.has('tz')) {
    const z = resolve_zone(kv.get('tz'));
    if (!z) {
      throw new Refusal(10, 'TZ', ask(pct('Не понял пояс «%s». Назовите город площадки, смещение от Москвы '
        + '(«МСК+2») или имя пояса («Asia/Yekaterinburg»).', [kv.get('tz')]), 'tz',
      'повтори команду, которая спросила пояс'));
    }
    s.set('time_zone', z);
    changed.push(pct('пояс площадки %s: %s', [site, z]));
  }
  if (kv.has('day_start')) {
    if (!valid_hm(kv.get('day_start'))) {
      throw new Refusal(10, 'DAYSTART', ask('Начало суток нужно временем ЧЧ:ММ, например 08:00. Во сколько '
        + 'начинаются производственные сутки?', 'day_start', 'повтори команду, которая спросила начало суток'));
    }
    s.set('day_start', norm_hm(kv.get('day_start')));
    changed.push(pct('сутки с %s', [s.get('day_start')]));
  }
  if (kv.has('shifts')) {
    const sh = kv.get('shifts').split(';').join(',').split(',').map((x) => str.strip(x)).filter((x) => x);
    if (!sh.length || !sh.every((x) => valid_hm(x))) {
      throw new Refusal(10, 'SHIFTS', work('Смены — начала через запятую, ЧЧ:ММ: shifts=08:00,20:00.'));
    }
    s.set('shifts', [...new Set(sh.map(norm_hm))].sort(cmpPy));
    changed.push(pct('смены: %s', [s.get('shifts').join(', ')]));
  }
  if (kv.has('night_shift')) {
    const v = g(E.NIGHT, str.lower(sstrip(kv.get('night_shift'))));
    if (!v) {
      throw new Refusal(10, 'NIGHT', ask('Ответьте одним словом: ночная смена относится к суткам «начала» или '
        + '«окончания»?', 'night_shift', 'повтори команду, которая спросила про ночную смену'));
    }
    s.set('night_shift', v);
    changed.push(E.NIGHT_TEXT.get(v));
  }
  for (const k of kv.keys()) {
    if (!k.startsWith('clock.')) continue;
    const role = k.slice(6);
    if (!E.CLOCK_ROLES.includes(role)) {
      throw new Refusal(11, 'USAGE', work(pct('clock.<выгрузка>: одна из %s.', [E.CLOCK_ROLES.join(', ')])));
    }
    const v = sstrip(kv.get(k));
    const z = ['local', 'местное', 'местный'].includes(str.lower(v)) ? 'local' : resolve_zone(v);
    if (!z) throw new Refusal(10, 'TZ', work(pct('Пояс часов выгрузки «%s» не понят: local, UTC или имя пояса.', [v])));
    setdefault(s, 'source_clocks', new Map()).set(role, z);
    changed.push(pct('часы выгрузки %s: %s', [role, z]));
  }
  if ([...kv.keys()].some((k) => k.startsWith('rate'))) {
    const r = ili(G(pr, 'downtime_rate'), new Map());
    if (kv.has('rate')) {
      const v = parse_num(kv.get('rate'));
      if (v === null || v <= 0) throw new Refusal(10, 'RATE', work('Ставка простоя — число рублей в час, больше нуля: rate=12000.'));
      if (!C.ravno(v, G(r, 'rub_per_hour'))) r.delete('confirmed_by');  // новое значение подтверждает тот, кто его назвал
      r.set('rub_per_hour', new PyFloat(v));
    }
    if (kv.has('rate_date')) {
      const d = parse_date(kv.get('rate_date'));
      if (!d) throw new Refusal(10, 'RATE', work('Дата ставки — ГГГГ-ММ-ДД или ДД.ММ.ГГГГ.'));
      r.set('date', d.isoformat());
    }
    if (kv.has('rate_source')) r.set('source', kv.get('rate_source'));
    let want = null;
    if (kv.has('rate_kind')) {
      want = g(E.RATE_KINDS, str.lower(sstrip(kv.get('rate_kind'))));
      if (!want) throw new Refusal(10, 'RATE', work('rate_kind — confirmed (подтверждена) или placeholder (условная).'));
    }
    if (kv.has('rate_days')) {
      const v = parse_num(kv.get('rate_days'));
      if (v === null || v <= 0) throw new Refusal(10, 'RATE', work('Срок годности ставки — число дней: rate_days=90.'));
      r.set('valid_days', Math.trunc(v));
    }
    if (kv.has('rate_by') && imya(kv.get('rate_by'))) r.set('confirmed_by', kv.get('rate_by'));
    // подтверждена — только с именем того, кто подтвердил; без имени — условная (вопрос об имени задаёт shop.py)
    if (!imya(G(r, 'confirmed_by'))) {
      r.delete('confirmed_by');
      r.set('kind', 'placeholder');
    } else if (want) r.set('kind', want);
    else if (kv.has('rate_by') || !T(G(r, 'kind'))) r.set('kind', 'confirmed');
    setdefault(r, 'valid_days', E.RATE_DAYS);
    pr.set('downtime_rate', r);
    changed.push(pct('ставка простоя: дата %s, источник %s, %s', [ili(G(r, 'date'), 'не указана'),
      ili(G(r, 'source'), 'не указан'), C.ravno(I(r, 'kind'), 'placeholder') ? 'условная, не подтверждена'
        : pct('подтверждена (%s)', [I(r, 'confirmed_by')])]));
  }
  for (const k of ['ppr_codes', 'uncoded_codes']) {
    if (kv.has(k)) {
      pr.set(k, kv.get(k).split(',').map((x) => str.strip(x)).filter((x) => x));
      changed.push(pct('%s: %s', [k, pr.get(k).join(', ')]));
    }
  }
  const unknown = [...kv.keys()].filter((k) => !E.SET_KEYS.includes(k) && !k.startsWith('clock.'));
  if (unknown.length) {
    throw new Refusal(11, 'USAGE', work(pct('Неизвестные ключи профиля: %s. Ключи — в README модуля.', [unknown.join(', ')])));
  }
  return [pr, changed];
}

/** После «profile set» со ставкой: человек хотел подтвердить ставку, а имени нет или это не имя — вопрос об имени
 *  (ставка уже записана условной). null — спрашивать нечего. */
function rate_name_question(pr, kv) {
  const r = ili(G(pr, 'downtime_rate'), new Map());
  const asked = kv.has('rate_by') || g(E.RATE_KINDS, str.lower(str.strip(strVse(ili(G(kv, 'rate_kind'), ''))))) === 'confirmed';
  if (!asked || C.ravno(G(r, 'kind'), 'confirmed')) return null;
  const bad = G(kv, 'rate_by');
  return ask(pct('Кто подтвердил ставку простоя? Назовите фамилию и имя%s. Пока имени нет, ставка не подтверждена.', [
    T(bad) ? pct(' — «%s» не имя', [bad]) : '']), 'rate_by', E.NEXT_DAY_TEXT);
}

/** Одобренное приведение номенклатуры: from to answer by. Одобрено — только голое «да» и имя; «нет» — ничего не
 *  записано; остальное — переспросить. → [профиль или null, слово: 'yes' | 'no']. */
function approve(pr, kv) {
  const frm = G(kv, 'from'), to = G(kv, 'to'), by = G(kv, 'by'), said = G(kv, 'answer');
  if (!(T(frm) && T(to))) {
    throw new Refusal(11, 'USAGE', work('profile approve from=<как в выгрузке> to=<код номенклатуры> answer=@otvet by=@by'));
  }
  const again = 'shop.py profile approve from=@from to=@to answer=@otvet by=@by';
  if (said === null) {
    throw new Refusal(10, 'ANSWER', work(pct('Нет слов человека: запиши его ответ на вопрос «%s» и «%s» — одна позиция?» '
      + 'дословно своим инструментом записи файла в .backlog/vvod/otvet.txt и повтори: %s', [frm, to, again])));
  }
  if (otkaz(said)) return [null, 'no'];
  if (!soglasie(said)) {
    throw new Refusal(10, 'ASK', ask(pct('«%s» и «%s» — одна позиция? Ответьте одним словом: «да» или «нет».', [frm, to]),
      'otvet', E.NEXT_DAY_TEXT, again));
  }
  if (!imya(by)) {
    throw new Refusal(10, 'BY', ask(pct('Кто подтверждает, что «%s» и «%s» — одна позиция? Назовите фамилию и имя.', [frm, to]),
      'by', E.NEXT_DAY_TEXT, again));
  }
  setdefault(pr, 'approved', new Map()).set(frm, M([['to', to], ['by', by], ['at', dt.PyDate.today().isoformat()]]));
  return [pr, 'yes'];
}

/** Ставка простоя на день прогона → [руб/ч или null, источник, пояснение]. Значение ставки наружу не идёт. */
function resolve_rate(pr, run_day) {
  const r = ili(G(pr, 'downtime_rate'), new Map());
  const v = G(r, 'rub_per_hour');
  if (!T(v)) return [null, 'unset', 'ставки простоя в профиле нет'];
  if (!T(G(r, 'date'))) return [null, 'undated', 'у ставки простоя нет даты — простой не оценён'];
  const d = parse_date(I(r, 'date'));
  if (d === null) return [null, 'undated', 'дата ставки простоя не читается — простой не оценён'];
  if (+d > +run_day) {
    return [null, 'future', pct('дата ставки простоя (%s) позже сегодняшней — ставке не доверяю, простой не оценён', [
      d.strftime('%d.%m.%Y')])];
  }
  const days = pint(ili(G(r, 'valid_days'), E.RATE_DAYS));
  const until = d.add(new dt.PyTimedelta({ days }));
  if (+run_day > +until) return [null, 'expired', pct('срок годности ставки простоя истёк (действовала %d дн.)', [days])];
  const src = ili(G(r, 'source'), 'источник не указан');
  if (C.ravno(G(r, 'kind'), 'placeholder')) return [v, 'placeholder', pct('ставка простоя условная, не подтверждена (%s)', [src])];
  if (!imya(G(r, 'confirmed_by'))) return [v, 'placeholder', pct('ставка простоя условная: кто подтвердил, не названо (%s)', [src])];
  return [v, 'confirmed', pct('ставка простоя подтверждена (%s%s)', [src, T(G(r, 'confirmed_by')) ? ', ' + strVse(I(r, 'confirmed_by')) : ''])];
}

/** Профиль словами: что есть и чего не хватает, и откуда взято. */
function summary(pr) {
  const srcs = ili(G(pr, '_sources'), new Map());
  let lines;
  if (T(G(srcs, 'enterprise'))) {
    lines = [pct('Настройки цеха — из общего профиля предприятия (%s): %s; своё у цеха (коды остановок, приведения '
      + 'номенклатуры) и то, чего в общем профиле нет, — из своего файла %s', [show(I(srcs, 'enterprise')),
      C.pjoin(', ', ili(G(srcs, 'fields'), [])) || 'пока ничего', show(profile_path())])];
  } else {
    lines = [pct('Профиль цеха: %s (общего профиля предприятия нет — всё из своего файла)', [
      profile_path().split(require('path').sep).join('/')])];
  }
  lines.push(pct('Предприятие: %s', [ili(G(pr, 'company'), 'не задано')]));
  if (!T(G(pr, 'sites'))) lines.push('Площадок нет.');
  for (const [name, s] of C.pitems(ili(G(pr, 'sites'), new Map()))) {
    lines.push(pct('Площадка «%s»%s: пояс %s; сутки с %s; смены %s; %s', [
      name, C.ravno(name, G(pr, 'default_site')) ? ' (по умолчанию)' : '',
      ili(G(s, 'time_zone'), 'НЕ ЗАДАН'), ili(G(s, 'day_start'), 'НЕ ЗАДАНО'),
      C.pjoin(', ', ili(G(s, 'shifts'), [])) || 'не заданы (берутся из выгрузки выпуска)',
      g(E.NIGHT_TEXT, G(s, 'night_shift'), 'правило ночной смены НЕ ЗАДАНО')]));
  }
  const r = G(pr, 'downtime_rate');
  if (T(r)) {
    lines.push(pct('Ставка простоя: есть; дата %s; срок годности %s дн.; источник %s; %s', [
      ili(G(r, 'date'), 'НЕ УКАЗАНА'), G(r, 'valid_days', E.RATE_DAYS), ili(G(r, 'source'), 'не указан'),
      C.ravno(G(r, 'kind'), 'placeholder') ? 'условная, не подтверждена' : 'подтверждена']));
  } else {
    lines.push('Ставка простоя: нет — простой в рублях не оценивается.');
  }
  lines.push(pct('Коды плановых остановок (ППР): %s', [C.pjoin(', ', ili(G(pr, 'ppr_codes'), []))]));
  lines.push(pct('Одобренных приведений номенклатуры: %d', [C.pobhod(ili(G(pr, 'approved'), new Map())).length]));
  return lines.join('\n');
}

Object.assign(E, { pint, profile_path, enterprise_path, uses_enterprise, _rate_from_enterprise, merge_enterprise, empty,
  load_own, load, save, enterprise_redirect, site_name, missing_question, apply_set, rate_name_question, approve,
  resolve_rate, summary });

