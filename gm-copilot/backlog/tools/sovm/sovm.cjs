'use strict';
// Модуль совместимости с Python 3.13 для переноса программ навыков на JS (Node 18+, без пакетов).
// Python — эталон; сверка — sluchai.json (собирает sluchai.py на Python), тест — sovm.test.cjs.
//   const { pyRound, pyFormat, pyPercent, pyStr, pyPrint, truth, json, re, csv, dt, str, ospath, html } = require('./sovm.cjs');
// Классы (PyFloat, PyError, PyDate…) узнают свои значения из любой копии sovm: instanceof идёт по метке Symbol.for.

const chisla = require('./chisla.cjs');
const json = require('./json.cjs');
const re = require('./regex.cjs');
const csv = require('./csv.cjs');
const dt = require('./daty.cjs');
const str = require('./tekst.cjs');
const vyvod = require('./vyvod.cjs');
const ospath = require('./ospath.cjs');
const html = require('./html.cjs');

/**
 * bool(v) Python — истинность значения по правилам Python для всех видов значений sovm:
 * None, False, 0, -0, 0.0 (PyFloat), '' , пустые список, словарь (объект, Map), множество, bytes и timedelta(0) — ложь;
 * NaN — истина (у Python bool(float('nan')) — True); даты, время, пояса и прочие объекты — истина.
 */
function truth(v) {
  if (v === null || v === undefined || v === false) return false;
  if (v === true) return true;
  if (typeof v === 'string') return v.length > 0;
  if (typeof v === 'number') return v !== 0;
  if (typeof v === 'bigint') return v !== 0n;
  if (typeof v !== 'object') return true;
  if (chisla.isFloat(v)) return v.v !== 0; // метка Symbol.for — PyFloat любой копии sovm
  if (Array.isArray(v) || ArrayBuffer.isView(v)) return v.length > 0;
  if (v instanceof Map || v instanceof Set) return v.size > 0;
  if (v instanceof dt.PyTimedelta) return v._us !== 0n;
  const proto = Object.getPrototypeOf(v);
  if (proto === Object.prototype || proto === null) return Object.keys(v).length > 0;
  return true;
}

module.exports = {
  truth,
  PyFloat: chisla.PyFloat,
  PyError: chisla.PyError,
  asFloat: chisla.asFloat,
  isFloat: chisla.isFloat,
  pyRound: chisla.pyRound,
  floatRepr: chisla.floatRepr,
  pyStr: chisla.pyStr,
  pyRepr: chisla.pyRepr,
  pyFormat: chisla.pyFormat,
  pyPercent: chisla.pyPercent,
  pyPrint: vyvod.pyPrint,
  pyPrintTo: vyvod.pyPrintTo,
  pyPrintStr: vyvod.pyPrintStr,
  json,
  re,
  csv,
  dt,
  str,
  ospath,
  html,
};
