'use strict';
// «Что дальше» на JS — перенос dalshe.py (эталон — он, рядом): следующие шаги по записям предприятия, со сроком из
// самих записей. Источник один — модель страницы «Предприятие сегодня» (zavod.build() модуля «Профиль предприятия»).
// Правила — в шапке dalshe.py. Node 18+, CommonJS, без пакетов.
//
// Чем JS отличается от Python:
// - Модель — Map (как её отдаёт zavod.cjs); обращения к ней строгие (pget, pidx, pobhod): модель не той формы роняет
//   JS там же, где Python, с тем же именем ошибки.
// - parse_ts и day_of в dalshe.py — те же строки, что в eplib/zavod.py; здесь они берутся из eplib/zavod.cjs (одно
//   правило разбора времени, а не второе). zavod.cjs грузится при первом вызове: без модуля «Профиль предприятия»
//   «что дальше» не зовётся (start.cjs отказывает раньше).
// - Ключи множества (площадка, станок) — по правилу хеша Python: 1 == 1.0 == True, список или словарь — TypeError.
const path = require('path');
const C = require('./common.cjs');
const { PyError, PyFloat, str, dt } = C._sovm;
const { T, ravno, heshiruemoe, pget, pidx, pobhod, plen, pyStrVse, pct, pjoin, cmpPy, tipPy } = C;

const E = module.exports;

E.KP_DNI = 5;            // КП без ответа заказчика: с этого дня — напоминание первым рядом со сроками
E.SKORO_CHASOV = 48;     // срок ближе этого — «скоро»
E.POKAZAT = 7;           // шагов в ответе; остальные — числом

let _zavod = null;
function zavodCjs() {
  if (!_zavod) _zavod = require(path.join(C.ENTERPRISE, 'eplib', 'zavod.cjs'));
  return _zavod;
}

const ili = (x, d) => (T(x) ? x : d);
const isDT = (t) => t instanceof dt.PyDateTime;
const isD = (t) => t instanceof dt.PyDate && !(t instanceof dt.PyDateTime);
const den = (n) => new dt.PyTimedelta({ days: n });

/** Время с поясом → PyDateTime; дата → PyDate; иначе null (как в договоре: время без пояса — не время). */
function parse_ts(v) {
  return zavodCjs().parse_ts(v);
}

function day_of(v) {
  return zavodCjs().day_of(v);
}

function _ts(_x, v) {
  return parse_ts(v);
}

function _kogda(_x, v) {
  const t = parse_ts(v);
  if (isDT(t)) return t.strftime('%d.%m.%Y %H:%M');
  if (isD(t)) return t.strftime('%d.%m.%Y');
  return 'нет данных';
}

/** День и «сейчас» — те, на которые собрана модель: срок сравнивается с тем же днём, что у страницы. */
function segodnya(m) {
  const iso = (v, cls) => {
    if (typeof v !== 'string') throw new PyError('TypeError', 'fromisoformat: argument must be str');
    return cls.fromisoformat(v);
  };
  return [iso(pidx(m, 'built_at'), dt.PyDateTime), iso(pidx(m, 'day'), dt.PyDate)];
}

/** Срок → [просрочен ли, скоро ли, слова «осталось …» / «прошёл»]. Дата без времени — конец того дня. */
function _sdvig(srok, now, today) {
  const t = _ts(null, srok);
  if (t === null) return [false, false, ''];
  if (isDT(t)) {
    const ost = t.sub(now).total_seconds() / 3600.0;
    if (ost < 0) return [true, false, 'прошёл'];
    return [false, ost <= E.SKORO_CHASOV, ost < E.SKORO_CHASOV ? pct('осталось %d ч', [ost]) : ''];
  }
  if (t.toordinal() < today.toordinal()) return [true, false, 'прошёл'];
  const dn = t.sub(today).days;
  return [false, dn <= 1, dn === 0 ? 'сегодня' : dn === 1 ? 'завтра' : ''];
}

function _shag(delo, tekst, slova, modul, srok = null, prosrochen = false, skoro = false, ugroza = false) {
  return new Map([['delo', delo], ['text', tekst], ['words', slova], ['module', modul], ['due', srok],
    ['overdue', prosrochen], ['soon', skoro], ['safety', ugroza]]);
}

function _srok_slovami(srok, prosrochen, dop) {
  const s = _kogda(null, srok);
  if (prosrochen) return pct('%s — прошёл', [s]);
  return pct('%s%s', [s, T(dop) ? pct(' (%s)', [dop]) : '']);
}

/** s[:-1] Python — по кодовым точкам. */
const bezPoslednego = (s) => Array.from(s).slice(0, -1).join('');

/** x.rstrip(chars) Python: не строка — AttributeError. */
function rstripPy(x, chars) {
  if (typeof x !== 'string') throw new PyError('AttributeError', "'" + tipPy(x) + "' object has no attribute 'rstrip'");
  return str.rstrip(x, chars);
}

/** x.startswith(p) Python: не строка — AttributeError. */
function startswithPy(x, p) {
  if (typeof x !== 'string') throw new PyError('AttributeError', "'" + tipPy(x) + "' object has no attribute 'startswith'");
  return x.startsWith(p);
}

/** Ключ хеша Python: равные по == (1, 1.0, True) — один ключ; список и словарь — TypeError. */
function kl(x) {
  if (x === null || x === undefined) return 'N';
  if (typeof x === 'string') return 's' + x;
  if (typeof x === 'boolean') return 'n' + (x ? 1 : 0);
  if (typeof x === 'bigint') return 'n' + x.toString();
  if (typeof x === 'number' || x instanceof PyFloat) {
    const n = x instanceof PyFloat ? x.v : x;
    return Number.isInteger(n) ? 'n' + BigInt(n).toString() : 'n' + String(n);
  }
  heshiruemoe(x);
  throw new PyError('TypeError', "unhashable type: '" + tipPy(x) + "'");
}
const klPara = (a, b) => kl(a) + '\u0000' + kl(b);

/** a < b Python для строк и чисел; иначе — TypeError. */
function pyLt(a, b) {
  if (typeof a === 'string' && typeof b === 'string') return cmpPy(a, b) < 0;
  const ch = (x) => (typeof x === 'boolean' ? +x : x instanceof PyFloat ? x.v : typeof x === 'number' ? x : null);
  if (ch(a) !== null && ch(b) !== null) return ch(a) < ch(b);
  throw new PyError('TypeError', "'<' not supported between instances of '" + tipPy(a) + "' and '" + tipPy(b) + "'");
}

/** date == date Python (None — только с None). */
const ravnyDni = (a, b) => (a === null || b === null ? a === b : a.equals(b));

Object.assign(E, { parse_ts, day_of, _ts, _kogda, segodnya, _sdvig, _shag, _srok_slovami });

/** Модель «Предприятия сегодня» → список шагов (не отсортирован). */
function shagi(m, now, today) {
  const out = [];
  // угрозы людям — первыми, всегда
  for (const s of pobhod(ili(pget(m, 'safety'), []))) {
    let tekst = pct('Станок %s («%s»): %s.', [pidx(s, 'asset'), pidx(s, 'site'), ravno(pidx(s, 'state'), 'threat')
      ? 'угроза людям' : 'есть ли угроза людям, не записано']);
    if (T(pget(s, 'reason'))) tekst = bezPoslednego(tekst) + pct(' — %s.', [pidx(s, 'reason')]);
    out.push(_shag('breakdown', tekst, pct('станок %s: угроза людям', [pidx(s, 'asset')]), 'breakdown', null, false, false,
      true));
  }
  // качество: уведомление заказчика и 8D
  for (const a of pobhod(ili(pget(m, 'acts'), []))) {
    if (ravno(pidx(a, 'status'), 'closed')) continue;
    const akt = pct('Акт %s (%s)', [pidx(a, 'ncr_ref'), pidx(a, 'part')]);
    const kto = ili(pjoin(', ', ili(pget(a, 'customers'), [])), 'заказчик в записи не назван');
    const status = pidx(a, 'status');
    if (ravno(status, 'blocked') || ravno(status, 'awaiting_approval')) {
      out.push(_shag('ncr', pct('%s: %s.', [akt, ravno(pidx(a, 'status'), 'blocked')
        ? 'не найдено, какое требование нарушено, — акт не дописан' : 'акт ждёт подтверждения']),
      pct('акт %s: дописать и подтвердить', [pidx(a, 'ncr_ref')]), 'quality'));
    }
    if (T(pget(a, 'notified'))) {
      // уведомление отправлено — по словам человека в записи акта; шаг закрыт
    } else if (T(pget(a, 'escape_clock_unknown'))) {
      const tekst = pct('%s: срок уведомления заказчика (%s) неизвестен — в договоре его нет. Где записаны условия '
        + 'с заказчиком?', [akt, kto]);
      out.push(_shag('ncr', tekst, pct('акт %s: срок уведомления неизвестен', [pidx(a, 'ncr_ref')]), 'quality', null, false,
        true));
    } else if (T(pget(a, 'escape_clock'))) {
      const [pr, sk, dop] = _sdvig(pidx(a, 'escape_clock'), now, today);
      let tekst = pct('%s: срок уведомления заказчика (%s) — %s.', [akt, kto, _srok_slovami(pidx(a, 'escape_clock'), pr, dop)]);
      if (pr) tekst += ' Отправлено ли уведомление, в записях не видно.';
      out.push(_shag('ncr', tekst, pct('акт %s: уведомление заказчику', [pidx(a, 'ncr_ref')]), 'quality',
        pidx(a, 'escape_clock'), pr, sk));
    }
    // срок по акту — ближайший: пока он совпадает с днём уведомления, это срок уведомления, он выше
    const srok = T(pget(a, 'due_date')) && (!T(pget(a, 'escape_clock'))
      || !ravnyDni(day_of(pidx(a, 'due_date')), day_of(pidx(a, 'escape_clock')))) ? pget(a, 'due_date') : null;
    if (!T(pget(a, 'eight_d_step'))) {
      let tekst = pct('%s: разбора причин (8D) нет.', [akt]);
      let pr = false, sk = false;
      if (T(srok)) {
        let dop;
        [pr, sk, dop] = _sdvig(srok, now, today);
        tekst += pct(' Срок по акту — %s.', [_srok_slovami(srok, pr, dop)]);
      } else if (!T(pget(a, 'escape_clock')) || T(pget(a, 'notified'))) {
        tekst += ' Срока в записи нет.';
      }
      out.push(_shag('8d', tekst, pct('акт %s: разбор причин, 8D', [pidx(a, 'ncr_ref')]), 'quality', srok, pr, sk));
    } else {
      let tekst = pct('%s: 8D — %s.', [akt, rstripPy(pidx(a, 'eight_d_step'), '.')]);
      let pr = false, sk = false;
      if (T(srok)) {
        let dop;
        [pr, sk, dop] = _sdvig(srok, now, today);
        tekst += pct(' Срок по акту — %s.', [_srok_slovami(srok, pr, dop)]);
      }
      out.push(_shag('8d', tekst, pct('акт %s: продолжить 8D', [pidx(a, 'ncr_ref')]), 'quality', srok, pr, sk));
    }
  }
  // продажи: КП без ответа, заказ без денег, запрос без КП
  const fin = pget(ili(pget(m, 'money'), new Map()), 'report_day');
  for (const s of pobhod(ili(pget(m, 'sales'), []))) {
    if (ravno(pget(s, 'state'), 'superseded') || T(pget(s, 'refused'))) continue;  // заменён или отказ — шагов нет
    const kto = ili(pget(s, 'customer'), 'заказчик не записан');
    const q = pget(s, 'quote'), o = pget(s, 'order');
    if (T(q) && !T(o)) {
      const vyp = _ts(null, pget(q, 'released_at'));
      if (vyp === null) {
        const tekst = pct('КП по запросу %s (%s) выпущено, дата выпуска не записана: заказ получен?', [pidx(s, 'ref'), kto]);
        out.push(_shag('quote', tekst, pct('КП %s: заказ получен?', [pidx(s, 'ref')]), 'sales'));
      } else {
        const d = isDT(vyp) ? vyp.date() : vyp;
        const dn = today.sub(d).days;
        const tekst = pct('КП по запросу %s (%s) выпущено %s — %s без ответа заказчика: заказ получен?', [
          pidx(s, 'ref'), kto, Array.from(_kogda(null, pget(q, 'released_at'))).slice(0, 10).join(''), _dney(dn)]);
        out.push(_shag('quote', tekst, pct('КП %s: заказ получен?', [pidx(s, 'ref')]), 'sales', null, false, dn >= E.KP_DNI));
      }
    } else if (T(o) && pget(s, 'in_finance') !== true) {
      const tekst = pct('Заказ по КП %s (%s) получен%s, а у финансов в деньгах производства его нет%s.', [
        pidx(s, 'ref'), kto, T(pget(o, 'at')) ? ' ' + _kogda(null, pget(o, 'at')) : '',
        T(fin) ? '' : ': деньги производства ещё не собирали']);
      out.push(_shag('cfo', tekst, pct('собрать деньги производства: заказ по КП %s', [pidx(s, 'ref')]), 'co-cfo'));
    } else if (!T(q)) {
      let tekst = pct('Запрос %s (%s): КП не выпущено', [pidx(s, 'ref'), kto]);
      if (T(pget(s, 'waiting_on'))) tekst += pct('; ждёт: %s', [pidx(s, 'waiting_on')]);
      let pr = false, sk = false;
      if (T(pget(s, 'deadline'))) {
        let dop;
        [pr, sk, dop] = _sdvig(pidx(s, 'deadline'), now, today);
        tekst += pct('; срок ответа заказчику — %s', [_srok_slovami(pidx(s, 'deadline'), pr, dop)]);
      }
      const delo = ravno(pget(s, 'decision'), 'confirmed') ? 'quote' : 'inquiry';
      out.push(_shag(delo, tekst + '.', pct('запрос %s: продолжить', [pidx(s, 'ref')]), 'sales', pget(s, 'deadline'), pr, sk));
    }
  }
  // снабжение: предложения есть, выбора нет; срок ответа прошёл, а поставщики молчат
  for (const p of pobhod(ili(pget(m, 'supply'), []))) {
    const molchat = ili(pget(p, 'no_answer'), []);
    if (pget(p, 'decision') === null && T(pget(p, 'bids'))) {
      let tekst = pct('Запрос поставщикам %s: предложений получено %d, сравнения и выбора нет.', [pidx(p, 'event_ref'),
        pidx(p, 'bids')]);
      if (T(molchat)) tekst += pct(' К сроку не ответили: %s.', [pjoin(', ', molchat)]);
      out.push(_shag('supply', tekst, pct('запрос поставщикам %s: сравнить ответы', [pidx(p, 'event_ref')]), 'supply'));
    } else if (pget(p, 'decision') === null && T(molchat)) {
      const tekst = pct('Запрос поставщикам %s: срок ответа прошёл, поставщики не ответили — %s (из %d, кому запрос '
        + 'ушёл). Напомнить или продлить срок.', [pidx(p, 'event_ref'), pjoin(', ', molchat),
        ili(pget(p, 'requested'), null) !== null ? pget(p, 'requested') : plen(molchat)]);
      out.push(_shag('supply', tekst, pct('запрос поставщикам %s: поставщики не ответили', [pidx(p, 'event_ref')]),
        'supply', pget(p, 'response_due'), true));
    } else if (ravno(pget(p, 'decision'), 'rebid')) {
      const tekst = pct('Запрос поставщикам %s: решено запросить заново — новый запрос не записан.', [pidx(p, 'event_ref')]);
      out.push(_shag('supply', tekst, pct('запрос поставщикам %s: запросить заново', [pidx(p, 'event_ref')]), 'supply'));
    }
  }
  // поломки: станок стоит, причину не подтвердил наладчик, простой в сутках без разбора
  const razobrany = new Set();
  for (const b of pobhod(ili(pget(m, 'breakdowns'), []))) {
    razobrany.add(klPara(pidx(b, 'site'), pidx(b, 'asset')));
    if (T(pidx(b, 'open'))) {
      let tekst = pct('Станок %s («%s») стоит с %s', [pidx(b, 'asset'), pidx(b, 'site'), _kogda(null, pidx(b, 'started_at'))]);
      if (ravno(pget(b, 'technician_step'), 'pending')) tekst += '; причину наладчик ещё не подтвердил';
      out.push(_shag('breakdown', tekst + '.', pct('станок %s: продолжить разбор поломки', [pidx(b, 'asset')]), 'breakdown'));
    } else if (ravno(pget(b, 'technician_step'), 'pending')) {
      const tekst = pct('Поломка станка %s от %s: причину наладчик не подтвердил.', [pidx(b, 'asset'),
        _kogda(null, pidx(b, 'started_at'))]);
      out.push(_shag('breakdown', tekst, pct('станок %s: подтверждение наладчика', [pidx(b, 'asset')]), 'breakdown'));
    }
  }
  for (const d of pobhod(ili(pget(m, 'shop'), []))) {
    for (const x of pobhod(ili(pget(d, 'exceptions'), []))) {
      if (ravno(pget(x, 'kind'), 'machine_down') && T(pget(x, 'ref'))
          && !razobrany.has(klPara(pidx(d, 'site'), pidx(x, 'ref')))) {
        razobrany.add(klPara(pidx(d, 'site'), pidx(x, 'ref')));
        const tekst = pct('Станок %s стоял %s («%s»), а разбора поломки нет.', [pidx(x, 'ref'), _kogda(null, pidx(d, 'day')),
          pidx(d, 'site')]);
        out.push(_shag('breakdown', tekst, pct('станок %s: разобрать поломку', [pidx(x, 'ref')]), 'breakdown'));
      }
    }
  }
  // цех: сутки не записаны или записаны неполными
  out.push(..._sutki(m, today));
  // деньги производства: брак, КП и сутки, которых отчёт финансов не видел
  const aktyBezDeneg = new Set();
  for (const a of pobhod(ili(pget(m, 'acts'), []))) if (!T(pget(a, 'money'))) aktyBezDeneg.add(pct('акт %s', [pidx(a, 'ncr_ref')]));
  const zakazy = [];
  for (const s of pobhod(ili(pget(m, 'sales'), []))) {
    if (T(pget(s, 'order')) && pget(s, 'in_finance') !== true) zakazy.push(pct('КП %s', [pidx(s, 'ref')]));
  }
  const neVidit = [];
  for (const l of pobhod(ili(pget(m, 'links'), []))) {
    if (!ravno(pidx(l, 'state'), 'no')) continue;
    const kind = pidx(l, 'kind');
    if (!['scrap_in_money', 'quote_in_money', 'days_in_money'].some((k) => ravno(kind, k))) continue;
    const src = pidx(l, 'source');
    heshiruemoe(src);
    if (typeof src === 'string' && aktyBezDeneg.has(src)) continue;
    if (zakazy.some((z) => ravno(pidx(l, 'source'), z) || startswithPy(pidx(l, 'source'), z + ','))) continue;
    neVidit.push(pidx(l, 'source'));
  }
  if (neVidit.length) {
    const tekst = T(fin) ? pct('Этих денег производства финансы ещё не видят: %s.', [pjoin('; ', neVidit)])
      : pct('Деньги производства ещё не собирали, у финансов их нет: %s.', [pjoin('; ', neVidit)]);
    out.push(_shag('cfo', tekst, 'собрать деньги производства', 'co-cfo'));
  }
  return out;
}

function _sutki(m, today) {
  const out = [];
  const ist = new Map();
  for (const s of pobhod(ili(pget(m, 'sources'), []))) {
    const k = pidx(s, 'key');
    heshiruemoe(k);
    ist.set(k, s);
  }
  const sd = ili(ist.has('shop_days') ? ist.get('shop_days') : null, new Map());
  if (!T(pget(sd, 'records'))) {
    if ([...ist].some(([k, s]) => !['profile', 'shop_days'].includes(k) && T(pget(s, 'records')))
        || T(pget(ili(ist.has('profile') ? ist.get('profile') : null, new Map()), 'records'))) {
      out.push(_shag('shop', 'Записей суток цеха нет — утренний отчёт ещё не записывали.', 'утренний отчёт цеха', 'shop-floor'));
    }
    return out;
  }
  const posl = new Map();                            // ключ хеша площадки → [площадка, последний день]
  for (const d of pobhod(ili(pget(m, 'shop'), []))) {
    const k = kl(pidx(d, 'site'));
    if (!posl.has(k) || pyLt(posl.get(k)[1], pidx(d, 'day'))) {
      posl.set(k, [posl.has(k) ? posl.get(k)[0] : pidx(d, 'site'), pidx(d, 'day')]);
    }
  }
  const vchera = today.sub(den(1));
  const poryadokPloshchadok = [...posl.values()].sort((x, y) => (pyLt(x[0], y[0]) ? -1 : pyLt(y[0], x[0]) ? 1
    : pyLt(x[1], y[1]) ? -1 : pyLt(y[1], x[1]) ? 1 : 0));
  for (const [site, dn] of poryadokPloshchadok) {
    const dd = day_of(dn);
    if (dd !== null && dd.toordinal() < vchera.toordinal()) {
      const s1 = dd.add(den(1));
      const prop = s1.equals(vchera) ? s1.strftime('%d.%m.%Y') : pct('%s–%s', [s1.strftime('%d.%m'), vchera.strftime('%d.%m.%Y')]);
      const tekst = pct('Сутки цеха «%s»: последние записаны за %s; за %s записей нет.', [site, _kogda(null, dn), prop]);
      out.push(_shag('shop', tekst, pct('утренний отчёт цеха: «%s», сутки после %s', [site, _kogda(null, dn)]), 'shop-floor'));
    }
  }
  for (const d of pobhod(ili(pget(m, 'shop'), []))) {
    const k = kl(pidx(d, 'site'));
    if (!T(pget(d, 'complete')) && ravno(pidx(d, 'day'), posl.has(k) ? posl.get(k)[1] : null)) {
      const chego = ili(pjoin('; ', ili(pget(d, 'gaps'), [])), 'чего не хватает, не записано');
      const tekst = pct('Сутки %s («%s») записаны не полностью: %s.', [_kogda(null, pidx(d, 'day')), pidx(d, 'site'), chego]);
      out.push(_shag('shop', tekst, pct('утренний отчёт цеха: дописать сутки %s', [_kogda(null, pidx(d, 'day'))]), 'shop-floor'));
    }
  }
  return out;
}

function _dney(n) {
  if (n <= 0) return 'меньше дня';
  const k = n % 100;
  const slovo = k >= 11 && k <= 14 ? 'дней' : ({ 1: 'день', 2: 'дня', 3: 'дня', 4: 'дня' })[n % 10] || 'дней';
  return pct('%d %s', [n, slovo]);
}

/** Угрозы людям; просроченное; срок скоро; шаги той же цепочки, что только что прошла; остальное. */
function poryadok(shagi_, iz = null) {
  const klyuch = (s) => [!T(pidx(s, 'safety')), !T(pidx(s, 'overdue')), !T(pidx(s, 'soon')), !ravno(pidx(s, 'module'), iz),
    pyStrVse(ili(pidx(s, 'due'), '9999'))];
  const d = pobhod(shagi_).map((s, i) => [klyuch(s), i, s]);
  d.sort((a, b) => {
    for (let j = 0; j < 4; j++) if (a[0][j] !== b[0][j]) return a[0][j] ? 1 : -1;
    return cmpPy(a[0][4], b[0][4]) || (a[1] - b[1]);
  });
  return d.map((x) => x[2]);
}

/** Строка свежести: у каждого источника с записями — дата самой свежей, «устарело» по сроку договора. */
function svezhest(m) {
  const est = [], net = [];
  for (const s of pobhod(ili(pget(m, 'sources'), []))) {
    if (ravno(pidx(s, 'key'), 'profile')) continue;
    if (!T(pidx(s, 'records'))) {
      net.push(pidx(s, 'name'));
      continue;
    }
    est.push(pct('%s — %s%s', [pidx(s, 'name'), T(pget(s, 'as_of')) ? 'на ' + _kogda(null, pidx(s, 'as_of')) : 'дата не записана',
      ravno(pidx(s, 'state'), 'stale') ? ' (устарело)' : '']));
  }
  let t = 'Свежесть: ' + (est.length ? pjoin('; ', est) : 'записей нет');
  if (est.length && net.length) t += '. Нет записей: ' + pjoin(', ', net);
  return t + '.';
}

function pusto(m) {
  return !pobhod(ili(pget(m, 'sources'), [])).some((s) => T(pidx(s, 'records')));
}

Object.assign(E, { shagi, _sutki, _dney, poryadok, svezhest, pusto });
