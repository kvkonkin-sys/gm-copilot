'use strict';
// Строки как у Python 3.13: split, strip, casefold, isdigit и соседи.
// Пробел — по str.isspace() Python: туда входят \x1c-\x1f и \x85, а ﻿ — нет (в JS наоборот).

const { CASEFOLD, DIGIT_EXTRA, NE_NAZNACHENY } = require('./tablicy.cjs');
const { PyError } = require('./chisla.cjs');

const SPACE_SRC = ' \\t\\n\\r\\f\\v\\x1c-\\x1f\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000';
const RE_SPACE = new RegExp('[' + SPACE_SRC + ']');
const RE_SPACES = new RegExp('[' + SPACE_SRC + ']+', 'g');
const RE_LEAD = new RegExp('^[' + SPACE_SRC + ']+');
const RE_TRAIL = new RegExp('[' + SPACE_SRC + ']+$');
const isSpaceChar = (ch) => RE_SPACE.test(ch);

function nabor(chars) { return new Set([...chars]); }

// str.strip / lstrip / rstrip; chars — набор символов (как у Python), null — пробелы
function lstrip(s, chars = null) {
  if (chars === null || chars === undefined) return s.replace(RE_LEAD, '');
  const n = nabor(chars); const a = [...s]; let i = 0;
  while (i < a.length && n.has(a[i])) i++;
  return a.slice(i).join('');
}
function rstrip(s, chars = null) {
  if (chars === null || chars === undefined) return s.replace(RE_TRAIL, '');
  const n = nabor(chars); const a = [...s]; let j = a.length;
  while (j > 0 && n.has(a[j - 1])) j--;
  return a.slice(0, j).join('');
}
const strip = (s, chars = null) => rstrip(lstrip(s, chars), chars);

/**
 * str.split(sep=None, maxsplit=-1)
 * sep = null: режет по серии пробелов Python, пустых кусков нет.
 * sep — строка: режет по ней; maxsplit — сколько разрезов (в JS limit — сколько кусков оставить).
 */
function split(s, sep = null, maxsplit = -1) {
  if (sep === null || sep === undefined) {
    const out = [];
    let ost = lstrip(s);
    while (ost) {
      if (maxsplit >= 0 && out.length >= maxsplit) { out.push(ost); break; }
      RE_SPACES.lastIndex = 0;
      const m = RE_SPACES.exec(ost);
      if (!m) { out.push(ost); break; }
      out.push(ost.slice(0, m.index));
      ost = ost.slice(m.index + m[0].length);
    }
    return out;
  }
  if (sep === '') throw new PyError('ValueError', 'empty separator');
  if (maxsplit < 0) return s.split(sep);
  const out = [];
  let ost = s;
  while (out.length < maxsplit) {
    const k = ost.indexOf(sep);
    if (k < 0) break;
    out.push(ost.slice(0, k)); ost = ost.slice(k + sep.length);
  }
  out.push(ost);
  return out;
}

// Символы, которых нет в Юникоде Python 3.13 (15.1): регистр Python их не меняет, а Node новее может (U+1C89 —
// буква Юникода 16). Для «конечной сигмы» такой символ — граница: он у Python ни буква, ни пропускаемый знак.
const hex = (c) => '\\u{' + c.toString(16) + '}';
const RX_NE_NAZNACHEN = new RegExp('[' + NE_NAZNACHENY.map(([a, b]) => (a === b ? hex(a) : hex(a) + '-' + hex(b))).join('')
  + ']', 'u');
const RX_NE_NAZNACHENY = new RegExp(RX_NE_NAZNACHEN.source, 'gu');

// Регистр символа, как у Python: символ вне Юникода Python — как есть; символ, который Node переводит в символ вне
// Юникода Python (ƛ → U+A7DC в Юникоде 16), — тоже как есть: у Python у него такой пары нет.
function registrZnaka(ch, f) {
  if (RX_NE_NAZNACHEN.test(ch)) return ch;
  const t = f(ch);
  return RX_NE_NAZNACHEN.test(t) ? ch : t;
}

// Регистр строки: по кускам между символами вне Юникода Python — средствами JS (конечная сигма та же, что
// у Python 3.13), сами такие символы — как есть (для сигмы они граница и у Python). Кусок, в котором Node
// дал символ вне Юникода Python, — по символу (конечная сигма в таком куске — по одному символу).
function registr(s, f) {
  const t = f(s);
  if (!RX_NE_NAZNACHEN.test(s) && !RX_NE_NAZNACHEN.test(t)) return t;
  const kusok = (x) => {
    const y = f(x);
    if (!RX_NE_NAZNACHEN.test(y)) return y;
    let out = '';
    for (const ch of x) out += registrZnaka(ch, f);
    return out;
  };
  let out = '', last = 0;
  RX_NE_NAZNACHENY.lastIndex = 0;
  for (let m; (m = RX_NE_NAZNACHENY.exec(s));) {
    out += kusok(s.slice(last, m.index)) + m[0];
    last = m.index + m[0].length;
  }
  return out + kusok(s.slice(last));
}

// str.lower() / str.upper() Python 3.13
const lower = (s) => registr(s, (x) => x.toLowerCase());
const upper = (s) => registr(s, (x) => x.toUpperCase());

// str.casefold(): полная свёртка регистра (ß → ss), по символу, без «конечной сигмы»
function casefold(s) {
  let out = '';
  for (const ch of s) {
    const c = ch.codePointAt(0);
    const t = CASEFOLD.get(c);
    out += t !== undefined ? t : registrZnaka(ch, (x) => x.toLowerCase());
  }
  return out;
}

const RE_DEC = /^\p{Nd}$/u;
const RE_ALPHA = /^\p{L}$/u;
const RE_ALNUM = /^[\p{L}\p{N}]$/u;
const vse = (s, f) => { if (!s) return false; for (const ch of s) if (!f(ch)) return false; return true; };

const isdecimal = (s) => vse(s, (ch) => RE_DEC.test(ch));
const isdigit = (s) => vse(s, (ch) => RE_DEC.test(ch) || DIGIT_EXTRA.has(ch.codePointAt(0)));
const isalpha = (s) => vse(s, (ch) => RE_ALPHA.test(ch));
const isalnum = (s) => vse(s, (ch) => RE_ALNUM.test(ch));
const isspace = (s) => vse(s, isSpaceChar);

module.exports = { split, strip, lstrip, rstrip, lower, upper, casefold, isdigit, isdecimal, isalpha, isalnum, isspace,
  SPACE_CLASS: SPACE_SRC };
