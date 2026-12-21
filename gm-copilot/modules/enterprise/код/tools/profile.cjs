'use strict';
// Профиль предприятия на JS — перенос profile.py (эталон — он, рядом): вход модуля enterprise, команды show, next, set,
// scan, confirm, reject, gaps, today. Что делает каждая команда и протокол ответа (`EP <код> <слово> <файл>`) — в шапке
// profile.py, здесь не повторяется. Node 18+, CommonJS, без пакетов.
//
//     node profile.cjs [show|next|set …|scan …|confirm …|reject …|gaps [entry]|today]
//
// Чем JS отличается от Python: профиль и предложения — Map (как dict); обращения к предложениям из файла профиля —
// строгие (pget, pidx, pobhod): битый файл роняет JS там же, где Python. Сбой программы (код 14) несёт стек JS, а не
// traceback Python. Текст ошибки ОС (код 12) — «[Errno N] …: 'путь'», как у Python для open(); у ошибок Win32
// (WinError) Python пишет текст Windows на языке системы — его JS не повторяет.
const fs = require('fs');
const C = require('./eplib/common.cjs');
const G = require('./eplib/gaps.cjs');
const I = require('./eplib/interview.cjs');
const M = require('./eplib/model.cjs');
const S = require('./eplib/scan.cjs');
const Z = require('./eplib/zavod.cjs');
const ZV = require('./eplib/zavod_vid.cjs');
const { GAPS_FILE, Refusal, answer, ask, data_dir, imya, parse_kv, plural, profile_path, say, show, soglasie, today, work,
  write_json, T, ravno, pyInt, pget, pidx, pitems, pobhod, vIn, heshiruemoe, pct, pjoin, pyStrVse, tipPy, cmpPy, os_ } = C;
const { PyError, pyRepr, str, dt, ospath } = C._sovm;

const E = module.exports;
const WIN = process.platform === 'win32';
E.VERSION = '0.1';
const NEXT = 'Потом: profile.py next';
E.NEXT = NEXT;
E.ASK_NAME = M.ASK_NAME;

const ili = (x, d) => (T(x) ? x : d);

/** x.startswith(p) Python: не строка — AttributeError. */
function nachalo(x, p) {
  if (typeof x !== 'string') throw new PyError('AttributeError', "'" + tipPy(x) + "' object has no attribute 'startswith'");
  return x.startsWith(p);
}

/** x[k] = v Python: не словарь — TypeError. */
function polozhit(x, k, v) {
  if (!(x instanceof Map)) {
    throw new PyError('TypeError', Array.isArray(x) ? 'list indices must be integers or slices, not str'
      : "'" + tipPy(x) + "' object does not support item assignment");
  }
  heshiruemoe(k);
  x.set(k, v);
}

/** Кто ответил: by= (проверяется как имя) или тот, кто заполняет профиль. Названо не имя — отказ с вопросом; имени нет —
 *  null (или отказ, если need). */
function who(pr, kv, need = false) {
  const said = str.strip(ili(pget(kv, 'by'), ''));
  if (T(said) && !T(imya(said))) throw M.name_refusal(said);
  let by = said;
  if (!T(by)) {
    const fb = pget(pr, 'filled_by');
    by = T(imya(fb)) ? fb : null;
  }
  if (need && !T(by)) {
    throw new Refusal(10, 'BY', ask(M.ASK_NAME, 'Ответ запиши как есть в .backlog/vvod/kto.txt своим инструментом '
      + 'записи файла и повтори команду, добавив by=@kto.\n'));
  }
  return by;
}

function cmd_show(args) {
  return answer(0, 'OK', say(M.summary(M.load())));
}

function cmd_set(args) {
  const [kv, pos] = parse_kv(args);
  if (pos.length || ![...kv.keys()].some((k) => k !== 'by')) {
    throw new Refusal(11, 'USAGE', work('set ключ=значение … — ключи в README модуля; слова человека — файлом: '
      + 'ключ=@ключ.'));
  }
  const pr = M.load();
  let by = who(pr, kv);
  if (!T(by)) by = T(imya(pget(kv, 'filled_by'))) ? kv.get('filled_by') : null;
  const changed = M.apply_set(pr, kv, by);
  const p = M.save(pr);
  const then = 'Если сюда привёл вопрос другого навыка — повтори его прежнюю команду; иначе выполни profile.py next.\n';
  if ([...kv.keys()].some((k) => ['rate', 'margin'].includes(k.split('.')[0]))) {
    // число из слов человека — назад ему: что именно записано
    return answer(0, 'OK', say(pct('Записал: %s. Если не так — поправьте.', [pjoin('; ', changed)]), then));
  }
  return answer(0, 'OK', work(pct('Записано в профиль (%s): %s.\n%s', [show(p), pjoin('; ', changed), then])));
}

// next((p for p in props if p.get('state') == st), None)
function pervoe(props, st) {
  for (const p of pobhod(props)) if (ravno(pget(p, 'state'), st)) return p;
  return null;
}

function cmd_next(args) {
  const pr = M.load();
  const props = ili(pget(pr, 'proposed'), []);
  let cur = pervoe(props, 'shown');
  if (!T(cur)) cur = pervoe(props, 'pending');
  let qs = I.questions(pr);
  if (qs.length && qs[0][0] === 'filled_by') {   // имя — первым: без него «да» не записать
    cur = null;
  } else if (T(cur) && vIn(pidx(cur, 'key'), M.SITE_KEYS) && !(T(pget(cur, 'site')) || T(M.site_name(pr)))) {
    qs = qs.filter((q) => q[0] === 'site');
    cur = null;
  }
  if (T(cur)) {
    polozhit(cur, 'state', 'shown');
    polozhit(cur, 'shown_at', dt.PyDateTime.now().astimezone().replace({ microsecond: 0 }).isoformat());
    M.save(pr);
    const [q, then] = I.proposal_question(pr, cur);
    return answer(0, 'ASK', ask(q, then));
  }
  if (!qs.length) return answer(0, 'DONE', work('Вопросов к человеку больше нет. Выполни profile.py gaps и передай его ответ.'));
  const [key, f, q] = qs[0];
  let then;
  if (key === 'filled_by') {
    then = pct('Его ответ запиши как есть в .backlog/vvod/kto.txt своим инструментом записи файла и выполни '
      + 'profile.py set filled_by=@kto\n%s\n', [NEXT]);
  } else {
    then = pct('Его ответ запиши как есть в .backlog/vvod/%s.txt своим инструментом записи файла (без кавычек) и '
      + 'выполни profile.py set %s=@%s\nОтвет «не знаю» или «нет» тоже запиши как есть — программа поймёт и '
      + 'больше не спросит.\n%s\n', [f, key, f, NEXT]);
  }
  return answer(0, 'ASK', ask(q, then));
}

const RESHENO = ['confirmed', 'rejected'];
const ZD = Z;   // Tup, PyDict, maxPy, plus — ключи и сравнения как у Python (из zavod.cjs)

// (p['key'], str(p.get('value')), p.get('site')) — ключ множества: нехешируемое — TypeError при добавлении
const podpis = (p) => new ZD.Tup(pidx(p, 'key'), pyStrVse(pget(p, 'value')), pget(p, 'site'));

// nid += 1: число (и bool) — как у Python; прочее — TypeError
function plus1(x) {
  if (!ZD.isNumB(x)) {
    throw new PyError('TypeError', typeof x === 'string' ? 'can only concatenate str (not "int") to str'
      : "unsupported operand type(s) for +=: '" + tipPy(x) + "' and 'int'");
  }
  return ZD.plus(x, 1);
}

function cmd_scan(args) {
  const [kv, folders] = parse_kv(args);   // eslint-disable-line no-unused-vars
  for (const d of folders) {
    if (!ospath.isdir(d)) throw new Refusal(12, 'FOLDER', work(pct('Папки %s нет. Спроси человека, где лежат выгрузки, и повтори scan.', [d])));
  }
  const pr = M.load();
  const files = [], skipped = [];
  for (const d of folders) {
    const [f, s] = S.scan_folder(d);
    files.push(...f);
    skipped.push(...s);
  }
  if (files.length) S.remember(folders, files);   // где лежат выгрузки, которые scan прочитал: их видит карта пробелов
  const props = S.derive(files).concat(S.from_modules(pr));
  const old = ili(pget(pr, 'proposed'), []);
  const decided = new ZD.PyDict();
  for (const p of pobhod(old)) if (vIn(pget(p, 'state'), RESHENO)) decided.add(podpis(p));
  const keep = pobhod(old).filter((p) => vIn(pget(p, 'state'), RESHENO));
  const ids = pobhod(old).map((p) => pidx(p, 'id'));
  let nid = ZD.maxPy(ids.length ? ids : [0]);
  const seen = new ZD.PyDict(), nov = [];
  for (const p0 of props) {
    const sig = podpis(p0);
    if (seen.has(sig) || decided.has(sig) || T(S.already(pr, p0))) continue;
    seen.add(sig);
    nid = plus1(nid);
    const p = new Map(p0);
    p.set('id', nid);
    p.set('state', 'pending');
    nov.push(p);
  }
  pr.set('proposed', keep.concat(nov));
  const path = M.save(pr);
  const lines = [];
  if (files.length) {
    lines.push('Прочитал шапки файлов:');
    for (const f of files) lines.push(pct('- %s — %s', [f.get('name'), f.get('title')]));
  }
  for (const [n, why] of skipped) lines.push(pct('- не прочитал %s: %s', [n, why]));
  if (nov.length) {
    lines.push(pct('Вывел из файлов и прежних настроек %s. Покажу по одному — подтвердите каждое или '
      + 'поправьте; до вашего «да» навыки их не используют.', [plural(nov.length, 'значение', 'значения', 'значений')]));
  } else {
    lines.push('Нового для профиля в файлах не нашёл: то, что в них есть, уже задано или вы на это уже ответили.');
  }
  return answer(0, 'OK', say(lines.join('\n'), work(pct('Профиль: %s. Дальше выполни profile.py next.', [show(path)]))));
}

function _proposal(pr, args, verb) {
  const [kv, pos] = parse_kv(args);
  if (pos.length !== 1 || !str.isdigit(pos[0])) {
    throw new Refusal(11, 'USAGE', work(pct('%s <номер предложения> — номер из вопроса программы.', [verb])));
  }
  const n = pyInt(pos[0]);
  let p = null;
  for (const x of pobhod(ili(pget(pr, 'proposed'), []))) {
    if (ravno(pidx(x, 'id'), n)) { p = x; break; }
  }
  if (!T(p)) throw new Refusal(10, 'NOPROPOSAL', work(pct('Предложения %d нет. Выполни profile.py next.', [n])));
  if (vIn(pidx(p, 'state'), RESHENO)) {
    throw new Refusal(10, 'DECIDED', work(pct('На предложение %d человек уже ответил. Выполни profile.py next.', [n])));
  }
  if (!ravno(pidx(p, 'state'), 'shown')) {
    throw new Refusal(10, 'NOTSHOWN', work(pct('Предложение %d человеку ещё не показано, а подтверждать можно только '
      + 'показанное — по одному. Выполни profile.py next и передай вопрос.', [n])));
  }
  return [kv, p];
}

function cmd_confirm(args) {
  const pr = M.load();
  const [kv, p] = _proposal(pr, args, 'confirm');
  const by = who(pr, kv, true);
  const value = str.strip(ili(pget(kv, 'value'), ''));
  if (T(pget(p, 'ask')) && !T(value)) {
    const [q, then] = I.proposal_question(pr, p);
    throw new Refusal(10, 'ASK', ask(q, then));
  }
  if (!T(value)) {
    // «да» — только словами человека и только голое (общее правило набора); «нет» — отклонить; иное — переспросить
    if (!kv.has('answer')) {
      throw new Refusal(10, 'ANSWER', work(pct('Нет ответа человека: его слова как есть — в .backlog/vvod/otvet.txt и '
        + 'profile.py confirm %d answer=@otvet. «Да» за человека не пиши.', [pidx(p, 'id')])));
    }
    const v = soglasie(kv.get('answer'));
    if (v === 'no') {
      return cmd_reject([pyStrVse(pidx(p, 'id'))].concat(T(pget(kv, 'by')) ? [pct('by=%s', [kv.get('by')])] : []));
    }
    if (v !== 'yes') {
      throw new Refusal(10, 'ASK', ask('Ответьте «да» или «нет».', pct('Ответ «%s» — не «да» и не «нет»: согласие — только '
        + '«да» без оговорок. Ничего не записано. Если человек поправил значение — его '
        + 'слова в .backlog/vvod/value.txt и profile.py confirm %d value=@value; иначе '
        + 'его новый ответ — в otvet.txt и снова profile.py confirm %d answer=@otvet.\n', [kv.get('answer'), pidx(p, 'id'), pidx(p, 'id')])));
    }
  }
  const files = pjoin(', ', ili(pget(p, 'files'), []));
  let raw = pget(p, 'value');
  raw = Array.isArray(raw) ? pjoin(', ', raw) : (raw === null || raw === undefined ? '' : pyStrVse(raw));
  const corrected = T(value) && value !== raw && !T(pget(p, 'ask'));
  const how = pct(corrected ? 'поправил вывод из %s' : (T(pget(p, 'ask')) ? 'назвал по выгрузке %s' : 'выведено из %s, подтвердил'), [files]);
  const kvset = new Map();
  polozhit(kvset, pidx(p, 'key'), T(value) ? value : raw);
  if (T(pget(p, 'site'))) kvset.set('site', pidx(p, 'site'));
  const changed = M.apply_set(pr, kvset, by, how);
  const meta = pget(p, 'rate');
  if (T(meta) && !corrected) {
    const key = pidx(p, 'key');
    const path = nachalo(key, 'rate.') ? pct('rates.%s', [Array.from(key).slice(5).join('')]) : 'margin';
    const r = M._get_path(pr, path);
    for (const [k, v] of pitems(meta)) if (v !== null && k !== 'by') polozhit(r, k, v);
    if (T(pget(meta, 'date')) && !T(pget(meta, 'valid_until'))) {
      const d = C.parse_date(pidx(meta, 'date'));
      if (d) polozhit(r, 'valid_until', d.add(new dt.PyTimedelta({ days: M.RATE_DAYS })).isoformat());
    }
    polozhit(r, 'by', by);
    polozhit(r, 'state', 'confirmed');
  }
  p.set('state', 'confirmed');
  p.set('by', by);
  p.set('at', today().isoformat());
  if (corrected) p.set('corrected_to', value);
  const path = M.save(pr);
  return answer(0, 'OK', work(pct('Записано в профиль (%s): %s — %s.\nВыполни profile.py next.', [show(path), pjoin('; ', changed), how])));
}

function cmd_reject(args) {
  const pr = M.load();
  const [kv, p] = _proposal(pr, args, 'reject');
  const by = who(pr, kv, true);
  p.set('state', 'rejected');
  p.set('by', by);
  p.set('at', today().isoformat());
  const key = pidx(p, 'key');
  if (nachalo(key, 'system.') && T(pget(p, 'ask'))) M.apply_set(pr, new Map([[key, 'нет']]), by, 'системы нет');
  M.history(pct('proposed.%d', [pidx(p, 'id')]), pget(p, 'value'), 'отклонено', by, 'нет');
  M.save(pr);
  return answer(0, 'OK', work(pct('Предложение %d отклонено (%s) — в профиль не идёт и больше не предлагается.\n'
    + 'Выполни profile.py next.', [pidx(p, 'id'), by])));
}

const ZAGOLOVOK_KARTY = '# Карта пробелов профиля предприятия\n\n';

function cmd_gaps(args) {
  const entry = args.length > 0 && args[0] === 'entry';
  if (args.length && !entry) throw new Refusal(11, 'USAGE', work('gaps или gaps entry.'));
  if (entry && !M.exists()) {
    return answer(0, 'NOPROFILE', work('Профиля предприятия ещё нет — человеку об этом ничего не говори и '
      + 'продолжай вход: задай вопрос «С чего начнём?».'));
  }
  const pr = M.load();
  const g = G.compute(pr);
  const p = ospath.join(data_dir(), GAPS_FILE);
  const dd = data_dir();
  os_(() => fs.mkdirSync(dd, { recursive: true }), dd);
  if (!ospath.isdir(dd)) os_(() => fs.mkdirSync(dd), dd);          // путь занят файлом: FileExistsError, как makedirs
  const full = G.text_full(pr, g, profile_path(), M.exists());
  os_(() => fs.writeFileSync(p, full, 'utf8'), p);
  if (entry) return answer(0, 'OK', say(G.text_short(pr, g, p), 'Потом продолжай вход: задай вопрос «С чего начнём?».\n'));
  // предложение заполнить пробелы — словами человека в самом тексте, команда — работа модели с меткой
  return answer(0, 'OK', say(str.rstrip(full.split(ZAGOLOVOK_KARTY).join('')) + '\n\n'
    + 'Заполним пробелы? Буду спрашивать по одному вопросу.',
  work('Согласится человек — выполни profile.py next и передай вопрос.')));
}

// Страница звалась «Завод сегодня» (кандидаты 6.1): у того, кто их ставил, модели и страницы лежат в прежних папках.
// Прежняя папка переезжает под новое имя; не вышло (папка открыта) — пишем в прежнюю: записи человека не теряются.
E.PAPKA_MODELI = 'предприятие-сегодня';
E.PREZHNYAYA_PAPKA_MODELI = 'завод';
E.PREZHNYAYA_PAPKA_STRANICY = 'Завод сегодня';

// OSError Python — ошибка файловой системы: PyError из os_ или ошибка fs Node (code и syscall)
const oshibkaOs = (e) => !!e && ((e instanceof PyError && e.osError === true)
  || (typeof e.code === 'string' && typeof e.syscall === 'string'));

function lexists(p) {
  try {
    fs.lstatSync(p);
    return true;
  } catch (e) {
    return false;
  }
}

/** Папка под новым именем; прежняя — переименовать в новую, а если нельзя — писать в прежнюю. */
function papka_s_prezhney(novaya, prezhnyaya) {
  if (ospath.isdir(novaya) || !ospath.isdir(prezhnyaya)) return novaya;
  // новое имя занято файлом: os.rename Python тут падает (Windows — FileExistsError, POSIX — NotADirectoryError),
  // а rename Node на Windows может заменить файл — не пробуем
  if (lexists(novaya)) return prezhnyaya;
  try {
    fs.renameSync(prezhnyaya, novaya);
  } catch (e) {
    if (oshibkaOs(e)) return prezhnyaya;
    throw e;
  }
  return novaya;
}

/** Страница «Предприятие сегодня»: модель (eplib/zavod.cjs) отдельно, вид (eplib/zavod_vid.cjs) отдельно. */
function cmd_today(args) {
  if (args.length) throw new Refusal(11, 'USAGE', work('today — без аргументов.'));
  const m = Z.build();
  const d = papka_s_prezhney(ospath.join(data_dir(), E.PAPKA_MODELI), ospath.join(data_dir(), E.PREZHNYAYA_PAPKA_MODELI));
  os_(() => fs.mkdirSync(d, { recursive: true }), d);
  if (!ospath.isdir(d)) os_(() => fs.mkdirSync(d), d);            // путь занят файлом: FileExistsError, как makedirs
  const mp = ospath.join(d, pct('модель-%s.json', [pidx(m, 'day')]));
  write_json(mp, m);
  const imya_str = pct('Предприятие-сегодня-%s', [pidx(m, 'day')]);
  const papka = papka_s_prezhney(ZV.OF.papka_dokumentov(process.cwd(), 'Предприятие сегодня'),
    ZV.OF.papka_dokumentov(process.cwd(), E.PREZHNYAYA_PAPKA_STRANICY));
  const [gotovo, net] = ZV.OF.vypustit(ZV.dokument(m), papka, imya_str);
  return answer(0, 'OK', say(pct('%s\nСтраница «Предприятие сегодня» — в папке «Документы», раздел «Предприятие сегодня», файл «%s»: %s.',
    [ZV.kratko(m), imya_str, ZV.OF.itog_vypuska(gotovo, net)]), work(pct(
    'Умеет среда открыть файл — открой страницу «%s» из папки «Документы», раздел «Предприятие сегодня»; путь человеку не '
    + 'называй. Больше ничего не делай.', [imya_str]))));
}

E.COMMANDS = new Map([['show', cmd_show], ['next', cmd_next], ['set', cmd_set], ['scan', cmd_scan],
  ['confirm', cmd_confirm], ['reject', cmd_reject], ['gaps', cmd_gaps], ['today', cmd_today]]);

// str(OSError) Python: «[Errno N] текст: 'путь'». Номера и тексты — C-библиотеки (open() у Python и на Windows идёт
// через неё); каталог вместо файла на Windows — «Permission denied», как у Python.
const ERRNO = { EPERM: [1, 'Operation not permitted'], ENOENT: [2, 'No such file or directory'],
  EACCES: [13, 'Permission denied'], EEXIST: [17, 'File exists'], ENOTDIR: [20, 'Not a directory'],
  EISDIR: [21, 'Is a directory'], EINVAL: [22, 'Invalid argument'] };

function strOs(e) {
  const kod = e.code === 'EISDIR' && WIN ? 'EACCES' : e.code;
  const z = ERRNO[kod];
  if (!z) return String(e.message);
  // путь — как его передал код (os_): Node в e.path пишет абсолютный
  const f = e instanceof PyError ? e.filename : e.path;
  const f2 = e instanceof PyError ? e.filename2 : e.dest;
  let s = '[Errno ' + z[0] + '] ' + z[1];
  if (typeof f === 'string') s += ': ' + pyRepr(f) + (typeof f2 === 'string' ? ' -> ' + pyRepr(f2) : '');
  return s;
}

// traceback.format_exc(limit=3) Python — здесь стек JS: три кадра и последняя строка «Тип: текст»
function formatExc(e) {
  const tip = e instanceof PyError ? e.pyType : (e && e.name) || 'Error';
  const text = e && e.message !== undefined ? String(e.message) : String(e);
  const kadry = String((e && e.stack) || '').split('\n').filter((s) => /^\s+at /.test(s)).slice(0, 3).reverse()
    .map((s) => {
      const m = /^\s+at (?:(.*?) \()?(.*?):(\d+):\d+\)?$/.exec(s);
      return m ? '  File "' + m[2] + '", line ' + m[3] + ', in ' + (m[1] || '<module>') + '\n' : '  ' + s.trim() + '\n';
    });
  return 'Traceback (most recent call last):\n' + kadry.join('') + tip + (text ? ': ' + text : '') + '\n';
}

function main(argv = null) {
  argv = argv === null ? process.argv.slice(2) : argv;
  const cmd = argv.length ? argv[0] : 'show';
  try {
    if (!E.COMMANDS.has(cmd)) {
      throw new Refusal(11, 'USAGE', work(pct('Команды: %s.', [[...E.COMMANDS.keys()].sort(cmpPy).join(', ')])));
    }
    return E.COMMANDS.get(cmd)(argv.slice(1));
  } catch (e) {
    if (e instanceof Refusal) return answer(e.code, e.word, e.text);
    if (oshibkaOs(e)) return answer(12, 'ENV', say(pct('Файл или папка недоступны: %s. Ничего не записано.', [strOs(e)])));
    // сбой программы: человеку как есть
    return answer(14, 'CRASH', say(pct('Сбой программы профиля:\n%s', [formatExc(e)])));
  }
}

Object.assign(E, { who, cmd_show, cmd_set, cmd_next, cmd_scan, _proposal, cmd_confirm, cmd_reject, cmd_gaps,
  papka_s_prezhney, cmd_today, strOs, formatExc, main });

if (require.main === module) process.exitCode = main();
