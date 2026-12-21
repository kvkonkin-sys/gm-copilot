'use strict';
// Сравнение вариантов на JS — перенос trade.py (эталон — он, рядом): матрица «варианты × критерии», ранг,
// чувствительность, проверка записки, запись выбора человека. Node 18+, CommonJS, без пакетов; в сеть не ходит.
// Команды, коды ответа и тексты — те же, что у trade.py (описание — в его шапке, она же — DOC ниже, и в README модуля).
//
// Запуск в GM Copilot: {{node}} "{{tools}}/run.cjs" trade-study tools/trade.cjs <команда> <номер>
// Ответ — строка `TS <код> <слово> <файл>`, что делать дальше — в файле .trade-study/otvet.md.
//
// Части программы — в tradelib/ (по разделам trade.py): obshchee — поведение Python в JS; vhod — вывод, места,
// файлы, числа, таблица вариантов, матрица и проверка входа; raschet — допуск, нормировка, ранг, шум,
// чувствительность, сетка весов; tablica — таблица сравнения, отпечаток входа; komandy — new, score, check, choose,
// проверка записки, согласие и имя. Функции всех частей — в одном объекте (он же module.exports), с именами trade.py.
//
// Чем отличается от Python: текст сбоя (код 14) — «тип: текст» ошибки JS, когда сбой — не ошибка Python-образца.
const fs = require('fs');
const path = require('path');

const o = require(path.join(__dirname, 'tradelib', 'obshchee.cjs'));
for (const chast of ['vhod', 'raschet', 'tablica', 'komandy']) {
  const p = path.join(__dirname, 'tradelib', chast + '.cjs');
  if (fs.existsSync(p)) require(p);
}

const M = o.M;
const { PyError, pyPrint } = o._sovm;
const { pct } = o;

// Шапка trade.py — текст подсказки при неизвестной команде, слово в слово.
M.DOC =
  "Сравнение вариантов — инструмент навыка: матрица «варианты × критерии», ранг, чувствительность, проверка записки,\n" +
  "запись выбора человека. Только стандартная библиотека, в сеть не ходит.\n" +
  "\n" +
  "    python trade.py new <номер>        папка сравнения и заготовки матрицы и таблицы вариантов\n" +
  "    python trade.py score <номер>      проверка входа, ранг, полоса шума, чувствительность, сетка «ни при каких весах»\n" +
  "    python trade.py check <номер>      записка готова к показу? каждое число — из расчёта, разделы на месте\n" +
  "    python trade.py choose <номер>     вопрос человеку о выборе — вместе с рангом\n" +
  "    python trade.py choose <номер> variant=<код> text=@slova name=@kto [otvet=@otvet]   запись выбора на «да»\n" +
  "\n" +
  "Ответ — строка `TS <код> <слово> <файл>`, подробности — в файле `.trade-study/otvet.md`. Коды: 0 — готово; 10 — вход\n" +
  "не принят, ничего не записано; 11 — неверный вызов; 12 — файл или папка недоступны; 14 — сбой.\n" +
  "\n" +
  "Папка данных — `База-знаний-продукта/_Моды/trade-study/`, если база знаний есть, иначе `.trade-study/`; в ней\n" +
  "папка сравнения `<номер>/`: matrica.json (критерии, веса, требования), варианты.csv или варианты.json (договор\n" +
  "gm-copilot/contracts/variant-manifest.md), расчёт.json и таблица.md (пишет код), записка.md (пишет модель),\n" +
  "вопрос.json, выбор.json, выборы.jsonl (пишет код).\n" +
  "\n" +
  "Что держит код, а не модель: сумма весов ровно 100 — иначе вопрос человеку; направление и единица у каждого\n" +
  "критерия; источник у каждого значения; пустое — не ноль; обязательное требование — до баллов, нарушение —\n" +
  "дисквалификация; нормировка по допущенным; ничья и «в пределах шума» — законный ответ; чувствительность всегда;\n" +
  "каждое число записки — из расчёта; выбор записывается только после вопроса с рангом, со словами человека,\n" +
  "где назван вариант, с его именем и после его голого «да» на вопрос, который повторяет выбор.\n" +
  "\n" +
  "Логика сравнения — по образцу открытого набора навыков для производства (Apache 2.0).\n" +
  "";

// type(e).__name__ и str(e) ошибки — как у Python, где ошибка — Python-образца
function imyaOshibki(e) {
  if (e instanceof M.RZ.Otkaz) return 'Otkaz';
  if (e instanceof PyError) return e.pyType;
  if (o.oshibkaOs(e)) return o.imyaOs(e);
  return (e && e.name) || 'Error';
}
function strOshibki(e) {
  if (e instanceof M.RZ.Otkaz) return e.prichina;
  if (e instanceof PyError) return e.osError ? o.strOs(e) : e.message;
  if (o.oshibkaOs(e)) return o.strOs(e);
  return String(e && e.message);
}

function main(argv = null) {
  argv = argv === null ? process.argv.slice(2) : argv.slice();
  if (!argv.length || !Object.prototype.hasOwnProperty.call(M.KOMANDY || {}, argv[0])) {
    pyPrint(M.DOC);
    pyPrint('TS 11 USAGE —');
    return 11;
  }
  try {
    return M._otvet(0, 'OK', M.KOMANDY[argv[0]](argv.slice(1)));
  } catch (e) {
    if (e instanceof M.Otkaz) return M._otvet(e.kod, e.slovo, e.tekst);
    return M._otvet(14, 'FAILURE', pct('СКАЖИ ЧЕЛОВЕКУ дословно:\n«Сравнение остановилось на сбое программы (%s: %s).»'
      + '\n\nБольше ничего не делай.', [imyaOshibki(e), strOshibki(e)]));
  }
}

Object.assign(M, { imyaOshibki, strOshibki, main });
module.exports = M;

if (require.main === module) process.exitCode = main();
