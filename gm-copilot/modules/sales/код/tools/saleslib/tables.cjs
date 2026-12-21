'use strict';
// Входы калькуляции — перенос tables.py (эталон — он, рядом): техпроцесс, факт, нормы, цены, загрузка, контрагенты
// из CSV и XLSX по общему разбору набора (razbor). Правила — в шапке tables.py.
const fs = require('fs');
const path = require('path');
const C = require('./common.cjs');

const { PyError, re, str, ospath, pyStr, floatRepr } = C._sovm;
const { Z, T, D, pct, pset, sorted, cmpPy } = C;

const E = module.exports;

// вид таблицы: столбцы, которые обязаны быть в шапке
E.KINDS = [
  ['actuals', ['заказ', 'деталь', 'оп', 'кол_во', 'дата_закрытия']],
  ['norms', ['деталь', 'материал', 'норма']],
  ['routing', ['деталь', 'оп', 'рц']],
  ['prices', ['материал', 'документ', 'дата', 'цена_без_ндс', 'ед']],
  ['load', ['рц', 'мощность_ч_в_день', 'занято_ч_в_день']],
  ['parties', ['наименование', 'роль']],
];
E.TITLES = { routing: 'техпроцесс', actuals: 'факт закрытых заказов', norms: 'нормы расхода',
  prices: 'цены материалов и услуг', load: 'загрузка цеха', parties: 'контрагенты' };

E.ReadError = Z.Otkaz;   // файл не читается: текст — для человека

const RX_PROBEL_TOCHKA = re.compile('[\\s.]+');
const RX_RC = re.compile('^раб(?:очий)?\\W?.?центр$');

/** Шапка столбца → ключ: регистр, ё, пробелы. «Рабочий центр», «Раб. центр», «РЦ» → «рц». */
function head(name) {
  let s = str.lower(str.strip(pyStr(T(name) ? name : ''))).split('ё').join('е');
  s = str.strip(RX_PROBEL_TOCHKA.sub('_', s), '_');
  return RX_RC.match(s) ? 'рц' : s;
}

const read_csv = (p) => Z.chitat_csv(p).stroki;
const read_xlsx = (p) => Z.chitat_xlsx(p).stroki;

// столбцы с кодами и словами: «1.250» в номере документа — не число
E.NOT_NUMBERS = ['заказ', 'деталь', 'оп', 'номер', 'изм', 'рц', 'документ', 'материал', 'наименование', 'поставщик',
  'роль', 'ед', 'класс', 'дата', 'дата_закрытия', 'инн'];

const _numeric = (h) => !!h && !E.NOT_NUMBERS.some((n) => h === n || h.startsWith(n + '_'));

/** Числа по столбцу (resolve_numbers в tables.py) → [спорные [[строка, столбец, ячейка, причина]], {строка: {столбец:
 *  как было в файле}}] (второе — Map номер строки → словарь). */
function resolve_numbers(p, header, rows, sep) {
  const signs = Z.znaki_stolbcov(rows, sep);
  const disputed = [], was = new Map();
  rows.slice(1).forEach((r, k) => {
    const i = k + 2;
    header.forEach((h, j) => {
      const cell = j < r.length ? str.strip(pyStr(r[j])) : '';
      if (!_numeric(h) || !cell || Z.chteniya(cell).length !== 2) return;
      let why = Z.chislo_ili_net(cell)[1];
      const sign = signs.get(j);
      if (T(sign)) {
        try {
          r[j] = Z._excel_chislo(floatRepr(Z.chislo(cell, sign)));
          if (!was.has(i)) was.set(i, D([]));
          pset(was.get(i), h, cell);
          return;
        } catch (e) {
          if (!(e instanceof Z.Otkaz)) throw e;
          why = e.prichina;
        }
      }
      disputed.push([i, h, cell, why]);
    });
  });
  return [disputed, was];
}

/** Спорные ячейки выгрузки — вопрос человеку. */
function disputed_text(fname, disputed) {
  const first = disputed.slice(0, 5);
  return pct('В выгрузке «%s» число не прочитать однозначно: %s%s. Запятой и точкой пишут и дробь, и разряды — '
    + 'например, «1,250» — это одна целая двадцать пять сотых или тысяча двести пятьдесят? Скажите, как читать, '
    + 'или исправьте ячейку в файле.', [fname,
    first.map(([i, h, c]) => pct('строка %d, столбец «%s» — «%s»', [i, h, c])).join('; '),
    disputed.length > 5 ? pct(' и ещё %d', [disputed.length - 5]) : '']);
}

/** os.path.splitext(p)[1] */
function rasshirenie(p) {
  const imya = p.split(/[\\/]/).pop();
  const i = imya.lastIndexOf('.');
  if (i <= 0) return '';
  return /^\.+$/.test(imya.slice(0, i)) ? '' : imya.slice(i);
}

/** Файл → [вид, шапка, строки-словари с _row]. Спорные числа — в disputed. */
function read_rows(p, disputed = null) {
  const ext = str.lower(rasshirenie(p));
  let rows, sep;
  if (ext === '.xlsx' || ext === '.xlsm') {
    rows = read_xlsx(p); sep = null;
  } else {
    const t = Z.chitat_csv(p);
    rows = t.stroki; sep = t.razdelitel;
  }
  rows = rows.filter((r) => r.some((x) => T(str.strip(pyStr(x))))).map((r) => r.slice());
  if (!rows.length) throw new E.ReadError('файл пуст');
  const header = rows[0].map(head);
  let kind = null;
  for (const [k, need] of E.KINDS) {
    if (need.every((n) => header.some((h) => h === n || h.startsWith(n + '_')))) {
      kind = k;
      break;
    }
  }
  const [found, was] = resolve_numbers(p, header, rows, sep);
  if (disputed !== null) disputed.push(...found);
  const out = [];
  rows.slice(1).forEach((r, k) => {
    const i = k + 2;
    const d = D([['_row', i]]);
    header.forEach((h, j) => {
      if (h) pset(d, h, j < r.length ? str.strip(pyStr(r[j])) : '');
    });
    if (was.has(i)) pset(d, '_as_in_file', was.get(i));
    out.push(d);
  });
  return [kind, header, out];
}

/** str(e) для ошибок чтения: фраза разбора, текст ошибки Python. */
function strErr(e) {
  if (e instanceof Z.Otkaz) return e.prichina;
  if (e instanceof PyError) return e.message;
  if (e && typeof e.code === 'string' && e.syscall) return C.strOs(e);
  return String(e && e.message);
}

const isOsError = (e) => !!e && ((e instanceof PyError && (e.osError || e.pyType === 'UnicodeDecodeError'))
  || (typeof e.code === 'string' && typeof e.syscall === 'string'));

/** Папка входов → [{вид: {file, header, rows, disputed}}, нераспознанные]. */
function scan(folder) {
  const found = D([]), unknown = [];
  for (const n of sorted(fs.readdirSync(folder), (x) => x)) {
    const p = ospath.join(folder, n);
    const ln = str.lower(n);
    if (!ospath.isfile(p) || !['.csv', '.xlsx', '.xlsm'].some((x) => ln.endsWith(x)) || n.startsWith('~$')
        || n.startsWith('.')) continue;
    const disputed = [];
    let kind, header, rows;
    try {
      [kind, header, rows] = read_rows(p, disputed);
    } catch (e) {
      if (e instanceof Z.Otkaz || isOsError(e)) {
        unknown.push(pct('%s — %s', [n, strErr(e)]));
        continue;
      }
      throw e;
    }
    if (!kind) {
      unknown.push(pct('%s — шапка не узнана', [n]));
      continue;
    }
    if (C.own(found, kind)) {
      unknown.push(pct('%s — второй файл вида «%s», взят %s', [n, E.TITLES[kind], found[kind].file]));
      continue;
    }
    pset(found, kind, D([['file', n], ['header', header], ['rows', rows], ['disputed', disputed]]));
  }
  return [found, unknown];
}

/** Выгрузка со спорным числом не идёт в расчёт молча: фраза для отказа или ''. */
function check_disputed(found) {
  for (const k of C.keys(found)) {
    const v = found[k];
    if (C.isDict(v) && T(C.g(v, 'disputed'))) return disputed_text(v.file, v.disputed);
  }
  return '';
}

/** Столбец времени и его единица: «тпз_ч» → ['тпз_ч', 'ч']; «тшт» без единицы → ['тшт', None]. */
function unit_col(header, base) {
  for (const h of header) {
    if (h === base) return [h, null];
    if (h.startsWith(base + '_')) {
      const rest = h.slice(base.length + 1);
      if (rest === 'ч' || rest === 'час') return [h, 'ч'];
      if (rest === 'мин') return [h, 'мин'];
      if (rest.startsWith('ч_')) return [h, 'ч'];
    }
  }
  return [null, null];
}

Object.assign(E, { head, read_csv, read_xlsx, _numeric, resolve_numbers, disputed_text, rasshirenie, read_rows, strErr,
  scan, check_disputed, unit_col });
void path; void cmpPy;
