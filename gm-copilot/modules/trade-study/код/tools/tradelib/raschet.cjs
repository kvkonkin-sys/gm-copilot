'use strict';
// trade.py, строки 560–807 на JS: расчёт — допуск, нормировка, итоги, ранг, шум, чувствительность к весу, сетка «ни
// при каких весах». Эталон — trade.py; функции — те же, с теми же именами, в общем объекте M.
//
// Числа счёта — числа JS (float Python); сумма — sum() Python 3.12+ (sumF, с компенсацией), поэтому итоги совпадают
// до бита. Словари с кодами вариантов — с порядком вставки (D, pset): код «1» объект JS иначе поставил бы вперёд.
const o = require('./obshchee.cjs');

const { PyError, pyRound } = o._sovm;
const { M, D, pset, pct, sumF } = o;

/** str(x) Python для значения клетки: float — repr, как у Python, строка — как есть. */
const strZ = (x) => (typeof x === 'number' ? o._sovm.floatRepr(x) : o.strPy(x));

function _vypolneno(z, op, porog) {
  if (typeof porog === 'string' || typeof z === 'string') {
    const a = o._sovm.str.lower(o._sovm.str.strip(strZ(z))), b = o._sovm.str.lower(o._sovm.str.strip(strZ(porog)));
    return op === '=' ? a === b : a !== b;
  }
  const EPS = M.EPS;
  const pravila = { '<=': () => z <= porog + EPS, '<': () => z < porog - EPS, '>=': () => z >= porog - EPS,
    '>': () => z > porog + EPS, '=': () => Math.abs(z - porog) <= EPS, '!=': () => Math.abs(z - porog) > EPS };
  if (!Object.prototype.hasOwnProperty.call(pravila, op)) throw new PyError('KeyError', o.reprPy(op));
  return pravila[op]();
}

const delenie = (a, b) => {
  if (b === 0) throw new PyError('ZeroDivisionError', 'float division by zero');
  return a / b;
};

/** max(…) / min(…) Python по числам: первый наибольший (наименьший). */
const maxF = (sp) => sp.reduce((m, x) => (x > m ? x : m));
const minF = (sp) => sp.reduce((m, x) => (x < m ? x : m));

/** Весь счёт: допуск, нормировка, итоги, ранг, шум, чувствительность, сетка. Без файлов — для тестов. */
function poschitat(Mx, kriterii, trebovaniya, V) {
  const neocenen = [], diskv = [], ne_ustan = [], nepolnye = [], rang_v = [];
  for (const v of V) {
    if (v.status !== 'оценён') {
      neocenen.push(D([['id', v.variant_id], ['status', v.status], ['why', v.status_detail]]));
      continue;
    }
    const narush = [], net = [];
    for (const t of trebovaniya) {
      const pr = o.g(v.properties, t.property);
      const z = o.T(pr) ? o.g(pr, 'z') : null;
      if (z === null) net.push(t.name);
      else if (!_vypolneno(z, t.op, t.threshold)) narush.push(D([['name', t.name], ['value', z], ['unit', t.unit]]));
    }
    const probely = kriterii.filter((k) => o.g(o.or(o.g(v.properties, k.property), D([])), 'z') === null)
      .map((k) => k.name);
    if (narush.length) diskv.push(D([['id', v.variant_id], ['violated', narush], ['gaps', probely]]));
    else if (net.length) ne_ustan.push(D([['id', v.variant_id], ['requirements', net], ['gaps', probely]]));
    else if (probely.length) nepolnye.push(D([['id', v.variant_id], ['gaps', probely]]));
    else rang_v.push(v);
  }
  const R = D([['neocenen', neocenen], ['diskv', diskv], ['ne_ustan', ne_ustan], ['nepolnye', nepolnye],
    ['normalization', Mx.normalization], ['criteria', kriterii]]);
  const ids = rang_v.map((v) => v.variant_id);
  pset(R, 'ids', ids);
  if (Mx.normalization === M.MINMAX && rang_v.length > 0 && rang_v.length < 4) {
    throw new M.Otkaz(10, 'MINMAX', pct('СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением:\n«В ранге %d варианта, а нормировка '
      + '«мин-макс» при меньше чем четырёх вариантах превращает любую разницу в 0 против 1 и может перевернуть ранг. '
      + 'Считаем отношением к лучшему?»\n\nОтвет «да» — поставь в матрице normalization «%s» и снова score.',
    [rang_v.length, M.OTNOSHENIE]));
  }
  // нормировка — только по допущенным
  const N = D(ids.map((i) => [i, D([])])), deltas = D([]), bez_tochnosti = [];
  const EPS = M.EPS;
  for (const k of kriterii) {
    const sv = k.property;
    const zn = D(rang_v.map((v) => [v.variant_id, v.properties[sv].z]));
    const zv = o.values(zn);
    if (!zv.length) continue;
    const luchshee = k.direction === M.BOLSHE ? maxF(zv) : minF(zv);
    const hudshee = k.direction === M.BOLSHE ? minF(zv) : maxF(zv);
    pset(k, 'best', luchshee);
    if (k.kind === M.SHKALA) {
      const [a, b] = k.scale;
      pset(k, 'method', k.direction === M.BOLSHE ? pct('s / %s', [M.ch_vhod(b)])
        : pct('(%s + %s − s) / %s', [M.ch_vhod(a), M.ch_vhod(b), M.ch_vhod(b)]));
      for (const [i, z] of o.items(zn)) pset(N[i], sv, k.direction === M.BOLSHE ? delenie(z, b) : delenie(a + b - z, b));
      const p = k.precision !== null ? k.precision : 1.0;
      pset(deltas, sv, delenie(p, b));
    } else if (Mx.normalization === M.MINMAX) {
      pset(k, 'method', '(значение − худшее) / (лучшее − худшее)');
      const razm = Math.abs(luchshee - hudshee);
      for (const [i, z] of o.items(zn)) pset(N[i], sv, razm <= EPS ? 1.0 : Math.abs(z - hudshee) / razm);
      if (k.precision === null) bez_tochnosti.push(k.name);
      else pset(deltas, sv, razm <= EPS ? 0.0 : k.precision / razm);
    } else {
      if (k.direction === M.BOLSHE) {
        pset(k, 'method', 'значение / лучшее');
        if (luchshee <= 0) {
          throw new M.Otkaz(10, 'ZERO', pct('СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением:\n«По критерию «%s» у всех '
            + 'вариантов ноль — отношение к лучшему не считается. Верны ли значения?»', [k.name]));
        }
        for (const [i, z] of o.items(zn)) pset(N[i], sv, z / luchshee);
      } else {
        pset(k, 'method', 'лучшее / значение');
        const nuli = o.items(zn).filter(([, z]) => z <= 0).map(([i]) => i);
        if (nuli.length) {
          throw new M.Otkaz(10, 'ZERO', pct('СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением:\n«По критерию «%s» (меньше '
            + 'лучше) у варианта %s значение 0 — отношение «лучшее / значение» так не считается. Значение верно? Если да '
            + '— задайте этот критерий шкалой с границами.»', [k.name, nuli.join(', ')]));
        }
        for (const [i, z] of o.items(zn)) pset(N[i], sv, luchshee / z);
      }
      if (k.precision === null) bez_tochnosti.push(k.name);
      else pset(deltas, sv, delenie(k.precision, Math.abs(luchshee)));
    }
  }
  const W = D(kriterii.map((k) => [k.property, k.weight]));
  const itog = D(ids.map((i) => [i, sumF(o.keys(W).map((sv) => W[sv] * N[i][sv]))]));
  pset(R, 'N', N);
  pset(R, 'itog', itog);
  const poryadok = o.sorted(ids, (i) => [-itog[i], ids.indexOf(i)]);
  const rang = D([]);
  let mesto = 0;
  poryadok.forEach((i, n) => {
    if (n === 0 || itog[poryadok[n - 1]] - itog[i] > EPS) mesto = n + 1;
    pset(rang, i, mesto);
  });
  pset(R, 'poryadok', poryadok);
  pset(R, 'rang', rang);
  // sum() пустого — int 0 у Python; polosa_float — float ли (для записи расчёта)
  const dv = o.items(deltas);
  pset(R, 'polosa', sumF(dv.map(([sv, d]) => W[sv] * d)));
  Object.defineProperty(R, 'polosa_float', { value: dv.length > 0, enumerable: false, configurable: true, writable: true });
  pset(R, 'bez_tochnosti', bez_tochnosti);
  if (!ids.length) {
    pset(R, 'verdikt', 'пусто');
    pset(R, 'pervye', []);
  } else if (ids.length === 1) {
    pset(R, 'verdikt', 'один');
    pset(R, 'pervye', ids.slice());
  } else {
    pset(R, 'otryv', itog[poryadok[0]] - itog[poryadok[1]]);
    if (R.otryv <= EPS) {
      pset(R, 'verdikt', 'ничья');
      pset(R, 'pervye', poryadok.filter((i) => rang[i] === 1));
    } else if (R.otryv < R.polosa) {
      pset(R, 'verdikt', 'шум');
      pset(R, 'pervye', poryadok.filter((i) => itog[poryadok[0]] - itog[i] < R.polosa));
    } else {
      pset(R, 'verdikt', 'победитель');
      pset(R, 'pervye', [poryadok[0]]);
    }
  }
  // основа оценок — по клеткам ранга
  const bazy = D([['документ', 0], ['расчёт', 0], ['суждение', 0]]);
  for (const v of rang_v) {
    for (const k of kriterii) {
      const b = v.properties[k.property].basis;
      if (!o.own(bazy, b)) throw new PyError('KeyError', o.reprPy(b));
      bazy[b] += 1;
    }
  }
  pset(R, 'bazy', bazy);
  pset(R, 'vse_suzhdenie', ids.length > 0 && bazy['суждение'] === o.values(bazy).reduce((a, b) => a + b, 0));
  pset(R, 'chuvstv', ids.length >= 2 && kriterii.length >= 2 ? chuvstvitelnost(kriterii, N, ids) : []);
  const resh = R.chuvstv.filter((c) => c.distance !== null);
  pset(R, 'reshayushchiy', resh.length ? o.minKey(resh, (c) => c.distance) : null);
  pset(R, 'hrupko', !!R.reshayushchiy && R.reshayushchiy.distance <= M.HRUPKO);
  pset(R, 'setka', ids.length >= 2 ? setka(kriterii, N, ids) : null);
  return R;
}

Object.assign(M, { _vypolneno, poschitat, _strZ: strZ });

/** Итог варианта как функция веса t критерия k: T(t) = t·a + (100 − t)·b; остальные веса — пропорционально. */
function _linii(k, kriterii, N, ids) {
  const sv = k.property;
  const drugie = kriterii.filter((c) => c.property !== sv);
  const S = sumF(drugie.map((c) => c.weight));
  const L = D([]);
  for (const i of ids) {
    const a = N[i][sv];
    let b;
    if (S > M.EPS) b = sumF(drugie.map((c) => c.weight * N[i][c.property])) / S;
    else b = delenie(sumF(drugie.map((c) => N[i][c.property])), drugie.length);  // остальные веса нулевые — поровну
    pset(L, i, [a, b]);
  }
  return L;
}

/** Вес t*, при котором итоги двух вариантов равны: t* = 100·(b_B − b_A) / ((a_A − b_A) − (a_B − b_B)). */
function perelom(La, Lb) {
  const [aA, bA] = La, [aB, bB] = Lb;
  const znam = (aA - bA) - (aB - bB);
  if (Math.abs(znam) <= M.EPS) return null;
  return 100.0 * (bB - bA) / znam;
}

/** Кто первый при весе t — множество кодов (frozenset у Python). */
function _pobediteli(L, t) {
  const Tt = o.items(L).map(([i, [a, b]]) => [i, t * a + (100 - t) * b]);
  const m = maxF(Tt.map((x) => x[1]));
  return new Set(Tt.filter(([, x]) => m - x <= 1e-7).map(([i]) => i));
}

const ravnyMnozhestva = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));
const poIds = (kto, ids) => o.sorted([...kto], (i) => ids.indexOf(i));

function chuvstvitelnost(kriterii, N, ids) {
  const out = [];
  const EPS = M.EPS;
  for (const k of kriterii) {
    const L = _linii(k, kriterii, N, ids);
    const w = k.weight;
    let tochki = [];
    for (let x = 0; x < ids.length; x++) {
      for (let y = x + 1; y < ids.length; y++) {
        const t = perelom(L[ids[x]], L[ids[y]]);
        if (t !== null && EPS < t && t < 100 - EPS) tochki.push(pyRound(t, 9));
      }
    }
    tochki = o.sortedSet(tochki);
    const seychas = _pobediteli(L, w);

    const pervyy_perelom = (vverh) => {
      const kray = vverh ? 100.0 : 0.0;
      const dalshe = vverh ? tochki.filter((p) => p > w + EPS) : tochki.slice().reverse().filter((p) => p < w - EPS);
      const granicy = [w].concat(dalshe, [kray]);
      for (let j = 0; j + 1 < granicy.length; j++) {
        const x = granicy[j], y = granicy[j + 1];
        if (Math.abs(x - y) <= EPS) continue;
        const kto = _pobediteli(L, (x + y) / 2);
        if (!ravnyMnozhestva(kto, seychas)) return D([['t', x], ['kto', poIds(kto, ids)]]);
      }
      return null;
    };

    const vverh = pervyy_perelom(true), vniz = pervyy_perelom(false);
    const rezhimy = [], granicy = [0.0].concat(tochki, [100.0]);
    for (let j = 0; j + 1 < granicy.length; j++) {
      const x = granicy[j], y = granicy[j + 1];
      const kto = poIds(_pobediteli(L, (x + y) / 2), ids);
      const posl = rezhimy[rezhimy.length - 1];
      if (posl && o.ravno(posl.kto, kto)) posl.do = y;
      else rezhimy.push(D([['ot', x], ['do', y], ['kto', kto]]));
    }
    const rasst = [vverh, vniz].filter((p) => p).map((p) => Math.abs(p.t - w));
    out.push(D([['property', k.property], ['name', k.name], ['weight', w], ['up', vverh], ['down', vniz],
      ['regimes', rezhimy], ['distance', rasst.length ? minF(rasst) : null], ['now', poIds(seychas, ids)]]));
  }
  return out;
}

/** math.comb(n, k) — точно (BigInt). */
function comb(n, k) {
  if (k < 0 || k > n) return 0n;
  let r = 1n;
  for (let j = 1n; j <= BigInt(k); j++) r = r * (BigInt(n) - BigInt(k) + j) / j;
  return r;
}

function _shag_setki(m) {
  for (const s of M.SHAGI_SETKI) {
    const n = Math.floor(100 / s);
    if (comb(n + m - 1, m - 1) <= BigInt(M.PREDEL_SETKI)) return s;
  }
  return 100;
}

/** Все разбиения n на m неотрицательных слагаемых. */
function* _kompozicii(n, m) {
  if (m === 1) {
    yield [n];
    return;
  }
  for (let x = 0; x <= n; x++) {
    for (const ost of _kompozicii(n - x, m - 1)) yield [x].concat(ost);
  }
}

/** Сетка весов по симплексу: кто выигрывает (или делит первое) хоть в одной точке; кто — ни в одной. Текущие веса —
 *  тоже точка сетки, даже когда не лежат на её шаге (см. trade.py). */
function setka(kriterii, N, ids) {
  const m = kriterii.length;
  const shag = _shag_setki(m);
  const svs = kriterii.map((k) => k.property);
  const vektory = ids.map((i) => [i, svs.map((sv) => N[i][sv])]);
  const pobedy = D(ids.map((i) => [i, 0]));
  let vsego = 0;
  const tekushchie = kriterii.map((k) => k.weight);
  const vne_shaga = tekushchie.some((w) => Math.abs(w / shag - pyRound(w / shag)) > 1e-9);
  const tochka = (komp, dopusk) => {
    vsego += 1;
    const Tt = vektory.map(([i, vek]) => [i, sumF(komp.map((c, j) => c * vek[j]))]);
    const mx = maxF(Tt.map((x) => x[1]));
    for (const [i, x] of Tt) if (mx - x <= dopusk) pobedy[i] += 1;
  };
  for (const komp of _kompozicii(Math.floor(100 / shag), m)) tochka(komp, 1e-9);
  if (vne_shaga) tochka(tekushchie, 1e-7);
  return D([['shag', shag], ['tochek', vsego], ['pobedy', pobedy], ['tekushchie_vne_shaga', vne_shaga],
    ['nikogda', ids.filter((i) => pobedy[i] === 0)]]);
}

Object.assign(M, { _linii, perelom, _pobediteli, chuvstvitelnost, _shag_setki, _kompozicii, setka, _comb: comb });
