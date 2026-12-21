'use strict';
// trade.py, строки 997–1476 на JS: команды new, score, check, choose; задание на записку и её проверка; ввод слов
// человека, согласие и имя (одно правило набора). Эталон — trade.py; функции — те же, с теми же именами, в общем
// объекте M.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const o = require('./obshchee.cjs');

const { PyError, PyFloat, json, re, str, dt, ospath } = o._sovm;
const { M, N, D, g, pset, pct, strPy, srez, dlina } = o;

const VS = () => require(path.join(__dirname, '..', 'vid_sravneniya.cjs'));
const sha256 = (t) => crypto.createHash('sha256').update(Buffer.from(t, 'utf8')).digest('hex');
const dumps = (x, indent = null) => json.dumps(x, indent === null ? { ensureAscii: false } : { ensureAscii: false, indent });

/** os.remove: ошибка ОС — как у Python. */
function udalit(p) {
  try {
    fs.unlinkSync(p);
  } catch (e) {
    throw o.osErr(e, p);
  }
}

/** open(p, 'a').write(t) */
function dopisat(p, t) {
  try {
    fs.appendFileSync(p, t);
  } catch (e) {
    throw o.osErr(e, p);
  }
}

// ---------------------------------------------------------------- команды

M.ZAGOTOVKA = D([
  ['study_ref', '<номер сравнения>'],
  ['site', '<площадка или подразделение>'],
  ['topic', '<что выбираем>'],
  ['variants_file', 'варианты.csv'],
  ['normalization', M.OTNOSHENIE],
  ['criteria', [
    D([['property', '<свойство из таблицы вариантов>'], ['name', '<как называет человек>'], ['weight', null],
      ['direction', '<больше лучше | меньше лучше>'], ['unit', '<единица>'], ['kind', M.MERA], ['precision', null]]),
    D([['property', '<свойство-балл>'], ['name', '<как называет человек>'], ['weight', null],
      ['direction', M.BOLSHE], ['unit', 'балл'], ['kind', M.SHKALA], ['scale', [1, 5]]]),
  ]],
  ['requirements', [
    D([['property', '<свойство>'], ['op', '<='], ['threshold', null], ['unit', '<единица>'],
      ['name', '<требование словами человека>']]),
  ]],
]);
M.ZAGOTOVKA_CSV = 'variant_id;name;status;status_detail;source_ref;<свойство> [<единица>];source_ref:<свойство>\n';

function k_new(args) {
  if (args.length !== 1) throw new M.Otkaz(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: `new <номер сравнения>`.');
  const P = M.papka(args[0], true);
  const sdelano = [];
  const pm = ospath.join(P, M.MATRICA);
  if (!ospath.exists(pm)) {
    const z = o.kopiya(M.ZAGOTOVKA, D([['study_ref', args[0]]]));
    M._zapisat(pm, dumps(z, 2) + '\n');
    sdelano.push(M._put(pm));
  }
  const pv = ospath.join(P, 'варианты.csv');
  if (!ospath.exists(pv) && !ospath.exists(ospath.join(P, 'варианты.json'))) {
    M._zapisat(pv, M.ZAGOTOVKA_CSV);
    sdelano.push(M._put(pv));
  }
  return pct('ТВОЯ РАБОТА, человека не спрашивай: заполни %s по словам и таблице человека — критерии с весом, '
    + 'направлением и единицей, обязательные требования; варианты — по одной строке, у каждого значения источник. '
    + 'Заготовки: %s. Чего у человека нет — спроси его, не подставляй. Затем `score %s`.',
  [M._put(P), sdelano.join(', ') || 'файлы уже были, их не трогал', args[0]]);
}

const flZ = (x) => (typeof x === 'number' ? new PyFloat(x) : x);
const flD = (d, polya) => (d === null ? null : D(o.items(d).map(([k, x]) => [k, polya.includes(k) ? flZ(x) : x])));

/** Расчёт для записи: float Python — PyFloat (итоги, полоса, отрыв, значения, переломы, расстояния). */
function chuvstvZapis(c) {
  if (c === null) return null;
  return D(o.items(c).map(([k, x]) => {
    if (k === 'weight' || k === 'distance') return [k, flZ(x)];
    if (k === 'up' || k === 'down') return [k, flD(x, ['t'])];
    if (k === 'regimes') return [k, x.map((r) => flD(r, ['ot', 'do']))];
    return [k, x];
  }));
}

function k_score(args) {
  if (args.length !== 1) throw new M.Otkaz(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: `score <номер сравнения>`.');
  const ref = args[0];
  const [P, Mx, K, Tr, V, pv] = M.zagruzit(ref);
  const R = M.poschitat(Mx, K, Tr, V);
  if (R.verdikt === 'пусто') {
    const prichiny = R.diskv.concat(R.ne_ustan, R.nepolnye).map((d) => pct('%s — %s', [d.id, o.own(d, 'violated')
      ? 'дисквалифицирован' : 'нет значений: ' + o.or(o.or(g(d, 'gaps'), g(d, 'requirements')), []).join(', ')]))
      .concat(R.neocenen.map((d) => pct('%s — %s', [d.id, d.status])));
    throw new M.Otkaz(10, 'NORANK', pct('СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением:\n«Ни один вариант не попал в ранг:\n%s\n'
      + 'Назовите недостающие значения с источником — без них сравнивать нечего.»\n\nОтвет впиши в таблицу вариантов его '
      + 'словами, затем снова `score %s`.', [prichiny.join('\n'), ref]));
  }
  const f = M.Chisla();
  const tekst = M.tablica(Mx, K, Tr, V, R, f);
  const fp = M.otpechatok(Mx, K, Tr, V);
  let snyat = '';
  const pv_ = ospath.join(P, M.VYBOR);
  if (ospath.isfile(pv_)) {
    const staryy = M._zapis_programmy(pv_, (d) => ['fingerprint', 'variant_id', 'name']
      .every((k) => typeof o.G(d, k) === 'string'), pct('СКАЖИ ЧЕЛОВЕКУ дословно:\n«Запись выбора по сравнению %s '
      + 'испорчена — похоже, поверх неё записан другой файл. Выбор нужно записать заново.»\n\nЗатем: файл %s не правь и не '
      + 'удаляй — переименуй его в выбор-испорчен.json и снова `score %s`.', [ref, M._put(pv_), ref]));
    if (g(staryy, 'fingerprint') !== fp) {
      pset(staryy, 'snyat', pct('расчёт изменился: %s', [M._seychas()]));
      dopisat(ospath.join(P, M.ISTORIYA), dumps(staryy) + '\n');
      udalit(pv_);
      // проверка Кими 06.12, находка 17: только три метки навыка и без имён файлов в тексте человеку
      snyat = pct('СКАЖИ ЧЕЛОВЕКУ дословно:\n«Прежний выбор (%s, вариант %s) относился к другому расчёту и снят; он '
        + 'сохранён в истории выборов этого сравнения.»\n\nЗатем — по заданию ниже.\n\n', [staryy.name, staryy.variant_id]);
    }
  }
  try {
    fs.unlinkSync(ospath.join(P, M.VOPROS));
  } catch (e) {
    if (!o.oshibkaOs(e)) throw e;
  }
  M._zapisat(ospath.join(P, M.TABLICA), tekst);
  VS().vypustit(VS().tablica_doc(Mx, R, (i) => M._imya(V, i), tekst, dt.PyDate.today()),
    pct('Сравнение-вариантов-%s', [ref]), ['html', 'pdf']);
  const imena = V.map((v) => v.variant_id).concat(V.filter((v) => v.name).map((v) => v.name));
  const vhodnye = [Mx.study_ref, Mx.site, Mx.topic, pv].concat(K.map((k) => k.name), K.map((k) => k.property),
    K.map((k) => k.unit), Tr.map((t) => t.name), Tr.map((t) => t.unit),
    [].concat(...V.map((v) => o.values(v.properties).map((pr) => o.or(g(pr, 'source'), '')))),
    V.map((v) => v.status_detail));
  const zapis = D([['version', M.VERSIYA], ['fingerprint', fp], ['made_at', M._seychas()], ['study_ref', Mx.study_ref],
    ['verdict', R.verdikt], ['first', R.pervye], ['ranked', R.ids], ['order', R.poryadok], ['rank', R.rang],
    ['totals', D(o.items(R.itog).map(([i, x]) => [i, flZ(x)]))],
    ['band', R.polosa_float ? flZ(R.polosa) : R.polosa], ['gap', o.own(R, 'otryv') ? flZ(R.otryv) : null],
    ['disqualified', R.diskv.map((d) => D(o.items(d).map(([k, x]) => [k, k === 'violated'
      ? x.map((n) => flD(n, ['value'])) : x])))],
    ['not_established', R.ne_ustan], ['incomplete', R.nepolnye], ['not_evaluated', R.neocenen], ['bases', R.bazy],
    ['all_judgment', R.vse_suzhdenie], ['sensitivity', R.chuvstv.map(chuvstvZapis)],
    ['decisive', chuvstvZapis(R.reshayushchiy)], ['fragile', R.hrupko], ['grid', R.setka],
    ['figures', o.sortedSet(f.vse).map(flZ)],
    ['variants', V.map((v) => D([['id', v.variant_id], ['name', v.name]]))],
    ['criteria', K.map((k) => D([['property', k.property], ['name', k.name]]))],
    ['names', imena], ['input_texts', vhodnye.filter((x) => o.T(x))]]);
  M._zapisat(ospath.join(P, M.RASCHET), json.dumps(zapis, { ensureAscii: false, indent: 1, default: (x) => [...x] }) + '\n');
  const probely = R.nepolnye.map((d) => pct('%s — нет «%s»', [M._imya(V, d.id), d.gaps.join('», «')]))
    .concat(R.ne_ustan.map((d) => pct('%s — нет значения для требования «%s»', [M._imya(V, d.id), d.requirements.join('», «')])));
  if (probely.length) {
    return snyat + pct('СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением, без своих добавлений:\n«В ранг не попали из-за '
      + 'пробелов:\n%s\nПустое я не считаю нулём. Назовёте эти значения с источником (файл и место или ваша оценка) — '
      + 'пересчитаю. Или сравниваем без них?»\n\nНазвал значения — впиши их в таблицу вариантов его числами и с '
      + 'источником, затем снова `score %s`. Ответил «без них» — дальше по заданию ниже.\n\n', [probely.join('\n'), ref])
      + zadanie_zapiski(ref, P, R, V);
  }
  return snyat + zadanie_zapiski(ref, P, R, V);
}

function zadanie_zapiski(ref, P, R, V) {
  const vi = (i) => M._imya(V, i);
  const s = [pct('ТВОЯ РАБОТА, человека не спрашивай. Прочитай таблицу сравнения %s и напиши записку %s — её прочтёт и '
    + 'подпишет человек. Числа бери только из таблицы, своих не считай. Разделы по порядку:',
  [M._put(ospath.join(P, M.TABLICA)), M._put(ospath.join(P, M.ZAPISKA))]), ''];
  const vd = R.verdikt;
  if (vd === 'победитель') {
    s.push(pct('1. Первая строка: «Рекомендация: %s» и одна фраза почему. Рекомендуешь не первого по расчёту — напиши в '
      + 'этой строке «%s» и причину.', [vi(R.pervye[0]), M.F_NE_PERVYY]));
  } else if (['шум', 'ничья'].includes(vd)) {
    s.push(pct('1. Первая строка: «Рекомендация: %s» — и чем выбирать между %s, если не числом (цена ошибки, проверка, '
      + 'которую стоит сделать). Победителя не называй.', [M.F_NET_POBEDITELYA, R.pervye.map(vi).join(', ')]));
  } else {
    s.push(pct('1. Первая строка: «Рекомендация: %s — единственный вариант в ранге, сравнивать его не с чем».',
      [vi(R.ids[0])]));
  }
  s.push('2. «## Обоснование» — почему, по таблице: какие критерии дали отрыв.');
  if (R.chuvstv.length) {
    const r = R.reshayushchiy;
    s.push(pct('3. «## Чувствительность» — словами таблицы: %s%s.', [r
      ? pct('на каком критерии держится решение («%s») и при каком весе меняется первый', [r.name])
      : pct('первый %s ни при каком весе одного критерия', [M.F_USTOYCHIVO]), R.hrupko ? '; скажи, что решение хрупкое' : '']));
  } else s.push('3. «## Чувствительность» — одной строкой: не считается, в ранге меньше двух вариантов.');
  s.push('4. «## Отброшено и почему» — каждый вариант, кроме рекомендованного, с причиной: дисквалифицирован (какое '
    + 'требование), нет значений (каких), ни разу не первый на сетке весов, или при каких весах он был бы первым.');
  s.push('5. «## Остаточные риски» — что остаётся у рекомендованного варианта: непроверенное, оценки людей вместо '
    + 'измерений, близкий перелом. Рисков «нет» не бывает.');
  if (R.vse_suzhdenie) s.push(pct('Все оценки — оценки людей: напиши в записке, что сравнение «%s».', [M.F_LYUDI]));
  s.push('', pct('Затем `check %s`; ответ не 0 — исправь записку по отказу, не больше трёх раз, дальше — ответ человеку '
    + 'как есть.', [ref]));
  return s.join('\n');
}

Object.assign(M, { k_new, k_score, zadanie_zapiski });

// ---------------------------------------------------------------- проверка записки

M.RX_DATA = re.compile(String.raw`\b\d{1,2}\.\d{1,2}\.\d{2,4}\b|\b\d{4}-\d{2}-\d{2}(?:T[\d:+-]+)?\b|\b\d{1,2}:\d{2}\b`);
M.RX_CHISLO = re.compile('(?<![\\w.,])-?\\d+(?:[ \u00a0\u202f]\\d{3}(?!\\d))*(?:[.,]\\d+)?');
const RX_PUNKT = re.compile(String.raw`(?m)^\s*(?:#+\s*)?\d+[.)]\s`);
const RX_RAZRYAD = re.compile('[ \u00a0\u202f]');

/** Числа текста: [значение, знаков после запятой, как написано]. */
function _chisla_teksta(t) {
  t = M.RX_DATA.sub(' ', t);
  t = RX_PUNKT.sub(' ', t);
  const out = [];
  for (const m of M.RX_CHISLO.finditer(t)) {
    const nach = m.start();
    if (nach >= 1 && t[nach - 1] === '-' && nach >= 2 && str.isalnum(t[nach - 2])) continue;  // часть кода: СР-2026
    const s = str.lstrip(m.group(0), '-');
    const chasti = !RX_RAZRYAD.search(s) ? [s] : [s].concat(RX_RAZRYAD.split(s));
    out.push(chasti.map((c) => {
      const x = M.RZ.pyFloat(RX_RAZRYAD.sub('', c).split(',').join('.'));
      const d = c.includes(',') ? dlina(c.split(',').pop()) : (c.includes('.') ? dlina(c.split('.').pop()) : 0);
      return [x, d, c];
    }));
  }
  return out;
}

function _est(x, d, dopustimye) {
  const tol = 0.5 * 10 ** (-d) + 1e-9;
  return dopustimye.some((y) => Math.abs(Math.abs(N(x)) - Math.abs(N(y))) <= tol);
}

/** Назван ли вариант: код — с учётом регистра (код «А» — не союз «а»), имя — без учёта. */
function _upominaet(tekst, v) {
  for (const [s, flagi] of [[o.I(v, 'id'), 0], [o.I(v, 'name'), re.I]]) {
    if (o.T(s) && re.search(String.raw`(?<![\w-])` + re.escape(s) + String.raw`(?![\w-])`, tekst, flagi)) return true;
  }
  return false;
}

const RAZDELY = [['obosn', 'обоснован'], ['chuv', 'чувствительн'], ['otbr', 'отброшен'], ['risk', 'риск']];

function _razdely(tekst) {
  const out = D([]);
  let tek = null;
  for (const s of M._splitlines(tekst)) {
    if (s.startsWith('#')) {
      const z = str.lower(str.strip(str.lstrip(s, '#')));
      const n = RAZDELY.find(([, slovo]) => z.includes(slovo));
      tek = n ? n[0] : null;
      if (tek) pset(out, tek, []);
      continue;
    }
    if (tek) out[tek].push(s);
  }
  return D(o.items(out).map(([k, v]) => [k, str.strip(v.join('\n'))]));
}

/** str.splitlines() Python: концы строк \n \r \r\n \v \f \x1c \x1d \x1e \x85 \u2028 \u2029 */
function splitlines(t) {
  const out = t.split(/\r\n|[\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/);
  if (out.length && out[out.length - 1] === '') out.pop();
  return out;
}
M._splitlines = splitlines;

Object.assign(M, { _chisla_teksta, _est, _upominaet, _razdely });

const RX_RISKOV_NET = re.compile(String.raw`^[\s*_-]*(нет|рисков нет|не выявлено|отсутствуют)\b`);

/** Список отказов записки; пусто — записка готова к показу. */
function proverit_zapisku(tekst, R) {
  const oshibki = [];
  const V = o.I(R, 'variants');
  const vi = D([]);
  for (const v of V) pset(vi, o.I(v, 'id'), v);
  const ids = o.keys(vi);
  const ranked = o.I(R, 'ranked');
  const stroki = splitlines(tekst).filter((s) => str.strip(s) && !str.lstrip(s).startsWith('#'));
  const pervaya = stroki.length ? str.strip(str.strip(stroki[0]), '*_ ').split('**').join('') : '';
  if (!str.lower(pervaya).startsWith('рекомендация:')) {
    oshibki.push(pct('первая строка записки (после заголовка) — «Рекомендация: …», а сейчас «%s»', [srez(pervaya, 0, 80)]));
  } else {
    const nazvany = ids.filter((i) => _upominaet(pervaya, vi[i]));
    const plohie = nazvany.filter((i) => !o.vIn(i, ranked));
    if (plohie.length) {
      oshibki.push(pct('в рекомендации вариант вне ранга: %s — дисквалифицированный, неполный или не оценённый '
        + 'вариант рекомендовать нельзя', [plohie.join(', ')]));
    }
    const vd = o.I(R, 'verdict');
    if (['шум', 'ничья'].includes(vd) && !str.lower(pervaya).includes(M.F_NET_POBEDITELYA)) {
      oshibki.push(pct('по расчёту победителя нет (%s) — в строке рекомендации нужно «%s»',
        [vd === 'шум' ? 'в пределах шума' : 'ничья', M.F_NET_POBEDITELYA]));
    }
    if (['победитель', 'один'].includes(vd)) {
      const pobeditel = o.I(o.I(R, 'first'), 0);
      if (!o.vIn(pobeditel, nazvany)) {
        if (!nazvany.length) oshibki.push('в строке рекомендации не назван вариант (код или имя)');
        else if (!str.lower(pervaya).includes(M.F_NE_PERVYY)) {
          oshibki.push(pct('рекомендован не первый по расчёту (первый — %s): в этой строке нужно «%s» и причина',
            [pobeditel, M.F_NE_PERVYY]));
        }
      }
    }
  }
  const razd = _razdely(tekst);
  for (const [k, imya] of [['obosn', '## Обоснование'], ['chuv', '## Чувствительность'],
    ['otbr', '## Отброшено и почему'], ['risk', '## Остаточные риски']]) {
    if (!o.T(g(razd, k))) oshibki.push(pct('нет раздела «%s» или он пустой', [imya]));
  }
  const chuv = g(razd, 'chuv', '');
  if (chuv && o.T(o.I(R, 'sensitivity'))) {
    const r = o.I(R, 'decisive');
    if (o.T(r) && !(str.lower(chuv).includes(str.lower(o.I(r, 'name'))) || str.lower(chuv).includes(str.lower(o.I(r, 'property'))))) {
      oshibki.push(pct('в «Чувствительности» не назван критерий, на котором держится решение: «%s»', [r.name]));
    }
    if (!o.T(r) && !str.lower(chuv).includes(M.F_USTOYCHIVO)) {
      oshibki.push(pct('в «Чувствительности» нужно сказать, что первый %s ни при каком весе', [M.F_USTOYCHIVO]));
    }
    if (o.T(o.I(R, 'fragile')) && !str.lower(chuv).includes(M.F_HRUPKO)) {
      oshibki.push(pct('перелом ближе %s п. п. — в «Чувствительности» нужно сказать, что решение хрупкое',
        [M.ch_vhod(M.HRUPKO)]));
    }
  }
  const otbr = g(razd, 'otbr', '');
  if (otbr !== null && o.T(g(razd, 'otbr'))) {
    const rek = pervaya ? ids.filter((i) => _upominaet(pervaya, vi[i])) : [];
    for (const i of ids) {
      if (rek.includes(i) && o.vIn(i, ranked)) continue;
      if (!_upominaet(otbr, vi[i])) oshibki.push(pct('в «Отброшено и почему» не назван вариант %s и его причина', [i]));
    }
  }
  const risk = g(razd, 'risk', '');
  if (risk && RX_RISKOV_NET.match(str.lower(risk))) {
    oshibki.push('«Остаточные риски»: рисков «нет» не бывает — назови, что остаётся у рекомендованного варианта');
  }
  if (o.T(o.I(R, 'all_judgment')) && !str.lower(tekst).includes(M.F_LYUDI)) {
    oshibki.push(pct('все оценки — оценки людей: в записке нужно «%s»', [M.F_LYUDI]));
  }
  let dopustimye = o.I(R, 'figures').slice();
  for (const x of o.I(R, 'input_texts').concat(o.I(R, 'names'))) {
    for (const gr of _chisla_teksta(x)) dopustimye = dopustimye.concat(gr.map((c) => c[0]));
  }
  const chuzhie = [];
  for (const gr of _chisla_teksta(tekst)) {
    const [x, d, kak] = gr[0];
    if (_est(x, d, dopustimye)) continue;
    if (gr.length > 1 && gr.slice(1).every((c) => _est(c[0], c[1], dopustimye))) continue;
    chuzhie.push(kak);
  }
  if (chuzhie.length) {
    oshibki.push(pct('числа не из расчёта: %s — бери числа только из таблицы сравнения',
      [o.unikalnye(chuzhie).map((c) => pct('«%s»', [c])).join(', ')]));
  }
  return oshibki;
}

function k_check(args) {
  if (args.length !== 1) throw new M.Otkaz(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: `check <номер сравнения>`.');
  const ref = args[0];
  const [P, Mx, K, Tr, V, R] = M._svezhiy_raschet(ref);
  const pz = ospath.join(P, M.ZAPISKA);
  let tekst;
  try {
    tekst = o.chitatTekst(pz);
  } catch (e) {
    if (o.jeOs(e)) {
      throw new M.Otkaz(10, 'NOMEMO', pct('ТВОЯ РАБОТА: записки %s нет — напиши её по заданию команды score, затем '
        + '`check %s`.', [M._put(pz), ref]));
    }
    throw e;
  }
  const oshibki = proverit_zapisku(tekst, R);
  if (oshibki.length) {
    throw new M.Otkaz(10, 'MEMO', pct('ТВОЯ РАБОТА: записка не готова — исправь и снова `check %s`:\n\n%s',
      [ref, oshibki.map((x) => '- ' + x).join('\n')]));
  }
  // проверка Кими 06.12, находка 11: путей в тексте человеку нет — папку называем словами, пути — только модели
  const R2 = M.poschitat(Mx, K, Tr, V);
  const imya = (i) => M._imya(V, i);
  const segodnya = dt.PyDate.today();
  const vyp_z = VS().vypustit(VS().zapiska_doc(Mx, R2, imya, tekst, segodnya), pct('Записка-%s', [ref]), ['html', 'pdf', 'docx']);
  const tabl = utf8Fayl(ospath.join(P, M.TABLICA));
  const vyp_t = VS().vypustit(VS().tablica_doc(Mx, R2, imya, tabl, segodnya), pct('Сравнение-вариантов-%s', [ref]),
    ['html', 'pdf']);
  const net = vyp_z[1] || vyp_t[1];
  return pct('СКАЖИ ЧЕЛОВЕКУ дословно:\n«Записка готова как черновик; она и таблица сравнения с расчётом — в папке '
    + '«Документы», раздел «Сравнения»: записка — %s, таблица — %s.%s Решаете и подписываете вы; я только сравнил.»\n\n'
    + 'Для тебя, не для человека: записка — %s, таблица — %s. Затем `choose %s` — программа задаст вопрос о выборе.',
  [vyp_z[0], vyp_t[0], net ? pct(' %s.', [net]) : '', M._put(pz), M._put(ospath.join(P, M.TABLICA)), ref]);
}

/** open(p, encoding='utf-8').read(): BOM остаётся (U+FEFF), концы строк — \n. */
function utf8Fayl(p) {
  let b;
  try {
    b = fs.readFileSync(p);
  } catch (e) {
    throw o.osErr(e, p);
  }
  return o.utf8Strogo(b).replace(/\r\n?/g, '\n');
}

Object.assign(M, { proverit_zapisku, k_check });

// ---------------------------------------------------------------- выбор человека

M.RX_VVOD = re.compile('^@([A-Za-z][A-Za-z0-9_-]{0,39})$');

/** «@ключ» — текст файла .backlog/vvod/<ключ>.txt рабочей папки: слова человека не идут через оболочку. */
function _vvod(value) {
  const m = M.RX_VVOD.match(value || '');
  if (!m) return value;
  const p = ospath.join('.backlog', 'vvod', m.group(1) + '.txt');
  let b;
  try {
    b = fs.readFileSync(p);
  } catch (e) {
    throw new M.Otkaz(10, 'VVOD', pct('ТВОЯ РАБОТА: нет файла %s — запиши в него слова человека как есть своим '
      + 'инструментом записи файла и повтори команду.', [M._put(p)]));
  }
  let t;
  try {
    if ((b[0] === 0xff && b[1] === 0xfe) || (b[0] === 0xfe && b[1] === 0xff)) {
      t = new TextDecoder(b[0] === 0xfe ? 'utf-16be' : 'utf-16le', { fatal: true, ignoreBOM: true }).decode(b.subarray(2));
    } else {
      if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) b = b.subarray(3);
      t = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(b);
    }
  } catch (e) {
    throw new M.Otkaz(10, 'VVOD', pct('ТВОЯ РАБОТА: файл %s не в UTF-8 — запиши его заново инструментом записи файла.',
      [M._put(p)]));
  }
  return str.strip(t.split('\r\n').join('\n'));
}

/** str.split('=', 1) */
const delit1 = (a) => M._delit1(a, '=');

function _kv(args) {
  const out = D([]);
  for (const a of args) {
    if (!a.includes('=')) {
      throw new M.Otkaz(11, 'USAGE', pct('КОМАНДА НЕ ПРОШЛА: «%s» — нужно ключ=значение: variant=<код> text=@slova '
        + 'name=@kto.', [a]));
    }
    const [k, v0] = delit1(a);
    const v = str.strip(v0);
    pset(out, str.strip(k), M.RX_VVOD.match(v) ? _vvod(v) : str.strip(str.strip(v, '"«»')));
  }
  return out;
}

Object.assign(M, { _vvod, _kv });

// ---------------------------------------------------------------- согласие и имя (одно правило набора)

M.DA_SLOVA = ['да', 'согласен', 'согласна', 'подтверждаю', 'утверждаю'];
M.NET_RX = re.compile(String.raw`^(?:нет|пока\s+нет|позже|отказ\w*)(?:[^а-яё]|$)|^не\s+(?:выбира|годит|соглас|бер|будем|`
  + String.raw`надо|нужн)`, re.I);
M.OTRICANIE_RX = re.compile(String.raw`(?:^|[^а-яё])(?:не|нет|ни)(?:[^а-яё]|$)|отказ|против`);
M.NE_IMYA = M.DOLZHNOSTI.concat(['закупщик', 'снабженец', 'мастер', 'бригадир', 'оператор', 'наладчик', 'кладовщик',
  'бухгалтер', 'экономист', 'продолжай', 'давай', 'да', 'нет', 'ок', 'окей', 'не', 'скажу', 'знаю', 'отк']);
M.SLOVO_IMENI = '[А-ЯЁA-Z][а-яёa-z]+(?:-[А-ЯЁA-Z][а-яёa-z]+)?';
M.INICIAL = String.raw`[А-ЯЁA-Z]\.`;

const RX_PROBELY = re.compile(String.raw`\s+`);
const _norm = (s) => str.strip(RX_PROBELY.sub(' ', str.lower(strPy(o.or(s, ''))).split('ё').join('е')));

/** 'да' — голое «да» или прямой синоним; 'нет' — отказ словами; None — всё остальное: вопрос повторяется. */
function soglasie(t) {
  const s = str.strip(re.sub(String.raw`[\s.!,;:…]+`, ' ', _norm(t)));
  if (M.DA_SLOVA.includes(s)) return 'да';
  if (M.NET_RX.search(s)) return 'нет';
  return null;
}

/** Фамилия и имя (или фамилия с инициалами), после запятой можно должность. */
function imya_cheloveka(t) {
  const golova = str.strip(strPy(o.or(t, '')).split(',')[0]);
  const slova = str.split(re.sub(String.raw`\.\s*(?=[А-ЯЁA-Z]\.)`, '. ', golova));
  if (!(slova.length >= 2 && slova.length <= 3) || !re.fullmatch(M.SLOVO_IMENI, slova[0])) return false;
  if (slova.some((x) => M.NE_IMYA.includes(str.strip(_norm(x), '.')))) return false;
  return slova.slice(1).every((x) => !!(re.fullmatch(M.SLOVO_IMENI, x) || re.fullmatch(M.INICIAL, x)));
}

Object.assign(M, { _norm, soglasie, imya_cheloveka });

function k_choose(args) {
  if (!args.length) {
    throw new M.Otkaz(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: `choose <номер сравнения>` — вопрос; запись — `choose <номер> '
      + 'variant=<код> text=@slova name=@kto`.');
  }
  const ref = args[0];
  const [P, , , , V, R] = M._svezhiy_raschet(ref);
  const fp = R.fingerprint;
  const vsego = D([]);
  for (const v of V) pset(vsego, v.variant_id, v);
  if (args.length === 1) {
    const s = ['Ранг по расчёту (итог из 100):'];
    for (const i of o.I(R, 'order')) {
      s.push(pct('%s. %s — %s', [o.I(o.I(R, 'rank'), i), M._imya(V, i), M.ch(o.I(o.I(R, 'totals'), i))]));
    }
    const vne = [].concat(o.I(R, 'disqualified'), o.I(R, 'not_established'), o.I(R, 'incomplete'), o.I(R, 'not_evaluated'))
      .map((d) => o.I(d, 'id'));
    if (vne.length) s.push(pct('Вне ранга: %s — причины в таблице.', [vne.map((i) => M._imya(V, i)).join(', ')]));
    if (['шум', 'ничья'].includes(R.verdict)) s.push(pct('%s.', [M._capitalize(M.F_NET_POBEDITELYA)]));
    s.push(pct('Таблица целиком — в папке сравнения %s.', [ref]));
    s.push('Какой вариант выбираете? Назовите вариант и себя — фамилию и имя: запишу выбор под ним.');
    M._zapisat(ospath.join(P, M.VOPROS), dumps(D([['fingerprint', fp], ['asked_at', M._seychas()]])) + '\n');
    return pct('СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением, без своих добавлений:\n«%s»\n\nЕго слова целиком запиши как '
      + 'есть, своим инструментом записи файла, в .backlog/vvod/slova.txt, имя, как он назвался, — в '
      + '.backlog/vvod/kto.txt и выполни `choose %s variant=<код варианта> text=@slova name=@kto`. Имя не бери из учётной '
      + 'записи и не подставляй должность. «Да», «давай», «продолжай» — не выбор: спроси снова.', [s.join('\n'), ref]);
  }
  const kv = _kv(args.slice(1));
  const pq = ospath.join(P, M.VOPROS);
  const Q = ospath.isfile(pq) ? M._zapis_programmy(pq, (d) => typeof o.G(d, 'fingerprint') === 'string',
    pct('ТВОЯ РАБОТА: запись вопроса о выборе по сравнению %s испорчена — похоже, поверх неё записан другой файл. Сам её '
      + 'не правь: выполни `choose %s` и задай человеку вопрос заново.', [ref, ref])) : D([]);
  if (!o.ravno(g(Q, 'fingerprint'), fp)) {
    throw new M.Otkaz(10, 'NOTSHOWN', pct('ТВОЯ РАБОТА: выбор записывается только после вопроса с рангом по этому '
      + 'расчёту. Выполни `choose %s` и задай человеку его вопрос.', [ref]));
  }
  const vr = g(kv, 'variant', ''), imya = g(kv, 'name', ''), slova = g(kv, 'text', '');
  if (!o.own(vsego, vr)) {
    throw new M.Otkaz(10, 'VARIANT', pct('ТВОЯ РАБОТА: варианта «%s» нет; коды: %s.', [vr, o.keys(vsego).join(', ')]));
  }
  if (!o.vIn(vr, o.I(R, 'ranked'))) {
    const prich = o.I(R, 'disqualified').find((d) => o.ravno(o.I(d, 'id'), vr)) || null;
    throw new M.Otkaz(10, 'OUTOFRANK', pct('СКАЖИ ЧЕЛОВЕКУ дословно:\n«Вариант %s вне ранга: %s. Записать его выбранным '
      + 'нельзя — сначала измените матрицу или дополните значения, и я пересчитаю.»\n\nБольше ничего не делай.',
    [M._imya(V, vr), prich ? 'не выполняет требование ' + o.I(prich, 'violated').map((n) => pct('«%s»', [o.I(n, 'name')]))
      .join(', ') : 'у него нет значений или он не оценён']));
  }
  if (!slova || !_upominaet(slova, D([['id', vr], ['name', vsego[vr].name]]))) {
    throw new M.Otkaz(10, 'NOCHOICE', pct('ТВОЯ РАБОТА: в словах человека («%s») вариант %s не назван — это не выбор. '
      + 'Спроси снова, какой вариант он выбирает.', [slova, vr]));
  }
  if (M.OTRICANIE_RX.search(_norm(slova))) {
    throw new M.Otkaz(10, 'NOCHOICE', pct('ТВОЯ РАБОТА: в словах человека («%s») отказ или оговорка — это не выбор %s. '
      + 'Спроси снова, какой вариант он выбирает.', [slova, vr]));
  }
  const komanda = pct('choose %s variant=%s text=@slova name=@kto', [ref, vr]);
  if (!imya_cheloveka(imya)) {
    throw new M.Otkaz(10, 'NONAME', pct('СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением:\n«Как вас записать под этим '
      + 'выбором — фамилия и имя?»\n\nЕго ответ запиши как есть, своим инструментом записи файла, в .backlog/vvod/kto.txt '
      + 'и выполни `%s`. Должность — не имя; имя из учётной записи не бери.', [komanda]));
  }
  const mesto = o.vIn(vr, o.I(R, 'first')) && o.I(R, 'verdict') === 'победитель' ? 'первый по расчёту'
    : pct('место по расчёту — %s', [o.I(o.I(R, 'rank'), vr)]);
  const vopros = pct('Записываю выбор: %s — %s; выбор — %s. Записать? Ответьте «да» или «нет».', [M._imya(V, vr), mesto, imya]);
  const klyuch = sha256(dumps([fp, vr, imya, slova])).slice(0, 16);
  const dalshe = pct('Его ответ запиши как есть, своим инструментом записи файла, в .backlog/vvod/otvet.txt и выполни '
    + '`%s otvet=@otvet`.', [komanda]);
  if (!o.own(kv, 'otvet') || !o.ravno(g(Q, 'podtverdit'), klyuch)) {
    pset(Q, 'podtverdit', klyuch);
    M._zapisat(pq, dumps(Q) + '\n');
    return pct('СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением:\n«%s»\n\n%s', [vopros, dalshe]);
  }
  const s = soglasie(kv.otvet);
  if (s === 'нет') {
    o.pdel(Q, 'podtverdit');
    M._zapisat(pq, dumps(Q) + '\n');
    throw new M.Otkaz(10, 'DECLINED', 'СКАЖИ ЧЕЛОВЕКУ дословно:\n«Выбор не записан. Скажите, какой вариант выбираете, — '
      + 'запишу.»\n\nБольше ничего не делай.');
  }
  if (s !== 'да') {
    throw new M.Otkaz(10, 'NOCHOICE', pct('СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением:\n«Записываю только «да» или '
      + '«нет». %s»\n\n%s', [vopros, dalshe]));
  }
  const zapis = D([['study_ref', ref], ['variant_id', vr], ['name', imya], ['words', slova], ['at', M._seychas()],
    ['fingerprint', fp], ['rank_by_computation', o.I(o.I(R, 'rank'), vr)], ['verdict', o.I(R, 'verdict')],
    ['first_by_computation', o.I(R, 'first')]]);
  M._zapisat(ospath.join(P, M.VYBOR), dumps(zapis, 1) + '\n');
  dopisat(ospath.join(P, M.ISTORIYA), dumps(zapis) + '\n');
  udalit(pq);
  return pct('СКАЖИ ЧЕЛОВЕКУ дословно:\n«Записал: выбран %s — %s; выбор — %s, %s.»\n\nБольше ничего не делай.',
    [M._imya(V, vr), mesto, imya, _kogda(zapis.at)]);
}

/** 2026-12-07T16:33:… → «07.12.2026 16:33» для человека. */
function _kogda(ts) {
  const s = strPy(o.or(ts, ''));
  const i = s.indexOf('T');
  const d = i < 0 ? s : s.slice(0, i), t = i < 0 ? '' : s.slice(i + 1);
  try {
    return str.strip(pct('%s %s', [dt.PyDate.fromisoformat(d).strftime('%d.%m.%Y'), srez(t, 0, 5)]));
  } catch (e) {
    if (e instanceof PyError && e.pyType === 'ValueError') return s;
    throw e;
  }
}

Object.assign(M, { k_choose, _kogda });
M.KOMANDY = D([['new', k_new], ['score', k_score], ['check', k_check], ['choose', k_choose]]);
