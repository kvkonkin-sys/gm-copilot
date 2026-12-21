'use strict';
// Маршрут по словам человека на JS — перенос marshrut.py (эталон — он, рядом): словарь производства и компании → дело,
// вопрос с вариантами или «не про дела набора». Правила — в шапке marshrut.py. Node 18+, CommonJS, без пакетов.
//
// Чем JS отличается от Python: шаблоны словаря — re модуля совместимости (sovm), \b и \w — по Юникоду, как у Python.
// Суммы весов — number JS: 3 и 3.0 Python здесь не различаются (сравниваются только величины).
const C = require('./common.cjs');
const K = require('./karta.cjs');
const { re, str } = C._sovm;

const E = module.exports;

E._RX = new Map([...K.SLOVAR].map(([delo, spisok]) => [delo, spisok.map(([p, v]) => [re.compile(p), v])]));

const RX_ZNAKI = re.compile(String.raw`[«»"“”„()\[\],.!?;—–…/\\]+`);
const RX_PROBELY = re.compile(String.raw`\s+`);

function norm(t) {
  t = C.lower(C.T(t) ? t : '').split('ё').join('е');
  t = RX_ZNAKI.sub(' ', t);
  return ' ' + str.strip(RX_PROBELY.sub(' ', t)) + ' ';
}

/** {дело: сумма весов} — каждая основа считается один раз. → Map */
function ochki(slova) {
  const t = norm(slova);
  const out = new Map();
  for (const [delo, spisok] of E._RX) {
    let s = 0;
    for (const [rx, v] of spisok) if (rx.search(t)) s += v;
    if (s) out.set(delo, s);
  }
  return out;
}

const navykDela = (d) => (K.DELA.has(d) ? K.DELA.get(d)[0] : d);

/** → ['go', дело] | ['ask', [дела]] | ['none', [дела со слабыми признаками]].
 *  'go' с делом 'menu' — вход с онбордингом, 'next' — «что дальше» по записям. */
function reshit(slova) {
  const o = ochki(slova);
  const rang = [...o].map((kv, i) => [kv, i]).sort((a, b) => (b[0][1] - a[0][1]) || (a[1] - b[1])).map((x) => x[0]);
  if (!rang.length || rang[0][1] < K.POROG) return ['none', rang.slice(0, 3).map(([d]) => d)];
  const top = rang[0][1];
  let blizko = rang.filter(([, v]) => v >= K.POROG && top - v < K.RAZRYV).map(([d]) => d);
  // вход и «что дальше» уступают делу: «я финдиректор, с чего начать» — финансы, а не общее меню
  const dela = blizko.filter((d) => !K.HODY.includes(d));
  if (dela.length && dela.length < blizko.length) blizko = dela;
  // только ходы («с чего начнём? что дальше?») — не вопрос между ними: сильнейший ход (вопрос знает только дела)
  if (!dela.length) return ['go', blizko[0]];
  // одно и то же навыковое дело двумя словами (профиль и «Предприятие сегодня» — один навык) — не вопрос
  const navyki = [];
  for (const d of blizko) {
    const n = navykDela(d);
    if (!navyki.map(navykDela).includes(n)) navyki.push(d);
  }
  if (navyki.length === 1) return ['go', navyki[0]];
  return ['ask', navyki.slice(0, 3)];
}

function navyk(delo) {
  return K.DELA.has(delo) ? K.DELA.get(delo)[0] : null;
}

Object.assign(E, { norm, ochki, reshit, navyk });
