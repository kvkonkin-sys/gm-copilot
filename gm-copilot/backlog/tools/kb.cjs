'use strict';
// База знаний о продукте: сбор и обновление ведёт программа, модель раскладывает файлы и выписывает факты. Перенос
// kb.py на JavaScript (эталон — kb.py, сверка — js/sluchai/w1-15-kb стендом js/stend/sverka.cjs). Команды, ответы и
// файлы — те же.
//
//     node tools/kb.cjs start [source=<папка с материалами или «нет»>] | answer id=K text=T | next id=K | where id=K
//
// Ответ — строка `BL <код> <слово> .backlog/otvet.md`; что делать дальше — в файле. Коды: 0 · 10 вход не прошёл ·
// 12 окружение · 14 сбой.
//
// Чем отличается от kb.py:
//   - следующая команда в ответах зовёт Node и kb.cjs (launch.cjs: в GigaCowork — встроенный Node среды);
//   - разбор вызова — argrazbor.cjs (перенос argparse 3.13); справка -h — тот же текст с именем kb.cjs;
//   - в тексте сбоя (BL 14) — имя класса ошибки Python, если она из переноса (KeyError, JSONDecodeError …), иначе JS.
const fs = require('fs');
const path = require('path');

function sovmPut() {  // как в launch.cjs: в пакете — tools/sovm, в исходниках — js/sovm репозитория
  const vPakete = path.join(__dirname, 'sovm', 'sovm.cjs');
  if (fs.existsSync(vPakete) || fs.existsSync(path.join(__dirname, '..', '..', 'python.txt'))) return vPakete;
  return path.join(__dirname, '..', '..', '..', 'js', 'sovm', 'sovm.cjs');
}
const { ospath, pyPrint, str } = require(sovmPut());

// open(…, 'w') Python в текстовом режиме: каждый '\n' — конец строки системы
const tekstovyy = (t) => t.split('\n').join(require('os').EOL);

// установленный пакет: как звать инструмент и сверка кода с отпечатками (gm-copilot/python.txt, CHECKSUMS)
let launch = null;
let integrity = null;
try {
  launch = require('./launch.cjs');
  integrity = require('./integrity.cjs');
  if (![[integrity, 'verify'], [integrity, 'otkaz'], [launch, 'command'], [launch, 'proverit_python']]
    .every(([m, f]) => m && typeof m[f] === 'function')) {
    throw Object.assign(new Error('модуль проверки неполный'), { code: 'MODULE_NOT_FOUND' });  // пустой файл грузится
  }
} catch (sboy) {  // исходники без ядра рядом — или в пакете модуль проверки пропал или испорчен
  launch = integrity = null;
  if (ospath.isfile(path.join(__dirname, '..', '..', 'CHECKSUMS.sha256'))) {  // пакет без целого модуля проверки
    try {
      fs.mkdirSync('.backlog', { recursive: true });
      fs.writeFileSync(path.join('.backlog', 'otvet.md'), tekstovyy('СКАЖИ ЧЕЛОВЕКУ дословно: «Модуль проверки пакета ' +
        'GM Copilot пропал или испорчен — программу не запускаю. Распакуйте архив GM Copilot заново и запустите установку: ' +
        'install.cjs.» И закончи.\n'), 'utf8');
      pyPrint('BL 12 integrity .backlog/otvet.md');
    } catch (e) {
      if (!(e && e.code)) throw e;
      pyPrint('BL 12 integrity -');
    }
    process.exit(12);
  }
  if (!(sboy && sboy.code === 'MODULE_NOT_FOUND')) throw sboy;  // исходники: поломку не прятать
}
if (integrity && require.main === module) {
  try {
    integrity.verify();  // до своих библиотек: пропавший или правленый модуль — отказ, а не трассировка
  } catch (sboy) {  // сама сверка упала (испорченный модуль проверки) — тоже отказ
    integrity.otkaz('Сверка кода не прошла (' + ((sboy && (sboy.pyType || sboy.name)) || 'Error') + ')');
  }
}

const { Razbor, SystemExit } = require('./argrazbor.cjs');
const base = require('./kblib/base.cjs');
const flow = require('./kblib/flow.cjs');
const { pisat_tekst } = require('./bllib/svod.cjs')._py;

const RAB = process.cwd();
const OTVET = ospath.join(RAB, '.backlog', 'otvet.md');

const D = module.exports;

/** Как модели звать программу дальше: в установленном пакете — Node установки и полный путь (launch.cjs). */
function _komanda() {
  const k = launch && launch.command(__filename);
  if (k) return k;
  return '"' + process.execPath.replace(/\\/g, '/') + '" "' + ospath.abspath(__filename).replace(/\\/g, '/') + '"';
}

flow.KOM = _komanda();

function otvetit(kod, slovo, tekst) {
  if (launch) {  // подсказки ключ="<…>" — файлом (launch.cherez_fayly); прошла — снять прочитанные файлы
    tekst = launch.cherez_fayly(tekst, RAB);
    launch.zakryt(kod, RAB);
  }
  fs.mkdirSync(ospath.dirname(OTVET), { recursive: true });
  pisat_tekst(OTVET, tekst);
  pyPrint('BL ' + kod + ' ' + slovo + ' .backlog/otvet.md');
  return kod;
}

const KLYUCHI = ['id', 'text', 'source'];
const KOMANDY = ['start', 'answer', 'next', 'where'];

// Ошибка вызова — строка протокола и otvet.md, а не английская справка argparse
class _Razbor extends Razbor {
  error(message) {
    const e = new Error(message);
    e.pyType = 'ValueError';
    throw e;
  }
}

// справка argparse (format_help Python 3.13 для этого разбора, ширина 80) — с именем этой программы
const POMOSHCH = 'usage: kb.cjs [-h] [--id ID] [--text TEXT] [--source SOURCE]\n' +
  '              {start,answer,next,where}\n\n' +
  'positional arguments:\n  {start,answer,next,where}\n\n' +
  'options:\n  -h, --help            show this help message and exit\n  --id ID\n  --text TEXT\n' +
  '  --source SOURCE\n';

/** Аргументы вида ключ=значение — так их пишут навыки; форма --ключ значение тоже работает. */
function _iz_par(argv) {
  return argv.map((x) => {
    const i = x.indexOf('=');
    return i >= 0 && KLYUCHI.includes(x.slice(0, i)) ? '--' + x.slice(0, i) + '=' + x.slice(i + 1) : x;
  });
}

const zaglavnaya = (s) => { const k = [...s]; return k.length ? str.upper(k[0]) + k.slice(1).join('') : s; };

function main(argv) {
  let a = new _Razbor('kb.cjs', POMOSHCH);
  a.add_argument('komanda', { choices: KOMANDY });
  for (const k of KLYUCHI) a.add_argument('--' + k, { default: '' });
  try {
    a = a.parse_args(_iz_par(argv === undefined ? process.argv.slice(2) : argv));
  } catch (e) {
    if (e && e.pyType === 'ValueError') {
      return otvetit(10, 'vhod', '# Команда не та\n\nВызов не разобран (' + e.message + '). Команды программы: ' +
        KOMANDY.join(', ') + '. Возьми команду дословно из навыка или из прежнего ответа программы; новую не ' +
        'придумывай.\n');
    }
    throw e;
  }
  if (launch) {  // слова человека — из файлов .backlog/vvod/ (launch.vvod), не через оболочку
    const pary = {};
    for (const k of KLYUCHI) pary[k] = a[k];
    const osh = launch.vvod_vse(pary, RAB);
    if (osh) return otvetit(10, 'vhod', 'КОМАНДА НЕ ПРОШЛА: ' + osh + '. Ту же команду повтори, когда файл записан.\n');
    Object.assign(a, pary);
  }
  try {
    if (a.komanda === 'start') return otvetit(...flow.start(RAB, a.source));
    const r = flow.load(RAB, a.id);
    if (!r || typeof r !== 'object' || !Object.keys(r).length) {
      const zhivoy = flow.last_open(RAB);
      return otvetit(10, 'vhod', 'КОМАНДА НЕ ПРОШЛА: нет сбора базы с id «' + a.id + '».\n' + (zhivoy
        ? 'Незаконченный сбор — ' + zhivoy + ': выполни ' + flow.KOM + ' where id=' + zhivoy
        : 'Начни заново: ' + flow.KOM + ' start') + '\n');
    }
    if (a.komanda === 'where') return otvetit(...flow.instruction(RAB, r));
    if (a.komanda === 'answer') return otvetit(...flow.answer(RAB, r, a.text));
    const res = flow.next_step(RAB, r);
    flow.save(RAB, r);
    return otvetit(...(res || flow.instruction(RAB, r)));
  } catch (e) {
    if (!(e instanceof base.StoreError)) throw e;
    return otvetit(12, 'fakty', 'СКАЖИ ЧЕЛОВЕКУ дословно: «' + zaglavnaya(e.message) + '. Ничего не записано.»\n\n' +
      'Больше ничего не делай.\n');
  }
}

/** Имя класса ошибки для текста сбоя: ошибки переноса — имя Python, ошибки ОС — по коду. */
function imya(e) {
  if (e && e.pyType === 'OSError') return e.imya || base.imya_oshibki(e);
  if (e && e.pyType) return e.pyType;
  if (e && e.code) return base.imya_oshibki(e);
  return (e && e.name) || 'Error';
}

function _main() {
  try {
    return main();
  } catch (e) {  // сбой программы: строка протокола и что сказать, а не трассировка
    if (e instanceof SystemExit) throw e;
    const dalshe = process.argv.slice(2, 3).includes('start') ? 'Человек скажет «продолжай» — повтори ту же команду start.'
      : 'Человек скажет «продолжай» — выполни команду where с тем же id.';
    return otvetit(14, 'sboy', 'СКАЖИ ЧЕЛОВЕКУ дословно: «Сбор базы знаний остановился на сбое программы (' + imya(e) +
      ': ' + base.kus(String((e && e.message) || ''), 0, 200) + '). Ничего не потеряно: ход сохранён на прошлом шаге, ' +
      'файлы базы на месте.»\n\nСам не повторяй. ' + dalshe + '\n');
  }
}

Object.assign(D, { launch, integrity, RAB, OTVET, _komanda, otvetit, KLYUCHI, KOMANDY, _Razbor, POMOSHCH, _iz_par, main,
  _main });

if (require.main === module) {
  try {
    process.exitCode = _main();
  } catch (e) {
    if (!(e instanceof SystemExit)) throw e;  // -h: справка напечатана, выход 0
    process.exitCode = e.kod;
  }
}
