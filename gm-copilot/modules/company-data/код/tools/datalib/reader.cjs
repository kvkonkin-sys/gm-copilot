'use strict';
// Чтение выгрузок на JS — перенос reader.py (эталон — он, рядом; правило — в его шапке): по общему разбору набора
// razbor.cjs (копия gm-copilot/razbor/razbor.cjs). Своё у модуля поверх общего: знак дроби источника
// (comma_decimal) и отметка времени Stamp со смещением пояса в минутах.
const o = require('./obshchee.cjs');
const Z = require('./razbor.cjs');

const { PyError, PyFloat, pyRound, re, str } = o._sovm;
const { T, N } = o;

const E = module.exports;
o.M.reader = E;
E.Z = Z;

E.ReadError = Z.Otkaz;   // файл не читается: текст — для человека

class Table {
  constructor(rows, encoding, delimiter, kind) {
    this.rows = rows;            // список строк, строка — список ячеек-строк
    this.encoding = encoding;    // 'utf-8', 'utf-8-sig', 'utf-16', 'cp1251', 'xlsx'
    this.delimiter = delimiter;  // ';', ',', '\t' или null у XLSX
    this.kind = kind;            // 'csv' или 'xlsx'
  }
}

const _table = (t) => new Table(t.stroki, t.kodirovka, t.razdelitel, t.vid);
const read_csv = (p) => _table(Z.chitat_csv(p));
const read_xlsx = (p) => _table(Z.chitat_xlsx(p));
const read_table = (p) => _table(Z.chitat_tablicu(p));

// ---------------------------------------------------------------- шапка

const RX_NE_BUKVA = re.compile('[^0-9a-zа-я]+');

/** «Ед. изм.» → «ед_изм»: регистр, «ё», всё кроме букв и цифр — «_». */
function norm_header(h) {
  if (T(h) && typeof h !== 'string') throw new PyError('AttributeError', "'" + o.tipPy(h) + "' object has no attribute 'strip'");
  const t = str.lower(str.strip(T(h) ? h : '')).split('ё').join('е');
  return str.strip(RX_NE_BUKVA.sub('_', t), '_');
}

// ---------------------------------------------------------------- числа

/** Знак дроби числовых столбцов источника: true — запятая, false — точка, null — не видно (правило — в reader.py). */
function has_comma_decimal(values, delimiter = null) {
  const d = Z.znak_fayla(values.filter((v) => typeof v === 'string').map((v) => [v]), delimiter);
  return d === null ? null : d === ',';
}

/** '1 260,00' → 1260; '(100)' → −100; пусто → null; не число или спорное → Otkaz (ValueError) с причиной. */
function parse_number(s, comma_decimal = null) {
  return Z.chislo(s, comma_decimal === null || comma_decimal === undefined ? null : (T(comma_decimal) ? ',' : '.'));
}

/** 1260.0 → 1260 (целое — целым), иначе round(v, 6). Округлённое до целого дробное — float Python: PyFloat. */
function clean_number(v) {
  if (v === null || v === undefined) return null;
  const x = N(v);
  if (Number.isInteger(x)) return x === 0 ? 0 : x;
  const r = pyRound(x, 6);
  return Number.isInteger(r) ? new PyFloat(r) : r;
}

// ---------------------------------------------------------------- даты

/** Отметка времени из ячейки: местные дата и время, есть ли время, смещение пояса в минутах (если в ячейке). */
class Stamp {
  constructor(dt_, has_time, offset_min = null) {
    this.dt = dt_; this.has_time = has_time; this.offset_min = offset_min;
  }
  get date() { return this.dt.date(); }
}

/** Ячейка → Stamp или null (пусто). Не дата → Otkaz (ValueError) с причиной. */
function parse_stamp(s) {
  const m = Z.moment(s);
  if (m === null) return null;
  let d = m.dt, off = null;
  if (d.tzinfo !== null && d.tzinfo !== undefined) {
    off = Math.floor(d.utcoffset().total_seconds() / 60);
    d = d.replace({ tzinfo: null });
  }
  return new Stamp(d.replace({ microsecond: 0 }), m.s_vremenem, off);
}

/** Дата → серийное число Excel (для учебных книг и тестов). */
const excel_serial = (d) => Z.excel_den(d);

Object.assign(E, { Table, _table, read_csv, read_xlsx, read_table, norm_header, has_comma_decimal, parse_number,
  clean_number, Stamp, parse_stamp, excel_serial });
