'use strict';
// Логика разбора поломки на JS — перенос logic.py (эталон — он, рядом): безопасность первой строкой, признаки угрозы,
// два запроса истории, шаблонные записи, проверка разбора, запись простоя по договору downtime-record, «худшее
// оборудование». Правила — в шапке logic.py. Словари — Map, как в common.cjs; float, который пишется в json
// (минуты рейтинга, цена простоя), — sovm.PyFloat, чтобы json печатал «80.0», как Python.
const crypto = require('crypto');
const fs = require('fs');
const C = require('./common.cjs');
const S = require('./sources.cjs');

const { PyError, PyFloat, pyRound, re, str, dt, ospath } = C._sovm;
const { Figures, T, g, G, I, M, setdefault, ravno, vIn, pobhod, pct, pjoin, cmpPy, srez, strVse, lovim, kakChislo,
  fmt_day, fmt_num, fmt_ts, hm, parse_date, parse_dt, parse_num, parse_ts, write_json, read_json } = C;
const { clock } = S;

const E = module.exports;

E.CONTRACT = '3+ru.2';
E.SAFETY_LINE = 'Перед работами на станке — наряд-допуск и бирочная система вашего предприятия. Это не оценка безопасности.';
E.END_MARK = '<!-- выше — часть программы, её не правь; твоя часть — ниже -->';
E.PARTS = ['## Причины', '## Предложение по ППР — черновик для планировщика'];
E.LABELS = ['Доводы за', 'Доводы против', 'Первая проверка', 'Ожидаемый ремонт'];
E.CONFIDENCE = M([['высокая', 'high'], ['средняя', 'medium'], ['низкая', 'low']]);
E.SENSOR_HOURS = 6;          // окно датчиков перед поломкой, ч
E.SENSOR_GAP_MIN = 5;        // последняя запись датчиков не раньше чем за столько минут до поломки
E.RATE_DAYS = 90;
E.PAIR_RULE = 'тот же станок, та же смена тех же производственных суток';

E.DOWNTIME_FIELDS = [
  'contract_version', 'site', 'asset_id', 'asset_id_verbatim', 'started_at', 'ended_at', 'duration_minutes',
  'reason_code', 'reason_text', 'production_wo', 'production_wo_verbatim', 'shift', 'production_day',
  'source_system', 'source_ref', 'diagnosis_ref', 'leading_cause', 'leading_cause_confidence', 'cited_work_orders',
  'safety_flagged', 'safety_reason', 'pm_adjustment_proposed', 'maintenance_wo', 'diagnosis_state',
  'technician_step', 'supersedes', 'superseded_by'];
E.REQUIRED = ['contract_version', 'site', 'asset_id', 'asset_id_verbatim', 'started_at', 'production_day',
  'source_system', 'source_ref', 'diagnosis_state', 'technician_step'];

// признаки угрозы безопасности: [что сработало, основы слов]
E.TRIGGERS = [
  ['заклинило или удар вращающегося узла (шпиндель, патрон, подача прутка, конвейер)',
    ['заклин', 'заел', 'заело', 'закус', 'прихват', 'не провора', 'застрял', 'авари', 'удар']],
  ['ограждение или блокировка сняты, обойдены или неисправны',
    ['огражден', 'блокировк', 'концевик', 'перемычк', 'обошли', 'в обход']],
  ['запасённая энергия: пружина, противовес, деталь под нагрузкой, поднятая ось',
    ['пружин', 'противовес', 'под нагрузк', 'поднят', 'зависл']],
  ['давление гидравлики или пневматики, которое надо сбросить',
    ['гидравл', 'пневм', 'давлен', 'течь масла', 'утечк', 'шланг']],
  ['электрика: сработала защита, запах гари, повреждённая проводка',
    ['автомат', 'защита', 'гарь', 'гари', 'горел', 'дым', 'искр', 'проводк', 'кабел', 'замыкан', 'током', 'пробой']],
  ['сбой снимали перезапуском, и он повторяется',
    ['перезапуст', 'перезагруз', 'сбросили ошибк', 'сброс ошибк']],
];
E.RESTART = E.TRIGGERS[E.TRIGGERS.length - 1];
E.SEIZE = E.TRIGGERS[0];
E.SAID_NO = new Set(['нет', 'не видно', 'ничего', 'ничего нет', 'ничего из этого', 'нету', 'нет признаков', 'признаков нет',
  'ничего такого', 'нет ничего', 'не вижу', 'нет не видно', 'ничего из перечисленного',
  'нет ничего из перечисленного', 'ничего из списка', 'нет ничего из этого', 'ничего из этого нет',
  'ничего из перечисленного нет']);
// Общее «угрозы нет» — оценка, а не ответ на признаки списка: угроза остаётся, но причина — честная.
E.RX_OBSHCHEE_NET = re.compile('\\b(нет|не)\\b');
E.UNSURE = ['не знаю', 'неизвест', 'может', 'возможно', 'не уверен', 'непонятно', 'наверное', 'вроде', 'не ясно',
  'неясно', 'не проверял'];
E.SAFETY_QUESTION = 'Есть ли у станка что-то из этого: заклинило вращающееся; снято или обойдено ограждение или '
  + 'блокировка; пружина, противовес, поднятая ось или деталь под нагрузкой; давление гидравлики или '
  + 'пневматики; сработала защита, запах гари, повреждённая проводка; сбой уже снимали перезапуском? '
  + 'Ответьте «нет» или назовите, что есть. Не уверены — так и скажите.';

E.EMPTY_WORDS = new Set(['отремонтировано', 'отремонтирован', 'отремонтировали', 'исправлено', 'исправлен', 'исправили',
  'сделано', 'сделали', 'устранено', 'устранили', 'заменено', 'заменили', 'норма', 'ок', 'ok',
  'выполнено', 'проверено', 'починено', 'починили', 'работает', 'готово']);
E.SIGNALS = ['опять', 'снова', 'повторно', 'в очередной раз', 'как в прошлый раз', 'временно', 'до замены',
  'не устранено', 'причину не нашли'];
E.STOP = new Set(['потом', 'затем', 'после', 'станок', 'станка', 'станке', 'был', 'была', 'было', 'были', 'очень', 'сильно',
  'еще', 'ещё', 'уже', 'при', 'для', 'что', 'это', 'как', 'его', 'она', 'они', 'так', 'там', 'тут', 'или',
  'без', 'над', 'под', 'пульте', 'пульт', 'время', 'раз', 'встал', 'стоит', 'остановка', 'остановился',
  'работе', 'работы', 'все', 'всё', 'наладчик', 'смене', 'смена', 'появился', 'появилась', 'началось']);
E.CORRECTIVE = ['аварийный', 'аварийная', 'внеплановый', 'внеплановая', 'корректирующий', 'corrective'];
E.FORBIDDEN = re.compile('впервые|в первый раз|первый раз|раньше не (?:было|ломал)|никогда не (?:было|ломал)', re.I);
E.RX_CAND = re.compile('^###\\s*Причина\\s+(\\d+)\\s*:\\s*(.+?)\\s+[—-]\\s+уверенность\\s*:\\s*(\\S+?)\\s*$');
E.RX_LABEL = re.compile('^\\s*[*_]*\\s*(Доводы за|Доводы против|Первая проверка|Ожидаемый ремонт)\\s*:?\\s*[*_]*\\s*:?\\s*(.*)$');
E.RX_COUNT = re.compile('(\\d+)\\s+(?:заяв|запис|ремонт|аварийн|событ)', re.I);

// ---------------------------------------------------------------- как у Python: методы строк, которых нет у чисел

function nuzhnaStroka(x, metod) {
  if (typeof x !== 'string') throw new PyError('AttributeError', "'" + C.tipPy(x) + "' object has no attribute '" + metod + "'");
  return x;
}
const pstrip = (x) => str.strip(nuzhnaStroka(x, 'strip'));
const plower = (x) => str.lower(nuzhnaStroka(x, 'lower'));
const ili = (x, d) => (T(x) ? x : d);

/** x + y Python для строк: не строка — TypeError. */
function plus(...chasti) {
  for (const c of chasti) if (typeof c !== 'string') throw new PyError('TypeError', 'can only concatenate str (not "' + C.tipPy(c) + '") to str');
  return chasti.join('');
}

// ---------------------------------------------------------------- слова

function low(t) {
  return str.lower(T(t) ? strVse(t) : '').split('ё').join('е');
}

/** Текст записи для группировки: регистр и пробелы не различаются, остальное — точно. */
function norm_note(t) {
  return str.strip(re.sub('\\s+', ' ', low(t)));
}

function empty_note(t) {
  const words = re.findall('[а-яa-z]+', low(t));
  return !words.length || words.every((w) => E.EMPTY_WORDS.has(w));
}

function stems(text) {
  const out = [];
  for (const w of re.findall('[а-яa-z0-9]+', low(text))) {
    if (Array.from(w).length < 3 || E.STOP.has(w) || str.isdigit(w)) continue;
    const s = srez(w, 0, 5);
    if (!out.includes(s)) out.push(s);
  }
  return out;
}

function triggers_in(text) {
  const t = low(text);
  return E.TRIGGERS.filter(([, keys]) => keys.some((k) => t.includes(k))).map(([name]) => name);
}

/** Признаки угрозы из описания и ответа человека → [есть ли угроза, причина]. Неуверенно — угроза есть. */
function safety_from_words(symptom, codes, said) {
  const hits = triggers_in(pct('%s %s', [symptom, codes]));
  const reasons = hits.map((h) => pct('в описании поломки: %s', [h]));
  let a = str.strip(re.sub('[^\\w\\s]', ' ', low(said)));
  a = re.sub('\\s+', ' ', a);
  if (E.SAID_NO.has(a)) {
    // ответ «нет» на список — угрозы из ответа нет
  } else if (E.UNSURE.some((u) => a.includes(u))) {
    reasons.push(pct('человек не уверен: «%s» — неуверенный признак считается угрозой', [said]));
  } else {
    const named = triggers_in(said);
    if (!named.length && E.RX_OBSHCHEE_NET.search(a)) {
      reasons.push(pct('ответ «%s» не говорит про признаки из списка по одному — пока на список не ответили «нет», '
        + 'считаю, что угроза может быть', [said]));
    } else {
      reasons.push(pct('со слов человека: «%s»%s', [said, named.length ? pct(' (%s)', [named.join('; ')]) : '']));
    }
  }
  if (reasons.length) return [true, reasons.join('; ')];
  return [false, pct('признаков угрозы не видно (ответ человека: «%s»)', [said])];
}

Object.assign(E, { pstrip, plower, plus, low, norm_note, empty_note, stems, triggers_in, safety_from_words });

// ---------------------------------------------------------------- станок и модель

const BEZ_ZNAKOV = re.compile('[^0-9a-zа-яё]');

/** Инвентарный номер к справочнику: точно, без регистра и пробелов, без знаков. → [номер, как сведено]. */
function asset_match(raw, assets) {
  const t = pstrip(ili(raw, ''));
  if (vIn(t, assets)) return [t, null];
  const bez = (x) => plower(x).split(' ').join('');
  for (const a of assets.keys()) {
    if (bez(a) === bez(t)) return [a, 'регистр и пробелы'];
  }
  const key = BEZ_ZNAKOV.sub('', str.lower(t));
  const hits = [...assets.keys()].filter((a) => BEZ_ZNAKOV.sub('', plower(a)) === key);
  if (hits.length === 1) return [hits[0], 'без знаков'];
  return [t, assets.size ? 'нет в справочнике оборудования' : 'справочника оборудования нет'];
}

/** Модель станка → [модель или null, откуда]. */
function model_of(asset, src) {
  const a = g(src.assets, asset);
  if (!T(a)) return [null, 'станка нет в справочнике'];
  if (src.has_model && T(G(a, 'model'))) return [I(a, 'model'), 'из справочника'];
  const toks = re.findall('[0-9A-Za-zА-Яа-яЁё]+', ili(G(a, 'name'), ''))
    .filter((w) => re.search('\\d', w) && re.search('[A-Za-zА-Яа-яЁё]', w));
  if (toks.length) return [toks[0], pct('из наименования «%s»: столбца модели нет', [I(a, 'name')])];
  return [ili(G(a, 'name'), null), 'по наименованию целиком: столбца модели нет'];
}

Object.assign(E, { asset_match, model_of });

// ---------------------------------------------------------------- время площадки

function prod_day(ts, rules) {
  const loc = ts.astimezone(I(rules, 'tz'));
  const d = loc.sub(new dt.PyTimedelta({ minutes: hm(I(rules, 'day_start')) })).date();
  return I(rules, 'night') === 'end' ? d.add(new dt.PyTimedelta({ days: 1 })) : d;
}

function shift_of(ts, rules) {
  const shifts = I(rules, 'shifts');
  if (!T(shifts)) return null;
  const loc = ts.astimezone(I(rules, 'tz'));
  const m = loc.hour * 60 + loc.minute;
  const prior = shifts.filter((x) => hm(x) <= m);
  return prior.length ? prior[prior.length - 1] : shifts[shifts.length - 1];
}

/** int() Python для числа или строки числа. */
function pyIntAny(x) {
  const n = kakChislo(x);
  if (n !== null) return Math.trunc(n) || 0;
  return C.pyInt(x);
}

function resolve_rate(pr, day) {
  const r = ili(G(pr, 'downtime_rate'), new Map());
  const v = G(r, 'rub_per_hour');
  if (!T(v)) return [null, 'ставки простоя в профиле нет'];
  if (!T(G(r, 'date'))) return [null, 'у ставки простоя нет даты'];
  const d = parse_date(I(r, 'date'));
  if (d === null || day > d.add(new dt.PyTimedelta({ days: pyIntAny(ili(G(r, 'valid_days'), E.RATE_DAYS)) }))) {
    return [null, 'срок годности ставки простоя истёк'];
  }
  return [v, pct('ставка %s (%s)', [G(r, 'kind') === 'placeholder' ? 'условная, не подтверждена' : 'подтверждена',
    ili(G(r, 'source'), 'источник не указан')])];
}

Object.assign(E, { prod_day, shift_of, pyIntAny, resolve_rate });

// ---------------------------------------------------------------- шаблоны и запросы истории

/** Каждая запись ремонта → класс: template, model_repeat, empty, own. → [классы по номеру заявки, группы]. */
function classify(src) {
  const groups = new Map();
  for (const r of src.maintenance) {
    const k = norm_note(I(r, 'notes'));
    const gr = setdefault(groups, k, M([['text', pstrip(I(r, 'notes'))], ['tickets', []], ['assets', []], ['models', []]]));
    gr.get('tickets').push(I(r, 'ticket'));
    if (!vIn(I(r, 'asset'), gr.get('assets'))) {
      gr.get('assets').push(I(r, 'asset'));
      let [m] = model_of(I(r, 'asset'), src);
      m = ili(m, pct('нет в справочнике: %s', [I(r, 'asset')]));
      if (!vIn(m, gr.get('models'))) gr.get('models').push(m);
    }
  }
  const cls = new Map();
  for (const [, gr] of groups) {
    const na = gr.get('assets').length, nm = gr.get('models').length;
    if (na >= 2 && nm >= 2) gr.set('class', 'template');
    else if (empty_note(gr.get('text'))) gr.set('class', 'empty');
    else if (na >= 2) gr.set('class', 'model_repeat');
    else gr.set('class', 'own');
    for (const t of gr.get('tickets')) { C.heshiruemoe(t); cls.set(t, gr.get('class')); }
  }
  return [cls, groups];
}

E.CLASS_WORDS = M([['template', 'нет: шаблон'], ['empty', 'нет: ничего не сказано'], ['model_repeat', 'да: повтор по модели'],
  ['own', 'да']]);

const dni = (n) => new dt.PyTimedelta({ days: n });
const sortStrok = (xs) => [...new Set(xs)].sort(cmpPy);
const Counter = (xs) => { const c = new Map(); for (const x of xs) c.set(x, (c.get(x) || 0) + 1); return c; };

/** Два запроса кодом, шаблоны, покрытие, сигналы, свежесть, датчики, цена простоя. → [история, таблица чисел]. */
function history(event, src, rules, pr, now) {
  const F = new Figures();
  const asset = I(event, 'asset_id');
  const start = parse_dt(I(event, 'started_at'));
  const ev_day = start.astimezone(I(rules, 'tz')).date();
  const [cls, groups] = classify(src);
  const [model, model_src] = model_of(asset, src);
  const h = M([['asset', asset], ['model', model], ['model_source', model_src], ['origin', src.origin]]);

  const row = (r) => {
    const d = parse_date(I(r, 'opened'));
    return M([['ticket', I(r, 'ticket')], ['asset', I(r, 'asset')], ['opened', d ? fmt_day(d) : I(r, 'opened')],
      ['days_before', d ? ev_day.sub(d).days : null], ['kind', I(r, 'kind')], ['reason', I(r, 'reason')],
      ['notes', I(r, 'notes')], ['class', g(cls, I(r, 'ticket'))], ['ref', I(r, 'ref')]]);
  };

  // запрос 1 — этот станок
  const f1 = pct('Инв. номер = %s', [asset]);
  const q1 = src.maintenance.filter((r) => ravno(I(r, 'asset'), asset)).map(row);
  // запрос 2 — станки той же модели по словам симптома
  const keys = stems(I(event, 'symptom'));
  const sisters = [...src.assets.keys()].filter((a) => !ravno(a, asset) && T(model) && ravno(model_of(a, src)[0], model));
  let f2, q2;
  if (!T(model)) {
    f2 = pct('не выполнен: модель станка неизвестна (%s)', [model_src]);
    q2 = [];
  } else if (!sisters.length) {
    f2 = pct('Модель = %s (%s), кроме %s: других станков этой модели в справочнике нет', [model, model_src, asset]);
    q2 = [];
  } else {
    f2 = pct('Модель = %s (%s): %s; «Что сделано» или «Причина» содержит: %s', [model, model_src, pjoin(', ', sisters),
      keys.join(', ') || '— (слов в описании нет)']);
    q2 = src.maintenance.filter((r) => vIn(I(r, 'asset'), sisters) && keys.length
      && keys.some((k) => low(plus(I(r, 'notes'), ' ', I(r, 'reason'))).includes(k))).map(row);
  }
  for (const [name, q, filt] of [['asset', q1, f1], ['sisters', q2, f2]]) {
    const c = Counter(q.map((x) => x.get('class')));
    const n = (k) => c.get(k) || 0;
    const nn = name === 'asset' ? '1' : '2';
    F.add(pct('q.%s.records', [name]), pct('Запрос %s: записей', [nn]), q.length, src.origin, filt);
    F.add(pct('q.%s.usable', [name]), pct('Запрос %s: содержательных', [nn]), n('own') + n('model_repeat'),
      'расчёт разбора', 'не шаблон и не пустая запись');
    F.add(pct('q.%s.template', [name]), pct('Запрос %s: шаблонных', [nn]), n('template'),
      'расчёт разбора', 'один текст на станках разных моделей');
    F.add(pct('q.%s.empty', [name]), pct('Запрос %s: пустых по смыслу', [nn]), n('empty'),
      'расчёт разбора', 'только «отремонтировано», «исправлено» и подобное');
  }
  h.set('q1', M([['filter', f1], ['rows', q1]]));
  h.set('q2', M([['filter', f2], ['rows', q2], ['stems', keys]]));
  const q12 = q1.concat(q2);
  h.set('citable', sortStrok(q12.filter((x) => ['own', 'model_repeat'].includes(x.get('class'))).map((x) => x.get('ticket'))));
  h.set('known_tickets', sortStrok(src.maintenance.filter((r) => T(I(r, 'ticket'))).map((r) => I(r, 'ticket'))));
  h.set('ticket_class', cls);
  h.set('templates', [...groups].filter(([, gr]) => gr.get('class') === 'template').map(([k, gr]) => M([['text', gr.get('text')],
    ['norm', k], ['tickets', gr.get('tickets')], ['assets', gr.get('assets')], ['models', gr.get('models')]])));
  const touched = new Set(q12.map((x) => x.get('ticket')));
  F.add('tpl.groups', 'Шаблонных текстов в выгрузке ремонтов', h.get('templates').length, src.origin,
    'одинаковый текст на станках двух и больше моделей');
  h.set('templates_shown', h.get('templates').filter((t) => t.get('tickets').some((x) => touched.has(x))));
  // сигналы — в нешаблонных записях этого станка
  const sig = new Map();
  for (const w of E.SIGNALS) {
    const n = q1.filter((x) => x.get('class') !== 'template' && low(x.get('notes')).includes(w)).length;
    if (n) {
      sig.set(w, n);
      F.add(pct('signal.%s', [w]), pct('Слово «%s» в записях станка', [w]), n, src.origin, f1 + ', без шаблонов');
    }
  }
  h.set('signals', sig);
  const corr = q1.filter((x) => E.CORRECTIVE.includes(low(x.get('kind'))));
  F.add('corrective.asset', 'Аварийных ремонтов станка', corr.length, src.origin, f1 + '; вид — аварийный');
  h.set('corrective', corr.map((x) => x.get('ticket')));
  const dates = src.maintenance.filter((r) => vIn(I(r, 'ticket'), h.get('corrective')) && parse_date(I(r, 'opened')))
    .map((r) => parse_date(I(r, 'opened'))).sort((a, b) => a.toordinal() - b.toordinal());
  let gap = null;
  if (dates.length >= 2) {
    let sum = 0;
    for (let i = 1; i < dates.length; i++) sum += dates[i].sub(dates[i - 1]).days;
    gap = pyRound(sum / (dates.length - 1));
    F.add('corrective.gap', 'Между аварийными ремонтами станка в среднем, дн.', gap, 'расчёт разбора',
      pct('даты открытия заявок: %s', [dates.map(fmt_day).join(', ')]));
  }
  h.set('corrective_gap', gap);
  // признаки угрозы из истории станка
  const extra = [];
  const restart = q1.filter((x) => E.RESTART[1].some((k) => low(x.get('notes')).includes(k))).map((x) => x.get('ticket'));
  if (restart.length) {
    extra.push(pct('%s: в истории станка сбой снимали перезапуском (%s), теперь станок снова встал', [E.RESTART[0], pjoin(', ', restart)]));
  }
  h.set('safety_extra', extra);
  h.set('seized', q1.filter((x) => E.SEIZE[1].some((k) => low(x.get('notes')).includes(k))).map((x) => x.get('ticket')));
  // свежесть выгрузки ремонтов
  const [formed, how] = src.formed_at('maintenance');
  const fr = M([['file', g(src.files, 'maintenance')], ['formed', null], ['how', how], ['age_days', null],
    ['before_event', null], ['untrusted', false]]);
  const nd = now.date();
  const future = src.maintenance.filter((r) => { const d = parse_date(I(r, 'opened')); return d && d > nd; }).map((r) => I(r, 'ticket'));
  if (future.length) {
    fr.set('untrusted', true);
    fr.set('future', future);
  }
  if (formed && !future.length) {
    fr.set('formed', formed.hour || formed.minute ? fmt_ts(formed) : fmt_day(formed.date()));
    fr.set('age_days', nd.sub(formed.date()).days);
    fr.set('before_event', formed.date().toordinal() <= ev_day.toordinal());
    F.add('fresh.maintenance.age', 'Возраст выгрузки ремонтов, дн.', fr.get('age_days'), how, ili(fr.get('file'), ''));
  }
  h.set('freshness', fr);
  h.set('sensors', sensors(event, src, rules, F));
  // цена простоя — только по ставке
  const mins = G(event, 'duration_minutes');
  const [rate, rate_why] = resolve_rate(pr, ev_day);
  h.set('rate', M([['ok', rate !== null], ['why', rate_why]]));
  if (mins !== null) {
    F.add('duration', 'Простой, мин', mins, 'событие', 'конец минус начало');
    if (rate !== null) {
      const r = kakChislo(rate), mm = kakChislo(mins);
      if (r === null || mm === null) throw new PyError('TypeError', "unsupported operand type(s) for *: 'float' and '" + C.tipPy(rate) + "'");
      h.get('rate').set('cost', new PyFloat(pyRound(mm / 60.0 * r, 2)));
      F.add('cost', 'Цена простоя, ₽', h.get('rate').get('cost'), rate_why, 'часы × ставка');
    }
  }
  return [h, F];
}

/** Окно датчиков: только проверка, что выгрузка покрывает время поломки, и значения в окне перед ней. */
function sensors(event, src, rules, F) {
  const asset = I(event, 'asset_id');
  const rows = src.sensors.filter((r) => ravno(I(r, 'asset'), asset) || (!T(I(r, 'asset')) && vIn(asset, I(r, 'file'))));
  const out = M([['state', 'none'], ['text', 'выгрузки датчиков этого станка нет — обычный случай: '
    + 'разбор идёт по истории, фото и руководству.']]);
  if (!rows.length) return out;
  const [tz, words] = clock(rules, 'sensors');
  const skew = src.skewed('sensors');
  if (tz === null || skew) {
    out.set('state', 'no_clock');
    out.set('text', pct('выгрузка датчиков есть, но её часы %s — с временем поломки её не '
      + 'сопоставляю, выводов по датчикам нет.', [skew || words]));
    return out;
  }
  const start = parse_dt(I(event, 'started_at'));
  const pts = rows.map((r) => [parse_ts(I(r, 'time'), tz)[0], r]).filter(([t]) => t);
  pts.sort((a, b) => {
    const d = a[0].sub(b[0])._us;
    if (d === 0n) throw new PyError('TypeError', "'<' not supported between instances of 'OrderedDict' and 'OrderedDict'");
    return d < 0n ? -1 : 1;
  });
  if (!pts.length) return out;
  const first = pts[0][0], last = pts[pts.length - 1][0];
  const span = pct('%s — %s', [fmt_ts(first.astimezone(I(rules, 'tz'))), fmt_ts(last.astimezone(I(rules, 'tz')))]);
  if (first > start || last < start.sub(new dt.PyTimedelta({ minutes: E.SENSOR_GAP_MIN }))) {
    out.set('state', 'not_covered');
    out.set('span', span);
    out.set('text', pct('окно датчиков не покрывает поломку: данные %s, поломка %s. Выводов по соседним данным нет.',
      [span, fmt_ts(start.astimezone(I(rules, 'tz')))]));
    return out;
  }
  const lo = start.sub(new dt.PyTimedelta({ hours: E.SENSOR_HOURS }));
  const win = pts.filter(([t]) => lo <= t && t <= start);
  const cols = new Map(), spor = new Map();
  for (const [, r] of win) {
    for (const [k, v] of I(r, 'values')) setdefault(cols, k, []).push(v);
    for (const [k, v] of ili(G(r, 'disputed'), new Map())) setdefault(spor, k, pct('%s, «%s»', [I(r, 'ref'), v]));
  }
  const lines = [];
  for (const [k, where] of spor) {   // без спорной строки первое, последнее и наибольшее были бы неверны
    cols.delete(k);
    lines.push(pct('%s: значение не прочитать однозначно (%s — тысяча или дробь?), выводов по этому датчику нет; '
      + 'спросите, какое это число', [k, where]));
  }
  for (const [k, vs] of cols) {
    const fayl = I(win[0][1], 'file');
    let mx = vs[0];
    for (const x of vs) if (kakChislo(x) > kakChislo(mx)) mx = x;
    F.add(pct('sensor.%s.first', [k]), pct('%s: первое значение окна', [k]), vs[0], fayl, pct('за %d ч до поломки', [E.SENSOR_HOURS]));
    F.add(pct('sensor.%s.last', [k]), pct('%s: последнее до поломки', [k]), vs[vs.length - 1], fayl, 'до начала поломки');
    F.add(pct('sensor.%s.max', [k]), pct('%s: наибольшее в окне', [k]), mx, fayl, pct('за %d ч до поломки', [E.SENSOR_HOURS]));
    lines.push(pct('%s: %s → %s, наибольшее %s', [k, fmt_num(vs[0], 2), fmt_num(vs[vs.length - 1], 2), fmt_num(mx, 2)]));
  }
  out.set('state', 'covered');
  out.set('span', span);
  out.set('text', pct('окно датчиков покрывает поломку (%s); за %d ч до неё: %s. Часы: %s.', [span, E.SENSOR_HOURS,
    lines.join('; ') || 'числовых столбцов нет', words]));
  return out;
}

Object.assign(E, { classify, history, sensors });

// ---------------------------------------------------------------- шапка разбора (пишет программа)

const ppr_question = (asset) => pct('Какой сейчас интервал ППР для этого узла на станке %s и что в него входит?', [asset]);

function header(event, h, F, safety) {
  const [flagged, reason] = safety;
  const L = [E.SAFETY_LINE];
  if (T(flagged)) {
    L.push(pct('Безопасность: угроза есть — %s. Работы только по наряду-допуску, после снятия энергии и '
      + 'вывешивания бирок.', [reason]));
  } else L.push(pct('Безопасность: %s.', [reason]));
  if (T(I(h, 'seized'))) L.push(pct('Предосторожность: в истории станка было заклинивание (%s).', [pjoin(', ', I(h, 'seized'))]));
  const start = parse_dt(I(event, 'started_at'));
  L.push('', pct('# Поломка: %s, %s', [I(event, 'asset_id'), fmt_ts(start)]), '');
  L.push(pct('- Событие словами наладчика: «%s».%s', [I(event, 'symptom'), T(G(event, 'codes'))
    ? pct(' Коды на пульте: %s.', [I(event, 'codes')]) : '']));
  if (T(G(event, 'ended_at'))) {
    L.push(pct('- Простой: %s мин (с %s по %s).', [I(event, 'duration_minutes'), fmt_ts(start), fmt_ts(parse_dt(I(event, 'ended_at')))]));
  } else L.push(pct('- Станок стоит с %s: минуты простоя пока не оценены.', [fmt_ts(start)]));
  L.push(pct('- Станок: %s; модель — %s (%s).', [plus(I(event, 'asset_id'), T(G(event, 'asset_note'))
    ? pct(' (%s)', [I(event, 'asset_note')]) : ''), ili(I(h, 'model'), 'неизвестна'), I(h, 'model_source')]));
  const fr = I(h, 'freshness');
  if (!T(I(fr, 'file'))) {
    L.push(pct('- Выгрузки ремонтов нет (%s). Подойдёт любое из трёх: свежая выгрузка заявок станка, заявки '
      + 'вставкой в разговор или рассказ наладчика о недавних работах.', [I(h, 'origin')]));
  } else if (T(I(fr, 'untrusted'))) {
    L.push(pct('- Свежесть: в выгрузке ремонтов %s даты из будущего (%s) — время источника не доверено, возраст '
      + 'не называю.', [I(fr, 'file'), pjoin(', ', I(fr, 'future'))]));
  } else if (T(I(fr, 'formed'))) {
    L.push(pct('- Свежесть: выгрузка ремонтов %s сформирована %s (%s дн. назад, %s)%s', [I(fr, 'file'), I(fr, 'formed'),
      I(fr, 'age_days'), I(fr, 'how'), T(I(fr, 'before_event'))
        ? '; заявок после неё в выгрузке нет — самые близкие к поломке могут отсутствовать.' : '.']));
  } else L.push(pct('- Свежесть: когда сформирована выгрузка ремонтов %s, неизвестно.', [I(fr, 'file')]));
  L.push(pct('- Датчики: %s', [I(I(h, 'sensors'), 'text')]));
  if (G(event, 'duration_minutes') !== null) {
    const rate = I(h, 'rate');
    L.push(pct('- Цена простоя: %s', [T(I(rate, 'ok')) ? pct('%s ₽ (%s).', [fmt_num(I(rate, 'cost'), 2), I(rate, 'why')])
      : pct('не оценена — %s. Только минуты и часы, никаких «типовых» сумм.', [I(rate, 'why')])]));
  }
  L.push('', '## Что нашли запросы', '');
  for (const [n, key, title] of [[1, 'q1', 'этот станок'], [2, 'q2', 'станки той же модели']]) {
    const q = I(h, key);
    const nm = n === 1 ? 'asset' : 'sisters';
    const val = (k) => I(I(F.rows, pct('q.%s.%s', [nm, k])), 'value');
    L.push(pct('Запрос %d — %s. Фильтр: %s. Записей: %s; содержательных: %s из %s (шаблонных %s, пустых по смыслу %s).',
      [n, title, I(q, 'filter'), val('records'), val('usable'), val('records'), val('template'), val('empty')]));
    if (T(I(q, 'rows'))) {
      L.push('', '| Заявка | Станок | Открыта | Вид | Что сделано | Цитировать |', '|---|---|---|---|---|---|');
      for (const x of I(q, 'rows')) {
        L.push(pct('| %s | %s | %s | %s | %s | %s |', [I(x, 'ticket'), I(x, 'asset'), I(x, 'opened'), ili(I(x, 'kind'), '—'),
          I(x, 'class') !== 'template' ? I(x, 'notes') : '(шаблон, ниже)', I(E.CLASS_WORDS, I(x, 'class'))]));
      }
    } else {
      L.push(pct('По этому фильтру записей нет. Это не значит, что так ломается впервые: поиск по %s ничего не '
        + 'нашёл.', [I(h, 'origin')]));
    }
    L.push('');
  }
  if (T(I(h, 'signals'))) {
    L.push(pct('Слова-сигналы в записях станка: %s.', [[...I(h, 'signals')].map((kv) => pct('«%s» — %d', kv)).join(', ')]));
  } else L.push('Слов-сигналов («опять», «снова», «временно» и подобных) в записях станка нет.');
  L.push('', '## Шаблоны — не цитировать', '');
  if (T(I(h, 'templates_shown'))) {
    for (const t of I(h, 'templates_shown')) {
      L.push(pct('- «%s» — одинаковый текст на разных станках (станков: %d, моделей: %d — %s): не про этот '
        + 'станок. Заявки: %s.', [I(t, 'text'), I(t, 'assets').length, I(t, 'models').length, pjoin(', ', I(t, 'models')),
        pjoin(', ', I(t, 'tickets'))]));
    }
  } else L.push('В записях запросов шаблонов нет.');
  L.push('', '## Таблица чисел', '', F.table(), '', '## ППР', '');
  if (T(G(event, 'ppr_interval'))) L.push(pct('Текущий интервал ППР со слов человека: «%s».', [I(event, 'ppr_interval')]));
  else L.push(pct('Текущий интервал ППР не назван. В разделе ППР первой строкой напиши вопрос: «%s»', [ppr_question(I(event, 'asset_id'))]));
  const gap = I(h, 'corrective_gap') !== null ? pct('между ними в среднем %s дн.', [I(h, 'corrective_gap')])
    : 'среднего промежутка нет (их меньше двух)';
  L.push(pct('Аварийных ремонтов станка в выгрузке: %d; %s', [I(h, 'corrective').length, gap]));
  L.push('', E.END_MARK, '');
  return L.join('\n');
}

E.SKELETON = [
  E.PARTS[0], '',
  '### Причина 1: <название причины> — уверенность: средняя',
  '**Доводы за:** ', '**Доводы против:** ', '**Первая проверка:** ', '**Ожидаемый ремонт:** ', '',
  E.PARTS[1], '', ''].join('\n');

/** Разбор → [часть программы с меткой, часть модели] или [null, текст]. */
function split(text) {
  const i = text.indexOf(E.END_MARK);
  if (i < 0) return [null, text];
  return [text.slice(0, i + E.END_MARK.length), text.slice(i + E.END_MARK.length)];
}

function digest(text) {
  return crypto.createHash('sha256').update(Buffer.from(text.split('\r\n').join('\n'), 'utf8')).digest('hex');
}

Object.assign(E, { ppr_question, header, split, digest });

// ---------------------------------------------------------------- проверка разбора

const RX_PARTS0 = re.compile('^' + re.escape(E.PARTS[0]) + '\\s*$', re.M);

/** Часть модели → [причины, ошибки]. */
function candidates(part) {
  const errs = [], cands = [];
  const m = RX_PARTS0.search(part);
  if (!m) return [[], [pct('нет раздела «%s»', [E.PARTS[0]])]];
  const end = part.indexOf(E.PARTS[1]);
  const block = part.slice(m.end(), end > m.end() ? end : part.length);
  let cur = null;
  for (const line of block.split('\n')) {
    if (line.startsWith('###')) {
      const mc = E.RX_CAND.match(str.strip(line));
      if (!mc || !E.CONFIDENCE.has(str.lower(mc.group(3)))) {
        errs.push(pct('заголовок «%s» не по форме «### Причина N: название — уверенность: высокая, средняя или '
          + 'низкая»', [str.strip(line)]));
        cur = null;
        continue;
      }
      cur = M([['n', C.pyInt(mc.group(1))], ['title', str.strip(mc.group(2))], ['confidence', str.lower(mc.group(3))],
        ['labels', []], ['text', new Map()]]);
      cands.push(cur);
      continue;
    }
    if (cur === null) continue;
    const ml = E.RX_LABEL.match(line);
    if (ml) {
      cur.get('labels').push(ml.group(1));
      cur.get('text').set(ml.group(1), str.strip(ml.group(2)));
      cur.set('last', ml.group(1));
    } else if (T(G(cur, 'last')) && str.strip(line)) {
      const tx = cur.get('text'), last = cur.get('last');
      tx.set(last, str.strip(tx.get(last) + ' ' + str.strip(line)));
    }
  }
  if (!cands.length && !errs.length) errs.push(pct('в разделе «%s» нет ни одной причины', [E.PARTS[0]]));
  for (const c of cands) {
    if (c.get('title').includes('<') || !c.get('title')) errs.push(pct('причина %d: впиши название вместо заготовки', [c.get('n')]));
    if (!ravno(c.get('labels'), E.LABELS)) {
      errs.push(pct('причина %d: подзаголовки должны идти ровно так: %s — есть: %s', [c.get('n'), E.LABELS.join(' / '),
        c.get('labels').join(' / ') || 'ни одного']));
    }
    for (const lb of E.LABELS) {
      if (c.get('text').has(lb) && !c.get('text').get(lb)) errs.push(pct('причина %d: «%s» пусто', [c.get('n'), lb]));
    }
  }
  if (!cands.every((c, i) => c.get('n') === i + 1)) errs.push('причины нумеруются подряд с 1');
  return [cands, errs];
}

function ticket_regex(known) {
  const pref = new Set();
  for (const t of known) {
    if (re.match('^\\D*?\\d', t)) pref.add(re.match('^(\\D*?)\\d', t).group(1));
  }
  pref.delete('');
  const prefixes = [...pref].sort(cmpPy);
  if (!prefixes.length) return null;
  return re.compile('(?<![\\w-])(?:' + prefixes.map((p) => re.escape(p)).join('|') + ')\\d+(?![\\w-])');
}

/** Часть модели → [причины, ошибки]. Каждая ошибка — что поправить. */
function check_part(part, h, event) {
  const [cands, errs] = candidates(part);
  const known = new Set(pobhod(I(h, 'known_tickets')));
  const citable = new Set(pobhod(I(h, 'citable')));
  const rx = ticket_regex(known);
  const tc = I(h, 'ticket_class');
  for (const c of cands) {
    const za = g(c.get('text'), 'Доводы за', '');
    const whole = [...c.get('text').values()].join(' ');
    const cited = rx ? sortStrok(rx.findall(whole)) : [];
    c.set('cited', []);
    for (const t of cited) {
      if (!known.has(t)) errs.push(pct('причина %d: заявки %s нет в выгрузке ремонтов', [c.get('n'), t]));
      else if (G(tc, t) === 'template') {
        errs.push(pct('причина %d: %s — шаблонная запись (одинаковый текст на станках разных моделей), не '
          + 'довод; убери её', [c.get('n'), t]));
      } else if (G(tc, t) === 'empty') {
        const x = I(I(h, 'q1'), 'rows').concat(I(I(h, 'q2'), 'rows')).find((y) => ravno(I(y, 'ticket'), t));
        errs.push(pct('причина %d: в %s ничего не сказано («%s»), это не довод', [c.get('n'), t, x ? I(x, 'notes') : '']));
      } else if (!citable.has(t)) {
        errs.push(pct('причина %d: %s не из выборки запросов (не этот станок и не станок той же модели по '
          + 'симптому)', [c.get('n'), t]));
      } else if (za.includes(t)) c.get('cited').push(t);
    }
    if (!c.get('cited').length && !low(za).includes('догадка')) {
      errs.push(pct('причина %d: в «Доводы за» нет номера заявки из выборки — допиши слово «догадка»: это '
        + 'рассуждение, а не довод', [c.get('n')]));
    }
  }
  const text = norm_note(part);
  for (const t of I(h, 'templates')) {
    if (Array.from(I(t, 'norm')).length >= 8 && text.includes(I(t, 'norm'))) {
      errs.push(pct('цитата шаблона «%s» — одинаковый текст на разных станках (%d), не про этот станок; убери '
        + 'её', [I(t, 'text'), I(t, 'assets').length]));
    }
  }
  const m = E.FORBIDDEN.search(part);
  if (m) errs.push(pct('«%s»: нет записей — это не «впервые». Пиши: «по фильтру … записей нет»', [m.group(0)]));
  const figs = new Set(pobhod(I(h, 'figure_values')).map((x) => strVse(x)));
  for (const mm of E.RX_COUNT.finditer(part)) {
    if (!figs.has(mm.group(1))) errs.push(pct('число «%s» — не из таблицы чисел; бери числа только оттуда', [mm.group(0)]));
  }
  if (!T(I(I(h, 'rate'), 'ok')) && re.search('₽|руб', part, re.I)) {
    errs.push(pct('простой в рублях без ставки: %s. Оставь минуты и часы', [I(I(h, 'rate'), 'why')]));
  }
  const i = part.indexOf(E.PARTS[1]);
  if (i < 0) errs.push(pct('нет раздела «%s»', [E.PARTS[1]]));
  else {
    const ppr = str.strip(part.slice(i + E.PARTS[1].length));
    if (!ppr) errs.push('раздел ППР пуст: что поменять в интервале или в работах ППР для этого узла');
    else if (!T(G(event, 'ppr_interval')) && !ppr.includes(ppr_question(I(event, 'asset_id')))) {
      errs.push(pct('интервал ППР не назван — первой строкой раздела ППР напиши вопрос дословно: «%s»',
        [ppr_question(I(event, 'asset_id'))]));
    }
  }
  return [cands, errs];
}

Object.assign(E, { candidates, ticket_regex, check_part });

// ---------------------------------------------------------------- запись простоя (договор downtime-record)

function build_record(kase, event, h, cands, kv, rules) {
  const first = cands[0];
  const confirmed = G(kv, 'technician') === 'confirmed';
  const rec = new Map();
  rec.set('contract_version', E.CONTRACT);
  rec.set('site', I(event, 'site'));
  rec.set('asset_id', I(event, 'asset_id'));
  rec.set('asset_id_verbatim', I(event, 'asset_id_verbatim'));
  rec.set('started_at', I(event, 'started_at'));
  rec.set('ended_at', G(event, 'ended_at'));
  rec.set('duration_minutes', G(event, 'duration_minutes'));
  rec.set('reason_code', ili(G(event, 'reason_code'), null));
  rec.set('reason_text', I(event, 'symptom'));
  rec.set('production_wo', ili(G(event, 'production_wo'), null));
  rec.set('production_wo_verbatim', ili(G(event, 'production_wo'), null));
  const start = parse_dt(I(event, 'started_at'));
  rec.set('shift', shift_of(start, rules));
  rec.set('production_day', prod_day(start, rules).isoformat());
  rec.set('source_system', 'breakdown_diagnosis');
  rec.set('source_ref', pct('поломки/%s', [kase]));
  rec.set('diagnosis_ref', pct('breakdown/%s/разбор.md', [kase]));
  rec.set('leading_cause', confirmed ? I(kv, 'cause') : first.get('title'));
  rec.set('leading_cause_confidence', confirmed ? 'high' : I(E.CONFIDENCE, first.get('confidence')));
  rec.set('cited_work_orders', first.get('cited'));
  rec.set('safety_flagged', I(I(h, 'safety'), 0));
  rec.set('safety_reason', I(I(h, 'safety'), 1));
  rec.set('pm_adjustment_proposed', true);
  rec.set('maintenance_wo', ili(G(kv, 'maintenance_wo'), null));
  rec.set('diagnosis_state', confirmed ? 'technician_confirmed' : 'advisory');
  rec.set('technician_step', ili(G(kv, 'technician'), 'pending'));
  rec.set('supersedes', null);
  rec.set('superseded_by', null);
  return rec;
}

/** os.path.splitext(fn)[0] Python: точки в начале имени — не расширение. */
function splitext0(fn) {
  const i = fn.lastIndexOf('.');
  const s = Math.max(fn.lastIndexOf('/'), ospath.SEP === '\\' ? fn.lastIndexOf('\\') : -1);
  if (i <= s) return fn;
  const imya = fn.slice(s + 1, i);
  return /[^.]/.test(imya) ? fn.slice(0, i) : fn;
}

const pusto = (x) => x === null || x === undefined || ravno(x, '');

/** Запись по договору → список нарушений (пустой — годна). */
function validate_record(rec) {
  const errs = [];
  const r = (k) => G(rec, k);
  if (!ravno([...rec.keys()], E.DOWNTIME_FIELDS)) errs.push('поля не по форме записи');
  for (const k of E.REQUIRED) if (pusto(r(k))) errs.push(pct('обязательное поле пусто: %s', [k]));
  const s = parse_dt(r('started_at'));
  if (s === null || !s.tzinfo) errs.push('started_at без пояса');
  if (typeof r('safety_flagged') !== 'boolean') errs.push('safety_flagged не true/false');
  if (T(r('safety_flagged')) && !T(r('safety_reason'))) errs.push('угроза без причины');
  if ((r('ended_at') === null) !== (r('duration_minutes') === null)) errs.push('ended_at и duration_minutes пусты не вместе');
  if (ravno(r('duration_minutes'), 0) && r('ended_at') === null) errs.push('идущий простой с нулём минут');
  if (!vIn(r('diagnosis_state'), ['advisory', 'technician_confirmed', 'superseded'])) errs.push('diagnosis_state не по форме записи');
  if (!vIn(r('technician_step'), ['confirmed', 'pending', 'skipped'])) errs.push('technician_step не по форме записи');
  if (!vIn(r('leading_cause_confidence'), [null, 'high', 'medium', 'low'])) errs.push('leading_cause_confidence не по форме записи');
  if (r('diagnosis_state') === 'technician_confirmed' && r('technician_step') !== 'confirmed') errs.push('подтверждено без шага наладчика');
  if ((r('diagnosis_state') === 'superseded') !== T(r('superseded_by'))) {
    errs.push('заменено без ссылки на заменившую запись или ссылка без пометки «заменено»');
  }
  return errs;
}

// json.load файла записи; не читается — null (Python: except (OSError, ValueError))
function chitatZapis(p) {
  try {
    return [read_json(p)];
  } catch (e) {
    if (lovim(e, ['OSError', 'ValueError'])) return null;
    throw e;
  }
}

/** Записи этой остановки в разобранном файле: тот же станок, не заменённые, та же смена тех же суток. */
function taZhe(r, rec, rules) {
  if (!(r instanceof Map) || !ravno(G(r, 'asset_id'), I(rec, 'asset_id')) || G(r, 'diagnosis_state') === 'superseded') return false;
  const s = parse_dt(G(r, 'started_at'));
  if (s === null || !s.tzinfo) return false;
  return ravno(prod_day(s, rules).isoformat(), I(rec, 'production_day')) && ravno(shift_of(s, rules), I(rec, 'shift'));
}

/** Другая запись в папке поломок на ту же остановку (тот же станок, смена и сутки) → имя файла или null. */
function same_stoppage(rec, folder, own_name, rules) {
  if (!ospath.isdir(folder)) return null;
  for (const fn of C.os_(() => fs.readdirSync(folder), folder).sort(cmpPy)) {
    if (fn === own_name || !str.lower(fn).endsWith('.json')) continue;
    const d = chitatZapis(ospath.join(folder, fn));
    if (d === null) continue;
    for (const r of Array.isArray(d[0]) ? d[0] : [d[0]]) if (taZhe(r, rec, rules)) return fn;
  }
  return null;
}

/** Угроза в прежней записи той же остановки (файл fn) → её причина или null. */
function stoppage_threat(rec, folder, fn, rules) {
  const d = chitatZapis(ospath.join(folder, fn));
  if (d === null) return null;
  for (const r of Array.isArray(d[0]) ? d[0] : [d[0]]) {
    if (taZhe(r, rec, rules) && G(r, 'safety_flagged') !== false) return ili(G(r, 'safety_reason'), 'угроза отмечена, причина не записана');
  }
  return null;
}

E.SUPERSEDE_YES = new Set(['та же заменить', 'та же', 'заменить', 'да', 'согласен', 'согласна', 'подтверждаю', 'утверждаю']);
E.SUPERSEDE_NO = new Set(['разные', 'разные остановки', 'нет', 'не та', 'не та же', 'другая', 'другая остановка']);
E.THREAT_CLEARED = new Set(['та же угроза снята', 'угроза снята']);
E.THREAT_STAYS = new Set(['та же угроза остается', 'угроза остается']);

/** Ответ человека на «та же остановка?» → 'replace' | 'threat_cleared' | 'threat_stays' | 'different' | null. */
function supersede_answer(words, threat) {
  if (ili(words, '').includes('?')) return null;
  const a = str.strip(re.sub('\\s+', ' ', re.sub('[^\\w\\s]', ' ', low(words))));
  if (E.SUPERSEDE_NO.has(a)) return 'different';
  if (T(threat)) {
    if (E.THREAT_CLEARED.has(a)) return 'threat_cleared';
    if (E.THREAT_STAYS.has(a)) return 'threat_stays';
    return null;
  }
  return E.SUPERSEDE_YES.has(a) ? 'replace' : null;
}

/** Повторный разбор той же остановки: прежняя запись в файле fn — «заменено» и ссылка на новую, новая — ссылка на
 *  прежнюю. → source_ref прежней. */
function supersede(rec, folder, fn, rules) {
  const p = ospath.join(folder, fn);
  const d = read_json(p);
  let was = null;
  const out = [];
  for (let r of Array.isArray(d) ? d : [d]) {
    if (taZhe(r, rec, rules)) {
      const n = new Map(E.DOWNTIME_FIELDS.map((k) => [k, G(r, k)]));
      for (const [k, v] of r) if (!E.DOWNTIME_FIELDS.includes(k)) n.set(k, v);
      r = n;
      r.set('contract_version', E.CONTRACT);
      r.set('diagnosis_state', 'superseded');
      r.set('superseded_by', I(rec, 'source_ref'));
      const base = splitext0(fn);
      was = ili(G(r, 'source_ref'), pct('поломки/%s', [base]));
    }
    out.push(r);
  }
  rec.set('supersedes', was);
  write_json(p, Array.isArray(d) ? out : out[0]);
  return was;
}

/** Предпросмотр пары в выгрузке простоев по правилу утреннего отчёта. → [строка MES или null, слова]. */
function mes_pair(rec, src, rules, now) {
  if (!src.downtime.length) return [null, 'выгрузки простоев MES нет — запись войдёт в журнал отдельной строкой'];
  const [tz, words] = clock(rules, 'downtime');
  const skew = src.skewed('downtime', 'maintenance');
  if (tz === null || skew) {
    return [null, pct('часы выгрузки простоев %s — ту же остановку в MES по времени не ищу. Утренний отчёт найдёт её сам по правилу «%s»',
      [skew || words, E.PAIR_RULE])];
  }
  const start = parse_dt(I(rec, 'started_at'));
  let best = null;
  for (const r of src.downtime) {
    if (!ravno(I(r, 'asset'), I(rec, 'asset_id'))) continue;
    const [s] = parse_ts(I(r, 'start'), tz);
    if (s === null || s > now) continue;
    if (ravno(prod_day(s, rules).isoformat(), I(rec, 'production_day')) && ravno(shift_of(s, rules), I(rec, 'shift'))) {
      const d = Math.abs(s.sub(start).total_seconds());
      if (best === null || d < best[0]) best = [d, s, r];
    }
  }
  if (best === null) return [null, pct('той же остановки в MES нет (%s) — запись войдёт в журнал отдельной строкой', [E.PAIR_RULE])];
  const s = best[1].astimezone(I(rules, 'tz'));
  return [best[2], pct('В MES это та же остановка — строка %s, %s; в отчёте цеха она учтётся один раз.', [I(rec, 'asset_id'), fmt_ts(s)])];
}

Object.assign(E, { build_record, validate_record, same_stoppage, stoppage_threat, supersede_answer, supersede, mes_pair });

// ---------------------------------------------------------------- худшее оборудование

/** Ранг 1, 2, 2, 4: равные — один ранг, ничья законна. */
function comp_rank(items, key) {
  const ranks = [];
  const NET = Symbol('prev');
  let prev = NET, r = 0;
  items.forEach((it, i) => {
    const k = key(it);
    if (prev === NET || !ravno(k, prev)) {
      r = i + 1;
      prev = k;
    }
    ranks.push(r);
  });
  return ranks;
}

/** Слова, повторяющиеся в содержательных записях станка (в двух и больше) → «слова — в N из M» или null. */
function theme(notes) {
  if (notes.length < 2) return null;
  const c = new Map(), word = new Map(), order = [];
  for (const n of notes) {
    const seen = new Set();
    for (const w of re.findall('[а-яa-z]+', low(n))) {
      if (Array.from(w).length < 4 || E.STOP.has(w) || E.EMPTY_WORDS.has(w)) continue;
      const s = srez(w, 0, 5);
      if (!word.has(s)) {
        word.set(s, w);
        order.push(s);
      }
      seen.add(s);
    }
    for (const s of seen) c.set(s, (c.get(s) || 0) + 1);
  }
  const top = c.size ? Math.max(...c.values()) : 0;
  if (top < 2) return null;
  const best = order.filter((s) => c.get(s) === top).slice(0, 3);
  return pct('%s — в %d из %d записей', [best.map((s) => pct('«%s»', [word.get(s)])).join(', '), top, notes.length]);
}

const sravnit = (a, b) => (typeof a === 'string' && typeof b === 'string' ? cmpPy(a, b) : kakChislo(a) - kakChislo(b));
/** sorted(…, key=lambda r: (-r[k], r['asset'])) */
const poChisluIImeni = (k) => (a, b) => (kakChislo(b.get(k)) - kakChislo(a.get(k))) || sravnit(a.get('asset'), b.get('asset'));

/** Рейтинг худшего оборудования → [модель рейтинга, таблица чисел]. */
function fleet(src, rules, pr, now, wfrom = null, wto = null) {
  const F = new Figures();
  const [cls] = classify(src);
  const ppr = new Set(pobhod(ili(G(pr, 'ppr_codes'), ['ППР', 'ПЛАНОВЫЙ РЕМОНТ', 'ТО'])).map((c) => str.upper(nuzhnaStroka(c, 'upper'))));
  const uncoded = new Set(pobhod(ili(G(pr, 'uncoded_codes'), ['прочее', 'прочие', 'другое', 'без причины', '-'])).map(plower));
  const events = [], untrusted = [], seen = new Set();
  let basis, words;
  if (src.downtime.length) {
    let tz;
    [tz, words] = clock(rules, 'downtime');
    basis = pct('выгрузка простоев %s', [ili(g(src.files, 'downtime'), '')]);
    if (tz === null) [tz, words] = [I(rules, 'tz'), 'не объявлены — прочитаны как местное время площадки'];
    for (const r of src.downtime) {
      const [s] = parse_ts(I(r, 'start'), tz);
      if (s === null) continue;
      if (s > now) {
        untrusted.push(I(r, 'ref'));
        continue;
      }
      const key = JSON.stringify([C.tipPy(I(r, 'asset')), strVse(I(r, 'asset')), String(s._utcUs())]);
      if (seen.has(key)) continue;
      seen.add(key);
      const [e] = parse_ts(I(r, 'end'), tz);
      const stated = parse_num(I(r, 'minutes'));
      let mins = null, ongoing = false;
      if (e === null && stated === null) ongoing = true;
      else if (e === null) mins = stated;
      else if (e >= s) {
        const span = e.sub(s).total_seconds() / 60.0;
        mins = stated === null || Math.abs(stated - span) <= 1 ? span : null;
      }
      const code = pstrip(ili(I(r, 'reason'), ''));
      if (ppr.has(str.upper(code))) continue;
      events.push(M([['asset', I(r, 'asset')], ['day', prod_day(s, rules)], ['minutes', mins], ['ongoing', ongoing],
        ['code', code || '(пусто)'], ['uncoded', !code || uncoded.has(str.lower(code))], ['ref', I(r, 'ref')]]));
    }
  } else {
    [basis, words] = ['аварийные заявки на ремонт (выгрузки простоев нет)', 'даты заявок'];
    for (const r of src.maintenance) {
      if (!E.CORRECTIVE.includes(low(I(r, 'kind')))) continue;
      let o = parse_dt(I(r, 'opened')), c = parse_dt(I(r, 'closed'));
      if (o === null) continue;
      if (!o.tzinfo) o = o.replace({ tzinfo: I(rules, 'tz') });
      if (c && !c.tzinfo) c = c.replace({ tzinfo: I(rules, 'tz') });
      const mins = c && c >= o ? c.sub(o).total_seconds() / 60.0 : null;
      events.push(M([['asset', I(r, 'asset')], ['day', prod_day(o, rules)], ['minutes', mins], ['ongoing', c === null],
        ['code', ili(I(r, 'reason'), '(пусто)')], ['uncoded', !T(I(r, 'reason'))], ['ref', I(r, 'ref')]]));
    }
  }
  const days = events.map((e) => e.get('day')).sort((a, b) => a.toordinal() - b.toordinal());
  const d_from = T(wfrom) ? parse_date(wfrom) : (days.length ? days[0] : null);
  const d_to = T(wto) ? parse_date(wto) : (days.length ? days[days.length - 1] : null);
  const win = events.filter((e) => {
    if (!d_from) return false;
    if (d_to === null && d_from <= e.get('day')) {
      throw new PyError('TypeError', "'<=' not supported between instances of 'datetime.date' and 'NoneType'");
    }
    return d_from <= e.get('day') && e.get('day') <= d_to;
  });
  const hist = new Map();
  for (const r of src.maintenance) setdefault(hist, I(r, 'asset'), []).push(r);
  const period = pct('%s — %s', [fmt_day(d_from), fmt_day(d_to)]);
  const rows = new Map();
  for (const e of win) {
    const a = setdefault(rows, e.get('asset'), M([['asset', e.get('asset')], ['events', 0], ['minutes', 0.0],
      ['with_minutes', 0], ['ongoing', 0], ['codes', new Map()]]));
    a.set('events', a.get('events') + 1);
    a.get('codes').set(e.get('code'), (a.get('codes').get(e.get('code')) || 0) + 1);
    if (e.get('ongoing')) a.set('ongoing', a.get('ongoing') + 1);
    else if (e.get('minutes') !== null) {
      a.set('minutes', a.get('minutes') + kakChislo(e.get('minutes')));
      a.set('with_minutes', a.get('with_minutes') + 1);
    }
  }
  for (const [a, r] of rows) {
    const hs = g(hist, a, []);
    r.set('name', ili(G(ili(g(src.assets, a), new Map()), 'name'), ''));
    r.set('mttr', r.get('with_minutes') ? new PyFloat(pyRound(r.get('minutes') / r.get('with_minutes'), 1)) : null);
    const top = [...r.get('codes')].sort((x, y) => (y[1] - x[1]) || sravnit(x[0], y[0]))[0];
    r.set('top_code', top[0]);
    r.set('top_share', new PyFloat(pyRound(top[1] / r.get('events'), 3)));
    const good = hs.filter((x) => ['own', 'model_repeat'].includes(g(cls, I(x, 'ticket')))).map((x) => I(x, 'notes'));
    r.set('notes', pct('%d из %d', [good.length, hs.length]));
    r.set('theme', theme(good));
    r.set('signals', hs.filter((x) => g(cls, I(x, 'ticket')) !== 'template' && E.SIGNALS.some((w) => low(I(x, 'notes')).includes(w))).length);
    const firsts = hs.map((x) => parse_date(I(x, 'opened'))).filter((d) => d).sort((p, q) => p.toordinal() - q.toordinal());
    if (!hs.length) r.set('coverage', 'истории ремонтов нет');
    else if (firsts.length && d_from && firsts[0] > d_from) r.set('coverage', pct('история с %s', [fmt_day(firsts[0])]));
    else r.set('coverage', 'весь срок');
    r.delete('codes');
    F.add(pct('fleet.%s.minutes', [a]), pct('%s: минут простоя', [a]), new PyFloat(pyRound(r.get('minutes'), 1)), basis,
      period + ', без ППР и идущих');
    F.add(pct('fleet.%s.events', [a]), pct('%s: событий', [a]), r.get('events'), basis, period + ', без ППР');
  }
  // в рейтинг минут — только станки с доверенными минутами; идущая остановка — не ноль, а «вне рейтинга»
  const by_min = [...rows.values()].filter((r) => r.get('with_minutes')).sort(poChisluIImeni('minutes'));
  comp_rank(by_min, (r) => pyRound(r.get('minutes'), 1)).forEach((k, i) => by_min[i].set('rank_minutes', k));
  const by_cnt = [...rows.values()].sort(poChisluIImeni('events'));
  comp_rank(by_cnt, (r) => r.get('events')).forEach((k, i) => by_cnt[i].set('rank_events', k));
  for (const r of rows.values()) r.set('minutes', new PyFloat(r.get('minutes')));
  const total = win.length;
  const unc = win.filter((e) => e.get('uncoded')).length;
  F.add('fleet.events', 'Событий в окне', total, basis, period + ', без ППР');
  F.add('fleet.uncoded', 'Событий без причины или «прочее»', unc, basis, period);
  const share = total ? new PyFloat(pyRound(unc / total, 3)) : null;
  F.add('fleet.uncoded_share', 'Доля событий без причины, %', share !== null ? new PyFloat(pyRound(share.v * 100, 1)) : null,
    'расчёт разбора', 'без причины / все события');
  const assets = [...src.assets.keys()];
  const vseImena = [...rows.keys()].concat(assets.filter((a) => !rows.has(a)));
  const sortImena = (xs) => xs.slice().sort(sravnit);
  const model = M([
    ['period', period], ['from', d_from ? d_from.isoformat() : null], ['to', d_to ? d_to.isoformat() : null],
    ['basis', basis], ['clock', words], ['origin', src.origin], ['events', total], ['uncoded', unc],
    ['uncoded_share', share], ['untrusted', untrusted],
    ['by_minutes', by_min.map((r) => r.get('asset'))], ['by_events', by_cnt.map((r) => r.get('asset'))], ['rows', rows],
    ['ongoing', by_cnt.filter((r) => r.get('ongoing')).map((r) => r.get('asset'))],
    ['out_of_minutes', by_cnt.filter((r) => !r.get('with_minutes')).map((r) => r.get('asset'))],
    ['no_history', sortImena([...new Set(vseImena)].filter((a) => !hist.has(a)))],
    ['no_events', sortImena(assets.filter((a) => !rows.has(a) && hist.has(a)))]]);
  return [model, F];
}

function fleet_page(m, F) {
  const L = [pct('# Худшее оборудование: %s', [I(m, 'period')]), ''];
  L.push(pct('События: %s; часы: %s. Источник: %s.', [I(m, 'basis'), I(m, 'clock'), I(m, 'origin')]));
  if (I(m, 'uncoded_share') !== null && I(m, 'uncoded_share') >= 0.2) {
    L.push(pct('Причина не записана или «прочее» у %s %% событий (%d из %d): рейтинг по причинам ненадёжен, '
      + 'а запись причин — сама по себе то, что стоит наладить.', [fmt_num(kakChislo(I(m, 'uncoded_share')) * 100, 1),
      I(m, 'uncoded'), I(m, 'events')]));
  }
  if (T(I(m, 'untrusted'))) L.push(pct('Строки с временем из будущего не учтены: %s.', [pjoin(', ', I(m, 'untrusted'))]));
  L.push('', 'Два рейтинга, потому что они про разное: много минут при малом числе событий — крупный узел, '
    + 'ремонт или запчасть на полку; много событий по нескольку минут — хронические мелкие остановки, '
    + 'чаще их лечит ППР или наладка. Равные значения — один ранг.', '');
  const head = ['| Ранг | Станок | Минут | Событий | Среднее восстановление, мин | Частая причина | Записи ремонтов: '
    + 'содержательных | Повторяется в записях | Слова-сигналы | История |', '|---|---|---|---|---|---|---|---|---|---|'];
  for (const [title, order, rk] of [['## По минутам простоя', I(m, 'by_minutes'), 'rank_minutes'],
    ['## По частоте', I(m, 'by_events'), 'rank_events']]) {
    L.push(title, '', ...head);
    for (const a of order) {
      const r = I(I(m, 'rows'), a);
      L.push(pct('| %d | %s%s | %s%s | %d | %s | %s (%s %%) | %s | %s | %d | %s |', [
        I(r, rk), a, T(I(r, 'name')) ? pct(' (%s)', [I(r, 'name')]) : '',
        T(I(r, 'with_minutes')) ? fmt_num(I(r, 'minutes'), 1) : '—',
        T(I(r, 'ongoing')) ? pct(' (+%d идёт)', [I(r, 'ongoing')]) : '', I(r, 'events'),
        I(r, 'mttr') !== null ? fmt_num(I(r, 'mttr'), 1) : '—', I(r, 'top_code'),
        fmt_num(kakChislo(I(r, 'top_share')) * 100, 0), I(r, 'notes'), ili(I(r, 'theme'), '—'), I(r, 'signals'), I(r, 'coverage')]));
    }
    L.push('');
  }
  if (T(I(m, 'ongoing'))) L.push(pct('Станок стоит сейчас — его идущая остановка вне минут, это не ноль: %s.', [pjoin(', ', I(m, 'ongoing'))]));
  if (T(I(m, 'out_of_minutes'))) {
    L.push(pct('Вне рейтинга по минутам (доверенных минут нет — остановка идёт или минуты не сходятся): %s.', [pjoin(', ', I(m, 'out_of_minutes'))]));
  }
  if (T(I(m, 'no_history'))) L.push(pct('Без истории ремонтов: %s. Это не значит, что они надёжны: о них нет данных.', [pjoin(', ', I(m, 'no_history'))]));
  if (T(I(m, 'no_events'))) L.push(pct('В окне простоев нет: %s.', [pjoin(', ', I(m, 'no_events'))]));
  L.push('', '## Таблица чисел', '', F.table(), '');
  return L.join('\n');
}

Object.assign(E, { splitext0, comp_rank, theme, fleet, fleet_page });
