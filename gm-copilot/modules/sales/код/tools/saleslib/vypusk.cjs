'use strict';
// Документы для людей — перенос vypusk.py (эталон — он, рядом): КП заказчику, письмо с вопросами, калькуляция —
// в общем виде набора (oformlenie.cjs). Все выводы на первом экране считаются из записи. Правила — в шапке vypusk.py.
const C = require('./common.cjs');
const T_ = require('./tolerances.cjs');
const OF = require('./oformlenie.cjs');

const { re, str, ospath, pyStr } = C._sovm;
const { T, N, g, G, I, pct, srez, sorted, keys, maxKey } = C;

const E = module.exports;

E.VID = 'КП';
E.STD_TITLES = [['payment', 'Оплата'], ['freight', 'Доставка'], ['packaging', 'Упаковка'], ['liability', 'Ответственность']];
E.RX_VOPROS = re.compile(String.raw`^Без ответа на (?:вопрос \d+|[а-яё]+ вопрос) нашего письма:\s*`);

const papka = (koren = null) => OF.papka_dokumentov(koren || process.cwd(), E.VID);
const imya_kp = (ref, rev_no) => OF.imya_fayla(pct('КП-%s-ред%d', [ref, rev_no]));
const imya_kalk = (ref, rev_no) => OF.imya_fayla(pct('Калькуляция-КП-%s-ред%d', [ref, rev_no]));
const imya_pisma = (ref) => OF.imya_fayla(pct('Вопросы-по-запросу-%s', [ref]));
const cap1 = (s) => str.upper(srez(s, 0, 1)) + srez(s, 1);

const RX_PODPIS = re.compile(String.raw`^\s*([А-ЯЁ][а-яё-]+)\s+([А-ЯЁ])[а-яё]*\.?\s*(?:([А-ЯЁ])[а-яё]*\.?)?\s*,\s*(.+?)\s*$`);

/** «Сидоренко Олег Викторович, начальник производства» → [«Начальник производства», «О. В. Сидоренко»] или None. */
function podpisant(ent) {
  const s = G(T(ent) ? ent : {}, 'filled_by') || '';
  const m = RX_PODPIS.match(s);
  if (!m) return null;
  const fio = pct('%s.%s %s', [m.group(2), m.group(3) ? pct(' %s.', [m.group(3)]) : '', m.group(1)]);
  return [cap1(m.group(4)), fio];
}

function blank(form, profile, ent, today, nomer) {
  const org = G(T(profile) ? profile : {}, 'company') || G(T(ent) ? ent : {}, 'company') || '';
  const site = G(T(profile) ? profile : {}, 'site');
  const b = { org, org_pod: T(site) ? pct('площадка «%s»', [site]) : '', komu: [g(form, 'customer') || ''],
    data: today.isoformat(), nomer };
  if (T(g(form, 'rfq_reference'))) b.na_nomer = form.rfq_reference;
  return b;
}

function nepolnyy_blank(ent) {
  const net = [['address', 'адреса'], ['phone', 'телефона'], ['inn', 'ИНН']].filter(([k]) => !T(G(T(ent) ? ent : {}, k)))
    .map(([, t]) => t);
  if (!net.length) return null;
  return pct('В профиле предприятия нет %s, поэтому бланк неполный.', [net.length > 1
    ? net.slice(0, -1).join(', ') + ' и ' + net[net.length - 1] : net[0]]);
}

/** Сроки поставки из запроса по позиции: один или несколько. */
function trebuemye_sroki(form, line_no) {
  for (const ln of g(form, 'line_items') || []) {
    if (C.ravno(G(ln, 'line_no'), line_no) && T(G(ln, 'required_delivery'))) {
      const d = C.date(ln.required_delivery);
      return d ? [d] : [];
    }
  }
  const out = [];
  for (const a of g(form, 'ambiguous_register') || []) {
    if (C.ravno(G(a, 'line_no'), line_no) && G(a, 'field') === 'required_delivery') {
      for (const v of G(a, 'values_found') || []) if (C.date(G(v, 'value'))) out.push(C.date(v.value));
    }
  }
  const uniq = [];
  for (const d of out) if (!uniq.some((x) => x.equals(d))) uniq.push(d);
  return sorted(uniq);
}

const kolvo = (b) => pct('%s %s', [OF.chislo(I(b, 'qty')), G(b, 'uom') || 'шт']);

function izdelie(ln) {
  let d = str.strip(G(ln, 'description') || '');
  d = srez(d, 0, 2) !== str.upper(srez(d, 0, 2)) ? str.lower(srez(d, 0, 1)) + srez(d, 1) : d;
  return [d, G(ln, 'part_number') || ''].filter((x) => T(x)).join(' ');
}
const Izdelie = (ln) => cap1(izdelie(ln));

const RX_BEZ_OTVETA = re.compile(String.raw`^Без ответа на вопрос (\d+) `);

/** Вопросы письма, на которые заказчик не ответил, — словами самого письма. */
function otkrytye_voprosy(rev, form = null) {
  const F = T(form) ? form : {};
  const po_nomeru = new Map();
  for (const q of (G(F, 'missing_register') || []).concat(G(F, 'ambiguous_register') || [])) {
    if (T(G(q, 'question'))) po_nomeru.set(N(G(q, 'no')), q.question);
  }
  const out = [];
  for (const ln of I(rev, 'lines')) {
    for (const q of G(ln, 'open_for_customer') || []) {
      const m = RX_BEZ_OTVETA.match(q);
      let t = m ? po_nomeru.get(Number(m.group(1))) : null;
      t = str.strip(T(t) ? t : E.RX_VOPROS.sub('', q));
      t = cap1(t);
      if (!t.endsWith('?') && !t.endsWith('.')) t += '?';
      if (!out.includes(t)) out.push(t);
    }
  }
  return out;
}

const s_cenoy = (ln) => (G(ln, 'breaks') || []).filter((b) => G(b, 'price_unit_rub') !== null);

/** Суть одной-двумя фразами — из записи. */
function _sut(rev) {
  const fr = [];
  let usn = false;
  for (const ln of I(rev, 'lines')) {
    const br = s_cenoy(ln);
    if (!br.length) continue;
    usn = usn || br.some((b) => T(G(b, 'usn')));
    if (br.length === 1) {
      const b = br[0];
      let s = pct('%s — %s по %s', [Izdelie(ln), kolvo(b), OF.dengi(b.price_unit_rub)]);
      if (T(G(b, 'finish_date'))) s += pct(', изготовим к %s', [OF.data_gost(b.finish_date)]);
      fr.push(s + '.');
      continue;
    }
    const chasti = br.map((b) => pct('партию %s%s', [kolvo(b), T(G(b, 'finish_date')) ? pct(' к %s', [OF.data_gost(b.finish_date)]) : '']));
    let s = pct('%s: %s %s.', [Izdelie(ln), br.some((b) => T(G(b, 'finish_date'))) ? 'изготовим' : 'считали',
      chasti.slice(0, -1).join(', ') + ' или ' + chasti[chasti.length - 1]]);
    const po_kol = sorted(br, (b) => N(b.qty));
    const d = OF.deshevle_na(po_kol[0].price_unit_rub, po_kol[po_kol.length - 1].price_unit_rub);
    if (d !== null) s += pct(' Большая партия дешевле на %s за штуку.', [OF.procent(d)]);
    fr.push(s);
  }
  if (fr.length) fr.push(usn ? 'Цены без НДС (УСН).' : 'Цены без НДС.');
  return fr.join(' ');
}

function _sroki(form, rev, today) {
  const stroki = [], metki = [];
  for (const ln of I(rev, 'lines')) {
    const br = s_cenoy(ln);
    const pervaya = br.length ? br[0].price_unit_rub : null;
    br.forEach((b, i) => {
      let pod = 'за штуку без НДС';
      if (i && T(pervaya) && N(b.price_unit_rub) < N(pervaya)) {
        pod = pct('за штуку, на %s дешевле', [OF.dengi(N(pervaya) - N(b.price_unit_rub))]);
      }
      stroki.push({ kolvo: kolvo(b), chto: izdelie(ln), cena: b.price_unit_rub, cena_pod: pod, gotovo: G(b, 'finish_date'),
        net: 'срок изготовления в расчёте не назван' });
    });
    for (const d of trebuemye_sroki(form, I(ln, 'line_no'))) {
      if (!metki.some((m) => m[0] === d.isoformat())) metki.push([d.isoformat(), d.strftime('%d.%m')]);
    }
  }
  if (!stroki.length) return [null, []];
  const ms = sorted(metki);
  if (ms.length) ms[0] = [ms[0][0], 'срок в запросе: ' + ms[0][1]];
  return [{ ot: today.isoformat(), stroki, metki: ms }, ms];
}

/** Подпись под шкалой — из дат. */
function _podpis_srokov(form, rev) {
  const lines = I(rev, 'lines');
  const mnogo = lines.filter((ln) => trebuemye_sroki(form, I(ln, 'line_no')).length).length > 1;
  const fr = [];
  for (const ln of lines) {
    const req = trebuemye_sroki(form, ln.line_no);
    if (!req.length) continue;
    let chto = mnogo ? pct('по %s ', [G(ln, 'part_number') || izdelie(ln)]) : '';
    const chasti = [];
    if (req.length > 1) {
      chasti.push(pct('%sсрок назван %s: %s', [chto, { 2: 'дважды', 3: 'трижды' }[req.length] || 'по-разному',
        req.map((d) => d.strftime('%d.%m.%Y')).join(' и ')]));
      chto = '';
    }
    const fin = (G(ln, 'breaks') || []).filter((b) => T(G(b, 'finish_date'))).map((b) => C.date(b.finish_date));
    const zapas = fin.length ? OF.dney_mezhdu(maxKey(fin, (d) => d), sorted(req)[0]) : null;
    const dni = T(zapas) ? pct('%d %s', [Math.abs(zapas), OF.forma(Math.abs(zapas), 'день', 'дня', 'дней')]) : '';
    if (zapas !== null && zapas > 0) {
      chasti.push(pct('%s%s будет готова за %s до %s', [chto, fin.length > 1 ? 'последняя партия' : 'партия', dni,
        req.length > 1 ? 'любого из них' : 'срока']));
    } else if (zapas !== null && zapas < 0) {
      chasti.push(pct('▲ %s%s к сроку опаздывает на %s', [chto, fin.length > 1 ? 'последняя партия' : 'партия', dni]));
    }
    if (chasti.length) fr.push(cap1(chasti.join('; ')) + '.');
  }
  if (!lines.some((ln) => trebuemye_sroki(form, ln.line_no).length)) return '';
  return ['Пунктир — срок поставки из вашего запроса.'].concat(fr).join(' ');
}

function _usloviya(form, profile, today) {
  const std = G(T(profile) ? profile : {}, 'standard_terms') || {};
  const out = [];
  for (const [k, title] of E.STD_TITLES) {
    const v = g(form, k) || G(std, k);
    if (T(v)) out.push([title, v]);
  }
  const valid = G(T(profile) ? profile : {}, 'quote_valid_days') || 30;
  out.push(['Предложение действует', pct('%d календарных дней с %s', [valid, today.strftime('%d.%m.%Y')])]);
  return out;
}

function _dopushcheniya(rev) {
  const out = [];
  for (const ln of I(rev, 'lines')) {
    if (!T(G(ln, 'breaks'))) continue;
    if (G(ln, 'path') === 'A') out.push(pct('%s посчитан без чертежа, по вашему описанию.', [Izdelie(ln)]));
    else {
      out.push(pct('%s посчитана по чертежу %s, изменение %s.', [Izdelie(ln), G(ln, 'part_number') || '',
        G(ln, 'revision') || 'не указано']));
    }
    for (const s of g(ln, 'specs', [])) out.push(T_.kak_chitaem(s));
  }
  return out;
}

const RX_SV = re.compile(String.raw`^(.*?) — на (\d\d\.\d\d\.\d{4})( по дате файла)?(, устарело)?$`);
const RX_SV_NE = re.compile(String.raw`прибыл|себестоим|Тпз|Тшт`);
const RX_SV_FAYL = re.compile(String.raw`\s*\([^()]*\.(?:csv|xlsx|json|txt)\)`);

/** Строка «Свежесть: …» калькуляции → одна строка для отправителя. */
function svezhest_korotko(fresh) {
  if (!T(fresh) || !fresh.startsWith('Свежесть: ') || !fresh.includes(' — на ')) return null;
  const po_date = C.D([]), stare = [], prochee = [];
  for (const x of str.rstrip(fresh.slice('Свежесть: '.length), '.').split('; ')) {
    const m = RX_SV.match(x);
    if (!m) {
      prochee.push(x);
      continue;
    }
    if (RX_SV_NE.search(x)) continue;
    const imya = RX_SV_FAYL.sub('', m.group(1));
    if (m.group(4)) stare.push(pct('%s — на %s', [imya, m.group(2)]));
    else C.setdefault(po_date, m.group(2), []).push(imya);
  }
  const chasti = stare.length ? ['▲ устарело: ' + stare.join('; ')] : [];
  chasti.push(...prochee);
  for (const d of sorted(keys(po_date), (d) => d.slice(6) + d.slice(3, 5) + d.slice(0, 2))) {
    const im = po_date[d];
    chasti.push(pct('%s — на %s', [im.length > 1 ? im.slice(0, -1).join(', ') + ' и ' + im[im.length - 1] : im[0], d]));
  }
  return pct('Расчёт стоит на данных: %s.', [chasti.join('; ')]);
}

const RX_NE_VYDERZH = re.compile(String.raw`^не выдерживаем (.+?), ближайший — (.+)$`);

function kp_doc(form, rev, profile, ent, today) {
  const ref = I(form, 'ref');
  const nomer = pct('КП-%s', [ref]);
  const lines = I(rev, 'lines');
  const rom = lines.filter((ln) => T(G(ln, 'breaks'))).some((ln) => G(ln, 'path') === 'A');
  const imena = lines.filter((ln) => T(G(ln, 'breaks'))).map(izdelie);
  let zag = 'О коммерческом предложении';
  if (imena.length) zag += ': ' + (imena.length > 1 ? imena.slice(0, -1).join(', ') + ' и ' + imena[imena.length - 1] : imena[0]);
  const bloki = [];
  const [sroki] = _sroki(form, rev, today);
  if (sroki) {
    sroki.podpis = _podpis_srokov(form, rev);
    bloki.push(['sroki', sroki]);
  }
  bloki.push(['usloviya', _usloviya(form, profile, today)]);
  const qs = otkrytye_voprosy(rev, form);
  const n = qs.length ? OF.skolko(qs.length, 'вопрос', 'вопроса', 'вопросов') : '';
  if (rom) {
    bloki.push(['metka', 'net', '**Это бюджетная оценка, а не оферта.** Твёрдую цену дадим по чертежу'
      + (qs.length ? pct(', когда ответите на %s из нашего письма.', [n]) : '.')]);
  } else if (qs.length) {
    bloki.push(['metka', 'net', pct('**Посчитано без ответов на %s нашего письма.** Ответите — пересчитаем.', [n])]);
  }
  if (qs.length) bloki.push(['prosim', qs]);
  for (const ln of lines) {
    if (!T(G(ln, 'breaks'))) {
      bloki.push(['h', 2, pct('%s: не предлагаем', [Izdelie(ln)])]);
      bloki.push(['p', pct('Не предлагаем: %s.', [g(ln, 'not_quoted', 'без причины в записи')])]);
      continue;
    }
    const br = ln.breaks;
    if (G(ln, 'path') === 'A') {
      bloki.push(['h', 2, pct('%s: посчитан по описанию, без чертежа', [Izdelie(ln)])]);
      bloki.push(['p', pct('Материал — %s. Размеры и допуски взяли из вашего описания.', [G(ln, 'material') || 'не назван']),
        'ink2']);
    } else {
      const hv = br.length > 1 ? pct(': %s на выбор', [OF.skolko(br.length, 'партия', 'партии', 'партий', 'f')]) : '';
      bloki.push(['h', 2, Izdelie(ln) + hv]);
      bloki.push(['p', pct('Чертёж %s, изменение %s. Материал — %s.', [G(ln, 'part_number') || '',
        G(ln, 'revision') || 'не указано', G(ln, 'material') || 'не назван']), 'ink2']);
    }
    const vat = T(G(br[0], 'usn')) ? 'без НДС (УСН), ₽' : pct('НДС %s %%, ₽', [C.fmt(G(br[0], 'vat_rate'))]);
    const srok = br.some((b) => T(G(b, 'finish_date')));
    const shapka = ['Количество', 'Цена за шт без НДС, ₽', 'Сумма без НДС, ₽', vat, 'Сумма с НДС, ₽']
      .concat(srok ? ['Изготовим до'] : []);
    const stroki = [];
    for (const b of br) {
      if (G(b, 'price_unit_rub') === null) {
        stroki.push([kolvo(b), 'по запросу', '—', '—', '—'].concat(srok ? ['—'] : []));
        continue;
      }
      stroki.push([kolvo(b), OF.chislo(b.price_unit_rub, 2), OF.chislo(I(b, 'price_total_rub'), 2), OF.chislo(I(b, 'vat_rub'), 2),
        OF.chislo(I(b, 'total_with_vat_rub'), 2)].concat(srok ? [T(G(b, 'finish_date')) ? OF.data_gost(b.finish_date)
        : '○ не назван'] : []));
    }
    bloki.push(['table', { shapka, stroki }]);
  }
  if (T(G(rev, 'changes_for_customer'))) {
    bloki.push(['h', 2, pct('Что изменилось против редакции %d', [N(I(rev, 'rev')) - 1])]);
    bloki.push(['ul', rev.changes_for_customer.slice()]);
  }
  const dop = _dopushcheniya(rev);
  if (dop.length) {
    bloki.push(['h', 2, 'На чём стоит расчёт']);
    bloki.push(['ol', dop, 'melko']);
  }
  const otpr = [];
  const chk = G(rev, 'check') || {};
  if (T(G(chk, 'ok'))) {
    otpr.push('Проверка КП пройдена: можно отправлять со своей почты. Калькуляция — внутренний документ, '
      + 'заказчику не уходит.');
  } else if (T(chk)) {
    otpr.push(pct('▲ **Проверка КП не пройдена:** %s. Не отправляйте, пока не исправлено.', [
      (T(G(chk, 'found')) ? chk.found : ['изменено после проверки']).join('; ')]));
  }
  for (const ln of lines) {
    for (const b of G(ln, 'breaks') || []) {
      if (G(b, 'price_unit_rub') === null) continue;
      if (!T(G(b, 'finish_date'))) {
        otpr.push(pct('▲ %s, %s: срок изготовления не посчитан — впишите его сами или скажите заказчику, '
          + 'когда назовёте.', [Izdelie(ln), kolvo(b)]));
      } else if ((G(b, 'verdict') || '').startsWith('не выдерживаем')) {
        const m = RX_NE_VYDERZH.match(b.verdict);
        otpr.push(pct('▲ %s, %s: %s.', [Izdelie(ln), kolvo(b), m ? pct('к %s не успеваем, успеем к %s', m.groups())
          : 'к сроку запроса не успеваем — ' + b.verdict]));
      }
    }
  }
  for (const ln of lines) {
    if (T(G(ln, 'breaks')) && G(ln, 'path') === 'A' && T(G(ln, 'basis_docs'))) {
      otpr.push(pct('%s посчитан по описанию из %s.', [Izdelie(ln), ln.basis_docs.map((d) => pct('«%s»', [d])).join(', ')]));
    }
  }
  const sv = svezhest_korotko(G(rev, 'freshness'));
  if (sv) otpr.push(sv);
  if (T(G(rev, 'warnings'))) {
    otpr.push(pct('В калькуляции %s расчёта — заказчику их не показываем.', [OF.skolko(rev.warnings.length, 'замечание',
      'замечания', 'замечаний', 'n')]));
  }
  const nb = nepolnyy_blank(ent);
  if (nb) otpr.push(nb);
  const doc = { tip: 'pismo', blank: blank(form, profile, ent, today, nomer), zagolovok: zag, sut: _sut(rev), bloki,
    kolontitul: pct('%s · ред. %d', [nomer, rev.rev]), okno: pct('%s, редакция %d', [nomer, rev.rev]), otpravitelyu: otpr,
    otpravitelyu_zag: 'Отправителю — в письмо не входит и на печать не выходит' };
  const p = podpisant(ent);
  if (p) doc.podpis = p;
  if (N(rev.rev) > 1) doc.vid = pct('Редакция %d, взамен редакции %d', [rev.rev, N(rev.rev) - 1]);
  return doc;
}

const RX_MESTO = re.compile('^([^:]+):\\s*');
const _mesto = (ref) => RX_MESTO.sub('\\1, ', str.strip(pyStr(T(ref) ? ref : '')));

function I_shown(v) {
  const d = typeof v === 'string' ? C.date(v) : null;
  return d ? d.strftime('%d.%m.%Y') : pyStr(v);
}

const RX_SKOBKI = re.compile(String.raw`\(([^()]+)\)$`);

/** Где в запросе стоит каждое значение, о котором спрашиваем, — отправителю, не заказчику. */
function istochniki_voprosov(form) {
  const F = T(form) ? form : {};
  const out = [];
  for (const q of G(F, 'ambiguous_register') || []) {
    const vals = (G(q, 'values_found') || []).filter((v) => T(G(v, 'source_ref')))
      .map((v) => pct('%s — %s', [I_shown(G(v, 'value')), _mesto(v.source_ref)]));
    if (vals.length) out.push([G(q, 'no') || 0, pct('Вопрос %s: %s.', [G(q, 'no'), vals.join('; ')])]);
  }
  for (const q of G(F, 'missing_register') || []) {
    const m = RX_SKOBKI.search(G(q, 'should_have_come_from') || '');
    if (G(q, 'field') === 'revision_risk' && m) out.push([G(q, 'no') || 0, pct('Вопрос %s — %s.', [q.no, _mesto(m.group(1))])]);
  }
  return out.length ? pct('Где это в запросе. %s', [sorted(out).map((x) => x[1]).join(' ')]) : null;
}

/** Письмо с вопросами по запросу — черновик: номер письма ставит отправитель. */
function pismo_doc(form, profile, ent, today, voprosy) {
  const n = voprosy.length;
  const ref = g(form, 'rfq_reference');
  const doc = { tip: 'pismo', blank: blank(form, profile, ent, today, '____'),
    zagolovok: 'О вопросах по запросу' + (T(ref) ? pct(' № %s', [ref]) : ''),
    sut: pct('Чтобы рассчитать цену и срок точно, просим ответить на %s. После ответа подготовим '
      + 'коммерческое предложение.', [OF.skolko(n, 'вопрос', 'вопроса', 'вопросов')]),
    bloki: [['obrashchenie', 'Уважаемые коллеги!'], ['p', 'Спасибо за запрос' + (T(ref) ? pct(' № %s', [ref]) : '') + '.'],
      ['prosim', voprosy]],
    kolontitul: pct('Вопросы по запросу %s', [T(ref) ? ref : I(form, 'ref')]),
    otpravitelyu: ['Черновик: письмо отправляете вы сами, со своей почты. Номер письма впишите по своему '
      + 'журналу. Отправили — скажите «отправил» и назовите себя.'],
    otpravitelyu_zag: 'Отправителю — в письмо не входит и на печать не выходит' };
  const otkuda = istochniki_voprosov(form);
  if (otkuda) doc.otpravitelyu.push(otkuda);
  if (['223', '44'].includes(g(form, 'procedure'))) {
    doc.bloki.push(['metka', 'net', pct('Закупка по %s-ФЗ: вопросы направляются запросом разъяснений через '
      + 'электронную площадку.', [form.procedure])]);
  }
  const nb = nepolnyy_blank(ent);
  if (nb) doc.otpravitelyu.push(nb);
  const p = podpisant(ent);
  if (p) doc.podpis = p;
  return doc;
}

/** Калькуляция — внутренний отчёт: тело — разделы той же калькуляции, первый экран — итог по позициям. */
function kalk_doc(form, rev, tekst_md) {
  const stroki = [];
  for (const s of C.splitlines(tekst_md)) {
    if (s.startsWith('===')) continue;
    stroki.push(s);
    const l = str.lstrip(s);
    if (str.strip(s) && !l.startsWith('|') && !l.startsWith('-') && !l.startsWith('#')) stroki.push('');
  }
  const [, bloki] = OF.iz_markdown(stroki.join('\n'));
  bloki.forEach((b, i) => {
    if (b[0] === 'ul' || b[0] === 'ol') {
      bloki[i] = [b[0], b[1].map((x) => x.split('НЕТ ЦЕНЫ — ').join('■ нет цены: '))].concat(b.slice(2));
    } else if (b[0] === 'p') bloki[i] = ['p', b[1].split('НЕТ ЦЕНЫ — ').join('■ нет цены: ')].concat(b.slice(2));
  });
  const cifry = [], sut = [];
  for (const ln of I(rev, 'lines')) {
    const br = (G(ln, 'breaks') || []).filter((b) => G(b, 'price_total_rub') !== null);
    for (const b of br) {
      cifry.push({ chislo: OF.dengi(b.price_unit_rub), podpis: pct('%s, %s: себестоимость %s, прибыль %s за штуку', [
        Izdelie(ln), kolvo(b), OF.dengi(N(b.cost_rub) / N(b.qty)), OF.dengi(N(b.margin_rub) / N(b.qty))]) });
    }
    for (const b of (G(ln, 'breaks') || []).filter((x) => G(x, 'price_total_rub') === null)) {
      sut.push(pct('■ %s, %s: нет цены — %s.', [Izdelie(ln), kolvo(b), (G(b, 'blocked') || []).join('; ')]));
    }
  }
  const zag = pct('Калькуляция к КП-%s, редакция %d', [I(form, 'ref'), I(rev, 'rev')]);
  return { tip: 'otchet', vid: 'Калькуляция · внутреннее · заказчику не уходит', zagolovok: zag,
    sut: sut.length ? sut.join(' ') : null, bloki: (cifry.length ? [['cifry', cifry.slice(0, 5)]] : []).concat(bloki),
    kolontitul: pct('Калькуляция к КП-%s · ред. %d · внутреннее', [form.ref, rev.rev]), albom: true };
}

/** Пишет документ в «Документы/КП»; возвращает строку человеку: какие форматы вышли, чего нет и почему. */
function vypustit(doc, imya, formaty, koren = null) {
  const [gotovo, net] = OF.vypustit(doc, papka(koren), imya, formaty);
  return OF.itog_vypuska(gotovo, net);
}

/** Какие форматы документа лежат в папке — словами. */
function formaty_na_diske(imya, koren = null) {
  const p = papka(koren);
  const est = ['html', 'pdf', 'docx'].filter((f) => ospath.isfile(ospath.join(p, imya + '.' + f))).map((f) => f.toUpperCase());
  if (!est.length) return null;
  let s = est.join(', ');
  if (!est.includes('PDF')) s += ' (PDF не собран — откройте HTML в браузере и напечатайте в PDF)';
  return s;
}

Object.assign(E, { papka, imya_kp, imya_kalk, imya_pisma, podpisant, blank, nepolnyy_blank, trebuemye_sroki, kolvo, izdelie,
  Izdelie, otkrytye_voprosy, _sut, _sroki, _podpis_srokov, _usloviya, _dopushcheniya, svezhest_korotko, kp_doc, _mesto,
  istochniki_voprosov, I_shown, pismo_doc, kalk_doc, vypustit, formaty_na_diske });
void keys;
