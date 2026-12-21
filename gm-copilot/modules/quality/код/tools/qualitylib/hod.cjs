'use strict';
// Ход цепочки «акт → 8D» на JS — перенос hod.py (эталон — он, рядом): где стоим, что дальше, слова человека на точках
// подтверждения, уведомление отправлено, закрытие в реестре. akt, capa и vid — по требованию (они зовут друг друга).
const path = require('path');
const o = require(path.join(__dirname, 'obshchee.cjs'));
const reestr = require(path.join(__dirname, 'reestr.cjs'));
const vorota = require(path.join(__dirname, 'vorota.cjs'));

const { re, str, dt, ospath } = o._sovm;
const { D, T, g, I, own, pct, pset, setdefault, update, sorted, unikalnye } = o;
const A = () => require(path.join(__dirname, 'akt.cjs'));
const K = () => require(path.join(__dirname, 'capa.cjs'));
const V = () => require(path.join(__dirname, 'vid.cjs'));

const TOCHKI = 'Точки подтверждения цепочки «акт → 8D»: 1 — после шага 2: находка, требование, количество под '
  + 'подозрением, изоляция; 2 — после шага 7: разница между внутренним 8D и пакетом для заказчика.';
const STOIT_TREBOVANIE = 'цепочка стоит на шаге 2: требование не найдено. Найдётся — пришлите его, акт запишется и '
  + 'подтвердится заново';

const nachalo_zaglavnoe = (s) => str.upper(o.srez(s, 0, 1)) + o.srez(s, 1);

/** Команда, которую человеку не показывают: она нужна модели, когда цепочка стоит. */
function dlya_modeli(akt) {
  if (reestr.status_akta(akt) === 'blocked') {
    return o.rabota(pct('Найдётся требование — %s, затем %s.', [o.kom('ncr requirement', I(akt, 'ncr_ref'), '-'),
      o.kom('ncr write', I(akt, 'ncr_ref'))]));
  }
  return '';
}

/** [команда-строка, пояснение] следующего шага или [None, почему стоим]. */
function sleduyushchee(akt) {
  const ref = I(akt, 'ncr_ref');
  const ch = I(akt, 'chain');
  const done = g(akt, 'done', D([]));
  for (const [k, kom, chto] of A().SHAGI_AKTA) {
    if (!T(g(done, k))) return [o.kom(kom, ref, k === 'history' ? '<файл|нет>' : '-'), 'шаг 2 — ' + chto];
  }
  if (!T(g(done, 'write'))) return [o.kom('ncr write', ref), 'записать акт'];
  if (reestr.status_akta(akt) === 'blocked') return [null, STOIT_TREBOVANIE];
  if (T(g(ch, 'gate')) || T(g(ch, 'pending_gate'))) {
    const t = T(g(ch, 'gate')) ? ch.gate : ch.pending_gate;
    return [o.kom('next', ref), 'ждём подтверждения — ' + I(vorota.IMENA, I(t, 'name'))];
  }
  if (!I(ch, 'gates_passed').some((x) => o.ravno(x, 1))) return [o.kom('ncr write', ref), 'акт изменился — записать заново и подтвердить'];
  const c = K().zagruzit(ref);
  const cd = g(c, 'done', D([]));
  for (const [k, kom, arg, chto] of [['timeline', 'capa timeline', '-', 'шаг 4 — шкала времени'],
    ['spc', 'capa spc', '<выгрузка ОТК>', 'шаг 5 — контрольная карта'],
    ['cluster', 'capa cluster', '<выгрузка ОТК>', 'шаг 5 — группировка отказов'],
    ['maint', 'capa maint', '<выгрузка ремонтов|нет>', 'шаг 5 — ремонты'],
    ['candidates', 'capa candidates', '-', 'шаг 5 — кандидаты'],
    ['8d', 'capa 8d', '-', 'шаг 6 — 8D']]) {
    if (!T(g(cd, k))) return [o.kom(kom, ref, arg), chto];
  }
  const kand = I(I(c, 'candidates'), 'list');
  const lider = kand.filter((k) => o.ravno(I(k, 'rank'), I(kand[0], 'rank')));
  if (lider.length === 1 && T(g(lider[0], 'material')) && !T(g(c, 'flag'))) {
    return [o.kom('capa flag', ref, '-'), 'шаг 6 — отметка «вина поставщика»'];
  }
  if (!T(g(cd, 'redact'))) return [o.kom('capa redact', ref), 'шаг 7 — пакет для заказчика'];
  if (!I(ch, 'gates_passed').some((x) => o.ravno(x, 2))) {
    return [o.kom('capa redact', ref), 'пакет изменился — собрать заново и утвердить разницу'];
  }
  return [null, 'цепочка дошла до конца: точка 2 пройдена, пакет для заказчика утверждён'];
}

function gde(akt) {
  const ch = I(akt, 'chain');
  const proshli = sorted(I(ch, 'gates_passed')).map((x) => pct('точка %d', [x])).join(', ') || 'ни одной';
  const stoim = g(ch, 'waiting_on');
  return pct('Акт %s. Шаг цепочки: %d. %s Пройдено: %s.', [I(akt, 'ncr_ref'), own(ch, 'step') ? ch.step : 2,
    T(stoim) ? pct('Стоим: %s.', [stoim]) : 'Не стоим ни у одной точки.', proshli]);
}

function status(argv) {
  if (!argv.length) {
    const akty = A().vse_akty();
    if (!akty.length) return [0, 'OK', o.skazhi('Актов ещё нет. Первый — с находки: что нашли, против какого требования.')];
    return [0, 'OK', o.skazhi(akty.map(gde).join('\n') + '\n' + TOCHKI)];
  }
  const akt = A().zagruzit(argv[0]);
  const [kom, chto] = sleduyushchee(akt);
  const t = gde(akt) + '\n' + TOCHKI + '\n' + (kom ? pct('Дальше: %s.', [chto]) : o.zaglavnaya(chto) + '.');
  return [0, 'OK', o.skazhi(t, kom ? pct('Затем выполни: %s\n', [kom]) : dlya_modeli(akt))];
}

function next_(argv) {
  if (!argv.length) throw new o.Otkaz(11, 'USAGE', o.ne_proshla('нужно: next <акт>.', o.kom('status') + ' — список актов.'));
  const akt = A().zagruzit(argv[0]);
  const ch = I(akt, 'chain');
  if (T(g(ch, 'gate'))) return [0, 'vopros', vorota.vopros(akt, 'Повторяю вопрос.')];
  const pg = g(ch, 'pending_gate');
  if (T(pg)) {
    let punkty;
    if (I(pg, 'name') === 'gate1') {
      if (reestr.status_akta(akt) === 'blocked') {
        throw o.vhod(pct('требование не найдено — точка 1 не открывается. %s', [o.kom('ncr requirement', I(akt, 'ncr_ref'), '-')]));
      }
      punkty = A().punkty_tochki_1(akt);
    } else {
      punkty = I(pg, 'items').map((p) => (Array.isArray(p) ? p : [I(p, 0), I(p, 1)]));
    }
    ch.pending_gate = null;
    const v = vorota.otkryt(akt, I(pg, 'name'), punkty);
    A().sohranit(akt);
    return [0, 'vopros', v];
  }
  const [kom, chto] = sleduyushchee(akt);
  if (!kom) return [0, 'OK', o.skazhi(nachalo_zaglavnoe(chto) + '.', dlya_modeli(akt))];
  return [0, 'OK', o.rabota(pct('Дальше: %s. Команда: %s.', [chto, kom]))];
}

function answer(argv) {
  if (argv.length < 2) {
    throw new o.Otkaz(11, 'USAGE', o.ne_proshla('нужно: answer <акт> otvet=- — ответ человека стандартным вводом.', ''));
  }
  const akt = A().zagruzit(argv[0]);
  const klyuch = o.klyuch_otveta(argv.slice(1), I(akt, 'ncr_ref'));
  const gt = g(I(akt, 'chain'), 'gate');
  if (!T(gt)) {
    throw o.vhod(pct('по акту %s сейчас ничего не спрошено — ответ не к чему приложить. Где стоим: %s.', [
      I(akt, 'ncr_ref'), o.kom('status', I(akt, 'ncr_ref'))]));
  }
  const slova = o.slova_iz_fayla(klyuch, I(akt, 'ncr_ref'));
  const imya = I(gt, 'name');
  const [ishod, znach] = vorota.otvet(akt, slova);
  const ref = I(akt, 'ncr_ref');
  if (ishod === 'dalshe') {
    A().sohranit(akt);
    return [0, 'vopros', znach];
  }
  if (ishod === 'zamechanie' || ishod === 'otkloneno') {
    if (ishod === 'otkloneno') {
      if (imya === 'gate1') pset(akt, 'approval_state', 'rejected');
      else if (imya === 'gate2' || imya === 'flag') {
        const c = K().zagruzit(ref);
        pset(I(c, imya === 'gate2' ? 'pack' : 'flag'), 'approval_state', 'rejected');
        K().sohranit(c);
      }
    }
    akt.chain.waiting_on = 'поправка после замечания';
    A().sohranit(akt);
    const rem = I(akt.chain, 'remarks');
    const punkt = I(rem[rem.length - 1], 'item');
    let popr;
    if (imya === 'gate1') {
      const komandy = { 'находка': o.kom('ncr new', '--popravka', '-'), 'требование': o.kom('ncr requirement', ref, '-'),
        'количество под подозрением': o.kom('ncr scope', ref, '-'), 'изоляция': o.kom('ncr locate', ref, '-') };
      const komanda = own(komandy, punkt) ? komandy[punkt] : o.kom('status', ref);
      popr = pct('Поправь пункт «%s» по словам человека: %s, затем %s — подтверждение начнётся заново.', [
        punkt, komanda, o.kom('ncr write', ref)]);
    } else if (imya === 'gate2') {
      popr = pct('Поправь по словам человека: просьбы убрать — файлом в %s; поправки 8D — %s. Повтор убрать '
        + 'нельзя.', [o.kom('capa redact', ref, '-'), o.kom('capa 8d', ref, '-')]);
    } else if (imya === 'flag') {
      popr = pct('Поправь отметку по словам человека: %s.', [o.kom('capa flag', ref, '-')]);
    } else {
      popr = 'Акт остаётся открытым в реестре.';
    }
    return [0, 'OK', o.skazhi(pct('Записал ваши слова: «%s». %s не пройдена — %s.', [znach,
      nachalo_zaglavnoe(I(vorota.IMENA, imya)),
      ishod === 'otkloneno' ? 'отклонено' : 'это замечание, а не подтверждение']), imya !== 'close' ? o.rabota(popr) : '')];
  }
  const kto = znach;
  const seychas = o.iso(o.seychas_v(akt));
  setdefault(akt.chain, 'passed_log', []).push(D([['gate', imya], ['by', kto], ['at', seychas],
    ['confirmed', I(gt, 'confirmed')]]));
  pset(akt.chain, 'gate', null);
  pset(akt.chain, 'paused_at_step', null);
  pset(akt.chain, 'waiting_on', null);
  if (imya === 'gate1') {
    pset(akt, 'approval_state', 'approved');
    pset(akt, 'approved_by', kto);
    pset(akt, 'approved_at', seychas);
    pset(akt.chain, 'gates_passed', sorted(unikalnye(I(akt.chain, 'gates_passed').concat([1]))));
    pset(akt.chain, 'step', Math.max(own(akt.chain, 'step') ? o.N(akt.chain.step) : 2, 3));
    A().sohranit(akt);
    reestr.zapisat_iz_akta(akt);
    o.pisat_tekst(ospath.join(A().papka_dokumentov(ref), 'акт.md'), A().dokument_akta(akt));
    V().vypustit(V().akt_doc(akt), pct('Акт %s', [ref]), ['html', 'pdf']);
    return [0, 'OK', o.skazhi(pct('Точка 1 пройдена: акт %s подтверждён — %s. Дальше — разбор причин.', [ref, kto]),
      o.rabota(pct('Дальше — шаг 4, шкала времени: источники, их пояса, опорное событие в двух '
        + 'системах. Образец: %s. Затем: %s.', [o.kom('example timeline'), o.kom('capa timeline', ref, '-')])))];
  }
  const c = K().zagruzit(ref);
  if (imya === 'gate2') {
    update(I(c, 'pack'), D([['approval_state', 'approved'], ['approved_by', kto], ['approved_at', seychas]]));
    K().sohranit(c);
    pset(akt.chain, 'gates_passed', sorted(unikalnye(I(akt.chain, 'gates_passed').concat([2]))));
    A().sohranit(akt);
    const vypusk = K().vypustit_paket(akt, c);
    return [0, 'OK', o.skazhi(pct('Точка 2 пройдена: разница утверждена — %s. %s. Отправляете вы '
      + 'сами; программа ничего не отправляла. D6 и D8 заполняются, когда сделают, с вашей '
      + 'подписью.', [kto, o.zaglavnaya(vypusk)]))];
  }
  if (imya === 'flag') {
    update(I(c, 'flag'), D([['approval_state', 'approved'], ['approved_by', kto], ['approved_at', seychas]]));
    o.pisat_json(I(c, 'flag_file'), c.flag);
    K().sohranit(c);
    A().sohranit(akt);
    const dalshe = kto !== 'не назвал' ? pct('Запрос другим поставщикам готовит закупка: модуль «Запрос поставщикам» заводит '
      + 'его по файлу отметки %s.', [c.flag_file]) : 'Подтверждение без имени: закупка по такой отметке действовать не будет — '
      + 'ей нужно имя того, кто подтвердил.';
    return [0, 'OK', o.skazhi(pct('Отметка «вина поставщика» подтверждена — %s. %s Программа ничего не отправляла.', [kto, dalshe]),
      o.rabota(pct('Дальше — пакет для заказчика: %s.', [o.kom('capa redact', ref)])))];
  }
  reestr.zakryt(akt, kto);
  A().sohranit(akt);
  return [0, 'OK', o.skazhi(pct('Акт %s закрыт в реестре набора — %s. В системе качества предприятия его закрывает '
    + 'владелец.', [ref, kto]))];
}

const NE_OTPRAVIL = re.compile(String.raw`^\s*(?:нет|не\s|ещё не|еще не|пока не)`, re.I);

/** Уведомление заказчику отправлено — со слов человека. */
function notified(argv) {
  const kv = {};
  const por = [];
  for (const a of argv.slice(1)) {
    const i = a.indexOf('=');
    const k = i < 0 ? a : a.slice(0, i), v = i < 0 ? '' : a.slice(i + 1);
    if (!(k in kv)) por.push(k);
    kv[k] = v;
  }
  const kvg = (k, d = null) => (Object.prototype.hasOwnProperty.call(kv, k) ? kv[k] : d);
  const slova_ok = kvg('words', '') === '-' || kvg('words', '').startsWith('@');
  if (!argv.length || por.some((k) => !['words', 'by', 'at'].includes(k)) || !slova_ok || !str.strip(kvg('by', ''))
      || kvg('by') === '-') {
    throw new o.Otkaz(11, 'USAGE', o.ne_proshla(
      'нужно: ncr notified <акт> words=- by="<фамилия и имя>" [at=<время отправки>].',
      pct('Слова человека об отправке — дословно стандартным вводом: %s; имя — как он его назвал.', [o.kak_vvod(
        o.kom('ncr notified', argv.length ? argv[0] : '<акт>', 'words=-', 'by=<фамилия и имя>'), o.METKA_OTVETA, 'его слова')])));
  }
  const akt = A().zagruzit(argv[0]);
  const ref = I(akt, 'ncr_ref');
  if (!T(reestr.prochitat(reestr.klyuch(akt)))) throw o.vhod(pct('акт %s ещё не записан — сначала %s.', [ref, o.kom('ncr write', ref)]));
  if (!(T(g(akt, 'notification_drafted')) || T(g(akt, 'escape_clock_unknown')))) {
    throw o.vhod(pct('по акту %s уведомление заказчику не нужно: детали до заказчика не дошли по проверенным '
      + 'данным. Отмечать нечего.', [ref]));
  }
  const slova = o.slova_iz_fayla(kv.words === '-' ? '-' : kv.words.slice(1), ref);
  const kto = o.imya_cheloveka(kv.by.startsWith('@') ? o.slova_iz_fayla(kv.by.slice(1), ref)
    : str.strip(str.strip(kv.by, '"«»')));
  if (!slova || o.DALSHE.match(slova) || o.NEYASNO.match(slova) || NE_OTPRAVIL.match(slova)) {
    throw o.vhod(pct('«%s» — не слова об отправленном уведомлении. Спроси человека: «Уведомление заказчику по акту '
      + '%s отправлено? Когда?» Его ответ — стандартным вводом, затем команда снова.', [slova, ref]));
  }
  if (!kto) {
    throw o.vhod('нет имени того, кто отправил: фамилия и имя (или фамилия с инициалами) со слов человека — '
      + 'by="<фамилия и имя>". Имя из учётной записи не бери.');
  }
  const sejchas = o.seychas_v(akt);
  const kogda = T(kvg('at')) ? o.vremya(kv.at, 'at') : sejchas;
  if (+kogda > +sejchas.add(new dt.PyTimedelta({ minutes: 5 }))) {
    throw o.vhod(pct('время отправки %s ещё не наступило. Спроси человека, когда уведомление ушло.', [o.kratko(kogda)]));
  }
  pset(akt, 'notification_sent', D([['at', o.iso(kogda)], ['by', kto], ['words', slova], ['recorded_at', o.iso(sejchas)]]));
  A().sohranit(akt);
  reestr.zapisat_iz_akta(akt);
  const srok = g(akt, 'notification_deadline');
  const pozdno = T(srok) && +kogda > +dt.PyDateTime.fromisoformat(srok);
  return [0, 'OK', o.skazhi(pct('Записал: уведомление заказчику по акту %s отправлено %s — %s%s. Программа ничего не '
    + 'отправляла.', [ref, o.kratko(kogda), kto, pozdno ? pct(', позже срока (%s)', [o.kratko(srok)]) : '']))];
}

function close(argv) {
  if (!argv.length) throw new o.Otkaz(11, 'USAGE', o.ne_proshla('нужно: ncr close <акт>.', ''));
  const akt = A().zagruzit(argv[0]);
  if (!T(reestr.prochitat(reestr.klyuch(akt)))) {
    throw o.vhod(pct('строки реестра по акту %s нет — закрывать нечего. Сначала %s.', [I(akt, 'ncr_ref'),
      o.kom('ncr write', I(akt, 'ncr_ref'))]));
  }
  if (T(g(I(akt, 'chain'), 'gate'))) {
    throw o.vhod(pct('по акту открыт вопрос (%s) — сначала ответ на него: %s.', [
      I(vorota.IMENA, I(akt.chain.gate, 'name')), o.kom('next', I(akt, 'ncr_ref'))]));
  }
  const v = vorota.otkryt(akt, 'close', [['закрытие', pct('Закрыть акт %s в реестре набора. Это решение человека; в системе '
    + 'качества предприятия акт закрывает его владелец.', [I(akt, 'ncr_ref')])]]);
  A().sohranit(akt);
  return [0, 'vopros', v];
}

module.exports = { TOCHKI, STOIT_TREBOVANIE, dlya_modeli, sleduyushchee, gde, status, next_, answer, NE_OTPRAVIL, notified,
  close };
