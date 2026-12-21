'use strict';
// trade.py, строки 1–558 на JS: постоянные, вывод, места и файлы, записи программы, числа, вход — таблица вариантов
// и матрица с проверкой. Эталон — trade.py; функции — те же, с теми же именами, в общем объекте M.
const fs = require('fs');
const path = require('path');
const o = require('./obshchee.cjs');
const Z = require(path.join(__dirname, '..', 'razbor.cjs'));

const { PyError, PyFloat, pyPrint, pyFormat, pyRound, json, re, str, ospath } = o._sovm;
const { M, T, N, g, D, pset, pct, strPy, dlina, srez } = o;

M.RZ = Z;
M.VERSIYA = '0.1';
M.KONTRAKT = '4+ru.1';
M.BAZA = 'База-знаний-продукта';
M.PAPKA_BAZY = ospath.join(M.BAZA, '_Моды', 'trade-study');
M.ZAPASNAYA = '.trade-study';
[M.MATRICA, M.RASCHET, M.TABLICA, M.ZAPISKA] = ['matrica.json', 'расчёт.json', 'таблица.md', 'записка.md'];
[M.VOPROS, M.VYBOR, M.ISTORIYA] = ['вопрос.json', 'выбор.json', 'выборы.jsonl'];
M.EPS = 1e-9;
M.HRUPKO = 10.0;          // п. п.: перелом ближе — решение хрупкое (правдоподобный диапазон весов)
M.PREDEL_SETKI = 200000;  // точек сетки весов; шаг растёт, пока сетка не уложится
M.SHAGI_SETKI = [5, 10, 20, 25, 50];
[M.BOLSHE, M.MENSHE] = ['больше лучше', 'меньше лучше'];
[M.MERA, M.SHKALA] = ['мера', 'шкала'];
[M.OTNOSHENIE, M.MINMAX] = ['отношение', 'мин-макс'];
M.STATUSY = ['оценён', 'не оценён', 'пропущен'];
M.PUSTO = ['', '—', '–', '-', '?', 'н/д', 'нет данных'];
M.ZNAKI = ['<=', '<', '>=', '>', '=', '!='];
M.ZNAK_TEKST = D([['<=', '≤'], ['<', '<'], ['>=', '≥'], ['>', '>'], ['=', '='], ['!=', '≠']]);
M.NE_ISTOCHNIK = ['условно', 'обычно', 'примерно', 'по памяти', 'из головы', 'догадка', 'предположительно',
  'оценка модели', 'на глаз'];
M.DOLZHNOSTI = ['директор', 'руководитель', 'начальник', 'главный', 'заместитель', 'технолог', 'инженер', 'менеджер',
  'я', 'мы', 'пользователь'];
// фразы записки, которые требует код: модель пишет их дословно
M.F_NET_POBEDITELYA = 'победителя по расчёту нет';
M.F_NE_PERVYY = 'не первый по расчёту';
M.F_LYUDI = 'на оценках людей';
M.F_USTOYCHIVO = 'не меняется';
M.F_HRUPKO = 'хрупк';

/** Отказ программы: код, слово, текст для модели. */
class Otkaz extends Error {
  constructor(kod, slovo, tekst) {
    super(tekst);
    this.name = 'Otkaz';
    this.kod = kod; this.slovo = slovo; this.tekst = tekst;
  }
}
M.Otkaz = Otkaz;

// ---------------------------------------------------------------- вывод и места

/** str(OSError) Python — текст ошибки ОС для фразы. */
const strOsErr = (e) => (e instanceof PyError ? e.message : o.strOs(o.osErr(e)));

function _otvet(kod, slovo, tekst) {
  try {
    o.makedirs(M.ZAPASNAYA);
  } catch (e) {
    if (o.jeOs(e)) {
      pyPrint(pct('TS 12 ENV — в рабочую папку нельзя писать: %s', [strOsErr(e)]));
      return 12;
    }
    throw e;
  }
  const p = ospath.join(M.ZAPASNAYA, 'otvet.md');
  fs.writeFileSync(p, str.rstrip(tekst) + '\n');
  pyPrint(pct('TS %d %s %s', [kod, slovo, _put(p)]));
  return kod;
}

/** Папка данных мода imya — одно правило у всех модулей производства (см. trade.py). */
function papka_moda(kb, imya) {
  const v_baze = ospath.join(kb, '_Моды', imya), zapas = '.' + imya;
  if (ospath.isdir(v_baze)) return v_baze;
  if (ospath.isdir(zapas) && o.listdir(zapas).some((n) => n !== 'otvet.md' && !n.endsWith('.tmp'))) return zapas;
  return ospath.isdir(kb) ? v_baze : zapas;
}

const koren = () => papka_moda(M.BAZA, ospath.basename(M.PAPKA_BAZY));

const RX_REF = re.compile(String.raw`[\\/:*?"<>|]|^\.|\.\.`);

function papka(ref, sozdat = false) {
  const r = str.strip(strPy(o.or(ref, '')));
  if (!r || RX_REF.search(r) || dlina(r) > 60) {
    throw new Otkaz(11, 'USAGE', pct('КОМАНДА НЕ ПРОШЛА: номер сравнения «%s» — короткое имя без / \\ : * ? " < > | и без '
      + 'точки в начале, например СР-2026-07.', [r]));
  }
  const p = ospath.join(koren(), r);
  if (sozdat) {
    try {
      o.makedirs(p);
    } catch (e) {
      if (o.jeOs(e)) {
        throw new Otkaz(12, 'ENV', pct('СКАЖИ ЧЕЛОВЕКУ дословно:\n«Папку сравнения нельзя создать: в рабочую папку '
          + 'нельзя писать.»\n\nБольше ничего не делай. (Для разработчика: %s.)', [strOsErr(e)]));
      }
      throw e;
    }
  } else if (!ospath.isdir(p)) {
    throw new Otkaz(10, 'NOSTUDY', pct('ТВОЯ РАБОТА: сравнения «%s» нет (%s). Начни с команды `new %s`.', [r, _put(p), r]));
  }
  return p;
}

const _put = (p) => p.split(path.sep).join('/');

const _seychas = () => o._sovm.dt.PyDateTime.now().astimezone().isoformat('T', 'seconds');

function _zapisat(p, tekst) {
  const tmp = p + '.tmp';
  try {
    fs.writeFileSync(tmp, tekst);
    fs.renameSync(tmp, p);
  } catch (e) {
    throw o.osErr(e);
  }
}

function _json(p) {
  let t;
  try {
    t = o.chitatTekst(p);
    return o.jsonLoads(t);
  } catch (e) {
    if (o.jeOs(e)) {
      throw new Otkaz(12, 'NOFILE', pct('ТВОЯ РАБОТА: файл %s не открывается: %s.', [_put(p), o.strerror(e)]));
    }
    if (e instanceof PyError && ['JSONDecodeError', 'UnicodeDecodeError'].includes(e.pyType)) {
      throw new Otkaz(10, 'BADJSON', pct('ТВОЯ РАБОТА: файл %s — не JSON (%s). Исправь запятые и кавычки и повтори '
        + 'команду.', [_put(p), e.message]));
    }
    throw e;
  }
}

Object.assign(M, { _otvet, papka_moda, koren, papka, _put, _seychas, _zapisat, _json, _strOs: strOsErr });

// Записи, которые пишет и читает сама программа. Файл модели сюда не кладётся (см. trade.py).
M.SVOI_ZAPISI = [M.RASCHET, M.VOPROS, M.VYBOR, M.ISTORIYA, M.TABLICA];

/** Путь ведёт в запись программы — в папке сравнения под папкой данных модуля? */
function svoya_zapis(p) {
  try {
    const r = ospath.normcase(ospath.realpath(p));
    for (let k of [M.PAPKA_BAZY, M.ZAPASNAYA]) {
      k = ospath.normcase(ospath.realpath(k));
      if (r.startsWith(k + path.sep) && M.SVOI_ZAPISI.map((x) => ospath.normcase(x)).includes(ospath.basename(r))) {
        return true;
      }
    }
  } catch (e) {
    if (o.jeOs(e) || (e instanceof PyError && e.pyType === 'ValueError')) return false;
    throw e;
  }
  return false;
}

// ошибки, которые Python ловит в проверке вида записи: KeyError, TypeError, AttributeError, IndexError, ValueError
const PROVERKA = ['KeyError', 'TypeError', 'AttributeError', 'IndexError', 'ValueError'];

/** Запись программы. Не JSON или не того вида — понятный отказ (isporchena — его текст), а не сбой (см. trade.py). */
function _zapis_programmy(p, celaya, isporchena) {
  let d;
  try {
    d = o.jsonLoads(o.chitatTekst(p));
  } catch (e) {
    if (o.jeOs(e)) throw new Otkaz(12, 'NOFILE', pct('ТВОЯ РАБОТА: файл %s не открывается: %s.', [_put(p), o.strerror(e)]));
    if (e instanceof PyError && ['JSONDecodeError', 'UnicodeDecodeError'].includes(e.pyType)) d = null;
    else throw e;
  }
  let ok;
  try {
    ok = o.isDict(d) && T(celaya(d));
  } catch (e) {
    if ((e instanceof PyError && PROVERKA.includes(e.pyType)) || e instanceof TypeError) ok = false;
    else throw e;
  }
  if (!ok) throw new Otkaz(12, 'STATE', isporchena);
  return d;
}

Object.assign(M, { svoya_zapis, _zapis_programmy });

// ---------------------------------------------------------------- числа

/** Число так, как его пишет человек: 1 250 000, 0,8333. */
function ch(x, d = 2) {
  if (typeof x === 'string') throw new PyError('ValueError', "Unknown format code 'f' for object of type 'str'");
  const t = pyFormat(new PyFloat(N(x)), ',.' + d + 'f').split(',').join(' ').split('.').join(',');
  return N(x) < 0 ? t.split('-').join('−') : t;
}

/** Значение входа — без лишних нулей: 4 850 000, 0,35. */
function ch_vhod(x) {
  if (Number.isInteger(Z.pyFloat(x))) return ch(x, 0);
  return str.rstrip(str.rstrip(ch(x, 6), '0'), ',');
}

/** Число из клетки по общему правилу набора (razbor): float, None (пусто) или строка (слово). Спорное число
 *  остаётся строкой: его называет sporno(). */
function chislo(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'boolean') return v ? 'да' : 'нет';
  if (o.jeChislo(v)) return N(v);
  const s = str.strip(strPy(v));
  if (M.PUSTO.includes(str.lower(s))) return null;
  let x;
  try {
    x = Z.chislo(s);
  } catch (e) {
    if (e instanceof Z.Otkaz) return s;
    throw e;
  }
  return x === null ? s : x;
}

/** Строка из chislo — спорное число, а не слово? → причина словами или ''. */
function sporno(z) {
  if (typeof z === 'string' && Z.pohozhe_na_chislo(z)) return Z.chislo_ili_net(z)[1];
  return '';
}

const RX_NAPR = re.compile(String.raw`[\s_-]+`);
function napravlenie(s) {
  const t = RX_NAPR.sub(' ', str.lower(str.strip(strPy(o.or(s, '')))));
  return [M.BOLSHE, M.MENSHE].includes(t) ? t : null;
}

const RX_PROBELY = re.compile(String.raw`\s+`);
const edinica = (s) => str.lower(RX_PROBELY.sub(' ', str.strip(strPy(o.or(s, '')))));

/** str.split(sep, 1) Python */
function delit1(s, sep) {
  const i = s.indexOf(sep);
  return i < 0 ? [s] : [s.slice(0, i), s.slice(i + sep.length)];
}

const RX_OCENKA = re.compile(String.raw`^оценка человека\s*(:|$)`);
const RX_ZAGLAVNAYA = re.compile('[А-ЯЁA-Z]');
const RX_RASCHET = re.compile(String.raw`^расч[её]т\s*(:|$)`);

/** Основа значения по источнику: документ, расчёт, суждение — или текст, почему это не источник. */
function osnova(src) {
  const s = str.strip(strPy(o.or(src, '')));
  if (!s) return [null, 'источника нет'];
  const nizh = str.lower(s);
  for (const slovo of M.NE_ISTOCHNIK) {
    if (nizh.includes(slovo)) return [null, pct('«%s» — не источник', [s])];
  }
  if (RX_OCENKA.match(nizh)) {
    const imya = s.includes(':') ? str.strip(delit1(s, ':')[1]) : '';
    if (!RX_ZAGLAVNAYA.search(imya)) {
      return [null, pct('«%s» — у оценки человека нет имени («оценка человека: Петров И. С.»)', [s])];
    }
    return ['суждение', ''];
  }
  if (RX_RASCHET.match(nizh)) {  // «Расчёт себестоимости.xlsx, лист 1» — документ, а не расчёт
    if (!s.includes(':') || dlina(str.strip(delit1(s, ':')[1])) < 5) {
      return [null, pct('«%s» — у расчёта нет формулы и входов («расчёт: <формула>; <входы>»)', [s])];
    }
    return ['расчёт', ''];
  }
  if (!s.includes(',')) return [null, pct('«%s» — у документа нет места («<файл>, <место>»)', [s])];
  return ['документ', ''];
}

Object.assign(M, { ch, ch_vhod, chislo, sporno, napravlenie, edinica, osnova, _delit1: delit1 });

// ---------------------------------------------------------------- вход: таблица вариантов

const RX_ISTOCHNIK = re.compile(String.raw`^source_ref\s*:\s*(.+)$`);
const RX_SVOYSTVO = re.compile(String.raw`^(.+?)\s*\[(.+)\]$`);
const POLYA_DOGOVORA = ['variant_id', 'name', 'status', 'status_detail', 'source_ref'];

function _csv(p) {
  if (!ospath.isfile(p)) {
    throw new Otkaz(12, 'NOFILE', pct('ТВОЯ РАБОТА: таблица вариантов %s не открывается: файла нет.', [_put(p)]));
  }
  let tab;
  try {
    tab = Z.chitat_csv(p);
  } catch (e) {
    if (e instanceof Z.Otkaz) {
      throw new Otkaz(10, 'ENCODING', pct('СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением:\n«Таблица вариантов не читается '
        + '(%s). Сохраните её в Excel как «CSV UTF-8 (разделитель — запятая)» и скажите, когда готово.»\n\nФайл таблицы '
        + '— %s.', [e.prichina, _put(p)]));
    }
    throw e;
  }
  const stroki = tab.stroki.filter((r) => r.some((c) => T(str.strip(c))));
  if (!stroki.length) {
    throw new Otkaz(10, 'EMPTY', pct('ТВОЯ РАБОТА: таблица вариантов %s пуста. Заполни её по таблице человека.', [_put(p)]));
  }
  const shapka = stroki[0].map((c) => str.strip(c));
  const oshibki = [], svoystva = new Map(), istochniki = new Map();
  shapka.forEach((c, i) => {
    if (POLYA_DOGOVORA.includes(c)) return;
    let m = RX_ISTOCHNIK.match(c);
    if (m) {
      istochniki.set(i, str.strip(m.group(1)));
      return;
    }
    m = RX_SVOYSTVO.match(c);
    if (m) svoystva.set(i, [str.strip(m.group(1)), str.strip(m.group(2))]);
    else if (c) {
      oshibki.push(pct('столбец «%s»: у свойства нет единицы в квадратных скобках («цена [₽ без НДС]»), а если это '
        + 'не свойство — такого поля в договоре нет', [c]));
    }
  });
  for (const nuzhno of ['variant_id', 'status']) {
    if (!shapka.includes(nuzhno)) oshibki.push(pct('нет столбца %s', [nuzhno]));
  }
  const imena_sv = new Set([...svoystva.values()].map((v) => v[0]));
  for (const [i, imya] of istochniki) {
    if (!imena_sv.has(imya)) oshibki.push(pct('столбец «%s»: свойства «%s» в таблице нет', [shapka[i], imya]));
  }
  if (oshibki.length) return [null, oshibki];
  const varianty = [];
  stroki.slice(1).forEach((s0, j) => {
    const n = j + 2;
    const s = s0.concat(Array(Math.max(0, shapka.length - s0.length)).fill(''));
    const pole = (imya) => (shapka.includes(imya) ? str.strip(s[shapka.indexOf(imya)]) : '');
    const v = D([['variant_id', pole('variant_id')], ['name', pole('name')], ['status', pole('status')],
      ['status_detail', pole('status_detail')], ['source_ref', pole('source_ref')], ['properties', D([])],
      ['mesto', pct('строка %d', [n])]]);
    for (const [i, [imya, ed]] of svoystva) {
      const pr = D([['value', s[i]], ['uom', ed]]);
      for (const [jj, k] of istochniki) {
        if (k === imya && T(str.strip(s[jj]))) pset(pr, 'source_ref', str.strip(s[jj]));
      }
      pset(v.properties, imya, pr);
    }
    varianty.push(v);
  });
  return [varianty, []];
}

/** str() значения, которое ни None, ни '' — как `not in (None, '')` у Python. */
const estZnachenie = (x) => x !== null && x !== undefined && !(typeof x === 'string' && x === '');

/** Таблица вариантов → [варианты, ошибки]. Варианты: поля договора, properties: {свойство: {value, uom, source}}. */
function zagruzit_varianty(p, Mx) {
  if (str.lower(p).endsWith('.json')) {
    const d = _json(p);
    const oshibki = [];
    if (!o.isDict(d) || !o.ravno(g(d, 'contract'), 'variant-manifest')) {
      return [null, [pct('%s: поле contract должно быть «variant-manifest»', [_put(p)])]];
    }
    if (!o.ravno(g(d, 'contract_version'), M.KONTRAKT)) {
      return [null, [pct('%s: версия формы записи «%s», программа читает «%s» — перепиши файл по форме',
        [_put(p), g(d, 'contract_version'), M.KONTRAKT])]];
    }
    for (const pole of ['site', 'study_ref']) {
      if (estZnachenie(g(d, pole)) && estZnachenie(o.G(Mx, pole)) && strPy(d[pole]) !== strPy(Mx[pole])) {
        oshibki.push(pct('%s в таблице вариантов («%s») и в матрице («%s») расходятся', [pole, d[pole], Mx[pole]]));
      }
    }
    const varianty = g(d, 'variants');
    if (!Array.isArray(varianty) || !varianty.length) return [null, [pct('%s: нет списка variants', [_put(p)])]];
    const out = [];
    varianty.forEach((v, j) => {
      const n = j + 1;
      if (!o.isDict(v)) {
        oshibki.push(pct('variants[%d] — не объект', [n]));
        return;
      }
      let pr = o.or(g(v, 'properties'), D([]));
      if (!o.isDict(pr)) {
        oshibki.push(pct('variants[%d].properties — не объект', [n]));
        pr = D([]);
      }
      const svoystva = D([]);
      for (const [k, z] of o.items(pr)) {
        if (!o.isDict(z) || !str.strip(strPy(o.or(g(z, 'uom'), '')))) {
          oshibki.push(pct('вариант %s, свойство «%s»: нужен объект с value и uom (единица обязательна)',
            [g(v, 'variant_id'), k]));
          continue;
        }
        pset(svoystva, k, D([['value', g(z, 'value')], ['uom', str.strip(strPy(z.uom))]]));
        if (T(g(z, 'source_ref'))) pset(svoystva[k], 'source_ref', str.strip(strPy(z.source_ref)));
      }
      const pl = (k) => str.strip(strPy(o.or(g(v, k), '')));
      out.push(D([['variant_id', pl('variant_id')], ['name', pl('name')], ['status', pl('status')],
        ['status_detail', pl('status_detail')], ['source_ref', pl('source_ref')], ['properties', svoystva],
        ['mesto', pct('variants[%d]', [n])]]));
    });
    return [oshibki.length ? null : out, oshibki];
  }
  return _csv(p);
}

Object.assign(M, { _csv, zagruzit_varianty });

// ---------------------------------------------------------------- вход: матрица и проверка

/** isinstance(x, (int, float)) and not isinstance(x, bool) */
const jeChislo = (x) => o.jeChislo(x);

/** Матрица и таблица вариантов, проверенные. Вопросы человеку и ошибки для модели — отказом. */
function zagruzit(ref) {
  const P = papka(ref);
  const pm = ospath.join(P, M.MATRICA);
  if (!ospath.isfile(pm)) {
    throw new Otkaz(10, 'NOMATRIX', pct('ТВОЯ РАБОТА: матрицы нет (%s). Команда `new %s` положит заготовку; заполни её по '
      + 'словам и таблице человека.', [_put(pm), ref]));
  }
  const Mx = _json(pm);
  if (!o.isDict(Mx)) throw new Otkaz(10, 'BADJSON', pct('ТВОЯ РАБОТА: %s — должен быть объект JSON.', [_put(pm)]));
  const voprosy = [], oshibki = [];
  if (!str.strip(strPy(o.or(g(Mx, 'study_ref'), '')))) oshibki.push('в матрице нет study_ref — номер сравнения');
  const norm = str.lower(str.strip(strPy(o.or(g(Mx, 'normalization'), M.OTNOSHENIE))));
  if (![M.OTNOSHENIE, M.MINMAX].includes(norm)) {
    oshibki.push(pct('normalization — «%s» или «%s», а не «%s»', [M.OTNOSHENIE, M.MINMAX, norm]));
  }
  const K = g(Mx, 'criteria');
  if (!Array.isArray(K) || !K.length) {
    throw new Otkaz(10, 'NOCRITERIA', pct('ТВОЯ РАБОТА: в матрице %s нет списка criteria. Спроси человека, по каким '
      + 'критериям сравниваем, с весом и направлением.', [_put(pm)]));
  }
  const kriterii = [];
  let summa = 0.0, est_vesa = true;
  K.forEach((k, j) => {
    const n = j + 1;
    if (!o.isDict(k)) {
      oshibki.push(pct('criteria[%d] — не объект', [n]));
      return;
    }
    const sv = str.strip(strPy(o.or(g(k, 'property'), '')));
    const imya = str.strip(strPy(o.or(g(k, 'name'), sv)));
    if (!sv) {
      oshibki.push(pct('criteria[%d]: нет property — имени свойства из таблицы вариантов', [n]));
      return;
    }
    let w = g(k, 'weight');
    if (typeof w === 'string') w = chislo(w);
    if (typeof w === 'boolean' || !jeChislo(w) || !Number.isFinite(N(w))) {
      voprosy.push(pct('Какой вес у критерия «%s»? Веса вместе — 100.', [imya]));
      est_vesa = false;
      w = null;
    } else if (N(w) < 0) {
      voprosy.push(pct('У критерия «%s» вес %s — меньше нуля. Какой вес правильный?', [imya, ch_vhod(w)]));
      est_vesa = false;
    } else summa += N(w);
    const napr = napravlenie(g(k, 'direction'));
    if (!napr) voprosy.push(pct('Критерий «%s»: что лучше — больше или меньше?', [imya]));
    const ed = str.strip(strPy(o.or(g(k, 'unit'), '')));
    if (!ed) voprosy.push(pct('Критерий «%s»: в чём он измеряется (единица)?', [imya]));
    const vid = str.lower(str.strip(strPy(o.or(g(k, 'kind'), M.MERA))));
    let shk = null;
    if (vid === M.SHKALA) {
      const s = g(k, 'scale');
      if (!Array.isArray(s) || s.length !== 2 || !s.every((x) => jeChislo(x)) || !(0 <= N(s[0]) && N(s[0]) < N(s[1]))) {
        oshibki.push(pct('критерий «%s»: у шкалы нужен scale [a, b], 0 ≤ a < b, например [1, 5]', [imya]));
      } else shk = [N(s[0]), N(s[1])];
    } else if (vid !== M.MERA) oshibki.push(pct('критерий «%s»: kind — «%s» или «%s»', [imya, M.MERA, M.SHKALA]));
    let toch = g(k, 'precision');
    if (toch !== null && (typeof toch === 'boolean' || !jeChislo(toch) || N(toch) < 0)) {
      oshibki.push(pct('критерий «%s»: precision — неотрицательное число в единицах критерия или нет поля', [imya]));
      toch = null;
    }
    kriterii.push(D([['property', sv], ['name', imya], ['weight', w === null ? null : N(w)], ['direction', napr],
      ['unit', ed], ['kind', vid], ['scale', shk], ['precision', toch === null ? null : N(toch)]]));
  });
  if (new Set(kriterii.map((k) => k.property)).size !== kriterii.length) {
    oshibki.push('у двух критериев одно свойство — каждое свойство считается один раз');
  }
  if (est_vesa && Math.abs(summa - 100) > 1e-6) {
    voprosy.unshift(pct('Сумма весов — %s, а не 100. Какой вес поправить? Сам я веса не меняю и не пересчитываю.',
      [ch_vhod(pyRound(summa, 6))]));
  }
  let Tr = o.or(g(Mx, 'requirements'), []);
  const trebovaniya = [];
  if (!Array.isArray(Tr)) {
    oshibki.push('requirements — список');
    Tr = [];
  }
  Tr.forEach((t, j) => {
    const n = j + 1;
    if (!o.isDict(t)) {
      oshibki.push(pct('requirements[%d] — не объект', [n]));
      return;
    }
    const sv = str.strip(strPy(o.or(g(t, 'property'), ''))), znak = str.strip(strPy(o.or(g(t, 'op'), '')));
    const porog = chislo(g(t, 'threshold'));
    const imya = str.strip(strPy(o.or(g(t, 'name'), '')))
      || pct('%s %s %s %s', [sv, znak, g(t, 'threshold'), o.or(g(t, 'unit'), '')]);
    if (sporno(porog)) {
      oshibki.push(pct('требование «%s»: порог %s', [imya, sporno(porog)]));
      return;
    }
    if (!sv || !M.ZNAKI.includes(znak) || porog === null) {
      oshibki.push(pct('requirements[%d]: нужны property, op (%s) и threshold', [n, M.ZNAKI.join(' ')]));
      return;
    }
    if (typeof porog === 'string' && !['=', '!='].includes(znak)) {
      oshibki.push(pct('требование «%s»: порог-слово сравнивается только знаком = или !=', [imya]));
      return;
    }
    if (!str.strip(strPy(o.or(g(t, 'unit'), '')))) {
      oshibki.push(pct('требование «%s»: нет unit — единицы порога', [imya]));
      return;
    }
    trebovaniya.push(D([['property', sv], ['op', znak], ['threshold', porog], ['unit', str.strip(strPy(t.unit))],
      ['name', imya]]));
  });
  let pv = str.strip(strPy(o.or(g(Mx, 'variants_file'), '')));
  if (pv) pv = ospath.isabs(pv) || ospath.isfile(pv) ? pv : ospath.join(P, pv);
  else {
    pv = ['варианты.csv', 'варианты.json'].map((f) => ospath.join(P, f)).find((f) => ospath.isfile(f))
      || ospath.join(P, 'варианты.csv');
  }
  if (svoya_zapis(pv)) {
    throw new Otkaz(10, 'OWNFILE', pct('ТВОЯ РАБОТА: таблица вариантов указана как %s — это запись программы, а не '
      + 'таблица человека; её не трогай. Таблицу вариантов положи в варианты.csv папки сравнения (или другой файл — '
      + 'в variants_file матрицы) и снова `score %s`.', [_put(pv), ref]));
  }
  if (!ospath.isfile(pv)) {
    throw new Otkaz(10, 'NOVARIANTS', pct('ТВОЯ РАБОТА: таблицы вариантов нет (%s). Заполни её по таблице человека — '
      + 'форма — в навыке (полная — variant-manifest набора).', [_put(pv)]));
  }
  const [V, osh] = zagruzit_varianty(pv, Mx);
  oshibki.push(...osh);
  if (V !== null) proverit_varianty(V, kriterii, trebovaniya, voprosy, oshibki);
  if (voprosy.length) {
    throw new Otkaz(10, 'ASK', pct('СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением, без своих добавлений:\n«%s»\n\nЕго ответ '
      + 'впиши в матрицу или таблицу вариантов его словами и числами, ничего не подбирай сам. Затем снова `score %s`.',
    [voprosy.join('\n'), ref]));
  }
  if (oshibki.length) {
    throw new Otkaz(10, 'INPUT', pct('ТВОЯ РАБОТА, человека не спрашивай: исправь вход и снова `score %s`. Что не так:\n\n%s'
      + '\n\nЗначения и веса не придумывай: чего нет у человека — спроси его.', [ref, oshibki.map((x) => '- ' + x).join('\n')]));
  }
  const M2 = D([['study_ref', str.strip(strPy(g(Mx, 'study_ref')))], ['site', str.strip(strPy(o.or(g(Mx, 'site'), '')))],
    ['topic', str.strip(strPy(o.or(g(Mx, 'topic'), '')))], ['normalization', norm]]);
  return [P, M2, kriterii, trebovaniya, V, _put(pv)];
}

/** str.capitalize() Python */
const capitalize = (s) => (s ? str.upper(srez(s, 0, 1)) + str.lower(srez(s, 1)) : s);

function proverit_varianty(V, kriterii, trebovaniya, voprosy, oshibki) {
  const vstrechen = new Set();
  for (const v of V) {
    const kto = v.variant_id || v.mesto;
    if (!v.variant_id) oshibki.push(pct('%s: нет variant_id', [v.mesto]));
    else if (vstrechen.has(v.variant_id)) oshibki.push(pct('variant_id «%s» повторяется', [v.variant_id]));
    vstrechen.add(v.variant_id);
    if (!M.STATUSY.includes(v.status)) {
      oshibki.push(pct('вариант %s: status — %s, а не «%s»', [kto, M.STATUSY.join(' / '), v.status]));
    } else if (v.status !== 'оценён' && !v.status_detail) voprosy.push(pct('Вариант %s %s — почему?', [kto, v.status]));
  }
  const nuzhnye = D([]);
  for (const k of kriterii) pset(nuzhnye, k.property, ['критерий', k.name, k.unit]);
  for (const t of trebovaniya) o.setdefault(nuzhnye, t.property, ['требование', t.name, t.unit]);
  for (const [sv, [chto, imya, ed]] of o.items(nuzhnye)) {
    const edinicy = o.sortedSet(V.filter((v) => o.own(v.properties, sv)).map((v) => edinica(v.properties[sv].uom)));
    if (!edinicy.length) oshibki.push(pct('%s «%s»: свойства «%s» нет в таблице вариантов', [chto, imya, sv]));
    else if (edinicy.length > 1) {
      voprosy.push(pct('Свойство «%s» записано в разных единицах (%s). В какой единице сравниваем? Пересчёт сделайте сами '
        + 'или назовите коэффициент с источником.', [sv, edinicy.join(', ')]));
    } else if (ed && !edinicy.includes(edinica(ed))) {
      voprosy.push(pct('%s «%s» задан в «%s», а в таблице вариантов — «%s». Какая единица верная?',
        [capitalize(chto), imya, ed, edinicy[0]]));
    }
  }
  for (const v of V) {
    if (v.status !== 'оценён') continue;
    for (const [sv, pr] of o.items(v.properties)) {
      let z = chislo(g(pr, 'value'));
      if (sporno(z)) {
        oshibki.push(pct('вариант %s, «%s»: %s', [v.variant_id, sv, sporno(z)]));
        z = null;
      }
      pset(pr, 'z', z);
      if (z === null) continue;
      const src = o.or(g(pr, 'source_ref'), v.source_ref);
      const [osn, pochemu] = osnova(src);
      if (!osn) {
        voprosy.push(pct('Вариант %s, «%s» = %s: откуда это значение — файл и место или ваша оценка с именем? (%s)',
          [v.variant_id, sv, g(pr, 'value'), pochemu]));
      }
      pset(pr, 'source', src);
      pset(pr, 'basis', osn);
    }
    for (const k of kriterii) {
      const pr = g(v.properties, k.property);
      const z = T(pr) ? g(pr, 'z') : null;
      if (typeof z === 'string') {
        oshibki.push(pct('вариант %s, «%s»: «%s» — не число, а критерий считается числом', [v.variant_id, k.property, z]));
      } else if (typeof z === 'number' && k.scale && !(k.scale[0] <= z && z <= k.scale[1])) {
        oshibki.push(pct('вариант %s, «%s» = %s — вне шкалы %s…%s', [v.variant_id, k.property, ch_vhod(z),
          ch_vhod(k.scale[0]), ch_vhod(k.scale[1])]));
      } else if (typeof z === 'number' && k.kind === M.MERA && z < 0) {
        voprosy.push(pct('Вариант %s, «%s» = %s — меньше нуля. Отношение к лучшему так не считается: верно ли значение, '
          + 'или это шкала (с какими границами)?', [v.variant_id, k.name, ch_vhod(z)]));
      }
    }
    for (const t of trebovaniya) {
      const pr = g(v.properties, t.property);
      const z = T(pr) ? g(pr, 'z') : null;
      if (typeof z === 'string' && !['=', '!='].includes(t.op)) {
        oshibki.push(pct('вариант %s, «%s»: «%s» — не число, а требование «%s» сравнивает числа',
          [v.variant_id, t.property, z, t.name]));
      }
    }
  }
}

Object.assign(M, { zagruzit, proverit_varianty, _capitalize: capitalize });
