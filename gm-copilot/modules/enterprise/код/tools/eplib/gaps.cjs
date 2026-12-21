'use strict';
// Карта пробелов на JS — перенос gaps.py (эталон — он, рядом): «чего нет → какие навыки ограничены и чем» — кодом
// из профиля и данных, что есть в рабочей папке. Node 18+, CommonJS, без пакетов.
//
// Чем JS отличается от Python: READERS — Map (порядок как у OrderedDict); пробел — Map {id, what, readers, state,
// fallback}, пара «навык, чем ограничен» — массив из двух строк (кортеж Python). Обращения к профилю и файлам
// модулей — строгие (pget, pidx, pitems): не словарь там, где Python зовёт .get, роняет JS так же.
const fs = require('fs');
const C = require('./common.cjs');
const MD = require('./model.cjs');
const S = require('./scan.cjs');
const { T, mod_dir, plural, read_json, show, pget, pidx, pitems, pobhod, vIn, pct, os_ } = C;
const { DAY_KIND_TEXT, RATES, SYSTEMS, rate_state, site_name } = MD;
const { ospath } = C._sovm;

const E = module.exports;
const M = (pary) => new Map(pary);

const [SHOP, BREAK, SALES, QUAL, SUPPLY, DATA] = ['Утренний отчёт цеха', 'Поломка оборудования', 'Продажи: запрос и КП',
  'Качество: акт и 8D', 'Снабжение: запрос поставщикам', 'Данные компании'];
Object.assign(E, { SHOP, BREAK, SALES, QUAL, SUPPLY, DATA });
// id пробела → [чего нет словами, [[навык, чем ограничен]]]
E.READERS = M([
  ['company', ['название предприятия', [[SHOP, 'отчёт без названия предприятия']]]],
  ['site', ['площадка', [[SHOP, 'спросит площадку перед счётом'], [BREAK, 'спросит, где стоит станок'],
    [DATA, 'спросит площадку выгрузок']]]],
  ['tz', ['часовой пояс площадки', [[SHOP, 'спросит пояс — без него сутки и смены не считаются'],
    [BREAK, 'спросит пояс до записи простоя'], [SALES, 'время поступления запроса — по часам компьютера']]]],
  ['day_start', ['начало производственных суток', [[SHOP, 'спросит начало суток'], [BREAK, 'спросит начало суток']]]],
  ['night_shift', ['правило ночной смены', [[SHOP, 'спросит, к каким суткам относится смена через полночь'],
    [BREAK, 'относит ночную смену к суткам начала и говорит, что правило не задано']]]],
  ['shifts', ['график смен', [[SHOP, 'берёт смены из выгрузки выпуска']]]],
  ['systems', ['названия систем (учётная, цех, ремонты)', [[DATA, 'называет систему по шапке файла с пометкой '
    + '«выведено из файла — подтвердите»']]]],
  ['system_zone', ['пояс времени системы', [[DATA, 'спросит пояс; до ответа события разных систем по времени не '
    + 'сопоставляются'], [SHOP, 'часы выгрузки считает местными и говорит, что они не заданы']]]],
  ['rate.downtime', ['стоимость часа простоя', [[SHOP, 'без денег простоя — только минуты'],
    [BREAK, 'простой только в часах, без рублей']]]],
  ['rate.labor', ['ставка труда', [[SALES, 'КП не считается: без ставки труда нет цены']]]],
  ['rate.labor.with_contributions', ['с взносами ли ставка труда', [[SALES, 'калькуляция отказывает: одна и та же '
    + 'ставка даёт разную себестоимость']]]],
  ['rate.labor.contributions', ['процент страховых взносов к ставке труда без взносов',
    [[SALES, 'КП без цены: без взносов себестоимость занижена, процент не придумывается']]]],
  ['rate.overhead', ['накладные', [[SALES, 'КП не считается: без накладных нет цены']]]],
  ['rate.overhead.base', ['база накладных (машино-час или % от зарплаты)', [[SALES, 'калькуляция отказывает']]]],
  ['rate.vat', ['ставка НДС', [[SALES, 'КП не считается: без НДС нет цены с налогом']]]],
  ['margin.kind', ['вид правила прибыли (наценка или доля в цене)',
    [[SALES, 'КП не считается: одно число прибыли даёт две разные цены']]]],
  ['margin.value', ['процент прибыли', [[SALES, 'КП без цены — только себестоимость']]]],
  ['revision_in_1c', ['где в учётной системе ревизия чертежа',
    [[SUPPLY, 'проверка ревизии назовёт, где искала, и что место не задано; остановка при расхождении ревизий '
      + 'остаётся']]]],
  ['complaint_window', ['срок уведомления заказчика о браке',
    [[QUAL, 'срок уведомления берёт только из договора заказчика, с цитатой; нет цитаты — «окно неизвестно»']]]],
  ['scrap_valuation', ['основа оценки брака в рублях', [[SHOP, 'брак — в штуках, без рублей'],
    [QUAL, 'потери от брака в рублях не оцениваются']]]],
  ['vocabulary', ['словарь предприятия', [[SHOP, 'говорит общими словами и называет их общими'], [DATA, 'то же']]]],
  ['exports', ['выгрузки из систем', [[SHOP, 'не на чем считать'], [BREAK, 'нет истории ремонтов и простоев'],
    [DATA, 'нечего сводить']]]],
  ['capabilities', ['возможности цеха для продаж (процессы, габариты, материалы)',
    [[SALES, '«браться или нет» — без проверки возможностей, так и сказано']]]],
]);
E.SHORT = 6;                         // строк пробелов в коротком ответе входа; остальное — в полной карте
E.STATE_WORDS = M([['placeholder', 'условная'], ['expired', 'истекла'], ['undated', 'без даты'],
  ['nosource', 'без источника'], ['future', 'дата позже сегодняшней, ещё не действует']]);

const ili = (a, b) => (T(a) ? a : b);

function _read(p) {
  return S._read(p);
}

function _nonempty(d) {
  return ospath.isdir(d) && os_(() => fs.readdirSync(d)).some((n) => !n.startsWith('.'));
}

/** Что есть в данных модулей: свои настройки (запасные) и выгрузки. */
function module_files() {
  const shop = ili(_read(ospath.join(mod_dir('shop-floor'), 'profile.json')), new Map());
  const brk = ili(_read(ospath.join(mod_dir('breakdown'), 'profile.json')), new Map());
  const rates = ili(_read(ospath.join(mod_dir('sales'), 'rates.json')), new Map());
  const exports = [ospath.join(mod_dir('company-data'), 'набор.json')].filter((p) => ospath.isfile(p)).concat(
    [ospath.join(mod_dir('shop-floor'), 'выгрузки'), ospath.join(mod_dir('breakdown'), 'выгрузки'),
      ospath.join(mod_dir('company-data'), 'выгрузки')].filter(_nonempty), S.seen_folders());
  return M([['shop', shop], ['breakdown', brk], ['rates', rates], ['exports', exports],
    ['capabilities', ospath.isfile(ospath.join(mod_dir('sales'), 'profile.json'))]]);
}

function _module_site(m, field) {
  for (const [src, title] of [[m.get('shop'), 'настройки отчёта цеха'], [m.get('breakdown'), 'настройки поломки']]) {
    for (const s of pitems(ili(pget(src, 'sites'), new Map())).map(([, v]) => v)) {
      if (T(pget(s, field))) return title;
    }
  }
  return null;
}

Object.assign(E, { _read, _nonempty, module_files, _module_site });

/** → [пробел]: {id, what, readers, state, fallback}. state — «нет» или состояние ставки; fallback — где модуль
 * возьмёт значение сам (свой файл), тогда навыки не ограничены, но профиль неполон. */
function compute(pr, day = null) {
  const m = module_files();
  const out = [];
  const shop = m.get('shop'), mrates = m.get('rates');
  const READERS = E.READERS, STATE_WORDS = E.STATE_WORDS;

  function gap(gid, state = 'нет', fallback = null, what = null) {
    const [w, readers] = READERS.get(gid);
    out.push(M([['id', gid], ['what', ili(what, w)], ['readers', readers], ['state', state], ['fallback', fallback]]));
  }

  if (!T(pget(pr, 'company'))) gap('company', 'нет', T(pget(shop, 'company')) ? 'настройки отчёта цеха' : null);
  const site = site_name(pr);
  const s = ili(pget(ili(pget(pr, 'sites'), new Map()), site), new Map());
  if (!T(site)) {
    const t = _module_site(m, 'time_zone');
    gap('site', 'нет', T(t) ? 'настройки отчёта цеха или поломки' : t);
  }
  for (const [gid, field] of [['tz', 'time_zone'], ['day_start', 'day_start'], ['night_shift', 'night_shift'],
    ['shifts', 'shifts']]) {
    if (!T(pget(s, field))) gap(gid, 'нет', _module_site(m, field));
  }
  const systems = ili(pget(pr, 'systems'), new Map());
  if (!['erp', 'mes', 'cmms'].some((c) => T(pget(ili(pget(systems, c), new Map()), 'name')))) gap('systems');
  for (const [cat, sy] of pitems(systems)) {
    if (T(pget(sy, 'name')) && !T(pget(sy, 'zone')) && SYSTEMS.has(cat)) {
      gap('system_zone', 'нет', null, pct('пояс времени системы «%s»', [pidx(sy, 'name')]));
    }
  }
  const rates = ili(pget(pr, 'rates'), new Map());
  for (const kind of RATES.keys()) {
    const st = rate_state(pget(rates, kind), day, pr);
    if (st === 'ok') continue;
    let fb = null;
    if (kind === 'downtime' && T(pget(ili(pget(shop, 'downtime_rate'), new Map()), 'rub_per_hour'))) {
      fb = 'настройки отчёта цеха';
    } else if (kind !== 'downtime' && pget(ili(pget(mrates, kind), new Map()), 'value') !== null) {
      fb = 'настройки продаж';
    }
    const [w, readers] = READERS.get('rate.' + kind);
    if (st === 'placeholder') {
      out.push(M([['id', 'rate.' + kind], ['what', w + ' — условное значение, не подтверждено'],
        ['readers', readers.map(([r]) => [r, 'считает и помечает число как условное'])],
        ['state', 'условная'], ['fallback', null]]));
      continue;
    }
    gap('rate.' + kind, STATE_WORDS.has(st) ? STATE_WORDS.get(st) : 'нет', fb,
      w + (st === 'missing' ? '' : ' — ' + STATE_WORDS.get(st)));
  }
  if (T(pget(rates, 'labor')) && typeof pget(pidx(rates, 'labor'), 'with_contributions') !== 'boolean') {
    gap('rate.labor.with_contributions');
  } else if (pget(ili(pget(rates, 'labor'), new Map()), 'with_contributions') === false
      && pget(pidx(rates, 'labor'), 'contributions_pct') === null) {
    gap('rate.labor.contributions');
  }
  if (T(pget(rates, 'overhead')) && !['machine_hour', 'labor_percent'].includes(pget(pidx(rates, 'overhead'), 'base'))) {
    gap('rate.overhead.base');
  }
  const mg = ili(pget(pr, 'margin'), new Map());
  const VIDY = ['markup', 'share'];
  if (!VIDY.includes(pget(mg, 'kind'))) {
    gap('margin.kind', 'нет', VIDY.includes(pget(ili(pget(mrates, 'margin'), new Map()), 'kind')) ? 'настройки продаж' : null);
  }
  const st = rate_state(mg, day, pr);
  if (st !== 'ok') {
    if (st === 'placeholder') {
      out.push(M([['id', 'margin.value'], ['what', 'процент прибыли — условное значение, не подтверждено'],
        ['readers', [[SALES, 'считает и помечает число как условное']]], ['state', 'условная'], ['fallback', null]]));
    } else {
      gap('margin.value', STATE_WORDS.has(st) ? STATE_WORDS.get(st) : 'нет',
        pget(ili(pget(mrates, 'margin'), new Map()), 'default') !== null ? 'настройки продаж' : null);
    }
  }
  if (!T(pget(pr, 'revision_in_1c'))) gap('revision_in_1c');
  const c = ili(pget(pr, 'complaint_window'), new Map());
  if (!((T(pget(c, 'days')) && vIn(pget(c, 'day_kind'), DAY_KIND_TEXT)) || T(pget(c, 'hours')))) gap('complaint_window');
  if (!T(pget(ili(pget(pr, 'scrap_valuation'), new Map()), 'basis'))) gap('scrap_valuation');
  if (!T(pget(pr, 'vocabulary'))) gap('vocabulary');
  if (!T(m.get('exports'))) gap('exports');
  if (!T(m.get('capabilities'))) gap('capabilities');
  return out;
}

function waiting(pr) {
  return pobhod(ili(pget(pr, 'proposed'), [])).filter((p) => ['pending', 'shown'].includes(pget(p, 'state')));
}

function text_full(pr, gaps, path, exists) {
  const lines = ['# Карта пробелов профиля предприятия', '',
    pct('Профиль: %s.', [T(exists) ? show(path) : 'ещё не заведён']),
    'Значения ставок здесь не показаны — только есть ли ставка и в каком она состоянии.', ''];
  const limiting = gaps.filter((g) => !T(g.get('fallback')));
  if (limiting.length) {
    lines.push('## Чего нет → какие навыки ограничены и чем', '', '| Чего нет | Навык | Чем ограничен |', '|---|---|---|');
    for (const g of limiting) {
      g.get('readers').forEach(([skill, limit], i) => {
        lines.push(pct('| %s | %s | %s |', [i === 0 ? g.get('what') : '', skill, limit]));
      });
    }
    lines.push('');
  }
  const fb = gaps.filter((g) => T(g.get('fallback')));
  if (fb.length) {
    lines.push('## Нет в профиле, но модуль берёт из своего файла', '',
      'Навыки не ограничены. Перенести их в профиль программа предложит при следующем просмотре выгрузок — вы подтвердите.', '');
    for (const g of fb) lines.push(pct('- %s — из файла «%s»', [g.get('what'), g.get('fallback')]));
    lines.push('');
  }
  const w = waiting(pr);
  if (w.length) {
    lines.push('## Ждут вашего «да»', '', pct('Выведено из файлов: %s — навыки их не используют, пока вы не '
      + 'подтвердите.', [plural(w.length, 'значение', 'значения', 'значений')]), '');
  }
  if (!gaps.length && !w.length) lines.push('Пробелов нет: всё, что читают навыки производства, задано.');
  return C._sovm.str.rstrip(lines.join('\n')) + '\n';
}

function text_short(pr, gaps, path) {
  const limiting = gaps.filter((g) => !T(g.get('fallback')));
  const fb = gaps.filter((g) => T(g.get('fallback')));
  const w = waiting(pr);
  if (!limiting.length && !fb.length && !w.length) return 'Профиль предприятия полон: навыки производства работают без ограничений.';
  const lines = [pct('Профиль предприятия: %s.', [limiting.length ? pct('не хватает: %s', [plural(limiting.length, 'настройка',
    'настройки', 'настроек')]) : 'навыки не ограничены'])];
  for (const g of limiting.slice(0, E.SHORT)) {
    lines.push(pct('- %s → ограничены: %s', [g.get('what'), [...new Set(g.get('readers').map(([sk]) => sk))].join(', ')]));
  }
  if (limiting.length > E.SHORT) lines.push(pct('- и ещё %d', [limiting.length - E.SHORT]));
  if (fb.length) lines.push(pct('- в профиле нет, но модули берут из своих файлов: %s', [fb.map((g) => g.get('what')).join(', ')]));
  if (w.length) lines.push(pct('- ждут вашего «да»: %s из файлов', [plural(w.length, 'значение', 'значения', 'значений')]));
  lines.push(pct('Полная карта — %s.', [show(path)]));
  return lines.join('\n');
}

Object.assign(E, { compute, waiting, text_full, text_short });
