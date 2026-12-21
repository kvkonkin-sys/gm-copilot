'use strict';
// Числа как у Python: round() к чётному, repr(float), str(), формат '%…' и format(x, spec).
// Эталон — Python 3.13. В JS одно число на int и float: где Python различает 1 и 1.0,
// значение float помечается обёрткой PyFloat (asFloat). Без пометки целое число — int.

// Метка класса sovm: instanceof узнаёт значение по символу Symbol.for('sovm.<Имя>'), а не по прототипу. В пакете
// несколько копий sovm (установщик, программы, «Ход работы» — каждая со своей), и значение одной копии — то же
// значение для другой. Подкласс без своей метки (Otkaz extends PyError) проверяется обычным instanceof.
function metka(cls, imya) {
  const m = Symbol.for('sovm.' + imya);
  Object.defineProperty(cls.prototype, m, { value: true });
  Object.defineProperty(cls, Symbol.hasInstance, {
    value: function (x) {
      if (this !== cls) return Function.prototype[Symbol.hasInstance].call(this, x);
      return x !== null && (typeof x === 'object' || typeof x === 'function') && x[m] === true;
    },
  });
  return cls;
}

class PyFloat {
  constructor(v) { this.v = Number(v); }
  valueOf() { return this.v; }
  toString() { return floatRepr(this.v); }
}
metka(PyFloat, 'PyFloat');
const asFloat = (x) => (x instanceof PyFloat ? x : new PyFloat(x));
const isFloat = (x) => x instanceof PyFloat;
const num = (x) => (x instanceof PyFloat ? x.v : x);

class PyError extends Error {
  constructor(type, msg) { super(msg); this.name = type; this.pyType = type; }
}
metka(PyError, 'PyError');

// |x| = mant * 2^e (точно), x конечное
function razlozhit(x) {
  const dv = new DataView(new ArrayBuffer(8));
  dv.setFloat64(0, x);
  const hi = dv.getUint32(0), lo = dv.getUint32(4);
  const sign = hi >>> 31;
  const ex = (hi >>> 20) & 0x7ff;
  let mant = (BigInt(hi & 0xfffff) << 32n) | BigInt(lo);
  let e;
  if (ex === 0) e = -1074; else { mant |= 1n << 52n; e = ex - 1075; }
  return { sign, mant, e };
}

// round_half_even(|x| * 10^n) — точно, BigInt
function masshtab(x, n) {
  const { sign, mant, e } = razlozhit(x);
  let N = mant, D = 1n;
  if (e >= 0) N <<= BigInt(e); else D <<= BigInt(-e);
  if (n >= 0) N *= 10n ** BigInt(n); else D *= 10n ** BigInt(-n);
  let q = N / D;
  const r2 = (N % D) * 2n;
  if (r2 > D || (r2 === D && (q & 1n) === 1n)) q += 1n;
  return { sign, q };
}

// round(x) и round(x, n) как у Python
function pyRound(x, n) {
  x = num(x);
  if (typeof x !== 'number') throw new PyError('TypeError', 'type ' + typeof x + " doesn't define __round__ method");
  if (n === undefined || n === null) {
    if (Number.isNaN(x)) throw new PyError('ValueError', 'cannot convert float NaN to integer');
    if (!Number.isFinite(x)) throw new PyError('OverflowError', 'cannot convert float infinity to integer');
    if (Number.isInteger(x)) return x === 0 ? 0 : x;
    const { sign, q } = masshtab(x, 0);
    const v = Number(q);
    return v === 0 ? 0 : (sign ? -v : v);
  }
  if (!Number.isInteger(n)) throw new PyError('TypeError', "'float' object cannot be interpreted as an integer");
  if (!Number.isFinite(x) || x === 0) return x;
  if (n > 323) return x;
  if (n < -308) return 0 * x;
  const { sign, q } = masshtab(x, n);
  let v = Number(q.toString() + 'e' + (-n));
  if (!Number.isFinite(v)) throw new PyError('OverflowError', 'rounded value too large to represent');
  // целое без пометки PyFloat — это int Python: у int нет «-0»
  if (v === 0 && Number.isInteger(x)) return 0;
  return sign ? -v : v;
}

// Кратчайшие цифры и порядок: x = 0.d1d2… * 10^(exp+1)
function cifry(x) {
  const s = Math.abs(x).toExponential();
  const [m, p] = s.split('e');
  return { digits: m.replace('.', ''), exp: Number(p) };
}

function nechislo(x, upper) {
  if (Number.isNaN(x)) return upper ? 'NAN' : 'nan';
  return (x < 0 ? '-' : '') + (upper ? 'INF' : 'inf');
}

// repr(float)
function floatRepr(x) {
  x = num(x);
  if (!Number.isFinite(x)) return nechislo(x);
  if (x === 0) return Object.is(x, -0) ? '-0.0' : '0.0';
  const minus = x < 0 ? '-' : '';
  const { digits, exp } = cifry(x);
  if (exp < -4 || exp >= 16) {
    const m = digits.length > 1 ? digits[0] + '.' + digits.slice(1) : digits;
    const pe = Math.abs(exp) < 10 ? '0' + Math.abs(exp) : String(Math.abs(exp));
    return minus + m + 'e' + (exp < 0 ? '-' : '+') + pe;
  }
  let s;
  if (exp < 0) s = '0.' + '0'.repeat(-exp - 1) + digits;
  else if (digits.length <= exp + 1) s = digits + '0'.repeat(exp + 1 - digits.length) + '.0';
  else s = digits.slice(0, exp + 1) + '.' + digits.slice(exp + 1);
  return minus + s;
}

// Целое значение как str(int)
function intStr(x) {
  if (typeof x === 'bigint') return x.toString();
  return BigInt(x).toString();
}

// Это int (а не float) в смысле Python?
function kakInt(x) {
  return typeof x === 'bigint' || (typeof x === 'number' && Number.isInteger(x) && !Object.is(x, -0));
}

// '%.nf' без знака: строка цифр |x|, округление к чётному на точном значении
function fixedAbs(x, n) {
  if (x === 0) return n > 0 ? '0.' + '0'.repeat(n) : '0';
  const { q } = masshtab(x, n);
  let s = q.toString();
  if (n === 0) return s;
  if (s.length <= n) s = '0'.repeat(n - s.length + 1) + s;
  return s.slice(0, s.length - n) + '.' + s.slice(s.length - n);
}

function gruppy(cel, sep) {
  let out = '';
  for (let i = cel.length; i > 0; i -= 3) out = cel.slice(Math.max(0, i - 3), i) + (out ? sep + out : '');
  return out;
}

function pyrepStr(s) {
  // repr(str) как у Python
  const q = s.includes("'") && !s.includes('"') ? '"' : "'";
  let out = q;
  for (const ch of s) {
    const c = ch.codePointAt(0);
    if (ch === q || ch === '\\') out += '\\' + ch;
    else if (ch === '\t') out += '\\t';
    else if (ch === '\n') out += '\\n';
    else if (ch === '\r') out += '\\r';
    else if (c < 0x20 || c === 0x7f) out += '\\x' + c.toString(16).padStart(2, '0');
    else if (c > 0x7f && /^[\p{C}\p{Zl}\p{Zp}\p{Zs}]$/u.test(ch)) {
      if (c <= 0xff) out += '\\x' + c.toString(16).padStart(2, '0');
      else if (c <= 0xffff) out += '\\u' + c.toString(16).padStart(4, '0');
      else out += '\\U' + c.toString(16).padStart(8, '0');
    } else out += ch;
  }
  return out + q;
}

// str(v) как у Python: None, True/False, int, float, str, PyDate и прочие с toString
function pyStr(v) {
  if (v === null || v === undefined) {
    if (v === undefined) throw new PyError('TypeError', 'undefined не бывает в Python');
    return 'None';
  }
  if (v === true) return 'True';
  if (v === false) return 'False';
  if (typeof v === 'string') return v;
  if (v instanceof PyFloat) return floatRepr(v.v);
  if (typeof v === 'bigint') return v.toString();
  if (typeof v === 'number') return kakInt(v) ? intStr(v) : floatRepr(v);
  if (typeof v === 'object' && typeof v.toString === 'function' && v.toString !== Object.prototype.toString
      && !Array.isArray(v)) return v.toString();
  throw new PyError('TypeError', 'pyStr: списки и словари не поддержаны');
}

function pyRepr(v) {
  if (typeof v === 'string') return pyrepStr(v);
  return pyStr(v);
}

function kInt(v, kod) {
  // int(v) для %d: отсечение к нулю
  if (typeof v === 'boolean') return v ? 1n : 0n;
  if (typeof v === 'bigint') return v;
  const x = num(v);
  if (typeof x !== 'number') throw new PyError('TypeError', '%' + kod + ' format: a real number is required, not ' + typeof v);
  if (Number.isNaN(x)) throw new PyError('ValueError', 'cannot convert float NaN to integer');
  if (!Number.isFinite(x)) throw new PyError('OverflowError', 'cannot convert float infinity to integer');
  return BigInt(Math.trunc(x));
}

function kFloat(v, kod) {
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'bigint') return Number(v);
  const x = num(v);
  if (typeof x !== 'number') throw new PyError('TypeError', 'must be real number, not ' + typeof v);
  return x;
}

// Знак + тело, ширина, выравнивание, заполнитель
function vystavit(minus, telo, o) {
  const znak = minus ? '-' : (o.sign === '+' ? '+' : o.sign === ' ' ? ' ' : '');
  let s = znak + telo;
  const w = o.width || 0;
  const len = [...s].length;
  if (len >= w) return s;
  const pad = w - len;
  if (o.zero && o.align === undefined) return znak + '0'.repeat(pad) + telo;
  const fill = o.fill || ' ';
  const align = o.align || o.defAlign;
  if (align === '<') return s + fill.repeat(pad);
  if (align === '^') return fill.repeat(Math.floor(pad / 2)) + s + fill.repeat(pad - Math.floor(pad / 2));
  if (align === '=') return znak + fill.repeat(pad) + telo;
  return fill.repeat(pad) + s;
}

// Тело числа по типу: d, f, F, '' (как str), с группировкой
function teloChisla(v, type, prec, grp) {
  const sep = grp || '';
  if (type === 'd') {
    const n = kInt(v, 'd');
    const a = (n < 0n ? -n : n).toString();
    return { minus: n < 0n, telo: sep ? gruppy(a, sep) : a };
  }
  const x = kFloat(v);
  const minus = x < 0 || Object.is(x, -0);
  if (!Number.isFinite(x)) return { minus: x < 0, telo: nechislo(Math.abs(x), type === 'F') };
  let s;
  if (type === 'f' || type === 'F') s = fixedAbs(Math.abs(x), prec === undefined ? 6 : prec);
  else s = floatRepr(Math.abs(x));
  if (sep) {
    const m = /^(\d+)(.*)$/.exec(s);
    s = gruppy(m[1], sep) + m[2];
  }
  return { minus, telo: s };
}

// format(value, spec) — для спецификаций вида ',', ',.2f', '.1f', '+.0f', '6.0f', '02d', '>8', 's'
function pyFormat(value, spec = '') {
  if (spec === '') return pyStr(value);
  const m = /^(?:([\s\S])?([<>=^]))?([+\- ])?(#)?(0)?(\d+)?([,_])?(?:\.(\d+))?([sdfF%])?$/u.exec(spec);
  if (!m) throw new PyError('ValueError', 'Invalid format specifier: ' + spec);
  const [, fill, align, sign, alt, zero, width, grp, prec, type0] = m;
  if (alt) throw new PyError('ValueError', "pyFormat: '#' не поддержан");
  const o = { fill, align, sign, zero: !!zero, width: width ? Number(width) : 0 };
  if (zero && !align) { o.fill = '0'; o.align = '='; }
  let type = type0 || '';
  if (typeof value === 'string' || type === 's') {
    if (typeof value === 'string' && type0 && type0 !== 's')
      throw new PyError('ValueError', "Unknown format code '" + type0 + "' for object of type 'str'");
    if (typeof value !== 'string') throw new PyError('ValueError', "Unknown format code 's' for number");
    if (sign || grp) throw new PyError('ValueError', 'Sign not allowed in string format specifier');
    let s = prec !== undefined ? [...value].slice(0, Number(prec)).join('') : value;
    o.defAlign = '<';
    const w = o.width; const len = [...s].length;
    if (len >= w) return s;
    const fl = o.fill || ' ', pad = w - len, al = o.align || '<';
    if (al === '<') return s + fl.repeat(pad);
    if (al === '^') return fl.repeat(Math.floor(pad / 2)) + s + fl.repeat(pad - Math.floor(pad / 2));
    return fl.repeat(pad) + s;
  }
  if (value === null || value === undefined) throw new PyError('TypeError', 'unsupported format string passed to NoneType.__format__');
  if (typeof value === 'boolean') value = value ? 1 : 0;
  if (type === '') type = kakInt(num(value)) && !(value instanceof PyFloat) ? 'd' : '';
  if (type === 'd' && (value instanceof PyFloat || !kakInt(num(value))))
    throw new PyError('ValueError', "Unknown format code 'd' for object of type 'float'");
  if (type === '' && prec !== undefined) throw new PyError('ValueError', 'pyFormat: точность без типа не поддержана');
  if (type === '%') {
    const x = kFloat(value) * 100;
    const t = teloChisla(x, 'f', prec === undefined ? 6 : Number(prec), grp);
    o.defAlign = '>';
    return vystavit(t.minus, t.telo + '%', o);
  }
  const t = teloChisla(value, type, prec === undefined ? undefined : Number(prec), grp);
  o.defAlign = '>';
  return vystavit(t.minus, t.telo, o);
}

// fmt % args как у Python. args — массив (кортеж) или объект/Map для %(имя)s.
function pyPercent(fmt, args) {
  let i = 0;
  const posled = Array.isArray(args) ? args : null;
  const slovar = posled ? null : args;
  const vzyat = (imya) => {
    if (imya !== undefined) {
      if (!slovar) throw new PyError('TypeError', 'format requires a mapping');
      const v = slovar instanceof Map ? slovar.get(imya) : slovar[imya];
      if (v === undefined && !(slovar instanceof Map ? slovar.has(imya) : imya in slovar)) throw new PyError('KeyError', imya);
      return v;
    }
    if (!posled) { if (i++ === 0) return args; throw new PyError('TypeError', 'not enough arguments for format string'); }
    if (i >= posled.length) throw new PyError('TypeError', 'not enough arguments for format string');
    return posled[i++];
  };
  const out = fmt.replace(/%(?:\(([^)]*)\))?([-+ 0#]*)(\*|\d+)?(?:\.(\*|\d+))?([diouxXeEfFgGcrsa%])/g,
    (all, imya, flagi, w, p, kod) => {
      if (kod === '%') return '%';
      if (w === '*') w = String(vzyat()); if (p === '*') p = String(vzyat());
      const v = vzyat(imya);
      const o = { width: w ? Number(w) : 0, sign: flagi.includes('+') ? '+' : flagi.includes(' ') ? ' ' : undefined,
        zero: flagi.includes('0') && !flagi.includes('-'), align: flagi.includes('-') ? '<' : undefined, defAlign: '>' };
      if (flagi.includes('#')) throw new PyError('ValueError', "pyPercent: '#' не поддержан");
      if (kod === 's' || kod === 'r' || kod === 'a') {
        let s = kod === 's' ? pyStr(v) : pyRepr(v);
        if (p !== undefined) s = [...s].slice(0, Number(p)).join('');
        return vystavit(false, s, { width: o.width, align: o.align || '>', fill: ' ' });
      }
      if (kod === 'd' || kod === 'i' || kod === 'u') {
        if (typeof v === 'string') throw new PyError('TypeError', '%d format: a real number is required, not str');
        const t = teloChisla(v, 'd');
        let telo = t.telo;
        if (p !== undefined && telo.length < Number(p)) telo = '0'.repeat(Number(p) - telo.length) + telo;
        return vystavit(t.minus, telo, o);
      }
      if (kod === 'f' || kod === 'F') {
        if (typeof v === 'string') throw new PyError('TypeError', 'must be real number, not str');
        const t = teloChisla(v, kod, p === undefined ? 6 : Number(p));
        if (!Number.isFinite(kFloat(v))) o.zero = false;
        return vystavit(t.minus, t.telo, o);
      }
      throw new PyError('ValueError', 'pyPercent: код %' + kod + ' не поддержан');
    });
  if (posled && i < posled.length) throw new PyError('TypeError', 'not all arguments converted during string formatting');
  return out;
}

module.exports = { metka, PyFloat, PyError, asFloat, isFloat, num, pyRound, floatRepr, pyStr, pyRepr, pyFormat, pyPercent,
  intStr, kakInt, fixedAbs };
