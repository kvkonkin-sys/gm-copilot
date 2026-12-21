'use strict';
// Акт о несоответствии на JS — перенос akt.py (эталон — он, рядом): находка → требование → круг подозрительных → пять
// мест → повтор → выход к заказчику → запись и точка 1. Считает код: круг — по выгрузке выпуска и только растёт; пять
// мест, «не проверено» — не ноль; срок уведомления — только из договора с дословной цитатой.
const fs = require('fs');
const path = require('path');
const o = require(path.join(__dirname, 'obshchee.cjs'));
const naruzhu = require(path.join(__dirname, 'naruzhu.cjs'));
const recurrence = require(path.join(__dirname, 'recurrence.cjs'));
const reestr = require(path.join(__dirname, 'reestr.cjs'));
const tablica = require(path.join(__dirname, 'tablica.cjs'));
const vorota = require(path.join(__dirname, 'vorota.cjs'));

const { PyError, PyFloat, pyStr, pyRound, re, str, dt, ospath } = o._sovm;
const { D, T, N, fl, g, I, own, pct, pset, pdel, update, setdefault, sorted, sortedSet, unikalnye, jeChislo, ravno } = o;
const V = () => require(path.join(__dirname, 'vid.cjs'));

const E = module.exports;

E.OSNOVY = ['single_part', 'lot', 'production_run', 'production_window', 'widened_incomplete_traceability'];
E.MESTA = ['installed_at_customer', 'at_customer', 'in_transit', 'wip_at_machine', 'finished_goods'];
E.MESTA_ZAKAZCHIKA = ['installed_at_customer', 'at_customer', 'in_transit'];
E.SROCHNOST = ['immediate', 'same_day', 'routine'];
E.SROCHNOST_SLOVA = { immediate: 'немедленно', same_day: 'в тот же день', routine: 'в плановом порядке' };
E.OTGRUZHEN = re.compile('отгруж|shipped|частично|передан|доставлен', re.I);
E.SHAGI_AKTA = [['requirement', 'ncr requirement', 'требование'], ['scope', 'ncr scope', 'круг подозрительных'],
  ['locate', 'ncr locate', 'пять мест'], ['history', 'ncr history', 'поиск повтора'],
  ['escape', 'ncr escape', 'выход к заказчику']];

// ---------------------------------------------------------------- хранение

const put_akta = (ref) => ospath.join(o.papka('акты'), o.imya_fayla(ref) + '.json');

function vse_akty() {
  const p = o.papka('акты');
  const out = [];
  for (const f of sorted(o.listdir(p))) {
    if (f.endsWith('.json')) {
      try {
        out.push(o.chitat_json(ospath.join(p, f), 'акт'));
      } catch (e) {
        if (e instanceof o.Otkaz) continue;
        throw e;
      }
    }
  }
  return out;
}

function zagruzit(ref) {
  const p = put_akta(ref);
  if (!ospath.isfile(p)) {
    const est = vse_akty().map((a) => I(a, 'ncr_ref'));
    throw o.vhod(pct('акта «%s» нет. Заведённые акты: %s. Новый — %s.', [ref, est.join(', ') || 'ни одного',
      o.kom('ncr new', '-')]));
  }
  return o.chitat_json(p, 'акт');
}

const sohranit = (akt) => o.pisat_json(put_akta(I(akt, 'ncr_ref')), akt);

const papka_dokumentov = (ref) => o.papka('документы', o.imya_fayla(ref));

const imya_vorot = (x) => g(T(x) ? x : D([]), 'name');

/** Акт изменился — подтверждение точки 1 и всё, что за ней, снимается. Возвращает строку для ответа или ''. */
function sbros(akt, chto) {
  const ch = I(akt, 'chain');
  const bylo = g(akt, 'approval_state') === 'approved' || imya_vorot(g(ch, 'gate')) === 'gate1'
    || imya_vorot(g(ch, 'pending_gate')) === 'gate1';
  if (!bylo) return '';
  pset(akt, 'approval_state', 'draft');
  pset(akt, 'approved_by', null);
  pset(akt, 'approved_at', null);
  pset(ch, 'gates_passed', I(ch, 'gates_passed').filter((x) => !(ravno(x, 1) || ravno(x, 2))));
  if (['gate1', 'gate2', 'flag'].includes(imya_vorot(g(ch, 'gate')))) pset(ch, 'gate', null);
  if (['gate1', 'gate2', 'flag'].includes(imya_vorot(g(ch, 'pending_gate')))) pset(ch, 'pending_gate', null);
  pdel(g(akt, 'done', D([])), 'write');
  pset(ch, 'step', 2);
  setdefault(ch, 'resets', []).push(D([['what', chto], ['at', o.iso(o.seychas())]]));
  return pct('Подтверждение точки 1 снято: в акте изменилось «%s». Акт нужно записать и подтвердить заново '
    + '(ncr write).', [chto]);
}

// ---------------------------------------------------------------- проверки полей

function _stroka(d, pole, obyaz = true) {
  const v = g(d, pole);
  if (v === null || (typeof v === 'string' && !str.strip(v))) {
    if (obyaz) throw o.vhod(pct('нет поля «%s».', [pole]));
    return null;
  }
  if (typeof v !== 'string') throw o.vhod(pct('поле «%s» — строка, а пришло «%s».', [pole, v]));
  return str.strip(v);
}

function _da_net(d, pole) {
  const v = g(d, pole);
  if (typeof v !== 'boolean') throw o.vhod(pct('поле «%s» — true или false, а пришло «%s».', [pole, v]));
  return v;
}

function _chislo(v, pole, pustoe = false) {
  if (v === null || v === undefined || v === '') {
    if (pustoe) return null;
    throw o.vhod(pct('нет поля «%s» — число.', [pole]));
  }
  const x = o.chislo(v);
  if (x === null) throw o.vhod(pct('в поле «%s»: %s.', [pole, o.chislo_prichina(v) || pct('«%s» — не число', [v])]));
  return x;
}

/** Измерения находки → [измерения, заметки, находки]. Числа — float (PyFloat в записи). */
function izmereniya(spisok, najdeno) {
  const out = [], zametki = [], nahodki = [];
  if (spisok === null || spisok === undefined) return [out, zametki, nahodki];
  if (!Array.isArray(spisok)) throw o.vhod('«measurements» — список измерений.');
  spisok.forEach((m, i0) => {
    const i = i0 + 1;
    if (!o.isDict(m)) throw o.vhod(pct('измерение %d — не объект.', [i]));
    if (o.pusto(g(m, 'gage'))) throw o.vhod(pct('у измерения %d нет прибора («gage»): число без прибора не принимается.', [i]));
    const z = D([['characteristic', _stroka(m, 'characteristic')], ['measured', fl(_chislo(g(m, 'measured'), 'measured'))],
      ['nominal', g(m, 'nominal')], ['tolerance', g(m, 'tolerance')],
      ['lower', fl(_chislo(g(m, 'lower'), 'lower', true))], ['upper', fl(_chislo(g(m, 'upper'), 'upper', true))],
      ['uom', _stroka(m, 'uom')], ['gage', _stroka(m, 'gage')],
      ['gage_valid_until', g(m, 'gage_valid_until') || null], ['source_ref', _stroka(m, 'source_ref')]]);
    if (z.lower === null && z.upper === null) {
      zametki.push(pct('У измерения «%s» нет границ допуска числами (lower, upper): годные и отказы в выгрузке '
        + 'не отличить, группировка отказов потребует их.', [z.characteristic]));
    }
    if (T(z.gage_valid_until)) {
      const d = o.data(z.gage_valid_until, 'gage_valid_until');
      if (+d < +najdeno.date()) {
        nahodki.push(pct('Поверка прибора «%s» кончилась %s, раньше находки %s: под подозрением все замеры этим '
          + 'прибором после %s — отдельная находка.', [z.gage, d.isoformat(), najdeno.date().isoformat(), d.isoformat()]));
      }
    } else {
      zametki.push(pct('У прибора «%s» не указан срок поверки (gage_valid_until) — проверка поверки не сделана.', [z.gage]));
    }
    out.push(z);
  });
  const granicy = out.filter((z) => z.lower !== null || z.upper !== null);
  if (granicy.length && granicy.every((z) => (z.lower === null || N(z.measured) >= N(z.lower))
      && (z.upper === null || N(z.measured) <= N(z.upper)))) {
    throw o.vhod(pct('все измерения в границах допуска (%s) — по числу несоответствия нет. Проверь числа и границы '
      + 'по КД; несоответствие по другому признаку — опиши его в condition_found без этих чисел.', [
      granicy.map((z) => pct('%s %s в %s…%s', [z.characteristic, o.ch(z.measured), o.ch(z.lower), o.ch(z.upper)])).join('; ')]));
  }
  return [out, zametki, nahodki];
}

Object.assign(E, { put_akta, vse_akty, zagruzit, sohranit, papka_dokumentov, sbros, _stroka, _da_net, _chislo, izmereniya });

// ---------------------------------------------------------------- ncr new

const RX_GOD = (god) => re.compile('АН-' + god + String.raw`-(\d+)`);

/** Следующий номер акта по реестру: АН-<год>-<n+1>; актов этого года нет — АН-<год>-001. */
function sleduyushchiy_nomer(god) {
  const nomera = vse_akty().map((a) => g(a, 'ncr_ref'));
  const papka = o.papka('реестр');
  for (const f of o.listdir(papka)) {
    if (f.endsWith('.json')) {
      try {
        nomera.push(g(o.chitat_json(ospath.join(papka, f), 'строка реестра'), 'ncr_ref'));
      } catch (e) {
        if (e instanceof o.Otkaz) continue;
        throw e;
      }
    }
  }
  const rx = RX_GOD(god);
  const n = [];
  for (const r of nomera) {
    const m = rx.fullmatch(r || '');
    if (m) n.push(Number(m.group(1)));
  }
  return pct('АН-%d-%03d', [god, (n.length ? Math.max(...n) : 0) + 1]);
}

function new_(argv) {
  if (!argv.length) {
    throw new o.Otkaz(11, 'USAGE', o.ne_proshla('нужен файл находки.', pct('Образец: %s; потом %s.', [
      o.kom('example new'), o.kom('ncr new', '-')])));
  }
  const popravka = argv.includes('--popravka');
  argv = argv.filter((a) => a !== '--popravka');
  if (!argv.length) {
    throw new o.Otkaz(11, 'USAGE', o.ne_proshla('нужен вход находки.', pct('Образец: %s; потом %s.', [
      o.kom('example new'), o.kom('ncr new', '-')])));
  }
  const d = o.chitat_vhod(argv[0], 'вход находки', o.kom('ncr new', '-'));
  const najdeno = o.vremya(o.G(d, 'found_at'), 'found_at');
  if (+najdeno > +o.seychas().add(new dt.PyTimedelta({ minutes: 5 }))) {
    throw o.vhod(pct('время находки %s ещё не наступило — по нему посчитались бы срок уведомления и повтор. Спроси '
      + 'человека, когда нашли на самом деле, и поправь found_at.', [o.kratko(najdeno)]));
  }
  const prisvoen = o.pusto(g(d, 'ncr_ref'));
  if (prisvoen) {
    if (popravka) throw o.vhod('поправка — к заведённому акту: впиши его номер в ncr_ref.');
    const tot = vse_akty().filter((a) => g(a, 'found_at') === o.iso(najdeno)
      && g(a, 'part_number') === str.strip(g(d, 'part_number') || '')).map((a) => I(a, 'ncr_ref'));
    if (tot.length) {
      throw o.vhod(pct('эта находка уже заведена как акт %s (то же время и деталь). Поправить её — впиши номер в '
        + 'ncr_ref и выполни %s.', [tot[0], o.kom('ncr new', '--popravka', argv[0])]));
    }
  }
  const ref = o.imya_fayla(prisvoen ? sleduyushchiy_nomer(najdeno.year) : _stroka(d, 'ncr_ref'));
  const subj = _da_net(d, 'is_subjective');
  const [izm, zametki, nahodki] = izmereniya(g(d, 'measurements'), najdeno);
  if (subj && izm.length) throw o.vhod('находка на глаз (is_subjective: true) не несёт чисел: убери measurements или поставь false.');
  if (!subj && !izm.length) zametki.push('Измерений нет: контрольная карта по этому акту не построится.');
  const qty = _chislo(g(d, 'qty_found'), 'qty_found', true);
  if (qty === null && o.pusto(g(d, 'qty_found_reason'))) {
    throw o.vhod('qty_found пусто — тогда нужно qty_found_reason: что в источнике вместо количества. Количество '
      + 'не подставляй.');
  }
  let zapis = D([
    ['contract_version', o.KONTRAKT_NCR], ['ncr_ref', ref], ['site', _stroka(d, 'site')],
    ['part_number', _stroka(d, 'part_number')],
    ['part_number_verbatim', _stroka(d, 'part_number_verbatim', false)],
    ['part_revision', _stroka(d, 'part_revision', false)],
    ['production_wo', _stroka(d, 'production_wo', false)],
    ['production_wo_verbatim', _stroka(d, 'production_wo_verbatim', false)],
    ['lot_number', _stroka(d, 'lot_number', false)], ['lot_number_verbatim', _stroka(d, 'lot_number_verbatim', false)],
    ['operation', _stroka(d, 'operation', false)], ['machine', _stroka(d, 'machine', false)],
    ['supplier', _stroka(d, 'supplier', false)],
    ['found_by', _stroka(d, 'found_by')], ['found_at', o.iso(najdeno)], ['disposition_pending', true],
    ['customer_complaint', T(g(d, 'customer_complaint'))],
    ['condition_found', _stroka(d, 'condition_found')], ['measurements', izm], ['is_subjective', subj],
    ['qty_found', fl(qty)], ['qty_found_reason', qty === null ? _stroka(d, 'qty_found_reason', false) : null],
    ['uom', _stroka(d, 'uom')], ['findings', nahodki],
  ]);
  for (const k of ['part_number', 'production_wo', 'lot_number']) {
    if (T(zapis[k]) && !T(zapis[k + '_verbatim'])) {
      zapis[k + '_verbatim'] = zapis[k];
      zametki.push(pct('«%s_verbatim» не дано — записано как приведённое «%s»; если в источнике иначе — поправь '
        + 'файл и выполни ncr new с --popravka.', [k, zapis[k]]));
    }
  }
  for (const [k, slovo] of [['part_revision', 'извещение (изменение) КД'], ['lot_number', 'партия'],
    ['production_wo', 'заказ на производство'], ['operation', 'операция']]) {
    if (!T(zapis[k])) {
      zametki.push(pct('Нет поля «%s» (%s): %s', [k, slovo, k === 'lot_number'
        ? 'группировка по партии и отметка «вина поставщика» по партии не посчитаются, круг расширится.'
        : 'работаю без него.']));
    }
  }
  const p = put_akta(ref);
  let sbrosheno = '';
  if (ospath.isfile(p)) {
    if (!popravka) {
      throw o.vhod(pct('акт %s уже заведён. Где он стоит — %s. Поправить находку — тот же файл ещё раз, как поправка: %s.', [
        ref, o.kom('status', ref), o.kom('ncr new', '--popravka', argv[0])]));
    }
    const star = o.chitat_json(p, 'акт');
    update(star, zapis);
    zapis = star;
    sbrosheno = sbros(zapis, 'находка');
  } else {
    update(zapis, D([['requirement_cited', null], ['requirement_not_locatable', null], ['searched', []],
      ['qty_suspect', null], ['qty_suspect_is_minimum', null], ['scope_basis', null],
      ['scope_reasoning', null], ['traceability_complete', null], ['scope_history', []],
      ['containment', []], ['recurrence', null], ['prior_ncrs_found', null], ['related_records', []],
      ['history_searched', false], ['escape_occurred', null], ['escape_possible', null],
      ['verify_shipment_action', null], ['escape_detected_at', null], ['notification_drafted', false],
      ['notification_deadline', null], ['escape_clock_unknown', null], ['affected_customers', []],
      ['approval_state', 'draft'], ['approved_by', null], ['approved_at', null],
      ['chain', D([['step', 2], ['paused_at_step', null], ['waiting_on', null], ['gates_passed', []], ['gate', null]])],
      ['done', D([])], ['sources', []]]));
  }
  pset(I(zapis, 'done'), 'new', o.iso(o.seychas()));
  sohranit(zapis);
  const t = [pct('Акт %s заведён (шаг 1 цепочки «акт → 8D» — находка).', [ref])];
  if (prisvoen) {
    t.push(pct('Номер %s присвоен программой — следующий по реестру актов. Скажи человеку одной строкой: «Акту '
      + 'присвоен номер %s. Если у ОТК свой номер — назовите его, заведу акт под ним». Назовёт — впиши его в '
      + 'ncr_ref находки и выполни %s; акт %s тогда не нужен.', [ref, ref, o.kom('ncr new', argv[0]), ref]));
  }
  if (sbrosheno) t.push(sbrosheno);
  for (const z of nahodki.concat(zametki)) t.push('- ' + z);
  t.push(pct('\nДальше — шаг 2: найди требование в КД (чертёж, ТУ, ГОСТ, договор) по ревизии, по которой деталь '
    + 'изготовлена. Допуск не придумывай: не нашёл — запиши, где искал. Образец: %s. Затем: %s.', [
    o.kom('example requirement'), o.kom('ncr requirement', ref, '-')]));
  return [0, 'OK', o.rabota(t.join('\n'))];
}

// ---------------------------------------------------------------- ncr requirement

/** Таблица допусков ГОСТ 25346 — в модуле продаж (saleslib/tolerances.cjs), той же соседней папкой; нет — None. */
function _tablica_dopuskov() {
  const put = path.normalize(path.join(__dirname, '..', '..', '..', '..', 'sales', 'код', 'tools', 'saleslib', 'tolerances.cjs'));
  if (!ospath.isfile(put)) return null;
  try {
    return require(put);
  } catch (e) {
    return null;
  }
}

E.EST_CHISLA = re.compile(String.raw`\d[.,]\d+\s*(?:…|\.\.\.?|-|–|—)\s*\d|\d\s*(?:…|\.\.\.?)\s*\d|±|[+−-]\s*0[.,]\d`);
E.OBOZNACHENIE = re.compile(String.raw`(?:Ø|⌀|ф\s*)?(\d+(?:[.,]\d+)?)\s*([A-Za-z]{1,2})\s*(\d{1,2})(?![\d.,])`);

/** «Ø20H7» без чисел → {oboznachenie, nominal, lower, upper | pochemu}; числа в значении есть или обозначения нет — None. */
function po_oboznacheniyu(znachenie) {
  if (E.EST_CHISLA.search(znachenie)) return null;
  const m = E.OBOZNACHENIE.search(znachenie);
  if (!m) return null;
  const nom = Number(m.group(1).split(',').join('.'));
  const out = D([['oboznachenie', str.strip(m.group(0))], ['nominal', fl(nom)], ['lower', null], ['upper', null]]);
  const tab = _tablica_dopuskov();
  const r = tab ? tab.fit(m.group(2) + m.group(3), nom) : null;
  if (r) {
    out.lower = fl(pyRound(nom + N(r[0]), 4));
    out.upper = fl(pyRound(nom + N(r[1]), 4));
  } else {
    pset(out, 'pochemu', !tab ? 'таблицы допусков в наборе нет'
      : pct('поле «%s%s» вне таблицы программы (она знает H, h, JS, js квалитетов 5–17 до 500 мм)', [m.group(2), m.group(3)]));
  }
  return out;
}

Object.assign(E, { sleduyushchiy_nomer, new: new_, _tablica_dopuskov, po_oboznacheniyu });

function requirement(argv) {
  if (argv.length < 2) {
    throw new o.Otkaz(11, 'USAGE', o.ne_proshla('нужно: ncr requirement <акт> -.', pct('Образец: %s.', [o.kom('example requirement')])));
  }
  const akt = zagruzit(argv[0]);
  const d = o.chitat_vhod(argv[1], 'вход требования', o.kom('ncr requirement', argv[0], '-'));
  const zametki = [];
  let izmenenie;
  if (o.G(d, 'not_locatable') === true) {
    const iskal = g(d, 'searched');
    if (!Array.isArray(iskal) || !iskal.some((s) => typeof s === 'string' && str.strip(s))) {
      throw o.vhod('требование не нашлось — тогда нужен список «searched»: где искал (документ, лист, '
        + 'ревизия), чтобы следующий не повторял.');
    }
    pset(akt, 'requirement_cited', null);
    pset(akt, 'requirement_not_locatable', true);
    pset(akt, 'searched', iskal.filter((s) => typeof s === 'string' && str.strip(s)).map((s) => str.strip(s)));
    pset(akt, 'requirement_revision_built_to', null);
    izmenenie = 'требование';
    zametki.push('Требование не найдено — акт стоит. Это честный исход: требование не придумывается. '
      + 'Изоляция и уведомление заказчика от этого не ждут — продолжай.');
  } else {
    const rc = D([]);
    for (const k of ['source', 'document', 'locator', 'characteristic', 'stated_value']) {
      const x = g(d, k);
      if (o.pusto(x) || typeof x !== 'string') {
        throw o.vhod(pct('у требования нет поля «%s». Нужны все пять: source, document, locator (лист, вид, '
          + 'пункт), characteristic, stated_value. Не нашёл — {"not_locatable": true, "searched": '
          + '[…]}.', [k]));
      }
      pset(rc, k, str.strip(x));
    }
    const ob = po_oboznacheniyu(rc.stated_value) || (E.EST_CHISLA.search(rc.stated_value) ? null
      : po_oboznacheniyu(rc.characteristic));
    if (ob) {
      pset(rc, 'stated_value_verbatim', rc.stated_value);
      if (ob.lower !== null) {
        rc.stated_value = pct('%s, %s…%s мм', [ob.oboznachenie, o.ch_tochno(ob.lower, 3), o.ch_tochno(ob.upper, 3)]);
        pset(rc, 'stated_value_basis', 'по обозначению поля допуска, ГОСТ 25346: числа посчитала программа');
        zametki.push(pct('В документе — обозначение «%s» без чисел: границы %s…%s мм посчитаны по ГОСТ 25346 '
          + '(основа так и записана в акте). Скажи это человеку одной строкой.', [
          ob.oboznachenie, o.ch_tochno(ob.lower, 3), o.ch_tochno(ob.upper, 3)]));
        for (const m of g(akt, 'measurements') || []) {
          if (g(m, 'lower') === null && g(m, 'upper') === null) {
            pset(m, 'lower', ob.lower);
            pset(m, 'upper', ob.upper);
            pset(m, 'limits_basis', pct('по обозначению %s, ГОСТ 25346', [ob.oboznachenie]));
          }
        }
      } else {
        pset(rc, 'stated_value_basis', pct('обозначение поля допуска; числа не посчитаны: %s', [ob.pochemu]));
        zametki.push(pct('Требование записано обозначением «%s»: числа не посчитаны (%s). Границы числами даст '
          + 'технолог по ГОСТ 25347 — без них карта и группировка отказов не построятся.', [ob.oboznachenie, ob.pochemu]));
      }
    } else {
      pset(rc, 'stated_value_basis', 'как в документе');
    }
    pset(akt, 'requirement_cited', rc);
    pset(akt, 'requirement_not_locatable', false);
    pset(akt, 'searched', []);
    pset(akt, 'requirement_revision_built_to', str.strip(g(d, 'revision_built_to') || '') || null);
    pset(akt, 'revisions_in_circulation', (g(d, 'revisions_in_circulation') || []).filter((r) => typeof r === 'string'));
    izmenenie = 'требование';
    if (!T(akt.requirement_revision_built_to)) {
      zametki.push('Не указано, по какому извещению деталь изготовлена (revision_built_to): требование '
        + 'сверено с текущей ревизией — так и сказано в акте.');
    } else if (T(g(akt, 'part_revision')) && tablica.norm(akt.part_revision) !== tablica.norm(akt.requirement_revision_built_to)) {
      zametki.push(pct('Ревизия находки «%s» и ревизия изготовления «%s» расходятся: две ревизии в обороте — '
        + 'частая настоящая причина. Обе записаны в акт.', [akt.part_revision, akt.requirement_revision_built_to]));
    }
    const izm = new Set((g(akt, 'measurements') || []).map((m) => tablica.norm(I(m, 'characteristic'))));
    if (izm.size && !izm.has(tablica.norm(rc.characteristic))) {
      zametki.push(pct('Характеристика требования «%s» не совпадает с измеренной (%s) — проверь, то ли '
        + 'требование.', [rc.characteristic, I(akt, 'measurements').map((m) => m.characteristic).join(', ')]));
    }
  }
  const sb = sbros(akt, izmenenie);
  pset(I(akt, 'done'), 'requirement', o.iso(o.seychas()));
  sohranit(akt);
  const t = [T(akt.requirement_cited) ? pct('Требование записано в акт %s.', [akt.ncr_ref])
    : pct('Записано: требование не найдено, искали: %s.', [akt.searched.join('; ')])];
  if (sb) t.push(sb);
  for (const z of zametki) t.push('- ' + z);
  t.push(pct('\nДальше: почему под подозрением именно эта совокупность деталей? Рассуждай от причины наружу: одна '
    + 'наладка — весь прогон; одна партия материала — вся партия по всем заказам; дрейф — окно по времени с '
    + 'доказанными краями; неполная прослеживаемость — круг шире и «не менее». Образец: %s. Затем: %s.', [
    o.kom('example scope'), o.kom('ncr scope', akt.ncr_ref, '-')]));
  return [0, 'OK', o.rabota(t.join('\n'))];
}

// ---------------------------------------------------------------- ncr scope

/** Время изменения файла с поясом машины до минут: datetime.fromtimestamp(getmtime).astimezone().isoformat('minutes'). */
function mtime(put) {
  return dt.PyDateTime.fromtimestamp(fs.statSync(put).mtimeMs / 1000).astimezone().isoformat('T', 'minutes');
}

function _vypusk(put, poyas) {
  const t = tablica.chitat(put);
  const k = D(['zakaz', 'partiya', 'stanok', 'kolichestvo', 'ed', 'nachalo', 'vremya', 'konec'].map((x) => [x, t.kolonka(x)]));
  if (!k.kolichestvo) {
    throw o.vhod(pct('в выгрузке выпуска «%s» нет столбца количества (количество, кол_во, выпуск). Столбцы: %s.', [
      put, t.zagolovki.join(', ')]));
  }
  const stroki = [];
  t.stroki.forEach((s, i0) => {
    const i = i0 + 2;
    const q = t.chislo(s, k.kolichestvo, i);
    if (q === null) return;
    let vr = null;
    const kol_vr = k.nachalo || k.vremya;
    if (kol_vr && T(g(s, kol_vr))) vr = tablica.vremya_yacheyki(g(s, kol_vr), poyas);
    let konec = null;
    if (k.nachalo && k.konec && T(g(s, k.konec))) konec = tablica.vremya_yacheyki(g(s, k.konec), poyas);
    stroki.push({ zakaz: k.zakaz ? g(s, k.zakaz, '') : '', partiya: k.partiya ? g(s, k.partiya, '') : '',
      stanok: k.stanok ? g(s, k.stanok, '') : '', qty: q, ed: str.strip(k.ed ? g(s, k.ed, '') : ''), vremya: vr, konec,
      istochnik: pct('%s, строка %d', [put, i]), nomer: i,
      yacheyki: JSON.stringify(t.zagolovki.map((z) => [z, str.strip(g(s, z) || '')])) });
  });
  return [t, stroki];
}

/** Ключ (заказ, партия, время) для сравнения — как кортеж Python. */
const klyuch_stroki = (s) => JSON.stringify([tablica.norm(s.zakaz), tablica.norm(s.partiya),
  s.vremya === null ? null : (s.vremya.utcoffset() ? 'a' + s.vremya.timestamp() : 'n' + s.vremya.isoformat())]);

Object.assign(E, { requirement, mtime, _vypusk });

/** Сумма выпуска по выбранным строкам → {qty, ist, zametki, ne_menee, vopros, prichina} (правило — в akt.py, _summa). */
function _summa(stroki, uom, chto, storno_v_kruge = null) {
  if (!stroki.length) {
    throw o.vhod(pct('в выгрузке выпуска нет строк для %s — проверь значение и выгрузку. Ноль не ставлю: пусто — не '
      + 'ноль.', [chto]));
  }
  const ed = unikalnye(stroki.filter((s) => s.ed).map((s) => tablica.norm(s.ed)));
  if (ed.length > 1) {
    throw o.vhod(pct('в строках для %s разные единицы (%s) — не суммирую: сумма по разным единицам не итог.', [
      chto, sorted(ed).join(', ')]));
  }
  if (ed.length && !ed.includes(tablica.norm(uom))) {
    throw o.vhod(pct('единица акта «%s», в выпуске «%s» — не пересчитываю без коэффициента из справочника 1С.', [
      uom, ed.join(', ')]));
  }
  const klyuchi = new Map(), celye = new Map(), dubli = [], vzyato = [];
  const storno = stroki.filter((s) => s.qty < 0);
  for (const s of stroki) {
    if (s.qty < 0) continue;
    if (celye.has(s.yacheyki)) {
      const pervaya = celye.get(s.yacheyki);
      if (s.vremya === null) {
        throw o.vhod(pct('дубль: строки %d и %d выгрузки выпуска совпадают целиком (заказ %s, партия %s, %s), '
          + 'а времени в них нет — одна запись выгружена дважды или это два выпуска, не различить. '
          + 'Это находка, а не опечатка: спроси человека.', [pervaya.nomer, s.nomer, s.zakaz || '—', s.partiya || '—',
          o.ch(s.qty)]));
      }
      dubli.push([pervaya, s]);
      continue;
    }
    celye.set(s.yacheyki, s);
    const kl = klyuch_stroki(s);
    if (klyuchi.has(kl) && klyuchi.get(kl).qty !== s.qty) {
      throw o.vhod(pct('дубль: заказ %s, партия %s дважды с разным количеством (%s — %s; %s — %s). Это находка, '
        + 'а не опечатка: спроси, какая строка верна.', [s.zakaz, s.partiya, klyuchi.get(kl).istochnik,
        o.ch(klyuchi.get(kl).qty), s.istochnik, o.ch(s.qty)]));
    }
    klyuchi.set(kl, s);
    vzyato.push(s);
  }
  const plyus = o.pySum(vzyato.map((s) => new PyFloat(s.qty)))[0];
  let minus = o.pySum(storno.map((s) => new PyFloat(s.qty)))[0];
  const r = { zametki: [], prichina: [], ne_menee: false, vopros: null };
  if (dubli.length) {
    const spisok = dubli.map(([a, b]) => pct('строка %d = строка %d', [b.nomer, a.nomer])).join(', ');
    r.zametki.push(pct('Задвоение выгрузки выпуска: %s — строки совпадают целиком, каждая посчитана один раз.', [spisok]));
    r.prichina.push(pct('в выгрузке выпуска строки-двойники посчитаны один раз (%s)', [spisok]));
  }
  if (storno.length) {
    const opis = storno.map((s) => pct('строка %d: заказ %s, партия %s, %s', [s.nomer, s.zakaz || '—', s.partiya || '—',
      o.ch(s.qty)])).join('; ');
    if (storno_v_kruge === true) {
      r.zametki.push(pct('Сторно вычтено со слов человека (относится к этому кругу): %s.', [opis]));
      r.prichina.push(pct('сторно в выгрузке выпуска вычтено со слов человека: %s', [opis]));
    } else if (storno_v_kruge === false) {
      minus = 0;
      r.zametki.push(pct('Сторно не вычтено со слов человека (к этому кругу не относится): %s.', [opis]));
      r.prichina.push(pct('сторно в выгрузке выпуска к кругу не относится, со слов человека: %s', [opis]));
    } else {
      r.ne_menee = true;
      r.zametki.push(pct('Сторно в выгрузке выпуска: %s. Вычтено, круг — не менее %s: без сторно было бы %s, '
        + 'относится ли сторно к этим деталям, решает человек.', [opis, o.ch(plyus + minus), o.ch(plyus)]));
      r.prichina.push(pct('в выгрузке выпуска сторно (%s): относится ли оно к кругу, не сказано — круг не '
        + 'менее суммы за вычетом сторно', [opis]));
      r.vopros = pct('В выгрузке выпуска есть строки со знаком минус (сторно): %s. Без них под подозрением %s '
        + '%s, с ними — %s. Сторно относится к деталям этого круга — их на самом деле меньше — или '
        + 'к ним не относится? Пока вы не сказали, в акте стоит «не менее %s».', [
        storno.map((s) => pct('заказ %s, партия %s, %s %s', [s.zakaz || '—', s.partiya || '—', o.ch(s.qty), uom])).join('; '),
        o.ch(plyus), uom, o.ch(plyus + minus), o.ch(plyus + minus)]);
    }
  }
  const qty = plyus + minus;
  if (qty <= 0) {
    throw o.vhod(pct('по выгрузке выпуска для %s выходит %s: строки со знаком минус не меньше выпуска. Это находка — '
      + 'спроси человека, какие строки верны.', [chto, o.ch(qty)]));
  }
  r.qty = qty;
  r.ist = vzyato.concat(storno_v_kruge === false ? [] : storno).map((s) => s.istochnik);
  return r;
}

Object.assign(E, { _summa });

function scope(argv) {
  if (argv.length < 2) throw new o.Otkaz(11, 'USAGE', o.ne_proshla('нужно: ncr scope <акт> -.', pct('Образец: %s.', [o.kom('example scope')])));
  const akt = zagruzit(argv[0]);
  const d = o.chitat_vhod(argv[1], 'вход круга', o.kom('ncr scope', argv[0], '-'));
  const osnova = o.G(d, 'basis');
  if (!E.OSNOVY.includes(osnova)) throw o.vhod(pct('basis — одно из: %s.', [E.OSNOVY.join(', ')]));
  const rassuzhdenie = str.strip(g(d, 'reasoning') || '');
  if (o.dlina(rassuzhdenie) < 20) {
    throw o.vhod('нет рассуждения (reasoning): почему под подозрением этот круг, а не уже. Одно число без '
      + 'рассуждения не принимается.');
  }
  let proslezh = own(d, 'traceability_complete') ? d.traceability_complete : true;
  if (typeof proslezh !== 'boolean') throw o.vhod('traceability_complete — true или false.');
  const poyas = tablica.poyas_iz_stroki(g(d, 'vypusk_zone'));
  const storno = g(d, 'storno_in_scope');
  // 0 и 1 у Python равны False и True: проходят проверку, но «is True» у них ложно
  if (![null, true, false].includes(storno) && !(jeChislo(storno) && (N(storno) === 0 || N(storno) === 1))) {
    throw o.vhod('storno_in_scope — true (сторно относится к деталям круга), false (не относится) или null '
      + '(человек не сказал).');
  }
  let ist = [], qty = null, vs = null;
  const vyp = g(d, 'vypusk');
  let stroki = null;
  if (T(vyp)) {
    stroki = _vypusk(vyp, poyas)[1];
    pset(akt, 'sources', (g(akt, 'sources', []) || []).filter((s) => g(s, 'what') !== 'выпуск').concat([
      D([['what', 'выпуск'], ['file', vyp], ['mtime', mtime(vyp)]])]));
  }
  const zametki = [];
  if (osnova === 'single_part') {
    if (g(akt, 'qty_found') === null) {
      throw o.vhod('основа single_part — круг равен найденному, а количество найденного не записано '
        + '(qty_found = null). Выбери основу по причине.');
    }
    qty = N(akt.qty_found); ist = ['акт: найдено'];
  } else if (stroki !== null) {
    if (osnova === 'lot') {
      if (!T(g(akt, 'lot_number'))) {
        throw o.vhod('в акте нет партии — основа lot невозможна. Прослеживаемость неполная: '
          + 'widened_incomplete_traceability, круг шире и «не менее».');
      }
      const vyb = stroki.filter((s) => tablica.norm(s.partiya) === tablica.norm(akt.lot_number));
      vs = _summa(vyb, I(akt, 'uom'), pct('партии %s', [akt.lot_number]), storno);
      qty = vs.qty; ist = vs.ist;
      const zakazy = sortedSet(vyb.filter((s) => s.zakaz).map((s) => s.zakaz));
      zametki.push(pct('Партия %s по выпуску: %s шт в заказах %s.', [akt.lot_number, o.ch(qty), zakazy.join(', ') || '—']));
    } else if (osnova === 'production_run') {
      if (!T(g(akt, 'production_wo'))) throw o.vhod('в акте нет заказа — основа production_run невозможна.');
      const vyb = stroki.filter((s) => tablica.norm(s.zakaz) === tablica.norm(akt.production_wo));
      vs = _summa(vyb, I(akt, 'uom'), pct('заказа %s', [akt.production_wo]), storno);
      qty = vs.qty; ist = vs.ist;
    } else if (osnova === 'production_window') {
      const ot = o.vremya(g(d, 'window_from'), 'window_from');
      const do_ = o.vremya(g(d, 'window_to'), 'window_to');
      for (const k of ['edge_evidence_from', 'edge_evidence_to']) {
        if (o.pusto(g(d, k))) throw o.vhod(pct('у окна нет доказательства края «%s»: край ставится по данным, а не по удобству.', [k]));
      }
      const stanok = g(d, 'machine') || g(akt, 'machine');
      if (!T(stanok)) throw o.vhod('для окна по времени нужен станок (machine).');
      if (stroki.some((s) => tablica.norm(s.stanok) === tablica.norm(stanok) && (s.vremya === null || s.vremya.tzinfo === null
          || (s.konec && s.konec.tzinfo === null)))) {
        throw o.vhod(pct('в выпуске у станка %s есть строки без времени или время без пояса — задай '
          + 'vypusk_zone (пояс выгрузки), спросив человека.', [stanok]));
      }
      const vyb = [], celikom = [];
      for (const s of stroki) {
        if (tablica.norm(s.stanok) !== tablica.norm(stanok)) continue;
        const konec = s.konec || s.vremya;
        if (+s.vremya <= +do_ && +konec >= +ot) {
          vyb.push(s);
          if (!(+ot <= +s.vremya && +s.vremya <= +do_)) celikom.push(pct('%s (начат %s)', [s.zakaz || s.istochnik, o.kratko(s.vremya)]));
        }
      }
      vs = _summa(vyb, I(akt, 'uom'), pct('станка %s в окне', [stanok]), storno);
      qty = vs.qty; ist = vs.ist;
      if (celikom.length) zametki.push(pct('Выпуск начат до окна и шёл внутри него — взят целиком: %s.', [celikom.join(', ')]));
      pset(akt, 'scope_window', D([['from', o.iso(ot)], ['to', o.iso(do_)], ['machine', stanok],
        ['edge_evidence_from', I(d, 'edge_evidence_from')], ['edge_evidence_to', I(d, 'edge_evidence_to')]]));
    } else {
      const zak = (g(d, 'candidate_orders') || []).filter((z) => typeof z === 'string' && str.strip(z));
      if (!zak.length) throw o.vhod('для неполной прослеживаемости нужен список заказов-кандидатов (candidate_orders).');
      const n = new Set(zak.map(tablica.norm));
      const vyb = stroki.filter((s) => n.has(tablica.norm(s.zakaz)));
      vs = _summa(vyb, I(akt, 'uom'), pct('заказов %s', [zak.join(', ')]), storno);
      qty = vs.qty; ist = vs.ist;
      const est = new Set(vyb.map((s) => tablica.norm(s.zakaz)));
      const netu = zak.filter((z) => !est.has(tablica.norm(z)));
      if (netu.length) zametki.push(pct('Заказов %s в выпуске нет — их количество не вошло, круг — не менее.', [netu.join(', ')]));
    }
  } else {
    if (osnova === 'widened_incomplete_traceability' || g(d, 'qty') === null) {
      throw o.vhod('нужна выгрузка выпуска («vypusk»: путь к CSV или XLSX) — количество считает код. Если '
        + 'выгрузки нет, а количество заказа взято из документа, дай «qty» и «source_ref».');
    }
    if (o.pusto(g(d, 'source_ref'))) throw o.vhod('количество без выгрузки — только с источником (source_ref): документ и место.');
    qty = _chislo(g(d, 'qty'), 'qty'); ist = [str.strip(I(d, 'source_ref'))];
  }
  const minimum = osnova === 'widened_incomplete_traceability' || !proslezh || !!(vs && vs.ne_menee);
  if (vs) zametki.push(...vs.zametki);
  if (osnova === 'widened_incomplete_traceability') proslezh = false;
  if (!proslezh && o.pusto(g(d, 'traceability_reason')) && osnova !== 'widened_incomplete_traceability') {
    throw o.vhod('прослеживаемость неполная — скажи почему (traceability_reason).');
  }
  if (g(akt, 'qty_found') !== null && qty < N(akt.qty_found)) {
    throw o.vhod(pct('под подозрением %s меньше найденного %s — так не бывает. Расширь круг.', [o.ch(qty), o.ch(akt.qty_found)]));
  }
  const prezhnie = (g(akt, 'scope_history') || []).map((h) => N(I(h, 'qty')));
  if (prezhnie.length && qty < Math.max(...prezhnie)) {
    throw o.vhod(pct('круг был %s, теперь %s — круг не сужается. Годные после сортировки — это решение по '
      + 'несоответствию: поле «sorted_good» в этом же файле, а qty_suspect остаётся.', [o.ch(Math.max(...prezhnie)), o.ch(qty)]));
  }
  const izmenilos = !ravno(g(akt, 'qty_suspect'), qty) || g(akt, 'scope_basis') !== osnova
    || g(akt, 'qty_suspect_is_minimum') !== minimum;
  update(akt, D([['qty_suspect', fl(qty)], ['qty_suspect_is_minimum', minimum], ['scope_basis', osnova],
    ['scope_reasoning', rassuzhdenie + (T(g(d, 'traceability_reason')) ? '; прослеживаемость: ' + str.strip(d.traceability_reason) : '')
      + (vs ? vs.prichina : []).map((p) => '; ' + p).join('')],
    ['traceability_complete', proslezh], ['scope_sources', ist],
    ['sorted_good', fl(_chislo(g(d, 'sorted_good'), 'sorted_good', true))]]));
  I(akt, 'scope_history').push(D([['qty', fl(qty)], ['basis', osnova], ['at', o.iso(o.seychas())]]));
  const sb = izmenilos ? sbros(akt, 'круг подозрительных') : '';
  pset(I(akt, 'done'), 'scope', o.iso(o.seychas()));
  sohranit(akt);
  const t = [pct('Под подозрением: %s%s %s (основа %s).', [minimum ? 'не менее ' : '', o.ch(qty), akt.uom, osnova])];
  if (sb) t.push(sb);
  for (const z of zametki) t.push('- ' + z);
  if (minimum) t.push(pct('- Это нижняя граница: везде, где число печатается, — «не менее %s».', [o.ch(qty)]));
  t.push(pct('\nДальше: где эти детали физически — все пять мест: установлено у заказчика, у заказчика, в пути, НЗП '
    + 'у станка, склад готовой продукции. Место, которое никто не проверял, — checked: false, это не ноль. '
    + 'Ответственных не ставь (owner: null). Образец: %s. Затем: %s.', [o.kom('example locate'), o.kom('ncr locate', akt.ncr_ref, '-')]));
  if (vs && vs.vopros) {
    return [0, 'OK', o.skazhi(vs.vopros, o.rabota(t.join('\n')) + pct(
      'Когда человек ответит про сторно — его ответ полем storno_in_scope в файле круга: true — сторно '
      + 'относится к деталям круга, false — не относится; затем снова %s. Не знает — оставь null: круг так и '
      + 'останется «не менее».\n', [o.kom('ncr scope', akt.ncr_ref, argv[1])]))];
  }
  return [0, 'OK', o.rabota(t.join('\n'))];
}

Object.assign(E, { scope });

// ---------------------------------------------------------------- ncr locate

function locate(argv) {
  if (argv.length < 2) throw new o.Otkaz(11, 'USAGE', o.ne_proshla('нужно: ncr locate <акт> -.', pct('Образец: %s.', [o.kom('example locate')])));
  const akt = zagruzit(argv[0]);
  if (g(akt, 'qty_suspect') === null) throw o.vhod(pct('сначала круг подозрительных: %s.', [o.kom('ncr scope', I(akt, 'ncr_ref'), '-')]));
  const d = o.chitat_vhod(argv[1], 'вход мест', o.kom('ncr locate', argv[0], '-'));
  const spisok = o.G(d, 'containment');
  if (!Array.isArray(spisok) || !spisok.length) throw o.vhod('нужен список «containment» — по месту на строку.');
  const out = [];
  spisok.forEach((m, i0) => {
    const i = i0 + 1;
    if (!o.isDict(m)) throw o.vhod(pct('место %d — не объект.', [i]));
    const mesto = g(m, 'location');
    if (!E.MESTA.includes(mesto)) throw o.vhod(pct('место %d: location — одно из %s.', [i, E.MESTA.join(', ')]));
    if (typeof g(m, 'checked') !== 'boolean') {
      throw o.vhod(pct('место %d (%s): checked — true или false. Не проверяли — false, это не ноль.', [i, mesto]));
    }
    if (g(m, 'owner') !== null && g(m, 'owner') !== '') {
      throw o.vhod(pct('место %d (%s): owner заполнен «%s». Ответственного назначает человек, который знает, кто '
        + 'на смене, — оставь null.', [i, mesto, m.owner]));
    }
    const q = _chislo(g(m, 'qty'), 'qty', !m.checked);
    if (m.checked && q === null) throw o.vhod(pct('место %d (%s): проверено, а количества нет.', [i, mesto]));
    if (!E.SROCHNOST.includes(g(m, 'urgency'))) throw o.vhod(pct('место %d (%s): urgency — одно из %s.', [i, mesto, E.SROCHNOST.join(', ')]));
    const zak = str.strip(g(m, 'customer') || '') || null;
    if (['installed_at_customer', 'at_customer'].includes(mesto) && !zak) {
      throw o.vhod(pct('место %d (%s): у места заказчика нужен заказчик (customer) — одно место на заказчика.', [i, mesto]));
    }
    for (const k of ['action', 'source_ref', 'uom']) {
      if (o.pusto(g(m, k))) throw o.vhod(pct('место %d (%s): нет поля «%s».', [i, mesto, k]));
    }
    if (tablica.norm(m.uom) !== tablica.norm(I(akt, 'uom'))) {
      throw o.vhod(pct('место %d: единица «%s», в акте «%s» — не пересчитываю.', [i, m.uom, akt.uom]));
    }
    out.push(D([['location', mesto], ['qty', fl(m.checked ? q : (T(q) ? q : null))], ['uom', m.uom], ['checked', m.checked],
      ['action', str.strip(m.action)], ['urgency', m.urgency], ['owner', null], ['customer', zak],
      ['source_ref', str.strip(m.source_ref)]]));
  });
  const est = new Set(out.map((m) => m.location));
  const netu = E.MESTA.filter((x) => !est.has(x)).map((x) => reestr.MESTA[x]);
  if (netu.length) {
    throw o.vhod(pct('не все пять мест: нет %s. Пропущенное место читается как «там ничего», а не «не '
      + 'проверено» — добавь его, хотя бы с checked: false.', [netu.join(', ')]));
  }
  const proverennye = o.pySum(out.filter((m) => m.checked && T(m.qty)).map((m) => m.qty))[0];
  if (proverennye > N(akt.qty_suspect)) {
    throw o.vhod(pct('по местам проверено %s, а под подозрением %s — круг узок. Расширь его (ncr scope), круг '
      + 'только растёт.', [o.ch(proverennye), o.ch(akt.qty_suspect)]));
  }
  const otsort = sorted(out, (m) => [E.SROCHNOST.indexOf(m.urgency), E.MESTA.indexOf(m.location)]);
  const sb = T(g(akt, 'containment')) && !ravno(akt.containment, otsort) ? sbros(akt, 'места') : '';
  pset(akt, 'containment', otsort);
  pset(I(akt, 'done'), 'locate', o.iso(o.seychas()));
  sohranit(akt);
  const t = [pct('Места записаны: %s.', [reestr.svodka_izolyacii(akt)])];
  if (sb) t.push(sb);
  const ostatok = N(akt.qty_suspect) - proverennye;
  if (ostatok > 0) {
    t.push(pct('- Найдено по проверенным местам %s из %s: где остальные %s — не проверено.', [
      o.ch(proverennye), o.ch(akt.qty_suspect), o.ch(ostatok)]));
  }
  t.push(pct('\nДальше — поиск повтора (шаг 3, при записи акта, а не по просьбе). Нужна выгрузка прежних актов и 8D '
    + '(CSV или XLSX); нет её — слово «нет»: %s.', [o.kom('ncr history', akt.ncr_ref, '<файл|нет>')]));
  return [0, 'OK', o.rabota(t.join('\n'))];
}

// ---------------------------------------------------------------- ncr history

/** Прежний акт набора вместе с его 8D (8D живёт в своей записи). Закрыт 8D — когда акт закрыт в реестре набора. */
function s_8d(a) {
  const p = ospath.join(o.papka('8d'), o.imya_fayla(I(a, 'ncr_ref')) + '.json');
  if (!ospath.isfile(p)) return a;
  let c;
  try {
    c = o.chitat_json(p, 'запись 8D');
  } catch (e) {
    if (e instanceof o.Otkaz) return a;
    throw e;
  }
  if (!T(g(g(c, 'done') || D([]), '8d'))) return a;
  const stroka = reestr.prochitat(reestr.klyuch(a)) || D([]);
  return o.kopiya(a, D([['capa_ref', g(c, 'capa_ref') || '8D-' + a.ncr_ref],
    ['capa_closed_at', o.srez(g(stroka, 'closed_at') || '', 0, 10) || null]]));
}

function history(argv) {
  if (argv.length < 2) {
    throw new o.Otkaz(11, 'USAGE', o.ne_proshla('нужно: ncr history <акт> <файл прежних актов|нет>.', 'Нет выгрузки — так и напиши: нет.'));
  }
  const akt = zagruzit(argv[0]);
  const biblio = [];
  let est = false;
  if (!['нет', '-', 'no'].includes(str.lower(str.strip(argv[1])))) {
    const t = tablica.chitat(argv[1]);
    const [stroki, pochemu] = recurrence.iz_tablicy(t);
    if (stroki === null) throw o.vhod(pochemu + '.');
    biblio.push(...stroki);
    est = true;
    pset(akt, 'sources', (g(akt, 'sources', []) || []).filter((s) => g(s, 'what') !== 'прежние акты').concat([
      D([['what', 'прежние акты'], ['file', argv[1]], ['mtime', mtime(argv[1])]])]));
  }
  const svoi = vse_akty().filter((a) => I(a, 'ncr_ref') !== akt.ncr_ref).map(s_8d);
  if (svoi.length) {
    biblio.push(...recurrence.iz_aktov(svoi));
    est = true;
  }
  const r = recurrence.iskat(akt, biblio, est);
  const izm = g(akt, 'recurrence') !== null && g(akt, 'recurrence') !== r.recurrence;
  update(akt, r);
  pset(akt, 'history_searched', true);
  pset(I(akt, 'done'), 'history', o.iso(o.seychas()));
  const sb = izm ? sbros(akt, 'повтор') : '';
  sohranit(akt);
  const t = [pct('Поиск повтора: %s.', [recurrence.SLOVA[r.recurrence]]), pct('Искали: %s.', [r.history_query])];
  if (r.recurrence === 'no_searchable_history' && r.prior_ncrs_found) {
    t.push(pct('Прежних актов: %d; записей 8D по ним нет — удержалась ли мера, судить нечем.', [r.prior_ncrs_found]));
  }
  for (const z of r.related_records) {
    t.push(pct('- %s от %s: %s; 8D %s%s.', [z.ref, z.date || '—', z.what_matched, z.capa_ref || 'нет',
      T(z.capa_closed_at) ? ', закрыт ' + z.capa_closed_at : '']));
  }
  for (const z of r.unreliable_records) t.push(pct('- %s — ненадёжно, не считается: %s.', [z.ref, z.unreliable_reason]));
  if (sb) t.push(sb);
  t.push(pct('\nДальше — выход к заказчику: условия уведомления из договора каждого заказчика (дословная цитата и '
    + 'окно), заказы на эти детали со сроком и состоянием отгрузки. Окна в договоре нет — так и запиши, срок '
    + 'не придумывай. Образец: %s. Затем: %s.', [o.kom('example escape'), o.kom('ncr escape', akt.ncr_ref, '-')]));
  return [0, 'OK', o.rabota(t.join('\n'))];
}

Object.assign(E, { locate, s_8d, history });

// ---------------------------------------------------------------- ncr escape

const RX_PROBELY = re.compile(String.raw`\s+`);
const _norm_teksta = (s) => str.lower(str.strip(RX_PROBELY.sub(' ', (s || '').split('ё').join('е').split('Ё').join('Е'))));

/** Окно уведомления из договора: цитата дословно в документе, число окна — в цитате. */
function okno_dogovora(z) {
  const zak = str.strip(o.G(z, 'customer') || '');
  if (!zak) throw o.vhod('у условия договора нет заказчика (customer).');
  for (const k of ['document', 'locator', 'quote']) {
    if (o.pusto(g(z, k))) throw o.vhod(pct('у условия договора «%s» нет поля «%s».', [zak, k]));
  }
  const doc = z.document;
  if (!ospath.isfile(doc)) {
    throw o.vhod(pct('документа договора «%s» нет — цитату не с чем сверить. Путь — от рабочей папки.', [doc]));
  }
  const tekst = tablica._dekodirovat(fs.readFileSync(doc));
  if (!_norm_teksta(tekst).includes(_norm_teksta(z.quote))) {
    throw o.vhod(pct('цитаты «%s» в «%s» нет дословно. Скопируй фразу из документа как есть.', [z.quote, doc]));
  }
  const chasov = g(z, 'window_hours');
  const dney = g(z, 'window_days');
  if (str.lower(z.quote).includes('рабоч')) {
    return D([['customer', zak], ['document', doc], ['locator', z.locator], ['quote', z.quote], ['window_hours', null],
      ['note', 'окно в рабочих днях: календарь предприятия не задан — срок не считаю']]);
  }
  if (chasov === null && dney === null) {
    throw o.vhod(pct('у условия «%s» нет окна (window_hours или window_days). Нет окна в договоре — запиши заказчика '
      + 'в «contracts_not_found» с тем, где искал.', [zak]));
  }
  const ch = o.chislo(chasov !== null ? chasov : dney);
  if (ch === null || ch <= 0) throw o.vhod(pct('окно «%s» — не положительное число.', [chasov !== null ? chasov : dney]));
  if (!re.search(String.raw`(?<!\d)` + re.escape(o.ch(ch)) + String.raw`(?!\d)`, z.quote)) {
    throw o.vhod(pct('в цитате нет числа %s — окно берётся только из текста договора.', [o.ch(ch)]));
  }
  return D([['customer', zak], ['document', doc], ['locator', z.locator], ['quote', z.quote],
    ['window_hours', fl(chasov !== null ? ch : ch * 24)]]);
}

function escape(argv) {
  if (argv.length < 2) throw new o.Otkaz(11, 'USAGE', o.ne_proshla('нужно: ncr escape <акт> -.', pct('Образец: %s.', [o.kom('example escape')])));
  const akt = zagruzit(argv[0]);
  if (!T(g(g(akt, 'done', D([])), 'locate'))) throw o.vhod(pct('сначала пять мест: %s.', [o.kom('ncr locate', akt.ncr_ref, '-')]));
  const d = o.chitat_vhod(argv[1], 'вход выхода к заказчику', o.kom('ncr escape', argv[0], '-'));
  const okna = D([]);
  for (const z of o.G(d, 'contracts') || []) {
    const w = okno_dogovora(z);
    pset(okna, w.customer, w);
  }
  const ne_nashli = D([]);
  for (const z of g(d, 'contracts_not_found') || []) {
    const zak = str.strip(o.G(z, 'customer') || '');
    if (zak) pset(ne_nashli, zak, (g(z, 'searched') || []).filter((s) => typeof s === 'string'));
  }
  const mesta = I(akt, 'containment');
  const zakazchiki = [];
  for (const m of mesta) {
    if (E.MESTA_ZAKAZCHIKA.includes(m.location) && T(g(m, 'customer')) && !zakazchiki.includes(m.customer)) zakazchiki.push(m.customer);
  }
  const u_zak = (m) => ['at_customer', 'installed_at_customer'].includes(m.location);
  const vyshlo = sortedSet(mesta.filter((m) => u_zak(m) && m.checked && N(m.qty || 0) > 0).map((m) => m.customer));
  const neprov = sortedSet(mesta.filter((m) => u_zak(m) && !m.checked && !vyshlo.includes(m.customer)).map((m) => m.customer));
  const zakazy = g(d, 'orders');
  if (neprov.length && !Array.isArray(zakazy)) {
    throw o.vhod(pct('места заказчика %s не проверены — нужен список «orders» (заказы на эти детали: заказчик, срок, '
      + 'состояние отгрузки, источник), пусть пустой: по нему решается, правдоподобен ли выход.', [neprov.join(', ')]));
  }
  const segodnya = o.seychas().date();
  const pravdop = [];
  for (const z of zakazy || []) {
    const zak = str.strip(o.G(z, 'customer') || '');
    const srok = o.data(g(z, 'promised'), 'promised', true);
    if (neprov.includes(zak) && srok && +srok <= +segodnya && E.OTGRUZHEN.search(g(z, 'status') || '')) pravdop.push(zak);
  }
  for (const m of mesta) {
    if (E.MESTA_ZAKAZCHIKA.includes(m.location) && !m.checked && T(g(m, 'customer')) && !vyshlo.includes(m.customer)
        && N(m.qty || 0) > 0) pravdop.push(m.customer);
  }
  const vozm = sortedSet(pravdop);
  const proverka = str.strip(g(d, 'verify_shipment_action') || '');
  if (vozm.length && !proverka) {
    throw o.vhod(pct('выход к %s возможен (заказы со сроком до сегодня, отгрузка), а места не проверены — нужна '
      + 'проверка, которая решит вопрос (verify_shipment_action): что и где сверить.', [vozm.join(', ')]));
  }
  for (const zak of vyshlo.concat(vozm)) {
    if (!own(okna, zak) && !own(ne_nashli, zak)) {
      throw o.vhod(pct('для заказчика «%s» нет ни условия уведомления (contracts), ни записи, что его нет '
        + '(contracts_not_found с тем, где искал). Срок не придумывается.', [zak]));
    }
  }
  const najdeno = dt.PyDateTime.fromisoformat(I(akt, 'found_at'));
  const sroki = D([]), neizv = [];
  for (const zak of vyshlo.concat(vozm)) {
    const w = g(okna, zak);
    if (w && T(g(w, 'window_hours'))) pset(sroki, zak, najdeno.add(new dt.PyTimedelta({ hours: N(w.window_hours) })));
    else neizv.push(zak);
  }
  const stal = vyshlo.length > 0;
  if (stal && !T(g(akt, 'escape_detected_at'))) pset(akt, 'escape_detected_at', o.iso(o.seychas_v(akt)));
  const zn_srokov = o.values(sroki);
  update(akt, D([['escape_occurred', stal], ['escape_possible', vozm.length > 0 && !stal],
    ['verify_shipment_action', proverka || null], ['affected_customers', vyshlo],
    ['possible_customers', vozm], ['contract_windows', o.values(okna)],
    ['contracts_not_found', o.keys(ne_nashli).map((k) => D([['customer', k], ['searched', ne_nashli[k]]]))],
    ['customer_deadlines', D(o.keys(sroki).map((k) => [k, o.iso(sroki[k])]))],
    ['notification_deadline', zn_srokov.length ? o.iso(o.minKey(zn_srokov, (x) => +x)) : null],
    ['escape_clock_unknown', neizv.length > 0], ['notification_drafted', vyshlo.length > 0 || vozm.length > 0],
    ['orders', zakazy || []], ['all_customers', zakazchiki]]));
  pset(I(akt, 'done'), 'escape', o.iso(o.seychas()));
  sohranit(akt);
  const t = [];
  for (const zak of vyshlo) {
    const proshlo = srok_proshyol(akt, g(sroki, zak));
    t.push(pct('Детали у заказчика «%s» — выход состоялся. Срок уведомления: %s%s.', [zak,
      own(sroki, zak) ? o.kratko(sroki[zak]) : 'окно неизвестно — в договоре не нашлось',
      proshlo ? pct(' — уже прошёл, %s назад: скажи это человеку первым', [proshlo]) : '']));
  }
  for (const zak of vozm) {
    t.push(pct('Выход к «%s» возможен: места заказчика не проверены, а отгрузка правдоподобна. Уведомление — '
      + 'условное, уйдёт только если проверка найдёт отгрузку: %s. Срок: %s.', [zak, proverka,
      own(sroki, zak) ? o.kratko(sroki[zak]) : 'окно неизвестно']));
  }
  if (!(vyshlo.length || vozm.length)) t.push('До заказчика детали не дошли по проверенным данным; уведомление не нужно.');
  if (neizv.length) {
    t.push(pct('Окна уведомления нет для: %s. Спроси человека, где записаны условия с этим заказчиком; срок не '
      + 'назначай.', [neizv.join(', ')]));
  }
  t.push(pct('\nДальше — записать акт: %s.', [o.kom('ncr write', akt.ncr_ref)]));
  return [0, 'OK', o.rabota(t.join('\n'))];
}

Object.assign(E, { _norm_teksta, okno_dogovora, escape });

// ---------------------------------------------------------------- документы акта

const kolichestvo_v_meste = (m) => (!T(I(m, 'checked')) ? 'не проверено' : pct('%s (проверено)', [o.ch(T(m.qty) ? m.qty : 0)]));

function kolvo(akt, q = null) {
  q = q === null ? I(akt, 'qty_suspect') : q;
  return pct(T(g(akt, 'qty_suspect_is_minimum')) ? 'не менее %s' : '%s', [o.ch(q)]);
}

function svezhest(akt) {
  if (!T(g(akt, 'sources'))) return 'Свежесть: выгрузки программой не читались — числа акта взяты из записей находки и мест.';
  return 'Свежесть: ' + akt.sources.map((s) => pct('%s — файл %s, изменён %s', [I(s, 'what'), I(s, 'file'),
    o.srez(I(s, 'mtime'), 0, 16).split('T').join(' ')])).join('; ') + '.';
}

function dokument_akta(akt) {
  const rc = g(akt, 'requirement_cited');
  const sost = { blocked: 'СТОИТ: требование не найдено', awaiting_approval: 'черновик, ждёт подтверждения (точка 1)',
    open: pct('подтверждён: %s, %s', [g(akt, 'approved_by'), o.kratko(g(akt, 'approved_at'))]) };
  let t = [svezhest(akt), '', pct('# Акт о несоответствии %s', [I(akt, 'ncr_ref')]), '',
    pct('Состояние: %s.', [I(sost, reestr.status_akta(akt))]), ''];
  const srok = [];
  const cd = g(akt, 'customer_deadlines') || D([]);
  for (const zak of sorted(o.keys(cd))) {
    const proshlo = srok_proshyol(akt, cd[zak]);
    srok.push(pct('Срок уведомления «%s»: %s%s.', [zak, o.kratko(cd[zak]),
      proshlo ? pct(' — срок уже прошёл, %s назад, на момент записи акта', [proshlo]) : '']));
  }
  for (const zak of (g(akt, 'affected_customers', []) || []).concat(g(akt, 'possible_customers', []) || [])) {
    if (!own(cd, zak)) srok.push(pct('Срок уведомления «%s»: окно неизвестно — в договоре не нашлось.', [zak]));
  }
  if (srok.length) t = t.concat(srok, ['']);
  t.push('## Что нашли', '', '| Поле | Значение |', '|---|---|',
    pct('| Площадка | %s |', [I(akt, 'site')]),
    pct('| Деталь | %s (в источнике: %s), %s |', [I(akt, 'part_number'), g(akt, 'part_number_verbatim'),
      redakciya_chertezha(g(akt, 'part_revision'))]),
    pct('| Заказ на производство | %s |', [g(akt, 'production_wo') || 'не указан']),
    pct('| Партия | %s |', [g(akt, 'lot_number') || 'не указана']),
    pct('| Операция | %s |', [g(akt, 'operation') || 'не указана']),
    pct('| Кто нашёл, когда | %s, %s |', [I(akt, 'found_by'), o.kratko(I(akt, 'found_at'))]),
    pct('| Что нашли | %s |', [I(akt, 'condition_found')]),
    pct('| Найдено | %s |', [g(akt, 'qty_found') !== null ? pct('%s %s', [o.ch(akt.qty_found), I(akt, 'uom')])
      : 'счёта нет: ' + (g(akt, 'qty_found_reason') || '')]),
    pct('| Находка на глаз | %s |', [T(I(akt, 'is_subjective')) ? 'да, без чисел' : 'нет']), '');
  if (T(g(akt, 'measurements'))) {
    t.push('| Характеристика | Измерено | Допуск | Прибор | Поверка до | Источник |', '|---|---|---|---|---|---|');
    for (const m of akt.measurements) {
      t.push(pct('| %s | %s %s | %s (%s…%s) | %s | %s | %s |', [I(m, 'characteristic'), o.ch(I(m, 'measured')), I(m, 'uom'),
        g(m, 'tolerance') || '—', o.ch(g(m, 'lower')), o.ch(g(m, 'upper')), I(m, 'gage'), g(m, 'gage_valid_until') || 'не указано',
        I(m, 'source_ref')]));
    }
    t.push('');
  }
  t.push('## Требование', '');
  if (T(rc)) {
    t.push(pct('%s: %s, %s — %s.', [I(rc, 'source'), I(rc, 'document'), I(rc, 'locator'), trebovanie_slovami(rc)]));
    if ((g(rc, 'stated_value_basis') || '').includes('обозначени')) {
      t.push(pct('Основа значения: %s; в документе — «%s».', [rc.stated_value_basis, g(rc, 'stated_value_verbatim')]));
    }
    t.push(pct('Изготовлено по: %s.', [g(akt, 'requirement_revision_built_to') || 'не указано — сверено с текущей ревизией']));
    if (T(g(akt, 'revisions_in_circulation'))) t.push(pct('В обороте: %s.', [akt.revisions_in_circulation.join(', ')]));
  } else {
    t.push(pct('Требование не найдено. Искали: %s. Акт стоит, пока требование не найдено.', [(g(akt, 'searched') || []).join('; ')]));
  }
  t.push('', '## Сколько под подозрением', '',
    pct('%s %s — основа %s. %s', [o.zaglavnaya(kolvo(akt)), I(akt, 'uom'), I(akt, 'scope_basis'), I(akt, 'scope_reasoning')]),
    pct('Прослеживаемость: %s. Источник числа: %s.', [T(I(akt, 'traceability_complete')) ? 'полная' : 'неполная — круг расширен',
      (g(akt, 'scope_sources') || []).join('; ')]), '',
    '## Где детали — пять мест', '',
    '| Место | Заказчик | Количество | Действие | Срочность | Ответственный | Источник |',
    '|---|---|---|---|---|---|---|');
  for (const m of I(akt, 'containment')) {
    t.push(pct('| %s | %s | %s | %s | %s | не назначен | %s |', [I(reestr.MESTA, I(m, 'location')), g(m, 'customer') || '—',
      kolichestvo_v_meste(m), I(m, 'action'), I(E.SROCHNOST_SLOVA, I(m, 'urgency')), I(m, 'source_ref')]));
  }
  t.push('', '## Повтор', '', o.zaglavnaya(I(recurrence.SLOVA, I(akt, 'recurrence'))) + '.',
    pct('Искали: %s.', [g(akt, 'history_query')]));
  if (akt.recurrence === 'no_searchable_history' && T(g(akt, 'prior_ncrs_found'))) {
    t.push(pct('Прежних актов: %d; записей 8D нет — удержалась ли мера, судить нечем.', [akt.prior_ncrs_found]));
  }
  for (const z of g(akt, 'related_records') || []) {
    t.push(pct('- %s от %s: %s; 8D: %s%s.', [I(z, 'ref'), g(z, 'date') || '—', I(z, 'what_matched'), g(z, 'capa_ref') || 'нет',
      T(g(z, 'capa_closed_at')) ? ', закрыт ' + z.capa_closed_at : '']));
  }
  t.push('', '## Выход к заказчику', '');
  if (T(g(akt, 'escape_occurred'))) {
    t.push(pct('Выход состоялся: %s. Отмечен %s.', [I(akt, 'affected_customers').join(', '), o.kratko(I(akt, 'escape_detected_at'))]));
  } else if (T(g(akt, 'escape_possible'))) {
    t.push(pct('Выход возможен, не исключён: %s. Проверка: %s.', [I(akt, 'possible_customers').join(', '),
      I(akt, 'verify_shipment_action')]));
  } else {
    t.push('По проверенным местам детали до заказчика не дошли.');
  }
  if (T(g(akt, 'findings'))) t = t.concat(['', '## Отдельные находки', ''], akt.findings.map((f) => '- ' + f));
  return t.join('\n');
}

/** Сколько прошло после срока уведомления к этому моменту («4 ч 40 мин») или '' — срок не прошёл. */
function srok_proshyol(akt, srok) {
  if (!T(srok)) return '';
  if (typeof srok === 'string') srok = dt.PyDateTime.fromisoformat(srok);
  const minut = Math.floor(o.seychas_v(akt).sub(srok).total_seconds() / 60);
  if (minut <= 0) return '';
  const sut = Math.floor(minut / (24 * 60)), ost = minut % (24 * 60);
  const chas = Math.floor(ost / 60), mi = ost % 60;
  const chasti = (sut ? [pct('%d сут.', [sut])] : []).concat(chas ? [pct('%d ч', [chas])] : [])
    .concat(mi && !sut ? [pct('%d мин', [mi])] : []);
  return chasti.join(' ') || '1 мин';
}

Object.assign(E, { kolichestvo_v_meste, kolvo, svezhest, dokument_akta, srok_proshyol });

/** Строка «Количество» уведомления заказчику. Непроверенное место — «не проверено», никогда не ноль. */
function kolichestvo_zakazchiku(akt, u) {
  const ed = I(akt, 'uom');
  const chasti = [];
  for (const [mesta, slova] of [[['at_customer', 'installed_at_customer'], 'у вас'], [['in_transit'], 'в пути к вам']]) {
    const m = u.filter((x) => mesta.includes(I(x, 'location')));
    const prov = m.filter((x) => T(I(x, 'checked')));
    const n = o.pySum(prov.map((x) => (T(g(x, 'qty')) ? x.qty : 0)))[0];
    if (n) {
      chasti.push(pct('%s %s %s%s', [slova, o.ch(n), ed, mesta.length === 1 && mesta[0] === 'in_transit' && prov.length < m.length
        ? ' (проверено не всё — сообщим после проверки)' : '']));
    } else if (m.length && prov.length < m.length) {
      chasti.push(pct('%s — не проверено, сообщим после проверки', [slova]));
    }
  }
  if (!chasti.length) return '';
  return pct('Количество: %s.', [chasti.join(', ')]);
}

/** Откуда числа «у вас» и «в пути» — записи мест как есть (внутреннее). */
const osnovanie_kolichestva = (u) => sortedSet(u.filter((x) => T(I(x, 'checked')) && N(g(x, 'qty') || 0) > 0)
  .map((x) => I(x, 'source_ref'))).join('; ');

const RX_IZM = re.compile('(?i)(?:изм|ред|извещ|исп)');

/** «изм. 2» → «чертёж изм. 2»; «2» → «чертёж изм. 2»; пусто — «изменение чертежа не указано». */
function redakciya_chertezha(rev) {
  const r = str.rstrip(str.strip(rev || ''), '.');
  if (!r) return 'изменение чертежа не указано';
  if (RX_IZM.match(r)) return pct('чертёж %s', [r]);
  return pct('чертёж изм. %s', [r]);
}

const RX_KLYUCH = re.compile(String.raw`[\sØ⌀]`);
const RX_ZN = re.compile(String.raw`([^,\s]*[A-Za-zА-Яа-яЁё][^,\s]*)\s*,\s*(.+)$`);

/** Характеристика и значение одной строкой без повтора. */
function trebovanie_slovami(rc) {
  const har = str.strip(g(rc, 'characteristic') || '');
  let zn = str.strip(g(rc, 'stated_value') || '');
  const klyuch = (s) => str.lower(RX_KLYUCH.sub('', s));
  if (zn && klyuch(har).includes(klyuch(zn))) return har;
  const m = RX_ZN.match(zn);
  if (m && klyuch(har).includes(klyuch(m.group(1)))) zn = m.group(2);
  return str.strip(pct('%s %s', [har, zn]));
}

function uvedomlenie(akt, zak, uslovnoe) {
  const rc = g(akt, 'requirement_cited') || D([]);
  const srok = g(g(akt, 'customer_deadlines') || D([]), zak);
  const okno = (g(akt, 'contract_windows') || []).find((w) => I(w, 'customer') === zak) || null;
  const u = I(akt, 'containment').filter((m) => g(m, 'customer') === zak);
  let t = [];
  if (T(srok)) {
    t.push(pct('СРОК УВЕДОМЛЕНИЯ: до %s — %s, %s: «%s».', [o.kratko(srok), I(okno, 'document'), I(okno, 'locator'), I(okno, 'quote')]));
    const proshlo = srok_proshyol(akt, srok);
    if (proshlo) {
      t.push(pct('Срок уже прошёл: %s назад, на момент записи акта (%s). Отправляйте сразу.', [proshlo, o.kratko(o.seychas_v(akt))]));
    }
  } else {
    t.push(pct('СРОК УВЕДОМЛЕНИЯ: окно неизвестно — условие в договоре с «%s» не нашлось. Срок не назначен: '
      + 'спросите, где записаны условия.', [zak]));
  }
  for (const m of u.filter((x) => !T(I(x, 'checked')) && ['at_customer', 'in_transit'].includes(I(x, 'location')))) {
    t.push(pct('НЕ ПРОВЕРЕНО: %s — в уведомлении так и сказано «не проверено». Спросите, кто проверит и когда: %s.', [
      str.lower(I(reestr.MESTA, m.location)), str.rstrip(I(m, 'action'), '.')]));
  }
  const osn = osnovanie_kolichestva(u);
  if (osn) t.push(pct('Откуда количество (для вас, заказчику не уходит): %s.', [str.rstrip(osn, '.')]));
  if (uslovnoe) t.push(pct('УСЛОВНОЕ: отправляется, только если проверка найдёт отгрузку — %s', [I(akt, 'verify_shipment_action')]));
  t.push('Отправляет человек сам, после проверки текста.', '',
    pct('=== Уведомление по акту %s для %s — МОЖНО ОТПРАВЛЯТЬ ===', [I(akt, 'ncr_ref'), zak]), '',
    'Уважаемые коллеги!', '',
    pct('Сообщаем о несоответствии продукции, поставленной в ваш адрес%s.', [uslovnoe ? ' (если проверка подтвердит отгрузку)' : '']),
    '', pct('Деталь: %s (%s).', [I(akt, 'part_number'), redakciya_chertezha(g(akt, 'part_revision'))]),
    pct('Несоответствие: %s.', [str.rstrip(I(akt, 'condition_found'), '.')]));
  if (T(rc)) t.push(pct('Требование: %s, %s — %s.', [I(rc, 'document'), I(rc, 'locator'), trebovanie_slovami(rc)]));
  const kolvo_stroka = kolichestvo_zakazchiku(akt, u);
  if (kolvo_stroka) t.push(kolvo_stroka);
  t = t.concat(['', 'Просим:', '- поместить полученные детали этой поставки в изолятор и не запускать их в производство;',
    '- сообщить, установлены ли детали или отправлены дальше.', '',
    'Мы изолируем подозрительные детали на всех местах и ищем причину; о результатах сообщим.',
    pct('Номер нашего акта: %s.', [akt.ncr_ref]), '', '=== КОНЕЦ ===']);
  return t.join('\n');
}

/** Что нельзя наружу: другие заказчики, люди, поставщик, посторонние акты. */
function kontekst_naruzhu(akt, capa = null) {
  const vse = new Set(g(akt, 'all_customers') || []);
  for (const a of vse_akty()) {
    for (const m of g(a, 'containment') || []) if (T(g(m, 'customer'))) vse.add(m.customer);
  }
  let lyudi = [g(akt, 'approved_by') || ''];
  const postav = [g(akt, 'supplier') || ''];
  if (T(capa)) {
    lyudi = lyudi.concat([g(capa, 'pack_approved_by') || ''], g(g(capa, 'd1') || D([]), 'team') || []);
    const flg = g(capa, 'flag') || D([]);
    postav.push(g(flg, 'supplier_name') || '', g(flg, 'supplier_inn') || '');
    lyudi.push(g(flg, 'approved_by') || '');
    lyudi = lyudi.concat(g(capa, 'operator_names') || []);
  }
  const povtor_ref = (g(akt, 'related_records') || []).filter((z) => g(z, 'fix_held') === false).map((z) => I(z, 'ref'));
  const chuzhie = (g(akt, 'related_records') || []).concat(g(akt, 'unreliable_records') || [])
    .map((z) => I(z, 'ref')).filter((r) => !povtor_ref.includes(r));
  return D([['zakazchiki', sorted([...vse].filter((x) => T(x)))], ['lyudi', naruzhu.familii(lyudi.filter((x) => T(x)))],
    ['postavshchiki', postav.filter((x) => T(x))], ['chuzhie_akty', chuzhie],
    ['qty_min', T(g(akt, 'qty_suspect_is_minimum')) ? o.ch(I(akt, 'qty_suspect')) : null],
    ['povtor', g(akt, 'recurrence') === 'recurrence_prior_capa_failed']]);
}

Object.assign(E, { kolichestvo_zakazchiku, osnovanie_kolichestva, redakciya_chertezha, trebovanie_slovami, uvedomlenie,
  kontekst_naruzhu });

// ---------------------------------------------------------------- ncr write

function punkty_tochki_1(akt) {
  const rc = g(akt, 'requirement_cited') || D([]);
  const izm = (g(akt, 'measurements') || []).map((m) => pct('%s %s %s прибором %s', [I(m, 'characteristic'), o.ch(I(m, 'measured')),
    I(m, 'uom'), I(m, 'gage')])).join('; ');
  return [
    ['находка', pct('%s. Нашёл: %s, %s.%s', [str.rstrip(I(akt, 'condition_found'), '.'), I(akt, 'found_by'),
      o.kratko(I(akt, 'found_at')), izm ? ' Измерения: ' + izm + '.' : ''])],
    ['требование', pct('%s: %s, %s — %s %s; изготовлено по: %s.', [g(rc, 'source'), g(rc, 'document'), g(rc, 'locator'),
      g(rc, 'characteristic'), g(rc, 'stated_value'), g(akt, 'requirement_revision_built_to') || 'не указано'])],
    ['количество под подозрением', pct('%s %s, основа %s. %s', [kolvo(akt), I(akt, 'uom'), I(akt, 'scope_basis'),
      I(akt, 'scope_reasoning')])],
    ['изоляция', I(akt, 'containment').map((m) => pct('- %s%s: %s — %s (%s)', [I(reestr.MESTA, I(m, 'location')),
      T(g(m, 'customer')) ? pct(' (%s)', [m.customer]) : '', kolichestvo_v_meste(m), I(m, 'action'),
      I(E.SROCHNOST_SLOVA, I(m, 'urgency'))])).join('\n')],
  ];
}

/** Акт и уведомления в новом виде — в «Документы/Качество». Возвращает строки человеку, без путей. */
function vypustit_dokumenty(akt, uved, kontekst) {
  const W = V();
  const out = [];
  uved.forEach(([zak, , uslovnoe], i) => {
    const n = i + 1;
    const doc = W.uvedomlenie(akt, zak, uslovnoe, n);
    const nahodki = W.proverit_naruzhu(doc, pct('Уведомление по акту %s для %s', [I(akt, 'ncr_ref'), zak]), kontekst);
    if (nahodki.length) {
      throw new o.Otkaz(14, 'FAILURE', pct('Сбой: уведомление для «%s» в новом виде не прошло проверку перед отправкой: %s', [
        zak, nahodki.join('; ')]));
    }
    out.push(W.slovami(...W.vypustit(doc, pct('Уведомление %s-%d%s', [akt.ncr_ref, n, uslovnoe ? ' условное' : '']),
      ['html', 'pdf', 'docx']), pct('уведомление для %s%s', [zak, uslovnoe ? ' (условное)' : ''])));
  });
  out.push(W.slovami(...W.vypustit(W.akt_doc(akt), pct('Акт %s', [akt.ncr_ref]), ['html', 'pdf']), 'акт'));
  return out;
}

function write(argv) {
  if (!argv.length) throw new o.Otkaz(11, 'USAGE', o.ne_proshla('нужно: ncr write <акт>.', ''));
  const akt = zagruzit(argv[0]);
  const done = g(akt, 'done', D([]));
  const netu = E.SHAGI_AKTA.filter(([k]) => !T(g(done, k))).map(([, kom, chto]) => [kom, chto]);
  if (netu.length) {
    throw o.vhod(pct('акт ещё не собран — нет: %s. Следующая команда: %s.', [netu.map(([, c]) => c).join(', '),
      o.kom(netu[0][0], I(akt, 'ncr_ref'), netu[0][0] !== 'ncr history' ? '-' : '<файл|нет>')]));
  }
  const papka = papka_dokumentov(akt.ncr_ref);
  const put_akt = ospath.join(papka, 'акт.md');
  o.pisat_tekst(put_akt, dokument_akta(akt));
  const uved = [];
  const kontekst = kontekst_naruzhu(akt);
  for (const zak of (g(akt, 'affected_customers', []) || []).concat(g(akt, 'possible_customers', []) || [])) {
    const uslovnoe = !(g(akt, 'affected_customers', []) || []).includes(zak);
    const tekst = uvedomlenie(akt, zak, uslovnoe);
    const nahodki = naruzhu.proverit(tekst, kontekst)[1];
    if (nahodki.length) {
      throw new o.Otkaz(14, 'FAILURE', pct('Сбой: уведомление для «%s» не прошло проверку перед отправкой: %s', [zak, nahodki.join('; ')]));
    }
    const n = uved.length + 1;
    const p = ospath.join(papka, pct('уведомление-%d.md', [n]));
    o.pisat_tekst(p, tekst);
    uved.push([zak, p, uslovnoe]);
  }
  const vypusk = vypustit_dokumenty(akt, uved, kontekst);
  pset(akt, 'notification_files', uved.map(([, p]) => o.otn(p)));
  pset(I(akt, 'done'), 'write', o.iso(o.seychas()));
  const stroka = reestr.zapisat_iz_akta(akt);
  pset(akt, 'record_key', stroka.record_key);
  sohranit(akt);
  const t = [];
  if (uved.length) {
    t.push(pct('Покажи человеку ПЕРВЫМИ уведомления заказчикам, целиком, со сроком вверху: %s. Отправляет он сам; '
      + 'ты ничего не отправляешь.', [uved.map(([, p, u]) => o.otn(p) + (u ? ' (условное)' : '')).join(', ')]));
  }
  t.push(pct('Покажи человеку акт целиком: %s. Реестр обновлён: %s (внутренний: в нём заказчики и сроки).', [
    o.otn(put_akt), o.otn(ospath.join(o.papka(), 'РЕЕСТР.md'))]));
  t.push(pct('Скажи человеку: «%s».', [vypusk.join('; ')]));
  if (stroka.status === 'blocked') {
    update(akt.chain, D([['paused_at_step', 2], ['waiting_on', 'требование не найдено']]));
    sohranit(akt);
    t.push(pct('Скажи человеку: «Цепочка стоит на шаге 2: требование не найдено, акт заблокирован. Изоляция и '
      + 'уведомления — в силе. Когда требование найдётся — пришлите его, акт запишется и подтвердится '
      + 'заново». Найдётся — %s, затем %s.', [o.kom('ncr requirement', akt.ncr_ref, '-'), o.kom('ncr write', akt.ncr_ref)]));
    return [0, 'OK', o.rabota(t.join('\n'))];
  }
  if (I(akt.chain, 'gates_passed').some((x) => ravno(x, 1))) {
    t.push(pct('Точка 1 уже пройдена. Дальше: %s.', [o.kom('next', akt.ncr_ref)]));
    return [0, 'OK', o.rabota(t.join('\n'))];
  }
  update(akt.chain, D([['paused_at_step', 2], ['waiting_on', vorota.IMENA.gate1], ['pending_gate', D([['name', 'gate1']])],
    ['gate', null]]));
  sohranit(akt);
  t.push(pct('Когда человек прочитал, выполни: %s — программа спросит подтверждение по одному пункту. Подтверждение '
    + 'в этом же ходе не бери.', [o.kom('next', akt.ncr_ref)]));
  return [0, 'OK', o.rabota(t.join('\n'))];
}

Object.assign(E, { punkty_tochki_1, vypustit_dokumenty, write });
void PyError; void pyStr; void unikalnye;
