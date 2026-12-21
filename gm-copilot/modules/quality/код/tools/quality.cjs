'use strict';
// Модуль качества на JS — перенос quality.py (эталон — он, рядом): акт о несоответствии, разбор причин и 8D, цепочка
// «акт → 8D». Node 18+, CommonJS, без пакетов; сеть не используется, наружу программа ничего не отправляет. Команды,
// коды ответа и тексты — те же, что у quality.py (описание — в его шапке, она же — DOC ниже, и в README модуля).
//
// Запуск в GM Copilot: {{node}} "{{tools}}/run.cjs" quality tools/quality.cjs <команда> …
// Ответ — строка `QA <код> <слово> <файл>`, что делать дальше — в файле .quality/otvet.md.
//
// Чем отличается от Python: следующая команда — quality.cjs через Node (run.cjs в пакете, иначе прямо файлом); текст
// сбоя (код 14) — «тип: текст» ошибки JS, когда сбой — не ошибка Python-образца (у Python — его исключение).
const fs = require('fs');
const path = require('path');

const ZDES = __dirname;
const LIB = path.join(ZDES, 'qualitylib');
const o = require(path.join(LIB, 'obshchee.cjs'));
const A = require(path.join(LIB, 'akt.cjs'));
const K = require(path.join(LIB, 'capa.cjs'));
const hod = require(path.join(LIB, 'hod.cjs'));
const naruzhu = require(path.join(LIB, 'naruzhu.cjs'));
const reestr = require(path.join(LIB, 'reestr.cjs'));

const { PyError, pyPrint, str, ospath } = o._sovm;
const { pct } = o;

const M = module.exports;

// Шапка quality.py — текст подсказки при неизвестной команде, слово в слово.
M.DOC = "Модуль качества: акт о несоответствии, разбор причин и 8D, цепочка «акт → 8D».\n" +
  "\n" +
  "Акт (шаги 1–3 цепочки):\n" +
  "    quality.py ncr new -  [--popravka]                 находка: деталь, партия, измерения с прибором, кто и когда\n" +
  "    quality.py ncr requirement <акт> -                 требование: документ и место; не нашлось — где искали\n" +
  "    quality.py ncr scope <акт> -                       сколько под подозрением: основа, рассуждение, выпуск\n" +
  "    quality.py ncr locate <акт> -                      пять мест; «не проверено» — не ноль\n" +
  "    quality.py ncr history <акт> <прежние акты|нет>    поиск повтора: четыре поиска, четыре исхода\n" +
  "    quality.py ncr escape <акт> -                      выход к заказчику, срок только из договора\n" +
  "    quality.py ncr write <акт>                         акт, уведомления, строка реестра; затем точка 1\n" +
  "    quality.py ncr close <акт>                         закрыть в реестре — по слову человека\n" +
  "    quality.py ncr notified <акт> words=- by=\"<имя>\" [at=<время>]   уведомление заказчику отправлено — со слов\n" +
  "                                                       человека (программа сама ничего не отправляет)\n" +
  "Разбор (шаги 4–7):\n" +
  "    quality.py capa timeline <акт> -                   шкала времени, сверка часов по событию в двух системах\n" +
  "    quality.py capa spc <акт> <выгрузка ОТК> [--column \"<столбец>\"] [--subgroup n] [--zone +05:00]\n" +
  "    quality.py capa cluster <акт> <выгрузка ОТК> [--column \"<столбец>\"]\n" +
  "    quality.py capa maint <акт> <ремонты|нет> [--window-days 7]\n" +
  "    quality.py capa candidates <акт> -                 форма цепочек причин\n" +
  "    quality.py capa 8d <акт> -                         8D: D1–D5 и D7; D6 и D8 — пустые формы\n" +
  "    quality.py capa flag <акт> -                       отметка «вина поставщика»\n" +
  "    quality.py capa redact <акт> [-]                   пакет для заказчика разницей; затем точка 2\n" +
  "Ход:\n" +
  "    quality.py next <акт>                              что дальше; открывает точку подтверждения\n" +
  "    quality.py status [<акт>]                          где стоит цепочка: шаг и точка\n" +
  "    quality.py answer <акт> otvet=-                    ответ человека на вопрос программы — его словами\n" +
  "    quality.py check <файл> [<акт>]                    документ для заказчика: деньги, чужие заказчики, люди, поставщик\n" +
  "    quality.py example <вид>                           образец входа: new, requirement, requirement-not-found, scope,\n" +
  "                                                       locate, escape, timeline, candidates, 8d, flag, redact\n" +
  "    quality.py register                                собрать РЕЕСТР.md заново\n" +
  "\n" +
  "«-» — вход стандартным вводом (6.6.1): JSON входа (кандидаты — текстом по форме) и слова человека идут в программу\n" +
  "heredoc-ом оболочки (<<'VHOD' … VHOD), без служебных файлов: путь такого файла утекал человеку. Прежний вход файлом\n" +
  "(путь вместо «-», otvet=@otvet, words=@slova by=@kto) программа понимает, но не предлагает.\n" +
  "Ответ — строка `QA <код> <слово> <файл>`, подробности — в файле ответа. Коды: 0 — готово; 10 — вход не\n" +
  "прошёл проверку, ничего не записано; 11 — неверный вызов; 12 — папка недоступна; 14 — сбой.\n" +
  "Записи — в `База-знаний-продукта/_Моды/quality/`, если база знаний есть, иначе в папке модуля рабочей папки.\n" +
  "Только стандартная библиотека; сеть не используется; наружу программа ничего не отправляет.\n" +
  "";

M.UCHEBNOE = path.join(path.dirname(path.dirname(ZDES)), 'учебное', 'входы');
// куда идёт заполненный образец: вид → команда (акт — номером из предыдущего ответа программы)
M.KUDA = { new: ['ncr new'], requirement: ['ncr requirement', '<акт>'], 'requirement-not-found': ['ncr requirement', '<акт>'],
  scope: ['ncr scope', '<акт>'], locate: ['ncr locate', '<акт>'], escape: ['ncr escape', '<акт>'],
  timeline: ['capa timeline', '<акт>'], candidates: ['capa candidates', '<акт>'], '8d': ['capa 8d', '<акт>'],
  flag: ['capa flag', '<акт>'], redact: ['capa redact', '<акт>'] };
M.OBRAZCY = o.D([['new', 'находка.json'], ['requirement', 'требование.json'], ['requirement-not-found', 'требование-нет.json'],
  ['scope', 'круг.json'], ['locate', 'места.json'], ['escape', 'выход.json'], ['timeline', 'шкала.json'],
  ['candidates', 'kandidaty.md'], ['8d', '8d.json'], ['flag', 'флаг.json'], ['redact', 'просьбы.json']]);

/** launch ядра, если программу запустил run.cjs (он его грузит) — как sys.modules.get('launch') у Python. */
function _launch() {
  for (const k of Object.keys(require.cache)) {
    if (path.basename(k) === 'launch.cjs' && require.cache[k].exports && typeof require.cache[k].exports.node === 'function') {
      return require.cache[k].exports;
    }
  }
  return null;
}

/** Начало следующей команды: Node пакета (launch.node ядра), в исходниках — Node, что запустил программу. */
function _node() {
  const Ln = _launch();
  if (Ln) {
    const n = Ln.node();
    if (n) return n;
  }
  return '"' + process.execPath.split('\\').join('/') + '"';
}

/** Как звать программу дальше: в установленном наборе — через run.cjs ядра (сверка отпечатков), иначе прямо. */
function _komanda() {
  const paket = path.dirname(path.dirname(path.dirname(path.dirname(ZDES))));   // tools→код→quality→modules
  const run = path.join(paket, 'backlog', 'tools', 'run.cjs');
  const py = _node();
  if (ospath.isfile(run)) return pct('%s "%s" quality tools/quality.cjs', [py, run.split('\\').join('/')]);
  return pct('%s "%s"', [py, path.resolve(__filename).split('\\').join('/')]);
}

function otvetit(kod, slovo, tekst) {
  let put;
  try {
    o.makedirs(o.PAPKA_OTVETA);
    put = ospath.join(o.PAPKA_OTVETA, 'otvet.md');
    fs.writeFileSync(put, str.rstrip(tekst) + '\n');
  } catch (e) {
    if ((e instanceof PyError && e.osError) || o.oshibkaOs(e)) {
      pyPrint(pct('QA 12 ENV — в рабочую папку нельзя писать: %s', [e instanceof PyError ? e.message : o.strOs(o.osErr(e))]));
      return 12;
    }
    throw e;
  }
  pyPrint(pct('QA %d %s %s', [kod, slovo, put.split(path.sep).join('/')]));
  return kod;
}

function example(argv) {
  if (!argv.length || !o.own(M.OBRAZCY, argv[0])) {
    throw new o.Otkaz(11, 'USAGE', o.ne_proshla(pct('вид образца — один из: %s.', [o.keys(M.OBRAZCY).join(', ')]), ''));
  }
  const ist = path.join(M.UCHEBNOE, M.OBRAZCY[argv[0]]);
  if (!ospath.isfile(ist)) {
    throw new o.Otkaz(14, 'FAILURE', pct('Сбой: образца %s нет в наборе — поставьте набор заново.', [M.OBRAZCY[argv[0]]]));
  }
  const tekst = fs.readFileSync(ist, 'utf8').replace(/\r\n?/g, '\n');
  const komanda = o.kom(...M.KUDA[argv[0]].concat(['-']));
  const kand = argv[0] === 'candidates';
  return [0, 'OK', o.rabota(pct(
    'Образец «%s» ниже — учебное вымышленное предприятие. Заполни его данными этого акта: из документов и слов '
    + 'человека, ничего не придумывая; чего нет — оставь пустым или null. Файл под него не заводи: передай '
    + 'заполненный %s программе стандартным вводом одной командой:\n%s\n%s\n%s\n'
    + 'Это не конец работы: сразу выполни команду и продолжай по ответу программы, пока она не запишет шаг (акт, 8D). '
    + 'Человеку об образце и входе не говори.\n\n```\n%s\n```', [argv[0], kand ? 'текст' : 'JSON', komanda,
      kand ? '<заполненный текст по форме>' : '<заполненный JSON>', o.METKA, str.strip(tekst)]))];
}

function check(argv) {
  if (!argv.length) throw new o.Otkaz(11, 'USAGE', o.ne_proshla('нужно: check <файл> [<акт>].', ''));
  if (!ospath.isfile(argv[0])) throw o.vhod(pct('файла «%s» нет.', [argv[0]]));
  const tekst = o.chitatTekst(argv[0], true);
  let akt = null, c = null;
  let ref = argv.length > 1 ? argv[1] : null;
  if (!ref) {
    for (const a of A.vse_akty()) {
      if (tekst.includes(o.I(a, 'ncr_ref'))) {
        ref = a.ncr_ref;
        break;
      }
    }
  }
  if (ref) {
    akt = A.zagruzit(ref);
    c = K.zagruzit(ref);
  }
  const kont = akt ? A.kontekst_naruzhu(akt, c) : o.D([]);
  const [bloki, nahodki] = naruzhu.proverit(tekst, kont);
  if (nahodki.length) {
    throw o.vhod(pct('документ «%s» наружу не годится:\n%s', [argv[0], nahodki.map((n) => '- ' + n).join('\n')]));
  }
  return [0, 'OK', o.skazhi(pct('Документ «%s» прошёл проверку: блоков для отправки — %d%s. Отправляете вы сами.', [argv[0],
    bloki.length, ref ? pct(', сверено с актом %s', [ref]) : ', акт не найден — проверены только деньги и форма']))];
}

function register() {
  const put = reestr.sobrat();
  if (!put) return [0, 'OK', o.skazhi('Реестр пуст: ни один акт ещё не записан.')];
  return [0, 'OK', o.rabota(pct('Реестр собран: %s. Он внутренний — в нём имена заказчиков и сроки уведомлений. Покажи '
    + 'его человеку целиком.', [o.otn(put)]))];
}

M.KOMANDY = new Map([
  ['ncr new', A.new], ['ncr requirement', A.requirement], ['ncr scope', A.scope], ['ncr locate', A.locate],
  ['ncr history', A.history], ['ncr escape', A.escape], ['ncr write', A.write], ['ncr close', hod.close],
  ['ncr notified', hod.notified], ['capa timeline', K.timeline], ['capa spc', K.spc_cmd], ['capa cluster', K.cluster],
  ['capa maint', K.maint], ['capa candidates', K.candidates], ['capa 8d', K.d8], ['capa flag', K.flag],
  ['capa redact', K.redact], ['next', hod.next_], ['status', hod.status], ['answer', hod.answer], ['check', check],
  ['example', example], ['register', register]]);

// type(e).__name__ и str(e) ошибки — как у Python, где ошибка — Python-образца
function imyaOshibki(e) {
  if (e instanceof o.Z.Otkaz) return 'Otkaz';
  if (e instanceof PyError) return e.pyType;
  if (o.oshibkaOs(e)) return o.imyaOs(e);
  return (e && e.name) || 'Error';
}
function strOshibki(e) {
  if (e instanceof o.Z.Otkaz) return e.prichina;
  if (e instanceof PyError) return e.osError ? o.strOs(e) : e.message;
  if (o.oshibkaOs(e)) return o.strOs(e);
  return String(e && e.message);
}

function main(argv = null) {
  argv = argv === null ? process.argv.slice(2) : argv.slice();
  o.KOM = _komanda();
  o._VVOD.length = 0;   // стандартный ввод — свой у каждого вызова
  let fn = null, ost = null;
  // ключи Python — кортежи: («ncr», «new») из двух слов, («next»,) из одного
  if (argv.length >= 2 && ['ncr', 'capa'].includes(argv[0]) && M.KOMANDY.has(argv[0] + ' ' + argv[1])) {
    fn = M.KOMANDY.get(argv[0] + ' ' + argv[1]); ost = argv.slice(2);
  } else if (argv.length && !argv[0].includes(' ') && M.KOMANDY.has(argv[0])) {
    fn = M.KOMANDY.get(argv[0]); ost = argv.slice(1);
  }
  if (fn === null) {
    return otvetit(11, 'USAGE', o.ne_proshla(pct('неизвестная команда «%s».', [argv.slice(0, 2).join(' ')]), M.DOC));
  }
  try {
    const [kod, slovo, tekst] = fn(ost);
    return otvetit(kod, slovo, tekst);
  } catch (e) {
    if (e instanceof o.Otkaz) return otvetit(e.kod, e.slovo, e.tekst);
    return otvetit(14, 'FAILURE', pct('Сбой программы: %s: %s. Скажи человеку, что программа сломалась, и передай '
      + 'этот файл тому, кто ставил набор.', [imyaOshibki(e), strOshibki(e)]));
  }
}

Object.assign(M, { _launch, _node, _komanda, otvetit, example, check, register, imyaOshibki, strOshibki, main });

if (require.main === module) process.exitCode = main();
