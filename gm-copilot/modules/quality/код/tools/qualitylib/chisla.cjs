'use strict';
// Таблица чисел акта на JS — перенос chisla.py (эталон — он, рядом): `числа/<акт>.json`, раздел на команду разбора;
// каждое число в выводах, 8D и пакете берётся отсюда.
const path = require('path');
const o = require(path.join(__dirname, 'obshchee.cjs'));

const { PyFloat, pyRound, re, str, ospath } = o._sovm;
const { D, N, T, I, g, keys, values, pset, pdel, pct, jeChislo } = o;

const put = (ref) => ospath.join(o.papka('числа'), o.imya_fayla(ref) + '.json');

function zagruzit(ref) {
  const p = put(ref);
  if (ospath.isfile(p)) return o.chitat_json(p, 'таблица чисел');
  return D([['ncr_ref', ref], ['razdely', D([])], ['svezhest', D([])], ['ne_zapushcheny', D([])], ['chistye', D([])]]);
}

/** stroki — [[название, текст значения]]. */
function zapisat(ref, razdel, stroki, svezhest = null, ne_zapushchen = null, chistye = null) {
  const t = zagruzit(ref);
  pset(I(t, 'razdely'), razdel, stroki.map(([n, v]) => D([['name', n], ['value', v]])));
  if (svezhest !== null) pset(I(t, 'svezhest'), razdel, svezhest);
  if (T(ne_zapushchen)) pset(I(t, 'ne_zapushcheny'), razdel, ne_zapushchen);
  else pdel(I(t, 'ne_zapushcheny'), razdel);
  pset(I(t, 'chistye'), razdel, chistye || []);
  o.pisat_json(put(ref), t);
  return t;
}

function tablica_md(t) {
  const out = ['| Раздел | Число | Значение |', '|---|---|---|'];
  const r = I(t, 'razdely');
  for (const razdel of keys(r)) {
    for (const s of r[razdel]) out.push(pct('| %s | %s | %s |', [razdel, I(s, 'name'), I(s, 'value')]));
  }
  return out.join('\n');
}

const CHISLO = re.compile(String.raw`(?<![\w.,/№-])(\d+(?:[.,]\d+)?)(?![\w/-]|[.,]\d)`);

/** [[текст числа, значение]] */
function chisla_v_tekste(s) {
  const out = [];
  for (const m of CHISLO.finditer(s.split(' ').join(' '))) {
    const t = m.group(1);
    const x = Number(t.split(',').join('.'));
    if (Number.isNaN(x)) continue;
    out.push([t, x]);
  }
  return out;
}

/** Все числа таблицы и акта — чем сверять числа в выводах модели (set → список без повторов). */
function dopustimye(t, akt) {
  const vse = new Set();
  for (const stroki of values(I(t, 'razdely'))) {
    for (const s of stroki) {
      for (const [, x] of chisla_v_tekste(I(s, 'name') + ' ' + I(s, 'value'))) vse.add(x);
    }
  }
  for (const k of ['qty_found', 'qty_suspect', 'prior_ncrs_found']) {
    if (jeChislo(g(akt, k))) vse.add(N(akt[k]));
  }
  for (const m of g(akt, 'measurements') || []) {
    for (const k of ['measured', 'lower', 'upper']) if (jeChislo(g(m, k))) vse.add(N(m[k]));
  }
  for (const m of g(akt, 'containment') || []) {
    if (jeChislo(g(m, 'qty'))) vse.add(N(m.qty));
  }
  return vse;
}

/** Число из текста есть в таблице: с той точностью, с какой оно напечатано. */
function est(tekst_chisla, x, vse) {
  const t = tekst_chisla.split(',').join('.');
  const znakov = tekst_chisla.includes('.') || tekst_chisla.includes(',') ? t.split('.')[1].length : 0;
  for (const v of vse) {
    if (pyRound(v, znakov) === pyRound(x, znakov) || Math.abs(v - x) < 1e-12) return true;
    if (Math.abs(v * 100 - x) < 0.5 * 10 ** -znakov + 1e-9) return true;   // доля, напечатанная процентом
  }
  return false;
}

module.exports = { put, zagruzit, zapisat, tablica_md, CHISLO, chisla_v_tekste, dopustimye, est };
void PyFloat; void str;
