'use strict';
// supply.py, строки 1526–2154 на JS: учёт ответов (track), ответ поставщика — карточка, разбор в предложение по
// договору supplier-bid, ingest. Эталон — supply.py; функции — в общем объекте M.
const crypto = require('crypto');
const o = require('./obshchee.cjs');

const { PyError, pyRound, re, str, dt, ospath } = o._sovm;
const { M, T, N, G, I, D, pset, pct, strPy, or, ravno, fl, unikalnye, sorted } = o;
const Z = M.RZ;
const Otkaz = M.Otkaz;
const sstrip = (x) => str.strip(strPy(or(x, '')));

// ---------------------------------------------------------------- учёт ответов

function _predlozheniya(P) {
  const out = D([]);
  for (const imya of sorted(o.listdir(P))) {
    const m = re.match(String.raw`^предложение-(\d{10}|\d{12})\.json$`, imya);
    if (m) pset(out, m.group(1), M._predlozhenie(P, m.group(1)));
  }
  return out;
}

/** [состояние, дней просрочки или None, срок]. Молчание — «нет ответа», не «отказался». */
function sostoyanie(Zp, H, inn, B) {
  const z = or(G(I(H, 'suppliers'), inn), D([]));
  const do_ = or(M._data(G(z, 'extended_to')), M._data(G(Zp, 'response_due')));
  if (o.own(B, inn)) return ['ответил', null, do_];
  if (ravno(G(z, 'status'), 'отказался')) return ['отказался', null, do_];
  if (T(G(z, 'sent_at'))) {
    if (T(do_) && +M._segodnya() > +do_) return ['нет ответа', M._segodnya().sub(do_).days, do_];
    return [T(G(z, 'extended_to')) ? pct('продлено до %s', [do_.isoformat()]) : 'отправлено', null, do_];
  }
  if (T(G(z, 'drafted_at'))) return ['черновик', null, do_];
  return ['писем не было', null, do_];
}

function _tablica_ucheta(Zp, H, B) {
  const s = ['| Поставщик | ИНН | Одобрение | Черновик | Отправлено (со слов закупщика) | Срок | Состояние | '
    + 'Напоминание |', '|---|---|---|---|---|---|---|---|'];
  const cifry = [];
  for (const c of M._priglasheny(Zp)) {
    const z = or(G(I(H, 'suppliers'), I(c, 'inn')), D([]));
    let [st, dni, do_] = sostoyanie(Zp, H, I(c, 'inn'), B);
    if (dni !== null) {
      cifry.push(pct('%s: дней просрочки = %s − %s = %d', [I(c, 'name'), M._segodnya().isoformat(), do_.isoformat(), dni]));
      st = pct('%s, %d дн. после срока', [st, dni]);
    }
    s.push(pct('| %s | %s | %s | %s | %s | %s | %s | %s |', [
      I(c, 'name'), I(c, 'inn'), I(M.ODOBRENIE_TEKST, I(c, 'approval_status')), o.srez(strPy(or(G(z, 'drafted_at'), '—')), 0, 10),
      or(G(z, 'sent_at'), '—'), T(do_) ? do_.isoformat() : '—', st,
      or(G(z, 'chased_at'), T(G(z, 'chase_drafted_at')) ? 'черновик' : '—')]));
  }
  const otpr = M._priglasheny(Zp).filter((c) => T(G(or(G(I(H, 'suppliers'), I(c, 'inn')), D([])), 'sent_at')));
  const otv = otpr.filter((c) => o.own(B, I(c, 'inn')));
  cifry.push(pct('ответили %d из %d, кому отправлено', [otv.length, otpr.length]));
  return [s, cifry];
}

/** str.capitalize() Python */
const capitalize = (s) => (s ? str.upper(o.srez(s, 0, 1)) + str.lower(o.srez(s, 1)) : s);

function k_track(args) {
  if (args.length < 1) throw new Otkaz(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: `track <номер события>`.');
  const ref = args[0];
  const P = M.papka(ref);
  const Zp = M.zagruzit_zapros(P, ref);
  const H = M._hod(P);
  const kv = M._kv(args.slice(1));
  if (o.own(kv, 'inn')) return _track_zapis(ref, P, Zp, H, kv);
  const B = _predlozheniya(P);
  const [tab, cifry] = _tablica_ucheta(Zp, H, B);
  const molchat = M._priglasheny(Zp).filter((c) => sostoyanie(Zp, H, I(c, 'inn'), B)[0] === 'нет ответа');
  let napom = '';
  if (molchat.length && I(Zp, 'procedure') === 'свободная') {
    const novyy = M._data(G(kv, 'new_due'));
    const telo = (c) => {
      const part = I(Zp, 'part');
      return ['Добрый день!', '',
        pct('Напоминаем о запросе цены %s — %s, деталь %s. Срок ответа был %s.', [
          I(Zp, 'event_ref'), I(part, 'operation'), I(part, 'number'), G(Zp, 'response_due')]),
        pct('Просим прислать ответ по форме из пакета до %s.', [T(novyy) ? novyy.isoformat() : '[новый срок — впишите]'])];
    };
    const spisok = molchat;
    const dop = T(novyy) ? [] : ['новый срок не задан — назовите его'];
    const [tekst] = M._sobrat_pisma(Zp, H, spisok, 'НАПОМИНАНИЕ ПОСТАВЩИКУ', telo, dop);
    const nar = M.proverit_naruzhu(tekst, Zp)[1];
    if (nar.length) {
      throw new Otkaz(14, 'FAILURE', pct('СКАЖИ ЧЕЛОВЕКУ дословно:\n«Черновик напоминания не прошёл проверку: %s.»', [
        nar.join('; ')]));
    }
    M._zapisat(ospath.join(P, M.NAPOMINANIYA), tekst + '\n');
    const dok = M._vypustit_pisma(Zp, H, spisok, 'НАПОМИНАНИЕ ПОСТАВЩИКУ', telo, dop);
    for (const c of spisok) pset(o.setdefault(I(H, 'suppliers'), I(c, 'inn'), D([])), 'chase_drafted_at', M._seychas());
    M._hod_zapisat(P, H);
    napom = pct('\n\nНапоминания — черновики, я ничего не отправлял:\n%s\n\n%s', [tekst, dok]);
  }
  const shag = _gde_my(Zp, H, B);
  return pct('СКАЖИ ЧЕЛОВЕКУ дословно:\n«Учёт по событию %s (на %s):\n%s\n\n%s.%s\nСобытие открыто: молчание — не отказ, '
    + 'закрывает его только ваше решение.%s»\n\nЗапись со слов закупщика: `track %s inn=<ИНН> '
    + 'status=sent|chased|extended|declined date=<ГГГГ-ММ-ДД> text=- <<\'OTVET\'`, следом его слова, последней '
    + 'строкой OTVET; для отказа — quote=- вместо text=- (слова поставщика из ответ-<ИНН>.md).', [
    ref, M._segodnya().isoformat(), tab.join('\n'), capitalize(cifry[cifry.length - 1]),
    cifry.length > 1 ? '\n' + cifry.slice(0, -1).join('\n') : '', napom, ref]) + '\n\nГде мы: ' + shag;
}

function _gde_my(Zp, H, B) {
  if (!T(G(H, 'package'))) return 'пакет не собран — `package`.';
  const proc = I(Zp, 'procedure');
  if (proc === '223' || proc === '44') return pct('закупка по %s-ФЗ вручную; заявки — `ingest`, сравнение — `compare`.', [proc]);
  if (!T(G(H, 'release'))) return 'пакет собран, ждёт выпуска закупщиком — `release`.';
  const vse = o.values(I(H, 'suppliers'));
  if (!vse.some((z) => T(G(z, 'drafted_at')))) return 'пакет выпущен, черновиков писем нет — `draft`.';
  if (!vse.some((z) => T(G(z, 'sent_at')))) return 'черновики показаны, ждём слов закупщика об отправке.';
  if (ospath.isfile(ospath.join(M.papka(I(Zp, 'event_ref')), M.VYBOR))) return 'выбор записан; новые ответы показываются, выбор не меняют.';
  if (T(B)) return pct('ответы есть (%d) — `compare`.', [o.keys(B).length]);
  return 'письма отправлены, ждём ответов.';
}

function _track_zapis(ref, P, Zp, H, kv) {
  const inn = G(kv, 'inn', ''), status = G(kv, 'status', '');
  const c = M._kand(Zp, inn);
  if (!c) throw new Otkaz(10, 'NOSUPPLIER', pct('ТВОЯ РАБОТА: поставщика с ИНН %s нет среди кандидатов zapros.json.', [inn]));
  const proc = I(Zp, 'procedure');
  if ((proc === '223' || proc === '44') && ['sent', 'chased'].includes(status)) {
    throw new Otkaz(10, 'MANUAL', pct('СКАЖИ ЧЕЛОВЕКУ дословно:\n«Закупка по %s-ФЗ — писем нет, учёт отправок не веду.»', [proc]));
  }
  const z = o.setdefault(I(H, 'suppliers'), inn, D([]));
  const slova = G(kv, 'text', '');
  const den_ = M._data(G(kv, 'date'));
  if (['sent', 'chased', 'extended'].includes(status) && !T(den_)) {
    throw new Otkaz(10, 'NODATE', 'СПРОСИ ЧЕЛОВЕКА дословно:\n«Какого числа?»\n\nДату пиши с его слов.');
  }
  if (['sent', 'chased'].includes(status)) {
    if (M._budushchaya(den_)) {
      throw new Otkaz(10, 'FUTURE', pct('СПРОСИ ЧЕЛОВЕКА дословно:\n«%s ещё не наступило — письмо уже отправлено или '
        + 'только будет?»', [den_.isoformat()]));
    }
    if (M.PRIKAZ_RX.search(slova) || !M.OTPRAVIL_RX.search(slova) || M.NE_OTPRAVIL_RX.search(M._norm(slova))) {
      throw new Otkaz(10, 'NOTSENT', 'СКАЖИ ЧЕЛОВЕКУ дословно:\n«Я ничего не отправляю: письма уходят из вашей '
        + 'почты. Когда отправите — напишите, кому и какого числа.»');
    }
  }
  let itog;
  if (status === 'sent') {
    if (!T(G(z, 'draft_fp')) || !ravno(G(z, 'draft_package_fp'), M.otpechatok(Zp))) {
      throw new Otkaz(10, 'NOTSHOWN', pct('ТВОЯ РАБОТА: черновик письма для %s не показан или пакет изменился. Выполни '
        + '`draft %s` и покажи черновики.', [I(c, 'name'), ref]));
    }
    o.update(z, D([['status', 'отправлено'], ['sent_at', den_.isoformat()], ['sent_words', slova],
      ['sent_recorded_at', M._seychas()]]));
    const dati = o.values(I(H, 'suppliers')).filter((x) => T(G(x, 'sent_at'))).map((x) => M._data(G(x, 'sent_at')));
    pset(H, 'rfq_issued_at', o.minKey(dati).isoformat());
    itog = pct('отправлено %s (со слов: «%s»)', [den_.isoformat(), slova]);
    if (ravno(G(or(G(Zp, 'triggered_by'), D([])), 'kind'), 'supplier_caused_flag')) {
      itog += pct('. Запрос поставщикам — третья отметка цепочки: %s.%s', [H.rfq_issued_at,
        M.otrezki_flaga(M.prochitat_flag(Zp, P), H.rfq_issued_at)]);
    }
  } else if (status === 'chased') {
    if (!T(G(z, 'chase_drafted_at'))) {
      throw new Otkaz(10, 'NOTSHOWN', pct('ТВОЯ РАБОТА: черновика напоминания для %s не было — выполни `track %s`.', [
        I(c, 'name'), ref]));
    }
    o.update(z, D([['chased_at', den_.isoformat()], ['chased_words', slova]]));
    itog = pct('напоминание отправлено %s', [den_.isoformat()]);
  } else if (status === 'extended') {
    o.update(z, D([['extended_to', den_.isoformat()], ['extended_words', slova]]));
    itog = pct('срок продлён до %s (прежний — %s)', [den_.isoformat(), G(Zp, 'response_due')]);
  } else if (status === 'declined') {
    const citata = G(kv, 'quote', '');
    const po = ospath.join(P, pct('ответ-%s.md', [inn]));
    if (!T(citata) || !ospath.isfile(po) || !M._norm(M._tekst(po)).includes(M._norm(citata))) {
      throw new Otkaz(10, 'NOTDECLINED', pct('СКАЖИ ЧЕЛОВЕКУ дословно:\n«Отказом считаю только письменный отказ '
        + 'поставщика. Молчание — «нет ответа», событие остаётся открытым. Если '
        + 'отказ есть — пришлите его текст.»\n\nТекст отказа положи в %s как есть '
        + 'и передай цитату стандартным вводом: quote=- <<\'OTVET\', следом '
        + 'цитата, последней строкой OTVET.', [M._put(po)]));
    }
    o.update(z, D([['status', 'отказался'], ['declined_quote', citata], ['declined_recorded_at', M._seychas()]]));
    itog = pct('отказался письменно: «%s»', [citata]);
  } else {
    throw new Otkaz(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: status — sent, chased, extended или declined.');
  }
  M._hod_zapisat(P, H);
  M._uchet_zapisat(P, Zp, H);
  return pct('СКАЖИ ЧЕЛОВЕКУ дословно:\n«Записал: %s — %s.»', [I(c, 'name'), itog]);
}

Object.assign(M, { _predlozheniya, sostoyanie, _tablica_ucheta, k_track, _gde_my, _track_zapis });

// ---------------------------------------------------------------- ответ поставщика: карточка и разбор

const _klyuchi_cen = (Zp) => o.seq(I(Zp, 'breaks')).map((b) => pct('Цена %s', [M._q(b)]));

function zagotovka_kartochki(Zp, inn) {
  const c = or(M._kand(Zp, inn), D([]));
  const s = [pct('Поставщик: %s', [or(G(c, 'name'), '')]), pct('ИНН: %s', [inn]), 'Получен: ', 'Как получен: письмо',
    'Источник: ', 'Валюта: ', 'НДС: '].concat(_klyuchi_cen(Zp).map((k) => k + ': '),
    M.POLYA.slice(2).map((k) => k + ': '), M.POVTORNYE.map((k) => k + ': '));
  return s.join('\n') + '\n';
}

const RX_POLE = re.compile(String.raw`^\s*([^:]+?)\s*:\s*(.*)$`);

function prochitat_kartochku(tekst, Zp) {
  const ceny = _klyuchi_cen(Zp);
  const znaya = new Set(M.SLUZHEBNYE.concat(M.POLYA, M.POVTORNYE, ceny));
  const K = D(M.POVTORNYE.map((k) => [k, []])), osh = [];
  M._splitlines(tekst).forEach((s, i) => {
    const n = i + 1;
    if (!str.strip(s) || str.lstrip(s).startsWith('#')) return;
    const m = RX_POLE.match(s);
    if (!m) {
      osh.push(pct('строка %d «%s» — нужно «Поле: значение»', [n, str.strip(s)]));
      return;
    }
    const k = m.group(1), v = str.strip(m.group(2));
    if (!znaya.has(k)) {
      osh.push(pct('строка %d: поля «%s» в форме нет; поля цен: %s', [n, k, ceny.join(', ')]));
      return;
    }
    if (M.POVTORNYE.includes(k)) {
      if (!M.PUSTO.includes(str.lower(v))) K[k].push(v);
    } else if (o.own(K, k)) {
      osh.push(pct('поле «%s» дважды', [k]));
    } else {
      pset(K, k, M.PUSTO.includes(str.lower(v)) ? '' : v);
    }
  });
  return [K, osh];
}

/** [цена за единицу разрыва или None, причина пустоты]. */
const _cena = (v, b) => _cena_ed(v, b).slice(0, 2);

M.ZNAK_DENEG = String.raw`(?:₽|руб\w*\.?|р\.|р(?![а-яa-z])|\$|€|usd|eur|cny|юан\w*|долл\w*|евро)`;
// слова, после которых число остаётся суммой: «15 000 разово», «3 900 за партию»
M.SLOVA_PRI_SUMME = ['за', 'до', 'при', 'на', 'без', 'с', 'в', 'и', 'или', 'не', 'разово', 'единоразово',
  'единовременно', 'ндс', 'включая', 'вкл', 'итого', 'всего'];

/** [сумма или None, причина] — по месту числа, а не по значению (см. supply.py). */
function _summa_deneg(s) {
  const t = M._bez_dat(M._norm(s));
  if (re.search(pct(String.raw`\d\s*(?:-|\.\.\.?)\s*\d|\bот\s+\d[\d\s,.]*\s*%s?\s*до\s+\d`, [M.ZNAK_DENEG]), t)) return [null, 'диапазон'];
  const dengi = [], golye = [];
  for (const [nach, kon, x, otk] of M._chisla_teksta(t)) {
    const do_ = t.slice(Math.max(0, nach - 30), nach), posle = t.slice(kon);
    if (M.NE_DENGI_DO_RX.search(do_)) continue;
    if (otk) return [null, otk];   // спорное число («1.234» — тысяча или дробь?) не угадываем
    const mn = re.match(pct(String.raw`\s*(тыс\w*\.?|млн\.?)?\s*(%s)?`, [M.ZNAK_DENEG]), posle);
    if (mn.group(1) || mn.group(2) || re.search(String.raw`[$€₽]\s*$`, do_)) {
      dengi.push(x * ((mn.group(1) || '').startsWith('тыс') ? 1000 : mn.group(1) ? 1000000 : 1));
      continue;
    }
    const slovo = re.match('\\s*([а-яa-z]+|%)', posle);
    if (slovo && !M.SLOVA_PRI_SUMME.includes(slovo.group(1))) continue;
    golye.push(x);
  }
  const vse = o.sortedSet(dengi.length ? dengi : golye);
  if (vse.length === 1) return [vse[0], ''];
  return [null, !vse.length ? 'не названа' : 'неясно, какое число — цена'];
}

/** [цена оснастки или None, причина]. Цена за штуку оснастки — не сумма: на количество не множим, спрашиваем. */
function _cena_osnastki(v) {
  const t = M._bez_dat(M._norm(v));
  if (re.search(String.raw`(?:^|[\s,(])по\s+\d|\d\s*(?:шт\w*\.?|ед\w*\.?)?\s*[x×*]\s*\d|`
    + String.raw`(?:/|\bза\s+(?:1\s*)?)(?:шт|штук|ед(?![а-я])|единиц)|\bкажд`, t)) {
    return [null, 'названа за штуку — нужна сумма за всю оснастку'];
  }
  return _summa_deneg(t);
}

/** str(q) Python для количества разрыва: int — цифрами, float — repr. */
const strQ = (q) => strPy(q);

/** [цена за единицу разрыва или None, причина пустоты, (цена, единица) как названо — при пересчёте единицы]. */
function _cena_ed(v, b) {
  if (!T(v)) return [null, 'не указано', null];
  let t = M._norm(v);
  const q = I(b, 'qty');
  const kol = [Number.isInteger(N(q)) ? String(Math.trunc(N(q))) : strQ(fl(q)), M._norm(M.den(q))].map((x) => re.escape(x)).join('|');
  // «100 шт — 38 руб./шт»: число разрыва в начале — подпись строки, а не цена (см. supply.py)
  t = re.sub(pct(String.raw`^(?:при\s+|на\s+|от\s+)?(?:%s)(?![\d.,]?\d)(?:\s*(?:%s|%s\w*)\.?\s*[-:]?|\s*[-:])\s*`, [
    kol, M.ED_RX, re.escape(M._norm(I(b, 'uom')))]), '', t);
  if (re.search(String.raw`с\s+ндс|в\s+т\.\s*ч\.?\s*ндс|в\s+том\s+числе\s+ндс|включая\s+ндс|вкл\.?\s*ндс|`
    + String.raw`с\s+уч[её]том\s+ндс|ндс\s+включ|включ\w*\s+ндс`, t)) return [null, 'с НДС', null];
  if (re.search(pct(String.raw`за\s+(?:вс\w*\s+|весь\s+|эту\s+|данн\w+\s+)?(?:парти|лот|объ[её]м)|за\s+вс\w+|за\s+весь|`
    + String.raw`за\s+комплект|итого|всего|за\s+(?!1\s*%s)\d[\d\s]*(?:[.,]\d+)?\s*%s`, [M.ED_RX, M.ED_RX]), t)) {
    return [null, 'за партию', null];
  }
  if (re.search(String.raw`\d\s*(?:-|\.\.\.?)\s*\d|\bот\s+\d[\d\s,.]*\s*(?:₽|руб\S*)?\s*до\s+\d`, t)) return [null, 'диапазон', null];
  if (M.spornye(t).length) return [null, 'неясно, какое число — цена', null];
  // число целиком и по общему правилу: «1.250,50 руб./шт» — 1 250,5, а не 250,5
  let m = re.search(pct(String.raw`(?<![\d.,])(\d{1,3}(?:[ ` + '\u00a0\u202f' + String.raw`]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)*)\s*(?:₽|руб\S*|р\.|\$|€|usd|eur|`
    + String.raw`cny|юан\S*|долл\S*|евро)?\s*(?:/|за\s+)(?:1\s*)?(%s)`, [M.ED_RX]), t);
  if (m) {
    let cena;
    try {
      cena = Z.chislo(m.group(1));
    } catch (e) {
      if (e instanceof Z.Otkaz) return [null, 'неясно, какое число — цена', null];
      throw e;
    }
    const ed = M.edinica(m.group(2)), ed_b = M.edinica(I(b, 'uom'));
    if (ed && ed_b && ed[0] === ed_b[0]) return [cena, '', null];
    const k = ed && ed_b ? M.kolichestvo_v(1, I(b, 'uom'), m.group(2)) : null;
    if (k === null) return [null, 'за другую единицу', null];   // «95 руб./кг» при разрыве в листах — не цена листа
    return [pyRound(cena * k, 6), '', [cena, ed[0]]];
  }
  m = re.search(String.raw`\d\s*(?:₽|руб\S*|р\.|\$|€|usd|eur|cny|юан\S*|долл\S*|евро)?\s*(?:/|\bза\s+)(?:1\s*)?([а-яa-z]{2,})`, t);
  if (m && !M._norm(m.group(1)).startsWith(o.srez(str.rstrip(M._norm(I(b, 'uom')), '.'), 0, 3))) {
    return [null, 'за другую единицу', null];   // «95 руб./рулон» при разрыве в листах
  }
  const ch = M.chisla(t);
  if (ch.length === 1) return [ch[0], '', null];
  return [null, 'неясно, какое число — цена', null];
}

M.VALYUTY_RX = [['RUB', String.raw`руб|₽|\bр\.|rub`], ['USD', String.raw`\$|usd|доллар`], ['EUR', '€|eur|евро'], ['CNY', 'cny|юан|¥']];
M.OPLATA_RX = String.raw`(?:оплат\w*|расч[её]т\w*|плат[её]ж\w*|платим|платить)\s+(?:\w+\s+){0,2}?в\s+\S+`;

const _valyuty = (t) => M.VALYUTY_RX.filter(([, rx]) => re.search(rx, t)).map(([kod]) => kod);

/** Валюта цены или None. Названо несколько — None: какую брать, не угадываю. */
function _valyuta(v) {
  const k = _valyuty(M._norm(v));
  return k.length === 1 ? k[0] : null;
}

/** [валюта цены, валюта оплаты или None, сколько валют названо]. */
function _valyuta_i_oplata(v) {
  const t = M._norm(v);
  const vse = _valyuty(t);
  if (vse.length <= 1) return [vse.length ? vse[0] : null, null, vse.length];
  const cena = _valyuty(re.sub(M.OPLATA_RX, ' ', t));
  const oplata = vse.filter((k) => !cena.includes(k));
  if (cena.length === 1 && oplata.length === 1) return [cena[0], oplata[0], vse.length];
  return [null, null, vse.length];
}

/** [ставка, статус]. «УСН 6 %» — ставка налога УСН, не НДС; «УСН, но НДС платим 5 процентов» — плательщик 5 %. */
function _nds(v) {
  let t = M._norm(v);
  if (!t) return [null, null];
  t = re.sub(String.raw`(?:усн|упрощ\w*(?:\s+систем\w*)?(?:\s+налогообложени\w*)?)\s*[,(:-]?\s*(?:доходы\s*)?`
    + String.raw`\d+(?:[.,]\d+)?\s*(?:%|процент\w*)`, ' усн ', t);
  const proc = String.raw`(\d+(?:[.,]\d+)?)\s*(?:%|процент)`;
  if (re.search(String.raw`не\s+облага|без\s+ндс|усн|упрощ|не\s+плательщ|не\s+являемся\s+плательщ|освобожд`, t)) {
    const m = re.search(String.raw`ндс\D{0,20}?` + proc, t);
    if (m) return [Z.pyFloat(m.group(1).split(',').join('.')), 'плательщик'];
    return [null, 'не облагается'];
  }
  const m = re.search(proc, t);
  if (m) return [Z.pyFloat(m.group(1).split(',').join('.')), 'плательщик'];
  return [null, null];
}

const RX_SROK = re.compile(String.raw`(\d+)\s*(?:-\s*(\d+)\s*)?(раб\w*\s*(?:дн\w*|д\.)|календ\w*\s*(?:дн\w*|д\.)|дн\w*|д\.|недел\w*|нед\.?|`
  + String.raw`месяц\w*|мес\.?)`);
const RX_SOBYTIE = re.compile(String.raw`(?:^|\s)(?:от|с|после)\s+(?:момента\s+|даты\s+|дня\s+)?[а-яa-z]{3,}`);

/** [число, единица: раб|кал|нед|мес, событие] или None, если нет числа или события. */
function srok(v) {
  const t = M._norm(v);
  const m = RX_SROK.search(t), sob = RX_SOBYTIE.search(t);
  if (!m || !sob) return null;
  const n = Math.trunc(Z.pyFloat(m.group(2) || m.group(1)));
  const e = m.group(3);
  const ed = e.startsWith('раб') ? 'раб' : e.startsWith('нед') ? 'нед' : e.startsWith('мес') ? 'мес' : 'кал';
  return [n, ed, str.strip(sob.group(0))];
}

function _gotovo_k(start, s) {
  const [n, ed] = s;
  if (ed === 'раб') return M._plus_rabochie(start, n);
  if (ed === 'нед') return start.add(new dt.PyTimedelta({ days: 7 * n }));
  if (ed === 'мес') return M._plus_mesyacy(start, n);
  return start.add(new dt.PyTimedelta({ days: n }));
}

const RX_POLUCHEN = re.compile(String.raw`^(\d{4}-\d{2}-\d{2})(?:[T ](\d{1,2}:\d{2}))?\s*([+-]\d{2}:?\d{2})?$`);

function _poluchen(v) {
  v = sstrip(v);
  const m = RX_POLUCHEN.match(v);
  if (!m) {
    const d = M._data(v);
    return T(d) ? [d.isoformat(), d] : [null, null];
  }
  const d = M._data(m.group(1));
  if (!T(d)) return [null, null];
  if (m.group(2) && m.group(3)) {
    const pz = m.group(3).includes(':') ? m.group(3) : m.group(3).slice(0, 3) + ':' + m.group(3).slice(3);
    return [pct('%sT%s:00%s', [m.group(1), m.group(2).padStart(5, '0'), pz]), d];
  }
  return [m.group(1), d];
}

Object.assign(M, { _klyuchi_cen, zagotovka_kartochki, prochitat_kartochku, _cena, _summa_deneg, _cena_osnastki, _cena_ed,
  _valyuty, _valyuta, _valyuta_i_oplata, _nds, srok, _gotovo_k, _poluchen });

/** Карточка → предложение по договору. Перенос, не приведение; пропуски считает код, перебирая поля формы. */
function razobrat(Zp, inn, K, syroy, P) {
  const c = M._kand(Zp, inn);
  const nedoslovno = [];
  for (const k of M.POLYA.concat(_klyuchi_cen(Zp))) {
    const v = or(G(K, k), '');
    if (T(v) && !M._norm(syroy).includes(M._norm(v))) nedoslovno.push(pct('%s: «%s»', [k, v]));
  }
  for (const k of M.POVTORNYE) {
    for (const v of or(G(K, k), [])) {
      if (!M._norm(syroy).includes(M._norm(v))) nedoslovno.push(pct('%s: «%s»', [k, v]));
    }
  }
  if (nedoslovno.length) {
    throw new Otkaz(10, 'NOTVERBATIM', pct('ТВОЯ РАБОТА: в карточке значения не слово в слово из ответа поставщика:\n- %s\n\n'
      + 'Перепиши выпиской из ответ-%s.md как есть: не дели цену партии на штуки, не '
      + 'пересчитывай, не додумывай. Чего поставщик не сказал — оставь пустым. Затем '
      + 'снова `ingest %s %s`.', [nedoslovno.join('\n- '), inn, I(Zp, 'event_ref'), inn]));
  }
  const propusk = [];
  let [received_at, d_pol] = _poluchen(G(K, 'Получен'));
  const iz_budushchego = M._poluchen_iz_budushchego(received_at, d_pol), d_iz_budushchego = d_pol;
  if (iz_budushchego) d_pol = null;   // дата позже сегодняшней — не доверяем: срок действия цены от неё не считается
  let [valyuta, oplata, nazvano_valyut] = _valyuta_i_oplata(G(K, 'Валюта'));
  let osnova_v = 'поле «Валюта»';
  if (!valyuta && !nazvano_valyut) {
    const znaki = unikalnye(_klyuchi_cen(Zp).filter((k) => T(G(K, k))).map((k) => _valyuta(G(K, k)))).filter((x) => x !== null);
    if (znaki.length === 1) [valyuta, osnova_v] = [znaki[0], 'знак в цене'];
  }
  const [stavka, nds_status] = _nds(G(K, 'НДС'));
  const s1 = or(G(K, 'Срок первой партии'), ''), s2 = or(G(K, 'Срок серийной партии'), '');
  const breaks = [];
  const kl = _klyuchi_cen(Zp);
  o.seq(I(Zp, 'breaks')).forEach((b, i) => {
    if (i >= kl.length) return;
    const k = kl[i];
    const v = or(G(K, k), '');
    const [u, pr, nazvano] = _cena_ed(v, b);
    const z = D([['quantity', I(b, 'qty')], ['uom', I(b, 'uom')], ['unit_price', fl(u)], ['as_quoted', v || 'не указано'],
      ['lead_time_first_article', s1 || null], ['lead_time_production', s2 || null],
      ['source_ref', pct('ответ-%s.md, %s', [inn, k])]]);
    if (u === null) {
      pset(z, 'unit_price_null_reason', pr);
      propusk.push(pct('цена за единицу при %s%s', [M._q(b), pr !== 'не указано' ? pct(' (%s)', [pr]) : '']));
    }
    if (nazvano) pset(z, 'unit_price_quoted', D([['price', fl(nazvano[0])], ['uom', nazvano[1]]]));
    breaks.push(z);
  });
  if (!valyuta) propusk.push(nazvano_valyut < 2 ? 'валюта' : 'валюта цены (названо несколько, какая у цены — неясно)');
  if (!nds_status) propusk.push('НДС');
  if (!srok(s1)) propusk.push('срок первой партии от названного события');
  if (!srok(s2)) propusk.push('срок серийной партии от названного события');
  const osn = M._norm(G(K, 'Оснастка'));
  const v_cene = M._norm(G(K, 'Оснастка в цене'));
  let t_cena = null, t_v_cene = null, t_zametka = null;
  const ne_v_cene = re.search(String.raw`не\s+(?:в\s+цен|включ|вход)|(?:в\s+цен\w*|включ\w*)\s*[:\-]?\s*(?:нет|не)(?![а-я])|`
    + String.raw`в\s+цену\s+не`, osn) || re.match(String.raw`^(?:нет|не\s)`, v_cene);
  if (!ne_v_cene && (re.search(String.raw`в\s+цен|включ`, osn) || re.match('^(да|включена)', v_cene))) {
    t_v_cene = true;
    propusk.push('цена оснастки отдельно от цены детали');
  } else if (re.search(String.raw`не\s+нужн|не\s+требу|без\s+оснастк|оснастк\w*\s+не\s+(?:нужн|треб)|не\s+понадоб`, osn)) {
    [t_cena, t_zametka, t_v_cene] = [0, G(K, 'Оснастка'), false];
  } else if (M.chisla(osn).length) {
    let prichina;
    [t_cena, prichina] = _cena_osnastki(osn);
    t_cena = fl(t_cena);
    t_zametka = G(K, 'Оснастка');
    t_v_cene = !v_cene ? false : !v_cene.startsWith('да');
    if (t_cena === null) {
      propusk.push(prichina === 'не названа' ? 'оснастка: цена или слова, что не нужна' : pct('цена оснастки (%s)', [prichina]));
    }
  } else {
    propusk.push('оснастка: цена или слова, что не нужна');
    if (ne_v_cene) t_v_cene = false;
  }
  const vladelec = or(G(K, 'Чья оснастка'), null);
  if ((T(t_cena) || T(t_v_cene)) && !T(vladelec)) propusk.push('чья оснастка');
  const mp = M._norm(G(K, 'Минимальная партия'));
  let moq = null, moq_uom = I(I(I(Zp, 'breaks'), 0), 'uom');
  const sp_mp = M.spornye(mp);
  if (sp_mp.length) {   // «1,000 шт» — тысяча или одна? Не берём и не выбрасываем: в пропуски с числом
    propusk.push(pct('минимальная партия (число «%s» не прочитать однозначно)', [sp_mp[0].tekst]));
  } else if (mp) {
    const ch = M.chisla(mp);
    if (ch.length) {
      moq = fl(ch[0]);
      const m = re.search(pct(String.raw`\d\s*(%s)`, [M.ED_RX]), mp);
      moq_uom = m && M.edinica(m.group(1)) ? M.edinica(m.group(1))[0] : moq_uom;
    } else if (re.search(String.raw`нет|не\s+огранич|любо`, mp)) {
      moq = 0;
    }
  }
  if (moq === null && !sp_mp.length) propusk.push('минимальная партия');
  const vd = or(G(K, 'Цена действует'), '');
  let validity = M._data(vd);
  if (!T(validity) && T(vd)) {
    const m = re.search(String.raw`(\d+)\s*(календ\w*\s*)?(дн\w*|д\.|недел\w*|месяц\w*|мес)`, M._norm(vd));
    if (m && T(d_pol)) {
      const n = Math.trunc(Z.pyFloat(m.group(1))), e = m.group(3);
      validity = e.startsWith('мес') ? M._plus_mesyacy(d_pol, n)
        : d_pol.add(new dt.PyTimedelta({ days: n * (e.startsWith('нед') ? 7 : 1) }));
    }
  }
  if (!T(validity)) propusk.push('срок действия цены');
  const tk = M._norm(G(K, 'Требования к качеству'));
  let isk = o.seq(or(G(K, 'Исключение по требованиям'), [])).slice();
  let priem;
  if (!tk && !isk.length) {
    priem = 'not_stated';
    propusk.push('принятие требований к качеству');
  } else if (isk.length || re.search(String.raw`кроме|за\s+исключени|исключени|не\s+принима|с\s+оговорк|не\s+соглас`, tk)) {
    priem = 'accepted_with_exceptions';
    if (!isk.length) isk = [G(K, 'Требования к качеству')];
  } else if (re.search('принима|соглас|принят|выполн|соблюд', tk)) {
    priem = 'accepted_all';
  } else {
    priem = 'not_stated';
    propusk.push('принятие требований к качеству');
  }
  const zapis = D([
    ['contract_version', M.KONTRAKT], ['site', I(Zp, 'site')], ['event_ref', I(Zp, 'event_ref')],
    ['bid_ref', ''], ['supersedes', null], ['supplier_inn', inn],
    ['supplier_name', c ? I(c, 'name') : or(G(K, 'Поставщик'), pct('ИНН %s', [inn]))],
    ['supplier_name_verbatim', or(G(K, 'Поставщик'), '')],
    ['approval_status', c ? I(c, 'approval_status') : 'not_confirmed_approved'],
    ['not_on_candidate_list', !c],
    ['received_at', received_at], ['received_via', o.or(G(M.KAK_POLUCHEN, M._norm(G(K, 'Как получен'))), null) || 'pasted'],
    ['source_ref', G(K, 'Источник')], ['ingested_at', M._seychas()],
    ['currency', valyuta], ['currency_basis', valyuta ? osnova_v : null], ['payment_currency', oplata],
    ['vat_rate', fl(stavka)], ['vat_status', nds_status], ['vat_as_quoted', or(G(K, 'НДС'), null)],
    ['breaks', breaks], ['tooling_price', t_cena], ['tooling_in_unit_price', t_v_cene],
    ['tooling_ownership', vladelec], ['tooling_note', t_zametka], ['moq', moq], ['moq_uom', moq_uom],
    ['validity_until', T(validity) ? validity.isoformat() : null], ['validity_as_quoted', vd || null],
    ['freight_basis', or(G(K, 'Базис поставки'), null)], ['quality_clause_acceptance', priem],
    ['clause_exceptions', isk], ['exceptions', o.seq(or(G(K, 'Прочее исключение'), [])).slice()],
    ['conformance', propusk.length ? 'off_format' : 'conforming'], ['fields_missing', propusk],
    ['restatement_requested', false],
    ['raw_sha256', crypto.createHash('sha256').update(Buffer.from(syroy, 'utf8')).digest('hex')],
    ['after_decision', ospath.isfile(ospath.join(P, M.VYBOR))],
  ]);
  if (!received_at) {
    pset(zapis, 'received_at_reason', 'дата получения не указана');
  } else if (iz_budushchego) {
    pset(zapis, 'received_at_from_future', true);
    pset(zapis, 'received_at_reason', pct('из будущего: получен %s, а сегодня %s — дате не доверяю, срок цены от неё '
      + 'не считаю', [d_iz_budushchego.isoformat(), M._segodnya().isoformat()]));
  }
  return zapis;
}

function k_ingest(args) {
  if (args.length !== 2) throw new Otkaz(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: `ingest <номер события> <ИНН>`.');
  const [ref, inn] = args;
  if (!re.match(String.raw`^\d{10}(\d{2})?$`, inn)) throw new Otkaz(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: ИНН — 10 или 12 цифр.');
  const P = M.papka(ref);
  const Zp = M.zagruzit_zapros(P, ref);
  const H = M._hod(P);
  const po = ospath.join(P, pct('ответ-%s.md', [inn])), pk = ospath.join(P, pct('карточка-%s.md', [inn]));
  if (!ospath.isfile(po)) {
    throw new Otkaz(10, 'NORAW', pct('ТВОЯ РАБОТА: положи ответ поставщика в %s как есть — текст письма или файла целиком, '
      + 'ничего не правя. Затем снова `ingest %s %s`.', [M._put(po), ref, inn]));
  }
  const syroy = M._tekst(po);
  if (!ospath.isfile(pk)) {
    M._zapisat(pk, zagotovka_kartochki(Zp, inn));
    throw new Otkaz(10, 'CARD', pct('ТВОЯ РАБОТА: заполни карточку %s выписками из %s слово в слово: в каждое поле — слова '
      + 'поставщика как есть; цену партии не дели на штуки; не сказал — оставь пустым. «Получен», '
      + '«Как получен» (письмо, файл, таблица, вставлено), «Источник» — откуда ответ. Затем '
      + 'снова `ingest %s %s`.', [M._put(pk), M._put(po), ref, inn]));
  }
  const [K, osh] = prochitat_kartochku(M._tekst(pk), Zp);
  if (sstrip(G(K, 'ИНН')) !== inn) osh.push(pct('ИНН в карточке «%s» не совпадает с %s', [G(K, 'ИНН'), inn]));
  for (const k of ['Поставщик', 'Источник']) if (!T(G(K, k))) osh.push(pct('поле «%s» пустое', [k]));
  if (!o.own(M.KAK_POLUCHEN, M._norm(G(K, 'Как получен')))) osh.push('«Как получен» — письмо, файл, таблица или вставлено');
  if (osh.length) {
    throw new Otkaz(10, 'BADCARD', pct('ТВОЯ РАБОТА: карточка %s не принята:\n- %s\n\nИсправь и снова `ingest %s %s`.', [
      M._put(pk), osh.join('\n- '), ref, inn]));
  }
  const zapis = razobrat(Zp, inn, K, syroy, P);
  const pz = ospath.join(P, pct('предложение-%s.json', [inn]));
  let n = 1;
  if (ospath.isfile(pz)) {
    const staroe = M._predlozhenie(P, inn);
    n = M._intPy(M._rsplit1(I(staroe, 'bid_ref'), '/')[1]);
    if (!ravno(G(staroe, 'raw_sha256'), zapis.raw_sha256)) {
      M._zapisat_json(ospath.join(P, pct('предложение-%s-%d.json', [inn, n])), staroe);
      pset(zapis, 'supersedes', I(staroe, 'bid_ref'));
      n += 1;
    } else {
      pset(zapis, 'supersedes', G(staroe, 'supersedes'));
    }
  }
  pset(zapis, 'bid_ref', pct('%s/%s/%d', [ref, inn, n]));
  let pismo = '', dok_pereof = '';
  const c = M._kand(Zp, inn) || D([['inn', inn], ['name', zapis.supplier_name], ['email', ''],
    ['approval_status', 'not_confirmed_approved'], ['requalification', '']]);
  if (zapis.conformance === 'off_format' && I(Zp, 'procedure') === 'свободная') {
    const telo = ['Добрый день!', '',
      pct('Спасибо за ответ на запрос цены %s. Чтобы сравнить его с другими, просим прислать ответ по форме '
        + 'из запроса и дописать:', [ref])].concat(zapis.fields_missing.map((f) => pct('- %s', [M._nedostayot_slovami(f)])),
      ['Сами пересчитывать ответ мы не будем.']);
    const u = M._uslovia_zaderzhki(Zp, c, H).filter((x) => !x.includes('срока ответа'));
    pismo = M._pismo(Zp, c, u, 'ПИСЬМО ПОСТАВЩИКУ', telo);
    const nar = M.proverit_naruzhu(pismo, Zp)[1];
    if (nar.length) {
      throw new Otkaz(14, 'FAILURE', pct('СКАЖИ ЧЕЛОВЕКУ дословно:\n«Черновик просьбы переоформить не прошёл проверку: '
        + '%s.»', [nar.join('; ')]));
    }
    M._zapisat(ospath.join(P, pct('переоформление-%s.md', [inn])), pismo + '\n');
    dok_pereof = M._vypustit_pisma(Zp, H, [c], 'ПЕРЕОФОРМЛЕНИЕ', () => telo);
    pset(zapis, 'restatement_requested', true);
  }
  M._zapisat_json(pz, zapis);
  const z = o.setdefault(I(H, 'suppliers'), inn, D([]));
  pset(z, 'bid_ref', zapis.bid_ref);
  M._hod_zapisat(P, H);
  const breaksZ = o.seq(I(Zp, 'breaks'));
  const ceny = zapis.breaks.slice(0, breaksZ.length).map((x, i) => pct('%s — «%s»', [M._q(breaksZ[i]), x.as_quoted])).join('; ');
  const s = ['| Поставщик | Источник | Цены, как написал поставщик | Форма | Не хватает |', '|---|---|---|---|---|',
    pct('| %s | %s | %s | %s | %s |', [zapis.supplier_name, zapis.source_ref, ceny,
      zapis.conformance === 'conforming' ? 'по форме' : 'не по форме', zapis.fields_missing.join(', ') || '—'])];
  if (zapis.not_on_candidate_list) s.push(pct('\nВнимание: %s нет среди кандидатов — не подтверждён как одобренный.', [zapis.supplier_name]));
  if (T(G(zapis, 'received_at_from_future'))) {
    s.push(pct('\nДата получения из будущего: %s. Проверьте её в письме.', [o.srez(zapis.received_at_reason, 'из будущего: '.length)]));
  }
  if (zapis.after_decision) {
    s.push('\nОтвет пришёл после записи выбора: он будет в сравнении, а запись выбора не меняется, пока вы не решите заново.');
  }
  if (T(zapis.supersedes)) s.push(pct('\nЭто новая версия ответа: заменяет %s.', [zapis.supersedes]));
  if (pismo) {
    s.push(pct('\nЧерновик просьбы переоформить — я ничего не отправлял:\n%s\n\n%s', [pismo, dok_pereof]));
  } else if (zapis.conformance === 'off_format') {
    s.push(pct('\nЗакупка по %s-ФЗ: переоформления нет, заявку оценивают по критериям документации.', [I(Zp, 'procedure')]));
  }
  return pct('СКАЖИ ЧЕЛОВЕКУ дословно:\n«%s»\n\nЗапись: %s. Когда ответы собраны — `compare %s`.', [s.join('\n'), M._put(pz), ref]);
}

Object.assign(M, { razobrat, k_ingest });
