'use strict';
// Свод данных компании для людей на JS — перенос vid.py (эталон — он, рядом): в новом виде набора (отрисовщик
// oformlenie.cjs — копия gm-copilot/dizayn/oformlenie.cjs): HTML и PDF в видимую папку «Документы/Данные». Отчёт.md,
// расчёт и набор остаются в папке данных компании. Выводы первого экрана — из расчёта кодом; нет данных — нет и вывода.
const o = require('./obshchee.cjs');
const of = require('./oformlenie.cjs');
const RL = require('./roles.cjs');
const RP = require('./report.cjs');

const { pyRound, re, str, ospath } = o._sovm;
const { T, N, g, D, pct, strPy } = o;

const E = module.exports;
o.M.vid = E;

E.VID = 'Данные';

function slovami(gotovo, net, chto) {
  const f = gotovo.map(([x]) => str.upper(x));
  let s = pct('%s — в папке «Документы», раздел «%s»: %s', [chto, E.VID, f.join(' и ')]);
  for (const [x, prich] of net) s += pct('; %s не собран: %s', [str.upper(x), prich]);
  return s;
}

const _vkladka = (tab) => o.or(g(o.or(g(RL.ROLES, tab), {}), 'title'), tab);

/** Свод: заголовок-вывод, суть, ряд чисел, полосы «сколько сведено» по вкладкам, дальше — разделы отчёта. */
function svod(res, tekst_md) {
  const s = res.summary;
  const vsego = s.rows, svedeno = s.joined;
  let zag;
  if (T(vsego)) {
    zag = pct('Данные компании: сведено %s из %s %s', [of.chislo(svedeno, 0, false), of.chislo(vsego, 0, false),
      of.forma(vsego, 'строки', 'строк', 'строк')]);
    if (N(svedeno) === N(vsego)) {
      zag = pct('Данные компании сведены целиком: %s %s', [of.chislo(vsego, 0, false), of.forma(vsego, 'строка', 'строки', 'строк')]);
    }
  } else zag = 'Данные компании: строк для сведения нет';
  const hvost = [];
  if (T(s.pending)) hvost.push(pct('ждут вашего решения %s', [of.skolko(s.pending, 'приведение', 'приведения', 'приведений', 'n')]));
  if (T(s.questions)) hvost.push(pct('%s без автоисправления', [of.skolko(s.questions, 'вопрос', 'вопроса', 'вопросов')]));
  if (hvost.length) zag += '; ' + hvost.join(', ');
  const starye = (o.or(g(res, 'freshness'), [])).filter((f) => !f.trusted || f.stale).map((f) => f.file);
  const sut = starye.length ? [pct('▲ Устарели или не доверены: %s.', [starye.join(', ')])] : ['Все выгрузки свежие.'];
  const w = o.or(g(res, 'window'), {});
  if (T(g(w, 'from'))) sut.push(pct('Итоги — в окне %s — %s.', [of.data_gost(w.from), of.data_gost(w.to)]));
  const cifry = [D([['chislo', of.chislo(vsego, 0)], ['podpis', 'строк в выгрузках']]),
    D([['chislo', of.chislo(svedeno, 0)], ['podpis', 'сведено' + (T(vsego) ? pct(' — %s', [of.procent(N(svedeno) / N(vsego))]) : '')],
      ['vid', 'akcent']]),
    D([['chislo', of.chislo(s.pending, 0)], ['podpis', 'ждут «да» или «нет»'], ['vid', T(s.pending) ? 'vnimanie' : null]]),
    D([['chislo', of.chislo(s.questions, 0)], ['podpis', 'вопросов без автоисправления'],
      ['vid', T(s.questions) ? 'vnimanie' : null]])];
  const stroki = [];
  for (const tab of RL.TAB_ORDER) {
    const f = g(res.figures, tab);
    if (!T(f) || !T(f.rows)) continue;
    const d = (N(f.matched) + N(f.normalized)) / N(f.rows);
    stroki.push([_vkladka(tab), pyRound(d * 100), N(f.not_joined) === 0 && !T(f.proposed_normalization) ? 'akcent' : 'vnimanie']);
  }
  const bloki = [['cifry', cifry]];
  if (stroki.length) {
    const hudshaya = o.minKey(stroki, (x) => x[1]);
    bloki.push(['polosy', D([['zag', 'Сколько сведено по вкладкам'], ['shapka', ['Вкладка', 'сведено, %']], ['stroki', stroki],
      ['podpis', hudshaya[1] < 100 ? pct('Синяя полоса — вкладка сведена целиком, охра — есть несведённое или ждёт '
        + '«да». Меньше всего сведено: %s — %d %%.', [hudshaya[0], hudshaya[1]]) : 'Все вкладки сведены целиком.']])]);
  }
  // разделы отчёта — как их написала программа, без шапки и прописных пометок
  let t = re.sub(String.raw`\*\*НУЖНО РЕШЕНИЕ: ПРИНЯТЬ ИЛИ ОТКЛОНИТЬ\*\*`, '▲ **Нужно решение:**', tekst_md);
  for (const tab of o.keys(RL.ROLES)) {
    t = re.sub(pct('`%s`|(?<![\\w.])%s(?![\\w.])', [re.escape(tab), re.escape(tab)]), _vkladka(tab), t);
  }
  t = re.sub(String.raw`\s*\(класс \d+\)`, '', t);        // номер класса — служебный, человеку не нужен
  t = t.split('## Несведённое по классам').join('## Что не сведено');
  const [, razdely] = of.iz_markdown(t);
  while (razdely.length && razdely[0][0] === 'p') razdely.shift();      // строка свежести и «Собрано: …» — уже в шапке
  const b = strPy(o.or(g(res, 'built_at'), ''));
  const m = re.match(String.raw`(\d{4})-(\d{2})-(\d{2})[T ](\d{2}:\d{2})`, b);
  const sobrano = m ? pct('Собрано %s.%s.%s в %s.', [m.group(3), m.group(2), m.group(1), m.group(4)]) : '';
  return D([['tip', 'otchet'], ['shirina', 1080], ['kolontitul', pct('Данные компании · %s', [g(res, 'site', '')])],
    ['vid', pct('Данные компании · что сведено и что нет · площадка %s', [o.or(g(res, 'site'), 'не названа')])],
    ['zagolovok', zag], ['sut', sut.join(' ')],
    ['meta', RP.freshness_line(res) + (sobrano ? ' ' + sobrano : '')],
    ['bloki', bloki.concat(razdely)],
    ['podval', ['Свод только читает выгрузки: в 1С, MES и другие системы ничего не записано.']]]);
}

function vypustit(res, tekst_md) {
  const doc = svod(res, tekst_md);
  const papka = of.papka_dokumentov(ospath.abspath('.'), E.VID);
  const [gotovo, net] = of.vypustit(doc, papka, of.imya_fayla(pct('Свод данных %s', [o.srez(res.built_at, 0, 10)])), ['html', 'pdf']);
  return slovami(gotovo, net, 'Отчёт для чтения и печати');
}

Object.assign(E, { slovami, _vkladka, svod, vypustit });
