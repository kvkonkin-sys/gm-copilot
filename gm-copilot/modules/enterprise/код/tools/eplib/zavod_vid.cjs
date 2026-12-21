'use strict';
// Вид страницы «Предприятие сегодня» на JS — перенос zavod_vid.py (эталон — он, рядом): модель (договор factory-today)
// → документ общего оформления (oformlenie.cjs — копия gm-copilot/dizayn) и короткий текст человеку. Правила вида — в
// шапке zavod_vid.py. Node 18+, CommonJS, без пакетов.
//
// Чем JS отличается от Python: модель — Map (и собранная zavod.cjs, и прочитанная из файла); обращения к ней строгие
// (pidx — нет ключа: KeyError, pget у не-словаря — AttributeError), как m['x'] и d.get у Python. Документ и блоки —
// простые объекты и массивы, как ждёт oformlenie.cjs (кортеж Python — массив).
const C = require('./common.cjs');
const OF = require('./oformlenie.cjs');
const ZD = require('./zavod.cjs');
const { fmt_ts, parse_ts, rub } = ZD;
const { T, pidx: I, pget: g, pobhod, vIn, ravno, pct, pjoin, lower } = C;
const { PyError, PyFloat, re, str, dt } = C._sovm;
const { pyLt, maxPy, flt, isNumB, s_ } = ZD;

const E = module.exports;
E.OF = OF;

E.SOSTOYANIE_ISTOCHNIKA = { ok: 'на дату', stale: 'устарело', empty: 'нет записей' };
E.PRICHINA = { advisory: 'предложено', technician_confirmed: 'подтверждено наладчиком' };
E.NALADCHIK = { confirmed: 'подтверждён', pending: 'ждёт', skipped: 'пропущен' };
E.AKT = { blocked: 'нет требования', awaiting_approval: 'ждёт подтверждения', open: 'открыт', closed: 'закрыт' };
E.BRATSYA = { draft: 'браться ли — не решено', confirmed: 'берёмся', declined: 'не берёмся' };
E.VYBOR = { award: 'выбран поставщик', split_award: 'выбраны поставщики', no_award: 'никого не выбрали',
  rebid: 'решено запросить заново' };
E.POVOD = { direct: 'напрямую', quote: 'для КП', supplier_caused_flag: 'по отметке «вина поставщика»' };
E.ISKLYUCHENIE = { machine_down: 'станок стоит', late_order: 'опаздывает заказ', quality_hold: 'удержание по качеству' };
E.POTERI = { ostanovki: 'остановки', medlennaya: 'медленную работу', brak: 'брак' };

// ---------------------------------------------------------------- как у Python

/** dict.get(k, d) для словарей вида: ключ — строка из модели; не строка или не хешируется — как у Python. */
function slovar(o, k, d) {
  ZD.kluch(k);                                       // список или словарь в ключе — TypeError
  return typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k) ? o[k] : d;
}

const ili = (...v) => { for (let i = 0; i < v.length - 1; i++) if (T(v[i])) return v[i]; return v[v.length - 1]; };
const nePusto = (v) => !(v === null || v === undefined);
const kp = (s) => Array.from(s);                                       // срезы Python — по кодовым точкам
const srez = (s, a, b) => kp(s).slice(a, b).join('');
const pervayaZaglavnaya = (s) => srez(s, 0, 1).toUpperCase() + srez(s, 1);   // s[:1].upper() + s[1:]
const pervayaStrochnaya = (s) => lower(srez(s, 0, 1)) + srez(s, 1);
const isupper = (ch) => /^\p{Uppercase}$/u.test(ch);

/** a - b Python для чисел: float, если хоть одно float; не число — TypeError. */
function minus(a, b) {
  if (!isNumB(a) || !isNumB(b)) {
    throw new PyError('TypeError', "unsupported operand type(s) for -: '" + C.tipPy(a) + "' and '" + C.tipPy(b) + "'");
  }
  const v = flt(a) - flt(b);
  return a instanceof PyFloat || b instanceof PyFloat ? new PyFloat(v) : v;
}

/** a / b Python: float; деление на ноль — ZeroDivisionError. */
function delit(a, b) {
  if (!isNumB(a)) throw new PyError('TypeError', "unsupported operand type(s) for /: '" + C.tipPy(a) + "' and 'float'");
  const y = flt(b);
  if (y === 0) throw new PyError('ZeroDivisionError', 'float division by zero');
  return new PyFloat(flt(a) / y);
}

const gt0 = (x) => pyLt(0, x);

/** a + b Python для строк: не строка — TypeError. */
function plusStr(a, b) {
  if (typeof b !== 'string') throw new PyError('TypeError', 'can only concatenate str (not "' + C.tipPy(b) + '") to str');
  return a + b;
}

// ---------------------------------------------------------------- мелочи

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#x27;' };
function e(x) {
  return (x === null || x === undefined ? '' : s_(x)).replace(/[&<>"']/g, (c) => ESC[c]);
}

/** Пустое — «нет данных», а не ноль. */
function nd(x) {
  return x === null || x === undefined ? 'нет данных' : s_(x);
}

function qty(d) {
  if (!(d instanceof Map) || !d.size) return null;
  return [...d].map(([k, v]) => pct('%s %s', [isNumB(v) ? rub(v) : v, k])).join('; ');
}

function pct_(x) {
  return x === null || x === undefined ? null : OF.procent(flt(x));
}

function money(x, ne_menee = false) {
  return x === null || x === undefined ? null : pct('%s%s руб', [T(ne_menee) ? 'не менее ' : '', rub(x)]);
}

function source_of(m, key) {
  return pobhod(I(m, 'sources')).find((s) => ravno(I(s, 'key'), key)) || null;
}

/** «нет записей — искали: …» по пустым источникам блока. */
function empty_line(m, ...keys) {
  const s = keys.map((k) => source_of(m, k));
  return ['p', pct('○ Нет записей — искали: %s.', [pjoin('; ', s.filter((x) => T(x)).map((x) => I(x, 'where')))]), 'small'];
}

const RX_NALADCHIK = re.compile(String.raw`^наладчик\s+(?:проверил|подтвердил|сказал|нашёл)\s*[:,—-]\s*`, re.I);
const RX_KANDIDAT = re.compile(String.raw`^кандидат\s*[:—-]\s*`, re.I);

/** Причина из записи поломки словами (правило — в zavod_vid.py, prichina). */
function prichina(b) {
  let c = str.rstrip(str.strip(s_(ili(g(b, 'cause'), ''))), '. ');
  if (!c) return null;
  c = RX_NALADCHIK.sub('', c);
  if (g(b, 'cause_state') === 'technician_confirmed') return pct('%s — подтвердил наладчик', [c]);
  const tech = g(b, 'technician_step');
  const slova = { pending: 'наладчик ещё не смотрел', skipped: 'наладчик не проверял' };
  return pct('%s — предположение, %s', [c, slovar(slova, tech, 'наладчик не подтвердил')]);
}

/** «Кандидат: наладка сбита…» → «наладка сбита…»: что это версия, скажет фраза рядом. */
function bez_kandidata(v) {
  const c = RX_KANDIDAT.sub('', str.rstrip(str.strip(s_(ili(v, ''))), '. '));
  return isupper(srez(c, 0, 1)) && !isupper(srez(c, 1, 2)) ? pervayaStrochnaya(c) : c;
}

/** «04.12, 18:40» — коротко для карточки; без времени — дата. */
function kogda(v) {
  const t = parse_ts(v);
  if (t instanceof dt.PyDateTime) return t.strftime('%d.%m, %H:%M');
  return fmt_ts(v);
}

/** a позже b (оба — время с поясом или дата); не сравнить — false. */
function _pozzhe(a, b) {
  const ta = parse_ts(a), tb = parse_ts(b);
  if (ta === null || tb === null) return false;
  const vrA = ta instanceof dt.PyDateTime, vrB = tb instanceof dt.PyDateTime;
  if (vrA !== vrB) return false;                                     // date и datetime у Python — TypeError
  return vrA ? ta.sub(tb)._us > 0n : +ta > +tb;
}

Object.assign(E, { e, nd, qty, pct: pct_, money, source_of, empty_line, prichina, bez_kandidata, kogda, _pozzhe, _minus: minus });

// ---------------------------------------------------------------- выводы из модели

const karta = (vid, zag, imya, tekst, sdelat) => ({ vid, zag, imya, tekst, sdelat });

/** «Решить сегодня»: карточки {vid, zag, tekst, sdelat, imya} (правило — в zavod_vid.py, dela). */
function dela(m) {
  const out = [];
  for (const s of pobhod(I(m, 'safety'))) {
    if (I(s, 'state') === 'threat') {
      out.push({ vid: 'stop', zag: pct('Угроза людям: %s', [I(s, 'asset')]), imya: pct('угроза на станке %s', [I(s, 'asset')]),
        tekst: pct('С %s: %s.', [kogda(I(s, 'started_at')), ili(I(s, 'reason'), 'причина не записана')]),
        sdelat: 'работы на станке — только по наряду-допуску' });
    } else {
      out.push({ vid: 'vnimanie', zag: pct('Безопасность неизвестна: %s', [I(s, 'asset')]),
        imya: pct('безопасность на станке %s', [I(s, 'asset')]),
        tekst: pct('С %s: об угрозе людям в записи поломки ничего нет.', [kogda(I(s, 'started_at'))]),
        sdelat: 'выяснить до работ' });
    }
  }
  const zakazy = new ZD.PyDict();
  for (const d of pobhod(I(m, 'shop'))) {
    for (const x of pobhod(I(d, 'exceptions'))) {
      if (g(x, 'kind') === 'machine_down' && T(g(x, 'impact'))) zakazy.setdefault(I(x, 'ref'), I(x, 'impact'));
    }
  }
  for (const b of pobhod(I(m, 'breakdowns'))) {
    if (T(I(b, 'open')) && !pobhod(I(m, 'safety')).some((s) => ravno(I(s, 'asset'), I(b, 'asset')) && I(s, 'state') === 'threat')) {
      const pr = prichina(b);
      let tekst = pct('С %s%s.', [kogda(I(b, 'started_at')), pr ? ': ' + pervayaStrochnaya(pr) : ', причина не записана']);
      if (T(zakazy.get(I(b, 'asset')))) tekst += pct(' Задет %s.', [zakazy.get(I(b, 'asset'))]);
      out.push({ vid: 'stop', zag: pct('%s стоит', [I(b, 'asset')]), imya: pct('станок %s', [I(b, 'asset')]), tekst,
        sdelat: T(I(b, 'cause')) && I(b, 'cause_state') === 'technician_confirmed' ? null
          : T(I(b, 'cause')) ? 'подтвердить причину у наладчика' : 'разобрать поломку' });
    }
  }
  for (const a of pobhod(I(m, 'acts'))) {
    const ec = g(a, 'escape_clock');
    const prosrochen = T(ec) ? _pozzhe(I(m, 'built_at'), I(a, 'escape_clock')) : ec;     // a.get(…) and _pozzhe(…)
    if (I(a, 'status') !== 'closed' && !T(g(a, 'notified')) && T(prosrochen)) {
      const komu = ili(pjoin(', ', I(a, 'customers')), 'заказчика');
      out.push({ vid: 'stop', zag: pct('Акт %s: срок уведомления прошёл', [I(a, 'ncr_ref')]),
        imya: pct('уведомление заказчику по акту %s', [I(a, 'ncr_ref')]),
        tekst: pct('Уведомить %s нужно было до %s.', [komu, fmt_ts(I(a, 'escape_clock'))]),
        sdelat: 'отправить уведомление, если ещё не ушло' });
    }
  }
  const s = source_of(m, 'shop_days');
  if (s && I(s, 'state') === 'stale') {
    out.push({ vid: 'vnimanie', zag: 'Данные цеха устарели', imya: 'выгрузки цеха',
      tekst: pct('Записи суток цеха не обновлялись с %s.', [fmt_ts(I(s, 'as_of'))]),
      sdelat: 'проверить задание выгрузки в 1С и MES' });
  }
  return out;
}

function i_spisok(slova) {
  return slova.length === 1 ? slova[0] : pct('%s и %s', [pjoin(', ', slova.slice(0, -1)), slova[slova.length - 1]]);
}

function zagolovok(m, karty) {
  if (!karty.length) return 'Сегодня срочных дел по записям нет';
  return pct('Сегодня не ждут %s: %s', [OF.skolko(karty.length, 'дело', 'дела', 'дел', 'n'), i_spisok(karty.map((k) => k.imya))]);
}

/** Поломка открыта, а запись суток говорит «стоят к концу суток: 0» или MES закончил остановку (zavod_vid.py). */
function rashozhdeniya(m) {
  const out = [];
  for (const b of pobhod(I(m, 'breakdowns'))) {
    if (!T(I(b, 'open'))) continue;
    for (const d of pobhod(I(m, 'shop'))) {
      if (!ravno(I(d, 'site'), I(b, 'site')) || pyLt(I(d, 'day'), I(b, 'production_day'))) continue;
      if (ravno(g(d, 'open_outages'), 0)) {
        out.push(pct('▲ **Записи расходятся:** по записи о поломке %s стоит с %s, а в записи суток цеха за %s ' +
          'стоящих станков нет. Уточните у мастера.', [I(b, 'asset'), kogda(I(b, 'started_at')), srez(fmt_ts(I(d, 'day')), 0, 5)]));
        break;
      }
      let mes = null;
      for (const x of pobhod(ili(g(d, 'exceptions'), []))) {
        if (g(x, 'kind') === 'machine_down' && ravno(g(x, 'ref'), I(b, 'asset')) && T(g(x, 'mes_end'))) { mes = I(x, 'mes_end'); break; }
      }
      if (T(mes)) {
        out.push(pct('▲ **Записи расходятся:** по записи о поломке %s стоит с %s, а в выгрузке MES остановка ' +
          'закончилась %s. В сутках цеха станок считается стоящим. Уточните у мастера.', [I(b, 'asset'), kogda(I(b, 'started_at')), mes]));
        break;
      }
    }
  }
  return out;
}

Object.assign(E, { dela, i_spisok, zagolovok, rashozhdeniya });

// ---------------------------------------------------------------- блоки страницы

/** Свежесть одной полосой: источники по дате, старые — охрой, пустые — серым; профиль — не данные, его нет. */
function svezhest(m) {
  const grp = [];
  const segodnya = srez(s_(ili(g(m, 'day'), '')), 0, 10);
  for (const s of pobhod(I(m, 'sources'))) {
    if (I(s, 'key') === 'profile' && I(s, 'state') !== 'empty') continue;
    let klyuch, vid;
    if (I(s, 'state') === 'empty') {
      klyuch = ['empty', !T(I(s, 'not_taken')) ? 'записей нет' : 'ничего из найденного не учтено'];
      vid = 'net';
    } else {
      let data;
      if (!T(I(s, 'as_of'))) {
        data = pobhod(ili(g(s, 'notes'), [])).some((x) => s_(x).includes('позже сегодняшней')) ? 'дата не принята' : 'без даты';
      } else if (srez(s_(I(s, 'as_of')), 0, 10) === segodnya) data = 'сегодня';
      else data = pct('на %s', [srez(fmt_ts(I(s, 'as_of')), 0, 5)]);
      klyuch = [I(s, 'state'), data + (I(s, 'state') === 'stale' ? ', устарели' : '')];
      vid = I(s, 'state') === 'stale' ? 'vnimanie' : null;
    }
    const est = grp.find((gr) => ravno(gr[0], klyuch));
    if (est) est[2].push(I(s, 'name'));
    else grp.push([klyuch, vid, [I(s, 'name')]]);
  }
  return ['svezhest', grp.map(([k, vid, imena]) => [vid, pct('%s — %s', [pjoin(', ', imena), k[1]])])];
}

/** Левая колонка: сутки цеха — заголовок-вывод, числа, ступени OEE, станки. */
function sutki(m) {
  if (!T(I(m, 'shop'))) return [['h', 2, 'Цех: сутки и неделя'], empty_line(m, 'shop_days')];
  const shop = I(m, 'shop');
  const d = pobhod(shop)[0];
  const p = OF.oee_poteri(g(d, 'availability'), g(d, 'performance'), g(d, 'quality'));
  let zag = pct('Сутки цеха %s', [srez(fmt_ts(I(d, 'day')), 0, 5)]);
  if (nePusto(I(d, 'oee'))) zag += pct(': OEE %s', [pct_(I(d, 'oee'))]);
  if (T(p)) {
    const bolshe = maxPy(Object.keys(E.POTERI), (k) => p[k]);
    zag += pct(', больше всего времени ушло на %s', [E.POTERI[bolshe]]);
  }
  const bloki = [['h', 2, zag]];
  const cifry = [];
  const pl = ili(I(d, 'planned'), new Map()), ak = ili(I(d, 'actual'), new Map());
  const obshchie = pobhod(ak).filter((u) => vIn(u, pl) && T(I(pl, u)));
  if (obshchie.length === 1) {
    const u = obshchie[0];
    cifry.push({ chislo: pct('%s %s', [OF.chislo(I(ak, u), 0, false), u]), podpis: pct('годных, план %s', [OF.chislo(I(pl, u), 0, false)]) });
    const nedobor = minus(I(pl, u), I(ak, u));
    cifry.push({ chislo: OF.procent(delit(I(ak, u), I(pl, u))), vid: gt0(nedobor) ? 'vnimanie' : null,
      podpis: gt0(nedobor) ? pct('плана, не хватает %s %s', [OF.chislo(nedobor, 0, false), u]) : 'плана' });
  } else {
    cifry.push({ chislo: ili(qty(ak), '○ нет данных'), podpis: pct('годных; план: %s', [ili(qty(pl), 'нет данных')]) });
  }
  cifry.push({ chislo: nePusto(I(d, 'downtime_minutes')) ? pct('%s мин', [rub(I(d, 'downtime_minutes'))]) : '○ нет данных',
    podpis: 'простой' });
  cifry.push({ chislo: nePusto(I(d, 'loss_scrap_rub')) ? pct('%s ₽', [rub(I(d, 'loss_scrap_rub'))]) : '○ не оценён',
    podpis: 'брак по плановой себестоимости' });
  bloki.push(['cifry', cifry]);
  if (T(p)) {
    bloki.push(['stupeni', { dostupnost: I(d, 'availability'), proizvoditelnost: I(d, 'performance'), kachestvo: I(d, 'quality') }]);
    bloki.push(['p', OF.stupeni_vyvod(I(d, 'availability'), I(d, 'performance'), I(d, 'quality')), 'small']);
  } else {
    bloki.push(['metka', 'net', 'Ступени OEE не построены: в записи суток нет доступности, производительности или качества.']);
  }
  for (const r of rashozhdeniya(m)) bloki.push(['metka', 'vnimanie', srez(r, 2)]);
  if (!T(I(d, 'complete'))) {
    bloki.push(['p', pct('▲ Сутки неполные: %s. Это разрыв в данных, а не плохой день.',
      [ili(pjoin('; ', I(d, 'gaps')), 'чего не хватает — не записано')]), 'small']);
  }
  const stroki = [];
  const period = I(m, 'period');
  for (const b of pobhod(I(m, 'breakdowns'))) {
    if (T(I(b, 'open')) || (T(period) && pyLt(I(b, 'production_day'), I(period, 'day_from')))) continue;
    const sost = 'запущен' + (nePusto(I(b, 'duration_minutes')) ? pct(', простой %s мин', [rub(I(b, 'duration_minutes'))]) : '');
    const pr = prichina(b);
    stroki.push([I(b, 'asset'), sost + (pr ? ' — ' + pr : '')]);
  }
  if (stroki.length) bloki.push(['table', { shapka: ['Станок', 'Поломки за неделю'], stroki, chislovye: [] }]);
  if (shop.length > 1) {
    const ned = [];
    for (const x of shop.slice(1)) {
      ned.push([fmt_ts(I(x, 'day')), I(x, 'site'), nd(qty(I(x, 'actual'))), nd(pct_(I(x, 'oee'))),
        nd(nePusto(I(x, 'downtime_minutes')) ? pct('%s мин', [rub(I(x, 'downtime_minutes'))]) : null),
        T(I(x, 'complete')) ? 'полные' : '▲ неполные']);
    }
    bloki.push(['table', { podpis: pct('Неделя цеха: %s — %s', [fmt_ts(I(period, 'day_from')), fmt_ts(I(period, 'day_to'))]),
      shapka: ['Сутки', 'Площадка', 'Годные', 'OEE', 'Простой', 'Полнота'], stroki: ned }]);
  }
  return bloki;
}

Object.assign(E, { svezhest, sutki });

function razdel_polomki(m) {
  if (!T(I(m, 'breakdowns')) && I(source_of(m, 'breakdowns'), 'state') === 'empty') {
    return ['razdel', 'Поломки', [['p', 'Безопасность не оценивалась: записей поломок нет.'], empty_line(m, 'breakdowns')]];
  }
  const sp = [];
  for (const s of pobhod(I(m, 'safety'))) {
    if (I(s, 'state') === 'threat') {
      sp.push(pct('■ **угроза людям:** станок %s («%s»), с %s — %s. Работы — только по наряду-допуску.',
        [I(s, 'asset'), I(s, 'site'), fmt_ts(I(s, 'started_at')), ili(I(s, 'reason'), 'причина не записана')]));
    } else {
      sp.push(pct('▲ **безопасность неизвестна:** станок %s («%s»), с %s — об угрозе людям в записи ничего нет, ' +
        'выясните до работ.', [I(s, 'asset'), I(s, 'site'), fmt_ts(I(s, 'started_at'))]));
    }
  }
  if (!T(I(m, 'safety'))) sp.push('Угроз людям в записях о поломках нет.');
  for (const b of pobhod(I(m, 'breakdowns'))) {
    const pr = prichina(b);
    const otkr = T(I(b, 'open'));
    sp.push(pct('%s%s, %s: %s%s. %s.', [otkr ? '■ ' : '', I(b, 'asset'), kogda(I(b, 'started_at')), otkr ? 'стоит' : 'запущен',
      otkr || !nePusto(I(b, 'duration_minutes')) ? '' : pct(', простой %s мин', [rub(I(b, 'duration_minutes'))]),
      pr ? pervayaZaglavnaya(pr) : 'Причина не записана']));
  }
  if (!T(I(m, 'breakdowns'))) sp.push('Открытых поломок и поломок за неделю цеха в записях нет.');
  if (T(g(m, 'breakdowns_earlier'))) {
    sp.push(pct('Раньше недели закрыто поломок: %d — они в записях поломок, на странице их нет.', [I(m, 'breakdowns_earlier')]));
  }
  return ['razdel', 'Поломки', sp.map((x) => ['p', x])];
}

function razdel_akty(m) {
  if (!T(I(m, 'acts'))) return ['razdel', 'Акты о несоответствии', [empty_line(m, 'acts')]];
  const sp = [];
  for (const a of pobhod(I(m, 'acts'))) {
    const mo = I(a, 'money');
    let dengi;
    if (mo === null) dengi = 'записи денег брака нет';
    else {
      dengi = pct('брак %s, %s', [nd(money(I(mo, 'summa'), I(mo, 'ne_menee'))),
        I(mo, 'state') === 'confirmed' ? 'подтверждено' : 'оценка']);
    }
    const znak = I(a, 'status') === 'closed' ? '' : '▲ ';
    const summary = str.rstrip(s_(ili(I(a, 'summary'), '')), '. ');
    let uved;
    if (T(g(a, 'notified'))) {
      uved = pct(' Уведомление заказчику отправлено %s, %s.', [kogda(I(I(a, 'notified'), 'at')),
        ili(I(I(a, 'notified'), 'by'), 'кто — не записано')]);
    } else if (I(a, 'status') !== 'closed' && T(g(a, 'escape_clock_unknown'))) {
      uved = ' Окно уведомления заказчика неизвестно: в договоре не нашлось.';
    } else uved = '';
    const lc = I(a, 'leading_cause');
    sp.push(pct('%s%s, %s: %s. %s. Акт %s, срок — %s, ответственный %s. 8D: %s%s. %s.', [
      znak, I(a, 'ncr_ref'), ili(pjoin(', ', I(a, 'customers')), I(a, 'site')), I(a, 'part'), pervayaZaglavnaya(summary),
      slovar(E.AKT, I(a, 'status'), I(a, 'status')), T(I(a, 'due_date')) ? fmt_ts(I(a, 'due_date')) : 'не назначен',
      ili(I(a, 'owner'), 'не назначен'), ili(I(a, 'eight_d_step'), 'не разбиралось'),
      T(lc) ? pct('; главная версия — %s, пока это версия, а не установленная причина', [bez_kandidata(lc)]) : '',
      pervayaZaglavnaya(dengi)]) + uved);
  }
  return ['razdel', 'Акты о несоответствии', sp.map((x) => ['p', x])];
}

function razdel_kp(m) {
  const bloki = [];
  if (!T(I(m, 'sales'))) bloki.push(empty_line(m, 'inquiries', 'quotes'));
  for (const s of pobhod(I(m, 'sales'))) {
    const q = I(s, 'quote');
    const kp = T(q) ? pct('КП, редакция %s, выпущено %s', [I(q, 'rev'), srez(fmt_ts(I(q, 'released_at')), 0, 10)]) : 'КП не выпущено';
    const variv = pobhod(I(s, 'variants')).map((v) => pct('%s %s — %s', [nePusto(I(v, 'qty')) ? rub(I(v, 'qty')) : 'нет данных',
      I(v, 'uom'), ili(money(I(v, 'summa')), 'нет данных')]));
    const vari = pjoin('; ', variv);
    let zakaz;
    if (T(I(s, 'order'))) {
      const o = I(s, 'order');
      zakaz = pct('Заказ получен: %s %s', [nePusto(g(o, 'qty')) ? rub(I(o, 'qty')) : 'нет данных', ili(g(o, 'uom'), '')]);
    } else if (T(g(s, 'refused'))) {
      const r = I(s, 'refused');
      zakaz = pct('Заказчик отказался %s%s', [kogda(I(r, 'at')), T(g(r, 'reason')) ? ': ' + str.rstrip(I(r, 'reason'), '.') : '']);
    } else zakaz = 'Заказа пока нет';
    const bratsya = slovar(E.BRATSYA, I(s, 'decision'), 'решение не записано');
    bloki.push(['p', pct('%s, %s: %s%s. %s%s.', [I(s, 'ref'), nd(I(s, 'customer')),
      I(s, 'decision') !== 'confirmed' ? bratsya + ', ' : '', kp,
      vari ? pct('Ожидаемая выручка без НДС: %s. ', [vari]) : (T(g(s, 'refused')) ? 'Ожидаемой выручки нет. ' : 'Выручка не оценена. '),
      zakaz])]);
  }
  for (const p of pobhod(I(m, 'supply'))) {
    const tref = I(p, 'trigger_ref');
    const povody = { quote: T(tref) ? pct(' (для КП %s)', [tref]) : ' (для КП)',
      supplier_caused_flag: pct(' (по вине поставщика%s)', [T(tref) ? plusStr(', ', tref) : '']) };
    const povod = slovar(povody, I(p, 'trigger'), '');
    bloki.push(['p', pct('%sЗакупка %s%s: %s%s, предложений — %d%s.', [T(I(p, 'decision')) ? '' : '○ ', I(p, 'event_ref'), povod,
      slovar(E.VYBOR, I(p, 'decision'), 'выбор не сделан'), T(I(p, 'suppliers')) ? ' — ' + pjoin(', ', I(p, 'suppliers')) : '',
      I(p, 'bids'), T(g(p, 'no_answer')) && !T(I(p, 'decision')) ? pct('; к сроку не ответили: %s', [pjoin(', ', I(p, 'no_answer'))]) : ''])]);
  }
  if (T(I(m, 'sales'))) {
    bloki.push(['p', 'Варианты по количеству — альтернативы, они не складываются; ожидаемая выручка станет ' +
      'выручкой, когда придёт заказ.', 'small']);
  }
  if (!T(I(m, 'supply'))) bloki.push(empty_line(m, 'supply', 'bids'));
  else if (pobhod(I(m, 'supply')).some((p) => T(I(p, 'decision')))) {
    bloki.push(['p', 'Выбор поставщика — ещё не заказ: заказ оформляет закупщик в учётной системе.', 'small']);
  }
  return ['razdel', 'КП и заказы, закупки', bloki];
}

Object.assign(E, { razdel_polomki, razdel_akty, razdel_kp });

function razdel_dengi(m) {
  const mo = I(m, 'money');
  if (I(mo, 'report_day') === null) {
    return ['razdel', 'Деньги производства', [['p', '○ Деньги производства не собраны: отчёта финансов нет. Суммы ' +
      'брака по актам и выручки по КП — из записей модулей, у финансов их нет.']]];
  }
  const b = [['p', pct('По отчёту финансов от %s%s. Это оценки по ставкам модулей, а не бухгалтерский учёт.',
    [fmt_ts(I(mo, 'report_day')), T(I(mo, 'report_stale')) ? ' — ▲ отчёт устарел' : '']), 'small']];
  for (const s of pobhod(I(mo, 'shop'))) {
    b.push(['p', pct('Цех «%s», простой и брак: %s; %s%s.', [I(s, 'site'),
      nePusto(I(s, 'confirmed')) ? pct('подтверждено %s (суток: %s)', [money(I(s, 'confirmed')), I(s, 'days_confirmed')])
        : 'подтверждённых суток нет',
      nePusto(I(s, 'estimate')) ? pct('оценка %s (суток: %s)', [money(I(s, 'estimate')), I(s, 'days_estimate')]) : 'оценок нет',
      T(I(s, 'days_unpriced')) ? pct('; не оценено суток: %s', [I(s, 'days_unpriced')]) : ''])]);
  }
  const a = I(mo, 'acts');
  if (T(a)) {
    b.push(['p', pct('Брак по актам: %s; %s%s.', [
      nePusto(I(a, 'confirmed')) ? pct('подтверждено %s', [money(I(a, 'confirmed'), I(a, 'confirmed_min'))]) : 'подтверждённого нет',
      nePusto(I(a, 'estimate')) ? pct('оценка %s', [money(I(a, 'estimate'), I(a, 'estimate_min'))]) : 'оценки нет',
      T(I(a, 'unpriced')) ? pct('; не оценено актов: %s', [I(a, 'unpriced')]) : ''])]);
  }
  if (!T(I(mo, 'shop')) && !T(a)) b.push(['p', '○ В отчёте финансов нет ни суток цеха, ни актов.']);
  b.push(['p', 'Брак суток и брак по акту не складываются: это могут быть одни и те же детали.', 'small']);
  const checks = pobhod(I(mo, 'checks'));
  for (const c of checks) {
    if (I(c, 'state') !== 'match') {
      b.push(['p', pct('▲ **%s — расходится:** в записях модулей %s, у финансов %s.', [pervayaZaglavnaya(I(c, 'what')),
        nd(money(I(c, 'modules'))), nd(money(I(c, 'finance')))])]);
    }
  }
  if (checks.length && checks.every((c) => I(c, 'state') === 'match')) b.push(['p', 'Сверка с записями модулей: всё сходится.', 'small']);
  if (T(I(mo, 'outside'))) b.push(['p', pct('▲ Финансы ещё не видели: %s.', [pjoin('; ', I(mo, 'outside'))])]);
  return ['razdel', 'Деньги производства', b];
}

/** Как одно дело видно в двух местах — для сверки, внизу страницы. */
function svyazi(m) {
  if (!T(I(m, 'links'))) return [['p', '○ Связей по записям нет: записей одного дела в двух местах пока нет.', 'small']];
  return [['h', 3, 'Одно дело в двух местах'],
    ['ul', pobhod(I(m, 'links')).map((l) => pct('%s%s', [I(l, 'state') === 'yes' ? '' : '▲ ', I(l, 'text')])), 'melko'],
    ['p', 'Связь — только по ссылкам в самих записях: номер акта, станок и сутки, номер запроса, запись в ' +
      'отчёте финансов.', 'small']];
}

const SOST = { ok: 'на дату', stale: '▲ устарело', empty: '○ нет записей' };

function istochniki(m) {
  const stroki = [];
  for (const s of pobhod(I(m, 'sources'))) {
    const data = T(I(s, 'as_of')) ? fmt_ts(I(s, 'as_of')) : (I(s, 'key') === 'profile' && T(I(s, 'records')) ? 'настройки' : '—');
    const ne = T(I(s, 'not_taken')) ? pct('не учтено: %d', [I(s, 'not_taken')]) : '';
    const pervoe = I(s, 'state') === 'empty' && !T(I(s, 'not_taken')) ? plusStr('искали: ', I(s, 'where'))
      : (T(g(s, 'srok_days')) ? pct('срок %d дн.', [I(s, 'srok_days')]) : '');
    const primech = pjoin('; ', [pervoe, ne].concat(pobhod(ili(g(s, 'notes'), []))).filter((x) => T(x)));
    const st = I(s, 'state');
    let sost = slovar(SOST, st, undefined);
    if (sost === undefined) throw new PyError('KeyError', s_(st));
    if (st === 'empty' && T(I(s, 'not_taken'))) sost = '○ ничего из найденного не учтено';
    stroki.push([I(s, 'name'), sost, data, s_(I(s, 'records')), ili(primech, '—')]);
  }
  let bloki = [['h', 3, 'Источники'], ['table', { shapka: ['Источник', 'Состояние', 'На дату', 'Записей', 'Заметки'],
    stroki, chislovye: [3] }]];
  if (T(I(m, 'not_taken'))) {
    bloki = bloki.concat([['h', 3, 'Не учтено'], ['ul', pobhod(I(m, 'not_taken')).map((x) => pct('%s: %s (%s)',
      [I(x, 'source'), I(x, 'why'), rsplitPosl(I(x, 'file'))]))]]);
  }
  return bloki;
}

/** x.rsplit('/', 1)[-1]: не строка — AttributeError, как у Python. */
function rsplitPosl(x) {
  if (typeof x !== 'string') throw new PyError('AttributeError', "'" + C.tipPy(x) + "' object has no attribute 'rsplit'");
  return x.slice(x.lastIndexOf('/') + 1);
}

Object.assign(E, { razdel_dengi, svyazi, istochniki });

const CSS = 'details.tiho{margin-top:32px;font-size:13px;color:var(--ink3)}details.tiho summary{cursor:pointer;' +
  'color:var(--ink2)}details.tiho h3{margin-top:12px}@media print{details.tiho{display:none}}';

/** Модель → документ общего оформления (альбом A4). */
function dokument(m) {
  const kto = ili(I(m, 'company'), 'профиля предприятия нет');
  const sites = ili(pobhod(I(m, 'sites')).map((s) => pct('«%s»', [s])).join(', '), 'площадки не названы');
  const karty = dela(m);
  const bloki = [svezhest(m), ['h', 2, 'Решить сегодня']];
  if (karty.length) bloki.push(['resheniya', karty, 'ryad']);
  else {
    bloki.push(['p', 'По записям срочного нет: станки не стоят, сроки уведомлений не прошли, угроз людям не ' +
      'отмечено.']);
  }
  bloki.push(['kolonki', sutki(m), [razdel_polomki(m), razdel_akty(m), razdel_kp(m), razdel_dengi(m)]]);
  // сверка и источники — внизу, свёрнуто: странице они не нужны по ходу чтения, проверяющему — нужны
  bloki.push(['html', OF.Html(pct('<details class="tiho"><summary>Как сверено и откуда данные</summary>%s</details>',
    [OF.bloki_html(svyazi(m).concat(istochniki(m)))]))]);
  let podval = 'Страница только читает данные: в 1С, MES и другие системы ничего не записано. Чего нет — «нет данных», а не ноль.';
  if (T(I(m, 'not_taken'))) podval += ' Записи с датой из будущего и испорченные не учтены — они внизу, в «Не учтено».';
  const built = fmt_ts(I(m, 'built_at'));
  return { tip: 'otchet', albom: true, shirina: 1240,
    kolontitul: pct('Предприятие сегодня · %s', [built]),
    okno: pct('Предприятие сегодня %s', [srez(fmt_ts(I(m, 'day')), 0, 5)]),
    vid: pct('Предприятие сегодня · %s, %s %s · %s', [kto, pobhod(I(m, 'sites')).length > 1 ? 'площадки' : 'площадка',
      sites, built.replace(' ', ', ')]),
    zagolovok: zagolovok(m, karty), bloki, podval: [podval], css: CSS };
}

/** Модель → страница: «Решить сегодня» сверху, слева сутки цеха, справа поломки, акты, КП, деньги, связи. */
function html(m) {
  return OF.html(dokument(m));
}

// ---------------------------------------------------------------- коротко человеку

/** Несколько строк главного — для «СКАЖИ ЧЕЛОВЕКУ». Только слова, без путей. */
function kratko(m) {
  const L = [pct('Предприятие сегодня, %s — %s.', [fmt_ts(I(m, 'day')), ili(I(m, 'company'), 'профиля предприятия нет')])];
  L.push(zagolovok(m, dela(m)) + '.');
  const safety = pobhod(I(m, 'safety'));
  const ugr = safety.filter((s) => I(s, 'state') === 'threat');
  const nez = safety.filter((s) => I(s, 'state') === 'unknown');
  if (ugr.length) {
    L.push(pct('Угроза людям: %s.', [ugr.map((s) => pct('станок %s — %s', [I(s, 'asset'), ili(I(s, 'reason'), 'причина не записана')])).join('; ')]));
  }
  if (nez.length) L.push(pct('Безопасность неизвестна: станки %s — выясните до работ.', [pjoin(', ', nez.map((s) => I(s, 'asset')))]));
  if (I(source_of(m, 'breakdowns'), 'state') === 'empty') L.push('Безопасность не оценивалась: записей поломок нет.');
  else if (!T(I(m, 'safety'))) L.push('Угроз людям в записях о поломках нет.');
  const op = pobhod(I(m, 'breakdowns')).filter((b) => T(I(b, 'open')));
  if (op.length) {
    L.push(pct('%s: %s.', [op.length === 1 ? 'Стоит' : 'Стоят', op.map((b) => pct('%s с %s', [I(b, 'asset'), kogda(I(b, 'started_at'))])).join('; ')]));
  }
  if (T(I(m, 'shop'))) {
    const d = pobhod(I(m, 'shop'))[0];
    L.push(pct('Цех «%s», сутки %s%s: годные %s, OEE %s, простой %s.', [I(d, 'site'), fmt_ts(I(d, 'day')),
      T(I(d, 'complete')) ? '' : ' (неполные)', ili(qty(I(d, 'actual')), 'нет данных'), ili(pct_(I(d, 'oee')), 'нет данных'),
      I(d, 'downtime_minutes') === null ? 'нет данных' : pct('%s мин', [rub(I(d, 'downtime_minutes'))])]));
  } else L.push('Записей суток цеха нет.');
  const otkr = pobhod(I(m, 'acts')).filter((a) => I(a, 'status') !== 'closed');
  if (otkr.length) {
    L.push(pct('Открытые акты: %s.', [otkr.map((a) => pct('%s (8D: %s)', [I(a, 'ncr_ref'), ili(I(a, 'eight_d_step'), 'не разбиралось')])).join('; ')]));
  }
  if (T(I(m, 'sales'))) {
    const sales = pobhod(I(m, 'sales'));
    const zak = sales.filter((s) => T(I(s, 'order'))).length;
    L.push(pct('Запросов заказчиков: %d, %s.', [sales.length, zak ? pct('заказов получено: %d', [zak]) : 'заказов пока нет']));
  }
  const mo = I(m, 'money');
  if (I(mo, 'report_day') === null) L.push('Деньги производства финансы ещё не собирали.');
  else {
    const checks = pobhod(I(mo, 'checks'));
    L.push(pct('Деньги производства — по отчёту финансов от %s%s; с записями модулей %s.', [fmt_ts(I(mo, 'report_day')),
      T(I(mo, 'report_stale')) ? ' (устарел)' : '',
      checks.some((c) => I(c, 'state') === 'mismatch') ? 'расходятся — смотрите страницу' : checks.length ? 'сходятся' : 'сверять нечего']));
  }
  const sources = pobhod(I(m, 'sources'));
  const pusto = sources.filter((s) => I(s, 'state') === 'empty' && !T(I(s, 'not_taken'))).map((s) => I(s, 'name'));
  const star = sources.filter((s) => I(s, 'state') === 'stale').map((s) => I(s, 'name'));
  if (star.length) L.push(pct('Устарело: %s.', [pjoin(', ', star)]));
  if (pusto.length) L.push(pct('Нет записей: %s.', [pjoin(', ', pusto)]));
  if (T(I(m, 'not_taken'))) L.push(pct('Не учтено записей: %d — причины на странице.', [pobhod(I(m, 'not_taken')).length]));
  return L.join('\n');
}

Object.assign(E, { dokument, html, kratko });
