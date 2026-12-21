'use strict';
// Поиск повтора при записи акта на JS — перенос recurrence.py (эталон — он, рядом): четыре поиска (деталь,
// характеристика, операция или станок, поставщик или партия) и четыре исхода.
const path = require('path');
const o = require(path.join(__dirname, 'obshchee.cjs'));
const tablica = require(path.join(__dirname, 'tablica.cjs'));

const { pyStr, str, dt } = o._sovm;
const { D, T, g, I, pct, pset, sorted, unikalnye } = o;

const _n = (s) => tablica.norm(pyStr(T(s) ? s : '')).split(' ').join('');

function _data(s) {
  s = str.strip(s || '');
  if (!s) return null;
  let v;
  try {
    v = tablica.vremya_yacheyki(s);
  } catch (e) {
    return null;
  }
  return v ? v.date() : null;
}

const POLYA = ['akt', 'vremya', 'detal', 'harakteristika', 'operaciya', 'stanok', 'postavshchik', 'partiya', 'vosmd',
  'vosmd_zakryt', 'detal_zakaza', 'data_zakaza', 'zakaz'];

/** Строки библиотеки прежних актов → единый вид. → [строки | None, почему]. */
function iz_tablicy(t) {
  const k = D(POLYA.map((x) => [x, t.kolonka(x)]));
  if (!k.akt) return [null, pct('в библиотеке «%s» нет столбца с номером акта (акт, номер акта)', [t.put])];
  const out = [];
  t.stroki.forEach((s, i) => {
    const gg = D(POLYA.map((x) => [x, k[x] ? g(s, k[x], '') : '']));
    pset(gg, 'istochnik', pct('%s, строка %d', [t.put, i + 2]));
    out.push(gg);
  });
  return [out, ''];
}

/** Акты, записанные модулем раньше, — тоже библиотека. */
function iz_aktov(akty) {
  const out = [];
  for (const a of akty) {
    const harakt = (g(a, 'measurements') || []).map((m) => g(m, 'characteristic'));
    const rc = g(a, 'requirement_cited') || {};
    if (T(g(rc, 'characteristic'))) harakt.push(rc.characteristic);
    out.push(D([['akt', g(a, 'ncr_ref')], ['vremya', o.srez(g(a, 'found_at') || '', 0, 10)],
      ['detal', g(a, 'part_number')], ['harakteristika', harakt.length ? harakt[0] : ''],
      ['operaciya', g(a, 'operation') || ''], ['stanok', g(a, 'machine') || ''],
      ['postavshchik', g(a, 'supplier') || ''], ['partiya', g(a, 'lot_number') || ''],
      ['vosmd', g(a, 'capa_ref') || ''], ['vosmd_zakryt', g(a, 'capa_closed_at') || ''],
      ['detal_zakaza', ''], ['data_zakaza', ''], ['zakaz', g(a, 'production_wo') || ''],
      ['istochnik', pct('акт набора %s', [g(a, 'ncr_ref')])]]));
  }
  return out;
}

/** akt — запись акта; biblioteka — строки iz_tablicy/iz_aktov. → поля акта о повторе. */
function iskat(akt, biblioteka, est_biblioteka) {
  const izm = (g(akt, 'measurements') || []).filter((m) => T(g(m, 'characteristic')));
  const harakt = new Set(izm.map((m) => _n(m.characteristic)));
  const rc = g(akt, 'requirement_cited') || {};
  if (T(g(rc, 'characteristic'))) harakt.add(_n(rc.characteristic));
  const detal = _n(g(akt, 'part_number'));
  const oper = _n(g(akt, 'operation'));
  const stanok = _n(g(akt, 'machine'));
  const post = _n(g(akt, 'supplier'));
  const partiya = _n(g(akt, 'lot_number'));
  const nayden = dt.PyDate.fromisoformat(o.srez(I(akt, 'found_at'), 0, 10));
  const har_sl = sorted(unikalnye(izm.map((m) => m.characteristic))).join(', ') || g(rc, 'characteristic');
  const zapros = [['деталь', g(akt, 'part_number')], ['характеристика', har_sl], ['операция', g(akt, 'operation')],
    ['станок', g(akt, 'machine')], ['поставщик', g(akt, 'supplier')], ['партия', g(akt, 'lot_number')]]
    .filter(([, v]) => T(v)).map(([k, v]) => pct('%s %s', [k, v])).join('; ') || 'признаков для поиска нет';
  if (!est_biblioteka) {
    return D([['recurrence', 'no_searchable_history'], ['prior_ncrs_found', 0], ['related_records', []],
      ['unreliable_records', []], ['history_query', zapros + ' — библиотеки прежних актов нет']]);
  }
  const svyazannye = [], nenadezhnye = [];
  for (const gg of biblioteka) {
    if (_n(gg.akt) === _n(I(akt, 'ncr_ref'))) continue;
    const chto = [];
    if (detal && _n(gg.detal) === detal) chto.push('та же деталь');
    if (harakt.size && harakt.has(_n(gg.harakteristika))) chto.push('та же характеристика');
    if ((oper && _n(gg.operaciya) === oper) || (stanok && _n(gg.stanok) === stanok)) chto.push('та же операция или станок');
    if ((post && _n(gg.postavshchik) === post) || (partiya && _n(gg.partiya) === partiya)) {
      chto.push('тот же поставщик или партия');
    }
    if (!chto.length) continue;
    const d = _data(gg.vremya);
    const zapis = D([['ref', gg.akt], ['date', d ? d.isoformat() : null], ['what_matched', chto.join(', ')],
      ['capa_ref', gg.vosmd || null], ['capa_closed_at', gg.vosmd_zakryt || null], ['source_ref', gg.istochnik],
      ['reliable', true], ['fix_held', null]]);
    let prichina = '';
    if (T(gg.detal_zakaza) && _n(gg.detal_zakaza) !== _n(gg.detal)) {
      prichina = pct('деталь акта «%s» не совпадает с деталью заказа «%s»', [gg.detal, gg.detal_zakaza]);
    }
    const dz = _data(gg.data_zakaza);
    if (d && dz && +d < +dz) prichina = pct('акт от %s раньше заказа от %s', [d.isoformat(), dz.isoformat()]);
    if (prichina) {
      zapis.reliable = false;
      pset(zapis, 'unreliable_reason', prichina + '; решит сверка заказа в 1С');
      nenadezhnye.push(zapis);
      continue;
    }
    if (d && +d > +nayden) continue;
    svyazannye.push(zapis);
  }
  if (!svyazannye.length) {
    return D([['recurrence', 'first_occurrence'], ['prior_ncrs_found', 0], ['related_records', []],
      ['unreliable_records', nenadezhnye], ['history_query', zapros]]);
  }
  const s_8d = svyazannye.filter((z) => T(z.capa_ref));
  if (!s_8d.length) {
    return D([['recurrence', 'no_searchable_history'], ['prior_ncrs_found', svyazannye.length],
      ['related_records', svyazannye], ['unreliable_records', nenadezhnye], ['history_query', zapros]]);
  }
  let ishod = 'recurrence_prior_capa_held';
  for (const z of s_8d) {
    const ta_zhe = z.what_matched.includes('та же характеристика') && (
      z.what_matched.includes('та же деталь') || z.what_matched.includes('та же операция или станок'));
    z.fix_held = !ta_zhe;
    if (ta_zhe) ishod = 'recurrence_prior_capa_failed';
  }
  return D([['recurrence', ishod], ['prior_ncrs_found', svyazannye.length], ['related_records', svyazannye],
    ['unreliable_records', nenadezhnye], ['history_query', zapros]]);
}

const SLOVA = {
  first_occurrence: 'впервые: поиск по библиотеке прежних актов совпадений не дал',
  recurrence_prior_capa_held: 'было раньше, прежняя мера удержалась — это новое несоответствие',
  recurrence_prior_capa_failed: 'ПОВТОР ПОСЛЕ 8D: прежняя мера не удержалась или не была внедрена',
  no_searchable_history: 'история не найдена для поиска — это не «впервые»',
};

module.exports = { _n, _data, iz_tablicy, iz_aktov, iskat, SLOVA };
void str;
