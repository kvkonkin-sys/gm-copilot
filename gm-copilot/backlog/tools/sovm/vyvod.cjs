'use strict';
// print() как у Python: str() каждого значения, sep и end; при записи текстовый поток Python
// меняет каждый '\n' на конец строки системы (на Windows — '\r\n', и внутри значений тоже).

const os = require('os');
const { pyStr } = require('./chisla.cjs');

/**
 * Текст, который print(*values, sep=sep, end=end) запишет в поток.
 * opts: { sep = ' ', end = '\n', eol = os.EOL } — eol: на что заменить каждый '\n'.
 */
function pyPrintStr(values, opts = {}) {
  const sep = opts.sep === undefined || opts.sep === null ? ' ' : opts.sep;
  const end = opts.end === undefined || opts.end === null ? '\n' : opts.end;
  const eol = opts.eol === undefined ? os.EOL : opts.eol;
  const text = values.map(pyStr).join(sep) + end;
  return eol === '\n' ? text : text.split('\n').join(eol);
}

/** print(*values) в stdout */
function pyPrint(...values) {
  process.stdout.write(pyPrintStr(values));
}

/** print(*values, sep=…, end=…, file=…): opts { sep, end, eol, stream = process.stdout } */
function pyPrintTo(opts, ...values) {
  (opts.stream || process.stdout).write(pyPrintStr(values, opts));
}

module.exports = { pyPrint, pyPrintTo, pyPrintStr };
