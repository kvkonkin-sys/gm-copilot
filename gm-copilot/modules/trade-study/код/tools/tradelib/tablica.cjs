'use strict';
// trade.py, строки 809–995 на JS: таблица сравнения (каждое число — через Chisla, их сверяет check), отпечаток входа
// и свежий расчёт. Эталон — trade.py; функции — те же, с теми же именами, в общем объекте M.
const crypto = require('crypto');
const o = require('./obshchee.cjs');

const { PyFloat, pyRound, json } = o._sovm;
const { M, N, D, g, pct, fl } = o;

// ---------------------------------------------------------------- таблица сравнения

/** Каждое число таблицы проходит здесь и попадает в список чисел расчёта — его сверяет check. Вызов f(x, d) — как
 *  Chisla.__call__ у Python, f.vhod(x) — значение входа. */
function Chisla() {
  const f = (x, d = 2) => {
    f.vse.push(pyRound(M.RZ.pyFloat(x), 6));
    return M.ch(x, d);
  };
  f.vse = [];
  f.vhod = (x) => {
    f.vse.push(pyRound(M.RZ.pyFloat(x), 6));
    return M.ch_vhod(x);
  };
  return f;
}

function _imya(V, i) {
  const v = V.find((x) => x.variant_id === i);
  if (v === undefined) throw new o._sovm.PyError('StopIteration', '');
  return v.name && v.name !== i ? pct('%s (%s)', [v.name, i]) : i;
}

const capitalize = (s) => M._capitalize(s);

function tablica(Mx, kriterii, trebovaniya, V, R, f) {
  const vi = (i) => _imya(V, i);
  const bazy = [['документ', 'из документов'], ['расчёт', 'расчётом'], ['суждение', 'оценки людей']]
    .filter(([k]) => o.T(R.bazy[k])).map(([k, slovo]) => pct('%s — %s', [slovo, f(R.bazy[k], 0)]));
  const s = [pct('# Сравнение вариантов: %s (%s)', [Mx.topic || 'без темы', Mx.study_ref]), '',
    'Черновик для человека: решает и подписывает он. Таблицу собрала программа, числа — из расчёта.', '',
    pct('Площадка: %s.', [Mx.site || 'не указана']),
    pct('Нормировка: %s; шкала a…b: больше лучше — s / b, меньше лучше — (a + b − s) / b. Лучшее — среди вариантов '
      + 'в ранге.', [Mx.normalization === M.OTNOSHENIE ? 'отношение к лучшему (больше лучше — значение / лучшее, меньше '
      + 'лучше — лучшее / значение)' : 'мин-макс: (значение − худшее) / (лучшее − худшее)']),
    pct('Откуда оценки в ранге: %s.', [bazy.join(', ') || 'оценок нет'])];
  if (R.vse_suzhdenie) s.push(pct('Все оценки — оценки людей: сравнение %s, а не на измерениях.', [M.F_LYUDI]));
  s.push('', '## Критерии', '', '| Критерий | Вес, % | Что лучше | Единица | Нормировка | Точность |', '|---|---|---|---|---|---|');
  for (const k of kriterii) {
    const ves = f.vhod(k.weight);
    const ed = k.unit + (k.scale ? pct(' (шкала %s…%s)', [f.vhod(k.scale[0]), f.vhod(k.scale[1])]) : '');
    const toch = k.precision !== null ? f.vhod(k.precision) : (k.scale ? '1 балл' : 'не указана');
    s.push(pct('| %s | %s | %s | %s | %s | %s |', [k.name, ves, k.direction, ed, g(k, 'method', '—'), toch]));
  }
  if (trebovaniya.length) {
    s.push('', '## Обязательные требования', '');
    for (const t of trebovaniya) {
      s.push(pct('- %s: %s %s %s %s', [t.name, t.property, M.ZNAK_TEKST[t.op],
        typeof t.threshold === 'number' ? f.vhod(t.threshold) : t.threshold, t.unit]));
    }
  }
  s.push('', '## Ранг', '');
  if (R.ids.length) {
    s.push('В клетке: значение → нормированное → вклад (нормированное × вес). Итог — сумма вкладов, из 100.');
    s.push('');
    s.push('| Ранг | Вариант | ' + kriterii.map((k) => k.name).join(' | ') + ' | Итог |');
    s.push('|---|---|' + '---|'.repeat(kriterii.length) + '---|');
    for (const i of R.poryadok) {
      const v = V.find((x) => x.variant_id === i);
      const kl = [];
      for (const k of kriterii) {
        const z = v.properties[k.property].z, n = R.N[i][k.property];
        const a = f.vhod(z), b = f(n, 4), c = f(n * k.weight, 2);
        kl.push(pct('%s → %s → %s', [a, b, c]));
      }
      const r = f(R.rang[i], 0);
      s.push(pct('| %s | %s | %s | %s |', [r, vi(i), kl.join(' | '), f(R.itog[i], 2)]));
    }
  } else s.push('Ранга нет: ни один вариант не прошёл в него (причины ниже).');
  s.push('', '## Итог расчёта', '');
  const vd = R.verdikt;
  if (vd === 'победитель') {
    const p = R.poryadok[0], d = R.poryadok[1];
    const vp = vi(p), ip = f(R.itog[p]), vdd = vi(d), id = f(R.itog[d]);
    s.push(pct('Первый по расчёту: %s, итог %s. Второй: %s, итог %s. Отрыв %s больше полосы шума %s.',
      [vp, ip, vdd, id, f(R.otryv), f(R.polosa)]));
  } else if (vd === 'шум') {
    const kto = R.pervye.map(vi).join(', ');
    s.push(pct('%s: варианты %s расходятся меньше полосы шума %s (отрыв первого от второго %s) — это неразличимый '
      + 'результат.', [capitalize(M.F_NET_POBEDITELYA), kto, f(R.polosa), f(R.otryv)]));
  } else if (vd === 'ничья') {
    s.push(pct('%s: ничья — у %s одинаковый итог %s.', [capitalize(M.F_NET_POBEDITELYA), R.pervye.map(vi).join(', '),
      f(R.itog[R.pervye[0]])]));
  } else if (vd === 'один') s.push(pct('В ранге один вариант — %s, сравнивать его не с чем.', [vi(R.ids[0])]));
  if (R.bez_tochnosti.length && R.ids.length) {
    s.push(pct('Точность не указана у критериев: %s — полоса шума %s посчитана без них и может быть шире.',
      [R.bez_tochnosti.join(', '), f(R.polosa)]));
  }
  s.push('', '## Не в ранге', '');
  let pusto = true;
  for (const d of R.diskv) {
    pusto = false;
    const vid = vi(d.id);
    s.push(pct('- %s — дисквалифицирован, не проходит обязательное требование: %s.', [vid, d.violated.map((n) =>
      pct('%s — у него %s %s', [n.name, typeof n.value === 'number' ? f.vhod(n.value) : n.value, n.unit])).join('; ')]));
  }
  for (const d of R.ne_ustan) {
    pusto = false;
    s.push(pct('- %s — соответствие не установлено: нет значения для требований %s.', [vi(d.id),
      d.requirements.map((t) => pct('«%s»', [t])).join(', ')]));
  }
  for (const d of R.nepolnye) {
    pusto = false;
    s.push(pct('- %s — нет значения: %s. Пустое не считаем нулём, поэтому вариант вне ранга.', [vi(d.id),
      d.gaps.map((x) => pct('«%s»', [x])).join(', ')]));
  }
  for (const d of R.neocenen) {
    pusto = false;
    s.push(pct('- %s — %s: %s.', [vi(d.id), d.status, d.why]));
  }
  if (pusto) s.push('Все варианты в ранге.');
  tablica_chuvstv(s, R, f, V, kriterii);
  return s.join('\n') + '\n';
}

/** Разделы «Чувствительность», «Ни при каких весах», «Источники оценок» таблицы (продолжение tablica). */
function tablica_chuvstv(s, R, f, V, kriterii) {
  s.push('', '## Чувствительность', '');
  if (!R.chuvstv.length) {
    s.push(pct('Не считается: %s.', [R.ids.length < 2 ? 'в ранге меньше двух вариантов — сравнивать не с чем'
      : 'критерий один — менять нечего']));
  } else {
    s.push('Вес одного критерия меняется от 0 до 100, остальные делят остаток в прежних пропорциях. Перелом — вес, при '
      + 'котором меняется первый.');
    s.push('');
    s.push('| Критерий | Вес сейчас | Сейчас первый | Перелом вниз → первый | Перелом вверх → первый | До перелома, п. п. |');
    s.push('|---|---|---|---|---|---|');
    for (const c of R.chuvstv) {
      const pf = (p) => (p ? pct('%s → %s', [f(p.t, 1), p.kto.join(', ')]) : 'нет');
      const ves = f.vhod(c.weight), seychas = c.now.join(', '), vniz = pf(c.down), vverh = pf(c.up);
      s.push(pct('| %s | %s | %s | %s | %s | %s |', [c.name, ves, seychas, vniz, vverh,
        c.distance !== null ? f(c.distance, 1) : 'перелома нет']));
    }
    s.push('');
    s.push('Кто первый при каком весе:');
    for (const c of R.chuvstv) {
      s.push(pct('- %s: %s.', [c.name, c.regimes.map((r) => {
        const ot = f(r.ot, 1);
        return pct('%s–%s — %s', [ot, f(r.do, 1), r.kto.join(', ')]);
      }).join('; ')]));
    }
    s.push('');
    const r = R.reshayushchiy;
    if (r === null) {
      s.push(pct('Первый %s ни при каком весе одного критерия от 0 до 100: решение устойчиво.', [M.F_USTOYCHIVO]));
    } else {
      const dist = f(r.distance, 1);
      s.push(pct('Решение держится на критерии «%s»: перелом в %s п. п. от текущего веса %s.', [r.name, dist, f.vhod(r.weight)]));
      if (R.hrupko) s.push(pct('Решение хрупкое: перелом ближе %s п. п. — веса в этих пределах спорны.', [f.vhod(M.HRUPKO)]));
      else {
        s.push(pct('Перелом дальше %s п. п. от текущих весов: в правдоподобных пределах первый не меняется.',
          [f.vhod(M.HRUPKO)]));
      }
    }
  }
  s.push('', '## Ни при каких весах', '');
  const st = R.setka;
  if (!o.T(st)) s.push('Не считается: в ранге меньше двух вариантов.');
  else {
    const shag = f(st.shag, 0), tochek = f(st.tochek, 0);
    s.push(pct('Сетка весов: шаг %s п. п., точек — %s (все сочетания весов с суммой 100%s).', [shag, tochek,
      g(st, 'tekushchie_vne_shaga') ? ' и текущие веса' : '']));
    s.push(pct('Доля точек, где вариант первый или делит первое: %s.', [R.ids.map((i) =>
      pct('%s — %s %%', [i, f(100.0 * st.pobedy[i] / st.tochek, 1)])).join(', ')]));
    if (st.nikogda.length) {
      s.push(pct('Не выигрывает ни при каких весах сетки: %s — это не близкая альтернатива, его можно не рассматривать '
        + 'дальше.', [st.nikogda.map((i) => _imya(V, i)).join(', ')]));
    } else s.push('Каждый вариант ранга первый хотя бы при каких-то весах.');
  }
  s.push('', '## Источники оценок', '');
  for (const v of V) {
    if (!R.ids.includes(v.variant_id)) continue;
    for (const k of kriterii) {
      const pr = v.properties[k.property];
      s.push(pct('- %s, %s: %s (%s)', [v.variant_id, k.name, pr.source, pr.basis]));
    }
  }
}

// ---------------------------------------------------------------- отпечаток входа

/** float Python для записи: число JS → PyFloat; строка, None — как есть. */
const flZ = (x) => (typeof x === 'number' ? new PyFloat(x) : x);

function otpechatok(Mx, kriterii, trebovaniya, V) {
  const d = D([['m', Mx],
    ['k', kriterii.map((k) => D([['property', k.property], ['name', k.name], ['weight', flZ(k.weight)],
      ['direction', k.direction], ['unit', k.unit], ['kind', k.kind], ['scale', k.scale ? k.scale.map(flZ) : null],
      ['precision', flZ(k.precision)]]))],
    ['t', trebovaniya.map((t) => D(o.items(t).map(([kk, x]) => [kk, flZ(x)])))],
    ['v', V.map((v) => D([['id', v.variant_id], ['name', v.name], ['status', v.status], ['detail', v.status_detail],
      ['p', D(o.sorted(o.items(v.properties), (x) => x[0]).map(([sv, pr]) =>
        [sv, [flZ(g(pr, 'z')), pr.uom, g(pr, 'source')]]))]]))],
    ['ver', M.VERSIYA]]);
  const t = json.dumps(d, { ensureAscii: false, sortKeys: true, default: (x) => o.strPy(x) });
  return crypto.createHash('sha256').update(Buffer.from(t, 'utf8')).digest('hex');
}

function _svezhiy_raschet(ref) {
  const [P, Mx, K, Tr, V] = M.zagruzit(ref);
  const pr = o._sovm.ospath.join(P, M.RASCHET);
  if (!o._sovm.ospath.isfile(pr)) throw new M.Otkaz(10, 'NOSCORE', pct('ТВОЯ РАБОТА: расчёта ещё нет — сначала `score %s`.', [ref]));
  const R = M._zapis_programmy(pr, (d) => ['fingerprint', 'verdict', 'first', 'ranked', 'order', 'rank', 'totals', 'band',
    'disqualified', 'not_established', 'incomplete', 'not_evaluated', 'sensitivity', 'decisive', 'fragile', 'grid',
    'figures', 'variants', 'criteria', 'names', 'input_texts'].every((k) => o.own(d, k)), pct('ТВОЯ РАБОТА: запись '
    + 'расчёта сравнения %s испорчена — похоже, поверх неё записан другой файл. Сам её не правь: выполни `score %s` — '
    + 'программа посчитает заново, затем записка по новой таблице.', [ref, ref]));
  if (!o.ravno(g(R, 'fingerprint'), otpechatok(Mx, K, Tr, V))) {
    throw new M.Otkaz(10, 'STALE', pct('ТВОЯ РАБОТА: матрица или таблица вариантов изменились после расчёта — сначала '
      + '`score %s`, потом записка заново.', [ref]));
  }
  return [P, Mx, K, Tr, V, R];
}

Object.assign(M, { Chisla, _imya, tablica, otpechatok, _svezhiy_raschet, _flZ: flZ, _N: N, _fl: fl });
