'use strict';
// Следующий шаг заполнения профиля на JS — перенос interview.py (эталон — он, рядом): один вопрос за раз — сначала
// значения из файлов, ждущие «да», потом вопросы по пустым полям в постоянном порядке. Node 18+, CommonJS, без пакетов.
//
// Чем JS отличается от Python: вопрос — массив [ключ команды set, файл ответа, вопрос] (кортеж Python); профиль —
// Map. Обращения к профилю — строгие (pget, pidx, pitems): не словарь там, где Python зовёт .get, роняет JS так же.
const C = require('./common.cjs');
const MD = require('./model.cjs');
const S = require('./scan.cjs');
const { T, imya, pget, pidx, pitems, vIn, pusto, pct, tipPy } = C;
const { ASK_NAME, NIGHT_TEXT, SITE_QUESTION, SYSTEMS, site_name } = MD;
const { PyError } = C._sovm;

const E = module.exports;

E.OTHER = 'Подтверждает тот, кто заполняет профиль; ответил другой человек — запиши его имя в .backlog/vvod/kto.txt '
  + 'и добавь к команде by=@kto.';
E.SYS_QUESTIONS = [
  ['erp', 'Как называется учётная система предприятия — где номенклатура, заказы и склад — и какая у неё '
    + 'редакция? Назовите, как у вас принято. Если такой нет — скажите «нет».'],
  ['mes', 'Есть ли у вас система, где цех отмечает выпуск и простои? Если есть — как она называется; если выпуск и '
    + 'простои ведут в таблицах — так и скажите; если нет — «нет».'],
  ['cmms', 'Есть ли у вас система учёта ремонтов оборудования? Как она называется? Если нет — «нет».'],
];

const ili = (a, b) => (T(a) ? a : b);

function _missing(pr, path) {
  const known = ili(pget(pr, 'not_known'), new Map());
  return pusto(S.poPuti(pr, path)) && !vIn(path, known) && !vIn(S.roditel(path), known);
}

/** [[ключ команды set, файл ответа, вопрос]] — по порядку; первый — следующий вопрос. */
function questions(pr) {
  const out = [];
  if (!T(imya(pget(pr, 'filled_by')))) out.push(['filled_by', 'kto', ASK_NAME]);   // «менеджер» — не имя: спросить заново
  if (_missing(pr, 'company')) out.push(['company', 'company', 'Как называется предприятие — так, как писать в отчётах и КП?']);
  const site = site_name(pr);
  const known = ili(pget(pr, 'not_known'), new Map());
  if (!T(site) && !vIn('default_site', known)) {
    out.push(['site', 'site', SITE_QUESTION]);
    return out;
  }
  const p = pct('sites.%s.', [site]);    // площадку человек не знает — вопросы о ней пропускаются (site пусто)
  if (T(site) && _missing(pr, p + 'time_zone')) {
    out.push(['tz', 'tz', pct('В каком часовом поясе работает площадка «%s»? Можно городом («Екатеринбург»), '
      + 'смещением от Москвы («МСК+2») или именем пояса.', [site])]);
  }
  if (T(site) && _missing(pr, p + 'day_start')) {
    out.push(['day_start', 'day_start', pct('Во сколько начинаются производственные сутки на площадке «%s» '
      + '(например, 08:00)?', [site])]);
  }
  if (T(site) && _missing(pr, p + 'night_shift')) {
    out.push(['night_shift', 'night_shift', 'Смена, которая переходит через полночь, относится к суткам, в '
      + 'которые она началась, или к суткам, в которые закончилась? Ответьте одним словом: «начала» или «окончания».']);
  }
  if (T(site) && _missing(pr, p + 'shifts')) {
    out.push(['shifts', 'shifts', pct('Во сколько начинаются смены на площадке «%s»? Перечислите через запятую, '
      + 'например: 08:00, 20:00.', [site])]);
  }
  for (const [cat, q] of E.SYS_QUESTIONS) {
    if (_missing(pr, 'systems.' + cat + '.name') && !vIn('systems.' + cat, ili(pget(pr, 'not_known'), new Map()))) {
      out.push(['system.' + cat, 'system_' + cat, q]);
    }
  }
  for (const [cat, sy] of pitems(ili(pget(pr, 'systems'), new Map()))) {
    if (SYSTEMS.has(cat) && T(pget(sy, 'name')) && _missing(pr, 'systems.' + cat + '.zone')) {
      out.push(['system.' + cat + '.zone', 'zone_' + cat, pct('В каком часовом поясе пишет время «%s»: по местному '
        + 'времени площадки или по другому, например по Москве?', [pidx(sy, 'name')])]);
    }
  }
  const rates = ili(pget(pr, 'rates'), new Map());
  if (_missing(pr, 'rates.downtime.value')) {
    out.push(['rate.downtime', 'rate_downtime', 'Сколько стоит час простоя цеха в рублях и откуда это число '
      + '(расчёт, приказ)? Если такой оценки нет — скажите «нет»: отчёт цеха будет без денег простоя.']);
  }
  if (_missing(pr, 'rates.labor.value')) {
    out.push(['rate.labor', 'rate_labor', 'Какая ставка труда в рублях за час для калькуляции и откуда она '
      + '(приказ о тарифах, расчёт)?']);
  } else if (typeof pget(ili(pget(rates, 'labor'), new Map()), 'with_contributions') !== 'boolean'
      && T(pget(rates, 'labor')) && !vIn('rates.labor.with_contributions', known)) {
    out.push(['rate.labor.with_contributions', 'labor_contrib', 'Ставка труда — с взносами или без?']);
  } else if (pget(ili(pget(rates, 'labor'), new Map()), 'with_contributions') === false
      && pget(pidx(rates, 'labor'), 'contributions_pct') === null && !vIn('rates.labor.contributions', known)) {
    out.push(['rate.labor.contributions', 'labor_contrib_pct', 'Ставка труда у вас без взносов. Какой процент '
      + 'страховых взносов начисляете на зарплату?']);
  }
  if (_missing(pr, 'rates.overhead.value') && !vIn('rates.overhead.base', known)) {
    if (!['machine_hour', 'labor_percent'].includes(pget(ili(pget(rates, 'overhead'), new Map()), 'base'))) {
      out.push(['rate.overhead.base', 'overhead_base', 'Накладные в калькуляции вы считаете за машино-час '
        + '(рублей в час) или процентом от зарплаты?']);
    } else {
      const per = pidx(pidx(rates, 'overhead'), 'base') === 'machine_hour' ? 'рублей за машино-час' : 'процентов от зарплаты';
      out.push(['rate.overhead', 'rate_overhead', pct('Сколько накладных — %s — и откуда это число?', [per])]);
    }
  }
  if (_missing(pr, 'rates.vat.value')) {
    out.push(['rate.vat', 'rate_vat', 'Какая у вас ставка НДС в процентах? Если вы на упрощённой системе без '
      + 'НДС — скажите «УСН».']);
  }
  if (_missing(pr, 'margin.kind')) {
    out.push(['margin.kind', 'margin_kind', 'Как у вас закладывают прибыль в цену: наценкой на себестоимость '
      + '(цена = себестоимость × (1 + m)) или долей в цене (цена = себестоимость / (1 − m))? Ответьте: «наценка» или '
      + '«доля в цене».']);
  }
  if (_missing(pr, 'margin.value')) out.push(['margin.value', 'margin_value', 'Сколько процентов прибыли закладываете в цену по умолчанию?']);
  if (_missing(pr, 'revision_in_1c')) {
    out.push(['revision_in_1c', 'revision', 'Где в учётной системе хранится ревизия (изменение) чертежа '
      + 'детали — в каком справочнике или документе и в каком поле?']);
  }
  if (_missing(pr, 'complaint_window')) {
    out.push(['complaint', 'complaint', 'В какой срок по вашему типовому договору нужно уведомить заказчика '
      + 'о браке, найденном после отгрузки? Сколько дней и каких — календарных или рабочих? Если договор считает в '
      + 'часах — сколько часов.']);
  }
  if (_missing(pr, 'scrap_valuation')) {
    out.push(['scrap', 'scrap', 'По какой цене оценивать брак в рублях: по плановой себестоимости, по '
      + 'фактической себестоимости, по цене продажи или по стоимости материала?']);
  }
  return out;
}

// str.replace(old, new) Python: все вхождения; не строки — TypeError (у строки) или AttributeError (не у строки)
function zamenit(s, old, nov) {
  if (typeof s !== 'string') throw new PyError('AttributeError', "'" + tipPy(s) + "' object has no attribute 'replace'");
  if (typeof old !== 'string' || typeof nov !== 'string') throw new PyError('TypeError', 'replace() argument must be str');
  if (old === '') {
    const ch = Array.from(s);
    return nov + ch.map((c) => c + nov).join('');
  }
  return s.split(old).join(nov);
}

/** Показ одного предложения: [вопрос человеку, что делать с ответом]. */
function proposal_question(pr, p) {
  if (T(pget(p, 'ask'))) {
    const q = pct('Выведено из файла: %s. Как называется система, из которой это выгружено, и какая у неё редакция? '
      + 'Назовите, как у вас принято. Если такой системы нет и файл ведут руками — так и скажите.', [pidx(p, 'why')]);
    const then = pct('Ответ человека запиши как есть в .backlog/vvod/value.txt своим инструментом записи файла и '
      + 'выполни profile.py confirm %d value=@value\n'
      + 'Человек сказал, что системы нет, — profile.py reject %d\n%s\nПотом: profile.py next\n',
    [pidx(p, 'id'), pidx(p, 'id'), E.OTHER]);
    return [q, then];
  }
  let shown = pidx(p, 'why');
  if (pidx(p, 'key') === 'night_shift') shown = zamenit(shown, pidx(p, 'value'), pget(NIGHT_TEXT, pidx(p, 'value'), pidx(p, 'value')));
  const q = pct('Выведено из файла — подтвердите: %s. Так?', [shown]);
  const then = pct('Ответ человека как есть — в .backlog/vvod/otvet.txt и profile.py confirm %d answer=@otvet (программа '
    + 'сама разберёт: «да» — запишет, «нет» — отклонит, другое — попросит ответить «да» или «нет»)\n'
    + 'Человек поправил — его слова как есть в .backlog/vvod/value.txt и profile.py confirm %d value=@value\n'
    + '%s\nПотом: profile.py next\n', [pidx(p, 'id'), pidx(p, 'id'), E.OTHER]);
  return [q, then];
}

Object.assign(E, { _missing, questions, proposal_question });
