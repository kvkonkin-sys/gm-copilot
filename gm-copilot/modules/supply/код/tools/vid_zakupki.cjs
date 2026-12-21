'use strict';
// Документы закупки для людей на JS — перенос vid_zakupki.py (эталон — он, рядом): запрос цены с формой ответа,
// письма поставщику (письмо, напоминание, просьба переоформить) и сравнение ответов — в общем виде набора
// (oformlenie.cjs). Внутреннее — кандидаты, цена действующего поставщика, числа — в документы для поставщика не
// попадает. Выводы на странице сравнения считает код; нет данных — нет фразы.
const path = require('path');
const o = require(path.join(__dirname, 'supplylib', 'obshchee.cjs'));
const OF = require(path.join(__dirname, 'oformlenie.cjs'));
const RZ = require(path.join(__dirname, 'razbor.cjs'));

const { re, str } = o._sovm;
const { T, N, G, I, D, pct, strPy, or, ravno, sorted } = o;

const E = module.exports;

E.VID = 'Закупки';
E.ORG_RX = re.compile(String.raw`^(?:ООО|ОАО|ЗАО|ПАО|АО|ИП|НАО)\s+`, re.I);
E.PORYADOK = { 1: 'первый', 2: 'второй', 3: 'третий', 4: 'четвёртый', 5: 'пятый' };

const papka = (koren = null) => OF.papka_dokumentov(koren || process.cwd(), E.VID);

function vypustit(doc, imya, formaty, koren = null) {
  const [gotovo, net] = OF.vypustit(doc, papka(koren), OF.imya_fayla(imya), formaty);
  return OF.itog_vypuska(gotovo, net);
}

/** «ООО «Сталь-Резерв»» → «Сталь-Резерв» в кавычках; ИП и прочее — как есть. */
function korotko(imya) {
  imya = str.strip(strPy(or(imya, '')));
  if (imya.startsWith('ИП ') || !imya) return imya;
  const s = E.ORG_RX.sub('', imya);
  return s.startsWith('«') ? s : pct('«%s»', [s]);
}

const q = (b) => pct('%s %s', [OF.chislo(I(b, 'qty')), I(b, 'uom')]);

function _blank(Z, komu, segodnya) {
  const b = or(G(Z, 'buyer'), D([]));
  return D([['org', or(G(b, 'company'), '')], ['org_pod', T(G(Z, 'site')) ? pct('площадка «%s»', [I(Z, 'site')]) : ''],
    ['komu', komu], ['data', segodnya.isoformat()], ['nomer', '____']]);
}

// ---------------------------------------------------------------- запрос цены с формой ответа

/** Запрос цены для поставщика: что нужно, количества, сроки, требования, условия и форма ответа — линиями. */
function paket_doc(Z, spros_stroki, polya_formy, segodnya) {
  const part = I(Z, 'part'), b = or(G(Z, 'buyer'), D([])), kach = or(G(Z, 'quality'), D([])), t = or(G(Z, 'terms'), D([]));
  const rev = G(or(G(part, 'revision_drawing'), D([])), 'value');
  const dl = or(G(Z, 'delivery'), D([]));
  let chto = or(G(part, 'name'), I(part, 'number'));
  if (T(G(part, 'name')) && !T(G(part, 'catalog_item')) && !I(part, 'name').includes(I(part, 'number'))) {
    chto = pct('%s %s', [I(part, 'name'), I(part, 'number')]);
  }
  const srok = G(Z, 'response_due');
  const zag = pct('Запрос цены %s: %s%s', [I(Z, 'event_ref'), chto, T(srok) ? pct(', ответ до %s', [OF.data_gost(srok)]) : '']);
  const breaks = o.seq(I(Z, 'breaks'));
  const kol = breaks.map(q).join(' и ');
  let sut = pct('Просим цену на %s%s.', [kol, breaks.length > 1 ? ' — на каждое количество отдельно' : '']);
  if (T(G(dl, 'first_article_by'))) sut += pct(' Первая партия нужна к %s.', [OF.data_gost(I(dl, 'first_article_by'))]);
  sut += ' Ответьте по форме в конце: ответ в другой форме вернём на переоформление.';
  const usl = [['Количества', kol]];
  if (T(G(dl, 'first_article_by'))) usl.push(['Первая партия нужна к', OF.data_gost(I(dl, 'first_article_by'))]);
  usl.push(['Срок ответа', T(srok) ? OF.data_gost(srok) : 'сообщим отдельно']);
  if (T(G(b, 'reply_to'))) usl.push(['Ответ присылать', I(b, 'reply_to')]);
  let bloki = [['usloviya', usl], ['h', 2, 'Что нужно']];
  if (T(G(part, 'catalog_item'))) {
    // прокат и покупное: называем, что купить; работы у поставщика нет
    bloki.push(['p', pct('%s.', [or(G(part, 'name'), I(part, 'number'))])]);
  } else {
    bloki.push(['p', pct('Деталь: %s%s%s.', [I(part, 'number'), T(G(part, 'name')) ? pct(' «%s»', [I(part, 'name')]) : '',
      T(rev) ? pct(', изменение %s', [rev]) : ''])]);
    if (str.strip(strPy(or(G(part, 'operation'), '')))) bloki.push(['p', pct('Работа: %s.', [I(part, 'operation')])]);
  }
  const docs = o.seq(or(G(Z, 'documents'), [])).filter((d) => str.strip(strPy(or(G(d, 'name'), ''))));
  if (docs.length) {
    bloki.push(['ul', docs.map((d) => pct('%s (%s%s)', [I(d, 'name'), or(G(d, 'type'), 'документ'),
      T(G(d, 'sheets')) ? pct(', листов: %s', [I(d, 'sheets')]) : '']))]);
  }
  bloki.push(['h', 2, 'Количества'], ['p', pct('Цена — на каждое количество отдельно: %s.', [breaks.map(q).join('; ')])]);
  if (spros_stroki.length) bloki.push(['ul', spros_stroki.slice()]);
  bloki.push(['h', 2, 'Наши сроки']);
  if (T(G(dl, 'first_article_by'))) {
    let nachalo = '';
    if (T(G(dl, 'start_date'))) {
      nachalo = T(G(part, 'catalog_item'))
        ? pct(', срок считаем от %s %s', [or(G(dl, 'start_event'), 'даты'), OF.data_gost(I(dl, 'start_date'))])
        : pct(', детали передаём %s', [OF.data_gost(I(dl, 'start_date'))]);
    }
    bloki.push(['p', pct('Первая партия нужна к %s%s.', [OF.data_gost(I(dl, 'first_article_by')), nachalo])]);
  } else {
    bloki.push(['p', 'Дата первой партии: уточним.']);
  }
  if (T(G(dl, 'schedule'))) bloki.push(['p', pct('График: %s.', [I(dl, 'schedule')])]);
  const prog = str.strip(strPy(or(G(kach, 'program_chosen'), '')));
  const treb = o.seq(or(G(kach, 'clauses'), []))
    .filter((c) => str.strip(strPy(or(G(c, 'name'), ''))) && (!T(G(c, 'program')) || ravno(G(c, 'program'), prog)))
    .map((c) => pct('%s%s', [I(c, 'name'), T(G(c, 'text')) ? pct(': %s', [I(c, 'text')]) : '']));
  if (treb.length) {
    bloki.push(['h', 2, pct('Требования к качеству%s', [T(G(kach, 'revision'))
      ? pct(' (%s)', [OF.data_gost(I(kach, 'revision'))]) : ''])], ['ul', treb]);
  }
  const imena = D([['payment', 'Оплата'], ['freight', 'Доставка'], ['packaging', 'Упаковка'], ['liability', 'Ответственность'],
    ['tooling_ownership', 'Оснастка']]);
  const usl2 = o.keys(imena).filter((k) => str.strip(strPy(or(G(t, k), '')))).map((k) => [imena[k], I(t, k)]);
  if (usl2.length) bloki.push(['h', 2, 'Условия'], ['kv', usl2]);
  bloki.push(['h', 2, 'Как ответить']);
  if (T(G(b, 'tech_contact'))) {
    bloki.push(['p', pct('Технические вопросы: %s. Ответы на вопросы одного участника получат все участники.', [
      I(b, 'tech_contact')])]);
  }
  bloki.push(['p', 'Ответ — по форме ниже, строка на поле. Не знаете — оставьте поле пустым.']);
  bloki.push(['h', 2, 'Форма ответа']);
  bloki.push(['kv', polya_formy.map(([k, podskazka]) => [k, '', podskazka])]);
  return D([['tip', 'otchet'], ['vid', pct('Запрос цены · %s · %s', [I(Z, 'event_ref'), or(G(b, 'company'), 'покупатель')])],
    ['zagolovok', zag], ['sut', sut], ['bloki', bloki], ['kolontitul', pct('Запрос цены %s', [I(Z, 'event_ref')])],
    ['shtamp', [['Запрос', I(Z, 'event_ref')], ['Дата', segodnya.strftime('%d.%m.%Y')],
      ['Ответ до', T(srok) ? OF.data_gost(srok) : ''], ['Покупатель', or(G(b, 'company'), '')],
      ['Площадка', or(G(Z, 'site'), '')]]],
    ['otpravitelyu', ['Это вложение к письму поставщику. Кандидаты, цена нынешнего поставщика и расчёт спроса '
      + 'сюда не входят — они остаются у вас.', 'Отправляете вы сами: программа ничего не отправляет.']],
    ['otpravitelyu_zag', 'Закупщику — в пакет не входит и на печать не выходит']]);
}

// ---------------------------------------------------------------- письма поставщику

/** Письмо по тем же строкам, что в черновике письма: обращение, абзацы, список недостающего. */
function pismo_doc(Z, c, uslovia, telo, segodnya, tema) {
  const bloki = [];
  let spisok = [];
  for (let s of telo) {
    s = str.strip(s);
    if (s.startsWith('- ')) {
      spisok.push(s.slice(2));
      continue;
    }
    if (spisok.length) {
      bloki.push(['ul', spisok]);
      spisok = [];
    }
    if (!s) continue;
    if (['Добрый день', 'Здравствуйте'].includes(str.rstrip(s, '!'))) bloki.push(['obrashchenie', s]);
    else bloki.push(['p', s]);
  }
  if (spisok.length) bloki.push(['ul', spisok]);
  if (T(G(or(G(Z, 'buyer'), D([])), 'company'))) bloki.push(['p', pct('С уважением, %s.', [Z.buyer.company])]);
  const komu = [or(G(c, 'name'), '')];
  if (str.strip(strPy(or(G(c, 'email'), '')))) komu.push(I(c, 'email'));
  const otpr = [];
  if (uslovia.length) {
    otpr.push(pct('■ **Задержано:** %s. Пока это не исправлено, не отправляйте.', [uslovia.join('; ')]));
  } else {
    otpr.push(pct('Готово к отправке. Отправляете вы сами, со своей почты%s.', [
      str.lower(telo.join(' ')).includes('вложени') ? '; запрос цены приложите' : '']));
  }
  otpr.push('Номер письма впишите по своему журналу. Отправили — скажите, кому и какого числа.');
  return D([['tip', 'pismo'], ['blank', _blank(Z, komu, segodnya)], ['zagolovok', tema], ['bloki', bloki],
    ['kolontitul', pct('Запрос цены %s · %s', [I(Z, 'event_ref'), or(G(c, 'name'), '')])],
    ['otpravitelyu', otpr], ['otpravitelyu_zag', 'Отправителю — в письмо не входит и на печать не выходит']]);
}

Object.assign(E, { papka, vypustit, korotko, q, _blank, paket_doc, pismo_doc });

// ---------------------------------------------------------------- сравнение ответов

const _rang_slovom = (n) => (Object.prototype.hasOwnProperty.call(E.PORYADOK, n) ? E.PORYADOK[n] : pct('%d-й', [n]));

/** Сумма для столбца: цена за единицу × количество; цена всей партии — как названа, но вне ранга. → [сумма, вне]. */
function _summa(s) {
  if (G(s, 'summa') !== null) return [s.summa, false];
  const b = I(s, 'b');
  if (ravno(G(b, 'unit_price_null_reason'), 'за партию')) {
    let x;
    try {
      x = RZ.pervoe_chislo(strPy(or(G(b, 'as_quoted'), '')));   // общий разбор: спорное число — не цена
    } catch (e) {
      if (!(e instanceof RZ.Otkaz)) throw e;
      x = null;
    }
    if (x !== null) return [x, true];
  }
  return [null, true];
}

/** [готово к, нужно к] по сроку первой партии от события; не посчитать — None. */
function srok_gotovnosti(Z, zapis, srok_fn, gotovo_fn, data_fn) {
  const dl = or(G(Z, 'delivery'), D([]));
  const s = srok_fn(or(G(I(I(zapis, 'breaks'), 0), 'lead_time_first_article'), ''));
  const nuzhno = data_fn(G(dl, 'first_article_by')), start = data_fn(G(dl, 'start_date'));
  if (!s || !T(nuzhno) || !T(start)) return null;
  return [gotovo_fn(start, s), nuzhno];
}

function vyvod_sroka(imya, gotovo, nuzhno) {
  const d = OF.dney_mezhdu(gotovo, nuzhno);
  if (d === null) return null;
  if (d === 1) return pct('%s успевает на день раньше нужного', [imya]);
  if (d > 0) return pct('%s успевает на %d %s раньше нужного', [imya, d, OF.forma(d, 'день', 'дня', 'дней')]);
  if (d === 0) return pct('%s успевает день в день', [imya]);
  return pct('%s опаздывает на %d %s', [imya, -d, OF.forma(-d, 'день', 'дня', 'дней')]);
}

E.ISO_RX = re.compile(String.raw`(\d{4})-(\d{2})-(\d{2})`);

/** 2026-12-24 → 24.12.2026 в строке. */
const _daty = (t) => E.ISO_RX.sub((m) => pct('%s.%s.%s', [m.group(3), m.group(2), m.group(1)]), t);

const _s_bolshoy = (t) => (t ? str.upper(o.srez(t, 0, 1)) + o.srez(t, 1) : t);

/** str.partition(sep) */
function partition(s, sep) {
  const i = s.indexOf(sep);
  return i < 0 ? [s, '', ''] : [s.slice(0, i), sep, s.slice(i + sep.length)];
}

const RX_NET_CENY = re.compile(String.raw`нет цены за единицу(?: \((.*)\))?$`);
const RX_MOQ_BOLSHE = re.compile(String.raw`минимальная партия (.+?) больше .+ — цена не покупает это количество$`);

/** Причины «вне ранга» для страницы: «нет цены за кг, продаёт от 1 т» вместо записи программы. */
function vne_slovami(prichiny, uom) {
  const out = [];
  for (const p of prichiny) {
    let m = RX_NET_CENY.match(p);
    if (m) {
      out.push(pct('нет цены за %s', [uom]));
      continue;
    }
    m = RX_MOQ_BOLSHE.match(p);
    if (m) {
      out.push(pct('продаёт от %s', [re.sub(String.raw`\s*\(.*\)$`, '', m.group(1))]));
      continue;
    }
    out.push(p);
  }
  return out.join(', ');
}

/** Открытое у поставщика («условие — довод» из записи программы) — фразой для человека. */
function otkrytoe_slovami(oo, uom) {
  const [usl, , dovod] = partition(oo, ' — ');
  if (usl === 'цена сопоставима' && dovod.startsWith('не хватает: ')) {
    const chasti = dovod.slice('не хватает: '.length).split(', ').map((x) => re.sub(
      String.raw`^цена за единицу при (.+?) \(за партию\)$`, pct(String.raw`цена за %s на \1: названа только сумма за партию`, [uom]), x));
    return chasti.length === 1 ? _s_bolshoy(chasti.join('; ')) : pct('Не хватает: %s', [chasti.join('; ')]);
  }
  if (usl === 'срок укладывается') {
    if (dovod === 'срок первой партии не назван от события') return 'Срок первой партии: не сказано, от какого события считать';
    if (dovod.startsWith('не сопоставлен: ')) return pct('Срок не с чем сравнить: %s', [dovod.slice('не сопоставлен: '.length)]);
    if (dovod.endsWith(' — не успевает')) return pct('Не успевает: %s', [_daty(dovod.slice(0, -' — не успевает'.length))]);
  }
  if (usl === 'требования приняты') {
    if (dovod.startsWith('исключения: ')) return pct('Требования приняты не все: %s', [dovod.slice('исключения: '.length)]);
    return 'О требованиях к качеству в ответе ничего не сказано';
  }
  if (usl.startsWith('поставщик одобрен')) {
    if (dovod.startsWith('переаттестация до работы: ')) {
      return pct('Не одобрен; переаттестация до работы: %s', [dovod.slice('переаттестация до работы: '.length)]);
    }
    return 'Не одобрен, переаттестация не названа';
  }
  const i = oo.indexOf(' — ');
  return _daty(_s_bolshoy(i < 0 ? oo : oo.slice(0, i) + ': ' + oo.slice(i + 3)));
}

/** Ячейка цены для листа: НДС — своей строкой, рубли знаком; цена партии — «не названа». */
function yacheyka_slovami(t, za_edinicu) {
  if (za_edinicu) return re.sub(String.raw` \+ НДС [\d,]+ %$`, '', t).split(' руб.').join(' ₽');
  if (t.startsWith('не за единицу: ')) return pct('○ не названа: %s', [t.slice('не за единицу: '.length)]);
  return '○ ' + t;
}

/** Кого брать на каком объёме и на сколько дешевле следующего — из таблиц сравнения. */
function zagolovok_sravneniya(Z, tablicy, B) {
  const part = I(Z, 'part');
  const chto = T(G(part, 'catalog_item')) ? I(part, 'number') : or(G(part, 'name'), I(part, 'number'));
  const chasti = [];
  for (const t of tablicy) {
    if (!T(t.rek)) {
      chasti.push(pct('на %s рекомендации нет — %s', [q(t.b), t.pochemu_net]));
      continue;
    }
    const best = t.stroki.find((s) => s.inn === t.rek);
    const ost = sorted(t.stroki.filter((s) => s.inn !== t.rek && G(s, 'cena') !== null
      && ravno(s.zapis.currency, best.zapis.currency) && G(s, 'summa') !== null), (s) => s.cena);
    let f = pct('на %s — %s', [q(t.b), korotko(I(I(B, t.rek), 'supplier_name'))]);
    if (ost.length && G(best, 'summa') !== null && N(ost[0].summa) > N(best.summa)) {
      f += pct(', дешевле следующего на %s', [OF.dengi(N(ost[0].summa) - N(best.summa), 0)]);
    }
    chasti.push(f);
  }
  return pct('%s: %s', [chto, chasti.join('; ')]);
}

Object.assign(E, { _rang_slovom, _summa, srok_gotovnosti, vyvod_sroka, _daty, _s_bolshoy, vne_slovami, otkrytoe_slovami,
  yacheyka_slovami, zagolovok_sravneniya });

function sravnenie_doc(Z, B, tablicy, gotov, cifry, molchat, rekomendovano, vybor_zapis, segodnya, k, srok_fn, gotovo_fn,
  data_fn, yacheyka_ceny, moq_slova, nf_pisma, otpravleno = null) {
  const ref = I(Z, 'event_ref');
  const Bz = (i) => I(B, i);
  const otkr = (i) => I(I(gotov, i), 1);
  let zag = zagolovok_sravneniya(Z, tablicy, B);
  const s_ogovorkami = rekomendovano.filter((i) => otkr(i).length);
  if (s_ogovorkami.length) zag += ', но с оговорками';
  const sut = [];
  for (const i of rekomendovano) {
    if (ravno(Bz(i).approval_status, 'approved_single_source')) {
      sut.push(pct('%s — единственный одобренный поставщик.', [korotko(Bz(i).supplier_name)]));
    }
  }
  for (const i of s_ogovorkami) {
    const n = otkr(i).length;
    sut.push(pct('У поставщика %s %s %s — они ниже.', [korotko(Bz(i).supplier_name), n,
      OF.forma(n, 'открытый вопрос', 'открытых вопроса', 'открытых вопросов')]));
  }
  sut.push('Рекомендация предварительная, решает закупщик.');
  // столбцы: суммы всех объёмов в одном масштабе
  const gruppy = [];
  for (const t of tablicy) {
    const st = [];
    // столбцы по рангу: первый — слева, вне ранга — в конце
    for (const s of sorted(t.stroki, (x) => [!T(G(x, 'rang')) || T(G(x, 'vne')), or(G(x, 'rang'), 0)])) {
      const z = s.zapis;
      const [summa, vne] = _summa(s);
      let verdikt;
      if (T(G(s, 'rang')) && !T(G(s, 'vne'))) {
        verdikt = pct('%s по рангу%s', [_rang_slovom(s.rang), s.inn === t.rek && otkr(s.inn).length ? ', предварительно' : '']);
      } else {
        verdikt = pct('○ вне ранга: %s', [vne_slovami(or(G(s, 'vne'), []), I(t.b, 'uom')) || pct('нет цены за %s', [I(t.b, 'uom')])]);
      }
      let pod;
      if (G(s.b, 'unit_price') !== null) pod = pct('%s за %s', [OF.dengi(s.b.unit_price), I(t.b, 'uom')]);
      else if (summa !== null) pod = 'за всю партию';
      else pod = 'цены нет';
      st.push(D([['imya', korotko(z.supplier_name)], ['summa', summa], ['summa_pod', pod], ['vybran', s.inn === t.rek],
        ['nesravnim', vne || G(s, 'cena') === null], ['verdikt', verdikt]]));
    }
    gruppy.push(D([['zag', q(t.b)], ['pod', pct('сумма%s, ₽%s', [k === true ? ' без НДС' : '',
      tablicy.length > 1 ? ' — объёмы в одном масштабе' : ''])], ['stolbcy', st]]));
  }
  let bloki = [['stolbcy', D([['gruppy', gruppy]])]];
  for (const i of rekomendovano) {
    if (ravno(Bz(i).approval_status, 'approved_single_source')) {
      bloki.push(['metka', 'stop', pct('**Запасного поставщика нет.** Одобрен только %s (ИНН %s).', [Bz(i).supplier_name,
        Bz(i).supplier_inn])]);
    }
  }
  if (vybor_zapis) {
    bloki.push(['metka', 'info', pct('**Выбор уже записан:** %s, %s, %s. Запись не меняется, пока вы не решите заново.', [
      vybor_zapis.kto_vybran, vybor_zapis.by, vybor_zapis.at])]);
  }
  // конкурентный лист: поставщики столбцами, условия строками
  const inns = o.keys(B);
  let h = 'Конкурентный лист';
  const pobed_cena = rekomendovano.filter((i) => otkr(i).length);
  if (pobed_cena.length === 1) h += pct(': %s выигрывает в цене, но не в условиях', [korotko(Bz(pobed_cena[0]).supplier_name)]);
  const stroki = [];
  const ryad = (nazv, fn) => stroki.push([nazv].concat(inns.map(fn)));
  ryad('Одобрение', (i) => or(G(D([['approved', 'одобрен'], ['approved_single_source', '■ единственный одобренный']]),
    Bz(i).approval_status), '▲ не подтверждён'));
  for (const t of tablicy) {
    const po_inn = {};
    for (const s of t.stroki) po_inn[s.inn] = s;
    ryad(pct('Цена за %s%s, %s', [I(t.b, 'uom'), k === true ? ' без НДС' : '', q(t.b)]),
      (i) => yacheyka_slovami(yacheyka_ceny(po_inn[i]), G(po_inn[i].b, 'unit_price') !== null));
  }
  const b0 = tablicy.length ? tablicy[0].b : D([['qty', 0], ['uom', '']]);
  ryad('Минимальная партия', (i) => (G(Bz(i), 'moq') !== null ? moq_slova(Bz(i), I(b0, 'uom')) : '○ не указано'));
  ryad('Оснастка', (i) => (G(Bz(i), 'tooling_price') !== null
    ? (ravno(Bz(i).tooling_price, 0) ? 'не нужна' : OF.dengi(Bz(i).tooling_price))
    : (T(Bz(i).tooling_in_unit_price) ? 'в цене детали' : '○ не указано')));
  const srok_yach = (i) => {
    const t = G(I(Bz(i).breaks, 0), 'lead_time_first_article');
    if (!T(t)) return '○ не указано';
    return srok_fn(t) ? t : pct('○ «%s», без точки отсчёта', [t]);
  };
  ryad('Срок первой партии', srok_yach);
  ryad('Требования', (i) => str.rstrip(I(D([['accepted_all', 'приняты все'],
    ['accepted_with_exceptions', pct('▲ с исключениями: %s', [o.seq(or(G(Bz(i), 'clause_exceptions'), [])).join('; ')])],
    ['not_stated', '○ не сказано']]), Bz(i).quality_clause_acceptance), ': '));
  ryad('Цена действует до', (i) => (T(Bz(i).validity_until) ? OF.data_gost(Bz(i).validity_until) : '○ не указано'));
  ryad('НДС', (i) => or(G(D([['плательщик', pct('%s %% сверху', [OF.chislo(or(G(Bz(i), 'vat_rate'), 0))])],
    ['не облагается', 'не облагается']]), Bz(i).vat_status), '○ не указан'));
  ryad('Готовность ответа', (i) => (!otkr(i).length ? 'готов к рассмотрению' : 'предварительный'));
  const vyb = rekomendovano.length === 1 ? inns.indexOf(rekomendovano[0]) + 1 : null;
  bloki.push(['h', 2, h], ['table', D([['shapka', [''].concat(inns.map((i) => Bz(i).supplier_name))], ['stroki', stroki],
    ['vybran', vyb], ['chislovye', []]])],
  ['p', pct('Цены сравниваем %s.', [k === true ? 'без НДС: НДС поставщика предприятие принимает к вычету'
    : k === false ? 'с НДС: к вычету его не принимаем' : 'как названы: НДС у всех одинаковый']), 'small']);
  for (const t of tablicy) for (const p of t.primechaniya) bloki.push(['metka', 'vnimanie', p]);
  // срок: успевает ли и на сколько дней
  let sroki = [];
  const net_sroka = [];
  for (const i of inns) {
    const r = srok_gotovnosti(Z, Bz(i), srok_fn, gotovo_fn, data_fn);
    if (r) sroki.push([i, r]);
    else net_sroka.push(i);
  }
  if (sroki.length) {
    sroki = sorted(sroki, (x) => !rekomendovano.includes(x[0]));   // рекомендованные — первыми
    const v = sroki.map(([i, r]) => vyvod_sroka(korotko(Bz(i).supplier_name), ...r)).filter((x) => x).join('; ');
    const dl = or(G(Z, 'delivery'), D([]));
    const tekst = [pct('Первая партия нужна к %s.', [OF.data_gost(G(dl, 'first_article_by'))])];
    for (const [i, [gotovo]] of sroki) {
      tekst.push(pct('%s будет готов к %s, если считать от %s %s.', [korotko(Bz(i).supplier_name), gotovo.strftime('%d.%m.%Y'),
        or(G(dl, 'start_event'), 'начала'), OF.data_gost(G(dl, 'start_date'))]));
    }
    for (const i of net_sroka) {
      tekst.push(pct('У поставщика %s срок не привязан к событию, проверить его нельзя.', [korotko(Bz(i).supplier_name)]));
    }
    bloki.push(['h', 2, v ? pct('Срок: %s', [v]) : 'Срок'], ['p', tekst.join(' ')]);
  }
  const uom = I(b0, 'uom');
  for (const i of inns) {
    if (otkr(i).length) {
      bloki.push(['h', 2, pct('Что открыто у поставщика %s', [korotko(Bz(i).supplier_name)])]);
      bloki.push(['ul', otkr(i).map((x) => pct('▲ %s.', [otkrytoe_slovami(x, uom)]))]);
    }
  }
  if (nf_pisma.length) {
    bloki.push(['p', pct('Ответ не по форме: письмо с просьбой переоформить его (%s) лежит в разделе «Закупки».', [
      nf_pisma.join(', ')]), 'ink2']);
  }
  if (molchat.length) {
    bloki.push(['h', 2, 'Без ответа'], ['ul', molchat.map((m) => pct('○ %s', [m]))], ['p', 'Ждать ли их — решаете вы.', 'small']);
  }
  bloki.push(['h', 2, 'Как посчитаны суммы'],
    ['ul', cifry.filter((c) => !c.startsWith('ответов ')).map((c) => _daty(c).split(' руб.').join(' ₽')), 'melko']);
  const istochniki = o.values(B).map((z) => pct('%s — %s', [korotko(z.supplier_name), z.source_ref]));
  bloki.push(['h', 2, 'Откуда ответы'],
    ['p', pct('Получено ответов: %d из %d.', [inns.length, otpravleno || inns.length]), 'small'], ['ul', istochniki, 'melko']);
  const budushchie = o.values(B).filter((z) => T(G(z, 'received_at_from_future')));
  if (budushchie.length) {
    let kto;
    if (budushchie.length === inns.length && inns.length > 1) kto = inns.length === 2 ? 'Оба ответа датированы' : 'Все ответы датированы';
    else if (budushchie.length === 1) kto = pct('Ответ %s датирован', [korotko(budushchie[0].supplier_name)]);
    else kto = pct('Ответы %s датированы', [budushchie.map((z) => korotko(z.supplier_name)).join(', ')]);
    bloki.push(['metka', 'vnimanie', pct('%s позже сегодняшнего дня, %s. Дате ответа не верим и срок действия цены '
      + 'от неё не считаем.', [kto, segodnya.strftime('%d.%m.%Y')])]);
  }
  return D([['tip', 'otchet'], ['chernovik', vybor_zapis ? null : 'Черновик: решает и подписывает закупщик'],
    ['vid', pct('Сравнение ответов поставщиков · внутреннее · %s · %s', [ref, segodnya.strftime('%d.%m.%Y')])],
    ['zagolovok', zag], ['sut', sut.join(' ')], ['bloki', bloki],
    ['kolontitul', pct('Сравнение ответов %s · внутреннее', [ref])],
    ['shtamp', [['Документ', 'Сравнение ответов'], ['Запрос', ref], ['Дата', segodnya.strftime('%d.%m.%Y')],
      ['Составил', ''], ['Решил', vybor_zapis ? vybor_zapis.by : ''], ['Состояние', vybor_zapis ? 'выбор записан' : 'черновик']]]]);
}

E.sravnenie_doc = sravnenie_doc;
