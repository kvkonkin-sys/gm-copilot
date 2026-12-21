'use strict';
// date, datetime, timedelta, timezone как у Python 3.13 — в объёме, который зовёт код навыков:
// арифметика дней и времени, isoformat/fromisoformat, strftime/strptime, фиксированные пояса,
// astimezone(), ZoneInfo (через Intl). Без Date-арифметики: календарь — свой, григорианский.
// Часы берутся из Date.now() — остановленные часы стенда подменяют их там.

const { PyError, pyRound, metka } = require('./chisla.cjs');

const US_DAY = 86400000000n;
const verr = (msg) => new PyError('ValueError', msg);
const pad = (n, w = 2) => String(n).padStart(w, '0');

const isLeap = (y) => y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);
const DIM = [0, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const dim = (y, m) => (m === 2 && isLeap(y) ? 29 : DIM[m]);

// ordinal: 0001-01-01 = 1 (как date.toordinal)
function toOrd(y, m, d) {
  const yy = y - 1;
  let n = yy * 365 + Math.floor(yy / 4) - Math.floor(yy / 100) + Math.floor(yy / 400);
  for (let k = 1; k < m; k++) n += dim(y, k);
  return n + d;
}
function fromOrd(n) {
  // Ход как в _pydatetime._ord2ymd
  n -= 1;
  const n400 = Math.floor(n / 146097); n -= n400 * 146097;
  const n100 = Math.floor(n / 36524); n -= n100 * 36524;
  const n4 = Math.floor(n / 1461); n -= n4 * 1461;
  const n1 = Math.floor(n / 365); n -= n1 * 365;
  let year = n400 * 400 + n100 * 100 + n4 * 4 + n1 + 1;
  if (n1 === 4 || n100 === 4) return [year - 1, 12, 31];
  let m = 1;
  while (n >= dim(year, m)) { n -= dim(year, m); m++; }
  return [year, m, n + 1];
}
const EPOCH_ORD = 719163; // 1970-01-01

function checkDate(y, m, d) {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) throw new PyError('TypeError', 'integer argument expected');
  if (y < 1 || y > 9999) throw verr('year ' + y + ' is out of range');
  if (m < 1 || m > 12) throw verr('month must be in 1..12');
  if (d < 1 || d > dim(y, m)) throw verr('day is out of range for month');
}

// ---------------------------------------------------------------- timedelta

class PyTimedelta {
  constructor({ days = 0, seconds = 0, microseconds = 0, milliseconds = 0, minutes = 0, hours = 0, weeks = 0 } = {}) {
    const chasti = [[days, 86400000000], [seconds, 1000000], [microseconds, 1], [milliseconds, 1000],
      [minutes, 60000000], [hours, 3600000000], [weeks, 604800000000]];
    let cel = 0n, drob = 0;
    for (const [v, f] of chasti) {
      if (typeof v !== 'number' || !Number.isFinite(v)) throw new PyError('TypeError', 'unsupported type for timedelta');
      const ip = Math.trunc(v);
      cel += BigInt(ip) * BigInt(f);
      drob += (v - ip) * f;
    }
    // к чётному — на всей сумме, а не на дробной части
    const di = Math.trunc(drob);
    const base = cel + BigInt(di);
    const chet = base % 2n;
    const total = base - chet + BigInt(pyRound(Number(chet) + (drob - di)));
    return PyTimedelta._izUs(total);
  }
  static _izUs(total) {
    const t = Object.create(PyTimedelta.prototype);
    let days = total / US_DAY, ost = total % US_DAY;
    if (ost < 0n) { ost += US_DAY; days -= 1n; }
    t._us = total;
    t.days = Number(days);
    t.seconds = Number(ost / 1000000n);
    t.microseconds = Number(ost % 1000000n);
    if (Math.abs(t.days) > 999999999) throw new PyError('OverflowError', 'days=' + t.days + '; must have magnitude <= 999999999');
    return t;
  }
  total_seconds() { return Number(this._us.toString() + 'e-6'); } // точное деление с одним округлением
  add(o) { return PyTimedelta._izUs(this._us + o._us); }
  sub(o) { return PyTimedelta._izUs(this._us - o._us); }
  neg() { return PyTimedelta._izUs(-this._us); }
  abs() { return this._us < 0n ? this.neg() : this; }
  mul(k) {
    if (Number.isInteger(k)) return PyTimedelta._izUs(this._us * BigInt(k));
    return new PyTimedelta({ microseconds: Number(this._us) * k });
  }
  valueOf() { return Number(this._us); }
  equals(o) { return o instanceof PyTimedelta && o._us === this._us; }
  toString() {
    const h = Math.floor(this.seconds / 3600), mi = Math.floor(this.seconds % 3600 / 60), s = this.seconds % 60;
    let out = h + ':' + pad(mi) + ':' + pad(s);
    if (this.microseconds) out += '.' + pad(this.microseconds, 6);
    if (this.days) out = this.days + ' day' + (Math.abs(this.days) !== 1 ? 's' : '') + ', ' + out;
    return out;
  }
}
metka(PyTimedelta, 'PyTimedelta');
const timedelta = (o) => new PyTimedelta(o);

// ---------------------------------------------------------------- пояса

function smeshchenie(td, sep) {
  // '+HH:MM[:SS[.ffffff]]'
  let us = td._us;
  const znak = us < 0n ? '-' : '+';
  if (us < 0n) us = -us;
  const s = Number(us / 1000000n), mk = Number(us % 1000000n);
  let out = znak + pad(Math.floor(s / 3600)) + sep + pad(Math.floor(s % 3600 / 60));
  if (s % 60 || mk) out += sep + pad(s % 60);
  if (mk) out += '.' + pad(mk, 6);
  return out;
}

class PyTimezone {
  constructor(offset, name = null) {
    if (!(offset instanceof PyTimedelta)) throw new PyError('TypeError', 'offset must be a timedelta');
    if (offset._us <= -US_DAY || offset._us >= US_DAY) throw verr('offset must be a timedelta strictly between -timedelta(hours=24) and timedelta(hours=24).');
    this._offset = offset; this._name = name;
  }
  utcoffset() { return this._offset; }
  tzname() {
    if (this._name !== null) return this._name;
    if (this._offset._us === 0n) return 'UTC';
    return 'UTC' + smeshchenie(this._offset, ':');
  }
  toString() { return this.tzname(); }
}
metka(PyTimezone, 'PyTimezone');
const timezone = (offset, name) => new PyTimezone(offset, name);
const UTC = new PyTimezone(new PyTimedelta({}));
timezone.utc = UTC;

// Смещение пояса IANA в мс для момента UTC (мс)
const INTL = new Map();
function smeshchenieIana(key, ms) {
  let f = INTL.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: key, hourCycle: 'h23', year: 'numeric', month: 'numeric',
      day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', era: 'short' });
    INTL.set(key, f);
  }
  const ch = {};
  for (const p of f.formatToParts(new Date(ms))) ch[p.type] = p.value;
  let y = Number(ch.year);
  if (ch.era === 'BC' || ch.era === 'B') y = 1 - y;
  const stena = (toOrd(y, Number(ch.month), Number(ch.day)) - EPOCH_ORD) * 86400000
    + Number(ch.hour) * 3600000 + Number(ch.minute) * 60000 + Number(ch.second) * 1000;
  return stena - (ms - (((ms % 1000) + 1000) % 1000));
}

// ZoneInfo(key) как у Python на этой машине. Intl находит имя без учёта регистра, Python — по файлу базы поясов:
// на Windows база — пакет tzdata (папки — пакеты Python, регистр различают; файл — без учёта регистра: «Asia/KOLKATA»
// есть, «asia/kolkata» — нет); на macOS файлы /usr/share/zoneinfo — без учёта регистра; на Linux — с учётом.
const WIN_TZ = process.platform === 'win32';
const PAPKI_TZDATA = new Set(['Africa', 'America', 'America/Argentina', 'America/Indiana', 'America/Kentucky',
  'America/North_Dakota', 'Antarctica', 'Arctic', 'Asia', 'Atlantic', 'Australia', 'Brazil', 'Canada', 'Chile', 'Etc',
  'Europe', 'Indian', 'Mexico', 'Pacific', 'US']);
const neNaydeno = (key) => new PyError('ZoneInfoNotFoundError', "'No time zone found with key " + key + "'");

// _validate_tzfile_path: ключ — нормализованный относительный путь внутри базы поясов
function proveritKlyuch(key) {
  const abs = WIN_TZ ? /^(?:[A-Za-z]:[\\/]|[\\/]{2}[^\\/])/.test(key) : key.startsWith('/');
  if (abs) throw verr('ZoneInfo keys may not be absolute paths, got: ' + key);
  const ospath = require('./ospath.cjs');
  const norm = ospath.normpath(key);
  if ([...norm].length !== [...key].length) throw verr('ZoneInfo keys must be normalized relative paths, got: ' + key);
  const baza = WIN_TZ ? '_\\' : '_/';
  if (!ospath.normpath(ospath.join(baza, norm)).startsWith(baza)) {
    throw verr('ZoneInfo keys must refer to subdirectories of TZPATH, got: ' + key);
  }
}

class PyZoneInfo {
  constructor(key) {
    if (typeof key !== 'string') throw new PyError('TypeError', 'expected str, bytes or os.PathLike object');
    proveritKlyuch(key);
    // Windows: до последнего «/» — пакет tzdata (точно по регистру), после — путь к файлу: «\\» в нём — тоже папка,
    // регистр не важен, точки и пробелы в конце части Windows отбрасывает («Europe/Moscow » — есть)
    let iskat = key;
    if (WIN_TZ) {
      const i = key.lastIndexOf('/');
      if (i >= 0 && !PAPKI_TZDATA.has(key.slice(0, i))) throw neNaydeno(key);
      const fayl = key.slice(i + 1).split('\\').map((c) => c.replace(/[. ]+$/, ''));
      if (fayl[fayl.length - 1] === '') throw new PyError('PermissionError', '[Errno 13] Permission denied');
      iskat = (i >= 0 ? key.slice(0, i) + '/' : '') + fayl.join('/');
    }
    let imya;
    try { imya = new Intl.DateTimeFormat('en-US', { timeZone: iskat }).resolvedOptions().timeZone; } catch (e) {
      throw neNaydeno(key);
    }
    // Linux: регистр различается везде; Intl отдаёт имя в своём регистре (или каноническое имя синонима)
    if (process.platform === 'linux' && imya !== key && imya.toLowerCase() === key.toLowerCase()) throw neNaydeno(key);
    this.key = key;
    this._iana = iskat;
  }
  _poUtc(msUtc) { return new PyTimedelta({ milliseconds: smeshchenieIana(this._iana, msUtc) }); }
  utcoffset(dt) {
    // fold=0: в неоднозначный и пропущенный час — смещение до перехода
    const stena = dt._stenaMs();
    const doo = smeshchenieIana(this._iana, stena - 86400000);
    const posle = smeshchenieIana(this._iana, stena + 86400000);
    let o = doo;
    if (doo !== posle) {
      if (smeshchenieIana(this._iana, stena - doo) === doo) o = doo;
      else if (smeshchenieIana(this._iana, stena - posle) === posle) o = posle;
      else o = doo;
    }
    return new PyTimedelta({ milliseconds: o });
  }
  tzname() { return null; }
  toString() { return this.key; }
}
metka(PyZoneInfo, 'PyZoneInfo');
const ZoneInfo = (key) => new PyZoneInfo(key);

// Местный пояс машины: смещение для момента UTC (мс)
function mestnoeMs(msUtc) { return -new Date(msUtc).getTimezoneOffset() * 60000; }

// ---------------------------------------------------------------- strftime

const DNI = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const MES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October',
  'November', 'December'];

function strftime(o, fmt) {
  // o: {year, month, day, hour, minute, second, microsecond, weekday(), tz-строки}
  return fmt.replace(/%(.)/gs, (all, c) => {
    switch (c) {
      case 'Y': return String(o.year).padStart(4, '0');
      case 'y': return pad(o.year % 100);
      case 'm': return pad(o.month);
      case 'd': return pad(o.day);
      case 'H': return pad(o.hour);
      case 'I': return pad(o.hour % 12 || 12);
      case 'p': return o.hour < 12 ? 'AM' : 'PM';
      case 'M': return pad(o.minute);
      case 'S': return pad(o.second);
      case 'f': return pad(o.microsecond, 6);
      case 'j': return pad(toOrd(o.year, o.month, o.day) - toOrd(o.year, 1, 1) + 1, 3);
      case 'a': return DNI[o.wd].slice(0, 3);
      case 'A': return DNI[o.wd];
      case 'b': return MES[o.month - 1].slice(0, 3);
      case 'B': return MES[o.month - 1];
      case 'w': return String((o.wd + 1) % 7);
      case 'u': return String(o.wd + 1);
      case 'z': return o.off ? smeshchenie(o.off, '') : '';
      case 'Z': return o.tzname || '';
      case '%': return '%';
      default: throw verr('strftime: директива %' + c + ' не поддержана');
    }
  });
}

// ---------------------------------------------------------------- date

class PyDate {
  constructor(year, month, day) {
    checkDate(year, month, day);
    this.year = year; this.month = month; this.day = day;
  }
  static fromordinal(n) {
    if (n < 1 || n > 3652059) throw verr('ordinal must be >= 1');
    const [y, m, d] = fromOrd(n); return new PyDate(y, m, d);
  }
  static today() { const t = PyDateTime.now(); return new PyDate(t.year, t.month, t.day); }
  static fromisoformat(s) {
    if (typeof s !== 'string') throw new PyError('TypeError', 'fromisoformat: argument must be str');
    const B = utf8Iso(s);
    const len = B ? B.length - 1 : 0;
    const r = B && (len === 7 || len === 8 || len === 10) ? razborDaty(B, len) : null;
    if (!r) throw verr('Invalid isoformat string: ' + pyStrRepr(s));
    return new PyDate(r.y, r.m, r.d);
  }
  toordinal() { return toOrd(this.year, this.month, this.day); }
  weekday() { return (this.toordinal() + 6) % 7; }
  isoweekday() { return this.weekday() + 1; }
  isoformat() { return String(this.year).padStart(4, '0') + '-' + pad(this.month) + '-' + pad(this.day); }
  toString() { return this.isoformat(); }
  toJSON() { return this.isoformat(); }
  replace({ year = this.year, month = this.month, day = this.day } = {}) { return new PyDate(year, month, day); }
  add(td) {
    const n = this.toordinal() + td.days;
    if (n < 1 || n > 3652059) throw new PyError('OverflowError', 'date value out of range');
    return PyDate.fromordinal(n);
  }
  sub(o) {
    if (o instanceof PyTimedelta) return this.add(o.neg());
    if (o instanceof PyDateTime || !(o instanceof PyDate)) throw new PyError('TypeError', 'unsupported operand type(s) for -');
    return new PyTimedelta({ days: this.toordinal() - o.toordinal() });
  }
  valueOf() { return this.toordinal(); }
  equals(o) { return o instanceof PyDate && !(o instanceof PyDateTime) && +o === +this; }
  strftime(fmt) {
    return strftime({ year: this.year, month: this.month, day: this.day, hour: 0, minute: 0, second: 0,
      microsecond: 0, wd: this.weekday(), off: null, tzname: '' }, fmt);
  }
}
metka(PyDate, 'PyDate');
const date = (y, m, d) => new PyDate(y, m, d);

// ---------------------------------------------------------------- datetime

function pyStrRepr(s) { return "'" + s.replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'"; }

class PyDateTime extends PyDate {
  constructor(year, month, day, hour = 0, minute = 0, second = 0, microsecond = 0, tzinfo = null) {
    super(year, month, day);
    const chk = (v, hi, imya) => {
      if (!Number.isInteger(v)) throw new PyError('TypeError', 'integer argument expected');
      if (v < 0 || v > hi) throw verr(imya + ' must be in 0..' + hi);
    };
    chk(hour, 23, 'hour'); chk(minute, 59, 'minute'); chk(second, 59, 'second'); chk(microsecond, 999999, 'microsecond');
    this.hour = hour; this.minute = minute; this.second = second; this.microsecond = microsecond;
    this.tzinfo = tzinfo;
  }
  static _izOrdUs(ord, us, tz) {
    // us — мкс от полуночи (BigInt, может выйти за сутки)
    let dn = us / US_DAY, ost = us % US_DAY;
    if (ost < 0n) { ost += US_DAY; dn -= 1n; }
    const n = ord + Number(dn);
    if (n < 1 || n > 3652059) throw new PyError('OverflowError', 'date value out of range');
    const [y, m, d] = fromOrd(n);
    const s = Number(ost / 1000000n), mk = Number(ost % 1000000n);
    return new PyDateTime(y, m, d, Math.floor(s / 3600), Math.floor(s % 3600 / 60), s % 60, mk, tz);
  }
  _usDnya() { return BigInt(((this.hour * 60 + this.minute) * 60 + this.second)) * 1000000n + BigInt(this.microsecond); }
  _stenaUs() { return BigInt(this.toordinal() - EPOCH_ORD) * US_DAY + this._usDnya(); }
  _stenaMs() { return Number(this._stenaUs() / 1000n); }
  utcoffset() {
    if (!this.tzinfo) return null;
    return this.tzinfo instanceof PyTimezone ? this.tzinfo.utcoffset() : this.tzinfo.utcoffset(this);
  }
  tzname() {
    if (!this.tzinfo) return null;
    if (this.tzinfo instanceof PyZoneInfo) {
      const f = new Intl.DateTimeFormat('en-US', { timeZone: this.tzinfo._iana || this.tzinfo.key, timeZoneName: 'short' });
      const p = f.formatToParts(new Date(Number(this._utcUs() / 1000n))).find((x) => x.type === 'timeZoneName');
      return p ? p.value : null;
    }
    return this.tzinfo.tzname(this);
  }
  // мкс UTC от эпохи; наивное — как местное время машины
  _utcUs() {
    const off = this.utcoffset();
    if (off) return this._stenaUs() - off._us;
    return this._stenaUs() - BigInt(mestnoeDlyaStenyMs(this._stenaMs())) * 1000n;
  }
  static now(tz = null) {
    const ms = Date.now();
    const us = BigInt(ms) * 1000n;
    if (tz) return PyDateTime._izUtcUs(us, UTC).astimezone(tz);
    return PyDateTime._izUtcUs(us + BigInt(mestnoeMs(ms)) * 1000n, null);
  }
  static today() { return PyDateTime.now(); }
  static _izUtcUs(us, tz) { // us — стена в мкс от эпохи
    let dn = us / US_DAY, ost = us % US_DAY;
    if (ost < 0n) { ost += US_DAY; dn -= 1n; }
    return PyDateTime._izOrdUs(EPOCH_ORD + Number(dn), ost, tz);
  }
  static fromtimestamp(ts, tz = null) {
    let ip = Math.floor(ts);
    let fr = pyRound((ts - ip) * 1e6);
    if (fr >= 1000000) { ip += 1; fr -= 1000000; }
    const us = BigInt(ip) * 1000000n + BigInt(fr);
    if (tz) return PyDateTime._izUtcUs(us, UTC).astimezone(tz);
    return PyDateTime._izUtcUs(us + BigInt(mestnoeMs(ip * 1000)) * 1000n, null);
  }
  static combine(d, t = null, tz = null) {
    return new PyDateTime(d.year, d.month, d.day, 0, 0, 0, 0, tz);
  }
  static fromisoformat(s) {
    // CPython 3.13 datetime_fromisoformat: разделитель — любой один знак (суррогат на месте 7, 8 или 10 — тоже),
    // дробь — у любой части времени, пояс — без проверки минут и секунд (+04:60 — это +05:00), «Z» — последним
    if (typeof s !== 'string') throw new PyError('TypeError', 'fromisoformat: argument must be str');
    const bad = () => verr('Invalid isoformat string: ' + pyStrRepr(s));
    const kp = [...s];
    if (kp.length < 7) throw bad();
    for (const pos of [7, 8, 10]) {
      if (pos > kp.length) break;
      if (pos < kp.length && RX_SURROGAT.test(kp[pos])) { kp[pos] = 'T'; break; }
    }
    const B = utf8Iso(kp.join(''));
    if (!B) throw bad();
    const len = B.length - 1;
    const sep = mestoRazdelitelya(B, len);
    const r = razborDaty(B, sep);
    if (!r) throw bad();
    let t = { rv: 0, vals: [0, 0, 0], us: 0 }, tz = null;
    if (len > sep) {
      // разделитель не ASCII: CPython шагает на длину знака UTF-8 по старшим битам первого байта
      const b0 = B[sep];
      const shag = (b0 & 0x80) === 0 ? 1 : (b0 & 0xf0) === 0xe0 ? 3 : (b0 & 0xf0) === 0xf0 ? 4 : 2;
      t = razborVremeni(B, sep + shag, len);
      if (t.rv < 0) throw bad();
      if (t.rv === 1) {
        if (t.tzSek === 0) tz = UTC;   // как CPython: при нулевом смещении доли секунды не смотрятся
        else tz = new PyTimezone(new PyTimedelta({ seconds: t.tzSek, microseconds: t.tzUs }));
      }
    }
    const [hh, mm, ss] = t.vals;
    return new PyDateTime(r.y, r.m, r.d, hh, mm, ss, t.us, tz);
  }
  static strptime(s, fmt) { return strptime(s, fmt); }
  date() { return new PyDate(this.year, this.month, this.day); }
  replace(o = {}) {
    const g = (k) => (k in o ? o[k] : this[k]);
    return new PyDateTime(g('year'), g('month'), g('day'), g('hour'), g('minute'), g('second'), g('microsecond'), g('tzinfo'));
  }
  add(td) {
    if (!(td instanceof PyTimedelta)) throw new PyError('TypeError', 'unsupported operand type(s) for +');
    return PyDateTime._izOrdUs(this.toordinal(), this._usDnya() + td._us, this.tzinfo);
  }
  sub(o) {
    if (o instanceof PyTimedelta) return this.add(o.neg());
    if (!(o instanceof PyDateTime)) throw new PyError('TypeError', 'unsupported operand type(s) for -');
    const a = this.utcoffset(), b = o.utcoffset();
    if (!!a !== !!b) throw new PyError('TypeError', "can't subtract offset-naive and offset-aware datetimes");
    const x = this._stenaUs() - (a ? a._us : 0n), y = o._stenaUs() - (b ? b._us : 0n);
    return PyTimedelta._izUs(x - y);
  }
  astimezone(tz = null) {
    const us = this._utcUs();
    if (tz === null) {
      const ms = Number(us / 1000n);
      const off = new PyTimedelta({ milliseconds: mestnoeMs(ms) });
      return PyDateTime._izUtcUs(us + off._us, new PyTimezone(off));
    }
    if (tz instanceof PyZoneInfo) {
      const off = smeshchenieIana(tz._iana || tz.key, Number(us / 1000n));
      return PyDateTime._izUtcUs(us + BigInt(off) * 1000n, tz);
    }
    return PyDateTime._izUtcUs(us + tz.utcoffset(null)._us, tz);
  }
  timestamp() { return Number(this._utcUs().toString() + 'e-6'); }
  valueOf() {
    const off = this.utcoffset();
    const us = off ? this._stenaUs() - off._us : this._stenaUs();
    return Number(us) / 1e6;
  }
  equals(o) {
    if (!(o instanceof PyDateTime)) return false;
    if (!!this.utcoffset() !== !!o.utcoffset()) return false;
    return this.sub(o)._us === 0n;
  }
  isoformat(sep = 'T', timespec = 'auto') {
    let t;
    const hms = pad(this.hour) + ':' + pad(this.minute) + ':' + pad(this.second);
    switch (timespec) {
      case 'auto': t = hms + (this.microsecond ? '.' + pad(this.microsecond, 6) : ''); break;
      case 'hours': t = pad(this.hour); break;
      case 'minutes': t = pad(this.hour) + ':' + pad(this.minute); break;
      case 'seconds': t = hms; break;
      case 'milliseconds': t = hms + '.' + pad(Math.floor(this.microsecond / 1000), 3); break;
      case 'microseconds': t = hms + '.' + pad(this.microsecond, 6); break;
      default: throw verr('Unknown timespec value');
    }
    const off = this.utcoffset();
    return super.isoformat() + sep + t + (off ? smeshchenie(off, ':') : '');
  }
  toString() { return this.isoformat(' '); }
  toJSON() { return this.isoformat(); }
  strftime(fmt) {
    return strftime({ year: this.year, month: this.month, day: this.day, hour: this.hour, minute: this.minute,
      second: this.second, microsecond: this.microsecond, wd: this.weekday(), off: this.utcoffset(),
      tzname: this.tzname() }, fmt);
  }
}

metka(PyDateTime, 'PyDateTime');
// местное смещение для наивного времени «по стене»: ищем момент UTC с этой стеной
function mestnoeDlyaStenyMs(stena) {
  const a = mestnoeMs(stena - 86400000), b = mestnoeMs(stena + 86400000);
  if (a === b) return a;
  if (mestnoeMs(stena - a) === a) return a;
  if (mestnoeMs(stena - b) === b) return b;
  return a;
}

const datetime = (...a) => new PyDateTime(...a);

// ---------------------------------------------------------------- разбор ISO как CPython 3.13
// Перенос _datetimemodule.c (parse_isoformat_date, _find_isoformat_datetime_separator, parse_isoformat_time,
// parse_hh_mm_ss_ff) на байтах UTF-8 с нулём в конце: C читает до '\0', поэтому NUL в строке — тоже конец.

const RX_SURROGAT = /\p{Cs}/u;
// Строка → байты UTF-8 + 0; одиночный суррогат (UnicodeEncodeError у CPython) — null
function utf8Iso(s) {
  if (RX_SURROGAT.test(s)) return null;
  return Buffer.concat([Buffer.from(s, 'utf8'), Buffer.from([0])]);
}
const cifraB = (b) => b >= 0x30 && b <= 0x39;
// parse_digits: n цифр с места p → { p, v } или null
function cifryB(B, p, n) {
  let v = 0;
  for (let k = 0; k < n; k++) {
    if (!cifraB(B[p + k])) return null;
    v = v * 10 + (B[p + k] - 0x30);
  }
  return { p: p + n, v };
}

function mestoRazdelitelya(B, len) {
  if (len === 7) return 7;
  if (B[4] === 0x2d) {
    if (B[5] === 0x57) {
      if (len < 8) return -1;
      if (len > 8 && B[8] === 0x2d) {
        if (len === 9) return -1;
        if (len > 10 && cifraB(B[10])) return 8;
        return 10;
      }
      return 8;
    }
    return 10;
  }
  if (B[4] === 0x57) {
    let idx = 7;
    for (; idx < len; idx++) if (!cifraB(B[idx])) break;
    if (idx < 9) return idx;
    return idx % 2 === 0 ? 7 : 8;
  }
  return 8;
}

// parse_isoformat_date: { y, m, d } или null (у CPython — код < 0). Проверка дня и месяца — в конструкторе даты.
function razborDaty(B, len) {
  let r = cifryB(B, 0, 4);
  if (!r) return null;
  const y = r.v;
  let p = r.p;
  const sSep = B[p] === 0x2d;
  if (sSep) p++;
  if (B[p] === 0x57) {
    p++;
    r = cifryB(B, p, 2);
    if (!r) return null;
    const w = r.v;
    p = r.p;
    let den = 1;
    if (p < len) {
      if (sSep && B[p++] !== 0x2d) return null;
      r = cifryB(B, p, 1);
      if (!r) return null;
      den = r.v;
    }
    return nedelya(y, w, den);
  }
  r = cifryB(B, p, 2);
  if (!r) return null;
  const m = r.v;
  p = r.p;
  if (sSep && B[p++] !== 0x2d) return null;
  r = cifryB(B, p, 2);
  if (!r) return null;
  return { y, m, d: r.v };
}

// iso_to_ymd: неделя ISO → дата; год, неделя или день вне пределов — null
function nedelya(y, w, d) {
  if (y < 1 || y > 9999) return null;
  if (w <= 0 || w >= 53) {
    const jan1 = (toOrd(y, 1, 1) + 6) % 7;
    if (!(w === 53 && (jan1 === 3 || (jan1 === 2 && isLeap(y))))) return null;
  }
  if (d <= 0 || d >= 8) return null;
  const jan4 = toOrd(y, 1, 4);
  const [yy, mm, dd] = fromOrd(jan4 - (jan4 + 6) % 7 + (w - 1) * 7 + d - 1);
  return { y: yy, m: mm, d: dd };
}

// parse_hh_mm_ss_ff: { rv, vals, us }; rv 0 — конец строки, 1 — после разбора ещё что-то есть, < 0 — ошибка
function chchMmSsFf(B, p, pEnd) {
  const vals = [0, 0, 0];
  let us = 0, sSep = true;
  for (let i = 0; i < 3; i++) {
    const r = cifryB(B, p, 2);
    if (!r) return { rv: -3 };
    vals[i] = r.v;
    p = r.p;
    const c = B[p++];
    if (i === 0) sSep = c === 0x3a;
    if (p >= pEnd) return { rv: c !== 0 ? 1 : 0, vals, us };
    if (sSep && c === 0x3a) continue;
    if (c === 0x2e || c === 0x2c) break;
    if (!sSep) p -= 1;
    else return { rv: -4 };
  }
  const ost = pEnd - p, n = ost >= 6 ? 6 : ost;
  const r = cifryB(B, p, n);
  if (!r) return { rv: -3 };
  us = n > 0 && n < 6 ? r.v * [100000, 10000, 1000, 100, 10][n - 1] : r.v;
  p = r.p;
  while (cifraB(B[p])) p++;
  return { rv: B[p] !== 0 ? 1 : 0, vals, us };
}

// parse_isoformat_time: { rv: 0 | 1, vals, us, tzSek, tzUs } (1 — с поясом) или { rv < 0 }
function razborVremeni(B, p, pEnd) {
  let tz = p;
  do {
    if (B[tz] === 0x5a || B[tz] === 0x2b || B[tz] === 0x2d) break;
  } while (++tz < pEnd);
  const t = chchMmSsFf(B, p, tz);
  if (t.rv < 0) return t;
  if (tz === pEnd) return t.rv === 1 ? { rv: -5 } : t;
  if (B[tz] === 0x5a) return B[tz + 1] !== 0 ? { rv: -5 } : Object.assign(t, { rv: 1, tzSek: 0, tzUs: 0 });
  const znak = B[tz] === 0x2d ? -1 : 1;
  const z = chchMmSsFf(B, tz + 1, pEnd);
  if (z.rv !== 0) return { rv: -5 };
  return Object.assign(t, { rv: 1, tzSek: znak * (z.vals[0] * 3600 + z.vals[1] * 60 + z.vals[2]), tzUs: znak * z.us });
}

// ---------------------------------------------------------------- strptime

const STRP = {
  d: '(3[01]|[12]\\d|0[1-9]|[1-9]| [1-9])', m: '(1[0-2]|0[1-9]|[1-9])', Y: '(\\d\\d\\d\\d)', y: '(\\d\\d)',
  H: '(2[0-3]|[0-1]\\d|\\d)', M: '([0-5]\\d|\\d)', S: '(6[0-1]|[0-5]\\d|\\d)', f: '([0-9]{1,6})',
  j: '(36[0-6]|3[0-5]\\d|[12]\\d\\d|0[1-9]\\d|00[1-9]|[1-9]\\d|0[1-9]|[1-9])',
  z: '([+-]\\d\\d:?[0-5]\\d(?::?[0-5]\\d(?:\\.\\d{1,6})?)?|Z)',
};
function strptime(s, fmt) {
  let src = '';
  const kody = [];
  for (let i = 0; i < fmt.length; i++) {
    const c = fmt[i];
    if (c === '%') {
      const k = fmt[++i];
      if (k === '%') { src += '%'; continue; }
      if (!(k in STRP)) throw verr("strptime: директива '%" + k + "' не поддержана");
      if (kody.includes(k)) throw new PyError('re.error', 'redefinition of group name');
      src += STRP[k]; kody.push(k);
    } else if (/\s/.test(c)) {
      while (i + 1 < fmt.length && /\s/.test(fmt[i + 1])) i++;
      src += '\\s+';
    } else src += c.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&');
  }
  const m = new RegExp('^' + src, 'i').exec(s);
  if (!m) throw verr("time data " + pyStrRepr(s) + " does not match format " + pyStrRepr(fmt));
  if (m[0].length !== s.length) throw verr('unconverted data remains: ' + s.slice(m[0].length));
  const v = {};
  kody.forEach((k, j) => { v[k] = m[j + 1]; });
  let year = 1900, month = 1, day = 1;
  if (v.Y) year = Number(v.Y);
  else if (v.y) { const yy = Number(v.y); year = yy <= 68 ? 2000 + yy : 1900 + yy; }
  if (v.m) month = Number(v.m);
  if (v.d) day = Number(v.d.trim());
  if (v.j && !v.m && !v.d) {
    const [yy, mm, dd] = fromOrd(toOrd(year, 1, 1) + Number(v.j) - 1); year = yy; month = mm; day = dd;
  }
  let tz = null;
  if (v.z) {
    if (v.z.toUpperCase() === 'Z') tz = UTC;
    else {
      const z = /^([+-])(\d\d):?(\d\d)(?::?(\d\d)(?:\.(\d{1,6}))?)?$/.exec(v.z);
      const k = z[1] === '-' ? -1 : 1;
      const off = new PyTimedelta({ hours: k * Number(z[2]), minutes: k * Number(z[3]), seconds: k * Number(z[4] || 0),
        microseconds: k * Number((z[5] || '').padEnd(6, '0') || 0) });
      tz = new PyTimezone(off);
    }
  }
  const sec = Number(v.S || 0);
  return new PyDateTime(year, month, day, Number(v.H || 0), Number(v.M || 0), sec === 61 ? 61 : sec,
    v.f ? Number(v.f.padEnd(6, '0')) : 0, tz);
}

module.exports = {
  PyDate, PyDateTime, PyTimedelta, PyTimezone, PyZoneInfo,
  date, datetime, timedelta, timezone, UTC, ZoneInfo, strptime, isLeap, daysInMonth: dim,
};
