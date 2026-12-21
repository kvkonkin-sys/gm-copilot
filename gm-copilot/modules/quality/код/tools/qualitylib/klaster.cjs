'use strict';
// Группировка отказов против доли выпуска на JS — перенос klaster.py (эталон — он, рядом): точный критерий Фишера
// «группа против остальных». math.comb — целые BigInt, деление целых — с одним округлением к ближайшему, как int / int
// у Python.
const path = require('path');
const o = require(path.join(__dirname, 'obshchee.cjs'));

const { PyError, PyFloat, pct } = Object.assign({}, o._sovm, { pct: o.pct });
const { D, fl } = o;

const MIN_F = 5;
const MIN_F_GRUPPY = 3;
const POROG_P = 0.05;
const KORZINA = 10;

/** math.comb(n, k) */
function comb(n, k) {
  if (k < 0 || k > n) return 0n;
  k = Math.min(k, n - k);
  let r = 1n;
  for (let i = 1; i <= k; i++) r = r * BigInt(n - k + i) / BigInt(i);
  return r;
}

const bity = (x) => x.toString(2).length;

/** a / b для целых ≥ 0 (BigInt) — ближайший float, половина — к чётному, как int.__truediv__. */
function delit(a, b) {
  if (a === 0n) return 0;
  const shift = 55 - (bity(a) - bity(b));
  const num = shift >= 0 ? a << BigInt(shift) : a;
  const den = shift >= 0 ? b : b << BigInt(-shift);
  const q = num / den;
  const ostatok = num % den;
  const extra = bity(q) - 53;
  let mant = q >> BigInt(extra);
  const hvost = q & ((1n << BigInt(extra)) - 1n);
  const pol = 1n << BigInt(extra - 1);
  if (hvost > pol || (hvost === pol && (ostatok !== 0n || (mant & 1n) === 1n))) mant += 1n;
  return Number(mant) * 2 ** (extra - shift);
}

/** Вероятность таблицы с левой верхней клеткой a при заданных итогах (гипергеометрия). */
const _ver = (a, r1, c1, n) => delit(comb(c1, a) * comb(n - c1, r1 - a), comb(n, r1));

/** Таблица [[a, b], [c, d]] → [p двусторонний, p односторонний «больше»]. */
function fisher(a, b, c, d) {
  const r1 = a + b, c1 = a + c, n = a + b + c + d;
  const lo = Math.max(0, r1 + c1 - n), hi = Math.min(r1, c1);
  const p_obs = _ver(a, r1, c1, n);
  let dvu = 0.0, bolshe = 0.0;
  for (let x = lo; x <= hi; x++) {
    const p = _ver(x, r1, c1, n);
    if (p <= p_obs * (1 + 1e-7)) dvu += p;
    if (x >= a) bolshe += p;
  }
  return [Math.min(1.0, dvu), Math.min(1.0, bolshe)];
}

const RX_FLOAT = /^[+-]?(?:\d(?:_?\d)*(?:\.(?:\d(?:_?\d)*)?)?|\.\d(?:_?\d)*)(?:[eE][+-]?\d(?:_?\d)*)?$/;

/** int(float(s)) Python для текста ячейки: не число — None (ValueError), бесконечность — OverflowError. */
function _int_float(s) {
  const t = s.trim();
  let v;
  if (RX_FLOAT.test(t)) v = Number(t.split('_').join(''));
  else if (/^[+-]?(?:inf|infinity)$/i.test(t)) v = t.startsWith('-') ? -Infinity : Infinity;
  else if (/^[+-]?nan$/i.test(t)) return null;
  else return null;
  if (!Number.isFinite(v)) throw new PyError('OverflowError', 'cannot convert float infinity to integer');
  return Math.trunc(v);
}

/** Номер детали после смены инструмента → корзина «1–10», «11–20»… */
function korzina(znach) {
  const k = _int_float(o._sovm.pyStr(znach).split(',').join('.'));
  if (k === null || k < 1) return null;
  const nach = Math.floor((k - 1) / KORZINA) * KORZINA + 1;
  return pct('%d–%d', [nach, nach + KORZINA - 1]);
}

/** stroki — записи; klyuch(stroka) → группа или None; otkaz(stroka) → да/нет. */
function po_priznaku(stroki, klyuch, otkaz) {
  const gruppy = new Map();
  const poryadok = [];
  let NN = 0, F = 0, bez_znacheniya = 0;
  for (const s of stroki) {
    const gr = klyuch(s);
    if (gr === null || gr === undefined || gr === '') {
      bez_znacheniya += 1;
      continue;
    }
    if (!gruppy.has(gr)) {
      gruppy.set(gr, [0, 0]);
      poryadok.push(gr);
    }
    gruppy.get(gr)[1] += 1;
    NN += 1;
    if (otkaz(s)) {
      gruppy.get(gr)[0] += 1;
      F += 1;
    }
  }
  const itog = [];
  for (const gr of poryadok) {
    const [f, n] = gruppy.get(gr);
    const a = f, b = n - f, c = F - f, d = (NN - n) - (F - f);
    const [p2, p1] = NN ? fisher(a, b, c, d) : [1.0, 1.0];
    const podem = n && F && NN ? (f / n) / (F / NN) : null;
    let verdikt;
    if (F < MIN_F || f < MIN_F_GRUPPY) verdikt = 'мало случаев, не закономерность';
    else if (p2 < POROG_P && podem && podem > 1) verdikt = 'скопление';
    else verdikt = 'скопления нет';
    itog.push(D([['gruppa', gr], ['f', f], ['n', n], ['dolya_otkazov', F ? fl(f / F) : null],
      ['dolya_vypuska', NN ? fl(n / NN) : null], ['podem', fl(podem)], ['p', fl(p2)], ['p_bolshe', fl(p1)],
      ['verdikt', verdikt]]));
  }
  return D([['N', NN], ['F', F], ['gruppy', itog], ['bez_znacheniya', bez_znacheniya],
    ['skoplenie', itog.filter((x) => x.verdikt === 'скопление').map((x) => x.gruppa)]]);
}

module.exports = { MIN_F, MIN_F_GRUPPY, POROG_P, KORZINA, comb, delit, _ver, fisher, korzina, po_priznaku };
void PyFloat;
