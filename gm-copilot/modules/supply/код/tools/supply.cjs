'use strict';
// Запрос поставщикам на JS — перенос supply.py (эталон — он, рядом): пакет запроса цены с двумя стопами, черновики
// писем, учёт ответов, разбор ответов в одну форму, сравнение по разрывам и запись выбора закупщика. Node 18+,
// CommonJS, без пакетов; в сеть не ходит, писем не отправляет. Команды, коды ответа и тексты — те же, что у supply.py
// (описание — в его шапке, она же — DOC ниже, и в README модуля).
//
// Запуск в GM Copilot: {{node}} "{{tools}}/run.cjs" supply tools/supply.cjs <команда> …
// Ответ — строка `SP <код> <слово> <файл>`, что делать дальше — в файле .supply/otvet.md.
//
// Части программы — в supplylib/ (по разделам supply.py): obshchee — поведение Python в JS; osnova — вывод, файлы,
// ввод, согласие, числа, единицы, имена; zapros — запрос, стопы, спрос, проверка наружу; pisma — new, package,
// release, письма; otvety — учёт ответов и разбор ответа поставщика; sravnenie — сравнение, выбор, check. Функции
// всех частей — в одном объекте (он же module.exports), с именами supply.py.
//
// Чем отличается от Python: текст сбоя (код 14) — «тип: текст» ошибки JS, когда сбой — не ошибка Python-образца;
// рекомендованные по разным количествам — в порядке количеств (у Python — порядок множества).
const path = require('path');

const o = require(path.join(__dirname, 'supplylib', 'obshchee.cjs'));
for (const chast of ['osnova', 'zapros', 'pisma', 'otvety', 'sravnenie']) require(path.join(__dirname, 'supplylib', chast + '.cjs'));

const M = o.M;
const { PyError, pyPrint } = o._sovm;
const { pct } = o;

// Шапка supply.py — текст подсказки при неизвестной команде, слово в слово.
M.DOC =   "Запрос поставщикам — инструмент навыка: пакет запроса цены с двумя стопами, черновики писем, учёт ответов,\n" +
  "разбор ответов в одну форму, сравнение по разрывам и запись выбора закупщика. Только стандартная библиотека, в сеть\n" +
  "не ходит, писем не отправляет.\n" +
  "\n" +
  "    python supply.py new <номер> [flag=<файл отметки>]  папка события и заготовка zapros.json; с отметкой «вина\n" +
  "                                                        поставщика» — запрос на другого поставщика (отметка подтверждена)\n" +
  "    python supply.py package <номер>                    стопы (ревизия, гриф), спрос, пропуски, кандидаты, пакет\n" +
  "    python supply.py release <номер> otvet=- [name=-]             выпуск пакета закупщиком: голое «да» и имя\n" +
  "    python supply.py draft <номер>                      черновик письма каждому поставщику (отправляет человек)\n" +
  "    python supply.py track <номер> [new_due=<дата>]     учёт ответов, дни просрочки, черновики напоминаний\n" +
  "    python supply.py track <номер> inn=<ИНН> status=sent|chased|extended|declined date=<дата> text=-\n" +
  "    python supply.py ingest <номер> <ИНН>               ответ поставщика → предложение по договору, пропуски\n" +
  "    python supply.py compare <номер>                    сравнение по разрывам, готовность, рекомендация\n" +
  "    python supply.py decide <номер> decision=award supplier=<ИНН> text=- [name=-] [otvet=-]   запись\n" +
  "                                                        выбора: программа повторяет решение, записывает на «да»\n" +
  "    python supply.py check <номер> <файл|->             письмо готово к показу? запретного внутри нет\n" +
  "\n" +
  "«ключ=-» — слова человека стандартным вводом (6.6.1): heredoc оболочки (<<'OTVET' … OTVET), один ввод на команду;\n" +
  "недостающее (имя, «да») программа спрашивает следующим ходом и помнит сказанное. Служебного файла нет — путь\n" +
  "такого файла утекал человеку. Прежний ключ файла («@ключ» — файл слов в служебной папке) программа понимает, но не\n" +
  "предлагает; имя можно и прямо: name=\"Фамилия Имя\".\n" +
  "\n" +
  "Ответ — строка `SP <код> <слово> <файл>`, подробности — в файле ответа (для модели, не для человека). Коды: 0 — готово; 10 — вход не\n" +
  "принят или стоп, ничего не записано; 11 — неверный вызов; 12 — файл или папка недоступны; 14 — сбой.\n" +
  "\n" +
  "Папка данных — `База-знаний-продукта/_Моды/supply/`, если база знаний есть, иначе `.supply/`; в ней папка события\n" +
  "`<номер>/`: zapros.json (запрос, пишет модель по словам закупщика), ход.json (состояние, пишет код), пакет.md,\n" +
  "письма.md, напоминания.md, ответ-<ИНН>.md (ответ поставщика как пришёл), карточка-<ИНН>.md (выписки слово в слово),\n" +
  "предложение-<ИНН>.json (договор gm-copilot/contracts/supplier-bid.md), переоформление-<ИНН>.md, сравнение.md,\n" +
  "сравнение.json, варианты-для-сравнения.csv (таблица вариантов для модуля trade-study), выбор.json, выборы.jsonl,\n" +
  "учёт.json (кому запрос ушёл и срок ответа — для «Предприятия сегодня»).\n" +
  "\n" +
  "Что держит код, а не модель: два стопа до сборки пакета; цена действующего поставщика, целевая цена и чужие имена не\n" +
  "попадают ни в пакет, ни в письма; письмо — черновик, отправку записывают только со слов закупщика и с его датой;\n" +
  "молчание — не отказ; ответ переносится дословно, цена партии не делится на штуки; пропуски поля считает код;\n" +
  "сравнение по каждому разрыву отдельно, без пересчёта между разрывами и валютами; НДС — по признаку «НДС к вычету»;\n" +
  "выбор записывается только после показанного сравнения, словами, где назван поставщик, и с именем.\n" +
  "\n" +
  "Логика — по образцу открытого набора навыков для производства (Apache 2.0).\n" +
  "";

M.KOMANDY = { new: M.k_new, package: M.k_package, release: M.k_release, draft: M.k_draft, track: M.k_track,
  ingest: M.k_ingest, compare: M.k_compare, decide: M.k_decide, check: M.k_check };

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
  M._VVOD.length = 0;   // стандартный ввод — свой у каждого вызова
  if (!argv.length || !Object.prototype.hasOwnProperty.call(M.KOMANDY, argv[0])) {
    pyPrint(M.DOC);
    pyPrint('SP 11 USAGE —');
    return 11;
  }
  try {
    return M._otvet(0, 'OK', M.KOMANDY[argv[0]](argv.slice(1)));
  } catch (e) {
    if (e instanceof M.Otkaz) return M._otvet(e.kod, e.slovo, e.tekst);
    return M._otvet(14, 'FAILURE', pct('СКАЖИ ЧЕЛОВЕКУ дословно:\n«Запрос поставщикам остановился на сбое программы '
      + '(%s: %s).»\n\nБольше ничего не делай.', [imyaOshibki(e), strOshibki(e)]));
  }
}

Object.assign(M, { imyaOshibki, strOshibki, main });
module.exports = M;

if (require.main === module) process.exitCode = main();
