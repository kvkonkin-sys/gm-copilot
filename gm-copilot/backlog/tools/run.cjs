'use strict';
// Запуск программы модуля набора — после сверки пакета с отпечатками. Перенос run.py на JavaScript (эталон — run.py,
// сверка — js/sluchai/js-03-karkas стендом js/stend/sverka.cjs).
//
//     run.cjs <модуль> <путь от код/ модуля> [аргументы…]
//     run.cjs co-cfo tools/fincalc.py cash13 расчёт.json
//
// Модуль — папка modules/<модуль>/ установленного пакета со своим кодом в код/. Эта программа сверяет пакет
// (integrity.verify — те же отпечатки, что у программ ядра) и только потом передаёт управление программе модуля — с её
// аргументами, в той же рабочей папке; ответ и код выхода — её. Путь — только внутри код/ модуля и только к файлу из
// отпечатков пакета.
//
// Чем отличается от run.py: программа модуля — на JS. Путь можно дать как у Python (tools/fincalc.py) — запустится
// tools/fincalc.cjs рядом с ним — или сразу .cjs. Программа идёт как главная (require.main === module), с
// process.argv = [node, программа, аргументы…].
const fs = require('fs');
const path = require('path');
const Module = require('module');

function sovmPut() {  // как в launch.cjs: в пакете — tools/sovm, в исходниках — js/sovm репозитория
  const vPakete = path.join(__dirname, 'sovm', 'sovm.cjs');
  if (fs.existsSync(vPakete) || fs.existsSync(path.join(__dirname, '..', '..', 'python.txt'))) return vPakete;
  return path.join(__dirname, '..', '..', '..', 'js', 'sovm', 'sovm.cjs');
}
const { str, ospath, pyPrint, json } = require(sovmPut());

// установленный пакет: сверка кода с отпечатками (python.txt, CHECKSUMS); исходники без пакета — без сверки
function mozhet(imya) {
  try {
    return require(imya);
  } catch (e) {
    if (e && e.code === 'MODULE_NOT_FOUND' && String(e.message).includes(path.basename(imya))) return null;
    throw e;
  }
}
let integrity = mozhet('./integrity.cjs');
const launch = mozhet('./launch.cjs');
if (!integrity || !launch) integrity = null;

const ZDES = ospath.dirname(ospath.abspath(__filename));
const KOREN = ospath.dirname(ospath.dirname(ZDES));  // tools → backlog → пакет
const MODULI = ospath.join(KOREN, 'modules');

function otvet(kod, slovo, tekst) {
  const papka = '.backlog';
  fs.mkdirSync(papka, { recursive: true });
  const put = ospath.join(papka, 'otvet.md');
  fs.writeFileSync(put, str.rstrip(tekst) + '\n', 'utf8');
  pyPrint('BL ' + kod + ' ' + slovo + ' ' + put.split(ospath.SEP).join('/'));
  return kod;
}

/** [полный путь к программе модуля, ''] или [null, почему её нет]. */
function programma(modul, rel) {
  if (!modul || modul.startsWith('.') || modul.includes('/') || modul.includes('\\')) {
    return [null, 'модуль «' + modul + '» — имя папки в modules/, без путей'];
  }
  const kod = ospath.join(MODULI, modul, 'код');
  if (!ospath.isdir(kod)) {
    const est = ospath.isdir(MODULI) ? fs.readdirSync(MODULI).sort(json.cmpCodepoints) : [];
    return [null, 'модуля «' + modul + '» нет; есть: ' + (est.join(', ') || 'ни одного')];
  }
  const put = ospath.normpath(ospath.join(kod, ...rel.replace(/\\/g, '/').split('/')));
  if (!put.startsWith(ospath.normpath(kod) + ospath.SEP) || !(put.endsWith('.py') || put.endsWith('.cjs'))) {
    return [null, 'путь «' + rel + '» — не программа внутри код/ модуля ' + modul];
  }
  const js = put.endsWith('.py') ? put.slice(0, -3) + '.cjs' : put;
  if (!ospath.isfile(js)) {
    if (js !== put && ospath.isfile(put)) {
      return [null, 'программа ' + rel + ' модуля ' + modul + ' есть только на Python, а этот набор запускает программы ' +
        'на JavaScript (' + rel.replace(/\.py$/, '.cjs') + ' нет)'];
    }
    return [null, 'в модуле ' + modul + ' нет программы ' + rel];
  }
  return [js, ''];
}

/** У Python — замена знаков вне кодировки вывода (труба Windows — cp1251). Node пишет UTF-8 всегда: делать нечего. */
function vyvod_bez_padeniy() {}

/** Код выхода ответа — или undefined: программа модуля запущена, код выхода — её. */
function main(argv) {
  vyvod_bez_padeniy();
  if (argv.length < 2) {
    return otvet(10, 'vhod', 'КОМАНДА НЕ ПРОШЛА: нужно «run.py <модуль> <путь от код/> [аргументы]», например ' +
                             '«run.py co-cfo tools/fincalc.py cash13 расчёт.json».');
  }
  if (integrity) integrity.verify();  // пакет изменён — ответ с кодом 12 и выход
  const [put, pochemu] = programma(argv[0], argv[1]);
  if (!put) return otvet(10, 'vhod', 'КОМАНДА НЕ ПРОШЛА: ' + pochemu + '.');
  if (integrity) {
    const otp = integrity.otpechatki(KOREN);
    const rel = ospath.relpath(put, KOREN).split(ospath.SEP).join('/');
    if (otp !== null && !otp.has(rel)) {
      return otvet(12, 'integrity', 'Программы ' + rel + ' нет в отпечатках набора — запускать её нельзя. Поставьте ' +
                                    'набор заново из архива.');
    }
  }
  process.argv = [process.argv[0], put].concat(argv.slice(2));
  Module.runMain(put);  // как прямой запуск: программа — главная, соседние модули — по её пути
  return undefined;
}

module.exports = { ZDES, KOREN, MODULI, otvet, programma, vyvod_bez_padeniy, main };

if (require.main === module) {
  const kod = main(process.argv.slice(2));
  if (kod !== undefined) process.exitCode = kod;
}
