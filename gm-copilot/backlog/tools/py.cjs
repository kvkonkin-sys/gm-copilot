'use strict';
// Запуск программы набора через Python, найденный полным путём, — для среды, которая не даёт звать Python по имени
// (python, python3, py), но пропускает Python полным путём из файла .cjs, запущенного встроенным Node:
//
//     ELECTRON_RUN_AS_NODE=1 "$GIGATOOL_NODE" "<папка программ>/py.cjs" "<программа>.py" <аргументы>
//     ELECTRON_RUN_AS_NODE=1 "$GIGATOOL_NODE" "<папка программ>/py.cjs" --samoproverka [doverie=da]
//
// Какой Python: сначала ключ "python" в <пакет>/nastroyka.json (полный путь), затем стандартные места. Мак — только
// /usr/local/bin/python3, /opt/homebrew/bin/python3, /usr/bin/python3, первый, что есть (системный /usr/bin/python3 —
// часто 3.9, поэтому последним); Windows и Linux — стандартные места, затем папки PATH. Имя файла интерпретатора —
// python, python3, python3.12, py (с .exe на Windows).
// Навыкам хватает любого Python 3.9 и новее: только стандартная библиотека и свои модули.
// Печатает вывод программы как есть, затем — какой Python взят и откуда, код выхода и stderr целиком: отказ среды
// приходит обычным выводом, и человек видит его причину. Код выхода — код программы.
// Первый аргумент — файл .py, который есть на диске и лежит в пакете этой обёртки: ни «-c», ни ввод со стандартного
// входа, ни программу из другой папки (подложенный gm-copilot/… рядом) обёртка не запускает — код 2.
// Рабочая папка — текущая: программа запускается из неё, по месту обёртки её не ищут (пакет бывает один на машину).
// Самопроверка (--samoproverka): Python и его версия, затем проверка готовности набора (readiness.py: токены и что
// поправить; аргументы вроде doverie=da уходят ей как есть), а в наборе без неё — ответ run.py; из текущей папки.
// Прошла — строка «Установлено на этой машине» с датой и путём к Python в README.md пакета.
const fs = require('fs');
const path = require('path');
const cp = require('child_process');

// та же форма, что у launch.OBERTKA: команда, которой навыки зовут программы через обёртку
const OBERTKA = 'ELECTRON_RUN_AS_NODE=1 "$GIGATOOL_NODE" "%s/py.cjs"';
const RX_IMYA = /^(?:python[\d.]*|py)(?:\.exe)?$/i;
const KOD_VHOD = 2;
const KOD_NE_ZAPUSTILSYA = 126;
const KOD_NET_PYTHON = 127;
const STROKA_README = 'Установлено на этой машине';

function komanda(tools) {
  return OBERTKA.replace('%s', tools.replace(/\\/g, '/'));
}

function paketIz(tools) {
  return path.dirname(path.dirname(tools)); // tools → backlog → пакет
}

function estFayl(p, platform) {
  try {
    const st = fs.statSync(p);
    if (!st.isFile()) return false;
    if (platform !== 'win32') fs.accessSync(p, fs.constants.X_OK);
    return true;
  } catch (e) {
    return false;
  }
}

function godnoeImya(p) {
  return RX_IMYA.test(path.basename(p));
}

// подпапки вида Python312 / 3.12 — от новой версии к старой
function versii(papka, rx) {
  let imena = [];
  try {
    imena = fs.readdirSync(papka);
  } catch (e) {
    return [];
  }
  return imena
    .map((n) => [n, rx.exec(n)])
    .filter((x) => x[1])
    .sort((a, b) => Number(b[1][1]) - Number(a[1][1]))
    .map((x) => path.join(papka, x[0]));
}

// [{put, otkuda}] — где искать Python на этой системе, по порядку
function mesta(platform, env) {
  const out = [];
  const dob = (p, otkuda) => { if (p) out.push({ put: p, otkuda: otkuda || 'стандартное место' }); };
  const pj = platform === 'win32' ? path.win32.join : path.posix.join;
  const dom = env.HOME || env.USERPROFILE || '';
  if (platform === 'win32') {
    const lad = env.LOCALAPPDATA || (env.USERPROFILE ? pj(env.USERPROFILE, 'AppData', 'Local') : '');
    const rxWin = /^Python3(\d+)/i;
    if (lad) versii(pj(lad, 'Programs', 'Python'), rxWin).forEach((p) => dob(pj(p, 'python.exe')));
    for (const k of ['ProgramFiles', 'ProgramW6432', 'ProgramFiles(x86)']) {
      if (env[k]) versii(env[k], rxWin).forEach((p) => dob(pj(p, 'python.exe')));
    }
    const disk = (env.SystemDrive || 'C:') + '\\';
    versii(disk, rxWin).forEach((p) => dob(pj(p, 'python.exe')));
    for (const baza of [env.USERPROFILE, env.ProgramData, lad]) {
      if (!baza) continue;
      for (const n of ['anaconda3', 'miniconda3', 'Anaconda3', 'Miniconda3']) dob(pj(baza, n, 'python.exe'));
    }
    if (lad) dob(pj(lad, 'Programs', 'Python', 'Launcher', 'py.exe'));
    if (env.SystemRoot) dob(pj(env.SystemRoot, 'py.exe'));
  } else if (platform === 'darwin') {
    // Мак: ровно эти три и в этом порядке. На корпоративном Маке (arm64) основной — /usr/local/bin/python3 (ссылка на
    // python3.14 рядом), в /opt/homebrew/bin python3 бывает не всегда, /usr/bin/python3 — системная заглушка Apple
    // (Python 3.9): последней, чтобы не взять её раньше нового Python
    dob('/usr/local/bin/python3');
    dob('/opt/homebrew/bin/python3');
    dob('/usr/bin/python3');
    return out;
  } else {
    dob('/usr/bin/python3');
    dob('/usr/local/bin/python3');
    dob('/bin/python3');
    if (dom) {
      for (const n of ['.local/bin', '.pyenv/shims', 'miniconda3/bin', 'anaconda3/bin']) dob(pj(dom, n, 'python3'));
    }
    dob('/opt/conda/bin/python3');
  }
  // папки PATH — полным путём; заглушка магазина Windows (WindowsApps) — в самом конце
  const razd = platform === 'win32' ? ';' : ':';
  const imena = platform === 'win32' ? ['python.exe', 'python3.exe', 'py.exe'] : ['python3', 'python'];
  const zaglushki = [];
  for (const d of String(env.PATH || env.Path || '').split(razd)) {
    if (!d) continue;
    for (const n of imena) {
      if (/WindowsApps/i.test(d)) zaglushki.push({ put: pj(d, n), otkuda: 'PATH' });
      else dob(pj(d, n), 'PATH');
    }
  }
  out.push(...zaglushki);
  return out;
}

function nastroyka(paket) {
  const f = path.join(paket, 'nastroyka.json');
  let tekst;
  try {
    tekst = fs.readFileSync(f, 'utf8').replace(/^﻿/, '');
  } catch (e) {
    return { python: '', pochemu: '' };
  }
  try {
    const d = JSON.parse(tekst);
    return { python: typeof d.python === 'string' ? d.python.trim() : '', pochemu: '' };
  } catch (e) {
    return { python: '', pochemu: 'nastroyka.json не читается как JSON' };
  }
}

// → {spisok: [{put, otkuda}], zametki: [строки], iskal: [пути]} — все Python, что есть на диске, по порядку:
// nastroyka.json (если годится), затем стандартные места. Установщик (install.cjs) берёт из них первый с нужной версией.
function kandidaty(paket, opts) {
  const o = opts || {};
  const platform = o.platform || process.platform;
  const env = o.env || process.env;
  const zametki = [];
  const spisok = [];
  const iskal = [];
  const n = nastroyka(paket);
  if (n.pochemu) zametki.push(n.pochemu);
  if (n.python) {
    if (!path.isAbsolute(n.python)) zametki.push('nastroyka.json: путь к Python не полный — ' + n.python);
    else if (!godnoeImya(n.python)) zametki.push('nastroyka.json: это не интерпретатор Python — ' + n.python);
    else if (!estFayl(n.python, platform)) zametki.push('nastroyka.json: такого файла нет — ' + n.python);
    else {
      iskal.push(n.python);
      spisok.push({ put: n.python, otkuda: 'nastroyka.json' });
    }
  }
  for (const m of mesta(platform, env)) {
    iskal.push(m.put);
    if (estFayl(m.put, platform) && !spisok.some((x) => x.put === m.put)) spisok.push(m);
  }
  return { spisok, zametki, iskal };
}

// → {python, otkuda, zametki: [строки], iskal: [пути]}; python '' — не нашёл. Первый из kandidaty.
function nayti(paket, opts) {
  const k = kandidaty(paket, opts);
  const pervyy = k.spisok[0];
  if (!pervyy) return { python: '', otkuda: '', zametki: k.zametki, iskal: k.iskal };
  // где искал — до найденного включительно, как прежде
  return { python: pervyy.put, otkuda: pervyy.otkuda, zametki: k.zametki,
    iskal: k.iskal.slice(0, k.iskal.indexOf(pervyy.put) + 1) };
}

// та же строка, что launch.SREDA_OBERTKI: по ней программа называет следующую команду тоже через обёртку
const SREDA_OBERTKI = 'OBERTKA_PY_CJS';

function zapustit(python, args, cwd) {
  const env = Object.assign({}, process.env);
  env[SREDA_OBERTKI] = __filename;
  if (!env.PYTHONIOENCODING) env.PYTHONIOENCODING = 'utf-8';
  if (!env.PYTHONUTF8) env.PYTHONUTF8 = '1';
  return cp.spawnSync(python, args, { cwd, env, maxBuffer: 512 * 1024 * 1024, windowsHide: true });
}

function tekst(buf) {
  return buf ? buf.toString('utf8') : '';
}

// отчёт после вывода программы: какой Python, код выхода, stderr целиком → [текст, код]
function otchet(nayden, r) {
  const s = ['--- py.cjs ---', 'Python: ' + nayden.python + ' (откуда: ' + nayden.otkuda + ')'];
  for (const z of nayden.zametki) s.push('Заметка: ' + z);
  let kod;
  if (r.error) {
    kod = KOD_NE_ZAPUSTILSYA;
    s.push('Python не запустился: ' + (r.error.code || '') + ' ' + r.error.message);
    s.push('Код выхода: ' + kod);
  } else if (r.status === null) {
    kod = 1;
    s.push('Код выхода: нет — программа остановлена сигналом ' + r.signal);
  } else {
    kod = r.status;
    s.push('Код выхода: ' + kod);
  }
  const err = tekst(r.stderr);
  if (err) s.push('stderr:', err.replace(/\n$/, ''));
  else s.push('stderr: пусто');
  return [s.join('\n') + '\n', kod];
}

function netPythona(paket, nayden) {
  const s = ['--- py.cjs ---', 'Python не найден.'];
  for (const z of nayden.zametki) s.push('Заметка: ' + z);
  s.push('Где искал:');
  for (const p of nayden.iskal) s.push('  ' + p);
  s.push('Что сделать: впишите полный путь к Python в ' + path.join(paket, 'nastroyka.json').replace(/\\/g, '/') +
    ' — {"python": "<полный путь к python>"} — и повторите команду.');
  s.push('Код выхода: ' + KOD_NET_PYTHON);
  return s.join('\n') + '\n';
}

function pechat(t) {
  process.stdout.write(t);
}

function sDatoy(d) {
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return dd + '.' + mm + '.' + d.getFullYear();
}

// строка «Установлено на этой машине» в README.md пакета: прежняя заменяется, остальной текст не трогается
function zapisatReadme(paket, python, data) {
  const f = path.join(paket, 'README.md');
  const stroka = STROKA_README + ': ' + sDatoy(data || new Date()) + ', Python: ' + python.replace(/\\/g, '/');
  let t = '';
  try {
    t = fs.readFileSync(f, 'utf8');
  } catch (e) {
    t = '# ' + path.basename(paket) + '\n\nPython на Маке — /usr/local/bin/python3 (основной путь). Другой Python — полный ' +
      'путь в ключе "python" файла nastroyka.json этой папки.\n';
  }
  const rx = new RegExp('^' + STROKA_README + ':.*$', 'm');
  t = rx.test(t) ? t.replace(rx, stroka) : t.replace(/\n*$/, '\n\n') + stroka + '\n';
  fs.writeFileSync(f, t, 'utf8');
  return stroka;
}

function otvetProgrammy(rab, stdout) {
  const m = /^[A-Z]{2} \d+ \S+ (\S+)/.exec(stdout.split(/\r?\n/)[0] || '');
  if (!m) return '';
  const f = path.isAbsolute(m[1]) ? m[1] : path.join(rab, m[1]);
  try {
    return fs.readFileSync(f, 'utf8');
  } catch (e) {
    return '';
  }
}

// программа лежит в пакете обёртки (по настоящему пути: ссылка наружу — не в пакете)
function vPakete(programma, paket) {
  let p;
  let k;
  try {
    p = fs.realpathSync(programma);
    k = fs.realpathSync(paket);
  } catch (e) {
    return false;
  }
  const rel = path.relative(k, p);
  return Boolean(rel) && rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
}

function samoproverka(tools, args) {
  const paket = paketIz(tools);
  const rab = process.cwd(); // рабочая папка — текущая, не папка рядом с пакетом
  const nayden = nayti(paket);
  pechat('САМОПРОВЕРКА ' + path.basename(paket) + '\n\nКоманда обёртки: ' + komanda(tools) + '\n\n');
  if (!nayden.python) {
    pechat(netPythona(paket, nayden));
    return KOD_NET_PYTHON;
  }
  const v = zapustit(nayden.python, ['--version'], rab);
  pechat('1. Версия Python:\n' + tekst(v.stdout));
  let [t, kod] = otchet(nayden, v);
  pechat(t + '\n');
  if (kod !== 0) {
    pechat('Самопроверка не прошла: Python не отвечает. README не тронут.\n');
    return kod;
  }
  const gotov = path.join(tools, 'readiness.py');
  const programma = fs.existsSync(gotov) ? gotov : path.join(tools, 'run.py');
  const pArgs = programma === gotov ? args : [];
  pechat('2. ' + (programma === gotov ? 'Готовность (токены и что поправить)' :
    'Программа набора (проверки токенов в этом наборе нет)') + ': ' + path.basename(programma) +
    (pArgs.length ? ' ' + pArgs.join(' ') : '') + '\n');
  const r = zapustit(nayden.python, [programma].concat(pArgs), rab);
  const out = tekst(r.stdout);
  pechat(out + (out && !out.endsWith('\n') ? '\n' : ''));
  const otvet = otvetProgrammy(rab, out);
  if (otvet) pechat('Ответ программы:\n' + otvet + (otvet.endsWith('\n') ? '' : '\n'));
  [t, kod] = otchet(nayden, r);
  pechat(t + '\n');
  const stroka = (out.split(/\r?\n/)[0] || '');
  const protokol = /^[A-Z]{2} (\d+) (\S*)/.exec(stroka);
  // «BL 10 papka» — программа отказала: запущена из папки пакета или Python, а не из рабочей папки (ревью 11.12:
  // самопроверка считала это успехом)
  if (r.error || !protokol || protokol[1] === '12' || protokol[2] === 'papka') {
    pechat('Самопроверка не прошла: ' + (!protokol ? 'программа не ответила строкой протокола' :
      protokol[2] === 'papka' ? 'программа запущена не из рабочей папки (' + stroka + ') — откройте свою рабочую ' +
        'папку и повторите самопроверку оттуда' : 'код пакета не сверился (' + stroka + ')') + '. README не тронут.\n');
    return kod || 1;
  }
  const zapis = zapisatReadme(paket, nayden.python);
  pechat('3. README.md пакета: ' + zapis + '\n\nСамопроверка прошла.\n');
  return 0;
}

function main(argv) {
  const tools = __dirname;
  if (argv[0] === '--samoproverka') return samoproverka(tools, argv.slice(1));
  const programma = argv[0] ? path.resolve(argv[0]) : '';
  if (!programma || !/\.py$/i.test(programma) || !fs.existsSync(programma)) {
    pechat('--- py.cjs ---\nКоманда не прошла: первым аргументом нужен файл программы .py, который есть на диске' +
      (argv[0] ? ' (получено: ' + argv[0] + ')' : '') + '.\nФорма: ' + komanda(tools) +
      ' "<программа>.py" <аргументы>\nКод выхода: ' + KOD_VHOD + '\n');
    return KOD_VHOD;
  }
  const paket = paketIz(tools);
  if (!vPakete(programma, paket)) {
    pechat('--- py.cjs ---\nКоманда не прошла: программа ' + programma.replace(/\\/g, '/') + ' — не из пакета ' +
      paket.replace(/\\/g, '/') + '. Обёртка запускает только программы своего пакета: зови программу полным путём, ' +
      'как в навыке.\nКод выхода: ' + KOD_VHOD + '\n');
    return KOD_VHOD;
  }
  const nayden = nayti(paket);
  if (!nayden.python) {
    pechat(netPythona(paket, nayden));
    return KOD_NET_PYTHON;
  }
  const r = zapustit(nayden.python, [programma].concat(argv.slice(1)), process.cwd());
  if (r.stdout && r.stdout.length) {
    process.stdout.write(r.stdout);
    if (r.stdout[r.stdout.length - 1] !== 0x0a) pechat('\n');
  }
  const [t, kod] = otchet(nayden, r);
  pechat(t);
  return kod;
}

module.exports = { OBERTKA, SREDA_OBERTKI, RX_IMYA, komanda, mesta, kandidaty, nayti, nastroyka, vPakete,
  zapisatReadme, sDatoy, main,
  KOD_NET_PYTHON, KOD_NE_ZAPUSTILSYA, KOD_VHOD, STROKA_README };

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));
}
