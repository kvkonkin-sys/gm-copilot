'use strict';
// Документы качества для людей на JS — перенос vid.py (эталон — он, рядом): уведомление заказчику, акт о
// несоответствии, 8D внутренний и пакет 8D для заказчика — в «Документы/Качество» (HTML, PDF печатью браузера, DOCX).
// Все выводы на странице — из записи кодом.
const fs = require('fs');
const path = require('path');
const o = require(path.join(__dirname, 'obshchee.cjs'));
const naruzhu = require(path.join(__dirname, 'naruzhu.cjs'));
const reestr = require(path.join(__dirname, 'reestr.cjs'));
const of = require(path.join(__dirname, 'oformlenie.cjs'));

const { pyStr, PyFloat, re, str, dt, ospath } = o._sovm;
const { D, T, N, g, I, own, pct, pset, sorted, sortedSet, jeChislo, ravno } = o;
const A = () => require(path.join(__dirname, 'akt.cjs'));
const K = () => require(path.join(__dirname, 'capa.cjs'));
const recurrence = () => require(path.join(__dirname, 'recurrence.cjs'));

const E = module.exports;

E.VID = 'Качество';
E.GDE = { installed_at_customer: 'у вас, уже в изделиях', at_customer: 'у вас, получено', in_transit: 'в пути к вам',
  wip_at_machine: 'у станка, незавершённое производство', finished_goods: 'склад готовой продукции' };
E.GDE_KRATKO = { installed_at_customer: 'в изделиях', at_customer: 'у вас', in_transit: 'в пути', wip_at_machine: 'у станка',
  finished_goods: 'на складе' };
E.GDE_VNUTR = { installed_at_customer: 'у заказчика, в изделиях', at_customer: 'у заказчика', in_transit: 'в пути к заказчику',
  wip_at_machine: 'у станка', finished_goods: 'на складе' };

const isupper1 = (ch) => ch !== '' && str.lower(ch) !== ch && str.upper(ch) === ch;

// ---------------------------------------------------------------- общее

/** Профиль предприятия (договор enterprise-profile): название и кто подписывает. Нет — пусто, без догадок. */
function profil() {
  for (const put of [ospath.join(o.BAZA, '_Моды', 'enterprise', 'profile.json'), ospath.join('.enterprise', 'profile.json')]) {
    if (ospath.isfile(put)) {
      try {
        const d = o.jsonLoads(o.chitatTekst(put));
        return o.isDict(d) ? d : D([]);
      } catch (e) {
        if (e instanceof o._sovm.PyError || o.oshibkaOs(e)) return D([]);
        throw e;
      }
    }
  }
  return D([]);
}

const RX_SLOVO_FIO = re.compile('[А-ЯЁA-Z][а-яёa-z-]+');

/** «Сидоренко Олег Викторович, начальник производства» → [«Начальник производства», «О. В. Сидоренко»]. */
function podpis(pr) {
  const s = str.strip(g(pr, 'filled_by') || '');
  if (!s) return null;
  const i = s.indexOf(',');
  const imya = i < 0 ? s : s.slice(0, i), dolzh = i < 0 ? '' : s.slice(i + 1);
  const slova = str.split(imya);
  let fio = str.strip(imya);
  if (slova.length >= 2 && slova.slice(0, 3).every((x) => RX_SLOVO_FIO.fullmatch(x))) {
    fio = pct('%s %s', [slova.slice(1, 3).map((x) => o.srez(x, 0, 1) + '.').join(' '), slova[0]]);
  }
  return [o.zaglavnaya(str.strip(dolzh)), fio];
}

/** Минуты → «1 сутки 20 часов», «6 часов 17 минут». */
function dlitelnost(minut) {
  minut = Math.trunc(N(minut));
  const sut = Math.floor(minut / (24 * 60)), ost = minut - sut * 24 * 60;
  const chas = Math.floor(ost / 60), mi = ost % 60;
  const chasti = [];
  if (sut) chasti.push(pct('%d %s', [sut, of.forma(sut, 'сутки', 'суток', 'суток')]));
  if (chas) chasti.push(pct('%d %s', [chas, of.forma(chas, 'час', 'часа', 'часов')]));
  if (mi && !sut) chasti.push(pct('%d %s', [mi, of.forma(mi, 'минуту', 'минуты', 'минут')]));
  return chasti.join(' ') || '1 минуту';
}

function minut_posle(akt, srok) {
  if (!T(srok)) return 0;
  if (typeof srok === 'string') srok = dt.PyDateTime.fromisoformat(srok);
  return Math.floor(o.seychas_v(akt).sub(srok).total_seconds() / 60);
}

/** «2026-12-05T14:30:00+04:00» → «05.12.2026 14:30». */
function vremya(v) {
  if (!T(v)) return '';
  if (typeof v === 'string') v = dt.PyDateTime.fromisoformat(v);
  return v.strftime('%d.%m.%Y %H:%M');
}

function _znakov(x) {
  const s = str.rstrip(pct('%.6f', [new PyFloat(N(x))]), '0');
  return s.includes('.') ? s.split('.')[1].length : 0;
}

/** Замеры одной характеристики (первой записанной) и сколько из них вне допуска. */
function zamery(akt) {
  let m = (g(akt, 'measurements') || []).filter((x) => jeChislo(g(x, 'measured')) && jeChislo(g(x, 'lower'))
    && jeChislo(g(x, 'upper')));
  if (!m.length) return null;
  const har = I(m[0], 'characteristic');
  const m0 = m[0];
  m = m.filter((x) => ravno(x.characteristic, har) && ravno(x.lower, m0.lower) && ravno(x.upper, m0.upper));
  const vne = m.filter((x) => !(N(x.lower) <= N(x.measured) && N(x.measured) <= N(x.upper)));
  return D([['har', har], ['niz', m0.lower], ['verh', m0.upper], ['uom', g(m0, 'uom') || 'мм'], ['vse', m], ['vne', vne],
    ['znakov', Math.max(...m.map((x) => _znakov(x.measured)).concat([_znakov(m0.lower), _znakov(m0.upper)]))]]);
}

function _znakov_zamerov(akt) {
  const z = zamery(akt);
  return z ? z.znakov : 3;
}

const kavychki = (imya) => ((imya || '').includes('«') ? imya : pct('«%s»', [imya]));

const RX_PROVERENO = re.compile(String.raw`проверен\w*\s+(\d+)\s*(?:шт|дет)`, re.I);

/** Сколько деталей проверено — словами находки («проверено 20 шт»); не сказано — None. */
function provereno(akt) {
  const m = RX_PROVERENO.search(g(akt, 'condition_found') || '');
  return m ? Number(m.group(1)) : null;
}

const RX_OBOZN = re.compile(String.raw`\d+(?:[.,]\d+)?\s*[A-Za-z]{1,2}\d{1,2}`);

/** «Диаметр 25H7» → «25H7»; без обозначения — как есть. */
function imya_haraktetistiki(har) {
  const m = RX_OBOZN.search(har || '');
  return m ? m.group(0).split(' ').join('') : (har || '');
}

const vne_shtuk = (akt, z) => (jeChislo(g(akt, 'qty_found')) ? Math.trunc(N(akt.qty_found)) : z.vne.length);

/** Поле допуска и замеры; квадраты проверенных деталей — если находка назвала, сколько проверено. */
function blok_dopuska(akt, z, vnutr = false) {
  const prov = provereno(akt);
  const vne_sht = vne_shtuk(akt, z);
  const d = D([['velichina', z.har], ['ed', z.uom], ['niz', z.niz], ['verh', z.verh], ['imya', imya_haraktetistiki(z.har)],
    ['znakov', z.znakov], ['zamery', z.vse.map((x, i) => [pct('замер %d', [i + 1]), x.measured])]]);
  const podp = [];
  if (prov && vne_sht <= prov) {
    pset(d, 'proshli', prov);
    pset(d, 'vne', vne_sht);
    podp.push(pct('Проверено %d %s, вне допуска %d.', [prov, of.forma(prov, 'деталь', 'детали', 'деталей'), vne_sht]));
  }
  if (z.vne.length) {
    const nad = z.vne.filter((x) => N(x.measured) > N(z.verh)).map((x) => N(x.measured) - N(z.verh));
    const pod = z.vne.filter((x) => N(x.measured) < N(z.niz)).map((x) => N(z.niz) - N(x.measured));
    for (const [spisok, slovo] of [[nad, 'над верхней границей'], [pod, 'под нижней границей']]) {
      if (spisok.length) {
        const a = Math.min(...spisok), b = Math.max(...spisok);
        const rz = Math.abs(a - b) < 1e-12 ? of.chislo(a, z.znakov, false)
          : pct('от %s до %s', [of.chislo(a, z.znakov, false), of.chislo(b, z.znakov, false)]);
        podp.push(pct('%s — %s %s %s.', [slovo.startsWith('над') ? 'Превышение' : 'Недобор', rz, z.uom, slovo]));
      }
    }
  }
  if (vnutr) {
    const pribory = sortedSet(z.vse.map((x) => g(x, 'gage') || '')).filter((x) => x !== '');
    if (pribory.length) podp.push(pct('Прибор: %s.', [pribory.join(', ')]));
  }
  if (podp.length) pset(d, 'podpis', podp.join(' '));
  return ['dopusk', d];
}

E.RODIT = { 1: 'одной', 2: 'двух', 3: 'трёх', 4: 'четырёх', 5: 'пяти', 6: 'шести', 7: 'семи', 8: 'восьми', 9: 'девяти',
  10: 'десяти' };

const RX_UPD = re.compile(String.raw`УПД\s*№\s*[\w/-]+(?:\s+от\s+\d{2}\.\d{2}\.\d{4})?`);

/** «УПД № 1184 от 03.12.2026» — документ поставки из записи мест «у заказчика»; не назван — None. */
function upd_postavki(akt, zak = null) {
  for (const m of g(akt, 'containment') || []) {
    if (g(m, 'location') === 'at_customer' && (zak === null || g(m, 'customer') === zak)) {
      const r = RX_UPD.search(g(m, 'source_ref') || '');
      if (r) return r.group(0);
    }
  }
  return null;
}

Object.assign(E, { profil, podpis, dlitelnost, minut_posle, vremya, _znakov, zamery, _znakov_zamerov, kavychki, provereno,
  imya_haraktetistiki, blok_dopuska, upd_postavki });

/** Одна фраза о том, что не так, из замеров. */
function sut_otkloneniya(akt, z, postavka = null) {
  if (!z || !z.vne.length) return pct('%s.', [str.rstrip(I(akt, 'condition_found'), '.')]);
  const bolshe = z.vne.every((x) => N(x.measured) > N(z.verh));
  const menshe = z.vne.every((x) => N(x.measured) < N(z.niz));
  const kak = bolshe ? 'больше допуска' : menshe ? 'меньше допуска' : 'вне допуска';
  const vals = z.vne.map((x) => N(x.measured)).sort((a, b) => a - b);
  const rz = new Set(vals).size === 1 ? of.chislo(vals[0], z.znakov, false)
    : pct('%s–%s', [of.chislo(vals[0], z.znakov, false), of.chislo(vals[vals.length - 1], z.znakov, false)]);
  const granica = bolshe ? pct('при верхней границе %s %s', [of.chislo(z.verh, z.znakov, false), z.uom])
    : menshe ? pct('при нижней границе %s %s', [of.chislo(z.niz, z.znakov, false), z.uom])
      : pct('при допуске %s…%s %s', [of.chislo(z.niz, z.znakov, false), of.chislo(z.verh, z.znakov, false), z.uom]);
  const prov = provereno(akt);
  const vne_sht = vne_shtuk(akt, z);
  let skolko;
  if (prov && vne_sht <= prov) {
    const detaley = of.forma(prov, 'проверенной детали', 'проверенных деталей', 'проверенных деталей');
    if (vne_sht === z.vne.length) {
      skolko = pct('из %d %s у %s', [prov, detaley, own(E.RODIT, vne_sht) ? E.RODIT[vne_sht] : String(vne_sht)]);
    } else {
      skolko = pct('из %d %s вне допуска %d, %s', [prov, detaley, vne_sht, z.vne.length === 1 ? 'замер' : 'замеры']);
    }
  } else {
    skolko = pct('%s вне допуска', [of.skolko(z.vne.length, 'замер', 'замера', 'замеров')]);
  }
  return pct('%s у деталей %s%s %s: %s — %s %s %s.', [z.har, I(akt, 'part_number'),
    postavka ? pct(' из поставки по %s', [postavka]) : '', kak, skolko, rz, z.uom, granica]);
}

const RX_SKOBKI = re.compile(String.raw`\s*\([^()]*\)`);
const RX_V_SKOBKAH = re.compile(String.raw`\(([^()]*)\)`);
const nachalo_malo = (s) => str.lower(o.srez(s, 0, 1)) + o.srez(s, 1);

/** Требование для заказчика: документ без пометки, откуда он взят, характеристика со строчной. */
function trebovanie_naruzhu(rc) {
  const dok = str.strip(RX_SKOBKI.sub('', g(rc, 'document') || ''));
  const har = A().trebovanie_slovami(rc);
  return pct('%s, %s: %s', [nachalo_malo(dok), g(rc, 'locator') || '', nachalo_malo(har)]);
}

/** «Чертёж ВА.301.015, изм. 2 — архив ОГТ, со слов начальника производства.» — отправителю. */
function otkuda_trebovanie(rc) {
  const m = RX_V_SKOBKAH.search(g(rc, 'document') || '');
  return m ? pct('%s — %s.', [str.strip(RX_SKOBKI.sub('', I(rc, 'document'))), m.group(1)]) : '';
}

E.RODIT_DOK = { 'рекламация': 'рекламации', 'выгрузка': 'выгрузки', 'накладная': 'накладной', 'письмо': 'письма',
  'акт': 'акта', 'журнал': 'журнала', 'протокол': 'протокола', 'отчёт': 'отчёта', 'запись': 'записи' };
const RX_1S = re.compile(String.raw`^1[СC]:\s*`);
const RX_DOK = re.compile(String.raw`^(?:УПД|ТН|ТТН|ТОРГ|М-15)\b`);

/** «рекламация ВА-Р-118; УПД № 1184 от 03.12.2026» → «из рекламации ВА-Р-118 и УПД № 1184 от 03.12.2026». */
function iz_dokumentov(osn) {
  const chasti = osn.split(';').filter((x) => str.strip(x)).map((x) => RX_1S.sub('', str.strip(x)));
  const out = [];
  for (const x of chasti) {
    const i = x.indexOf(' ');
    const slovo = i < 0 ? [x] : [x.slice(0, i), x.slice(i + 1)];
    const nizh = str.lower(slovo[0]);
    if (own(E.RODIT_DOK, nizh)) out.push(E.RODIT_DOK[nizh] + (slovo.length > 1 ? ' ' + slovo[1] : ''));
    else if (RX_DOK.match(x)) out.push(x);
    else return pct('Количество взято из записей: %s.', [chasti.join('; ')]);
  }
  return pct('Количество взято из %s.', [out.length > 1 ? out.slice(0, -1).join(', ') + ' и ' + out[out.length - 1] : out[0]]);
}

const RX_ISTOCHNIK = re.compile(String.raw`\s*\(источник:[^()]*(?:\([^()]*\)[^()]*)*\)`);
const bez_istochnika = (s) => str.strip(RX_ISTOCHNIK.sub('', s || ''));

function strochnaya(s) {
  if (s && !(o.dlina(s) > 1 && isupper1(o.srez(s, 1, 2)))) return nachalo_malo(s);
  return s;
}

function vypustit(doc, imya, formaty) {
  const papka = of.papka_dokumentov(ospath.abspath('.'), E.VID);
  return of.vypustit(doc, papka, of.imya_fayla(imya), formaty);
}

/** «уведомление — в папке «Документы», раздел «Качество»: HTML, PDF и DOCX» — без путей. */
function slovami(gotovo, net, chto) {
  const f = gotovo.map(([x]) => str.upper(x));
  let s = pct('%s — в папке «Документы», раздел «%s»: %s', [chto, E.VID,
    f.length > 1 ? f.slice(0, -1).join(', ') + ' и ' + f[f.length - 1] : I(f, 0)]);
  for (const [x, prich] of net) s += pct('; %s не собран: %s', [str.upper(x), prich]);
  return s;
}

/** Всё, что видит заказчик, одной строкой — для проверки перед отправкой. */
function tekst_bloka(doc) {
  const out = [g(doc, 'zagolovok') || '', g(doc, 'sut') || ''];
  const obhod = (x) => {
    if (typeof x === 'string') out.push(x);
    else if (jeChislo(x)) out.push(pyStr(x));
    else if (o.isDict(x)) o.values(x).forEach(obhod);
    else if (Array.isArray(x)) x.forEach(obhod);
  };
  obhod(g(doc, 'bloki') || []);
  return out.filter((s) => s).join('\n');
}

const proverit_naruzhu = (doc, zag, kont) => naruzhu.proverit(pct('=== %s — МОЖНО ОТПРАВЛЯТЬ ===\n%s\n=== КОНЕЦ ===', [
  zag, tekst_bloka(doc)]), kont)[1];

Object.assign(E, { sut_otkloneniya, trebovanie_naruzhu, otkuda_trebovanie, iz_dokumentov, bez_istochnika, strochnaya, vypustit,
  slovami, tekst_bloka, proverit_naruzhu });

// ---------------------------------------------------------------- уведомление

const RX_OT = re.compile(String.raw`\s+от\s+.*$`);

function uvedomlenie(akt, zak, uslovnoe, n) {
  const pr = profil();
  const rc = g(akt, 'requirement_cited') || D([]);
  const z = zamery(akt);
  const u = I(akt, 'containment').filter((m) => g(m, 'customer') === zak);
  const nomer = pct('%s/%d', [I(akt, 'ncr_ref'), n]);
  const prosba = 'Просим изолировать полученные детали и не пускать их в производство.';
  const upd = upd_postavki(akt, zak);
  const sut = sut_otkloneniya(akt, z, upd) + ' ' + (uslovnoe ? 'Если проверка подтвердит отгрузку в ваш адрес, просим '
    + 'изолировать полученные детали и не пускать их в производство.' : prosba);
  let bloki = [];
  if (z) bloki.push(blok_dopuska(akt, z));
  bloki.push(['obrashchenie', 'Уважаемые коллеги!']);
  bloki.push(['p', pct('Сообщаем о несоответствии продукции, поставленной в ваш адрес%s.', [
    uslovnoe ? ' (если проверка подтвердит отгрузку)' : ''])]);
  const kv = [['Деталь', pct('%s, %s', [I(akt, 'part_number'), A().redakciya_chertezha(g(akt, 'part_revision'))
    .split('чертёж изм.').join('чертёж, изменение')])]];
  kv.push(['Несоответствие', strochnaya(str.rstrip(I(akt, 'condition_found'), '.'))]);
  if (T(rc)) kv.push(['Требование', trebovanie_naruzhu(rc)]);
  bloki.push(['kv', kv]);
  const cifry = [];
  for (const [mesta, slova] of [[['at_customer'], 'получено вами' + (upd ? pct(' по %s', [RX_OT.sub('', upd)]) : '')],
    [['in_transit'], 'в пути к вам']]) {
    const m = u.filter((x) => mesta.includes(I(x, 'location')));
    if (!m.length) continue;
    const prov = m.filter((x) => T(I(x, 'checked')));
    if (prov.length < m.length) {
      cifry.push(D([['chislo', '○ не проверено'], ['podpis', pct('%s — сообщим после проверки', [
        mesta[0] === 'in_transit' ? 'есть ли детали в пути к вам' : slova])]]));
    } else {
      const q = o.pySum(prov.map((x) => (T(g(x, 'qty')) ? x.qty : 0)))[0];
      cifry.push(D([['chislo', pct('%s %s', [o.ch(q), I(akt, 'uom')])], ['podpis', slova]]));
    }
  }
  const prov_n = provereno(akt);
  if (prov_n && jeChislo(g(akt, 'qty_found'))) {
    cifry.push(D([['chislo', pct('%d / %s', [prov_n, o.ch(akt.qty_found)])], ['podpis', 'проверено / вне допуска']]));
  } else if (jeChislo(g(akt, 'qty_found'))) {
    cifry.push(D([['chislo', pct('%s %s', [o.ch(akt.qty_found), I(akt, 'uom')])], ['podpis', 'найдено вне допуска']]));
  }
  if (cifry.length) bloki.push(['cifry', cifry]);
  bloki = bloki.concat([['h', 2, 'Просим'], ['prosim', ['Поместить полученные детали этой поставки в изолятор и не запускать их '
    + 'в производство.', 'Сообщить, установлены ли уже детали в изделия или отправлены дальше.']],
  ['p', 'Со своей стороны мы изолируем подозрительные детали везде, где они есть, и ищем причину. О результатах сообщим.']]);
  const otpr = [];
  const srok = g(g(akt, 'customer_deadlines') || D([]), zak);
  const okno = (g(akt, 'contract_windows') || []).find((w) => I(w, 'customer') === zak) || null;
  if (T(srok)) {
    const mi = minut_posle(akt, srok);
    const gde = okno ? pct('по договору, %s', [I(okno, 'locator')]) : 'по договору';
    if (mi > 0) {
      otpr.push(pct('■ **Срок прошёл.** Уведомить нужно было до %s %s. Акт записан %s, на %s позже. Отправляйте '
        + 'сразу.', [vremya(srok), gde, vremya(o.seychas_v(akt)), dlitelnost(mi)]));
    } else {
      otpr.push(pct('Уведомить нужно до %s %s — осталось %s.', [vremya(srok), gde, dlitelnost(-mi)]));
    }
  } else {
    otpr.push(pct('▲ **Срок неизвестен.** Условие об уведомлении в договоре с %s не нашлось — спросите, где '
      + 'записаны условия.', [kavychki(zak)]));
  }
  for (const m of u) {
    if (!T(I(m, 'checked')) && ['at_customer', 'in_transit'].includes(m.location)) {
      otpr.push(pct('○ Детали %s не проверены, и в письме так и сказано. Решите, кто и когда это сделает: %s.', [
        E.GDE_KRATKO[m.location], strochnaya(str.rstrip(I(m, 'action'), '.'))]));
    }
  }
  const osn = A().osnovanie_kolichestva(u);
  if (osn) otpr.push(iz_dokumentov(str.rstrip(osn, '.')));
  if (otkuda_trebovanie(rc)) otpr.push(otkuda_trebovanie(rc));
  if (uslovnoe) {
    otpr.push(pct('▲ **Условное.** Отправляйте, только если проверка найдёт отгрузку: %s', [
      g(akt, 'verify_shipment_action') || 'проверка отгрузки не названа']));
  }
  otpr.push('Отправляете вы сами, со своей почты, после проверки текста.');
  const blank = D([['org', g(pr, 'company') || ''], ['org_pod', T(g(akt, 'site')) ? pct('площадка «%s»', [akt.site]) : ''],
    ['komu', [zak, 'Служба качества']], ['data', o.seychas_v(akt).date().isoformat()], ['nomer', nomer]]);
  return D([['tip', 'pismo'], ['shirina', 880], ['blank', blank], ['kolontitul', nomer],
    ['zagolovok', pct('О несоответствии продукции по акту %s', [akt.ncr_ref])], ['sut', sut], ['bloki', bloki],
    ['podpis', podpis(pr) || ['', '']], ['otpravitelyu', otpr],
    ['otpravitelyu_zag', 'Отправителю — в письмо не входит и на печать не выходит']]);
}

Object.assign(E, { uvedomlenie });

// ---------------------------------------------------------------- акт

function akt_doc(akt) {
  const AA = A();
  const rc = g(akt, 'requirement_cited');
  const z = zamery(akt);
  const sost = reestr.status_akta(akt);
  const sl = { blocked: '■ стоит: требование не найдено', awaiting_approval: 'черновик, ждёт подтверждения',
    open: pct('подтверждён: %s, %s', [g(akt, 'approved_by'), vremya(g(akt, 'approved_at'))]) };
  const sost_sl = own(sl, sost) ? sl[sost] : sost;
  const uom = I(akt, 'uom');
  const zag = z ? pct('%s на %s вне допуска: под подозрением %s %s', [z.har, I(akt, 'part_number'), AA.kolvo(akt), uom])
    : pct('Несоответствие %s: под подозрением %s %s', [I(akt, 'part_number'), AA.kolvo(akt), uom]);
  const sut = [sut_otkloneniya(akt, z)];
  if (T(g(akt, 'escape_occurred'))) sut.push(pct('Детали ушли к заказчику: %s.', [I(akt, 'affected_customers').join(', ')]));
  else if (T(g(akt, 'escape_possible'))) sut.push(pct('Детали могли уйти к заказчику: %s.', [I(akt, 'possible_customers').join(', ')]));
  let bloki = [];
  if (z) bloki.push(blok_dopuska(akt, z, true));
  const cd = g(akt, 'customer_deadlines') || D([]);
  for (const zak of sorted(o.keys(cd))) {
    const mi = minut_posle(akt, cd[zak]);
    if (mi > 0) {
      bloki.push(['metka', 'stop', pct('**Срок уведомления %s прошёл.** Нужно было до %s; на момент записи акта — '
        + 'на %s позже.', [kavychki(zak), vremya(cd[zak]), dlitelnost(mi)])]);
    } else {
      bloki.push(['metka', 'info', pct('Уведомить %s — до %s.', [kavychki(zak), vremya(cd[zak])])]);
    }
  }
  for (const zak of (g(akt, 'affected_customers', []) || []).concat(g(akt, 'possible_customers', []) || [])) {
    if (!own(cd, zak)) bloki.push(['metka', 'vnimanie', pct('**Срок уведомления %s неизвестен:** в договоре окно не нашлось.', [kavychki(zak)])]);
  }
  if (g(akt, 'recurrence') === 'recurrence_prior_capa_failed') {
    bloki.push(['metka', 'vnimanie', '**Повтор после 8D.** Прежняя мера не удержалась или не была внедрена.']);
  }
  if (sost === 'blocked') {
    const s = g(akt, 'searched');
    bloki.push(['metka', 'stop', pct('**Акт стоит:** требование не найдено. Искали: %s.', [(T(s) ? s : ['—']).join('; ')])]);
  }
  const mesta = g(akt, 'containment') || [];
  const nepr = mesta.filter((m) => !T(I(m, 'checked')));
  const cifry = [D([['chislo', pct('%s %s', [AA.kolvo(akt), uom])], ['podpis', 'под подозрением']])];
  if (jeChislo(g(akt, 'qty_found'))) {
    cifry.push(D([['chislo', pct('%s %s', [o.ch(akt.qty_found), uom])], ['podpis', 'найдено'], ['vid', 'vnimanie']]));
  }
  const naydeno = o.pySum(mesta.filter((m) => T(m.checked)).map((m) => (T(g(m, 'qty')) ? m.qty : 0)))[0];
  cifry.push(D([['chislo', pct('%s %s', [o.ch(naydeno), uom])], ['podpis', 'найдено по местам']]));
  cifry.push(D([['chislo', nepr.length ? pct('%d из %d', [nepr.length, mesta.length]) : '0'], ['podpis', 'мест не проверено'],
    ['vid', nepr.length ? 'vnimanie' : null]]));
  bloki.push(['cifry', cifry]);
  const pnv = g(akt, 'part_number_verbatim');
  bloki.push(['h', 2, 'Что нашли'], ['kv', [
    ['Площадка', I(akt, 'site')],
    ['Деталь', pct('%s, %s%s', [akt.part_number, AA.redakciya_chertezha(g(akt, 'part_revision')),
      T(pnv) && pnv !== akt.part_number ? pct('; в источнике записано «%s»', [pnv]) : ''])],
    ['Заказ на производство', g(akt, 'production_wo') || 'не указан'],
    ['Партия', g(akt, 'lot_number') || 'не указана'], ['Операция', g(akt, 'operation') || 'не указана'],
    ['Кто нашёл, когда', pct('%s, %s', [I(akt, 'found_by'), vremya(I(akt, 'found_at'))])],
    ['Что нашли', I(akt, 'condition_found')],
    ['Находка на глаз', T(I(akt, 'is_subjective')) ? 'да, без чисел' : 'нет']]]);
  if (T(g(akt, 'measurements'))) {
    bloki.push(['table', D([['shapka', ['Характеристика', 'Измерено', 'Допуск', 'Прибор', 'Поверка до', 'Источник']],
      ['stroki', akt.measurements.map((m) => [I(m, 'characteristic'), pct('%s %s', [jeChislo(I(m, 'measured'))
        ? of.chislo(m.measured, _znakov_zamerov(akt), false) : o.ch(m.measured), I(m, 'uom')]),
      pct('%s (%s…%s)', [g(m, 'tolerance') || '—', o.ch(g(m, 'lower')), o.ch(g(m, 'upper'))]), I(m, 'gage'),
      g(m, 'gage_valid_until') || 'не указано', I(m, 'source_ref')])], ['chislovye', [1]]])]);
  }
  bloki.push(['h', 2, 'Требование']);
  if (T(rc)) {
    bloki.push(['p', pct('%s: %s, %s — %s.', [I(rc, 'source'), I(rc, 'document'), I(rc, 'locator'), AA.trebovanie_slovami(rc)])]);
    bloki.push(['p', pct('Изготовлено по: %s.', [g(akt, 'requirement_revision_built_to') || 'не указано — сверено с текущей ревизией']), 'ink2']);
  } else {
    bloki.push(['metka', 'stop', 'Требование не найдено.']);
  }
  bloki.push(['h', 2, pct('Сколько под подозрением: %s %s', [AA.kolvo(akt), uom])],
    ['p', str.rstrip(I(akt, 'scope_reasoning'), '.') + '.'],
    ['p', T(I(akt, 'traceability_complete')) ? 'Прослеживаемость полная.' : 'Прослеживаемость неполная — круг под подозрением расширен.', 'small']);
  bloki.push(['h', 2, 'Где детали']);
  const chasti = mesta.filter((m) => T(m.checked) && N(g(m, 'qty') || 0) > 0).map((m) => D([['kolvo', m.qty],
    ['nadpis', pct('%s %s', [o.ch(m.qty), uom])], ['pod', E.GDE_VNUTR[m.location]]]));
  if (chasti.length) bloki.push(['gde', chasti]);
  bloki.push(['table', D([['shapka', ['Место', 'Заказчик', 'Количество', 'Действие', 'Срочность', 'Источник']],
    ['stroki', mesta.map((m) => [I(reestr.MESTA, m.location), g(m, 'customer') || '—',
      T(m.checked) ? AA.kolichestvo_v_meste(m) : '○ не проверено', I(m, 'action'), I(AA.SROCHNOST_SLOVA, I(m, 'urgency')),
      I(m, 'source_ref')])], ['chislovye', []]])]);
  bloki.push(['h', 2, 'Повтор'], ['p', o.zaglavnaya(povtor_slovami(I(akt, 'recurrence'))) + '.'],
    ['p', pct('Искали прежние акты по признакам: %s.', [g(akt, 'history_query')]), 'small']);
  const rel = (g(akt, 'related_records') || []).map((r) => pct('%s от %s: %s; 8D: %s%s.', [I(r, 'ref'),
    of.data_gost(g(r, 'date') || '—'), I(r, 'what_matched'), g(r, 'capa_ref') || 'нет',
    T(g(r, 'capa_closed_at')) ? ', закрыт ' + r.capa_closed_at : '']));
  if (rel.length) bloki.push(['ul', rel]);
  bloki.push(['h', 2, 'Выход к заказчику']);
  if (T(g(akt, 'escape_occurred'))) {
    bloki.push(['p', pct('Детали дошли до заказчика: %s. Отмечено %s.', [akt.affected_customers.join(', '),
      vremya(I(akt, 'escape_detected_at'))])]);
  } else if (T(g(akt, 'escape_possible'))) {
    bloki.push(['p', pct('Детали могли дойти до заказчика: %s. Проверить: %s.', [I(akt, 'possible_customers').join(', '),
      strochnaya(I(akt, 'verify_shipment_action'))])]);
  } else {
    bloki.push(['p', 'По проверенным местам детали до заказчика не дошли.']);
  }
  if (T(g(akt, 'findings'))) bloki = bloki.concat([['h', 2, 'Отдельные находки'], ['ul', akt.findings.map((f) => '▲ ' + f)]]);
  bloki.push(['p', otkuda_akt(akt), 'small']);
  return D([['tip', 'otchet'], ['shirina', 1000], ['vid', pct('Акт о несоответствии · %s · площадка «%s»', [akt.ncr_ref, akt.site])],
    ['kolontitul', pct('Акт %s', [akt.ncr_ref])], ['zagolovok', zag], ['sut', sut.join(' ')], ['bloki', bloki],
    ['shtamp', [['Документ', 'Акт о несоответствии'], ['Номер', akt.ncr_ref], ['Площадка', akt.site],
      ['Обнаружено', vremya(akt.found_at)], ['Подтвердил', g(akt, 'approved_by') || ''], ['Состояние', sost_sl]]]]);
}

const RX_DO_KOSOY = re.compile('^.*/');

/** Источники акта одной строкой внизу. */
function otkuda_akt(akt) {
  const chasti = [];
  if (T(g(akt, 'sources'))) {
    chasti.push(akt.sources.map((s) => pct('%s — %s от %s', [I(s, 'what'), ospath.basename(pyStr(I(s, 'file')).split('\\').join('/')),
      vremya(I(s, 'mtime'))])).join('; '));
  } else {
    chasti.push('выгрузки программой не читались, числа — из записей находки и мест');
  }
  if (T(g(akt, 'scope_sources'))) {
    chasti.push('под подозрением — ' + akt.scope_sources.map((x) => RX_DO_KOSOY.sub('', pyStr(x).split('\\').join('/'))).join('; '));
  }
  return pct('Данные: %s.', [chasti.join('; ')]);
}

function povtor_slovami(kod) {
  const SL = recurrence().SLOVA;
  const s = typeof kod === 'string' && own(SL, kod) ? SL[kod] : kod;
  if (typeof s !== 'string') throw new o._sovm.PyError('AttributeError', "'NoneType' object has no attribute 'replace'");
  return s.split('ПОВТОР ПОСЛЕ 8D').join('повтор после 8D');
}

Object.assign(E, { akt_doc, otkuda_akt, povtor_slovami });

// ---------------------------------------------------------------- 8D

const RX_RAZLICHAET = re.compile(String.raw`\s*[—-]\s*различает кандидат\w*.*$`);
const _bez_razlichaet = (s) => str.rstrip(str.strip(RX_RAZLICHAET.sub('', s || '')), '.');
const RX_PERVOE = re.compile(String.raw`,\s|\s—\s`);

/** 8D по записи. chisto(текст) → текст для заказчика или None (убрать); для внутреннего — тождество. */
function vosem_d(akt, c, chisto = null, paket = null, vnutr = true, adresat = null) {
  const AA = A(), KK = K();
  if (vnutr) {
    chisto = chisto || ((s) => s);
  } else {
    const _chisto = chisto || ((s) => s);
    chisto = (s) => {
      s = _chisto(s);
      return T(s) ? bez_istochnika(s) : s;
    };
  }
  const pr = profil();
  const ref = I(akt, 'ncr_ref');
  const z = zamery(akt);
  const kand = I(I(c, 'candidates'), 'list');
  const lider = kand.filter((k) => ravno(I(k, 'rank'), I(kand[0], 'rank')));
  const nichya = lider.length > 1;
  const zapisi = paket !== null ? paket : I(c, 'doc').filter((x) => vnutr || g(x, 'kat') === null)
    .map((x) => D([['mesto', I(x, 'mesto')], ['text', I(x, 'text')]]));
  const iz = (mesto) => zapisi.filter((x) => I(x, 'mesto') === mesto).map((x) => I(x, 'text'));
  const uom = I(akt, 'uom');
  const har = z ? z.har : 'Несоответствие';
  const glavnaya = nichya ? 'версии причины пока равны — ' + lider.map((k) => chisto(I(k, 'title'))).filter((x) => T(x)).join(' и ')
    : 'главная версия — ' + (chisto(I(lider[0], 'title')) || 'названа в D4');
  const zag = pct('%s на %s %s: %s', [har, I(akt, 'part_number'), z && z.vne.length ? 'вне допуска' : 'не по требованию', glavnaya]);
  const cheap = chisto(_bez_razlichaet(g(I(c, 'candidates'), 'cheapest')));
  const sut = [pct('Под подозрением %s %s%s.', [AA.kolvo(akt), uom,
    g(akt, 'scope_basis') === 'lot' && T(g(akt, 'lot_number')) ? pct(', вся партия %s', [akt.lot_number]) : ''])];
  if (T(cheap)) sut.push(pct('Быстрее всего %s проверит %s.', [nichya ? 'версии различит' : 'версию', nachalo_malo(cheap)]));
  sut.push('Внедрение (D6) и закрытие (D8) впишем, когда их сделают.');
  const mesta = g(akt, 'containment') || [];
  const naydeno = o.pySum(mesta.filter((m) => T(m.checked)).map((m) => (T(g(m, 'qty')) ? m.qty : 0)))[0];
  const prov = provereno(akt);
  const vne_sht = jeChislo(g(akt, 'qty_found')) ? Math.trunc(N(akt.qty_found)) : null;
  const d2 = prov && vne_sht !== null ? pct('%s из %d вне допуска', [o.ch(vne_sht), prov])
    : (vne_sht !== null ? pct('найдено %s %s', [o.ch(vne_sht), uom]) : 'описана');
  const n_k = kand.length;
  const d4 = n_k === 1 ? 'одна версия' : (nichya ? pct('%s, ничья', [of.skolko(n_k, 'версия', 'версии', 'версий', 'f')])
    : pct('%s, первая сильнее', [of.skolko(n_k, 'версия', 'версии', 'версий', 'f')]));
  const d5_n = (g(c, 'd5') || []).length;
  const d7 = g(c, 'd7') || [];
  const povtor = (g(akt, 'related_records') || []).filter((r) => g(r, 'fix_held') === false);
  const komanda = I(I(c, 'd1'), 'team').map((x) => chisto(x)).filter((s) => T(s));
  const s_kolvom = mesta.filter((m) => T(m.checked) && N(g(m, 'qty') || 0) > 0);
  const gde_kr = !vnutr ? E.GDE_KRATKO : E.GDE_VNUTR;
  const d3 = s_kolvom.map((m) => pct('%s %s', [o.ch(m.qty), gde_kr[m.location]])).join(', ')
    || pct('найдено %s из %s %s', [o.ch(naydeno), AA.kolvo(akt), uom]);
  let d1 = komanda.join(', ');
  if (o.dlina(d1) > 60 && komanda.length) {
    d1 = pct('%s: %s и другие', [of.skolko(komanda.length, 'участник', 'участника', 'участников'), komanda[0]]);
  }
  let d5 = of.skolko(d5_n, 'действие', 'действия', 'действий', 'n');
  if (d5_n === 1) {
    const pervoe = str.rstrip(str.strip(RX_PERVOE.split(chisto(g(c.d5[0], 'action') || '') || '')[0]), '.');
    d5 = pervoe && o.dlina(pervoe) <= 60 ? strochnaya(pervoe) : d5;
  }
  const put = [D([['kod', 'D1'], ['gotovo', komanda.length > 0], ['pod', komanda.length ? d1 : 'состав — у владельца качества']]),
    D([['kod', 'D2'], ['gotovo', true], ['pod', d2]]),
    D([['kod', 'D3'], ['gotovo', mesta.length > 0], ['pod', d3]]),
    D([['kod', 'D4'], ['gotovo', kand.length > 0], ['pod', d4]]),
    D([['kod', 'D5'], ['gotovo', d5_n > 0], ['pod', d5]]),
    D([['kod', 'D6'], ['gotovo', false], ['pod', 'впишем, когда сделают']]),
    D([['kod', 'D7'], ['gotovo', d7.length > 0], ['pod', of.skolko(d7.length, 'мера', 'меры', 'мер', 'f')
      + (d7.some((x) => T(g(x, 'prior_capa'))) ? '; учтён прежний 8D' : '')]]),
    D([['kod', 'D8'], ['gotovo', false], ['pod', 'подпись владельца качества']])];
  const zakazchik = adresat || (T(g(akt, 'affected_customers')) ? akt.affected_customers : (g(akt, 'possible_customers') || [])).join(', ') || '—';
  let bloki = [['put', put],
    ['usloviya', [['Заказчик', zakazchik],
      ['Деталь', pct('%s, %s', [akt.part_number, AA.redakciya_chertezha(g(akt, 'part_revision'))])],
      ['Заказ, партия', [g(akt, 'production_wo'), g(akt, 'lot_number')].filter((x) => T(x)).join(', ') || '—'],
      ['Наш акт', ref]]]];
  for (const r of povtor) {
    bloki.push(['metka', 'vnimanie', pct('**Повтор после 8D.** %s: был акт %s от %s и отчёт %s. Прежняя мера не '
      + 'удержалась — почему, сказано в D7.', [o.zaglavnaya(I(r, 'what_matched')), I(r, 'ref'), of.data_gost(g(r, 'date') || '—'),
      g(r, 'capa_ref') || '8D'])]);
  }
  if (vnutr) for (const x of I(c, 'doc')) if (g(x, 'kat') === 'деньги') bloki.push(['metka', 'info', I(x, 'text')]);
  // D1
  bloki.push(['h', 2, 'D1. Команда'], ['ul', iz('D1').filter((s) => !s.startsWith('Нашёл'))]);
  const nashel = iz('D1').filter((s) => s.startsWith('Нашёл'));
  if (nashel.length) {
    const i = nashel[0].indexOf(':');
    bloki.push(['p', pct('Несоответствие нашли: %s', [str.strip(i < 0 ? I([], 1) : nashel[0].slice(i + 1))])]);
  }
  // D2
  let zag2 = 'D2. Проблема';
  if (prov && vne_sht !== null) zag2 += pct(': %s из %d, под подозрением %s %s', [o.ch(vne_sht), prov, AA.kolvo(akt), uom]);
  const rc = g(akt, 'requirement_cited') || D([]);
  const kv = [['Что нашли', pct('%s; %s', [strochnaya(str.rstrip(I(akt, 'condition_found'), '.')), vremya(I(akt, 'found_at'))])],
    ['Кто нашёл', I(akt, 'found_by')]];
  if (T(rc)) {
    kv.push(['Требование', !vnutr ? trebovanie_naruzhu(rc) : pct('%s, %s: %s', [I(rc, 'document'), I(rc, 'locator'),
      AA.trebovanie_slovami(rc)])]);
  }
  kv.push(['Под подозрением', pct('**%s %s** — %s', [AA.kolvo(akt), uom, chisto(I(akt, 'scope_reasoning')) || ''])]);
  bloki.push(['h', 2, zag2], ['kv', kv.filter(([, b]) => T(chisto(b))).map(([a, b]) => [a, chisto(b)])]);
  return vosem_d_dalshe(akt, c, chisto, vnutr, D([['bloki', bloki], ['mesta', mesta], ['s_kolvom', s_kolvom], ['kand', kand],
    ['lider', lider], ['nichya', nichya], ['cheap', cheap], ['d4', d4], ['iz', iz], ['pr', pr], ['ref', ref], ['zag', zag],
    ['sut', sut], ['KK', KK]]));
}

/** Продолжение vosem_d: D3–D8, штамп, приложение (разбито только по длине функции). */
function vosem_d_dalshe(akt, c, chisto, vnutr, s) {
  const AA = A();
  let bloki = s.bloki;
  const { mesta, s_kolvom, kand, lider, nichya, cheap, d4, iz, pr, ref, zag, sut, KK } = s;
  const uom = I(akt, 'uom');
  // D3
  let zag3 = 'D3. Сдерживание';
  if (s_kolvom.length) zag3 += ': ' + s_kolvom.map((m) => pct('%s %s', [o.ch(m.qty), (!vnutr ? E.GDE_KRATKO : E.GDE_VNUTR)[m.location]])).join(', ');
  bloki.push(['h', 2, zag3]);
  const gde = !vnutr ? E.GDE : E.GDE_VNUTR;
  if (s_kolvom.length) {
    bloki.push(['gde', s_kolvom.map((m, i) => D([['kolvo', m.qty], ['nadpis', i === 0 ? pct('%s %s', [o.ch(m.qty), uom]) : o.ch(m.qty)],
      ['pod', gde[m.location]]]))]);
  }
  const stroki = mesta.map((m) => {
    const dey = chisto(I(m, 'action'));
    return [o.zaglavnaya(gde[m.location]), T(m.checked) ? o.ch(T(g(m, 'qty')) ? m.qty : 0) : '○ не проверено', dey || '—'];
  });
  bloki.push(['table', D([['shapka', ['Где', pct('Количество, %s', [uom]), 'Что делаем']], ['stroki', stroki], ['chislovye', [1]]])]);
  if (T(g(akt, 'escape_possible'))) bloki.push(['p', pct('○ Открыто: проверка отгрузки — %s.', [chisto(I(akt, 'verify_shipment_action')) || '—'])]);
  const extra = (g(c, 'd3_extra') || []).map((x) => chisto(x)).filter((x) => T(x));
  if (extra.length) bloki.push(['ul', extra]);
  // D4
  bloki.push(['h', 2, pct('D4. Причина: %s', [d4])]);
  const versii = [];
  for (const k of kand) {
    const zv = [];
    for (const l of I(k, 'links')) {
      const t = chisto(I(l, 'text'));
      if (!T(t)) continue;
      zv.push(D([['zag', o.zaglavnaya(t) + '.'], ['za', chisto(g(l, 'for') || '') || (!T(g(l, 'for')) ? '○ доводов нет — слабое место' : '—')],
        ['protiv', chisto(g(l, 'against') || '') || 'не найдено']]));
    }
    const tit = chisto(I(k, 'title'));
    if (!T(tit)) continue;
    versii.push(D([['zag', pct('%d. %s', [I(k, 'n'), o.zaglavnaya(tit)])], ['glavnaya', lider.includes(k) && !nichya], ['zvenya', zv],
      ['proverka', pct('Подтвердит — %s. Опровергнет — %s.', [chisto(I(k, 'confirm')) || '—', chisto(I(k, 'kill')) || '—'])]]));
  }
  if (versii.length) bloki.push(['versii', versii]);
  if (T(cheap)) bloki.push(['klyuch', pct('Версии быстрее всего рассудит **%s**.', [cheap])]);
  // D5
  const d5 = iz('D5');
  let deystviya = d5.filter((x) => !x.startsWith('Улучшение, не корректирующее'));
  const uluch = d5.filter((x) => x.startsWith('Улучшение, не корректирующее')).map((x) => str.strip(x.slice(x.indexOf(':') + 1)));
  bloki.push(['h', 2, 'D5. Действие']);
  deystviya = deystviya.map((x) => zveno_slovami(x, vnutr));
  bloki.push(deystviya.length > 1 ? ['ul', deystviya] : deystviya.length ? ['p', deystviya[0]] : ['p', '—']);
  if (uluch.length) bloki.push(['p', pct('Попутно, как улучшение, а не мера по этому случаю: %s', [uluch.map(strochnaya).join('; ')]), 'ink2']);
  bloki.push(['h', 2, 'D6. Внедрение и проверка результативности — впишем, когда внедрят'],
    ['kv', KK.pustaya_forma('D6').map((x) => [x.split(':')[0], ''])]);
  bloki.push(['h', 2, 'D7. Предупреждение']);
  for (const x of iz('D7')) bloki.push(['p', x]);
  bloki.push(['h', 2, 'D8. Закрытие — подпись владельца качества'],
    ['kv', KK.pustaya_forma('D8').map((x) => [x.split(':')[0].split(' (подпись владельца)').join(''), ''])]);
  const p = podpis(pr);
  const pak = g(c, 'pack') || D([]);
  const data = o.seychas_v(akt).strftime('%d.%m.%Y');
  const shtamp = [['Документ', pct('8D по акту %s', [ref])], ['Редакция', '1'], ['Дата', data],
    ['Составил', p ? [p[1], str.lower(p[0])].filter((x) => x).join(', ') : ''],
    ['Утвердил', ''], ['Состояние', 'D6 и D8 — впишем, когда сделают']];
  const doc = D([['tip', 'otchet'], ['shirina', 1000], ['kolontitul', pct('8D по акту %s · ред. 1', [ref])],
    ['vid', [vnutr ? 'Отчёт 8D, внутренний' : 'Отчёт 8D для заказчика', ref, 'редакция 1', data, g(pr, 'company')]
      .filter((x) => T(x)).join(' · ')],
    ['zagolovok', zag], ['sut', sut.join(' ')], ['bloki', bloki], ['shtamp', shtamp]]);
  if (vnutr) {
    const pril = of.iz_markdown(KK.prilozhenie(akt, c).join('\n'))[1];
    doc.bloki = bloki.concat([['razryv']], pril);
    pset(doc, 'chernovik', 'Внутренний документ: заказчику уходит пакет 8D после утверждения разницы');
  } else {
    if (g(pak, 'approval_state') !== 'approved') pset(doc, 'chernovik', 'Черновик: отправлять после того, как владелец качества утвердит разницу');
    pset(doc, 'otpravitelyu', ['Отправляйте сами, после того как владелец качества утвердит разницу с внутренним 8D.',
      'Оценка потерь, фамилии исполнителей и внутренние ссылки остались во внутреннем 8D.']);
    pset(doc, 'otpravitelyu_zag', 'Отправителю — в пакет не входит и на печать не выходит');
  }
  void AA;
  return doc;
}

const RX_ZVENO = re.compile(String.raw`^(.*?)\s—\sразрывает звено (\d+)\.(\d+) «(.*)»\.?$`);

/** «… — разрывает звено 1.2 «…».» → «… Так убираем причину по первой версии: …». */
function zveno_slovami(s, vnutr) {
  const m = RX_ZVENO.match(s || '');
  if (!m) return s;
  const [deystvie, versiya, , zveno] = m.groups();
  const nomera = { 1: 'первой', 2: 'второй', 3: 'третьей' };
  const nomer = own(nomera, versiya) ? nomera[versiya] : versiya + '-й';
  if (vnutr) {
    return pct('%s. Так убираем причину по %s версии, звено %s.%s: %s.', [str.rstrip(deystvie, '.'), nomer, versiya, m.group(3),
      str.rstrip(zveno, '.')]);
  }
  return pct('%s. Так убираем причину по %s версии: %s.', [str.rstrip(deystvie, '.'), nomer, str.rstrip(zveno, '.')]);
}

/** 8D не выпускается (blocked): внутренний черновик — кандидаты и приложение. */
function vosem_d_chernovik(akt, c) {
  const kand = I(I(c, 'candidates'), 'list');
  const versii = kand.map((k) => D([['zag', pct('%d. %s', [I(k, 'n'), o.zaglavnaya(I(k, 'title'))])], ['glavnaya', false],
    ['zvenya', I(k, 'links').map((l) => D([['zag', o.zaglavnaya(I(l, 'text')) + '.'], ['za', g(l, 'for') || '○ доводов нет'],
      ['protiv', g(l, 'against') || 'не найдено']]))],
    ['proverka', pct('Подтвердит — %s. Опровергнет — %s.', [I(k, 'confirm'), I(k, 'kill')])]]));
  const pril = of.iz_markdown(K().prilozhenie(akt, c).join('\n'))[1];
  return D([['tip', 'otchet'], ['shirina', 1000], ['kolontitul', pct('8D по акту %s · черновик', [I(akt, 'ncr_ref')])],
    ['chernovik', pct('Черновик: 8D не выпускается — %s', [I(c, 'blocked')])],
    ['vid', pct('Отчёт 8D, внутренний · %s', [akt.ncr_ref])],
    ['zagolovok', pct('8D по акту %s не выпускается: %s', [akt.ncr_ref, c.blocked])],
    ['bloki', [['h', 2, 'D4. Версии причины']].concat(versii.length ? [['versii', versii]] : [], pril)]]);
}

Object.assign(E, { _bez_razlichaet, vosem_d, vosem_d_dalshe, zveno_slovami, vosem_d_chernovik });
void fs; void sortedSet;
