'use strict';
// Документы поломки для людей — перенос vid.py (эталон — он, рядом): разбор поломки и рейтинг худшего оборудования
// в новом виде набора (отрисовщик oformlenie.cjs, копия общего gm-copilot/dizayn). Правила вида — в шапке vid.py.
// Документ и блоки — обычные объекты и массивы, как ждёт oformlenie.cjs (кортеж Python — массив); записи программы —
// Map, как в common.cjs. logic.cjs берётся при вызове: vid.py и logic.py зовут друг друга только внутри функций.
const C = require('./common.cjs');
const of = require('./oformlenie.cjs');

const { re, str, ospath } = C._sovm;
const { T, g, G, I, pct, pjoin, srez, fmt_num, fmt_ts, parse_dt } = C;

const E = module.exports;
E.of = of;
const logic = () => require('./logic.cjs');

E.VID = 'Поломки';
E.UVERENNOST = C.M([['high', 'высокая'], ['medium', 'средняя'], ['low', 'низкая']]);

function vypustit(doc, imya) {
  return of.vypustit(doc, of.papka_dokumentov(ospath.abspath('.'), E.VID), of.imya_fayla(imya), ['html', 'pdf']);
}

/** «разбор — в папке «Документы», раздел «Поломки»: HTML и PDF» — без путей; чего нет — с причиной. */
function slovami(gotovo, net, chto) {
  const f = gotovo.map(([x]) => str.upper(x));
  let s = pct('%s — в папке «Документы», раздел «%s»: %s', [chto, E.VID, f.length < 3 ? f.join(' и ')
    : f.slice(0, -1).join(', ') + ' и ' + f[f.length - 1]]);
  for (const [x, prich] of net) s += pct('; %s не собран: %s', [str.upper(x), prich]);
  return s;
}

/** Первая буква — заглавной (s[:1].upper() + s[1:]). */
const zaglavnaya = (s) => str.upper(srez(s, 0, 1)) + srez(s, 1);

/** Часть программы разбора → блоки: запросы, шаблоны, таблица чисел. */
function _bloki_programmy(header) {
  let t = header.split(logic().END_MARK).join('');
  const i = t.indexOf('\n## ');
  t = i >= 0 ? t.slice(i + 4) : '';
  t = '## ' + t;
  t = re.split('\\n## ППР\\s*\\n', t)[0];
  const [, bloki] = of.iz_markdown(_po_lyudski(t));
  return bloki;
}

E.ZAPROS_RX = re.compile('^Запрос (\\d) — (.+?)\\. Фильтр: (.+?)\\. Записей: (\\d+); содержательных: (\\d+) из \\d+ '
  + '\\(шаблонных (\\d+), пустых по смыслу (\\d+)\\)\\.$', re.M);
const RX_NABOR = re.compile(' ?[^\\s;|]*набор\\.json');

/** Часть программы из разбор.md — словами для человека: без путей к файлам и служебных «запрос», «фильтр». */
function _po_lyudski(t) {
  const zam = (s, a, b) => s.split(a).join(b);
  t = zam(t, '## Что нашли запросы', '## Что есть в истории ремонтов');
  t = zam(t, '## Шаблоны — не цитировать', '## Шаблонные записи — не в счёт');
  t = zam(t, '| Цитировать |', '| По делу |');
  t = E.ZAPROS_RX.sub((m) => pct('**%s** (%s): записей %s, по делу %s, шаблонных %s, пустых %s.', [
    zaglavnaya(m.group(2)), m.group(3), m.group(4), m.group(5), m.group(6), m.group(7)]), t);
  t = RX_NABOR.sub('', t);          // путь к набору данных — не для человека
  for (const [a, b] of [['| Запрос 1: ', '| Этот станок: '], ['| Запрос 2: ', '| Станки той же модели: '],
    [': содержательных |', ': по делу |'], [': пустых по смыслу |', ': пустых |']]) t = zam(t, a, b);
  return zam(zam(t, '| этот прогон;', '| расчёт разбора;'), '| этот прогон |', '| расчёт разбора |');
}

const RX_NALADCHIK = re.compile('^наладчик\\s+(?:проверил|подтвердил|сказал|нашёл)\\s*[:,—-]\\s*', re.I);
const isupper = (s) => s.length > 0 && /^\p{Uppercase}+$/u.test(s) === true && s !== str.lower(s);

/** «Наладчик проверил: биение 0,04 мм…» → «биение 0,04 мм…»: кто подтвердил, скажет подпись рядом. */
function prichina_slovami(cause) {
  let c = str.rstrip(str.strip(T(cause) ? C.strVse(cause) : ''), '. ');
  c = RX_NALADCHIK.sub('', c);
  return isupper(srez(c, 0, 1)) && !isupper(srez(c, 1, 2)) ? str.lower(srez(c, 0, 1)) + srez(c, 1) : c;
}

function _ppr(mine) {
  const p1 = logic().PARTS[1];
  const i = mine.indexOf(p1);
  if (i < 0) return [];
  return mine.slice(i + p1.length).split('\n').filter((s) => str.strip(s) && !s.startsWith('#')).map((s) => str.strip(s));
}

Object.assign(E, { vypustit, slovami, zaglavnaya, _bloki_programmy, _po_lyudski, prichina_slovami, _ppr });

const ili = (x, d) => (T(x) ? x : d);
const RX_BEZ_UGROZY = re.compile('^признаков угрозы не видно \\(ответ человека: «(.*)»\\)$');

/** Разбор поломки: заголовок-вывод (станок, сколько стоит, главная версия), суть, ряд чисел, версии причины рядом,
 *  первая проверка, предложение по ППР, что нашли запросы. */
function razbor(event, h, text, rec = null) {
  const L = logic();
  const [head, mine] = L.split(text);
  const [cands] = L.candidates(ili(mine, ''));
  const start = parse_dt(I(event, 'started_at'));
  const [flagged, reason] = C.para(ili(G(h, 'safety'), I(event, 'safety')));
  const asset = I(event, 'asset_id');
  const konchilsya = T(G(event, 'ended_at'));
  const stoyal = konchilsya ? pct('простоял %s мин', [fmt_num(I(event, 'duration_minutes'), 0)]) : pct('стоит с %s', [fmt_ts(start)]);
  let zag = pct('%s %s', [asset, stoyal]);
  const r0 = ili(rec, new Map());
  const tech = G(r0, 'technician_step');
  const pervaya = (c) => str.rstrip(g(I(c, 'text'), 'Первая проверка', ''), '.');
  if (tech === 'confirmed' && T(G(rec, 'leading_cause'))) zag += pct(': %s — подтвердил наладчик', [prichina_slovami(I(rec, 'leading_cause'))]);
  else if (cands.length) zag += pct(': главная версия — %s', [I(cands[0], 'title')]);
  const sut = [pct('Со слов наладчика: «%s».', [str.rstrip(I(event, 'symptom'), '.')])];
  if (cands.length && tech !== 'confirmed') sut.push(pct('Быстрее всего версию проверить так: %s', [pervaya(cands[0]) + '.']));
  const n_av = ili(G(h, 'corrective'), []).length;
  if (n_av >= 2 && G(h, 'corrective_gap') !== null) {
    sut.push(pct('В выгрузке у станка %s, между ними в среднем %d %s.', [
      of.skolko(n_av, 'аварийный ремонт', 'аварийных ремонта', 'аварийных ремонтов'), I(h, 'corrective_gap'),
      of.forma(I(h, 'corrective_gap'), 'день', 'дня', 'дней')]));
  }
  const cifry = [{ chislo: !konchilsya ? 'стоит' : pct('%s мин', [fmt_num(I(event, 'duration_minutes'), 0)]),
    podpis: !konchilsya ? pct('с %s, минуты не оценены', [fmt_ts(start)]) : 'простой', vid: !konchilsya ? 'stop' : null }];
  cifry.push({ chislo: pct('%d', [n_av]), podpis: pct('%s в выгрузке', [of.forma(n_av, 'аварийный ремонт станка',
    'аварийных ремонта станка', 'аварийных ремонтов станка')]) });
  const q1 = ili(G(h, 'q1'), new Map());
  const qr = ili(G(q1, 'rows'), []);
  const vse = qr.length;
  const sod = qr.filter((x) => !['template', 'empty'].includes(G(x, 'class'))).length;
  if (vse) {
    cifry.push({ chislo: pct('%d из %d', [sod, vse]), podpis: 'записей станка по делу, остальные — шаблон или пусто',
      vid: sod * 2 < vse ? 'vnimanie' : null });
  }
  if (T(G(G(h, 'rate', new Map()), 'ok')) && G(event, 'duration_minutes') !== null) {
    const rate = I(h, 'rate');
    cifry.push({ chislo: pct('%s ₽', [fmt_num(I(rate, 'cost'), 0)]), podpis: pct('цена простоя (%s)', [I(rate, 'why')]) });
  }
  let bloki = [['cifry', cifry]];
  if (T(G(h, 'seized'))) {
    bloki.push(['metka', 'stop', pct('**Предосторожность:** в истории станка было заклинивание (%s).', [pjoin(', ', I(h, 'seized'))])]);
  }
  if (cands.length) {
    bloki.push(['h', 2, pct('Версии причины: %s', [cands.length === 1 ? 'одна'
      : pct('%s, первая сильнее', [of.skolko(cands.length, 'версия', 'версии', 'версий', 'f').split(' ')[0]])])]);
    const versii = cands.map((c, i) => {
      const tx = I(c, 'text');
      return { zag: pct('%d. %s — уверенность %s', [I(c, 'n'), zaglavnaya(I(c, 'title')), I(c, 'confidence')]),
        glavnaya: i === 0,
        zvenya: [{ zag: 'Доводы', za: g(tx, 'Доводы за', ''), protiv: g(tx, 'Доводы против', '') }],
        proverka: pct('Первая проверка — %s Ожидаемый ремонт — %s', [str.rstrip(g(tx, 'Первая проверка', ''), '.') + '.',
          str.rstrip(g(tx, 'Ожидаемый ремонт', ''), '.') + '.']) };
    });
    bloki.push(['versii', versii]);
    if (tech !== 'confirmed') bloki.push(['klyuch', pct('Начать с проверки: **%s**', [pervaya(cands[0])])]);
  }
  const ppr = _ppr(ili(mine, ''));
  if (ppr.length) bloki = bloki.concat([['h', 2, 'Предложение по ППР — черновик для планировщика']], ppr.map((s) => ['p', s]));
  bloki = bloki.concat(_bloki_programmy(ili(head, '')));
  const meta = [];
  const fr = ili(G(h, 'freshness'), new Map());
  if (T(G(fr, 'file')) && T(G(fr, 'formed')) && !T(G(fr, 'untrusted'))) {
    const age = I(fr, 'age_days');
    if (typeof age === 'number' || age instanceof C._sovm.PyFloat) {
      const dni = Math.trunc(C.kakChislo(age));
      meta.push(pct('Выгрузка ремонтов сформирована %s, за %s до разбора.', [I(fr, 'formed'),
        dni !== 1 ? of.skolko(dni, 'день', 'дня', 'дней') : 'день']));
    } else meta.push(pct('Выгрузка ремонтов сформирована %s.', [I(fr, 'formed')]));
  } else if (T(G(fr, 'untrusted'))) meta.push('▲ В выгрузке ремонтов даты из будущего — времени в ней не верим.');
  const sensors = ili(G(h, 'sensors'), new Map());
  if (G(sensors, 'state') === 'none') meta.push('Датчиков у станка в выгрузках нет — разбор по истории ремонтов, фото и руководству.');
  else if (T(G(sensors, 'text'))) meta.push(pct('Датчики: %s', [I(I(h, 'sensors'), 'text')]));
  const shapka = [L.SAFETY_LINE];
  shapka.push(T(flagged) ? pct('■ **Безопасность: угроза есть** — %s. Работы только по наряду-допуску, после снятия энергии и '
    + 'вывешивания бирок.', [reason.split('**').join('')])
    : pct('Безопасность: %s.', [RX_BEZ_UGROZY.sub('признаков угрозы не видно — человек ответил «\\1»', reason)]));
  const shag = C.M([['pending', 'ждёт наладчика'], ['confirmed', 'подтверждено наладчиком'], ['skipped', 'в отчёт без наладчика']]);
  return { tip: 'otchet', shirina: 1000, kolontitul: pct('Разбор поломки %s', [I(event, 'case')]),
    chernovik: shapka.join(' '),
    vid: pct('Разбор поломки · %s%s · площадка «%s» · %s', [asset, T(G(h, 'model')) ? pct(', модель %s', [I(h, 'model')]) : '',
      I(event, 'site'), fmt_ts(start)]),
    zagolovok: zag, sut: sut.filter((s) => s).join(' '), meta: meta.join(' '), bloki,
    podval: ['Разбор и запись — черновик: в ТОиР, MES и 1С ничего не записано.'],
    shtamp: [['Документ', 'Разбор поломки'], ['Станок', asset], ['Остановка', fmt_ts(start)],
      ['Причина', ili(G(r0, 'reason_code'), '—')], ['Наладчик', g(shag, tech, 'запись простоя не сделана')],
      ['Безопасность', T(flagged) ? '■ угроза' : 'угрозы не видно']] };
}

/** Рейтинг худшего оборудования: два рейтинга одного окна полосами рядом и таблицы. */
function reyting(m, F) {
  const r = I(m, 'rows');
  const R = (a, k) => I(I(r, a), k);
  const mtops = I(m, 'by_minutes').filter((a) => C.ravno(R(a, 'rank_minutes'), 1) && T(R(a, 'with_minutes')));
  const etops = I(m, 'by_events').filter((a) => C.ravno(R(a, 'rank_events'), 1));
  const chasti = [];
  if (mtops.length) chasti.push(pct('по минутам первым — %s (%s мин)', [mtops.join(', '), fmt_num(R(mtops[0], 'minutes'), 0)]));
  if (etops.length) {
    chasti.push(pct('по частоте — %s (%s)', [etops.join(', '), of.skolko(R(etops[0], 'events'), 'событие', 'события', 'событий', 'n')]));
  }
  const zag = pct('Худшее оборудование за %s', [I(m, 'period')]) + (chasti.length ? ': ' + chasti.join(', ') : '');
  const sut = [];
  const sA = new Set(mtops), sB = new Set(etops);
  if (mtops.length && etops.length && (sA.size !== sB.size || [...sA].some((x) => !sB.has(x)))) {
    sut.push('Первыми в двух рейтингах идут разные станки: много минут при малом числе событий — крупный узел, много событий — мелкие '
      + 'остановки, которые чаще лечит ППР или наладка.');
  }
  const ongoing = I(m, 'ongoing');
  if (ongoing.length) sut.push(pct('Стоит сейчас, вне минут: %s.', [ongoing.join(', ')]));
  if (G(m, 'uncoded_share') !== null && I(m, 'uncoded_share') >= 0.2) {
    sut.push(pct('Причина не записана или «прочее» у %d из %d событий — рейтинг по причинам ненадёжен.', [I(m, 'uncoded'), I(m, 'events')]));
  }
  const vid = (a) => (ongoing.includes(a) ? 'stop' : null);
  const po_min = I(m, 'by_minutes').map((a) => [a, T(R(a, 'with_minutes')) ? R(a, 'minutes') : '—', vid(a)]);
  const po_chast = I(m, 'by_events').map((a) => [a, R(a, 'events'), vid(a)]);
  let bloki = [['dva', [['polosy', { zag: 'По минутам простоя', shapka: ['Станок', 'мин'], stroki: po_min }]],
    [['polosy', { zag: 'По частоте', shapka: ['Станок', 'событий'], stroki: po_chast }]]]];
  if (ongoing.length) bloki.push(['p', '■ Тёмная полоса — станок стоит сейчас; его идущая остановка в минуты не вошла, это не ноль.', 'small']);
  if (T(I(m, 'no_history'))) {
    bloki.push(['metka', 'net', pct('Без истории ремонтов: %s — это не значит, что они надёжны: о них нет данных.', [I(m, 'no_history').join(', ')])]);
  }
  for (const [zag_t, order, rk] of [['По минутам простоя', I(m, 'by_minutes'), 'rank_minutes'], ['По частоте', I(m, 'by_events'), 'rank_events']]) {
    const stroki = [];
    for (const a of order) {
      const x = I(r, a);
      let povtor = ili(I(x, 'theme'), '—');
      if (T(I(x, 'signals'))) povtor += pct('; ▲ слов-сигналов: %d', [I(x, 'signals')]);
      stroki.push([C.strVse(I(x, rk)), a + (T(I(x, 'name')) ? pct(' (%s)', [I(x, 'name')]) : ''),
        (T(I(x, 'with_minutes')) ? fmt_num(I(x, 'minutes'), 0) : '—') + (T(I(x, 'ongoing')) ? pct(' (+%d идёт)', [I(x, 'ongoing')]) : ''),
        C.strVse(I(x, 'events')), I(x, 'mttr') !== null ? fmt_num(I(x, 'mttr'), 0) : '—',
        pct('%s (%s %%)', [I(x, 'top_code'), fmt_num(C.kakChislo(I(x, 'top_share')) * 100, 0)]), I(x, 'notes'), povtor]);
    }
    bloki = bloki.concat([['h', 2, zag_t], ['table', { shapka: ['Ранг', 'Станок', 'Минут', 'Событий', 'Восстановление, мин',
      'Частая причина', 'Содержательных записей ремонтов', 'Повторяется в записях'], stroki, chislovye: [2, 3, 4] }]]);
  }
  const [, tabl] = of.iz_markdown(_po_lyudski(F.table()));
  bloki = bloki.concat([['h', 2, 'Таблица чисел']], tabl);
  return { tip: 'otchet', shirina: 1080, kolontitul: pct('Худшее оборудование · %s', [I(m, 'period')]),
    vid: pct('Худшее оборудование · %s · часы: %s', [I(m, 'basis'), I(m, 'clock')]), zagolovok: zag,
    sut: sut.join(' '), meta: pct('Источник: %s.', [RX_NABOR.sub('', I(m, 'origin'))]), bloki,
    podval: ['Рейтинг только читает выгрузки: в ТОиР, MES и 1С ничего не записано.'] };
}

Object.assign(E, { razbor, reyting });
