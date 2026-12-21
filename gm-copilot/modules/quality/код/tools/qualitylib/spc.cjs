'use strict';
// Контрольные карты и правила Нельсона на JS — перенос spc.py (эталон — он, рядом): I-MR и X̄-R по базе, правила
// Нельсона 1, 2, 3, 5, 6 на исследуемом прогоне. Средняя — sum() Python 3.12+ (с компенсацией), как у эталона.
const path = require('path');
const o = require(path.join(__dirname, 'obshchee.cjs'));

const { PyError, floatRepr } = o._sovm;
const { D, fl, pct, pySum, maxKey } = o;

// n → [A2, D3, D4, d2]
const KONSTANTY = {
  2: [1.880, 0.0, 3.267, 1.128],
  3: [1.023, 0.0, 2.574, 1.693],
  4: [0.729, 0.0, 2.282, 2.059],
  5: [0.577, 0.0, 2.114, 2.326],
  6: [0.483, 0.0, 2.004, 2.534],
  7: [0.419, 0.076, 1.924, 2.704],
  8: [0.373, 0.136, 1.864, 2.847],
  9: [0.337, 0.184, 1.816, 2.970],
  10: [0.308, 0.223, 1.777, 3.078],
};
const E2 = 2.66;
const D4_MR = 3.267;
const D2_MR = 1.128;
const MIN_BAZA = 8;
const POLNAYA_BAZA = 20;
const PRAVILA = [1, 2, 3, 5, 6];
const OPISANIE = {
  1: 'точка за пределом 3σ',
  2: 'девять точек подряд по одну сторону средней линии',
  3: 'шесть точек подряд растут или падают',
  5: 'две из трёх точек за 2σ по одну сторону',
  6: 'четыре из пяти точек за 1σ по одну сторону',
};

const _sred = (x) => pySum(x)[0] / x.length;
const est_n = (n) => Object.prototype.hasOwnProperty.call(KONSTANTY, n);
const max = (x) => Math.max(...x);
const min = (x) => Math.min(...x);

/** Карта индивидуальных значений по базе (числа JS; float-поля в записи — PyFloat). */
function predely_i_mr(baza) {
  if (baza.length < 2) throw new PyError('ValueError', 'для карты нужно хотя бы две точки базы');
  const cl = _sred(baza);
  const mr = [];
  for (let i = 1; i < baza.length; i++) mr.push(Math.abs(baza[i] - baza[i - 1]));
  const mrs = _sred(mr);
  return D([['karta', 'I-MR'], ['n', 1], ['cl', cl], ['ucl', cl + E2 * mrs], ['lcl', cl - E2 * mrs], ['sigma', mrs / D2_MR],
    ['sigma_tochki', mrs / D2_MR], ['r_sred', mrs], ['r_ucl', D4_MR * mrs], ['r_lcl', 0.0], ['tochek', baza.length]]);
}

/** Пределы карты X̄-R по средней средних и среднему размаху подгрупп размера n. */
function predely_xr(xbarbar, rbar, n) {
  if (!est_n(n)) throw new PyError('ValueError', 'размер подгруппы — от 2 до 10');
  const [a2, d3, d4, d2] = KONSTANTY[n];
  return D([['karta', 'X̄-R'], ['n', n], ['cl', xbarbar], ['ucl', xbarbar + a2 * rbar], ['lcl', xbarbar - a2 * rbar],
    ['sigma', rbar / d2], ['sigma_tochki', a2 * rbar / 3.0], ['r_sred', rbar], ['r_ucl', d4 * rbar], ['r_lcl', d3 * rbar]]);
}

/** Подряд идущие подгруппы по n; неполный хвост отбрасывается. */
function podgruppy(x, n) {
  const out = [];
  for (let i = 0; i < x.length - n + 1; i += n) out.push(x.slice(i, i + n));
  return out;
}

function predely_xr_po_baze(baza, n) {
  const gr = podgruppy(baza, n);
  if (gr.length < 2) throw new PyError('ValueError', 'для карты X̄-R нужно хотя бы две подгруппы базы');
  const p = predely_xr(_sred(gr.map(_sred)), _sred(gr.map((x) => max(x) - min(x))), n);
  o.pset(p, 'tochek', gr.length);
  return p;
}

/** Ряд размахов: скользящие при n = 1, размахи подгрупп при n ≥ 2. */
function razmahi(x, n) {
  if (n === 1) {
    const out = [];
    for (let i = 1; i < x.length; i++) out.push(Math.abs(x[i] - x[i - 1]));
    return out;
  }
  return podgruppy(x, n).map((x2) => max(x2) - min(x2));
}

/** Ряд точек карты: сами значения при n = 1, средние подгрупп при n ≥ 2. */
const tochki = (x, n) => (n === 1 ? x.slice() : podgruppy(x, n).map(_sred));

const _storona = (v, cl) => (v > cl ? 1 : v < cl ? -1 : 0);

/** {правило: [номера точек (с 1)]} для правил 1, 2, 3, 5, 6. */
function nelson(ryad, cl, sigma, ucl = null, lcl = null) {
  const out = D(PRAVILA.map((k) => [String(k), []]));
  if (sigma <= 0) return out;
  const z = ryad.map((v) => (v - cl) / sigma);
  for (let i = 0; i < z.length; i++) {
    const zi = z[i];
    const za = ucl !== null ? ryad[i] > ucl || ryad[i] < lcl : Math.abs(zi) > 3;
    if (za) out[1].push(i + 1);
    if (i >= 8) {
      const s = ryad.slice(i - 8, i + 1).map((v) => _storona(v, cl));
      if (s[0] !== 0 && s.every((t) => t === s[0])) out[2].push(i + 1);
    }
    if (i >= 5) {
      const okno = ryad.slice(i - 5, i + 1);
      let rost = true, pad = true;
      for (let j = 0; j < 5; j++) {
        if (!(okno[j] < okno[j + 1])) rost = false;
        if (!(okno[j] > okno[j + 1])) pad = false;
      }
      if (rost || pad) out[3].push(i + 1);
    }
    if (i >= 2) {
      const okno = z.slice(i - 2, i + 1);
      if (okno.filter((t) => t > 2).length >= 2 || okno.filter((t) => t < -2).length >= 2) out[5].push(i + 1);
    }
    if (i >= 4) {
      const okno = z.slice(i - 4, i + 1);
      if (okno.filter((t) => t > 1).length >= 4 || okno.filter((t) => t < -1).length >= 4) out[6].push(i + 1);
    }
  }
  return out;
}

/** Номера точек (с 1) за пределами — правило 1 для карты размахов. */
function za_predelami(ryad, ucl, lcl) {
  const out = [];
  ryad.forEach((v, i) => { if (v > ucl || (lcl > 0 && v < lcl)) out.push(i + 1); });
  return out;
}

const FLOAT_POLYA = ['cl', 'ucl', 'lcl', 'sigma', 'sigma_tochki', 'r_sred', 'r_ucl', 'r_lcl', 'sred_issl', 'sdvig', 'sdvig_sigm',
  'naibolshee', 'naibolshee_sigm'];

/** Полный расчёт: пределы по базе, правила на исследуемом прогоне, размахи — правило 1. Числа — JS; в записи — fl. */
function karta(baza, issl, n = 1) {
  const tochek_bazy = n === 1 ? baza.length : podgruppy(baza, n).length;
  if (tochek_bazy < MIN_BAZA) {
    return D([['ne_zapushchena', pct('в базе %d точек карты, нужно не меньше %d', [tochek_bazy, MIN_BAZA])]]);
  }
  const p = n === 1 ? predely_i_mr(baza) : predely_xr_po_baze(baza, n);
  if (p.sigma_tochki <= 0) {
    return D([['ne_zapushchena', 'у базы нет разброса — все её точки одинаковы, пределы карты сжались в одну линию; '
      + 'по такой базе правила не судят: сработали они или нет, сказать нельзя (это не '
      + '«правила не сработали»). Нужна база с живым разбросом — другие партии или больше '
      + 'знаков в выгрузке']]);
  }
  const ryad = tochki(issl, n);
  if (!ryad.length) return D([['ne_zapushchena', 'в исследуемых партиях нет точек карты']]);
  const set = (k, v) => o.pset(p, k, v);
  set('predvaritelnye', tochek_bazy < POLNAYA_BAZA);
  set('nelson', nelson(ryad, p.cl, p.sigma_tochki, p.ucl, p.lcl));
  set('razmahi_za_predelom', za_predelami(razmahi(issl, n), p.r_ucl, p.r_lcl));
  set('ryad', ryad);
  set('tochek_issl', ryad.length);
  set('otbrosheno', n > 1 ? baza.length % n + issl.length % n : 0);
  set('sred_issl', _sred(ryad));
  set('sdvig', p.sred_issl - p.cl);
  set('sdvig_sigm', p.sigma_tochki > 0 ? p.sdvig / p.sigma_tochki : null);
  const otkl = maxKey(ryad, (v) => Math.abs(v - p.cl));
  set('naibolshee', otkl);
  set('naibolshee_sigm', p.sigma_tochki > 0 ? (otkl - p.cl) / p.sigma_tochki : null);
  return p;
}

/** Запись карты: float-поля — PyFloat, ряд — PyFloat (для записи JSON и str()). */
function v_zapis(p) {
  const out = D([]);
  for (const k of o.keys(p)) {
    let v = p[k];
    if (FLOAT_POLYA.includes(k)) v = fl(v);
    else if (k === 'ryad') v = v.map(fl);
    o.pset(out, k, v);
  }
  return out;
}

/** Сколько знаков после запятой печатать пределы: на один больше, чем в исходных данных, от 3 до 6. */
function znakov(...chisla) {
  let z = 0;
  for (const c of chisla) {
    const t = floatRepr(o.N(c));
    if (!t.includes('e') && t.includes('.')) z = Math.max(z, o._sovm.str.rstrip(t.split('.')[1], '0').length);
  }
  return Math.max(3, Math.min(z + 1, 6));
}

const okruglit = (x, z) => Math.floor(x * 10 ** z + 0.5) / 10 ** z;

module.exports = { KONSTANTY, E2, D4_MR, D2_MR, MIN_BAZA, POLNAYA_BAZA, PRAVILA, OPISANIE, _sred, predely_i_mr, predely_xr,
  podgruppy, predely_xr_po_baze, razmahi, tochki, _storona, nelson, za_predelami, karta, v_zapis, znakov, okruglit };
