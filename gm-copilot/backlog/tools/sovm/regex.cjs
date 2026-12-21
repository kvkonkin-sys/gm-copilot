'use strict';
// Регулярные выражения как модуль re Python 3.13 (str-шаблоны, Юникод).
// Шаблон пишется по-питоновски и переводится в RegExp JS:
//  \w \W \b \B \d \D \s \S — по Юникоду, как у Python (в JS они ASCII даже с флагом u);
//  ^ $ . \A \Z — по правилам Python ($ — конец или перед последним \n; конец строки — только \n);
//  (?P<имя>…) (?P=имя), вставные флаги (?i)(?m)(?s) в начале, {,n}, лишние экранирования.
// Позиции (start, end, span) — в единицах UTF-16, как у строк JS: у Python — кодовые точки.

const { PyError, metka } = require('./chisla.cjs');

const I = 2, IGNORECASE = 2, M = 8, MULTILINE = 8, S = 16, DOTALL = 16, U = 32, UNICODE = 32;
const X = 64, VERBOSE = 64, A = 256, ASCII = 256;

const W = '\\p{L}\\p{N}_';
const SP = ' \\t\\n\\r\\f\\v\\x1c-\\x1f\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000';
const DG = '\\p{Nd}';
const GRAN = `(?:(?<=[${W}])(?![${W}])|(?<![${W}])(?=[${W}]))`;
const NE_GRAN = `(?:(?<=[${W}])(?=[${W}])|(?<![${W}])(?![${W}]))`;
const SINTAKSIS = new Set('^$\\.*+?()[]{}|/');
// re.error в Python 3.13 называется PatternError
const err = (msg) => new PyError('PatternError', msg);

function oshibka(p, i, msg) { return err(msg + ' at position ' + i + ' в шаблоне ' + JSON.stringify(p)); }

function hexEsc(c) {
  return c <= 0xffff ? '\\u' + c.toString(16).padStart(4, '0') : '\\u{' + c.toString(16) + '}';
}

// Перевод шаблона Python → { src, flags }
function perevesti(p, flags) {
  if (typeof p !== 'string') throw new PyError('TypeError', 'шаблон — строка');
  let i = 0;
  // вставные флаги в начале
  for (;;) {
    const m = /^\(\?([aiLmsux]+)\)/.exec(p.slice(i));
    if (!m) break;
    for (const f of m[1]) {
      if (f === 'i') flags |= I; else if (f === 'm') flags |= M; else if (f === 's') flags |= S;
      else if (f === 'u') flags |= U; else if (f === 'x') flags |= X; else if (f === 'a') flags |= A;
      else throw oshibka(p, i, 'флаг (?' + f + ') не поддержан');
    }
    i += m[0].length;
  }
  if (flags & X) throw err('re.X (VERBOSE) не поддержан: в коде навыков не встречается');
  if (flags & A) throw err('re.A (ASCII) не поддержан: в коде навыков не встречается');
  const dotall = !!(flags & S), multi = !!(flags & M);
  let out = '';
  let gruppy = 0;
  const imena = {};
  const cps = (k) => p.codePointAt(k);
  const chLen = (k) => (cps(k) > 0xffff ? 2 : 1);

  // Экранирование вне класса и внутри; vnutri=true — вернуть {pos|neg}
  function escape(vnutri) {
    const start = i;
    i++; // за '\'
    if (i >= p.length) throw oshibka(p, start, 'bad escape (end of pattern)');
    const c = p[i];
    const simple = { n: '\\n', t: '\\t', r: '\\r', f: '\\f', v: '\\v', a: '\\x07' };
    if (c in simple) { i++; return { pos: simple[c] }; }
    if (c === 'w') { i++; return vnutri ? { pos: W } : { pos: `[${W}]` }; }
    if (c === 'W') { i++; return vnutri ? { neg: W } : { pos: `[^${W}]` }; }
    if (c === 'd') { i++; return { pos: DG }; }
    if (c === 'D') { i++; return { pos: '\\P{Nd}' }; }
    if (c === 's') { i++; return vnutri ? { pos: SP } : { pos: `[${SP}]` }; }
    if (c === 'S') { i++; return vnutri ? { neg: SP } : { pos: `[^${SP}]` }; }
    if (c === 'b') { i++; return vnutri ? { pos: '\\x08' } : { pos: GRAN }; }
    if (!vnutri && c === 'B') { i++; return { pos: NE_GRAN }; }
    if (!vnutri && c === 'A') { i++; return { pos: '(?<![\\s\\S])' }; }
    if (!vnutri && c === 'Z') { i++; return { pos: '(?![\\s\\S])' }; }
    if (c === 'x') {
      const h = p.slice(i + 1, i + 3);
      if (!/^[0-9a-fA-F]{2}$/.test(h)) throw oshibka(p, start, 'incomplete escape \\x');
      i += 3; return { pos: '\\x' + h };
    }
    if (c === 'u') {
      const h = p.slice(i + 1, i + 5);
      if (!/^[0-9a-fA-F]{4}$/.test(h)) throw oshibka(p, start, 'incomplete escape \\u');
      i += 5; return { pos: '\\u' + h };
    }
    if (c === 'U') {
      const h = p.slice(i + 1, i + 9);
      if (!/^[0-9a-fA-F]{8}$/.test(h)) throw oshibka(p, start, 'incomplete escape \\U');
      i += 9; return { pos: hexEsc(parseInt(h, 16)) };
    }
    if (c === 'N') throw oshibka(p, start, '\\N{…} не поддержан');
    if (/[0-9]/.test(c)) {
      const oct3 = /^[0-7]{3}/.exec(p.slice(i));
      if (c === '0' || vnutri || oct3) {
        const m = c === '0' ? /^0[0-7]{0,2}/.exec(p.slice(i)) : (oct3 || /^[0-7]{1,3}/.exec(p.slice(i)));
        if (!m) throw oshibka(p, start, 'bad escape \\' + c);
        i += m[0].length;
        const v = parseInt(m[0], 8);
        if (v > 0o377) throw oshibka(p, start, 'octal escape value outside of range 0-0o377');
        return { pos: hexEsc(v) };
      }
      const m = /^[0-9]{1,2}/.exec(p.slice(i));
      i += m[0].length;
      return { pos: '(?:\\' + m[0] + ')' };
    }
    if (/[A-Za-z]/.test(c)) throw oshibka(p, start, 'bad escape \\' + c);
    // не буква и не цифра — сам символ
    const len = chLen(i);
    const ch = p.slice(i, i + len);
    i += len;
    if (SINTAKSIS.has(ch) || (vnutri && ch === '-')) return { pos: '\\' + ch };
    return { pos: ch };
  }

  function klass() {
    const start = i;
    i++; // '['
    let neg = false;
    if (p[i] === '^') { neg = true; i++; }
    let pos = '';
    const negi = [];
    let pervyy = true;
    for (;;) {
      if (i >= p.length) throw oshibka(p, start, 'unterminated character set');
      const c = p[i];
      if (c === ']' && !pervyy) { i++; break; }
      pervyy = false;
      if (c === '\\') {
        const e = escape(true);
        if (e.neg !== undefined) negi.push(e.neg); else pos += e.pos;
      } else if (c === ']') { pos += '\\]'; i++; }
      else if (c === '[') { pos += '\\['; i++; }
      else { const len = chLen(i); pos += p.slice(i, i + len); i += len; }
    }
    if (!negi.length) return '[' + (neg ? '^' : '') + pos + ']';
    if (!neg) {
      const chasti = (pos ? ['[' + pos + ']'] : []).concat(negi.map((n) => '[^' + n + ']'));
      return '(?:' + chasti.join('|') + ')';
    }
    // [^ P ∪ ¬N1 ∪ ¬N2] = ¬P ∩ N1 ∩ N2
    let s = '(?:' + (pos ? '(?![' + pos + '])' : '');
    for (let k = 1; k < negi.length; k++) s += '(?=[' + negi[k] + '])';
    return s + '[' + negi[0] + '])';
  }

  while (i < p.length) {
    const c = p[i];
    if (c === '\\') { out += escape(false).pos; continue; }
    if (c === '[') { out += klass(); continue; }
    if (c === '.') { out += dotall ? '[\\s\\S]' : '[^\\n]'; i++; continue; }
    if (c === '^') { out += multi ? '(?:(?<![\\s\\S])|(?<=\\n))' : '(?<![\\s\\S])'; i++; continue; }
    if (c === '$') { out += multi ? '(?=\\n|(?![\\s\\S]))' : '(?=\\n?(?![\\s\\S]))'; i++; continue; }
    if (c === '(') {
      const ost = p.slice(i);
      let m;
      if ((m = /^\(\?P<([^>]+)>/u.exec(ost))) {
        gruppy++; imena[m[1]] = gruppy; out += '(?<' + m[1] + '>'; i += m[0].length; continue;
      }
      if ((m = /^\(\?P=([^)]+)\)/u.exec(ost))) { out += '\\k<' + m[1] + '>'; i += m[0].length; continue; }
      if ((m = /^\(\?#[^)]*\)/.exec(ost))) { i += m[0].length; continue; }
      if ((m = /^\(\?(?::|=|!|<=|<!)/.exec(ost))) { out += m[0]; i += m[0].length; continue; }
      if ((m = /^\(\?<([^>=!]+)>/u.exec(ost))) {
        gruppy++; imena[m[1]] = gruppy; out += m[0]; i += m[0].length; continue;
      }
      if (ost.startsWith('(?')) throw oshibka(p, i, 'конструкция ' + ost.slice(0, 6) + '… не поддержана');
      gruppy++; out += '('; i++; continue;
    }
    if (c === '{') {
      const m = /^\{(\d*)(,(\d*))?\}/.exec(p.slice(i));
      if (m && p[i + 1] !== '}') {
        const lo = m[1], hi = m[2] ? m[3] : m[1];
        out += '{' + (lo || '0') + (m[2] ? ',' + hi : '') + '}';
        i += m[0].length; continue;
      }
      out += '\\{'; i++; continue;
    }
    if (c === '}' || c === ']') { out += '\\' + c; i++; continue; }
    const len = chLen(i);
    out += p.slice(i, i + len);
    i += len;
  }
  return { src: out, flags, gruppy, imena, jsFlags: 'du' + (flags & I ? 'i' : '') };
}

class PyMatch {
  constructor(m, string, re, pos) {
    this._m = m; this.string = string; this.re = re; this.pos = pos;
  }
  _idx(g) {
    if (typeof g === 'string') {
      const n = this.re.groupindex[g];
      if (n === undefined) throw new PyError('IndexError', 'no such group');
      return n;
    }
    if (g < 0 || g > this.re.groups) throw new PyError('IndexError', 'no such group');
    return g;
  }
  group(...g) {
    if (g.length === 0) return this._m[0];
    if (g.length === 1) { const v = this._m[this._idx(g[0])]; return v === undefined ? null : v; }
    return g.map((x) => this.group(x));
  }
  groups(def = null) {
    const out = [];
    for (let k = 1; k <= this.re.groups; k++) out.push(this._m[k] === undefined ? def : this._m[k]);
    return out;
  }
  groupdict(def = null) {
    const out = {};
    for (const [k, n] of Object.entries(this.re.groupindex)) out[k] = this._m[n] === undefined ? def : this._m[n];
    return out;
  }
  span(g = 0) { const ix = this._m.indices[this._idx(g)]; return ix ? [ix[0], ix[1]] : [-1, -1]; }
  start(g = 0) { return this.span(g)[0]; }
  end(g = 0) { return this.span(g)[1]; }
  get lastindex() {
    let best = null, bestEnd = -1;
    for (let k = 1; k <= this.re.groups; k++) {
      const ix = this._m.indices[k];
      if (ix && ix[1] >= bestEnd) { if (ix[1] > bestEnd || best === null) best = k; bestEnd = ix[1]; }
    }
    return best;
  }
  expand(template) { return razobratShablon(template, this.re)(this); }
}

function naKodovuyuTochku(s, pos) {
  const c = s.codePointAt(pos);
  return pos + (c !== undefined && c > 0xffff ? 2 : 1);
}

// Шаблон замены Python: \1 \g<1> \g<имя> \n \t \\ и т.д. → функция(match)
function razobratShablon(t, re) {
  const chasti = []; // строки и номера групп
  let lit = '';
  let i = 0;
  const esc = { n: '\n', t: '\t', r: '\r', f: '\f', v: '\v', a: '\x07', b: '\b', '\\': '\\' };
  while (i < t.length) {
    const c = t[i];
    if (c !== '\\') { lit += c; i++; continue; }
    const d = t[i + 1];
    if (d === undefined) throw err('bad escape (end of pattern)');
    if (d === 'g') {
      const m = /^\\g<([^>]*)>/u.exec(t.slice(i));
      if (!m) throw err('missing < in \\g');
      let n;
      if (/^\d+$/.test(m[1])) n = Number(m[1]);
      else { n = re.groupindex[m[1]]; if (n === undefined) throw new PyError('IndexError', 'unknown group name ' + m[1]); }
      if (n > re.groups) throw err('invalid group reference ' + n);
      chasti.push(lit, n); lit = ''; i += m[0].length; continue;
    }
    if (/[0-9]/.test(d)) {
      const oct = /^(?:0[0-7]{0,2}|[0-7]{3})/.exec(t.slice(i + 1));
      if (oct) { lit += String.fromCharCode(parseInt(oct[0], 8)); i += 1 + oct[0].length; continue; }
      const m = /^\d{1,2}/.exec(t.slice(i + 1));
      const n = Number(m[0]);
      if (n > re.groups) throw err('invalid group reference ' + n);
      chasti.push(lit, n); lit = ''; i += 1 + m[0].length; continue;
    }
    if (d in esc) { lit += esc[d]; i += 2; continue; }
    if (/[A-Za-z]/.test(d)) throw err('bad escape \\' + d);
    lit += '\\' + d; i += 2;
  }
  chasti.push(lit);
  return (m) => {
    let s = '';
    for (const x of chasti) s += typeof x === 'number' ? (m._m[x] === undefined ? '' : m._m[x]) : x;
    return s;
  };
}

metka(PyMatch, 'PyMatch');

const KESH = new Map();

class PyPattern {
  constructor(pattern, flags = 0) {
    const t = perevesti(pattern, flags);
    this.pattern = pattern;
    this.flags = t.flags | U;
    this.groups = t.gruppy;
    this.groupindex = t.imena;
    this._src = t.src;
    this._jf = t.jsFlags;
    try {
      this._g = new RegExp(t.src, t.jsFlags + 'g');
      this._y = new RegExp(t.src, t.jsFlags + 'y');
      this._full = new RegExp('(?:' + t.src + ')(?![\\s\\S])', t.jsFlags + 'y');
    } catch (e) {
      throw err(e.message + ' (шаблон ' + JSON.stringify(pattern) + ')');
    }
    this._neNol = new Map();
  }
  _exec(re, s, pos) { re.lastIndex = pos; const m = re.exec(s); return m ? new PyMatch(m, s, this, pos) : null; }
  search(s, pos = 0) { return this._exec(this._g, s, pos); }
  match(s, pos = 0) { return this._exec(this._y, s, pos); }
  fullmatch(s, pos = 0) { return this._exec(this._full, s, pos); }
  // непустое совпадение, начинающееся ровно в pos
  _neNolV(s, pos) {
    const cp = [...s.slice(0, pos)].length;
    let re = this._neNol.get(cp);
    if (!re) {
      re = new RegExp('(?:' + this._src + ')(?<!^[\\s\\S]{' + cp + '})', this._jf + 'y');
      if (this._neNol.size > 256) this._neNol.clear();
      this._neNol.set(cp, re);
    }
    return this._exec(re, s, pos);
  }
  // Обход совпадений по правилам Python 3.7+: после пустого совпадения в p
  // следующее не может быть пустым в той же p.
  *finditer(s, pos = 0) {
    let p = pos, pustoeV = -1;
    while (p <= s.length) {
      let m;
      if (pustoeV === p) {
        m = this._neNolV(s, p);
        if (!m) {
          const q = naKodovuyuTochku(s, p);
          if (q > s.length) return;
          m = this.search(s, q);
        }
      } else m = this.search(s, p);
      if (!m) return;
      yield m;
      const [a, b] = m.span();
      pustoeV = a === b ? b : -1;
      p = b;
    }
  }
  findall(s, pos = 0) {
    const out = [];
    for (const m of this.finditer(s, pos)) {
      if (this.groups === 0) out.push(m.group());
      else if (this.groups === 1) out.push(m.group(1) === null ? '' : m.group(1));
      else out.push(m.groups('')); // кортеж Python — массив
    }
    return out;
  }
  subn(repl, s, count = 0) {
    const f = typeof repl === 'function' ? repl : razobratShablon(repl, this);
    let out = '', last = 0, n = 0;
    for (const m of this.finditer(s)) {
      if (count && n >= count) break;
      const [a, b] = m.span();
      const v = f(m);
      if (typeof v !== 'string') throw new PyError('TypeError', 'expected str instance');
      out += s.slice(last, a) + v; last = b; n++;
    }
    return [out + s.slice(last), n];
  }
  sub(repl, s, count = 0) { return this.subn(repl, s, count)[0]; }
  split(s, maxsplit = 0) {
    const out = [];
    let last = 0, n = 0;
    for (const m of this.finditer(s)) {
      if (maxsplit && n >= maxsplit) break;
      const [a, b] = m.span();
      out.push(s.slice(last, a));
      for (const g of m.groups(null)) out.push(g);
      last = b; n++;
    }
    out.push(s.slice(last));
    return out;
  }
  toString() { return 're.compile(' + JSON.stringify(this.pattern) + ')'; }
}

metka(PyPattern, 'PyPattern');

function compile(pattern, flags = 0) {
  if (pattern instanceof PyPattern) {
    if (flags) throw new PyError('ValueError', 'cannot process flags argument with a compiled pattern');
    return pattern;
  }
  const k = flags + '\u0000' + pattern;
  let r = KESH.get(k);
  if (!r) { r = new PyPattern(pattern, flags); if (KESH.size > 512) KESH.clear(); KESH.set(k, r); }
  return r;
}

const search = (p, s, flags = 0) => compile(p, flags).search(s);
const match = (p, s, flags = 0) => compile(p, flags).match(s);
const fullmatch = (p, s, flags = 0) => compile(p, flags).fullmatch(s);
const findall = (p, s, flags = 0) => compile(p, flags).findall(s);
const finditer = (p, s, flags = 0) => compile(p, flags).finditer(s);
const sub = (p, repl, s, count = 0, flags = 0) => compile(p, flags).sub(repl, s, count);
const subn = (p, repl, s, count = 0, flags = 0) => compile(p, flags).subn(repl, s, count);
const split = (p, s, maxsplit = 0, flags = 0) => compile(p, flags).split(s, maxsplit);

// re.escape Python 3.7+
const SPEC = new Set('()[]{}?*+-|^$\\.&~# \t\n\r\v\f');
function escape(s) {
  let out = '';
  for (const ch of s) out += SPEC.has(ch) ? '\\' + ch : ch;
  return out;
}

// Только перевод: исходник для new RegExp(src, flags)
function toJs(pattern, flags = 0) {
  const t = perevesti(pattern, flags);
  return { source: t.src, flags: t.jsFlags };
}

module.exports = {
  I, IGNORECASE, M, MULTILINE, S, DOTALL, U, UNICODE, X, VERBOSE, A, ASCII,
  compile, search, match, fullmatch, findall, finditer, sub, subn, split, escape, toJs,
  PyPattern, PyMatch, WORD_CLASS: W, SPACE_CLASS: SP,
};
