'use strict';
// Документы сравнения вариантов для людей на JS — перенос vid_sravneniya.py (эталон — он, рядом): таблица сравнения
// (HTML, PDF) и записка (HTML, PDF, DOCX — её правят и подписывают) в общем виде набора (oformlenie.cjs).
//
// Записи программы (расчёт.json, таблица.md, записка.md) остаются в папке сравнения. Первый экран — заголовок-вывод
// и итоги вариантов полосами одного масштаба; вывод считает код из расчёта: кто первый, отрыв против полосы шума,
// на каком критерии держится решение. Нет данных — нет и фразы.
const path = require('path');
const o = require(path.join(__dirname, 'tradelib', 'obshchee.cjs'));
const OF = require(path.join(__dirname, 'oformlenie.cjs'));

const { pyRound, str } = o._sovm;
const { D, g, pct, T } = o;

const E = module.exports;

E.VID = 'Сравнения';

const papka = (koren = null) => OF.papka_dokumentov(koren || process.cwd(), E.VID);

/** [какие форматы вышли — словами, почему какого нет — словами или '']. */
function vypustit(doc, imya, formaty, koren = null) {
  const [gotovo, net] = OF.vypustit(doc, papka(koren), OF.imya_fayla(imya), formaty);
  return [gotovo.map(([f]) => str.upper(f)).join(', '), net.map(([f, p]) => pct('%s не собран: %s', [str.upper(f), p])).join('; ')];
}

const _ch = (x, d = 2) => OF.chislo(pyRound(o.N(x), d), d, false);

/** [заголовок, суть] — из расчёта. */
function vyvod(M, R, imya) {
  const tema = g(M, 'topic') || 'Сравнение вариантов';
  const vd = R.verdikt;
  const sut = [];
  let zag;
  if (vd === 'победитель') {
    const p = R.poryadok[0], d = R.poryadok[1];
    zag = pct('%s: первый по расчёту — %s', [tema, imya(p)]);
    sut.push(pct('Итог %s из 100 против %s у варианта %s: отрыв %s больше полосы шума %s.', [
      _ch(R.itog[p]), _ch(R.itog[d]), imya(d), _ch(R.otryv), _ch(R.polosa)]));
  } else if (vd === 'шум') {
    zag = pct('%s: победителя по расчёту нет — %s в пределах шума', [tema, R.pervye.map(imya).join(' и ')]);
    sut.push(pct('Отрыв первого от второго %s, полоса шума %s: разница неразличима.', [_ch(R.otryv), _ch(R.polosa)]));
  } else if (vd === 'ничья') {
    zag = pct('%s: ничья — %s', [tema, R.pervye.map(imya).join(' и ')]);
    sut.push(pct('У них одинаковый итог %s из 100.', [_ch(R.itog[R.pervye[0]])]));
  } else if (vd === 'один') {
    zag = pct('%s: в ранге один вариант — %s', [tema, imya(R.ids[0])]);
    sut.push('Сравнивать его не с чем.');
  } else zag = pct('%s: ранга нет', [tema]);
  const r = g(R, 'reshayushchiy');
  if (T(g(R, 'chuvstv'))) {
    if (r === null) sut.push('Первый не меняется ни при каком весе одного критерия.');
    else {
      sut.push(pct('Решение держится на критерии «%s»: первый сменится, если его вес сдвинуть на %s п. п.%s', [
        r.name, _ch(r.distance, 1), T(g(R, 'hrupko')) ? ' Решение хрупкое.' : '']));
    }
  }
  const vne = R.diskv.length + R.ne_ustan.length + R.nepolnye.length + R.neocenen.length;
  if (vne) sut.push(pct('Не в ранге: %s.', [OF.skolko(vne, 'вариант', 'варианта', 'вариантов')]));
  if (T(g(R, 'vse_suzhdenie'))) sut.push('Все оценки — оценки людей, а не измерения.');
  return [zag, sut.join(' ')];
}

function polosy(R, imya) {
  const pervye = ['победитель', 'шум', 'ничья', 'один'].includes(R.verdikt) ? R.pervye : [];
  return ['polosy', D([['zag', 'Итог из 100 — сумма вкладов критериев'], ['shapka', ['Вариант', 'итог']],
    ['stroki', R.poryadok.map((i) => [imya(i), pyRound(R.itog[i], 2), pervye.includes(i) ? 'akcent' : null])],
    ['podpis', pct('Синим — первый по расчёту%s.', [['шум', 'ничья'].includes(R.verdikt)
      ? ' и варианты в пределах шума' : ''])]])];
}

function _telo(md, propustit = 0) {
  const [zag, bloki] = OF.iz_markdown(md);
  return [zag, bloki.slice(propustit)];
}

function tablica_doc(M, R, imya, tablica_md, segodnya) {
  const [zag, sut] = vyvod(M, R, imya);
  let [, bloki] = _telo(tablica_md);
  bloki = bloki.filter((b) => !(b[0] === 'p' && b[1].startsWith('Черновик для человека')));
  const den = segodnya.strftime('%d.%m.%Y');
  return D([['tip', 'otchet'], ['albom', true], ['chernovik', 'Черновик: решает и подписывает руководитель'],
    ['vid', pct('Сравнение вариантов · %s · %s', [M.study_ref, den])],
    ['zagolovok', zag], ['sut', sut], ['bloki', (R.ids.length ? [polosy(R, imya)] : []).concat(bloki)],
    ['kolontitul', pct('Сравнение вариантов %s', [M.study_ref])],
    ['shtamp', [['Документ', 'Сравнение вариантов'], ['Номер', M.study_ref], ['Дата', den],
      ['Площадка', g(M, 'site') || ''], ['Решил', ''], ['Состояние', 'черновик']]]]);
}

/** Записка: первая строка модели («Рекомендация: …») — заголовок; числа в ней проверил код (check); график — из
 *  расчёта. */
function zapiska_doc(M, R, imya, zapiska_md, segodnya) {
  let stroki = str.lstrip(zapiska_md.split('\r\n').join('\n'), '\ufeff').split('\n');
  stroki = stroki.filter((s) => !s.startsWith('# '));          // заголовок файла «# Записка» — не вывод
  let i = stroki.findIndex((s) => str.strip(s).startsWith('Рекомендация'));
  if (i < 0) i = stroki.findIndex((s) => str.strip(s) && !s.startsWith('#'));
  const est = i >= 0;
  const pervaya = est ? str.strip(stroki[i]) : '';
  const ostatok = est ? stroki.slice(0, i).concat(stroki.slice(i + 1)).join('\n') : stroki.join('\n');
  const [, bloki] = _telo(ostatok);
  const [zag, sut] = vyvod(M, R, imya);
  return D([['tip', 'otchet'], ['chernovik', 'Черновик: решает и подписывает руководитель'],
    ['vid', pct('Записка к сравнению вариантов · %s · %s', [M.study_ref, g(M, 'topic') || ''])],
    ['zagolovok', pervaya || zag], ['sut', sut],
    ['bloki', (R.ids.length ? [polosy(R, imya)] : []).concat(bloki)],
    ['kolontitul', pct('Записка к сравнению %s', [M.study_ref])],
    ['podpis', ['Решение принял', '']],
    ['shtamp', [['Документ', 'Записка'], ['Сравнение', M.study_ref], ['Дата', segodnya.strftime('%d.%m.%Y')],
      ['Составил', ''], ['Решил', ''], ['Состояние', 'черновик']]]]);
}

Object.assign(E, { papka, vypustit, _ch, vyvod, polosy, _telo, tablica_doc, zapiska_doc });
