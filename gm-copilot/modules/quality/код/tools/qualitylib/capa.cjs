'use strict';
// Разбор причин и 8D по акту на JS — перенос capa.py (эталон — он, рядом): шкала времени с проверкой часов, контрольная
// карта и правила Нельсона, группировка отказов против доли выпуска, связь с ремонтом, форма кандидатов, 8D (D6 и D8 —
// пустые формы), отметка «вина поставщика», пакет для заказчика — разницей с журналом отказов.
const fs = require('fs');
const path = require('path');
const o = require(path.join(__dirname, 'obshchee.cjs'));
const A = require(path.join(__dirname, 'akt.cjs'));
const C = require(path.join(__dirname, 'chisla.cjs'));
const klaster = require(path.join(__dirname, 'klaster.cjs'));
const naruzhu = require(path.join(__dirname, 'naruzhu.cjs'));
const recurrence = require(path.join(__dirname, 'recurrence.cjs'));
const reestr = require(path.join(__dirname, 'reestr.cjs'));
const spc = require(path.join(__dirname, 'spc.cjs'));
const tablica = require(path.join(__dirname, 'tablica.cjs'));
const vorota = require(path.join(__dirname, 'vorota.cjs'));
const V = require(path.join(__dirname, 'vid.cjs'));

const { PyError, PyFloat, pyStr, pyRound, re, str, dt, ospath } = o._sovm;
const { D, T, N, fl, g, I, own, pct, pset, pdel, update, setdefault, sorted, sortedSet, unikalnye, jeChislo, ravno } = o;
const Z = o.Z;

const E = module.exports;

E.NE_STOLBCY = ['nomer', 'smena', 'posle_smeny', 'kolichestvo', 'partiya', 'operator', 'stanok', 'vremya', 'rezultat', 'zakaz'];
E.OTKAZ_SLOVA = re.compile(String.raw`^\s*(?:брак|не годен|негоден|нет|несоотв\w*|0|fail|ng)\s*$`, re.I);
E.VREMENNYE = re.compile(String.raw`после ремонт|ремонт\w* (?:перед|накануне|до)|накануне|в окне перед|перед первым отказ|`
  + String.raw`сразу после|по времени|датчик|совпадает по времени|одновременно с`, re.I);
E.SKOPLENIE = re.compile(String.raw`скоплен|кластер|все отказы|все \d+ отказ`, re.I);

// ---------------------------------------------------------------- хранение

const put_capa = (ref) => ospath.join(o.papka('8d'), o.imya_fayla(ref) + '.json');

function zagruzit(ref) {
  const p = put_capa(ref);
  if (ospath.isfile(p)) {
    const c = o.chitat_json(p, 'запись разбора');
    if (!o.isDict(c) || !o.isDict(g(c, 'done')) || g(c, 'ncr_ref') !== ref) {
      throw new o.Otkaz(12, 'STATE', pct('Запись разбора %s испорчена: в ней нет отметок программы — похоже, поверх неё '
        + 'записан другой файл. Скажи человеку, что разбор причин по этому акту нужно '
        + 'пройти заново с шага шкалы времени; запись %s перенеси в сторону.', [ref, o.otn(p)]));
    }
    return c;
  }
  return D([['ncr_ref', ref], ['capa_ref', '8D-' + ref], ['done', D([])]]);
}

const sohranit = (c) => o.pisat_json(put_capa(I(c, 'ncr_ref')), c);

function nachat(argv, n, usage) {
  if (argv.length < n) throw new o.Otkaz(11, 'USAGE', o.ne_proshla(pct('нужно: %s.', [usage]), ''));
  const akt = A.zagruzit(argv[0]);
  if (!T(g(g(akt, 'done', D([])), 'write'))) {
    throw o.vhod(pct('акт %s ещё не записан — разбор причин начинается после ncr write.', [I(akt, 'ncr_ref')]));
  }
  if (!T(g(akt, 'requirement_cited'))) {
    throw o.vhod(pct('в акте %s нет требования — несоответствие всегда против требования, разбор стоит на шаге 2. '
      + 'Найдётся требование — %s, затем акт записывается и подтверждается заново.', [akt.ncr_ref,
      o.kom('ncr requirement', akt.ncr_ref, '-')]));
  }
  return [akt, zagruzit(akt.ncr_ref)];
}

function shag(akt, n) {
  const ch = I(akt, 'chain');
  if ((own(ch, 'step') ? N(ch.step) : 2) < n) pset(ch, 'step', n);
}

/** --ключ значение → словарь; остальное — позиционные. */
function opcii(argv) {
  const poz = [], op = {};
  let i = 0;
  while (i < argv.length) {
    if (argv[i].startsWith('--') && i + 1 < argv.length) {
      op[argv[i].slice(2)] = argv[i + 1];
      i += 2;
    } else {
      poz.push(argv[i]);
      i += 1;
    }
  }
  return [poz, op];
}
const opg = (op, k) => (Object.prototype.hasOwnProperty.call(op, k) ? op[k] : null);

const poyas_akta = (akt) => dt.PyDateTime.fromisoformat(I(akt, 'found_at')).tzinfo;

/** Почему наружу ничего: акт не подтверждён или требования нет. */
function chernovik(akt) {
  if (!T(g(akt, 'requirement_cited'))) return 'требование не найдено (requirement_cited пусто)';
  if (g(akt, 'approval_state') !== 'approved') return 'акт не подтверждён владельцем качества (точка 1 не пройдена)';
  return '';
}

Object.assign(E, { put_capa, zagruzit, sohranit, nachat, shag, opcii, poyas_akta, chernovik });

// ---------------------------------------------------------------- capa timeline

E.NE_ZNAYU = re.compile(String.raw`не\s*зна\w*|неизвест\w*|не\s+извест\w*|не\s+сказ\w*|\?`, re.I);

/** Время источника с поясом; пояс источника человек не знает, а время без пояса — None. */
function _vremya_istochnika(s, ist, pole) {
  if (s === null || s === undefined || s === '') throw o.vhod(pct('нет поля «%s».', [pole]));
  let v = tablica.vremya_yacheyki(pyStr(s));
  if (v.tzinfo === null) {
    if (T(g(ist, 'zone_unknown'))) return null;
    if (ist.poyas === null) {
      throw o.vhod(pct('время «%s» источника «%s» без пояса, а пояс источника не задан. Спроси человека, в каком '
        + 'поясе пишет этот источник; не знает — впиши в zone «не знаю»: источник останется без '
        + 'пояса, связь по времени по нему не строится.', [s, ist.name]));
    }
    v = v.replace({ tzinfo: ist.poyas });
  }
  return v.sub(new dt.PyTimedelta({ minutes: N(ist.offset_min) }));
}

Object.assign(E, { _vremya_istochnika });

function timeline(argv) {
  const [akt, c] = nachat(argv, 2, 'capa timeline <акт> -');
  const d = o.chitat_vhod(argv[1], 'вход шкалы', o.kom('capa timeline', argv[0], '-'));
  const poyas = tablica.poyas_iz_stroki(o.G(d, 'site_zone')) || poyas_akta(akt);
  const ist = D([]);
  for (const s of g(d, 'sources') || []) {
    const imya = str.strip(o.G(s, 'name') || '');
    if (!imya) throw o.vhod('у источника нет имени (name).');
    const p = tablica.poyas_iz_stroki(g(s, 'zone'));
    const ne_znaet = p === null && (g(s, 'zone_unknown') === true || E.NE_ZNAYU.search(pyStr(T(g(s, 'zone')) ? s.zone : '')) !== null);
    pset(ist, imya, D([['name', imya], ['poyas', p], ['zone', ne_znaet ? null : g(s, 'zone')], ['zone_unknown', ne_znaet],
      ['naive', T(g(s, 'naive'))], ['offset_min', fl(o.chislo(g(s, 'offset_min')) || 0.0)],
      ['covers_from', g(s, 'covers_from')], ['covers_to', g(s, 'covers_to')], ['entered_later', T(g(s, 'entered_later'))]]));
  }
  if (!o.keys(ist).length) {
    throw o.vhod('нужен список источников (sources): имя, пояс (zone), без пояса ли (naive), замеренное '
      + 'смещение (offset_min), покрытие (covers_from, covers_to).');
  }
  const okno = o.chislo(g(d, 'search_window_min'));
  if (!okno || okno <= 0) {
    throw o.vhod('нужно окно поиска связи в минутах (search_window_min): насколько близко по времени события '
      + 'считаются связанными.');
  }
  const zametki = [];
  let proveren = false, ostatok = null;
  const a = g(d, 'anchor');
  if (T(a)) {
    for (const k of ['source_a', 'source_b']) {
      const x = o.G(a, k);
      if (typeof x !== 'string' || !own(ist, x)) throw o.vhod(pct('опорное событие: источника «%s» нет в sources.', [x]));
    }
    const ta = _vremya_istochnika(g(a, 'time_a'), ist[a.source_a], 'anchor.time_a');
    const tb = _vremya_istochnika(g(a, 'time_b'), ist[a.source_b], 'anchor.time_b');
    if (ta === null || tb === null) {
      zametki.push(pct('Опорное событие — через источник без пояса («%s»): часы не сверены.', [ta === null ? a.source_a : a.source_b]));
    } else {
      ostatok = Math.abs(ta.sub(tb).total_seconds()) / 60.0;
      proveren = ostatok < okno / 2.0;
    }
    if (ostatok !== null && !proveren && ostatok >= 50 && Math.abs(ostatok / 60 - pyRound(ostatok / 60)) < 0.1) {
      zametki.push(pct('Расхождение около %d ч — похоже на неверный пояс источника; это находка для ИТ.', [pyRound(ostatok / 60)]));
    }
  } else {
    zametki.push('Опорного события, видимого в двух источниках, нет — часы не проверены.');
  }
  const pokrytie = [];
  const ev = g(d, 'event_window') || D([]);
  if (T(o.G(ev, 'from')) && T(g(ev, 'to'))) {
    const e_ot = o.vremya(ev.from, 'event_window.from'), e_do = o.vremya(ev.to, 'event_window.to');
    for (const s of o.values(ist)) {
      if (T(s.covers_from) && T(s.covers_to)) {
        const ot = _vremya_istochnika(s.covers_from, s, 'covers_from');
        const do_ = _vremya_istochnika(s.covers_to, s, 'covers_to');
        if (ot === null || do_ === null) {
          pokrytie.push(D([['source', s.name], ['covers', null]]));
          continue;
        }
        const pokr = +ot <= +e_ot && +do_ >= +e_do;
        pokrytie.push(D([['source', s.name], ['from', o.iso(ot)], ['to', o.iso(do_)], ['covers', pokr]]));
        if (!pokr) zametki.push(pct('Источник «%s» не покрывает окно события — соседние данные о событии не говорят.', [s.name]));
      } else {
        pokrytie.push(D([['source', s.name], ['covers', null]]));
        zametki.push(pct('У источника «%s» не указано покрытие — свежесть не проверена.', [s.name]));
      }
    }
  } else {
    zametki.push('Окно события (event_window) не задано — покрытие источников не проверено.');
  }
  const zakazy = (g(d, 'orders') || []).map((z) => D([['order', o.G(z, 'order')],
    ['label', T(g(z, 'data_join')) ? 'связь данных' : 'по тексту акта, не связь данных'], ['source_ref', g(z, 'source_ref')]]));
  for (const s of o.values(ist)) {
    if (s.zone_unknown) {
      zametki.push(pct('Пояс источника «%s» не известен (человек не знает): источник без пояса, связь по времени '
        + 'с ним не строится — так и записано в 8D.', [s.name]));
    }
    if (s.entered_later) zametki.push(pct('Записи «%s» вносятся позже события: берётся время события, а не время внесения.', [s.name]));
  }
  pset(c, 'timeline', D([['verified', proveren], ['residual_min', fl(ostatok)], ['window_min', fl(okno)], ['zone', String(poyas)],
    ['day_start', g(d, 'day_start')], ['night_shift_rule', g(d, 'night_shift_rule')],
    ['sources', o.values(ist)], ['anchor', a], ['coverage', pokrytie], ['orders', zakazy], ['notes', zametki]]));
  for (const s of c.timeline.sources) s.poyas = s.poyas ? String(s.poyas) : null;
  const stroki = [['шкала: пояс', String(poyas)],
    ['шкала: остаток расхождения часов, мин', ostatok !== null ? o.ch(ostatok, 1) : 'не измерен'],
    ['шкала: окно поиска связи, мин', o.ch(okno)],
    ['шкала: проверена', proveren ? 'да' : 'нет — связь по времени не строится']];
  C.zapisat(akt.ncr_ref, 'шкала', stroki, null, proveren ? null : 'часы не сопоставлены: связь по времени не строится');
  pset(I(c, 'done'), 'timeline', o.iso(o.seychas()));
  sohranit(c);
  shag(akt, 4);
  A.sohranit(akt);
  const t = [];
  if (proveren) {
    t.push(pct('Часы сверены по событию «%s»: остаток %s мин при окне %s мин — связь по времени разрешена.', [
      g(a, 'event'), o.ch(ostatok, 1), o.ch(okno)]));
  } else {
    t.push(pct('Часы НЕ сверены%s: связь по времени (ремонты, датчики) не строится. Держится без часов: '
      + 'группировка по партии, станку, оператору, смене из выгрузки.', [ostatok !== null
      ? pct(' (остаток %s мин при окне %s мин)', [o.ch(ostatok, 1), o.ch(okno)]) : '']));
  }
  for (const z of zametki) t.push('- ' + z);
  t.push(pct('\nДальше — контрольная карта по характеристике: %s.', [o.kom('capa spc', akt.ncr_ref, '<выгрузка ОТК>')]));
  return [0, 'OK', o.rabota(t.join('\n'))];
}

Object.assign(E, { timeline });

// ---------------------------------------------------------------- выгрузка ОТК

/** Строки выгрузки ОТК: значение, время, признаки; столбец значения — по --column или единственный числовой. */
function vygruzka(akt, c, put, op) {
  const t = tablica.chitat(put, opg(op, 'sheet'));
  let kol;
  if (T(opg(op, 'column'))) {
    kol = t.kolonka_po_imeni(op.column);
    if (!kol) throw o.vhod(pct('столбца «%s» в «%s» нет. Столбцы: %s.', [op.column, put, t.zagolovki.join(', ')]));
  } else {
    const znaem = new Set(E.NE_STOLBCY.map((x) => t.kolonka(x)));
    const porog = Math.max(1, Math.floor(t.stroki.length / 2));
    const chisl = t.zagolovki.filter((z) => !znaem.has(z) && z
      && t.stroki.filter((s) => Z.chteniya(g(s, z)).length).length >= porog);
    if (chisl.length !== 1) {
      throw o.vhod(pct('не понял, в каком столбце значение характеристики: %s. Укажи --column "<имя столбца>"; '
        + 'столбцы: %s.', [chisl.length ? 'числовых столбцов несколько' : 'числового столбца нет', t.zagolovki.join(', ')]));
    }
    kol = chisl[0];
  }
  let zona_slova = '';
  let poyas = tablica.poyas_iz_stroki(opg(op, 'zone'));
  if (poyas === null) {
    poyas = poyas_akta(akt);
    zona_slova = pct('пояс выгрузки не задан — время без пояса читается в поясе площадки из акта (%s)', [String(poyas)]);
  }
  const k = D(['vremya', 'partiya', 'smena', 'operator', 'stanok', 'posle_smeny', 'rezultat'].map((x) => [x, t.kolonka(x)]));
  let stroki = [];
  t.stroki.forEach((s, i0) => {
    const i = i0 + 2;
    const x = t.chislo(s, kol, i);
    if (x === null) return;
    const vr = k.vremya && T(g(s, k.vremya)) ? tablica.vremya_yacheyki(g(s, k.vremya), poyas) : null;
    const z = { x, vremya: vr, stroka: i };
    for (const p of o.keys(k)) if (p !== 'vremya') z[p] = k[p] ? str.strip(g(s, k[p], '')) : '';
    stroki.push(z);
  });
  if (!stroki.length) throw o.vhod(pct('в столбце «%s» нет чисел.', [kol]));
  if (stroki.every((s) => T(s.vremya))) stroki = sorted(stroki, (s) => s.vremya);
  const sejchas = o.seychas();
  const budushchee = stroki.filter((s) => T(s.vremya) && +s.vremya > +sejchas);
  const vremena = stroki.filter((s) => T(s.vremya)).map((s) => s.vremya);
  const svezh = D([['file', put], ['column', kol], ['mtime', A.mtime(put)],
    ['from', vremena.length ? o.iso(o.minKey(vremena)) : null], ['to', vremena.length ? o.iso(o.maxKey(vremena)) : null],
    ['rows', stroki.length], ['untrusted', budushchee.length > 0], ['zone_note', zona_slova]]);
  if (budushchee.length) pset(svezh, 'untrusted_latest', o.iso(o.maxKey(budushchee.map((s) => s.vremya))));
  return [stroki, svezh, k];
}

function svezh_stroka(sv) {
  if (T(g(sv, 'untrusted'))) {
    return pct('ИСТОЧНИК НЕ ДОВЕРЕН: в «%s» есть время из будущего (последнее %s) — часы источника впереди или данные '
      + 'заведены неверно; возраст не указывается.', [I(sv, 'file'), I(sv, 'untrusted_latest')]);
  }
  return pct('выгрузка «%s», столбец «%s»: %d строк, данные с %s по %s, файл изменён %s%s', [I(sv, 'file'), I(sv, 'column'),
    I(sv, 'rows'), o.kratko(I(sv, 'from')), o.kratko(I(sv, 'to')), o.srez(I(sv, 'mtime'), 0, 16).split('T').join(' '),
    T(g(sv, 'zone_note')) ? '; ' + sv.zone_note : '']);
}

/** Границы допуска из измерения акта: по имени столбца, иначе первое измерение с границами. */
function granicy(akt, kolonka) {
  const izm = (g(akt, 'measurements') || []).filter((m) => g(m, 'lower') !== null || g(m, 'upper') !== null);
  for (const m of izm) {
    const n = tablica.norm(I(m, 'characteristic'));
    if (n && tablica.norm(kolonka).includes(n)) return m;
  }
  return izm.length ? izm[0] : null;
}

/** int(s) Python для числа из командной строки. */
function intPy(s) {
  if (/^\s*[+-]?\d+(?:_\d+)*\s*$/.test(s)) return Number(s.trim().split('_').join(''));
  throw new PyError('ValueError', pct("invalid literal for int() with base 10: %r", [s]));
}

Object.assign(E, { vygruzka, svezh_stroka, granicy, intPy });

// ---------------------------------------------------------------- capa spc

function spc_cmd(argv) {
  const [poz, op] = opcii(argv);
  const [akt, c] = nachat(poz, 2, 'capa spc <акт> <выгрузка ОТК> [--column "<столбец>"] [--subgroup n] [--zone +05:00]');
  const ref = akt.ncr_ref;
  if (T(g(akt, 'is_subjective')) || !T(g(akt, 'measurements'))) {
    const prichina = T(g(akt, 'is_subjective')) ? 'находка на глаз — измеренной характеристики нет' : 'в акте нет измерений';
    C.zapisat(ref, 'карта', [], null, prichina);
    pset(c, 'spc', D([['ne_zapushchena', prichina]]));
    pset(I(c, 'done'), 'spc', o.iso(o.seychas()));
    sohranit(c);
    return [0, 'OK', o.rabota(pct('Контрольная карта не строится: %s. Это записано в «не смогли запустить». Дальше: %s.', [
      prichina, o.kom('capa cluster', ref, '<выгрузка ОТК>')]))];
  }
  const [stroki, sv, k] = vygruzka(akt, c, poz[1], op);
  const n = intPy(opg(op, 'subgroup') || '1');
  if (n !== 1 && !Object.prototype.hasOwnProperty.call(spc.KONSTANTY, n)) {
    throw o.vhod('--subgroup — от 2 до 10 (или не задавать: одно измерение на деталь).');
  }
  let baza, issl, osnova_slova;
  if (T(opg(op, 'base-lots')) || T(opg(op, 'study-lots'))) {
    const nabor = (x) => new Set((x || '').split(',').filter((y) => str.strip(y)).map(tablica.norm));
    const bl = nabor(opg(op, 'base-lots')), sl = nabor(opg(op, 'study-lots'));
    baza = stroki.filter((s) => bl.has(tablica.norm(s.partiya)));
    issl = stroki.filter((s) => sl.has(tablica.norm(s.partiya)));
    osnova_slova = pct('база — партии %s; исследуемые — партии %s', [opg(op, 'base-lots'), opg(op, 'study-lots')]);
  } else if (T(g(akt, 'lot_number')) && k.partiya) {
    const lot = tablica.norm(akt.lot_number);
    issl = stroki.filter((s) => tablica.norm(s.partiya) === lot);
    if (!issl.length) throw o.vhod(pct('в выгрузке нет строк партии %s. Задай --study-lots и --base-lots.', [akt.lot_number]));
    const pervaya = stroki.indexOf(issl[0]);
    baza = stroki.slice(0, pervaya).filter((s) => tablica.norm(s.partiya) !== lot);
    osnova_slova = pct('база — партии до %s (%s); исследуемая — партия %s', [akt.lot_number,
      sortedSet(baza.map((s) => s.partiya)).join(', ') || '—', akt.lot_number]);
  } else {
    throw o.vhod('в акте нет партии или в выгрузке нет столбца партии — задай --base-lots и --study-lots (через запятую).');
  }
  const rez = spc.karta(baza.map((s) => s.x), issl.map((s) => s.x), n);
  const m = granicy(akt, sv.column);
  if (own(rez, 'ne_zapushchena')) {
    C.zapisat(ref, 'карта', [['карта: основа', osnova_slova]], svezh_stroka(sv), rez.ne_zapushchena);
    pset(c, 'spc', spc.v_zapis(rez));
    pset(I(c, 'done'), 'spc', o.iso(o.seychas()));
    sohranit(c);
    return [0, 'OK', o.rabota(pct('Карта не построена: %s. Записано в «не смогли запустить». Дальше: %s.', [
      rez.ne_zapushchena, o.kom('capa cluster', ref, poz[1])]))];
  }
  const z = spc.znakov(...baza.slice(0, 50).map((s) => s.x));
  const smeshchenie = n === 1 ? baza.length : spc.podgruppy(baza.map((s) => s.x), n).length;
  const pravila = spc.PRAVILA.map((p) => {
    const tochki = rez.nelson[p];
    return tochki.length ? pct('правило %d (%s): сработало с точки %d, точек %d', [p, spc.OPISANIE[p], tochki[0] + smeshchenie,
      tochki.length]) : pct('правило %d: нет', [p]);
  });
  const rh = rez.razmahi_za_predelom;
  const stroki_ch = [
    ['карта: средняя линия (CL)', o.ch_tochno(rez.cl, z)],
    ['карта: верхний предел (UCL)', o.ch_tochno(rez.ucl, z)],
    ['карта: нижний предел (LCL)', o.ch_tochno(rez.lcl, z)],
    ['карта: основа', pct('%s, n = %d; база %d точек%s; исследуемых %d точек; %s', [rez.karta, n, rez.tochek,
      rez.predvaritelnye ? ' — предварительные пределы (меньше 20)' : '', rez.tochek_issl, osnova_slova])],
    ['карта: правила Нельсона', pravila.join('; ')],
    ['карта: σ точки', o.ch_tochno(rez.sigma_tochki, z + 1)],
    ['карта: средняя исследуемых', o.ch_tochno(rez.sred_issl, z)],
    ['карта: сдвиг средней', pct('%s (%s σ)', [o.ch_tochno(rez.sdvig, z), o.ch(rez.sdvig_sigm, 1)])],
    ['карта: наибольшее отклонение от CL', pct('%s (%s σ)', [o.ch_tochno(rez.naibolshee, z), o.ch(rez.naibolshee_sigm, 1)])],
    ['карта: размахи', pct('UCL %s; за пределом: %s', [o.ch_tochno(rez.r_ucl, z), rh.length ? rh.map((x) => String(x + smeshchenie)).join(', ') : 'нет'])],
  ];
  if (m) {
    const vne_ = (s) => (g(m, 'lower') !== null && s.x < N(m.lower)) || (g(m, 'upper') !== null && s.x > N(m.upper));
    const vne = issl.filter(vne_), vne_b = baza.filter(vne_);
    stroki_ch.push(['допуск (не предел карты)', pct('%s…%s %s — %s', [o.ch(g(m, 'lower')), o.ch(g(m, 'upper')), I(m, 'uom'),
      g(m, 'tolerance') || ''])]);
    stroki_ch.push(['вне допуска', pct('в исследуемых %d из %d, в базе %d из %d', [vne.length, issl.length, vne_b.length, baza.length])]);
  } else {
    stroki_ch.push(['допуск (не предел карты)', 'границ допуска в акте нет']);
  }
  C.zapisat(ref, 'карта', stroki_ch, svezh_stroka(sv));
  const zap = spc.v_zapis(rez);
  pdel(zap, 'ryad');
  pset(zap, 'pravila', pravila);
  pset(c, 'spc', zap);
  pset(I(c, 'done'), 'spc', o.iso(o.seychas()));
  sohranit(c);
  shag(akt, 5);
  A.sohranit(akt);
  const t = [pct('Карта посчитана, пять строк — в таблице чисел (%s):', [o.otn(C.put(ref))])];
  for (const s of stroki_ch.slice(0, 5)) t.push(pct('- %s: %s', s));
  if (T(g(sv, 'untrusted'))) t.unshift(svezh_stroka(sv));
  t.push('Пределы карты — не допуск чертежа: это разные вещи, печатай обе строки с их словами.');
  t.push(pct('\nДальше — группировка отказов: %s.', [o.kom('capa cluster', ref, poz[1])]));
  return [0, 'OK', o.rabota(t.join('\n'))];
}

Object.assign(E, { spc_cmd });

// ---------------------------------------------------------------- capa cluster

/** Номер смены по времени и границе суток «07:00» (три смены). */
function _smena_po_vremeni(vr, nachalo, smen = 3) {
  const [h, mnt] = nachalo.split(':').map(intPy);
  let ot = vr.replace({ hour: h, minute: mnt, second: 0, microsecond: 0 });
  if (+vr < +ot) ot = ot.sub(new dt.PyTimedelta({ days: 1 }));
  const dlit = 24.0 / smen;
  return String(Math.trunc(Math.floor(Math.floor(vr.sub(ot).total_seconds() / 3600) / dlit)) + 1);
}

const ch_p = (p) => (N(p) < 0.0001 ? '< 0,0001' : o.ch(p, 4));

const RX_IMYA = re.compile(String.raw`[А-ЯЁ][а-яё]{2,}(?:\s+[А-ЯЁ]\.?\s*(?:[А-ЯЁ]\.?)?)?`);
const pohozhe_na_imya = (s) => !!RX_IMYA.fullmatch(str.strip(s || ''));

function cluster(argv) {
  const [poz, op] = opcii(argv);
  const [akt, c] = nachat(poz, 2, 'capa cluster <акт> <выгрузка ОТК> [--column "<столбец>"] [--zone +05:00]');
  const ref = akt.ncr_ref;
  const [stroki, sv, k] = vygruzka(akt, c, poz[1], op);
  let otkaz, kak;
  if (k.rezultat) {
    otkaz = (s) => !!E.OTKAZ_SLOVA.match(s.rezultat);
    kak = pct('по столбцу «%s»', [k.rezultat]);
  } else {
    const m = granicy(akt, sv.column);
    if (!m) {
      throw o.vhod('чем отличить отказ: в выгрузке нет столбца результата, а в акте нет границ допуска '
        + '(lower, upper). Поправь находку (ncr new --popravka) или выгрузку.');
    }
    otkaz = (s) => (g(m, 'lower') !== null && s.x < N(m.lower)) || (g(m, 'upper') !== null && s.x > N(m.upper));
    kak = pct('вне допуска %s…%s', [o.ch(g(m, 'lower')), o.ch(g(m, 'upper'))]);
  }
  const tl = g(c, 'timeline') || D([]);
  const imena = [];
  const kody = new Map();
  const kod_operatora = (s) => {
    const x = s.operator;
    if (!x) return null;
    if (pohozhe_na_imya(x) && !imena.includes(x)) imena.push(x);
    if (!kody.has(x)) kody.set(x, pct('оператор %d', [kody.size + 1]));
    return kody.get(x);
  };
  const priznaki = [['партия', (s) => s.partiya || null, !!k.partiya, 'нет столбца партии'],
    ['станок', (s) => s.stanok || null, !!k.stanok, 'нет столбца станка'],
    ['оператор', kod_operatora, !!k.operator, 'нет столбца оператора']];
  if (k.smena) priznaki.push(['смена', (s) => s.smena || null, true, '']);
  else if (T(g(tl, 'day_start')) && stroki.every((s) => T(s.vremya))) {
    priznaki.push(['смена', (s) => _smena_po_vremeni(s.vremya, tl.day_start), true, '']);
  } else {
    priznaki.push(['смена', null, false, 'нет столбца смены, а граница суток не задана (capa timeline, day_start)']);
  }
  priznaki.push(['после смены инструмента', (s) => klaster.korzina(s.posle_smeny), !!k.posle_smeny,
    'нет столбца счётчика после смены инструмента']);
  const itogi = D([]), ne_zap = [], chistye = [], stroki_ch = [];
  for (const [imya, fn, est_, pochemu] of priznaki) {
    if (!est_) {
      ne_zap.push(pct('%s: %s', [imya, pochemu]));
      continue;
    }
    const r = klaster.po_priznaku(stroki, fn, otkaz);
    pset(itogi, imya, r);
    for (const gr of r.gruppy) {
      stroki_ch.push([imya === 'оператор' ? gr.gruppa : pct('%s %s', [imya, gr.gruppa]), pct('отказов %d из %d (%s %%), выпуск %d из %d (%s %%), '
        + 'подъём %s, p = %s — %s', [gr.f, r.F, o.ch(N(gr.dolya_otkazov || 0) * 100, 1), gr.n, r.N, o.ch(N(gr.dolya_vypuska || 0) * 100, 1),
        o.ch(gr.podem, 2), ch_p(gr.p), gr.verdikt])]);
    }
    if (!r.skoplenie.length) {
      chistye.push(r.F >= klaster.MIN_F ? pct('%s: скопления нет', [imya]) : pct('%s: мало случаев (%d отказов), не закономерность', [imya, r.F]));
    }
  }
  const F = stroki.filter(otkaz).length;
  const otk_vr = stroki.filter((s) => otkaz(s) && T(s.vremya)).map((s) => s.vremya);
  const pervyy = otk_vr.length ? o.minKey(otk_vr) : null;
  stroki_ch.unshift(['отказы всего', pct('%d из %d (%s)', [F, stroki.length, kak])]);
  C.zapisat(ref, 'группировка', stroki_ch, svezh_stroka(sv), ne_zap.length ? ne_zap.join('; ') : null, chistye);
  pset(c, 'cluster', D([['itogi', itogi], ['F', F], ['N', stroki.length], ['kak', kak],
    ['first_failure_at', pervyy ? o.iso(pervyy) : null],
    ['lot_clustering_observed', own(itogi, 'партия') ? itogi['партия'].skoplenie.length > 0 : null]]));
  pset(c, 'operator_names', sortedSet((g(c, 'operator_names') || []).concat(imena)));
  pset(I(c, 'done'), 'cluster', o.iso(o.seychas()));
  sohranit(c);
  shag(akt, 5);
  A.sohranit(akt);
  const t = [pct('Группировка посчитана: отказов %d из %d (%s).', [F, stroki.length, kak])];
  for (const imya of o.keys(itogi)) {
    const r = itogi[imya];
    if (r.skoplenie.length) {
      for (const gr of r.gruppy) {
        if (gr.verdikt === 'скопление') {
          t.push(pct('- Скопление: %s %s — отказов %d из %d, а выпуска %s %%; p = %s.', [imya, gr.gruppa, gr.f, r.F,
            o.ch(N(gr.dolya_vypuska) * 100, 1), ch_p(gr.p)]));
        }
      }
    }
  }
  for (const x of chistye) t.push('- Чисто: ' + x);
  for (const x of ne_zap) t.push('- Не смогли запустить: ' + x);
  t.push('Скопление называй только с долей выпуска рядом. Оператор — кодом, фамилии в выводы не идут.');
  t.push(pct('\nДальше — связь с ремонтами станка: %s (нет выгрузки ремонтов — слово «нет»).', [
    o.kom('capa maint', ref, '<выгрузка ремонтов|нет>')]));
  return [0, 'OK', o.rabota(t.join('\n'))];
}

Object.assign(E, { _smena_po_vremeni, ch_p, pohozhe_na_imya, cluster });

// ---------------------------------------------------------------- capa maint

function maint(argv) {
  const [poz, op] = opcii(argv);
  const [akt, c] = nachat(poz, 2, 'capa maint <акт> <выгрузка ремонтов|нет> [--window-days 7]');
  const ref = akt.ncr_ref;
  const tl = g(c, 'timeline');
  const dalshe = pct('\nДальше — твоя работа: цепочки причин. Образец: %s. Затем: %s.', [o.kom('example candidates'),
    o.kom('capa candidates', ref, '-')]);
  const ist_rem = (g(tl || D([]), 'sources') || []).find((s) => str.lower(I(s, 'name')).includes('ремонт')) || null;
  if (!T(tl) || !T(g(tl, 'verified')) || T(g(ist_rem || D([]), 'zone_unknown'))) {
    const prichina = T(g(ist_rem || D([]), 'zone_unknown')) ? 'пояс ремонтов не известен — время ремонтов не сопоставить с отказами'
      : T(tl) ? 'часы не сверены (capa timeline)' : 'шкала не строилась (capa timeline)';
    C.zapisat(ref, 'ремонты', [], null, 'связь с ремонтом: ' + prichina);
    pset(c, 'maint', D([['ne_zapushchena', prichina]]));
    pset(I(c, 'done'), 'maint', o.iso(o.seychas()));
    sohranit(c);
    return [0, 'OK', o.rabota(pct('Связь с ремонтом не считается: %s. Записано в «не смогли запустить».%s', [prichina, dalshe]))];
  }
  if (['нет', '-', 'no'].includes(str.lower(str.strip(poz[1])))) {
    C.zapisat(ref, 'ремонты', [], null, 'выгрузки ремонтов нет');
    pset(c, 'maint', D([['ne_zapushchena', 'выгрузки ремонтов нет']]));
    pset(I(c, 'done'), 'maint', o.iso(o.seychas()));
    sohranit(c);
    return [0, 'OK', o.rabota(pct('Выгрузки ремонтов нет — так и записано: «не смогли запустить», а не «ремонтов '
      + 'не было».%s', [dalshe]))];
  }
  let perv = g(g(c, 'cluster') || D([]), 'first_failure_at');
  if (!T(perv)) throw o.vhod(pct('нет времени первого отказа — сначала %s.', [o.kom('capa cluster', ref, '<выгрузка ОТК>')]));
  perv = dt.PyDateTime.fromisoformat(perv);
  let w = o.chislo(opg(op, 'window-days'));
  let pometka = '';
  if (!w) {
    w = 7.0;
    pometka = 'окно 7 суток — по умолчанию модуля, профиль предприятия окна не задал';
  }
  const ist = I(tl, 'sources').find((s) => str.lower(I(s, 'name')).includes('ремонт')) || null;
  let poyas = ist ? tablica.poyas_iz_stroki(g(ist, 'zone')) : null;
  if (poyas === null) {
    poyas = poyas_akta(akt);
    pometka += (pometka ? '; ' : '') + 'пояс ремонтов не задан в шкале — взят пояс площадки из акта';
  }
  const t_ = tablica.chitat(poz[1]);
  const kv = t_.kolonka('vremya'), ks = t_.kolonka('stanok'), ko = t_.kolonka('opisanie');
  if (!kv) throw o.vhod(pct('в выгрузке ремонтов нет столбца времени события. Столбцы: %s.', [t_.zagolovki.join(', ')]));
  const stanok = g(akt, 'machine');
  const ot = perv.sub(new dt.PyTimedelta({ days: w }));
  const vyb = [];
  t_.stroki.forEach((s, i0) => {
    const i = i0 + 2;
    let vr = tablica.vremya_yacheyki(g(s, kv), poyas);
    if (vr === null) return;
    if (ist && T(g(ist, 'offset_min'))) vr = vr.sub(new dt.PyTimedelta({ minutes: N(ist.offset_min) }));
    if (T(stanok) && ks && tablica.norm(g(s, ks)) !== tablica.norm(stanok)) return;
    if (+ot <= +vr && +vr <= +perv) {
      vyb.push(D([['vremya', o.iso(vr)], ['stanok', ks ? g(s, ks, '') : ''], ['opisanie', ko ? g(s, ko, '') : ''],
        ['istochnik', pct('%s, строка %d', [poz[1], i])]]));
    }
  });
  const zapros = pct('станок %s, с %s по %s', [stanok || 'любой (в акте станка нет)', o.kratko(ot), o.kratko(perv)]);
  const stroki_ch = [['ремонты: окно', zapros + (pometka ? ' — ' + pometka : '')]];
  for (const x of vyb) {
    const do_otkaza = perv.sub(dt.PyDateTime.fromisoformat(x.vremya)).total_seconds() / 3600;
    stroki_ch.push([pct('ремонт %s', [o.kratko(x.vremya)]), pct('%s; за %s ч до первого отказа; %s', [x.opisanie,
      o.ch(do_otkaza, 1), x.istochnik])]);
  }
  C.zapisat(ref, 'ремонты', stroki_ch, null, null, vyb.length ? [] : [pct('ремонтов в окне нет (%s)', [zapros])]);
  pset(c, 'maint', D([['okno', zapros], ['remonty', vyb], ['pometka', pometka]]));
  pset(I(c, 'done'), 'maint', o.iso(o.seychas()));
  sohranit(c);
  const t = [pct('Ремонты в окне (%s): %s.', [zapros, vyb.map((x) => pct('%s — %s', [o.kratko(x.vremya), x.opisanie])).join('; ') || 'нет'])];
  if (pometka) t.push('- ' + pometka);
  return [0, 'OK', o.rabota(t.join('\n') + dalshe)];
}

Object.assign(E, { maint });

// ---------------------------------------------------------------- capa candidates

const RX_KAND = re.compile(String.raw`^#+\s*Кандидат\s+(\d+)\s*[—:-]?\s*(.*)$`);
const RX_DESHEVAYA = re.compile(String.raw`^Самая дешёвая различающая проверка\s*:\s*(.*)$`, re.I);
const RX_POLE = re.compile(String.raw`^(Ранг|Материал поставщика|Звено\s+\d+|За|Против|Подтвердит|Опровергнет)\s*:\s*(.*)$`);
const RX_CELOE = /^\s*[+-]?\d+(?:_\d+)*\s*$/;

function razobrat_kandidatov(tekst) {
  const kand = [];
  let tek = null, zven = null, deshevaya = null;
  const stroki = tekst.split('\r\n').join('\n').split('\n');
  for (let i = 0; i < stroki.length; i++) {
    const n = i + 1;
    const st = str.strip(stroki[i]);
    let m = RX_KAND.match(st);
    if (m) {
      tek = D([['n', Number(m.group(1))], ['title', str.strip(m.group(2))], ['rank', null], ['material', false], ['links', []],
        ['confirm', ''], ['kill', ''], ['line', n]]);
      kand.push(tek);
      zven = null;
      continue;
    }
    m = RX_DESHEVAYA.match(st);
    if (m) {
      deshevaya = str.strip(m.group(1));
      tek = null;
      continue;
    }
    if (tek === null) continue;
    m = RX_POLE.match(st);
    if (!m) continue;
    const kl = m.group(1), zn = str.strip(m.group(2));
    if (kl === 'Ранг') {
      if (!RX_CELOE.test(zn)) throw o.vhod(pct('строка %d: ранг — целое число, а не «%s».', [n, zn]));
      tek.rank = Number(zn.trim().split('_').join(''));
    } else if (kl === 'Материал поставщика') {
      tek.material = str.lower(zn).startsWith('да');
    } else if (kl.startsWith('Звено')) {
      zven = D([['n', Number(str.split(kl)[1])], ['text', zn], ['for', null], ['against', null]]);
      tek.links.push(zven);
    } else if (kl === 'За' || kl === 'Против') {
      if (zven === null) throw o.vhod(pct('строка %d: «%s:» до первого «Звено N:» — доводы ставятся к звену.', [n, kl]));
      zven[kl === 'За' ? 'for' : 'against'] = zn;
    } else if (kl === 'Подтвердит') {
      tek.confirm = zn;
    } else {
      tek.kill = zn;
    }
  }
  return [kand, deshevaya];
}

E.PUSTO = re.compile(String.raw`^\s*(?:—|-|нет|пусто)?\s*$`, re.I);
const RX_ISTOCHNIK = re.compile(String.raw`источник|\(.+\)|\.csv|\.xlsx|\.md|строка \d|таблица чисел|УПД|акт`, re.I);
const _s_istochnikom = (s) => RX_ISTOCHNIK.search(s) !== null;

const RX_SKOBKI = re.compile(String.raw`\((?:[^()]*)\)`);
const RX_SLUZHEBNOE = re.compile(String.raw`(?im)^\s*(?:#+\s*Кандидат\s+\d+|Ранг\s*:.*|Звено\s+\d+\s*:)`);
const RX_RAZLICHAET = re.compile(String.raw`(?i)различает кандидат\w*[^\n]*`);
const RX_CIFRY = re.compile(String.raw`\d+`);

function candidates(argv) {
  const [akt, c] = nachat(argv, 2, 'capa candidates <акт> -');
  const ref = akt.ncr_ref;
  const tekst = o.chitat_tekst_vhoda(argv[1], 'вход кандидатов', o.kom('capa candidates', ref, '-'));
  if (tekst === null) {
    throw o.vhod(pct('файла «%s» нет. Передай кандидатов стандартным вводом: %s. Образец: %s.', [argv[1],
      o.kak_vvod(o.kom('capa candidates', ref, '-'), o.METKA, 'текст по форме'), o.kom('example candidates')]));
  }
  const [kand, deshevaya] = razobrat_kandidatov(tekst);
  const oshibki = [], slabye = [];
  if (!kand.length) {
    throw o.vhod(pct('кандидатов нет: каждый начинается строкой «## Кандидат N — название». Образец: %s.', [o.kom('example candidates')]));
  }
  const nomera = kand.map((k) => k.n);
  for (const k of kand) {
    if (k.rank === null || k.rank < 1) oshibki.push(pct('кандидат %d: нет строки «Ранг: N»', [k.n]));
    if (!k.links.length) oshibki.push(pct('кандидат %d: нет звеньев — причина пишется цепочкой «Звено 1: …», «Звено 2: …»', [k.n]));
    for (const z of k.links) {
      for (const [chto, slovo] of [['for', 'За'], ['against', 'Против']]) {
        if (z[chto] === null) oshibki.push(pct('кандидат %d, звено %d: нет строки «%s:»', [k.n, z.n, slovo]));
      }
      if (z.for !== null && E.PUSTO.match(z.for)) {
        slabye.push(pct('кандидат %d, звено %d «%s» — слабое место цепочки: доводов «за» нет', [k.n, z.n, z.text]));
      } else if (z.for && !_s_istochnikom(z.for)) {
        oshibki.push(pct('кандидат %d, звено %d: довод «за» без источника — допиши (источник: файл, строка или '
          + 'таблица чисел)', [k.n, z.n]));
      }
      if (z.against && !E.PUSTO.match(z.against) && !str.lower(z.against).includes('не найден') && !_s_istochnikom(z.against)) {
        oshibki.push(pct('кандидат %d, звено %d: довод «против» без источника', [k.n, z.n]));
      }
    }
    if (E.PUSTO.match(k.confirm) || E.PUSTO.match(k.kill)) {
      oshibki.push(pct('кандидат %d: нужны две отдельные строки — «Подтвердит:» и «Опровергнет:»', [k.n]));
    } else if (tablica.norm(k.confirm) === tablica.norm(k.kill)) {
      oshibki.push(pct('кандидат %d: «Подтвердит» и «Опровергнет» — одна и та же проверка', [k.n]));
    }
  }
  if (!deshevaya) {
    oshibki.push('нет последней строки «Самая дешёвая различающая проверка: … — различает кандидатов N и M»');
  } else if (kand.length > 1) {
    const chasti = deshevaya.split('различает');
    const nazv = new Set(RX_CIFRY.findall(chasti[chasti.length - 1]).map(Number).filter((x) => nomera.includes(x)));
    if (nazv.size < 2) {
      oshibki.push('в «Самой дешёвой различающей проверке» назови кандидатов, которых она различает: '
        + '«— различает кандидатов 1 и 2»');
    }
  }
  const t_ch = C.zagruzit(ref);
  const vse = C.dopustimye(t_ch, akt);
  let bez = RX_SKOBKI.sub(' ', tekst);
  bez = RX_SLUZHEBNOE.sub(' ', bez);
  bez = RX_RAZLICHAET.sub(' ', bez);
  const chuzhie = [];
  for (const [s, x] of C.chisla_v_tekste(bez)) {
    if (!s.includes('.') && !s.includes(',') && x <= 10) continue;
    if (!C.est(s, x, vse)) chuzhie.push(s);
  }
  if (chuzhie.length) {
    oshibki.push(pct('числа не из таблицы чисел: %s. Числа в выводах — только из %s (или убери число)', [
      sortedSet(chuzhie).join(', '), o.otn(C.put(ref))]));
  }
  for (const imya of g(c, 'operator_names') || []) {
    if (re.search(String.raw`(?<!\w)` + re.escape(imya) + String.raw`(?!\w)`, tekst)) {
      oshibki.push(pct('фамилия «%s» в выводах: оператор — кодом («оператор 1»), а причина — в системе, не в человеке', [imya]));
    }
  }
  if (!T(g(g(c, 'timeline') || D([]), 'verified')) && E.VREMENNYE.search(tekst)) {
    oshibki.push(pct('вывод со связью по времени («%s»), а часы не сверены — убери его или сначала capa timeline '
      + 'с опорным событием', [E.VREMENNYE.search(tekst).group(0)]));
  }
  for (const s of tekst.split('\n')) {
    if (E.SKOPLENIE.search(s) && !str.lower(s).includes('выпуск')) {
      oshibki.push(pct('скопление без доли выпуска рядом: «%s» — допиши долю выпуска из таблицы чисел', [o.srez(str.strip(s), 0, 90)]));
    }
  }
  if (oshibki.length) {
    throw o.vhod('кандидаты не приняты:\n' + oshibki.map((x) => '- ' + x).join('\n')
      + pct('\nИсправь %s и выполни команду снова.', [argv[1]]));
  }
  const otsort = sorted(kand, (k) => [k.rank, k.n]);
  const pervye = otsort.filter((k) => k.rank === otsort[0].rank);
  const nichya = pervye.length > 1;
  pset(c, 'candidates', D([['list', otsort], ['tie', nichya], ['cheapest', deshevaya], ['weak', slabye], ['file', argv[1]]]));
  pset(I(c, 'done'), 'candidates', o.iso(o.seychas()));
  sohranit(c);
  shag(akt, 5);
  A.sohranit(akt);
  const t = [pct('Кандидаты приняты: %d. Первый по рангу: %s.', [otsort.length, pervye.map((k) => pct('кандидат %d — %s', [k.n, k.title]))
    .join(' и ') + (nichya ? ' — НИЧЬЯ, это честный ответ' : '')])];
  for (const s of slabye) t.push('- ' + s);
  t.push(pct('\nДальше — 8D: действия D5 (каждое разрывает звено «кандидат.звено»), D7 (системная мера%s). D6 и D8 '
    + 'не заполняй. Образец: %s. Затем: %s.', [g(akt, 'recurrence') === 'recurrence_prior_capa_failed'
    ? '; повтор после 8D — объясни, почему прежняя мера не удержалась' : '', o.kom('example 8d'), o.kom('capa 8d', ref, '-')]));
  return [0, 'OK', o.rabota(t.join('\n'))];
}

Object.assign(E, { razobrat_kandidatov, _s_istochnikom, candidates });

// ---------------------------------------------------------------- capa 8d

const RX_ZVENO = re.compile(String.raw`\s*(\d+)\.(\d+)\s*`);

function _zveno(kand, ssylka) {
  const m = RX_ZVENO.fullmatch(pyStr(T(ssylka) ? ssylka : ''));
  if (!m) return [null, null];
  const k = kand.find((x) => ravno(I(x, 'n'), Number(m.group(1)))) || null;
  if (!k) return [null, null];
  const z = I(k, 'links').find((x) => ravno(I(x, 'n'), Number(m.group(2)))) || null;
  return [k, z];
}

function pustaya_forma(chto) {
  if (chto === 'D6') {
    return ['Что внедрено: ____', 'Когда внедрено: ____', 'Как проверена результативность: ____',
      'Результат проверки: ____', 'Кто проверил: ____'];
  }
  return ['Дата закрытия: ____', 'Кто закрыл (подпись владельца): ____', 'Команда отмечена: ____'];
}

function d8(argv) {
  const [akt, c] = nachat(argv, 2, 'capa 8d <акт> -');
  const ref = akt.ncr_ref;
  if (!T(g(I(c, 'done'), 'candidates'))) throw o.vhod(pct('сначала кандидаты: %s.', [o.kom('capa candidates', ref, '-')]));
  const d = o.chitat_vhod(argv[1], 'вход 8D', o.kom('capa 8d', argv[0], '-'));
  for (const k of ['d6', 'd8', 'D6', 'D8']) {
    if (!o.pusto(o.G(d, k))) {
      throw o.vhod(pct('в файле есть %s. D6 (внедрение и проверка результативности) и D8 (закрытие) пишутся '
        + 'когда их сделают, с подписью человека — оставь их пустыми, программа поставит пустые формы.', [k]));
    }
  }
  const kand = I(I(c, 'candidates'), 'list');
  const d5 = [];
  (g(d, 'd5') || []).forEach((x, i0) => {
    const i = i0 + 1;
    const [kk, z] = _zveno(kand, o.G(x, 'breaks_link'));
    if (o.pusto(g(x, 'action'))) throw o.vhod(pct('действие D5 №%d без текста.', [i]));
    if (!z) {
      throw o.vhod(pct('действие D5 №%d «%s» не разрывает звено (breaks_link «кандидат.звено», например «1.2»). '
        + 'Без звена это изоляция (в d3_extra) или «улучшение, не корректирующее действие» (в '
        + 'improvements).', [i, x.action]));
    }
    d5.push(D([['action', str.strip(x.action)], ['link', pct('%d.%d', [kk.n, z.n])], ['link_text', I(z, 'text')]]));
  });
  if (!d5.length) throw o.vhod('нет ни одного действия D5.');
  const d7 = (g(d, 'd7') || []).filter((x) => !o.pusto(o.G(x, 'action')));
  if (!d7.length) throw o.vhod('D7 пуст: нужна системная мера, чтобы класс проблемы не вернулся.');
  if (g(akt, 'recurrence') === 'recurrence_prior_capa_failed') {
    const prezhnie = unikalnye((g(akt, 'related_records') || []).filter((z) => g(z, 'fix_held') === false).map((z) => g(z, 'capa_ref')));
    const ok = d7.filter((x) => prezhnie.some((p) => ravno(p, g(x, 'prior_capa'))) && !o.pusto(g(x, 'why_not_held')));
    if (!ok.length) {
      throw o.vhod(pct('это повтор после 8D (%s): в D7 нужна мера со ссылкой на прежний 8D (prior_capa) и '
        + 'объяснением, почему прежняя мера не удержалась (why_not_held). Повторить прежнюю меру — '
        + 'самый верный способ получить отказ.', [sorted(prezhnie.filter((x) => T(x))).join(', ')]));
    }
  }
  const blok = chernovik(akt);
  pset(c, 'd1', D([['team', (g(d, 'team') || []).filter((s) => typeof s === 'string' && str.strip(s))]]));
  pset(c, 'd5', d5);
  pset(c, 'd7', d7);
  pset(c, 'improvements', (g(d, 'improvements') || []).filter((s) => typeof s === 'string'));
  pset(c, 'd3_extra', (g(d, 'd3_extra') || []).filter((s) => typeof s === 'string'));
  const eff = effekt(akt, c, g(d, 'losses'));
  pset(c, 'blocked', blok || null);
  pset(c, 'doc', sobrat_8d(akt, c, eff));
  const papka = A.papka_dokumentov(ref);
  const put = ospath.join(papka, blok ? '8D-черновик.md' : '8D.md');
  o.pisat_tekst(put, tekst_8d(akt, c));
  pset(c.done, '8d', o.iso(o.seychas()));
  sohranit(c);
  const lider = kand.filter((k) => ravno(k.rank, kand[0].rank));
  reestr.zapisat_iz_8d(akt, D([
    ['eight_d_step', blok ? 'заблокирован: ' + blok : 'D1–D5 и D7 составлены; D6 и D8 — пустые формы'],
    ['leading_cause', 'Кандидат: ' + lider.map((k) => k.title).join(' / ') + (lider.length > 1 ? ' (ничья)' : '')],
    ['effekt_ref', eff.ref]]));
  shag(akt, 6);
  A.sohranit(akt);
  const t = [];
  if (blok) {
    const vyp = V.slovami(...V.vypustit(V.vosem_d_chernovik(akt, c), pct('8D %s черновик', [ref]), ['html', 'pdf']), 'черновик 8D');
    t.push(pct('8D не выпускается: %s. Кандидаты и приложение — черновиком: %s. Покажи его человеку.', [blok, o.otn(put)]));
    t.push(pct('Скажи человеку: «%s».', [vyp]));
    return [0, 'OK', o.rabota(t.join('\n'))];
  }
  const vyp = V.slovami(...V.vypustit(V.vosem_d(akt, c), pct('8D %s внутренний', [ref]), ['html', 'pdf']), 'внутренний 8D');
  t.push(pct('8D составлен: %s. D6 и D8 — пустые формы. Покажи человеку целиком.', [o.otn(put)]));
  t.push(pct('Скажи человеку: «%s».', [vyp]));
  t.push(pct('Деньги брака для Co-CFO: %s — %s.', [eff.put, eff.slova]));
  if (T(g(lider[0], 'material')) && lider.length === 1) {
    t.push(pct('\nПервый кандидат — материал поставщика, ничьей нет: поставь отметку «вина поставщика». Образец: %s. Затем: %s.', [
      o.kom('example flag'), o.kom('capa flag', ref, '-')]));
  } else {
    if (lider.some((k) => T(g(k, 'material')))) {
      t.push('Материал поставщика — в ничьей за первое место: отметка «вина поставщика» не ставится, пока самая дешёвая '
        + 'проверка не разведёт кандидатов.');
    } else {
      const mat = kand.filter((k) => T(g(k, 'material')));
      if (mat.length) {
        t.push(pct('Скажи человеку одной строкой: «Материал поставщика — кандидат %d (ранг %d), не первый: '
          + 'вину поставщика не объявляем и к закупке не идём. Если самая дешёвая проверка (%s) '
          + 'опровергнет первого кандидата — пересоберём кандидатов, и вопрос о поставщике встанет '
          + 'снова».', [mat[0].n, mat[0].rank, I(c.candidates, 'cheapest')]));
      }
    }
    t.push(pct('\nДальше — пакет для заказчика и разница с внутренним 8D: %s (просьбы убрать что-то — файлом, образец: %s).', [
      o.kom('capa redact', ref), o.kom('example redact')]));
  }
  return [0, 'OK', o.rabota(t.join('\n'))];
}

/** Упрощённая система у предприятия: true / false из общего профиля (rates.vat.usn), не задано — None. */
function usn_predpriyatiya() {
  for (const put of [ospath.join(o.BAZA, '_Моды', 'enterprise', 'profile.json'), ospath.join('.enterprise', 'profile.json')]) {
    if (ospath.isfile(put)) {
      let usn;
      try {
        const d = o.jsonLoads(o.chitatTekst(put));
        usn = o.G(o.G(o.G(d, 'rates') || D([]), 'vat') || D([]), 'usn');
      } catch (e) {
        if (e instanceof PyError || o.oshibkaOs(e)) return null;
        throw e;
      }
      return typeof usn === 'boolean' ? usn : null;
    }
  }
  return null;
}

Object.assign(E, { _zveno, pustaya_forma, d8, usn_predpriyatiya });

/** Деньги брака для Co-CFO: только поле договора, в пакет заказчику не попадает. Сумма — себестоимость, без НДС. */
function effekt(akt, c, poteri) {
  const ref = I(akt, 'ncr_ref');
  const zapis = D([['contract', 'ncr-effect'], ['contract_version', o.KONTRAKT_NCR], ['istochnik', 'akt:' + ref],
    ['site', I(akt, 'site')], ['vid', 'poteri_brak'], ['summa', null], ['currency', 'RUB'],
    ['summa_ne_menee', T(g(akt, 'qty_suspect_is_minimum'))],
    ['nds', D([['stavka', null], ['summa', null], ['usn', usn_predpriyatiya()]])],
    ['data', o.srez(I(akt, 'found_at'), 0, 10)], ['sostoyanie', 'ocenka'], ['osnova', null],
    ['chisla_ref', o.otn(C.put(ref))]]);
  let slova;
  if (o.isDict(poteri) && o.chislo(g(poteri, 'cost_per_unit')) !== null && !o.pusto(g(poteri, 'basis'))
      && !o.pusto(g(poteri, 'source_ref'))) {
    const cena = o.chislo(poteri.cost_per_unit);
    zapis.summa = fl(pyRound(N(akt.qty_suspect) * cena, 2));
    zapis.osnova = pct('%s %s × %s ₽ (%s; %s)', [o.ch(akt.qty_suspect), I(akt, 'uom'), o.ch(cena, 2), poteri.basis, poteri.source_ref]);
    slova = pct('%s%s ₽ без НДС, оценка', [zapis.summa_ne_menee ? 'не менее ' : '', o.ch(zapis.summa, 2)]);
  } else {
    zapis.osnova = 'брак в рублях не оценён: нет себестоимости до операции обнаружения с основой и источником';
    slova = 'брак в рублях не оценён (нет правила предприятия: плановая или фактическая себестоимость)';
  }
  const put = ospath.join(o.papka('effekt'), pct('akt-%s.json', [o.imya_fayla(ref)]));
  o.pisat_json(put, zapis);
  return { ref: pct('effekt/akt-%s.json', [ref]), put: o.otn(put), slova, zapis };
}

/** 8D как список записей {mesto, text, kat}: kat — что редактура уберёт по умолчанию. */
function sobrat_8d(akt, c, eff) {
  const AA = A;
  const out = [];
  const dob = (mesto, text, kat = null) => out.push(D([['mesto', mesto], ['text', text], ['kat', kat]]));
  const rc = g(akt, 'requirement_cited') || D([]);
  const team = I(I(c, 'd1'), 'team');
  for (const s of team.length ? team : ['состав предлагает владелец качества']) {
    dob('D1', s, naruzhu.familii([s]).length && s.includes(',') ? 'люди' : null);
  }
  dob('D1', pct('Нашёл: %s.', [I(akt, 'found_by')]));
  dob('D2', pct('Деталь %s, %s; заказ %s; партия %s.', [I(akt, 'part_number'), AA.redakciya_chertezha(g(akt, 'part_revision')),
    g(akt, 'production_wo') || 'не указан', g(akt, 'lot_number') || 'не указана']));
  dob('D2', pct('Что нашли: %s (%s).', [str.rstrip(I(akt, 'condition_found'), '.'), o.kratko(I(akt, 'found_at'))]));
  if (T(rc)) dob('D2', pct('Требование: %s, %s — %s.', [I(rc, 'document'), I(rc, 'locator'), AA.trebovanie_slovami(rc)]));
  dob('D2', pct('Под подозрением: %s %s. %s', [AA.kolvo(akt), I(akt, 'uom'), I(akt, 'scope_reasoning')]));
  if (eff.zapis.summa !== null) dob('D2', pct('Оценка потерь (внутреннее): %s.', [eff.slova]), 'деньги');
  for (const m of I(akt, 'containment')) {
    dob('D3', pct('%s%s: %s — %s.', [I(reestr.MESTA, I(m, 'location')), T(g(m, 'customer')) ? pct(' (%s)', [m.customer]) : '',
      AA.kolichestvo_v_meste(m), I(m, 'action')]));
  }
  if (T(g(akt, 'escape_possible'))) dob('D3', pct('Открыто: проверка отгрузки — %s.', [I(akt, 'verify_shipment_action')]));
  for (const s of I(c, 'd3_extra')) dob('D3', s);
  const kand = I(I(c, 'candidates'), 'list');
  const lider = kand.filter((k) => ravno(I(k, 'rank'), I(kand[0], 'rank')));
  if (lider.length > 1) {
    dob('D4', pct('Ничья за первое место: %s. Данные пока не различают кандидатов.', [lider.map((k) =>
      pct('кандидат %d — %s', [k.n, k.title])).join(', ')]));
  }
  for (const k of kand) {
    dob('D4', pct('Кандидат %d (ранг %d) — %s.', [I(k, 'n'), I(k, 'rank'), I(k, 'title')]));
    for (const z of I(k, 'links')) {
      dob('D4', pct('Звено %d.%d: %s. За: %s. Против: %s.', [k.n, I(z, 'n'), I(z, 'text'), g(z, 'for') || 'нет — слабое место цепочки',
        g(z, 'against') || 'не найдено']));
    }
    dob('D4', pct('Подтвердит: %s. Опровергнет: %s.', [I(k, 'confirm'), I(k, 'kill')]));
  }
  dob('D4', pct('Самая дешёвая различающая проверка: %s.', [I(c.candidates, 'cheapest')]));
  dob('D4', pct('Повтор: %s.', [I(recurrence.SLOVA, I(akt, 'recurrence'))]));
  for (const z of g(akt, 'related_records') || []) {
    dob('D4', pct('Прежний акт %s от %s: %s; 8D %s.', [I(z, 'ref'), g(z, 'date') || '—', I(z, 'what_matched'), g(z, 'capa_ref') || 'нет']),
      g(z, 'fix_held') === false ? null : 'посторонние акты');
  }
  for (const x of I(c, 'd5')) dob('D5', pct('%s — разрывает звено %s «%s».', [I(x, 'action'), I(x, 'link'), I(x, 'link_text')]));
  for (const s of I(c, 'improvements')) dob('D5', pct('Улучшение, не корректирующее действие: %s.', [s]));
  for (const s of pustaya_forma('D6')) dob('D6', s);
  for (const x of I(c, 'd7')) {
    let tx = str.rstrip(str.strip(I(x, 'action')), '.') + '.';
    if (T(g(x, 'prior_capa'))) {
      tx += pct(' Повтор после %s: почему прежняя мера не удержалась — %s.', [x.prior_capa, str.strip(own(x, 'why_not_held')
        ? x.why_not_held : '')]);
    }
    dob('D7', tx);
  }
  for (const s of pustaya_forma('D8')) dob('D8', s);
  return out;
}

E.NAZVANIYA = { D1: 'D1. Команда', D2: 'D2. Описание проблемы', D3: 'D3. Сдерживающие меры',
  D4: 'D4. Причина (кандидаты с рангом)', D5: 'D5. Корректирующие действия',
  D6: 'D6. Внедрение и проверка результативности — заполняется, когда внедрят',
  D7: 'D7. Предупреждение повторения', D8: 'D8. Закрытие — подпись владельца' };

function prilozhenie(akt, c) {
  const t_ch = C.zagruzit(I(akt, 'ncr_ref'));
  let t = ['## Приложение: таблица чисел и проверки', '', 'Свежесть источников:'];
  const sv = g(t_ch, 'svezhest', D([]));
  const svs = o.keys(sv).map((k) => pct('- %s: %s', [k, sv[k]]));
  t = t.concat(svs.length ? svs : ['- выгрузки не читались']);
  const tl = g(c, 'timeline');
  if (T(tl)) {
    t.push(pct('- шкала: пояс %s; граница суток %s; %s', [I(tl, 'zone'), g(tl, 'day_start') || 'не задана',
      g(tl, 'night_shift_rule') || 'правило ночной смены не задано']));
    for (const z of g(tl, 'orders') || []) t.push(pct('- заказ %s на шкале: %s', [I(z, 'order'), I(z, 'label')]));
    for (const s of g(tl, 'sources') || []) {
      if (T(g(s, 'zone_unknown'))) t.push(pct('- источник «%s»: пояс не известен — связь по времени с ним не строилась', [I(s, 'name')]));
    }
  }
  t = t.concat(['', C.tablica_md(t_ch), '', 'Проверки без находок:']);
  const ch = g(t_ch, 'chistye', D([]));
  const chs = [];
  for (const v of o.values(ch)) for (const x of v) chs.push(pct('- %s', [x]));
  t = t.concat(chs.length ? chs : ['- нет']);
  t = t.concat(['', 'Не смогли запустить:']);
  const nz = g(t_ch, 'ne_zapushcheny', D([]));
  const nzs = o.keys(nz).map((k) => pct('- %s: %s', [k, nz[k]]));
  return t.concat(nzs.length ? nzs : ['- нет']);
}

function tekst_8d(akt, c) {
  let t = [pct('# 8D по акту %s%s', [I(akt, 'ncr_ref'), T(g(c, 'blocked')) ? ' — ЧЕРНОВИК: ' + c.blocked : '']), '',
    'Форма — восемь дисциплин; шаблон предприятия или заказчика не задан — использована стандартная форма.', ''];
  for (const mesto of ['D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8']) {
    if (T(g(c, 'blocked')) && mesto !== 'D4') continue;
    t.push('## ' + E.NAZVANIYA[mesto], '');
    t = t.concat(I(c, 'doc').filter((z) => z.mesto === mesto).map((z) => '- ' + z.text));
    t.push('');
  }
  return t.concat(prilozhenie(akt, c)).join('\n');
}

Object.assign(E, { effekt, sobrat_8d, prilozhenie, tekst_8d });

// ---------------------------------------------------------------- capa flag

const RX_INN = re.compile(String.raw`\d{10}|\d{12}`);
const RX_NE_CIFRY = re.compile(String.raw`\D`);

function inn_veren(inn) {
  if (!RX_INN.fullmatch(inn || '')) return false;
  const c = Array.from(inn).map(Number);
  const sv = (vesa) => vesa.reduce((s, v, i) => s + c[i] * v, 0) % 11 % 10;
  if (c.length === 10) return c[9] === sv([2, 4, 10, 3, 5, 9, 4, 6, 8]);
  return c[10] === sv([7, 2, 4, 10, 3, 5, 9, 4, 6, 8]) && c[11] === sv([3, 7, 2, 4, 10, 3, 5, 9, 4, 6, 8]);
}

function flag(argv) {
  const [akt, c] = nachat(argv, 2, 'capa flag <акт> -');
  const ref = akt.ncr_ref;
  if (!T(g(I(c, 'done'), '8d'))) throw o.vhod(pct('сначала 8D: %s.', [o.kom('capa 8d', ref, '-')]));
  const kand = I(I(c, 'candidates'), 'list');
  const lider = kand.filter((k) => ravno(I(k, 'rank'), I(kand[0], 'rank')));
  if (lider.length > 1) {
    throw o.vhod(pct('первое место — ничья (%s): отметка «вина поставщика» не ставится. Сначала самая дешёвая проверка: %s.', [
      lider.map((k) => pct('кандидат %d', [k.n])).join(', '), I(c.candidates, 'cheapest')]));
  }
  if (!T(g(lider[0], 'material'))) {
    throw o.vhod('первый кандидат — не материал поставщика («Материал поставщика: нет»): отметка «вина поставщика» не ставится.');
  }
  const d = o.chitat_vhod(argv[1], 'вход отметки «вина поставщика»', o.kom('capa flag', argv[0], '-'));
  if (!['supplier_caused', 'supplier_contributing', 'not_supplier_caused'].includes(o.G(d, 'determination'))) {
    throw o.vhod('determination — supplier_caused, supplier_contributing или not_supplier_caused.');
  }
  if (!['high', 'medium', 'low'].includes(g(d, 'confidence'))) throw o.vhod('confidence — high, medium или low.');
  const inn = RX_NE_CIFRY.sub('', pyStr(T(g(d, 'supplier_inn')) ? d.supplier_inn : ''));
  if (!inn_veren(inn)) {
    throw o.vhod(pct('ИНН поставщика «%s» неверен (10 или 12 цифр, контрольные разряды не сходятся).', [g(d, 'supplier_inn')]));
  }
  if (o.pusto(g(d, 'supplier_name'))) throw o.vhod(pct('нет поля «%s».', ['supplier_name']));
  const za = (g(d, 'evidence_for') || []).filter((s) => typeof s === 'string' && str.strip(s));
  if (!za.length) throw o.vhod('нет доводов «за» (evidence_for), каждый — с источником.');
  if (!Array.isArray(g(d, 'evidence_against'))) {
    throw o.vhod('нет поля evidence_against (списком). Пусть пустой — но поле есть: поставщика не обвиняют по '
      + 'половине картины.');
  }
  const rev = g(d, 'part_revision') || g(akt, 'part_revision');
  if (o.pusto(rev)) throw o.vhod('нет извещения детали (part_revision): без него запрос поставщику не сверить — стоп.');
  const kl = g(c, 'cluster') || D([]);
  const fl_ = D([['contract_version', o.CONTRACT_VERSION], ['site', I(akt, 'site')], ['determination', d.determination],
    ['confidence', d.confidence], ['is_leading_candidate', true],
    ['competing_candidates', kand.filter((k) => k !== lider[0]).map((k) => pct('Кандидат %d (ранг %d): %s', [k.n, k.rank, k.title]))],
    ['ncr_ref', ref], ['capa_ref', I(c, 'capa_ref')], ['part_number', I(akt, 'part_number')],
    ['part_number_verbatim', g(akt, 'part_number_verbatim')], ['part_revision', rev],
    ['lot_number', g(akt, 'lot_number')], ['lot_number_verbatim', g(akt, 'lot_number_verbatim')],
    ['supplier_inn', inn], ['supplier_name', str.strip(d.supplier_name)],
    ['purchase_doc', g(d, 'purchase_doc') || null], ['received_at', g(d, 'received_at') || null],
    ['qty_affected', g(d, 'qty_affected') !== null ? fl(o.chislo(d.qty_affected)) : I(akt, 'qty_suspect')],
    ['uom', I(akt, 'uom')], ['evidence_for', za],
    ['evidence_against', d.evidence_against.filter((s) => typeof s === 'string' && str.strip(s))],
    ['lot_clustering_observed', g(kl, 'lot_clustering_observed')], ['recurrence', g(akt, 'recurrence')],
    ['escape_occurred', T(g(akt, 'escape_occurred'))], ['escape_detected_at', g(akt, 'escape_detected_at')],
    ['determination_made_at', o.iso(o.seychas_v(akt))], ['approval_state', 'draft'], ['approved_by', null],
    ['approved_at', null]]);
  pset(c, 'flag', fl_);
  const put = ospath.join(o.papka('флаги'), pct('flag-%s.json', [o.imya_fayla(ref)]));
  o.pisat_json(put, fl_);
  pset(c, 'flag_file', o.otn(put));
  sohranit(c);
  reestr.zapisat_iz_8d(akt, D([['supplier_caused', true]]));
  const opr = { supplier_caused: 'вина поставщика', supplier_contributing: 'поставщик причастен', not_supplier_caused: 'не вина поставщика' };
  const uv = { high: 'высокая', medium: 'средняя', low: 'низкая' };
  const punkty = [
    ['определение', pct('%s, уверенность %s, первый кандидат: %s.', [opr[fl_.determination], uv[fl_.confidence], lider[0].title])],
    ['конкурирующие причины', fl_.competing_candidates.map((s) => '- ' + s).join('\n') || 'других кандидатов нет'],
    ['доводы за', fl_.evidence_for.map((s) => '- ' + s).join('\n')],
    ['доводы против', fl_.evidence_against.map((s) => '- ' + s).join('\n') || 'доводов против не найдено'],
  ];
  pset(akt.chain, 'pending_gate', D([['name', 'flag'], ['items', punkty]]));
  update(akt.chain, D([['paused_at_step', 6], ['waiting_on', vorota.IMENA.flag]]));
  A.sohranit(akt);
  return [0, 'OK', o.rabota(pct('Отметка «вина поставщика» поставлена черновиком: %s. Скажи человеку одной строкой: «Время определения вины — '
    + 'средняя из трёх отметок (выход к заказчику → определение → запрос поставщикам), задним числом не '
    + 'восстанавливается». Покажи человеку отметку: определение, конкурентов, доводы за и против. Когда прочитал — %s: '
    + 'программа спросит подтверждение владельца по одному пункту.', [c.flag_file, o.kom('next', ref)]))];
}

Object.assign(E, { inn_veren, flag });

// ---------------------------------------------------------------- capa redact

function _adresat(akt, d) {
  const vse = (g(akt, 'affected_customers') || []).concat(g(akt, 'possible_customers') || []);
  if (T(o.G(d, 'customer'))) return str.strip(d.customer);
  if (vse.length === 1) return vse[0];
  if (!vse.length) {
    const zak = I(akt, 'containment').filter((m) => T(g(m, 'customer'))).map((m) => m.customer);
    if (unikalnye(zak).length === 1) return zak[0];
  }
  throw o.vhod(pct('для кого пакет? Укажи «customer» в файле просьб (заказчики акта: %s). Один пакет — один заказчик.', [
    vse.join(', ') || 'не названы']));
}

/** Что убрать нельзя: повтор, требование, измерение, количество — это не редактура, а искажение. */
function _zashchishcheno(akt, tekst) {
  const t = str.lower(tekst);
  if (t.includes('повтор') || t.includes('прежн')) return 'повтор остаётся: убрать его — искажение, а не редактура';
  for (const z of g(akt, 'related_records') || []) {
    if (g(z, 'fix_held') === false && (t.includes(str.lower(I(z, 'ref'))) || t.includes(str.lower(g(z, 'capa_ref') || '#')))) {
      return 'повтор остаётся: убрать его — искажение, а не редактура';
    }
  }
  const rc = g(akt, 'requirement_cited') || D([]);
  for (const x of [g(rc, 'stated_value'), g(rc, 'characteristic')]) {
    if (T(x) && t.includes(str.lower(x))) return 'нарушенное требование остаётся у заказчика';
  }
  if (t.includes('подозрени') || t.includes('количеств')) return 'количество под подозрением остаётся у заказчика';
  return '';
}

/** Обезличивание строки для заказчика: другие заказчики, поставщик, люди по имени, операторы. */
function _zamena(nov, kont, drugie, c) {
  const prich = [];
  for (const imya of kont.zakazchiki) {
    if (drugie.includes(imya) && nov.includes(imya)) {
      nov = nov.split(imya).join('другой заказчик');
      prich.push('другие заказчики');
    }
  }
  for (const p of kont.postavshchiki) {
    if (p && nov.includes(p)) {
      nov = nov.split(p).join('поставщик материала');
      prich.push('поставщик');
    }
  }
  for (const f of kont.lyudi) {
    const rx = re.compile(String.raw`(?<!\w)` + re.escape(f) + String.raw`(?!\w)`);
    if (rx.search(nov)) {
      nov = rx.sub(() => 'сотрудник', nov);
      prich.push('люди');
    }
  }
  for (const f of g(c, 'operator_names') || []) {
    if (nov.includes(f)) {
      nov = nov.split(f).join('оператор');
      prich.push('люди');
    }
  }
  return [nov, prich];
}

/** Разница и пакет для заказчика из записей 8D; chisto(текст) — то же правило для любой строки документа. */
function sobrat_paket(akt, c, adresat, zhurnal, kont = null) {
  kont = kont || A.kontekst_naruzhu(akt, c);
  const drugie = kont.zakazchiki.filter((z) => z !== adresat);
  const raznica = [], paket = [];
  for (const z of I(c, 'doc')) {
    const tx = I(z, 'text');
    const pochemu = I(z, 'kat');
    if (pochemu === 'деньги' || (pochemu === null && naruzhu.DENGI.search(tx))) {
      raznica.push([z.mesto, tx, '— (убрано)', 'деньги']);
      continue;
    }
    if (pochemu === 'посторонние акты') {
      raznica.push([z.mesto, tx, '— (убрано)', 'посторонние акты']);
      continue;
    }
    const prosba = zhurnal.find((p) => !T(I(p, 'refused')) && str.lower(tx).includes(str.lower(I(p, 'what')))) || null;
    if (prosba) {
      pset(prosba, 'applied', true);
      raznica.push([z.mesto, tx, '— (убрано)', pct('по просьбе: %s', [I(prosba, 'who')])]);
      continue;
    }
    let nov = tx, prich = [];
    if (pochemu === 'люди') {
      nov = tx.includes(',') ? str.strip(tx.slice(tx.indexOf(',') + 1)) : 'участник команды';
      prich.push('люди');
    }
    const [nov2, pr2] = _zamena(nov, kont, drugie, c);
    nov = nov2;
    prich = prich.concat(pr2);
    if (nov !== tx) raznica.push([z.mesto, tx, nov, sortedSet(prich).join(', ')]);
    paket.push(D([['mesto', z.mesto], ['text', nov]]));
  }
  const chisto = (s) => {
    s = str.strip(s || '');
    if (!s || naruzhu.DENGI.search(s)) return null;
    if (kont.chuzhie_akty.some((x) => naruzhu._nayti(x, s))) return null;
    if (zhurnal.some((p) => !T(I(p, 'refused')) && str.lower(s).includes(str.lower(I(p, 'what'))))) return null;
    return _zamena(s, kont, drugie, c)[0];
  };
  return [raznica, paket, chisto];
}

/** Пакет 8D заказчику в новом виде: HTML, PDF, DOCX; проверка перед отправкой — та же, что у пакета-записи. */
function vypustit_paket(akt, c) {
  const pak = g(c, 'pack') || D([]);
  const kont = A.kontekst_naruzhu(akt, c);
  const [, paket, chisto] = sobrat_paket(akt, c, I(pak, 'customer'), (g(pak, 'log') || []).map((x) => o.kopiya(x)), kont);
  const doc = V.vosem_d(akt, c, chisto, paket, false, pak.customer);
  const nahodki = V.proverit_naruzhu(doc, pct('Пакет 8D по акту %s для %s', [I(akt, 'ncr_ref'), pak.customer]), kont);
  if (nahodki.length) throw o.vhod('пакет 8D в новом виде не прошёл проверку перед отправкой: ' + nahodki.join('; '));
  return V.slovami(...V.vypustit(doc, pct('8D %s для заказчика', [akt.ncr_ref]), ['html', 'pdf', 'docx']), 'пакет 8D для заказчика');
}

Object.assign(E, { _adresat, _zashchishcheno, _zamena, sobrat_paket, vypustit_paket });

function redact(argv) {
  const [akt, c] = nachat(argv, 1, 'capa redact <акт> [-]');
  const ref = akt.ncr_ref;
  const d = argv.length > 1 ? o.chitat_vhod(argv[1], 'вход просьб', o.kom('capa redact', argv[0], '-')) : D([]);
  let zhurnal = [];
  for (const x of o.G(d, 'requests') || []) {
    const kto = str.strip(o.G(x, 'who') || 'не назвал');
    const chto = str.strip(g(x, 'remove') || '');
    if (!chto) continue;
    const pochemu = _zashchishcheno(akt, chto);
    zhurnal.push(D([['who', kto], ['what', chto], ['refused', !!pochemu], ['why', pochemu]]));
  }
  const papka = A.papka_dokumentov(ref);
  if (!T(g(I(c, 'done'), '8d')) || T(g(c, 'blocked'))) {
    const put = ospath.join(papka, 'журнал-ожидающей-редактуры.md');
    const t = [pct('# Журнал ожидающей редактуры — акт %s', [ref]), '',
      pct('Пакет для заказчика заблокирован: %s.', [g(c, 'blocked') || '8D ещё не составлен']), '',
      '| Кто просил | Что убрать | Решение | Почему |', '|---|---|---|---|']
      .concat(zhurnal.map((z) => pct('| %s | %s | %s | %s |', [z.who, z.what, z.refused ? 'отказ' : 'ждёт пакета', z.why || '—'])));
    pset(c, 'pending_redaction_log', zhurnal);
    sohranit(c);
    o.pisat_tekst(put, t.join('\n'));
    return [0, 'OK', o.rabota(pct('Пакет заблокирован — записан журнал ожидающей редактуры: %s. Покажи его человеку.', [o.otn(put)]))];
  }
  zhurnal = (g(c, 'pending_redaction_log') || []).concat(zhurnal);
  const adresat = _adresat(akt, d);
  const kont = A.kontekst_naruzhu(akt, c);
  const [raznica, paket] = sobrat_paket(akt, c, adresat, zhurnal, kont);
  raznica.push(['Приложение', 'таблица чисел, группировка по сменам, операторам и станкам, шкала времени',
    '— (не входит в пакет)', 'внутренние данные процесса']);
  for (const p of zhurnal) {
    if (!T(I(p, 'refused')) && !T(g(p, 'applied'))) pset(p, 'why', 'в документе такого текста нет — нечего убирать');
  }
  let t = [pct('# Пакет 8D для заказчика — акт %s', [ref]), '',
    'Отправляет человек сам, после утверждения разницы владельцем качества.', '',
    pct('=== Пакет 8D по акту %s для %s — МОЖНО ОТПРАВЛЯТЬ ===', [ref, adresat]), ''];
  for (const mesto of ['D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8']) {
    t = t.concat([E.NAZVANIYA[mesto]], paket.filter((z) => z.mesto === mesto).map((z) => '- ' + z.text), ['']);
  }
  t.push('=== КОНЕЦ ===');
  const tekst = t.join('\n');
  const nahodki = naruzhu.proverit(tekst, o.kopiya(kont, D([['zakazchiki', kont.zakazchiki]])))[1];
  if (nahodki.length) {
    throw o.vhod('пакет не прошёл проверку перед отправкой:\n' + nahodki.map((n) => '- ' + n).join('\n')
      + '\nПроверь просьбы и записи 8D; убрать повтор нельзя.');
  }
  const put_p = ospath.join(papka, 'пакет-заказчику.md');
  o.pisat_tekst(put_p, tekst);
  let r = [pct('# Разница: внутренний 8D → пакет для заказчика, акт %s', [ref]), '',
    'Утверждается разница, а не чистая версия: по чистой не видно, что убрано.', '',
    '| Место | Внутреннее | Для заказчика | Почему |', '|---|---|---|---|'];
  r = r.concat(raznica.length ? raznica.map((x) => pct('| %s | %s | %s | %s |', x)) : ['| — | без изменений | — | — |']);
  r = r.concat(['', '## Журнал просьб и отказов', '', '| Кто просил | Что убрать | Решение | Почему |', '|---|---|---|---|']);
  r = r.concat(zhurnal.length ? zhurnal.map((z) => pct('| %s | %s | %s | %s |', [z.who, z.what, z.refused ? 'отказ'
    : (T(g(z, 'applied')) ? 'убрано' : 'не найдено'), z.why || '—'])) : ['| — | просьб не было | — | — |']);
  const put_r = ospath.join(papka, 'разница.md');
  o.pisat_tekst(put_r, r.join('\n'));
  pset(c, 'pack', D([['customer', adresat], ['file', o.otn(put_p)], ['diff', o.otn(put_r)], ['approval_state', 'draft'],
    ['approved_by', null], ['approved_at', null], ['log', zhurnal]]));
  const vypusk = vypustit_paket(akt, c);
  pset(c.done, 'redact', o.iso(o.seychas()));
  sohranit(c);
  shag(akt, 7);
  const kategorii = new Map();
  for (const x of raznica) {
    for (const k of x[3].split(', ')) {
      if (!kategorii.has(k)) kategorii.set(k, []);
      kategorii.get(k).push(x);
    }
  }
  const punkty = [...kategorii].map(([k, v]) => [pct('убрано или заменено: %s', [k]), v.map((x) => pct('- %s: «%s» → «%s»', [
    x[0], o.srez(x[1], 0, 160), o.srez(x[2], 0, 160)])).join('\n')]);
  const otk = zhurnal.filter((z) => z.refused);
  if (otk.length) {
    punkty.push(['отказано в просьбах', otk.map((z) => pct('- %s просил убрать «%s» — отказ: %s', [z.who, z.what, z.why])).join('\n')]);
  }
  if (!punkty.length) punkty.push(['разница', 'внутренний 8D и пакет совпадают: убирать нечего']);
  pset(akt.chain, 'pending_gate', D([['name', 'gate2'], ['items', punkty]]));
  update(akt.chain, D([['paused_at_step', 7], ['waiting_on', vorota.IMENA.gate2]]));
  A.sohranit(akt);
  return [0, 'OK', o.rabota(pct('Пакет для заказчика «%s» и разница записаны. Покажи человеку разницу целиком (%s), затем пакет (%s). '
    + 'Утверждается разница, а не чистая версия. Когда прочитал — %s: программа спросит подтверждение по '
    + 'одному пункту. Пакет отправляет человек сам. Скажи человеку: «%s, черновиком до утверждения разницы».', [
    adresat, o.otn(put_r), o.otn(put_p), o.kom('next', ref), vypusk]))];
}

Object.assign(E, { redact });
void fs; void PyFloat; void setdefault; void sortedSet; void jeChislo;
