'use strict';
// Вход GM Copilot на JS — перенос start.py (эталон — он, рядом): куда вести человека по его словам и что дальше по
// записям предприятия. Команды route, menu, pick, next и протокол ответа (`GO <код> <слово> <файл>`) — в шапке
// start.py, здесь не повторяются. Node 18+, CommonJS, без пакетов; в сеть не ходит, записей предприятия не пишет.
//
//     node start.cjs route words=@slova | menu | pick answer=@otvet | next [from=<модуль>]
//
// Запуск в GM Copilot: {{node}} "{{tools}}/run.cjs" start tools/start.cjs <команда> …
// «Что дальше» читает модель «Предприятия сегодня» модуля «Профиль предприятия» — eplib/zavod.cjs, функция build().
//
// Чем JS отличается от Python: файл вопроса — Map, обращения к нему строгие (битый файл роняет JS там же, где Python).
// Сбой программы (код 14) несёт стек JS, а не traceback Python. Текст ошибки ОС (код 12) — «[Errno N] …: 'путь'», как
// у Python для open(); у ошибок Win32 (WinError) Python пишет текст Windows на языке системы — его JS не повторяет.
const fs = require('fs');
const path = require('path');
const C = require('./golib/common.cjs');
const D = require('./golib/dalshe.cjs');
const K = require('./golib/karta.cjs');
const M = require('./golib/marshrut.cjs');
const { Refusal, answer, ask, clear_question, load_question, parse_kv, save_question, say, work, T, ravno, heshiruemoe,
  pget, pidx, pobhod, plen, pyStrVse, pct, cmpPy, tipPy, oshibkaOs, strOs, formatExc } = C;
const { PyError, str } = C._sovm;

const E = module.exports;
E.VERSION = '0.1';
// модуль «Профиль предприятия» — соседняя папка модулей: в исходниках postavka/, в пакете modules/
E.ENTERPRISE = C.ENTERPRISE;
E.MODULI = ['quality', 'sales', 'supply', 'shop-floor', 'breakdown', 'enterprise', 'company-data', 'trade-study', 'co-cfo'];
const PICK = 'Ответ человека запиши как есть в .backlog/vvod/otvet.txt и выполни start.py pick answer=@otvet.\n';

/** Модель «Предприятия сегодня» модуля «Профиль предприятия»: берётся только её функция build() — модель по договору
 *  factory-today; день и «сейчас» — из самой модели (day, built_at). */
function zavod() {
  const p = path.join(E.ENTERPRISE, 'eplib', 'zavod.cjs');
  let est = false;
  try {
    est = fs.statSync(p).isFile();
  } catch (e) {
    est = false;
  }
  if (!est) {
    throw new Refusal(12, 'ENV', say('Модуля «Профиль предприятия» в наборе нет — по записям предприятия подсказать '
      + 'нечего. Поставьте набор заново из архива.'));
  }
  return require(p);
}

/** K.DELA[delo] Python: нет такого дела — KeyError; список или словарь — TypeError. */
function delo_(d) {
  heshiruemoe(d);
  if (typeof d !== 'string' || !K.DELA.has(d)) throw new PyError('KeyError', pyStrVse(d));
  return K.DELA.get(d);
}

const opt = (n, target, words) => (words === undefined ? new Map([['n', n], ['target', target]])
  : new Map([['n', n], ['target', target], ['words', words]]));

// ---------------------------------------------------------------- переход в навык

/** Ответ «перейди в навык»: человеку — название словами карты, модели — имя навыка и его слова. */
function v_navyk(delo, slova) {
  const [navyk, nazv] = delo_(delo);
  clear_question();       // прежний вопрос отвечен: номер в следующем сообщении к нему не относится
  const peredat = T(slova) ? pct('слова человека как есть: «%s»', [slova]) : 'слова человека как есть';
  return answer(0, 'GO', say(pct('Это навык «%s» — запускаю.', [nazv]), work(pct(
    'Перейди в навык %s и передай ему %s. Недостающее навык спросит сам. Больше ничего не делай.', [navyk, peredat]))));
}

/** Один вопрос с вариантами: дела, между которыми словарь не выбрал. */
function vopros_dela(dela, slova) {
  const opts = pobhod(dela).map((d, i) => opt(i + 1, d, slova));
  save_question('dela', opts, slova);
  const t = 'Уточните, что нужно: ' + opts.map((o) => pct('%d — %s', [o.get('n'), delo_(o.get('target'))[2]])).join(' · ') + '.';
  return answer(0, 'ASK', ask(t, PICK));
}

function menu_tekst(nachalo = 'С чего начнём?') {
  const opts = K.MENU.map(([n, , t]) => opt(n, t));
  save_question('menu', opts);
  return pct('%s %s.', [nachalo, K.MENU.map(([n, s]) => pct('%d — %s', [n, s])).join(' · ')]);
}

function proizv_tekst() {
  const opts = K.MENU_PROIZV.map(([n, , t]) => opt(n, [...t]));
  save_question('proizv', opts);
  return pct('Что именно? %s.', [K.MENU_PROIZV.map(([n, s]) => pct('%d — %s', [n, s])).join(' · ')]);
}

// ---------------------------------------------------------------- команды

function cmd_route(args) {
  const kv = parse_kv(args, ['words']);
  const slova = str.strip(T(kv.get('words')) ? kv.get('words') : '');
  if (!slova) {
    throw new Refusal(11, 'USAGE', work('route — с words=@slova: слова человека как есть в .backlog/vvod/slova.txt.'));
  }
  return marshrut(slova);
}

function marshrut(slova) {
  const [vid, d] = M.reshit(slova);
  if (vid === 'go') {
    if (d === 'menu') return vhod();
    if (d === 'next') return cmd_next([]);
    return v_navyk(d, slova);
  }
  if (vid === 'ask') return vopros_dela(d, slova);
  // дела в словах нет: просьба не про производство и компанию — модель делает её сама; иначе — один вопрос
  const slabye = d.filter((x) => K.DELA.has(x));
  let vopr;
  if (slabye.length) {
    const opts = slabye.map((x, i) => opt(i + 1, x, slova));
    opts.push(opt(opts.length + 1, 'menu'));
    save_question('dela', opts, slova);
    vopr = pct('Уточните, что нужно: %s · %d — другое: покажите, что вы умеете.', [
      opts.slice(0, -1).map((o) => pct('%d — %s', [o.get('n'), K.DELA.get(o.get('target'))[2]])).join(' · '), opts.length]);
  } else {
    vopr = menu_tekst('В наборе нет такого дела — или я не понял, о чём речь. С чего начнём?');
  }
  // дело производства или компании без навыка (зарплата, кадры, бухгалтерия) модель не делает сама: экзамен 6.1 07.12 —
  // «посчитать зарплату по табелю» уходило в «сделай её сам», и модель бралась считать
  return answer(0, 'NONE', work(
    'В словах человека нет дела, которое ведёт навык набора. Просьба обычная — письмо, перевод, объяснение, '
    + 'текст, вопрос не о производстве и не о компании — сделай её сам, без навыков набора, и больше ничего не делай. '
    + 'Человек говорит о деле производства или компании (зарплата, кадры, бухгалтерия…) — этого набор не делает: сам не '
    + 'делай и не предлагай, задай вопрос ниже.') + '\n' + ask(vopr, PICK));
}

function vhod() {
  return answer(0, 'START', work(
    'Это вход. По порядку: шаг «Знакомство» навыка (если знакомства ещё нет в этом чате), шаг «Профиль '
    + 'предприятия», затем выполни start.py menu.'));
}

function cmd_menu(args) {
  if (args.length) throw new Refusal(11, 'USAGE', work('menu — без аргументов.'));
  return answer(0, 'ASK', ask(menu_tekst(), PICK));
}

/** str(x) == nomer Python (x — что лежит в файле вопроса). */
const kakStroka = (x) => pyStrVse(x);

function cmd_pick(args) {
  const kv = parse_kv(args, ['answer']);
  const otvet = str.strip(T(kv.get('answer')) ? kv.get('answer') : '');
  if (!otvet) {
    throw new Refusal(11, 'USAGE', work('pick — с answer=@otvet: ответ человека как есть в .backlog/vvod/otvet.txt.'));
  }
  const q = load_question();
  const bez = str.strip(otvet, ' .)');
  const nomer = bez ? str.split(bez)[0] : '';
  if (!T(q) || !str.isdigit(nomer)) return marshrut(otvet);   // не номер: слова человека — маршрут заново
  let o = null;
  for (const x of q.get('options')) {
    if (kakStroka(pidx(x, 'n')) === nomer) { o = x; break; }
  }
  if (o === null) {
    return answer(10, 'PICK', ask('Такого номера в вопросе нет. Назовите номер из списка или скажите словами, '
      + 'что нужно.', PICK));
  }
  const t = pidx(o, 'target');
  if (ravno(pidx(q, 'kind'), 'next')) return v_navyk(t, ili(pget(o, 'words'), ''));
  if (Array.isArray(t)) {      // меню «Производство»: одно дело — сразу, два — вопрос
    if (ravno(t, ['next'])) return cmd_next([]);
    return t.length === 1 ? v_navyk(t[0], '') : vopros_dela(t, '');
  }
  if (t === 'proizv') return answer(0, 'ASK', ask(proizv_tekst(), PICK));
  if (t === 'free') {
    return answer(0, 'ASK', ask('Опишите задачу своими словами.', 'Слова человека запиши как есть в '
      + '.backlog/vvod/slova.txt и выполни start.py route words=@slova.\n'));
  }
  if (t === 'menu') return answer(0, 'ASK', ask(menu_tekst(), PICK));
  if (t === 'next') return cmd_next([]);
  return v_navyk(t, ili(pget(o, 'words'), ''));
}

const ili = (x, d) => (T(x) ? x : d);

function cmd_next(args) {
  const kv = parse_kv(args, ['from']);
  const iz = kv.has('from') ? kv.get('from') : null;
  if (T(iz) && !E.MODULI.includes(iz)) throw new Refusal(11, 'USAGE', work(pct('from — модуль: %s.', [E.MODULI.join(', ')])));
  const m = zavod().build();
  const [now, today] = D.segodnya(m);
  if (D.pusto(m)) {
    return answer(0, 'EMPTY', say(
      'Записей предприятия пока нет: ни суток цеха, ни поломок, ни актов, ни запросов заказчиков, ни закупок. '
      + 'Подсказать следующий шаг не из чего.', 'Захочет человек начать — выполни start.py menu. Больше ничего '
      + 'не делай.\n'));
  }
  const sh = D.poryadok(D.shagi(m, now, today), iz);
  const svezh = D.svezhest(m);
  const neVzyato = plen(ili(pget(m, 'not_taken'), []));
  const hvost = neVzyato ? pct('\nНе учтено записей: %d — какие и почему, видно на странице «Предприятие сегодня».', [neVzyato])
    : '';
  if (!sh.length) {
    return answer(0, 'OK', say(pct('По записям на %s ничего не висит.\n%s%s', [today.strftime('%d.%m.%Y'), svezh, hvost])));
  }
  const pokaz = sh.slice(0, D.POKAZAT);
  const stroki = [];
  pokaz.forEach((s, i) => {
    const metka = T(pidx(s, 'safety')) ? 'Угроза людям: ' : T(pidx(s, 'overdue')) ? 'Срочно: ' : '';
    stroki.push(pct('%d. %s%s', [i + 1, metka, pidx(s, 'text')]));
  });
  if (sh.length > pokaz.length) stroki.push(pct('И ещё %d — на странице «Предприятие сегодня».', [sh.length - pokaz.length]));
  save_question('next', pokaz.map((s, i) => opt(i + 1, pidx(s, 'delo'), pidx(s, 'words'))));
  const tekst = pct('Что дальше — по записям на %s:\n%s\n%s%s\nС чего продолжим? Назовите номер.', [
    today.strftime('%d.%m.%Y'), stroki.join('\n'), svezh, hvost]);
  return answer(0, 'NEXT', say(tekst, PICK));
}

E.COMMANDS = new Map([['route', cmd_route], ['menu', cmd_menu], ['pick', cmd_pick], ['next', cmd_next]]);

function main(argv = null) {
  argv = argv === null ? process.argv.slice(2) : argv;
  const cmd = argv.length ? argv[0] : '';
  try {
    if (!E.COMMANDS.has(cmd)) {
      throw new Refusal(11, 'USAGE', work(pct('Команды: %s.', [[...E.COMMANDS.keys()].sort(cmpPy).join(', ')])));
    }
    return E.COMMANDS.get(cmd)(argv.slice(1));
  } catch (e) {
    if (e instanceof Refusal) return answer(e.code, e.word, e.text);
    if (oshibkaOs(e)) return answer(12, 'ENV', say(pct('Файл или папка недоступны: %s. Ничего не записано.', [strOs(e)])));
    // сбой программы: человеку как есть
    return answer(14, 'CRASH', say(pct('Сбой программы входа:\n%s', [formatExc(e)])));
  }
}

Object.assign(E, { zavod, v_navyk, vopros_dela, menu_tekst, proizv_tekst, cmd_route, marshrut, vhod, cmd_menu, cmd_pick,
  cmd_next, main });

if (require.main === module) process.exitCode = main();
