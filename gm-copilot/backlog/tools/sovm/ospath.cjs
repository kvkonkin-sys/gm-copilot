'use strict';
// os.path, os.walk и shutil.which как у Python 3.13 — то, в чём path и fs Node ведут себя иначе.
// Платформа — process.platform: на Windows правила ntpath, иначе posixpath.
//
// Чем расходится Node:
// - path.join нормализует («a/./b» → «a\b», «..» схлопывает) и не сбрасывает путь на компоненте с диском («C:»);
//   os.path.join склеивает как есть и сбрасывает — join() ниже повторяет его.
// - path.normalize оставляет конечный разделитель («a\b\»), os.path.normpath — снимает.
// - fs.statSync на псевдониме WindowsApps (python.exe из магазина — точка повторной обработки, которую не открыть)
//   падает с EACCES, а os.stat Python берёт сведения о самой точке: isfile() верно. isfile/exists ниже — так же.
// - os.path.realpath на несуществующем пути не падает — realpath() ниже тоже.
// - shutil.which ищет на Windows сначала в текущей папке и по PATHEXT — which() ниже повторяет его.

const fs = require('fs');
const path = require('path');

const WIN = process.platform === 'win32';
const SEP = WIN ? '\\' : '/';
const SEPS = WIN ? '\\/' : '/';
const P = WIN ? path.win32 : path.posix;

// ntpath.splitroot для обычных путей: [диск, корень, остальное]. UNC (\\сервер\ресурс) — диском, как у Python.
function splitroot(p) {
  if (!WIN) {
    if (p[0] !== '/') return ['', '', p];
    if (p[1] !== '/' || p[2] === '/') return ['', '/', p.slice(1)];
    return ['', '//', p.slice(2)];
  }
  const s = p.replace(/\//g, '\\');
  if (s.slice(0, 2) === '\\\\') {   // UNC: \\сервер\ресурс\…
    const i = s.indexOf('\\', 2);
    if (i < 0) return [p, '', ''];
    const j = s.indexOf('\\', i + 1);
    if (j < 0) return [p, '', ''];
    return [p.slice(0, j), p.slice(j, j + 1), p.slice(j + 1)];
  }
  if (s[1] === ':' && /[A-Za-z]/.test(s[0] || '')) {
    if (s[2] === '\\') return [p.slice(0, 2), p.slice(2, 3), p.slice(3)];
    return [p.slice(0, 2), '', p.slice(2)];
  }
  if (s[0] === '\\') return ['', p.slice(0, 1), p.slice(1)];
  return ['', '', p];
}

/** os.path.join(a, *p): склейка как есть; абсолютный компонент (или иной диск на Windows) начинает путь заново. */
function join(a, ...rest) {
  if (!WIN) {
    let out = a;
    for (const b of rest) {
      if (b.startsWith('/')) out = b;
      else if (!out || out.endsWith('/')) out += b;
      else out += '/' + b;
    }
    return out;
  }
  let [rd, rr, rp] = splitroot(a);
  for (const p of rest) {
    const [pd, pr, pp] = splitroot(p);
    if (pr) {
      if (pd || !rd) rd = pd;
      rr = pr; rp = pp;
      continue;
    } else if (pd && pd !== rd) {
      if (pd.toLowerCase() !== rd.toLowerCase()) { rd = pd; rr = pr; rp = pp; continue; }
      rd = pd;
    }
    if (rp && !SEPS.includes(rp[rp.length - 1])) rp += '\\';
    rp += pp;
  }
  if (rp && !rr && rd && !(':' + SEPS).includes(rd[rd.length - 1])) return rd + '\\' + rp;
  return rd + rr + rp;
}

/** os.path.normpath: как path.normalize, но без конечного разделителя; на POSIX «//» в начале остаётся. */
function normpath(p) {
  if (p === '') return '.';
  let out = P.normalize(p);
  const [d, r] = splitroot(out);
  while (out.length > (d + r).length && SEPS.includes(out[out.length - 1])) out = out.slice(0, -1);
  if (!WIN && /^\/\/(?!\/)/.test(p) && !out.startsWith('//')) out = '/' + out;
  return out || '.';
}

/** os.path.split: [голова, хвост]; голова без конечных разделителей, если она не из одних разделителей. */
function split(p) {
  let d = '';
  let r = p;
  if (WIN) { const s = splitroot(p); d = s[0]; r = s[1] + s[2]; }
  let i = r.length;
  while (i > 0 && !SEPS.includes(r[i - 1])) i--;
  let head = r.slice(0, i);
  const tail = r.slice(i);
  let j = head.length;
  while (j > 0 && SEPS.includes(head[j - 1])) j--;
  if (j > 0) head = head.slice(0, j);
  return [d + head, tail];
}

const isabs = (p) => P.isAbsolute(p);
/** os.path.abspath */
function abspath(p) { return normpath(isabs(p) ? p : join(process.cwd(), p)); }
const basename = (p) => P.basename(p);
const dirname = (p) => P.dirname(p);

/** os.path.normcase: на Windows — нижний регистр и обратные косые, иначе как есть. */
function normcase(p) { return WIN ? p.replace(/\//g, '\\').toLowerCase() : p; }

/** os.path.realpath (не строгий): пути нет — абсолютный путь как есть. */
function realpath(p) {
  try { return fs.realpathSync.native(p); } catch (e) { return abspath(p); }
}

/** os.path.relpath(p, start) */
function relpath(p, start = process.cwd()) {
  return P.relative(abspath(start), abspath(p)) || '.';
}

// os.stat: на Windows точку повторной обработки, которую не открыть (псевдоним WindowsApps), Python описывает её
// собственными сведениями — это файл. Node в этом месте падает; здесь — сведения lstat. Пути нет — null.
function stat(p) {
  try { return fs.statSync(p); } catch (e) {
    if (!WIN || ['ENOENT', 'ENOTDIR', 'ENAMETOOLONG', 'EINVAL'].includes(e.code)) return null;
    try {
      const l = fs.lstatSync(p);
      return l.isSymbolicLink() ? { isFile: () => true, isDirectory: () => false, mtimeMs: l.mtimeMs } : null;
    } catch (e2) { return null; }
  }
}
const exists = (p) => stat(p) !== null;
const isfile = (p) => { const s = stat(p); return !!s && s.isFile(); };
const isdir = (p) => { const s = stat(p); return !!s && s.isDirectory(); };

/** os.path.getmtime: секунды с дробью; пути нет — ошибка ОС, как у Python. */
function getmtime(p) { return fs.statSync(p).mtimeMs / 1000; }

/** os.path.samefile: один и тот же файл (устройство и номер). Ошибка ОС — исключение, как у Python. */
function samefile(a, b) {
  const x = fs.statSync(a, { bigint: true });
  const y = fs.statSync(b, { bigint: true });
  return x.dev === y.dev && x.ino === y.ino;
}

/**
 * os.walk(top) сверху вниз, followlinks=False: [папка, [папки], [файлы]] по порядку listdir. Список папок можно
 * сократить на месте — туда обход не пойдёт. Папка-ссылка попадает в папки, но в неё обход не заходит.
 */
function* walk(top) {
  let ents;
  try { ents = fs.readdirSync(top, { withFileTypes: true }); } catch (e) { return; }
  const dirs = [];
  const files = [];
  const ssylki = new Set();
  for (const e of ents) {
    let dir = e.isDirectory();
    if (e.isSymbolicLink()) {
      dir = isdir(join(top, e.name));
      if (dir) ssylki.add(e.name);
    }
    (dir ? dirs : files).push(e.name);
  }
  yield [top, dirs, files];
  for (const d of dirs) {
    if (!ssylki.has(d)) yield* walk(join(top, d));
  }
}

// NeedCurrentDirectoryForExePath: текущая папка входит в поиск, если не задана NoDefaultCurrentDirectoryInExePath
function nuzhnaTekushchaya(cmd) {
  return cmd.includes('\\') || !Object.keys(process.env).some((k) => k.toLowerCase() === 'nodefaultcurrentdirectoryinexepath');
}

function dostup(p) {
  if (!isfile(p)) return false;
  if (WIN) return true;
  try { fs.accessSync(p, fs.constants.X_OK); return true; } catch (e) { return false; }
}

/** shutil.which(cmd): полный путь найденной программы или null — те же места и тот же порядок, что у Python. */
function which(cmd) {
  const [d, imya] = split(cmd);
  let mesta;
  if (d) mesta = [d];
  else {
    const put = process.env.PATH !== undefined ? process.env.PATH : (WIN ? '' : '/bin:/usr/bin');
    if (!put) return null;
    mesta = put.split(WIN ? ';' : ':');
    if (WIN && nuzhnaTekushchaya(imya)) mesta.unshift('.');
  }
  let fayly = [imya];
  if (WIN) {
    const pathext = (process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD;.VBS;.JS;.WSH;.MSC').split(';')
      .filter(Boolean).map((x) => x.replace(/\.+$/, ''));
    fayly = pathext.map((x) => imya + x);
    if (pathext.some((x) => imya.toUpperCase().endsWith(x.toUpperCase()))) fayly.unshift(imya);
  }
  const byli = new Set();
  for (const m of mesta) {
    const n = normcase(m);
    if (byli.has(n)) continue;
    byli.add(n);
    for (const f of fayly) {
      const p = join(m, f);
      if (dostup(p)) return p;
    }
  }
  return null;
}

module.exports = {
  SEP, splitroot, split, join, normpath, isabs, abspath, basename, dirname, normcase, realpath, relpath,
  stat, exists, isfile, isdir, getmtime, samefile, walk, which,
};

/** os.path.expanduser: «~» и «~имя» в начале пути. Windows — USERPROFILE (HOME не смотрит, как Python 3.8+), иначе
 * HOMEDRIVE + HOMEPATH; POSIX — HOME, иначе домашняя папка из учётной записи. «~имя» на POSIX — только своё имя. */
function expanduser(p) {
  if (!p.startsWith('~')) return p;
  if (WIN) {
    let i = 1;
    while (i < p.length && !SEPS.includes(p[i])) i++;
    let dom;
    if (process.env.USERPROFILE !== undefined) dom = process.env.USERPROFILE;
    else if (process.env.HOMEPATH === undefined) return p;
    else dom = join(process.env.HOMEDRIVE || '', process.env.HOMEPATH);
    if (i !== 1) {
      const kto = p.slice(1, i);
      if (kto !== process.env.USERNAME) {
        if (process.env.USERNAME !== basename(dom)) return p;
        dom = join(dirname(dom), kto);
      }
    }
    return dom + p.slice(i);
  }
  let i = p.indexOf('/', 1);
  if (i < 0) i = p.length;
  let dom;
  if (i === 1) {
    if (process.env.HOME !== undefined) dom = process.env.HOME;
    else {
      try { dom = require('os').userInfo().homedir; } catch (e) { return p; }
    }
  } else {
    let ya;
    try { ya = require('os').userInfo(); } catch (e) { return p; }
    if (p.slice(1, i) !== ya.username) return p;
    dom = ya.homedir;
  }
  dom = dom.replace(/\/+$/, '');
  return (dom + p.slice(i)) || '/';
}

module.exports.expanduser = expanduser;
