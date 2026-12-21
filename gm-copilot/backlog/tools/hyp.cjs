'use strict';
// Гипотезы о продукте: сигналы, проверка с планом и интент — ход ведёт программа, модель работает внутри шага. Перенос
// hyp.py на JavaScript (эталон — hyp.py, сверка — js/sluchai/w1-16-hyp стендом js/stend/sverka.cjs). Команды, ответы
// и файлы — те же.
//
//     node tools/hyp.cjs signals [for=Г<N>] | check [hyp=Г<N>] | intent [hyp=Г<N> | text=<изменение вне гипотез>]
//                        | answer id=H text=T | next id=H | where id=H
//
// Журнал гипотез — 07-Гипотезы-и-эксперименты/ГИПОТЕЗЫ.md базы знаний (формат базы GM Copilot). Ответ — строка
// `BL <код> <слово> .backlog/otvet.md`. Коды: 0 · 10 вход не прошёл · 12 окружение или журнал · 14 сбой.
//
// Чем отличается от hyp.py:
//   - следующая команда в ответах зовёт Node и hyp.cjs (launch.cjs: в GigaCowork — встроенный Node среды);
//   - разбор вызова — argrazbor.cjs (перенос argparse 3.13); справка -h — тот же текст с именем hyp.cjs;
//   - в тексте сбоя (BL 14) — имя класса ошибки Python, если она из переноса (KeyError, JSONDecodeError …), иначе JS;
//     текст ошибки ОС (OSError) — свой, у Python и Node он разный.
const fs = require('fs');
const path = require('path');

function sovmPut() {  // как в launch.cjs: в пакете — tools/sovm, в исходниках — js/sovm репозитория
  const vPakete = path.join(__dirname, 'sovm', 'sovm.cjs');
  if (fs.existsSync(vPakete) || fs.existsSync(path.join(__dirname, '..', '..', 'python.txt'))) return vPakete;
  return path.join(__dirname, '..', '..', '..', 'js', 'sovm', 'sovm.cjs');
}
const { ospath, pyPrint } = require(sovmPut());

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
const { PyError, str, pyRepr } = require(sovmPut());
const base = require('./kblib/base.cjs');
const common = require('./hyplib/common.cjs');
const signals = require('./hyplib/signals.cjs');
const check = require('./hyplib/check.cjs');
const intent = require('./hyplib/intent.cjs');
const { JournalError } = require('./hyplib/journal.cjs');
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

common.KOM = _komanda();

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

const KLYUCHI = ['id', 'text', 'hyp', 'for'];
const KOMANDY = ['signals', 'check', 'intent', 'answer', 'next', 'where'];
const MODULI = { signals, check, intent };

// Ошибка вызова — строка протокола и otvet.md, а не английская справка argparse
class _Razbor extends Razbor {
  error(message) {
    const e = new Error(message);
    e.pyType = 'ValueError';
    throw e;
  }
}

// справка argparse (format_help Python 3.13 для этого разбора, ширина 80) — с именем этой программы
const POMOSHCH = 'usage: hyp.cjs [-h] [--id ID] [--text TEXT] [--hyp HYP] [--for FOR]\n' +
  '               {signals,check,intent,answer,next,where}\n\n' +
  'positional arguments:\n  {signals,check,intent,answer,next,where}\n\n' +
  'options:\n  -h, --help            show this help message and exit\n  --id ID\n  --text TEXT\n  --hyp HYP\n' +
  '  --for FOR\n';

/** Аргументы вида ключ=значение — так их пишут навыки; форма --ключ значение тоже работает. */
function _iz_par(argv) {
  return argv.map((x) => {
    const i = x.indexOf('=');
    return i >= 0 && KLYUCHI.includes(x.slice(0, i)) ? '--' + x.slice(0, i) + '=' + x.slice(i + 1) : x;
  });
}

/** MODULI[r['kind']] Python: нет такого хода — KeyError. */
function modul(r) {
  const k = r.kind;
  if (typeof k !== 'string' || !Object.prototype.hasOwnProperty.call(MODULI, k)) {
    throw new PyError('KeyError', k === undefined ? "'kind'" : pyRepr(k));
  }
  return MODULI[k];
}

function main(argv) {
  let a = new _Razbor('hyp.cjs', POMOSHCH);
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
    if (Object.prototype.hasOwnProperty.call(MODULI, a.komanda)) {
      const m = MODULI[a.komanda];
      let r;
      let res;
      if (a.komanda === 'signals') {
        const dlya = a['for'];
        if (dlya && !common.hyp_number(dlya)) {  // «for=гипотеза 1» молча уходил в общий режим (Fable)
          return otvetit(10, 'vhod', common.error('не понял, для какой гипотезы решения: «' + base.kus(dlya, 0, 60) + '»',
            'Номер — в виде for=Г<N>, например for=Г3.'));
        }
        [r, res] = m.start(RAB, common.hyp_number(dlya));
      } else if (a.komanda === 'check') {
        [r, res] = m.start(RAB, common.hyp_number(a.hyp || a.text));
      } else {
        [r, res] = m.start(RAB, common.hyp_number(a.hyp), a.text);
      }
      common.save(RAB, r);
      return otvetit(...(res || m.instruction(RAB, r)));
    }
    const r = common.load(RAB, a.id);
    if (!common._py.bool(r)) {
      return otvetit(10, 'vhod', 'КОМАНДА НЕ ПРОШЛА: нет хода с id «' + a.id + '».\nНачни заново командой навыка.\n');
    }
    if (typeof r !== 'object' || Array.isArray(r)) {  // r['kind'] у Python на не-словаре
      throw new PyError('TypeError', Array.isArray(r) ? 'list indices must be integers or slices, not str'
        : typeof r === 'string' ? "string indices must be integers, not 'str'"
          : "'" + (r === true ? 'bool' : Number.isInteger(r) ? 'int' : 'float') + "' object is not subscriptable");
    }
    const m = modul(r);
    if (a.komanda === 'where') return otvetit(...m.instruction(RAB, r));
    let res;
    if (a.komanda === 'answer') {
      const t = str.strip(a.text || '');
      if (!t) return otvetit(10, 'vhod', common.error('ответ пуст', 'Передай слова человека в файле text.'));
      common.record_answer(r, t);
      res = m.answer(RAB, r, t);
    } else {
      res = m.next_step(RAB, r);
    }
    common.save(RAB, r);
    return otvetit(...(res || m.instruction(RAB, r)));
  } catch (e) {
    if (!(e instanceof JournalError)) throw e;
    return otvetit(12, 'zhurnal', 'СКАЖИ ЧЕЛОВЕКУ дословно: «Журнал гипотез не в том виде, чтобы его править: ' +
      e.message + '. Ничего не записано.»\n\nБольше ничего не делай.\n');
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
    const argv = process.argv.slice(2);
    const x = argv.find((s) => s.startsWith('id='));
    const rid = x === undefined ? '' : x.slice(3);
    const dalshe = rid ? 'выполни: ' + common.KOM + ' where id=' + rid
      : 'повтори ту же команду: ' + common.KOM + ' ' + argv.slice(0, 1).join(' ');
    return otvetit(14, 'sboy', 'СКАЖИ ЧЕЛОВЕКУ дословно: «Работа с гипотезами остановилась на сбое программы (' +
      imya(e) + ': ' + base.kus(String((e && e.message) || ''), 0, 200) + '). Ничего не потеряно: ход сохранён на ' +
      'прошлом шаге, журнал гипотез на месте.»\n\nСам не повторяй. Человек скажет «продолжай» — ' + dalshe + '\n');
  }
}

Object.assign(D, { launch, integrity, RAB, OTVET, _komanda, otvetit, KLYUCHI, KOMANDY, MODULI, _Razbor, POMOSHCH, _iz_par,
  main, _main });

if (require.main === module) {
  try {
    process.exitCode = _main();
  } catch (e) {
    if (!(e instanceof SystemExit)) throw e;  // -h: справка напечатана, выход 0
    process.exitCode = e.kod;
  }
}
