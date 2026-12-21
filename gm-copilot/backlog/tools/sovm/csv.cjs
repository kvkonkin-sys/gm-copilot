'use strict';
// csv как у Python 3.13, диалект excel (QUOTE_MINIMAL, doublequote, strict=False).
// Чтение — из целого текста, как csv.reader(io.StringIO(text, newline='')) или файла с newline=''.
// Запись — в строку; конец строки по умолчанию '\r\n', как у Python.

const { PyError, pyStr } = require('./chisla.cjs');

const QUOTE_MINIMAL = 0, QUOTE_ALL = 1, QUOTE_NONNUMERIC = 2, QUOTE_NONE = 3;
const EOL = Symbol('EOL');

// Строки текста так, как их отдаёт итерация файла с newline='': конец — \n, \r или \r\n
function stroki(text) {
  const out = [];
  const re = /[^\r\n]*(?:\r\n|\r|\n)?/g;
  let m;
  while ((m = re.exec(text)) && m[0] !== '') out.push(m[0]);
  return out;
}

/**
 * csv.reader. opts: { delimiter = ',', quotechar = '"', skipinitialspace = false, strict = false,
 *                     fieldSizeLimit = 131072 }
 * Возвращает массив строк (массив полей). Пустая строка файла даёт [] — как у Python.
 */
function reader(text, opts = {}) {
  const delim = opts.delimiter !== undefined ? opts.delimiter : ',';
  const quote = opts.quotechar !== undefined ? opts.quotechar : '"';
  const skip = !!opts.skipinitialspace;
  const strict = !!opts.strict;
  const limit = opts.fieldSizeLimit || 131072;
  if (typeof delim !== 'string' || delim.length !== 1) throw new PyError('TypeError', '"delimiter" must be a 1-character string');
  const rows = [];
  let fields = [], field = '', state = 'START_RECORD';
  const save = () => { fields.push(field); field = ''; };
  const add = (c) => {
    if (field.length >= limit) throw new PyError('csv.Error', 'field larger than field limit (' + limit + ')');
    field += c;
  };
  function step(c) {
    switch (state) {
      case 'START_RECORD':
        if (c === EOL) return;
        if (c === '\n' || c === '\r') { state = 'EAT_CRNL'; return; }
        state = 'START_FIELD';
      // fallthrough
      case 'START_FIELD':
        if (c === '\n' || c === '\r' || c === EOL) { save(); state = c === EOL ? 'START_RECORD' : 'EAT_CRNL'; }
        else if (c === quote) state = 'IN_QUOTED_FIELD';
        else if (c === ' ' && skip) { /* пропуск */ }
        else if (c === delim) save();
        else { add(c); state = 'IN_FIELD'; }
        return;
      case 'IN_FIELD':
        if (c === '\n' || c === '\r' || c === EOL) { save(); state = c === EOL ? 'START_RECORD' : 'EAT_CRNL'; }
        else if (c === delim) { save(); state = 'START_FIELD'; }
        else add(c);
        return;
      case 'IN_QUOTED_FIELD':
        if (c === EOL) return;
        if (c === quote) state = 'QUOTE_IN_QUOTED_FIELD';
        else add(c);
        return;
      case 'QUOTE_IN_QUOTED_FIELD':
        if (c === quote) { add(c); state = 'IN_QUOTED_FIELD'; }
        else if (c === delim) { save(); state = 'START_FIELD'; }
        else if (c === '\n' || c === '\r' || c === EOL) { save(); state = c === EOL ? 'START_RECORD' : 'EAT_CRNL'; }
        else if (!strict) { add(c); state = 'IN_FIELD'; }
        else throw new PyError('csv.Error', "'" + delim + "' expected after '" + quote + "'");
        return;
      case 'EAT_CRNL':
        if (c === '\n' || c === '\r') return;
        if (c === EOL) { state = 'START_RECORD'; return; }
        throw new PyError('csv.Error', "new-line character seen in unquoted field - do you need to open the file with newline=''?");
      default: throw new Error('csv: состояние ' + state);
    }
  }
  for (const line of stroki(String(text))) {
    for (const c of line) step(c);
    step(EOL);
    if (state === 'START_RECORD') { rows.push(fields); fields = []; }
  }
  if (field.length !== 0 || state === 'IN_QUOTED_FIELD') {
    if (strict) throw new PyError('csv.Error', 'unexpected end of data');
    save();
    rows.push(fields);
  } else if (fields.length) rows.push(fields);
  return rows;
}

/**
 * csv.DictReader. opts: reader + { fieldnames, restkey = null, restval = null }
 * Ключ лишних полей у Python — None; здесь — строка 'null', если restkey не задан.
 */
function dictReader(text, opts = {}) {
  const rows = reader(text, opts);
  let k = 0;
  let names = opts.fieldnames;
  if (!names) { if (!rows.length) return []; names = rows[k++]; }
  const restkey = opts.restkey !== undefined ? opts.restkey : null;
  const restval = opts.restval !== undefined ? opts.restval : null;
  const out = [];
  for (; k < rows.length; k++) {
    const row = rows[k];
    if (row.length === 0) continue;
    const d = {};
    names.forEach((n, j) => { if (j < row.length) d[n] = row[j]; });
    if (names.length < row.length) d[restkey] = row.slice(names.length);
    else if (names.length > row.length) for (const n of names.slice(row.length)) d[n] = restval;
    out.push(d);
  }
  return out;
}

function poleStr(v) {
  if (v === null || v === undefined) return '';
  return typeof v === 'string' ? v : pyStr(v);
}

/**
 * csv.writer(...).writerows(rows) → строка.
 * opts: { delimiter = ',', quotechar = '"', lineterminator = '\r\n', quoting = QUOTE_MINIMAL }
 */
function writeRows(rows, opts = {}) {
  const delim = opts.delimiter !== undefined ? opts.delimiter : ',';
  const quote = opts.quotechar !== undefined ? opts.quotechar : '"';
  const term = opts.lineterminator !== undefined ? opts.lineterminator : '\r\n';
  const quoting = opts.quoting || QUOTE_MINIMAL;
  if (quoting === QUOTE_NONE) throw new PyError('ValueError', 'writeRows: QUOTE_NONE не поддержан');
  let out = '';
  for (const row of rows) {
    const chasti = row.map((v) => {
      const s = poleStr(v);
      let nado = quoting === QUOTE_ALL || (quoting === QUOTE_NONNUMERIC && typeof v !== 'number');
      if (!nado) for (const c of s) if (c === delim || c === quote || c === '\n' || c === '\r' || term.includes(c)) { nado = true; break; }
      if (!nado && row.length === 1 && s === '') nado = true;
      return nado ? quote + s.split(quote).join(quote + quote) + quote : s;
    });
    out += chasti.join(delim) + term;
  }
  return out;
}
const writeRow = (row, opts) => writeRows([row], opts);

/**
 * csv.DictWriter: шапка (writeheader) по желанию и строки по fieldnames.
 * opts: writeRows + { fieldnames, restval = '', extrasaction = 'raise', header = false }
 */
function dictWriteRows(dicts, opts) {
  const names = opts.fieldnames;
  const restval = opts.restval !== undefined ? opts.restval : '';
  const rows = [];
  if (opts.header) rows.push(names.slice());
  for (const d of dicts) {
    if ((opts.extrasaction || 'raise') === 'raise') {
      const lishnie = Object.keys(d).filter((k) => !names.includes(k));
      if (lishnie.length) throw new PyError('ValueError', 'dict contains fields not in fieldnames: ' + lishnie.map((k) => "'" + k + "'").join(', '));
    }
    rows.push(names.map((n) => (Object.prototype.hasOwnProperty.call(d, n) ? d[n] : restval)));
  }
  return writeRows(rows, opts);
}

module.exports = { reader, dictReader, writeRows, writeRow, dictWriteRows,
  QUOTE_MINIMAL, QUOTE_ALL, QUOTE_NONNUMERIC, QUOTE_NONE };
