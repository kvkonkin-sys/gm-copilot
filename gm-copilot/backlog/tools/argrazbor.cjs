'use strict';
// Разбор командной строки, как argparse Python 3.13 (эталон — Lib/argparse.py 3.13.5, сверка — js/sluchai/w1-11-backlog
// стендом js/stend/sverka.cjs). Перенесена только та часть, которой пользуются программы-входы ядра:
//   - позиционные аргументы с одним значением (nargs None), с выбором choices или без;
//   - ключи «--ключ значение» (одно значение, store) и флаги (action 'store_true');
//   - ключ -h/--help (печать справки и выход 0);
//   - сокращения ключей (allow_abbrev), «--ключ=значение», «--», отрицательные числа и значения с пробелом
//     как позиционные, склейка коротких ключей («-hx»).
// Ошибку разбора, как ArgumentParser.error, получает error(сообщение): по умолчанию — бросает OshibkaRazbora
// (pyType 'ArgumentError'); программа-вход подменяет её, как _Razbor в backlog.py. Тексты сообщений — те же.
//
// Чем отличается от argparse:
//   - справку (format_help) программа передаёт готовым текстом (pomoshch): форматтер argparse не перенесён, а имя
//     программы в справке у Python и JS разное (backlog.py / backlog.cjs) — сверить её байт в байт нельзя;
//   - -h/--help бросает SystemExit (kod 0) после печати справки, как parser.exit(); ловит его запускатель программы.
const os = require('os');
const path = require('path');
const fs = require('fs');

function sovmPut() {  // как в launch.cjs: в пакете — tools/sovm, в исходниках — js/sovm репозитория
  const vPakete = path.join(__dirname, 'sovm', 'sovm.cjs');
  if (fs.existsSync(vPakete) || fs.existsSync(path.join(__dirname, '..', '..', 'python.txt'))) return vPakete;
  return path.join(__dirname, '..', '..', '..', 'js', 'sovm', 'sovm.cjs');
}
const { pyRepr } = require(sovmPut());

class OshibkaRazbora extends Error {
  constructor(msg) { super(msg); this.name = 'ArgumentError'; this.pyType = 'ArgumentError'; }
}

class SystemExit extends Error {
  constructor(kod) { super(String(kod)); this.name = 'SystemExit'; this.pyType = 'SystemExit'; this.kod = kod; }
}

// ArgumentError(action, msg): «argument <имя>: <msg>»; без действия — только msg
function oshibka(d, msg) {
  return new OshibkaRazbora(d ? 'argument ' + imyaDeystviya(d) + ': ' + msg : msg);
}

// _get_action_name: ключи через «/», иначе dest, иначе {выбор}
function imyaDeystviya(d) {
  if (d.klyuchi.length) return d.klyuchi.join('/');
  if (d.dest) return d.dest;
  return '{' + d.choices.join(',') + '}';
}

// _negative_number_matcher: \d у Python — любая десятичная цифра Юникода
const RX_CHISLO = /^-\p{Nd}+$|^-\p{Nd}*\.\p{Nd}+$/u;

// partition('=') Python
function razdelit(s) {
  const i = s.indexOf('=');
  return i < 0 ? [s, '', ''] : [s.slice(0, i), '=', s.slice(i + 1)];
}

class Razbor {
  constructor(prog, pomoshch) {
    this.prog = prog;
    this.pomoshch = pomoshch || '';
    this.deystviya = [];
    this.klyuchi = new Map();  // _option_string_actions: порядок добавления
    this.add_argument('-h', '--help', { action: 'help' });
  }

  /** add_argument('имя' | '-к', '--ключ'…, {choices, default, action: 'store' | 'store_true' | 'help'}). */
  add_argument(...a) {
    const o = a.length && typeof a[a.length - 1] === 'object' ? a.pop() : {};
    const pozicionnyy = !a[0].startsWith('-');
    const action = o.action || 'store';
    const d = {
      klyuchi: pozicionnyy ? [] : a.slice(),
      dest: pozicionnyy ? a[0] : (a.find((k) => k.startsWith('--')) || a[0]).replace(/^-+/, '').replace(/-/g, '_'),
      choices: o.choices || null,
      action,
      nargs: action === 'store' ? 1 : 0,
      default: action === 'store_true' ? false : action === 'help' ? undefined : (o.default === undefined ? null : o.default),
    };
    this.deystviya.push(d);
    for (const k of d.klyuchi) this.klyuchi.set(k, d);
    return d;
  }

  error(message) {
    throw new OshibkaRazbora(message);
  }

  parse_args(args) {
    let ns, extras;
    try {
      [ns, extras] = this._razobrat(args);
    } catch (e) {
      if (e instanceof OshibkaRazbora) return this.error(e.message);
      throw e;
    }
    if (extras.length) return this.error('unrecognized arguments: ' + extras.join(' '));
    return ns;
  }

  // _parse_optional: null — позиционный; иначе список [действие | null, ключ, sep, явное значение]
  _klyuch(s) {
    if (!s || s[0] !== '-') return null;
    if (this.klyuchi.has(s)) return [[this.klyuchi.get(s), s, null, null]];
    if (s.length === 1) return null;
    const [k, sep, yavno] = razdelit(s);
    if (sep && this.klyuchi.has(k)) return [[this.klyuchi.get(k), k, sep, yavno]];
    const varianty = this._varianty(s);
    if (varianty.length) return varianty;
    if (RX_CHISLO.test(s)) return null;  // ключей вида отрицательного числа у программ нет
    if (s.includes(' ')) return null;
    return [[null, s, null, null]];
  }

  // _get_option_tuples (allow_abbrev)
  _varianty(s) {
    const out = [];
    if (s[1] === '-') {
      let [prefiks, sep, yavno] = razdelit(s);
      if (!sep) sep = yavno = null;
      for (const [k, d] of this.klyuchi) if (k.startsWith(prefiks)) out.push([d, k, sep, yavno]);
    } else {
      let [prefiks, sep, yavno] = razdelit(s);
      if (!sep) sep = yavno = null;
      const korotkiy = s.slice(0, 2), ostatok = s.slice(2);
      for (const [k, d] of this.klyuchi) {
        if (k === korotkiy) out.push([d, k, '', ostatok]);
        else if (k.startsWith(prefiks)) out.push([d, k, sep, yavno]);
      }
    }
    return out;
  }

  // _get_nargs_pattern: одно значение — «(-*A-*)», у ключа без «-»: «(A)»; без значений — «()»
  _shablon(d) {
    if (d.nargs === 0) return d.klyuchi.length ? '()' : '(-*-*)';
    return d.klyuchi.length ? '(A)' : '(-*A-*)';
  }

  _sdelat(d, znacheniya, ns) {
    if (d.action === 'help') {
      process.stdout.write(this.pomoshch.split('\n').join(os.EOL));
      throw new SystemExit(0);
    }
    if (d.action === 'store_true') { ns[d.dest] = true; return; }
    const v = znacheniya[0];
    if (d.choices && !d.choices.includes(v)) {
      throw oshibka(d, 'invalid choice: ' + pyRepr(v) + ' (choose from ' + d.choices.join(', ') + ')');
    }
    ns[d.dest] = v;
  }

  _razobrat(args) {
    const ns = {};
    for (const d of this.deystviya) if (d.default !== undefined) ns[d.dest] = d.default;
    const indeksy = new Map();
    const chasti = [];
    for (let i = 0; i < args.length; i++) {
      if (args[i] === '--') {
        chasti.push('-');
        for (i += 1; i < args.length; i++) chasti.push('A');
        break;
      }
      const t = this._klyuch(args[i]);
      if (t === null) chasti.push('A');
      else { indeksy.set(i, t); chasti.push('O'); }
    }
    const shablon = chasti.join('');
    const vidennye = new Set();
    const extras = [];
    let pozicionnye = this.deystviya.filter((d) => !d.klyuchi.length);

    const vzyat = (d, znacheniya) => { vidennye.add(d); this._sdelat(d, znacheniya, ns); };

    const kluchom = (start) => {
      const t = indeksy.get(start);
      if (t.length > 1) {
        throw oshibka(null, 'ambiguous option: ' + args[start] + ' could match ' + t.map((x) => x[1]).join(', '));
      }
      let [d, k, sep, yavno] = t[0];
      const dela = [];
      let stop;
      for (;;) {
        if (d === null) { extras.push(args[start]); return start + 1; }
        if (yavno !== null) {
          const n = d.nargs;  // _match_argument(action, 'A'): у ключа с одним значением — 1, у флага — 0
          if (n === 0 && k[1] !== '-' && yavno !== '') {
            if (sep || yavno[0] === '-') throw oshibka(d, 'ignored explicit argument ' + pyRepr(yavno));
            dela.push([d, []]);
            k = k[0] + yavno[0];
            if (this.klyuchi.has(k)) {
              d = this.klyuchi.get(k);
              yavno = yavno.slice(1);
              if (!yavno) sep = yavno = null;
              else if (yavno[0] === '=') { sep = '='; yavno = yavno.slice(1); } else sep = '';
            } else {
              extras.push(k[0] + yavno);
              stop = start + 1;
              break;
            }
          } else if (n === 1) {
            stop = start + 1;
            dela.push([d, [yavno]]);
            break;
          } else {
            throw oshibka(d, 'ignored explicit argument ' + pyRepr(yavno));
          }
        } else {
          const m = new RegExp('^' + this._shablon(d)).exec(shablon.slice(start + 1));
          if (!m) throw oshibka(d, 'expected one argument');
          stop = start + 1 + m[1].length;
          dela.push([d, args.slice(start + 1, stop)]);
          break;
        }
      }
      for (const [x, z] of dela) vzyat(x, z);
      return stop;
    };

    const pozicionno = (start) => {
      const ostatok = shablon.slice(start);
      let dliny = [];
      for (let i = pozicionnye.length; i > 0; i--) {
        const m = new RegExp('^' + pozicionnye.slice(0, i).map((d) => this._shablon(d)).join('')).exec(ostatok);
        if (m) {
          dliny = m.slice(1).map((g) => g.length);
          if (m[0].length < ostatok.length && ostatok[m[0].length] === 'O') {
            while (dliny.length && !dliny[dliny.length - 1]) dliny.pop();
          }
          break;
        }
      }
      dliny.forEach((n, j) => {
        const z = args.slice(start, start + n);
        if (shablon.slice(start, start + n).includes('-')) z.splice(z.indexOf('--'), 1);
        start += n;
        vzyat(pozicionnye[j], z);
      });
      pozicionnye = pozicionnye.slice(dliny.length);
      return start;
    };

    let start = 0;
    const maks = indeksy.size ? Math.max(...indeksy.keys()) : -1;
    while (start <= maks) {
      let sled = start;
      while (sled <= maks && !indeksy.has(sled)) sled += 1;
      if (start !== sled) {
        const konec = pozicionno(start);
        if (konec > start) { start = konec; continue; }
        start = konec;
      }
      if (!indeksy.has(start)) {
        extras.push(...args.slice(start, sled));
        start = sled;
      }
      start = kluchom(start);
    }
    extras.push(...args.slice(pozicionno(start)));
    const nuzhny = this.deystviya.filter((d) => !vidennye.has(d) && !d.klyuchi.length).map(imyaDeystviya);
    if (nuzhny.length) throw oshibka(null, 'the following arguments are required: ' + nuzhny.join(', '));
    return [ns, extras];
  }
}

module.exports = { Razbor, OshibkaRazbora, SystemExit };
