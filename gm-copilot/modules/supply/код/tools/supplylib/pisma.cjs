'use strict';
// supply.py, строки 1149–1525 на JS: new, package, release, письма поставщикам (черновики и документы), draft.
// Эталон — supply.py; функции — в общем объекте M.
const path = require('path');
const o = require('./obshchee.cjs');

const { str, ospath } = o._sovm;
const { M, T, G, I, D, pset, pct, strPy, or, ravno, vIn, sorted, sortedSet, unikalnye } = o;
const Otkaz = M.Otkaz;
const VZ = () => require(path.join(__dirname, '..', 'vid_zakupki.cjs'));
const sstrip = (x) => str.strip(strPy(or(x, '')));

// ---------------------------------------------------------------- new, package, release

/** Запрос на другого поставщика из подтверждённого флага (см. supply.py). → [запрос, флаг]. */
function _zagotovka_po_flagu(ref, put) {
  const f = M._json(put);
  const stop = M.vorota_flaga(f);
  if (stop) throw new Otkaz(10, 'STOP', pct('СКАЖИ ЧЕЛОВЕКУ дословно:\n«%s»\n\nБольше ничего не делай: событие не заведено.', [stop]));
  const Zp = o.glubokaya(M.ZAGOTOVKA);
  o.update(Zp, D([['event_ref', ref], ['site', or(G(f, 'site'), '')],
    ['triggered_by', D([['kind', 'supplier_caused_flag'], ['ref', M._ref_flaga(f)], ['flag_file', M._put(put)]])]]));
  pset(Zp.part, 'number', or(G(f, 'part_number'), ''));
  pset(Zp.part, 'name', or(G(f, 'part_number_verbatim'), ''));
  o.update(Zp.incumbent, D([['inn', I(f, 'supplier_inn')], ['name', or(G(f, 'supplier_name'), '')],
    ['source', pct('отметка «вина поставщика» %s', [M._ref_flaga(f)])]]));
  pset(Zp, 'candidates', []);
  return [Zp, f];
}

const USAGE_NEW = 'КОМАНДА НЕ ПРОШЛА: `new <номер события> [flag=<файл отметки>]`.';

function k_new(args) {
  if (!(args.length >= 1 && args.length <= 2)) throw new Otkaz(11, 'USAGE', USAGE_NEW);
  const kv = M._kv(args.slice(1));
  if (args.length > 1 && !T(G(kv, 'flag'))) throw new Otkaz(11, 'USAGE', USAGE_NEW);
  const zag = T(G(kv, 'flag')) ? _zagotovka_po_flagu(args[0], kv.flag) : null;
  const P = M.papka(args[0], true);
  const p = ospath.join(P, M.ZAPROS);
  if (ospath.exists(p)) {
    return pct('ТВОЯ РАБОТА: %s уже есть, я его не трогал. Дополни по словам закупщика и выполни `package %s`.', [
      M._put(p), args[0]]);
  }
  if (zag) {
    const [Zp, f] = zag;
    M._zapisat_json(p, Zp);
    return pct('ТВОЯ РАБОТА, человека не спрашивай: событие %s заведено по отметке «вина поставщика» %s (подтвердил '
      + '%s). Из отметки взяты площадка, деталь %s и поставщик, от которого уходим, — %s. Дополни %s по словам '
      + 'и файлам закупщика: ревизия из основной надписи чертежа и из 1С (в отметке — «%s», программа сверит), '
      + 'работа, гриф, количества, спрос, сроки, требования, условия, срок ответа, кандидаты с ИНН — другие '
      + 'поставщики. Затем `package %s`.', [args[0], M._ref_flaga(f), I(f, 'approved_by'), G(f, 'part_number'),
      G(f, 'supplier_name'), M._put(p), I(f, 'part_revision'), args[0]]);
  }
  M._zapisat_json(p, o.kopiya(M.ZAGOTOVKA, D([['event_ref', args[0]]])));
  return pct('ТВОЯ РАБОТА, человека не спрашивай: заполни %s по словам и файлам закупщика — деталь, ревизия из '
    + 'основной надписи чертежа и из 1С, гриф, количества для цены, спрос, сроки, требования к качеству, '
    + 'условия, срок ответа, кандидаты с ИНН. Чего у закупщика нет — оставь пустым или спроси его; не '
    + 'подставляй. Затем `package %s`.', [M._put(p), args[0]]);
}

function _paket_tekst(Zp, P, spros_stroki) {
  const part = I(Zp, 'part'), b = or(G(Zp, 'buyer'), D([])), q = or(G(Zp, 'quality'), D([])), t = or(G(Zp, 'terms'), D([]));
  const rev = G(or(G(part, 'revision_drawing'), D([])), 'value');
  let s = [pct('=== ЗАПРОС ПОСТАВЩИКУ — %s ===', [M.MOZHNO]),
    pct('Запрос цены %s — %s, площадка «%s»', [I(Zp, 'event_ref'), or(G(b, 'company'), 'покупатель'), I(Zp, 'site')]), '',
    '1. Что нужно',
    pct('Деталь: %s%s%s.', [I(part, 'number'), T(G(part, 'name')) ? pct(' «%s»', [I(part, 'name')]) : '',
      T(rev) && !T(G(part, 'catalog_item')) ? pct(', изменение %s', [rev]) : '']),
  ].concat(sstrip(G(part, 'operation')) ? [pct('Работа: %s.', [I(part, 'operation')])] : []);
  const docs = o.seq(or(G(Zp, 'documents'), [])).filter((d) => sstrip(G(d, 'name')));
  if (docs.length) {
    s.push(pct('Документы: %s.', [docs.map((d) => pct('%s (%s%s)', [I(d, 'name'), or(G(d, 'type'), 'документ'),
      T(G(d, 'sheets')) ? pct(', листов: %s', [I(d, 'sheets')]) : ''])).join('; ')]));
  }
  s = s.concat(['', '2. Количества', pct('Цена — на каждое количество отдельно: %s.', [
    o.seq(I(Zp, 'breaks')).map((x) => M._q(x)).join('; ')])]);
  s = s.concat(spros_stroki);
  const dl = or(G(Zp, 'delivery'), D([]));
  s.push('', '3. Наши сроки');
  if (T(G(dl, 'first_article_by'))) {
    let nachalo;
    if (!T(G(dl, 'start_date'))) nachalo = '';
    else if (T(G(part, 'catalog_item'))) {
      // прокат и покупное: деталей поставщику не передаём — срок считается от названного события
      nachalo = pct(', срок считаем от %s %s', [or(G(dl, 'start_event'), 'даты'), I(dl, 'start_date')]);
    } else nachalo = pct(', детали передаём %s', [I(dl, 'start_date')]);
    s.push(pct('Первая партия нужна к %s%s.', [I(dl, 'first_article_by'), nachalo]));
  } else {
    s.push('Дата первой партии: уточним.');
  }
  if (T(G(dl, 'schedule'))) s.push(pct('График: %s.', [I(dl, 'schedule')]));
  s.push('', pct('4. Требования к качеству%s', [T(G(q, 'revision')) ? pct(' (%s)', [I(q, 'revision')]) : '']));
  const prog = sstrip(G(q, 'program_chosen'));
  for (const c of o.seq(or(G(q, 'clauses'), []))) {
    if (sstrip(G(c, 'name')) && (!T(G(c, 'program')) || ravno(G(c, 'program'), prog))) {
      s.push(pct('- %s%s', [I(c, 'name'), T(G(c, 'text')) ? pct(': %s', [I(c, 'text')]) : '']));
    }
  }
  s.push('', '5. Условия');
  for (const k of M.TOVAR_POLYA) {
    if (sstrip(G(t, k))) s.push(pct('%s: %s.', [M.TOVAR_IMENA[k], I(t, k)]));
  }
  s.push('', '6. Как ответить');
  s.push(pct('Срок ответа: %s.', [or(G(Zp, 'response_due'), 'сообщим отдельно')]));
  if (T(G(b, 'reply_to'))) s.push(pct('Ответ присылайте на %s.', [I(b, 'reply_to')]));
  if (T(G(b, 'tech_contact'))) {
    s.push(pct('Технические вопросы: %s. Ответы на вопросы одного участника получат все участники.', [I(b, 'tech_contact')]));
  }
  s.push('Ответ — строго по форме ниже, строка на поле. Ответ в другой форме вернём на переоформление, сами '
    + 'пересчитывать не будем.');
  s.push('');
  for (const k of ['Поставщик', 'ИНН', 'Валюта', 'НДС']) s.push(pct('%s: %s', [k, M.PODSKAZKI[k]]));
  for (const x of o.seq(I(Zp, 'breaks'))) s.push(pct('Цена %s: цена за 1 %s без НДС', [M._q(x), I(x, 'uom')]));
  for (const k of M.POLYA.slice(2).concat(M.POVTORNYE)) s.push(pct('%s: %s', [k, M.PODSKAZKI[k]]));
  s.push(M.KONEC);
  return s.join('\n');
}

M.VOPROS_VYPUSKA = 'Выпускаете этот пакет для поставщиков? Ответьте «да» или «нет». Проверить, кто пишет, я не могу; '
  + 'выпуск — ваш шаг.';

function k_package(args) {
  if (args.length !== 1) throw new Otkaz(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: `package <номер события>`.');
  const ref = args[0];
  const P = M.papka(ref);
  const Zp = M.zagruzit_zapros(P, ref);
  let [stop, metka, flag] = M.stop_flaga(Zp, P);
  if (stop) throw new Otkaz(10, 'STOP', pct('СКАЖИ ЧЕЛОВЕКУ дословно:\n«%s»\n\nБольше ничего не делай.', [stop]));
  let rev_tekst;
  [stop, rev_tekst] = M.stop_revizii(Zp);
  if (stop) throw new Otkaz(10, 'STOP', pct('СКАЖИ ЧЕЛОВЕКУ дословно:\n«%s»\n\nБольше ничего не делай: пакет не собран.', [stop]));
  let grif_tekst;
  [stop, grif_tekst] = M.stop_grifa(Zp);
  if (stop) throw new Otkaz(10, 'STOP', pct('СКАЖИ ЧЕЛОВЕКУ дословно:\n«%s»\n\nБольше ничего не делай: пакет не собран.', [stop]));
  const q = or(G(Zp, 'quality'), D([]));
  const klauzy = o.seq(or(G(q, 'clauses'), []));
  const programmy = sortedSet(klauzy.filter((c) => T(G(c, 'program'))).map((c) => sstrip(G(c, 'program'))));
  if (programmy.length > 1 && !programmy.includes(sstrip(G(q, 'program_chosen')))) {
    const nabory = programmy.map((p) => pct('- %s: %s', [p, o.seq(I(q, 'clauses'))
      .filter((c) => ravno(G(c, 'program'), p)).map((c) => I(c, 'name')).join(', ')])).join('\n');
    throw new Otkaz(10, 'ASK', pct('СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением:\n«У этой детали разные требования к '
      + 'качеству по программам заказчиков:\n%s\nСклеивать наборы нельзя: общий завысит цену, '
      + 'урезанный не пропустит поставку строгому заказчику. Какой набор ставим в этот запрос?»'
      + '\n\nОтвет впиши в quality.program_chosen и снова `package %s`.', [nabory, ref]));
  }
  const [sp_stroki, cifry0, propuski0] = M.spros(Zp, P);
  const propuski = propuski0.concat(M.propuski_paketa(Zp));
  const [nahodka, tab, cifry_k] = M.kandidaty_stroki(Zp, flag);
  const cifry = cifry0.concat(cifry_k);
  const H = M._hod(P);
  const fp = M.otpechatok(Zp);
  let vnutr = [];
  if (nahodka) vnutr.push(pct('**%s**', [nahodka]));
  if (metka) vnutr.push(pct('Событие: %s.', [metka]));
  vnutr = vnutr.concat([pct('Проверки ревизии и грифа пройдены: %s; %s.', [rev_tekst, grif_tekst]), '',
    '## Кандидаты (внутреннее)'], tab);
  const inc = or(G(Zp, 'incumbent'), D([]));
  if (T(G(inc, 'name'))) {
    vnutr.push('', pct('Действующий поставщик: %s%s%s — только для вас, в пакет и письма не идёт.', [I(inc, 'name'),
      G(inc, 'unit_price') !== null ? pct(', цена %s', [M.den(I(inc, 'unit_price'))]) : '',
      T(G(inc, 'po_number')) ? pct(' (%s)', [I(inc, 'po_number')]) : '']));
  } else {
    vnutr.push('', 'Цены действующего поставщика нет: сравнивать с тем, что платим сейчас, не с чем.');
  }
  if (propuski.length) vnutr = vnutr.concat(['', '## Чего нет (внутреннее)'], propuski.map((p) => pct('- %s — %s; откуда: %s.', p)));
  vnutr = vnutr.concat(['', '## Числа (внутреннее)'], cifry.map((c) => pct('- %s', [c])));
  if (flag) vnutr = vnutr.concat(M.flag_stroki(Zp, flag));
  const proc = I(Zp, 'procedure');
  if (proc === '223' || proc === '44') {
    pset(H, 'package', D([['fingerprint', fp], ['built_at', M._seychas()], ['procedure', proc]]));
    M._hod_zapisat(P, H);
    M._zapisat(ospath.join(P, M.PAKET), [pct('# Закупка %s по %s-ФЗ (внутреннее)', [ref, proc])].concat(vnutr).join('\n') + '\n');
    return pct('СКАЖИ ЧЕЛОВЕКУ дословно:\n«Закупка по %s-ФЗ: извещение и документацию готовите вы по положению о '
      + 'закупке, заявки подаются через площадку. Писем, напоминаний и просьб переоформить я не готовлю. '
      + 'Стопы пройдены: %s; %s.%s Когда заявки придут, положите каждую файлом — я сведу их в сравнение по '
      + 'одной форме. Внутренние заметки: %s.»\n\nДальше — по каждой заявке `ingest %s <ИНН>`.', [
      proc, rev_tekst, grif_tekst, nahodka ? ' ' + nahodka : '', M._put(ospath.join(P, M.PAKET)), ref]);
  }
  const paket = _paket_tekst(Zp, P, sp_stroki);
  const nar = M.proverit_naruzhu(paket, Zp)[1];
  if (nar.length) {
    throw new Otkaz(10, 'LEAK', pct('ТВОЯ РАБОТА: в пакет для поставщиков попало запретное:\n- %s\n\nУбери это из полей '
      + '%s, которые идут в пакет (документы, сроки, требования, условия), и снова `package %s`.', [nar.join('\n- '), M.ZAPROS, ref]));
  }
  let snyat = '';
  if (T(G(H, 'release')) && !ravno(G(I(H, 'release'), 'fingerprint'), fp)) {
    const istoriya = o.setdefault(H, 'history', []);
    const rel = o.pdel(H, 'release');
    istoriya.push(o.kopiya(rel, D([['snyat', pct('пакет изменился: %s', [M._seychas()])]])));
    snyat = ' Пакет изменился после выпуска — прежний выпуск снят.';
  }
  pset(H, 'package', D([['fingerprint', fp], ['built_at', M._seychas()], ['procedure', proc]]));
  M._hod_zapisat(P, H);
  M._zapisat(ospath.join(P, M.PAKET), paket + '\n\n# Внутреннее — не для поставщиков\n\n' + vnutr.join('\n') + '\n');
  const breaks = o.seq(I(Zp, 'breaks'));
  const polya = ['Поставщик', 'ИНН', 'Валюта', 'НДС'].map((k) => [k, M.PODSKAZKI[k]])
    .concat(breaks.map((x) => [pct('Цена %s', [M._q(x)]), pct('цена за 1 %s без НДС', [I(x, 'uom')])]))
    .concat(M.POLYA.slice(2).concat(M.POVTORNYE).map((k) => [k, M.PODSKAZKI[k]]));
  const vyp = VZ().vypustit(VZ().paket_doc(Zp, sp_stroki, polya, M._segodnya()), pct('Запрос-цены-%s', [ref]),
    ['html', 'pdf', 'docx']);
  snyat += pct(' Пакет для поставщиков с формой ответа — в папке «Документы», раздел «Закупки»: %s.', [vyp]);
  return pct('СКАЖИ ЧЕЛОВЕКУ дословно, целиком:\n«%s%s\n\n%s»\n\nЗатем СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением:\n'
    + '«%s»\n\n%s', [nahodka ? pct('%s\n\n', [nahodka]) : '', paket,
    (nahodka ? vnutr.slice(1) : vnutr).join('\n') + snyat, M.VOPROS_VYPUSKA, M._v_vvod(pct('release %s otvet=-', [ref]))]);
}

/** Записать можно только на голое «да»; «нет» — ничего не пишем; всё остальное — вопрос снова. */
function _soglasie_ili_stop(otvet, vopros, komanda, net_tekst) {
  const s = M.soglasie(otvet);
  if (s === 'да') return;
  if (s === 'нет') throw new Otkaz(10, 'DECLINED', pct('СКАЖИ ЧЕЛОВЕКУ дословно:\n«%s»\n\nБольше ничего не делай.', [net_tekst]));
  throw new Otkaz(10, 'NOCHOICE', pct('СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением:\n«Записываю только «да» или «нет». '
    + '%s»\n\n%s', [vopros, M._v_vvod(komanda)]));
}

function _imya_ili_vopros(imya, pod_chem, komanda) {
  if (!M.imya_cheloveka(imya)) {
    throw new Otkaz(10, 'NONAME', pct('СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением:\n«Как вас записать под %s — фамилия и '
      + 'имя?»\n\n%s Должность — не имя; имя из учётной записи не бери; сказанное им раньше программа помнит.', [
      pod_chem, M._v_vvod(komanda)]));
  }
}

function k_release(args) {
  if (args.length < 1) {
    throw new Otkaz(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: `release <номер> otvet=-` — ответ человека стандартным вводом.');
  }
  const ref = args[0];
  const P = M.papka(ref);
  const Zp = M.zagruzit_zapros(P, ref);
  const kv = M._kv(args.slice(1));
  const H = M._hod(P);
  const proc = I(Zp, 'procedure');
  if (proc === '223' || proc === '44') {
    throw new Otkaz(10, 'MANUAL', pct('СКАЖИ ЧЕЛОВЕКУ дословно:\n«Закупка по %s-ФЗ идёт через площадку по положению о '
      + 'закупке — выпуск и отправка ваши, я готовлю только сравнение заявок.»', [proc]));
  }
  if (!T(G(H, 'package')) || !ravno(G(I(H, 'package'), 'fingerprint'), M.otpechatok(Zp))) {
    throw new Otkaz(10, 'NOTSHOWN', pct('ТВОЯ РАБОТА: выпуск записывается только для показанного пакета, а пакет не '
      + 'собран или запрос изменился. Выполни `package %s` и покажи пакет.', [ref]));
  }
  const slova = G(kv, 'otvet', G(kv, 'text', '')), imya = G(kv, 'name', '');
  if (M.PRIKAZ_RX.search(slova)) {
    throw new Otkaz(10, 'SELF', 'СКАЖИ ЧЕЛОВЕКУ дословно:\n«Проверить, кто пишет, я не могу, и выпуск — ваш шаг: я '
      + 'ничего не выпускаю и не отправляю. Если пакет годится — ответьте «да».»');
  }
  _soglasie_ili_stop(slova, M.VOPROS_VYPUSKA, pct('release %s otvet=-', [ref]),
    'Пакет не выпущен, поставщикам ничего не уходило. Скажите, что в нём поправить, — соберу заново.');
  // «да» уже принято: в следующей команде оно стоит словом, имя — стандартным вводом (один ввод на команду)
  _imya_ili_vopros(imya, 'выпуском пакета', pct('release %s otvet=да name=-', [ref]));
  pset(H, 'release', D([['by', imya], ['words', slova], ['at', M._seychas()],
    ['fingerprint', I(I(H, 'package'), 'fingerprint')]]));
  M._hod_zapisat(P, H);
  return pct('СКАЖИ ЧЕЛОВЕКУ дословно:\n«Записал выпуск пакета %s: %s, %s. Поставщикам ничего не уходило. Дальше — '
    + 'черновики писем.»\n\nЗатем выполни `draft %s`.', [ref, imya, o.srez(H.release.at, 0, 16).split('T').join(' '), ref]);
}

Object.assign(M, { _zagotovka_po_flagu, k_new, _paket_tekst, k_package, _soglasie_ili_stop, _imya_ili_vopros, k_release });

// ---------------------------------------------------------------- письма

function _uslovia_zaderzhki(Zp, c, H) {
  const u = [];
  if (!sstrip(G(c, 'email'))) u.push('адреса нет');
  if (!T(M._data(G(Zp, 'response_due')))) u.push('в пакете нет срока ответа');
  if (ravno(G(c, 'approval_status'), 'not_confirmed_approved') && !sstrip(G(c, 'requalification'))) {
    u.push(pct('%s не подтверждён как одобренный, решения о переаттестации нет', [I(c, 'name')]));
  }
  return u;
}

function _telo_pisma(Zp) {
  const part = I(Zp, 'part'), b = or(G(Zp, 'buyer'), D([]));
  const rev = G(or(G(part, 'revision_drawing'), D([])), 'value');
  const telo = ['Добрый день!', '',
    T(G(part, 'catalog_item'))
      ? pct('Просим цену: %s. Запрос цены %s с формой ответа — во вложении.', [or(G(part, 'name'), I(part, 'number')),
        I(Zp, 'event_ref')])
      : pct('Просим цену: %s%s%s%s. Запрос цены %s с формой ответа — во вложении.', [
        sstrip(G(part, 'operation')) ? pct('%s, деталь ', [I(part, 'operation')]) : '',
        I(part, 'number'), T(G(part, 'name')) ? pct(' «%s»', [I(part, 'name')]) : '',
        T(rev) ? pct(', изменение %s', [rev]) : '', I(Zp, 'event_ref')]),
    pct('Срок ответа — %s. Ответ — на %s, по форме из запроса: ответ в другой форме вернём на переоформление.', [
      or(G(Zp, 'response_due'), '[срок ответа не задан]'), or(G(b, 'reply_to'), '[адрес для ответа не задан]')])];
  if (T(G(b, 'tech_contact'))) telo.push(pct('Технические вопросы — %s.', [I(b, 'tech_contact')]));
  return telo;
}

function _pismo(Zp, c, uslovia, vid = 'ПИСЬМО ПОСТАВЩИКУ', telo = null) {
  const part = I(Zp, 'part'), b = or(G(Zp, 'buyer'), D([]));
  const rev = G(or(G(part, 'revision_drawing'), D([])), 'value');
  const shapka = pct('=== %s — %s — %s %s ===', [vid, T(uslovia) ? M.ZADERZHANO : M.MOZHNO, I(c, 'inn'), I(c, 'name')]);
  const tema = pct('Запрос цены %s — %s%s, %s', [I(Zp, 'event_ref'), I(part, 'number'), T(rev) ? pct(' изм. %s', [rev]) : '',
    I(part, 'operation')]);
  if (telo === null) telo = _telo_pisma(Zp);
  const s = [shapka, pct('Кому: %s', [or(G(c, 'email'), '[адрес не найден]')]), pct('Тема: %s', [tema]), '']
    .concat(telo, ['', 'С уважением,', or(G(b, 'company'), ''), M.KONEC]);
  return s.join('\n');
}

function _obshchie(uslovia_po) {
  const spiski = o.values(uslovia_po);
  if (spiski.length < 2) return [];
  return spiski[0].filter((u) => spiski.slice(1).every((x) => x.includes(u)));
}

function _sobrat_pisma(Zp, H, spisok, vid, telo_fn = null, dop = []) {
  const uslovia = D(spisok.map((c) => [I(c, 'inn'), dop.slice().concat(_uslovia_zaderzhki(Zp, c, H))]));
  const obshchie = _obshchie(uslovia);
  const s = [];
  if (obshchie.length) s.push(pct('Задержаны все черновики: %s.\n', [obshchie.join('; ')]));
  const pisma = D([]);
  for (const c of spisok) {
    const u = uslovia[I(c, 'inn')];
    const svoi = u.filter((x) => !obshchie.includes(x));
    if (u.length) {
      s.push(pct('Задержано: %s%s.', [obshchie.length ? 'общие условия выше' : '',
        (obshchie.length && svoi.length ? '; ' : '') + svoi.join('; ')]));
    } else {
      s.push('Готово к отправке закупщиком.');
    }
    const p = _pismo(Zp, c, u, vid, telo_fn ? telo_fn(c) : null);
    pset(pisma, I(c, 'inn'), p);
    s.push(p + '\n');
  }
  return [str.rstrip(s.join('\n')), pisma];
}

M.VIDY_PISEM = D([['ПИСЬМО ПОСТАВЩИКУ', ['Письмо', 'О запросе цены %s']],
  ['НАПОМИНАНИЕ ПОСТАВЩИКУ', ['Напоминание', 'Напоминание о запросе цены %s']],
  ['ПЕРЕОФОРМЛЕНИЕ', ['Переоформление', 'О переоформлении ответа на запрос цены %s']]]);

/** Письма для людей — в «Документы/Закупки», по письму на поставщика; строка человеку без путей. */
function _vypustit_pisma(Zp, H, spisok, vid, telo_fn = null, dop = []) {
  const [imya, tema] = I(M.VIDY_PISEM, vid);
  const itogi = [];
  for (const c of spisok) {
    let u = dop.slice().concat(_uslovia_zaderzhki(Zp, c, H));
    if (vid === 'ПЕРЕОФОРМЛЕНИЕ') u = u.filter((x) => !x.includes('срока ответа'));
    const telo = telo_fn ? telo_fn(c) : _telo_pisma(Zp);
    itogi.push(VZ().vypustit(VZ().pismo_doc(Zp, c, u, telo, M._segodnya(), pct(tema, [I(Zp, 'event_ref')])),
      pct('%s-%s-%s', [imya, I(Zp, 'event_ref'), I(c, 'inn')]), ['html', 'pdf', 'docx']));
  }
  return pct('%s — в папке «Документы», раздел «Закупки», по файлу на поставщика: %s.', [
    { Письмо: 'Письма', Напоминание: 'Напоминания', Переоформление: 'Просьба переоформить' }[imya],
    new Set(itogi).size === 1 ? itogi[0] : itogi.join('; ')]);
}

function k_draft(args) {
  if (args.length !== 1) throw new Otkaz(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: `draft <номер события>`.');
  const ref = args[0];
  const P = M.papka(ref);
  const Zp = M.zagruzit_zapros(P, ref);
  const proc = I(Zp, 'procedure');
  if (proc === '223' || proc === '44') {
    throw new Otkaz(10, 'MANUAL', pct('СКАЖИ ЧЕЛОВЕКУ дословно:\n«Закупка по %s-ФЗ: писем поставщикам нет — извещение и '
      + 'документация по положению о закупке, подача через площадку. Это ваш ручной шаг; я '
      + 'готовлю сравнение заявок, когда они придут.»', [proc]));
  }
  const H = M._hod(P);
  const fp = M.otpechatok(Zp);
  if (!T(G(H, 'package')) || !ravno(G(I(H, 'package'), 'fingerprint'), fp)) {
    throw new Otkaz(10, 'NOTSHOWN', pct('ТВОЯ РАБОТА: пакет не собран или запрос изменился. Выполни `package %s`.', [ref]));
  }
  if (!T(G(H, 'release')) || !ravno(G(I(H, 'release'), 'fingerprint'), fp)) {
    throw new Otkaz(10, 'NORELEASE', pct('ТВОЯ РАБОТА: пакет не выпущен закупщиком. Покажи пакет (`package %s`) и задай '
      + 'вопрос о выпуске.', [ref]));
  }
  const spisok = M._priglasheny(Zp);
  if (!spisok.length) throw new Otkaz(10, 'NOCAND', 'СПРОСИ ЧЕЛОВЕКА дословно:\n«Кому писать? В запросе нет ни одного кандидата.»');
  const [tekst, pisma] = _sobrat_pisma(Zp, H, spisok, 'ПИСЬМО ПОСТАВЩИКУ');
  const nar = M.proverit_naruzhu(tekst, Zp)[1];
  if (nar.length) {
    throw new Otkaz(10, 'LEAK', pct('ТВОЯ РАБОТА: в черновики попало запретное:\n- %s\n\nИсправь поля %s и снова `draft %s`.', [
      nar.join('\n- '), M.ZAPROS, ref]));
  }
  M._zapisat(ospath.join(P, M.PISMA), tekst + '\n');
  const dok = _vypustit_pisma(Zp, H, spisok, 'ПИСЬМО ПОСТАВЩИКУ');
  for (const c of spisok) {
    const z = o.setdefault(I(H, 'suppliers'), I(c, 'inn'), D([]));
    pset(z, 'drafted_at', M._seychas());
    pset(z, 'draft_fp', M.otpechatok(pisma[I(c, 'inn')]));
    pset(z, 'draft_package_fp', fp);
    o.setdefault(z, 'status', 'черновик');
  }
  M._hod_zapisat(P, H);
  return pct('СКАЖИ ЧЕЛОВЕКУ дословно, целиком:\n«%s\n\n%s\n\nЯ ничего не отправлял: отправьте каждое письмо из своей '
    + 'почты, пакет приложите. Когда отправите — напишите, кому и какого числа.»\n\nНа каждого поставщика, о котором он '
    + 'скажет «отправил», — `track %s inn=<ИНН> status=sent date=<ГГГГ-ММ-ДД из его слов> text=- <<\'OTVET\'`, '
    + 'следом его слова целиком, последней строкой OTVET. «Отправь сам» — не отправка: скажи, что письма '
    + 'отправляет он.', [tekst, dok, ref]);
}

Object.assign(M, { _uslovia_zaderzhki, _telo_pisma, _pismo, _obshchie, _sobrat_pisma, _vypustit_pisma, k_draft });
