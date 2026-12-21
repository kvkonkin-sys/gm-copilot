'use strict';
// Ход сбора базы знаний: шаги ведёт код, модель раскладывает файлы и выписывает факты внутри шага. Перенос
// kblib/flow.py на JavaScript (эталон — flow.py, сверка — js/sluchai/w1-15-kb стендом js/stend/sverka.cjs).
//
// Контракт — как в flow.py: каждая функция шага получает прогон (словарь), меняет его и возвращает [код, слово, текст
// ответа модели] или null. Шаги: source (→ copy_base) → layout ⇄ research → layout_ok (→ conflicts) → [скан базы] →
// parse … → empty → dialog … → links → [отчёты] → confirm → done.
//
// Чем отличается от flow.py:
//   - ключи-числа (раскладка «1», «2», …) держат порядок вставки, как dict: sovm json.setOrder;
//   - копия файла сохраняет время изменения, как shutil.copy2 (с точностью до миллисекунды);
//   - файлы прогона и тексты для модели пишутся, как open(…, 'w') Python: на Windows каждый «\n» — «\r\n».
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function sovmPut() {  // как в bllib: в пакете — tools/sovm, в исходниках — js/sovm репозитория
  const vPakete = path.join(__dirname, '..', 'sovm', 'sovm.cjs');
  if (fs.existsSync(vPakete) || fs.existsSync(path.join(__dirname, '..', '..', '..', 'python.txt'))) return vPakete;
  return path.join(__dirname, '..', '..', '..', '..', 'js', 'sovm', 'sovm.cjs');
}
const { re, str, json, ospath, dt, PyError, truth } = require(sovmPut());
const base = require('./base.cjs');
const reports = require('./reports.cjs');
const { pisat_tekst } = require('../bllib/svod.cjs')._py;

const F = module.exports;

F.KOM = 'python tools/kb.py';
const LIMIT = 2000;  // строк материалов за прогон, раскладка входит: окно модели не резиновое, остальное — следующим прогоном
const BATCH = 600;   // строк за один шаг разбора
const HEAD = 40;     // строк начала файла для раскладки
const MAX_FILES = 40;  // файлов в одной раскладке; остальные — следующим прогоном
// согласие — «да» или явное слово целым ответом; знаки без слов («.», «!») — не согласие, «хорошо», «давай», «так» —
// только после «да» (проверка Кими, круг 6: точка открыла копирование)
const SOGLASIE = 'yes|ок|ok|окей|подходит|верно|всё верно|все верно|согласен|согласна|подтверждаю|раскладывай|разложи|' +
  'собрана|база собрана';
const POSLE_DA = SOGLASIE + '|хорошо|конечно|давай|так';
const YES = re.compile(String.raw`^\s*(?:да\b[\s,!.)]*(?:(?:` + POSLE_DA + String.raw`)\b[\s,!.)]*)*|(?:` + SOGLASIE +
  String.raw`)\b[\s,!.)]*)$`, re.I);
const NO_MATERIALS = re.compile(String.raw`^\s*(?:нет|no|нету|нет материалов|материалов нет|материалов пока нет|пока нет|ничего|` +
  String.raw`в диалоге|соберём в диалоге|соберем в диалоге)[\s.!)]*$`, re.I);
const UNKNOWN = re.compile(String.raw`^\s*(?:не знаю|незнаю|нет данных|пропусти\w*|пропуск|дальше|-|—|не скажу|нет|нету|пока нет|` +
  String.raw`нет\s+\S+|никаких|никакой)[\s.!)]*$`, re.I);
// «стоп» — только целым ответом: «потом решим, а пока …» — ответ, а не конец диалога (проверка Кими, круг 6)
const STOP = re.compile(String.raw`^\s*(?:(?:стоп|хватит|закончим|остановимся|остальное потом|на сегодня всё|на сегодня все)` +
  String.raw`[\s,.!)]*)+$`, re.I);
// «пропустить» — только целым ответом: «не пропускай этот раздел» — не пропуск (проверка Кими, круг 6)
const SKIP = re.compile(String.raw`^\s*(?:да[\s,]*)?(?:пропусти\w*|пропуск\w*)(?:\s+(?:эт\w+|файл\w*|раздел\w*|пачк\w*|их|его|е[её]|` +
  String.raw`вс[её]|сверк\w*|разбор))*[\s.!)]*$`, re.I);
const NONE = re.compile(String.raw`никак|ни одного|ничего|не надо|не нужно|пропусти|^\s*нет[\s.!]*$`, re.I);

const est = (o, k) => o !== null && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k);
const get = (o, k, d = null) => (est(o, k) ? o[k] : d);
const kus = base.kus;
/** Python-истинность для значений прогона — truth sovm (0.0 — ложь, как у Python). */
const bool = truth;
/** Новый ключ — в конец, старый — на месте (как dict), и для ключей-чисел. */
function postavit(o, k, v) {
  const por = json.orderedKeys(o);
  if (!est(o, k)) por.push(k);
  o[k] = v;
  return json.setOrder(o, por);
}
/** del o[k] / o.pop(k): ключ уходит и из порядка. */
function ubrat(o, k) {
  const por = json.orderedKeys(o).filter((x) => x !== k);
  delete o[k];
  json.setOrder(o, por);
}

/** spisok[0] Python: пустой список — IndexError, не undefined. */
function pervyy(spisok) {
  if (!Array.isArray(spisok) || !spisok.length) throw new PyError('IndexError', 'list index out of range');
  return spisok[0];
}

function yes(t) {
  return !!str.strip(t || '') && !!YES.match(t);
}

/** Номер варианта: ответ — один номер («2», «вариант 2») или подпись варианта целиком, как её вернёт окно выбора
 * («2 — поправлю раскладку (…)», «разложить так»). Иначе null: это поправка или вопрос, а не выбор. */
function vybor(t, labels) {
  const s = base.norm(t);
  const m = re.fullmatch(String.raw`(?:вариант\s*|№\s*)?(\d{1,2})`, s);
  if (m) {
    const n = base.pyInt(m.group(1));
    return est(labels, String(n)) ? n : null;
  }
  for (const k of json.orderedKeys(labels)) {
    const n = Number(k);
    const lab = labels[k];
    const korotko = re.sub(String.raw`\s*\(.*\)\s*$`, '', lab);
    const vse = new Set([lab, korotko, n + ' — ' + lab, n + ' — ' + korotko, n + ' ' + lab, n + ' ' + korotko]
      .map((x) => base.norm(x)));
    if (vse.has(s)) return n;
  }
  return null;
}

function options(labels) {
  return json.orderedKeys(labels).map(Number).sort((a, b) => a - b).map((n) => n + ' — ' + labels[n]).join(' · ');
}

const LAYOUT_OK = { 1: 'разложить так', 2: 'поправлю раскладку (напишите, что куда)', 3: 'не трогать файлы, разберу вручную' };
const CONFIRM = { 1: 'да, база собрана', 2: 'хочу добавить материалы', 3: 'на сегодня всё' };
const COPY_BASE = { 1: 'взять эту базу: скопировать сюда и обновить', 2: 'это материалы, разложить заново' };
const CONFLICTS = { 1: 'заменить: прежние — в папку _Архив базы', 2: 'оставить оба: новый — с номером' };

function research_labels(v) {
  const k = get(v, 'proposed', v.section);
  const tret = est(base.FOLDERS, k) ? 'это не исследование: оставить в «' + base.FOLDERS[k] + '»'
    : 'это не исследование: не копировать';
  return { 1: 'про наших пользователей — в «08-Обратная-связь»', 2: 'про категорию и рынок вообще — в ' +
    '«13-Исследования»', 3: tret };
}

// ---------------------------------------------------------------- хранение

function kb_dir(rab) {
  return ospath.join(rab, '.backlog', 'kb');
}

function run_dir(rab, r) {
  return ospath.join(kb_dir(rab), r.id);
}

function new_run(rab, mode) {
  let rid = 'K' + dt.PyDateTime.now().strftime('%Y%m%d%H%M%S');
  let n = 1;
  while (ospath.exists(ospath.join(kb_dir(rab), 'ход', rid + '.json'))) {
    n += 1;
    rid = rid.slice(0, 15) + '-' + n;
  }
  return {
    id: rid, created: base.now(), mode, step: 'source', answers: [], source_dir: null,
    materials: [], layout: {}, research: [], copied: [], not_copied: [], in_base: [],
    later: [], conflicts: [], popravka: '', layout_shown: null, queue: [], batch: null,
    batch_n: 0, used: 0, unparsed: [], skipped: [], removed: [], changed: [], empty: [],
    missing: {}, dialog_queue: [], reask: 0, links_required: [], links: {}, links_skipped: '',
    confirmations: [], written: [],
  };
}

const RX_ID = re.compile(String.raw`^K\d{14}(-\d+)?$`);

/** str(JSONDecodeError) Python: «…: line N column M (char K)». */
function tekst_json(e, t) {
  const c = / char (\d+)$/.exec(e.message || '');
  if (!c) return e;
  const i = Number(c[1]);
  const do_ = t.slice(0, i);
  const x = new PyError('JSONDecodeError', e.message.replace(/: char \d+$/, ': line ' + do_.split('\n').length +
    ' column ' + (i - (do_.lastIndexOf('\n') + 1) + 1) + ' (char ' + i + ')'));
  return x;
}

function load(rab, rid) {
  if (!RX_ID.match(rid || '')) return null;
  const p = ospath.join(kb_dir(rab), 'ход', rid + '.json');
  if (!ospath.isfile(p)) return null;
  let t;
  try {
    t = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(fs.readFileSync(p)).replace(/\r\n?/g, '\n');
  } catch (e) {
    if (e && e.code) throw base.os_oshibka(e);
    throw new PyError('UnicodeDecodeError', "'utf-8' codec can't decode bytes");
  }
  try {
    return json.loads(t, { floats: 'tag' });
  } catch (e) {
    if (e && e.pyType === 'JSONDecodeError') throw tekst_json(e, t);
    throw e;
  }
}

/** id последнего незаконченного сбора — подсказка, когда модель назвала чужой id. */
function last_open(rab) {
  const papka = ospath.join(kb_dir(rab), 'ход');
  let imena;
  try {
    imena = fs.readdirSync(papka).filter((f) => /^K\d{14}(-\d+)?\.json$/.test(f)).map((f) => f.slice(0, -5))
      .sort(json.cmpCodepoints);
  } catch (e) {
    if (!(e && e.code)) throw e;
    return null;
  }
  for (const rid of imena.reverse()) {
    const r = load(rab, rid);
    if (bool(r) && get(r, 'step') !== 'done') return rid;
  }
  return null;
}

function save(rab, r) {
  fs.mkdirSync(ospath.join(kb_dir(rab), 'ход'), { recursive: true });
  base.dump_json(ospath.join(kb_dir(rab), 'ход', r.id + '.json'), r);
}

function rel(rab, p) {
  return ospath.relpath(p, rab).split(path.sep).join('/');
}

/** Файл, записанный моделью: UTF-8 с меткой или без, переводы строк любые. */
function read_model_file(p) {
  let b;
  try {
    b = fs.readFileSync(base.L(p));
  } catch (e) {
    throw base.os_oshibka(e);
  }
  return base.nfc(new TextDecoder('utf-8').decode(b).replace(/\r\n?/g, '\n'));
}

/** Задание выдано — прежний рабочий файл прошлого захода убрать, чтобы его не приняли за новый. */
function fresh(p) {
  try {
    fs.unlinkSync(p);
  } catch (e) {
    if (!(e && e.code)) throw e;
  }
}

// ---------------------------------------------------------------- тексты указаний

function ask(r, question, hint = 'ответ человека') {
  return 'СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением, без своих добавлений:\n«' + question + '»\n\n' +
    'Его ответ передай как есть, его словами: ' + F.KOM + ' answer id=' + r.id + ' text="<' + hint + '>"\n';
}

function say(text, after = '') {
  return 'СКАЖИ ЧЕЛОВЕКУ дословно:\n«' + text + '»\n\n' + (after || 'Больше ничего не делай.\n');
}

function error(what, then) {
  return 'КОМАНДА НЕ ПРОШЛА: ' + what + '.\n' + then + '\n';
}

function where_cmd(r) {
  return 'Потерял нить — выполни: ' + F.KOM + ' where id=' + r.id;
}

function nazv(k) {
  if (!est(base.FOLDERS, k)) throw new PyError('KeyError', JSON.stringify(k).replace(/^"|"$/g, "'"));
  return base.FOLDERS[k];
}

function source_question(rab, r) {
  if (r.mode === 'update' || base.base_files(rab).size) {
    return 'База знаний уже есть. Есть новые материалы по продукту? Назовите папку с ними — или ответьте «нет»: ' +
      'тогда проверю, что изменилось в самой базе.';
  }
  return 'Где лежат материалы по продукту — выгрузки, таблицы, презентации, документы? Назовите папку. Если ' +
    'материалов пока нет, ответьте «нет» — соберём в диалоге.';
}

function mat(r, n) {
  const m = r.materials.find((x) => x.n === n);
  if (!m) throw new PyError('StopIteration', '');
  return m;
}

function instruction(rab, r) {
  const st = r.step;
  if (st === 'source') return [0, 'vopros', ask(r, source_question(rab, r), 'путь к папке или «нет»')];
  if (st === 'copy_base') {
    return [0, 'vopros', ask(r, 'В папке «' + r.source_dir + '» уже лежит база знаний, а не материалы. ' +
      options(COPY_BASE) + '. Ответьте номером.')];
  }
  if (st === 'layout') return [0, 'rabota', layout_work(rab, r)];
  if (st === 'research') {
    const n = pervyy(r.research);
    const v = r.layout[String(n)];
    return [0, 'vopros', ask(r, 'Файл «' + mat(r, n).rel + '» ' + (v.research ? 'модель считает исследованием'
      : 'идёт в «' + nazv(v.section) + '»') + '. Про кого он? ' + options(research_labels(v)) + '. Ответьте ' +
      'номером: от этого зависит, в какой раздел пойдут его выводы.')];
  }
  if (st === 'layout_ok') return [0, 'vopros', ask(r, layout_question(r), 'номер варианта или поправка человека')];
  if (st === 'layout_fix') {
    return [0, 'vopros', ask(r, 'Что куда переложить? Номер файла и раздел, например «3 → 04, 7 → 13».',
      'поправка человека')];
  }
  if (st === 'conflicts') {
    return [0, 'vopros', ask(r, 'В базе уже есть файлы с теми же именами, но другим содержимым:\n' +
      r.conflicts.map((c) => '- ' + c.target).join('\n') + '\n' + options(CONFLICTS) + '. Ответьте номером.')];
  }
  if (st === 'parse') return [0, 'rabota', parse_work(rab, r)];
  if (st === 'empty') return [0, 'vopros', ask(r, empty_question(r), 'номера разделов или «никакие»')];
  if (st === 'dialog') {
    const [k, i] = pervyy(r.dialog_queue);
    const [, vopros] = base.DIALOG[k][i];
    const n = base.DIALOG[k].length;
    return [0, 'vopros', ask(r, 'Раздел «' + nazv(k) + '»' + (n > 1 ? ', вопрос ' + (i + 1) + ' из ' + n : '') + '. ' +
      vopros + ' «Не знаю» — тоже ответ: поле останется пустым; «стоп» — закончим, собранное сохранится.')];
  }
  if (st === 'links') return [0, 'rabota', links_work(rab, r)];
  if (st === 'confirm') return [0, 'vopros', ask(r, confirm_question(rab, r), 'номер варианта или слова человека')];
  return [0, 'gotovo', say(done_text(rab, r))];
}

// ---------------------------------------------------------------- источник и раскладка

function start(rab, text) {
  const nov = base.init(rab) && !bool(base.load_store(rab).files);  // прерванный первый сбор — уже обновление
  const r = new_run(rab, nov ? 'collect' : 'update');
  if (text && str.strip(text)) {
    r.answers.push({ step: 'source', text: str.strip(text), time: base.now() });
    const res = take_source(rab, r, text);
    save(rab, r);
    return res || instruction(rab, r);
  }
  save(rab, r);
  return instruction(rab, r);
}

function _papka(rab, t) {
  const s = str.strip(str.strip(str.strip(t), '"\'«»`'));
  if (!s || s.includes('\n')) return null;
  const p = ospath.expanduser(s);
  return ospath.normpath(ospath.isabs(p) ? p : ospath.join(rab, p));
}

function take_source(rab, r, t) {
  if (NO_MATERIALS.match(t)) {
    r.source_dir = null;
    return scan(rab, r);
  }
  const p = _papka(rab, t);
  if (!p || !ospath.exists(base.L(p))) {
    return [10, 'vhod', ask(r, 'Не нашёл папку «' + kus(str.strip(t), 0, 200) + '». Назовите полный путь к папке с ' +
      'материалами — или ответьте «нет», соберём в диалоге.', 'путь к папке или «нет»')];
  }
  const b = ospath.normpath(ospath.abspath(base.root(rab)));
  if (ospath.normcase(p) === ospath.normcase(b) || ospath.normcase(p).startsWith(ospath.normcase(b) + path.sep)) {
    return [10, 'vhod', ask(r, 'Это папка самой базы знаний. Назовите папку, где лежат новые материалы, — или ' +
      'ответьте «нет», и я проверю, что изменилось в базе.', 'путь к папке или «нет»')];
  }
  r.source_dir = p;
  if (ospath.isdir(base.L(p)) && base.is_base(p)) {
    r.step = 'copy_base';
    return null;
  }
  return take_materials(rab, r);
}

function base_shas(rab) {
  const out = new Map();
  for (const [relp, p] of base.base_files(rab)) {
    let h;
    try {
      h = base.sha(p);
    } catch (e) {
      if (!(e && e.code)) throw e;
      continue;
    }
    if (!out.has(h)) out.set(h, relp);
  }
  return out;
}

function take_materials(rab, r) {
  const p = r.source_dir;
  const fayl = ospath.isfile(base.L(p));
  const fayly = fayl ? [p] : base.material_files(p);
  if (!fayly.length) {
    r.source_dir = null;
    r.step = 'source';
    return [0, 'vopros', ask(r, 'В папке «' + p + '» нет файлов. Назовите другую папку — или ответьте «нет», соберём в ' +
      'диалоге.', 'путь к папке или «нет»')];
  }
  fs.mkdirSync(ospath.join(run_dir(rab, r), 'т'), { recursive: true });
  const kor = fayl ? ospath.dirname(p) : p;
  const uzhe = base_shas(rab);
  r.materials = [];
  r.in_base = [];
  r.later = [];
  let n = 0;
  for (const f of fayly) {
    const relm = base.nfc(ospath.relpath(f, kor).split(path.sep).join('/'));
    let h;
    try {
      h = base.sha(f);
    } catch (e) {
      if (!(e && e.code)) throw e;
      r.not_copied.push({ file: relm, why: 'не открылся (' + base.imya_oshibki(e) + ')' });
      continue;
    }
    if (uzhe.has(h)) {  // тот же файл уже в базе — не раскладывать заново (проверка Fable: копии «(2)», «(3)»)
      r.in_base.push({ file: relm, where: uzhe.get(h) });
      continue;
    }
    if (n >= MAX_FILES) {
      r.later.push(relm);
      continue;
    }
    n += 1;
    const [tekst, pochemu, enc] = base.text_of(f, true);
    const m = { n, path: f, rel: relm, sha: h, readable: tekst !== null, why_not: pochemu, read_as: null, lines: 0 };
    if (tekst !== null) {
      if (enc !== 'utf-8-sig') {  // таблицы, документы, cp1251, UTF-16 — модели текстом в UTF-8
        const t = ospath.join(run_dir(rab, r), 'т', n + '.txt');
        pisat_tekst(t, tekst);
        m.read_as = rel(rab, t);
      } else {
        m.read_as = f.split(path.sep).join('/');
      }
      m.lines = base.line_count(tekst);
      r.used += Math.min(HEAD, m.lines);  // начало файла для раскладки — тоже в окне модели
    }
    r.materials.push(m);
  }
  if (!r.materials.length) {
    r.source_dir = null;
    return scan(rab, r);
  }
  r.layout = {};
  r.research = [];
  r.popravka = '';
  r.layout_shown = null;
  fresh(layout_file(rab, r));
  r.step = 'layout';
  return null;
}

function layout_file(rab, r) {
  return ospath.join(run_dir(rab, r), 'раскладка.md');
}

function layout_work(rab, r) {
  const s = ['ТВОЯ РАБОТА, человека не спрашивай. Предложи раскладку материалов по разделам базы знаний — по ' +
    'содержимому файла, а не по имени. Для каждого файла прочитай только начало: первые ' + HEAD + ' строк, у таблицы — ' +
    'заголовок и 5 строк. Файлы не копируй и не перекладывай: это сделает программа после «да» человека.',
  '', 'Разделы: ' + base.SECTIONS.map(([k, d]) => k + ' ' + d.slice(d.indexOf('-') + 1)).join(' · '), '',
  'Файлы (номер — файл — что читать):'];
  for (const m of r.materials) {
    s.push(m.n + '. ' + m.rel + ' — ' + (m.readable ? m.read_as : 'не читается (' + m.why_not + '): раздел — по имени или «?»'));
  }
  s.push('', 'Запиши своим инструментом записи файла таблицу в файл ' + rel(rab, layout_file(rab, r)) + ':', '',
    '| № | раздел | исследование | почему |', '|---|---|---|---|',
    '| <номер файла> | <раздел: 01–13 или ?> | <да или нет> | <несколько слов по содержимому> |', '',
    'Правила: каждый номер — одной строкой, ровно один раз. Раздел — двузначный номер из списка; файл подходит ' +
    'в несколько — по преобладающему содержимому, при равенстве — меньший номер; не понял — «?». ' +
    '«Исследование» — «да», если в файле есть метод, выборка и выводы о людях (интервью, опрос, отраслевой ' +
    'отчёт). Про кого оно, решит человек. Остальные — «нет». «Почему» — несколько слов по содержимому.');
  if (get(r, 'popravka')) {
    s.push('', 'Человек поправил прежнюю раскладку — внеси его поправки в таблицу; та же таблица не пройдёт:', '<<<',
      r.popravka, '>>>');
  }
  s.push('', 'Затем выполни: ' + F.KOM + ' next id=' + r.id);
  return s.join('\n') + '\n';
}

function otp(t) {
  return crypto.createHash('sha256').update(re.sub(String.raw`\s+`, ' ', t), 'utf8').digest('hex').slice(0, 16);
}

/** str.zfill Python: знак остаётся впереди. */
function zfill(s, n) {
  const znak = s[0] === '-' || s[0] === '+' ? s[0] : '';
  const telo = znak ? s.slice(1) : s;
  return [...s].length >= n ? s : znak + '0'.repeat(n - [...s].length) + telo;
}

const RX_CIFRY = re.compile(String.raw`\d+`);

/** → список ошибок; без ошибок — r.layout заполнен. */
function check_layout(rab, r) {
  const p = layout_file(rab, r);
  if (!ospath.isfile(p)) return ['нет файла ' + rel(rab, p)];
  const t = read_model_file(p);
  const nomera = new Set(r.materials.map((m) => m.n));
  const out = new Map();
  const osh = [];
  for (const s of t.split('\n')) {
    const kl = str.split(str.strip(str.strip(s), '|'), '|').map((x) => str.strip(x));
    if (kl.length < 3 || !RX_CIFRY.fullmatch(kl[0])) continue;
    const n = base.pyInt(kl[0]);
    if (!nomera.has(n)) { osh.push('строка с номером ' + n + ' — такого файла нет'); continue; }
    if (out.has(n)) { osh.push('файл ' + n + ' назван дважды'); continue; }
    let razdel = str.strip(kl[1], '` ');
    if (razdel !== '?') {
      razdel = zfill(razdel.split('-')[0], 2);
      if (!est(base.FOLDERS, razdel)) {
        osh.push('файл ' + n + ': раздела «' + kl[1] + '» нет в списке — двузначный номер 01–13 или «?»');
        continue;
      }
    }
    const issl = str.lower(kl[2]).startsWith('да');
    if (!issl && !str.lower(kl[2]).startsWith('нет')) {
      osh.push('файл ' + n + ': в колонке «исследование» — «да» или «нет»');
      continue;
    }
    out.set(n, { section: razdel, proposed: razdel, research: issl, why: kl.length > 3 ? kl[3] : '' });
  }
  for (const n of [...nomera].filter((x) => !out.has(x)).sort((a, b) => a - b)) osh.push('нет строки для файла ' + n);
  if (!osh.length && get(r, 'popravka') && get(r, 'layout_shown') === otp(t)) {
    osh.push('таблица та же, что до поправки человека — внеси его поправку');
  }
  if (!osh.length) {
    const layout = {};
    const por = [];
    for (const [n, v] of out) { layout[String(n)] = v; por.push(String(n)); }
    r.layout = json.setOrder(layout, por);
    r.layout_shown = otp(t);
    r.popravka = '';
  }
  return osh;
}

function layout_question(r) {
  const s = ['Предлагаю разложить материалы по разделам базы так (файлы копируются, оригиналы остаются на месте):', ''];
  for (const m of r.materials) {
    const v = r.layout[String(m.n)];
    if (v.section === '?') s.push(m.n + '. ' + m.rel + ' → не определил, нужна подсказка (не копирую)');
    else s.push(m.n + '. ' + m.rel + ' → ' + nazv(v.section) + (get(v, 'about') ? ' (по вашему ответу)' : ''));
  }
  if (bool(r.in_base)) s.push('', 'Уже лежат в базе, не копирую: ' + r.in_base.map((x) => x.file).join(', ') + '.');
  if (bool(r.later)) {
    s.push('', 'Ещё ' + r.later.length + ' файлов разложим в следующий раз — скажите «обнови базу» с той же папкой.');
  }
  s.push('', options(LAYOUT_OK) + '. Ответьте номером или напишите, что куда переложить.');
  return s.join('\n');
}

const s_nomerom = (cel, k) => { const [st, ext] = base.splitext(cel); return st + ' (' + k + ')' + ext; };

/** [[материал, цель, конфликт]] — куда копировать; конфликт — в разделе файл с тем же именем и другим содержимым. */
function plan_copy(rab, r) {
  const b = base.root(rab);
  const out = [];
  const zanyato = new Map();  // цель → sha: два материала с одним именем в одном прогоне (проверка Кими, круг 6)
  for (const m of r.materials) {
    const v = r.layout[String(m.n)];
    if (v.section === '?') continue;
    let cel = ospath.join(b, nazv(v.section), ospath.basename(m.path));
    if (zanyato.has(base.nfc(cel))) {
      if (zanyato.get(base.nfc(cel)) === m.sha) continue;  // тот же файл второй раз — копировать нечего
      let k = 2;
      while (zanyato.has(base.nfc(s_nomerom(cel, k))) || ospath.exists(base.L(s_nomerom(cel, k)))) k += 1;
      cel = s_nomerom(cel, k);
    }
    zanyato.set(base.nfc(cel), m.sha);
    let konf = false;
    if (ospath.isfile(base.L(cel))) {
      try {
        konf = base.sha(cel) !== m.sha;
      } catch (e) {
        if (!(e && e.code)) throw e;
        konf = true;
      }
    }
    out.push([m, cel, konf]);
  }
  return out;
}

/** str(OSError) Python для частых случаев; остальное — текст Node. */
function tekst_os(e, put) {
  if (e && e.code === 'ENOENT') return '[Errno 2] No such file or directory: ' + require(sovmPut()).pyRepr(put);
  return String((e && e.message) || e);
}

/** shutil.copy2: содержимое и время изменения. */
function copy2(iz, v) {
  fs.copyFileSync(iz, v);
  const st = fs.statSync(iz);
  fs.utimesSync(v, st.atime, st.mtime);
}

function copy_materials(rab, r, zamenit = false) {
  const b = base.root(rab);
  const arhiv = ospath.join(b, '_Архив', base.today());
  for (let [m, cel, konf] of plan_copy(rab, r)) {
    try {
      if (ospath.isfile(base.L(cel)) && !konf) continue;  // тот же файл уже лежит в разделе
      if (konf && zamenit) {
        const kuda = ospath.join(arhiv, ospath.relpath(cel, b));
        fs.mkdirSync(base.L(ospath.dirname(kuda)), { recursive: true });
        fs.renameSync(base.L(cel), base.L(kuda));
      } else if (konf) {
        let k = 2;
        while (ospath.exists(base.L(s_nomerom(cel, k)))) k += 1;
        cel = s_nomerom(cel, k);
      }
      fs.mkdirSync(base.L(ospath.dirname(cel)), { recursive: true });
      copy2(base.L(m.path), base.L(cel));
      r.copied.push(base.nfc(base.rel(b, cel)));
    } catch (e) {  // длинный путь, нет прав, файл занят — остальное копируется, человеку — список
      if (!(e && e.code)) throw e;
      r.not_copied.push({ file: m.rel, why: base.imya_oshibki(e) + ': ' + kus(tekst_os(e, m.path), 0, 120) });
    }
  }
}

/** Готовая база из другой папки: всё копируется сюда; существующее другое — рядом с номером, не поверх. */
function copy_base(rab, r) {
  const src = r.source_dir;
  const b = base.root(rab);
  for (const [kor, papki, fayly] of base.walk(src)) {
    const ost = papki.filter((x) => !x.startsWith('.'));
    papki.splice(0, papki.length, ...ost);
    for (const f of fayly) {
      if (f.startsWith('.') || f.startsWith('~$')) continue;
      const p = ospath.join(kor, f);
      const relp = ospath.relpath(p, src);
      if (relp.split(path.sep).join('/') === base.STORE) continue;  // факты чужой базы не берём: их разбор не сверен здесь
      let cel = ospath.join(b, relp);
      try {
        fs.mkdirSync(base.L(ospath.dirname(cel)), { recursive: true });
        if (ospath.isfile(base.L(cel))) {
          if (base.sha(cel) === base.sha(p)) continue;
          let k = 2;
          while (ospath.exists(base.L(s_nomerom(cel, k)))) k += 1;
          cel = s_nomerom(cel, k);
        }
        copy2(base.L(p), base.L(cel));
        r.copied.push(base.nfc(base.rel(b, cel)));
      } catch (e) {
        if (!(e && e.code)) throw e;
        r.not_copied.push({ file: relp, why: base.imya_oshibki(e) + ': ' + kus(tekst_os(e, p), 0, 120) });
      }
    }
  }
  reports.drop_confirmation(rab);  // «подтверждена владельцем» чужой базы — не про эту
}

// ---------------------------------------------------------------- скан и разбор

const RX_POLE = re.compile(String.raw`^## (.+)\n((?:(?!## ).*\n?)*)`, re.M);
const RX_VMESTE = re.compile(String.raw`^\(составлено вместе с руководителем, (\S+)\)\s*$`);

/** Поля из составлено-вместе.md: «## поле», затем ответ до строки «(составлено вместе …)». */
function read_together(p) {
  let t;
  try {
    t = read_model_file(p);
  } catch (e) {
    if (!(e && e.code)) throw e;
    return {};
  }
  const out = {};
  const por = [];
  for (const [head, lines] of RX_POLE.findall(t)) {
    const val = [];
    let d = base.today();
    for (const s of lines.split('\n')) {
      const m = RX_VMESTE.match(str.strip(s));
      if (m) { d = m.group(1); break; }
      val.push(s);
    }
    const v = str.strip(val.join('\n'));
    if (v && v !== 'данных нет') {
      const k = str.strip(head);
      if (!est(out, k)) por.push(k);
      out[k] = { text: v, date: d };
    }
  }
  return json.setOrder(out, por);
}

function together_entry(fields) {
  return {
    together: true, fields, facts: json.orderedKeys(fields).map((p) => ({ text: p + ': ' + fields[p].text, quote: fields[p].text })),
    date: base.today(), date_kind: 'составлено вместе', status: 'составлено вместе',
  };
}

/** Файлы разделов против фактов: новые и изменённые — в очередь разбора, удалённые — из фактов. */
function scan(rab, r) {
  const store = base.load_store(rab);
  const fayly = base.base_files(rab);
  const files = store.files;
  for (const relp of json.orderedKeys(files)) {
    if (!fayly.has(relp)) {
      ubrat(files, relp);
      r.removed.push(relp);
    }
  }
  const queue = [];
  for (const [relp, p] of fayly) {
    let e = get(files, relp);
    if (ospath.basename(relp) === base.TOGETHER) {
      if (!bool(e)) {  // слова человека без записи в фактах (база взята из другой папки, факты удалены) — вернуть
        const polya = read_together(p);
        if (bool(polya)) postavit(files, relp, together_entry(polya));
      }
      continue;
    }
    let h;
    try {
      h = base.sha(p);
    } catch (ex) {
      if (!(ex && ex.code)) throw ex;
      postavit(files, relp, { sha: null, date: base.today(), date_kind: 'дата файла', status: 'не читается',
        why: 'не открылся (' + base.imya_oshibki(ex) + ')', lines: 0, read_to: 0, facts: [] });
      continue;
    }
    if (bool(e) && get(e, 'sha') === h && (['не читается', 'пропущен'].includes(get(e, 'status')) ||
      get(e, 'read_to', 0) >= get(e, 'lines', 0))) continue;
    const [tekst, pochemu] = base.text_of(p);
    const [d, vid] = base.doc_date(p, tekst);
    if (bool(e) && get(e, 'sha') !== h) r.changed.push(relp);
    if (tekst === null) {
      postavit(files, relp, { sha: h, date: d, date_kind: vid, status: 'не читается', why: pochemu, lines: 0,
        read_to: 0, facts: [] });
      continue;
    }
    if (!bool(e) || get(e, 'sha') !== h) {
      e = { sha: h, date: d, date_kind: vid, status: 'в разборе', lines: base.line_count(tekst), read_to: 0, facts: [] };
      postavit(files, relp, e);
    }
    if (e.lines === 0 || !str.strip(tekst)) {
      postavit(e, 'status', 'разобран');  // пустой файл: читать нечего
      postavit(e, 'read_to', e.lines);
      continue;
    }
    queue.push(relp);
  }
  base.save_store(rab, store);
  // меньше осталось — раньше: большой файл не съедает предел прогона, пока мелкие ждут (проверка Fable 04.12)
  const ost = new Map(queue.map((x) => [x, files[x].lines - get(files[x], 'read_to', 0)]));
  r.queue = queue.slice().sort((a, b) => ost.get(a) - ost.get(b) ||
    json.cmpCodepoints(base.section_of(a) || '99', base.section_of(b) || '99') || json.cmpCodepoints(a, b));
  r.batch = null;
  return next_batch(rab, r);
}

/** Следующая порция разбора — один раздел, не больше BATCH строк; предел прогона LIMIT — остальное потом. */
function next_batch(rab, r) {
  const store = base.load_store(rab);
  r.batch = null;
  const zapis = (x) => get(store.files, x, {}) || {};
  while (r.queue.length && get(zapis(r.queue[0]), 'read_to', 0) >= get(zapis(r.queue[0]), 'lines', 0)) r.queue.shift();
  if (!r.queue.length || r.used >= LIMIT) {
    r.unparsed = r.queue.slice();
    r.queue = [];
    return to_empty(rab, r);
  }
  const razdel = base.section_of(r.queue[0]);
  const porciya = [];
  let mesto = Math.min(BATCH, LIMIT - r.used);
  for (const relp of r.queue) {
    if (mesto <= 0) break;
    if (base.section_of(relp) !== razdel) continue;
    const e = store.files[relp];
    const ot = get(e, 'read_to', 0) + 1;
    const do_ = Math.min(e.lines, ot + mesto - 1);
    porciya.push({ file: relp, from: ot, to: do_ });
    mesto -= do_ - ot + 1;
  }
  r.batch_n += 1;
  r.batch = porciya;
  fresh(draft_file(rab, r));
  r.step = 'parse';
  return null;
}

function draft_file(rab, r) {
  return ospath.join(run_dir(rab, r), 'разбор-' + r.batch_n + '.md');
}

/** Что модели читать: файл базы как есть (UTF-8) или его текст, выписанный программой (таблицы, документы,
 * другие кодировки). */
function _read_path(rab, r, relp) {
  const p = base.base_files(rab).get(relp) || ospath.join(base.root(rab), ...relp.split('/'));
  const [tekst, , enc] = base.text_of(p, true);
  if (enc === 'utf-8-sig') return rel(rab, p);
  fs.mkdirSync(ospath.join(run_dir(rab, r), 'т'), { recursive: true });
  const i = r.batch.map((x) => x.file).indexOf(relp);
  if (i < 0) throw new PyError('ValueError', JSON.stringify(relp).replace(/^"|"$/g, "'") + ' is not in list');
  const t = ospath.join(run_dir(rab, r), 'т', 'b' + r.batch_n + '-' + i + '.txt');
  pisat_tekst(t, tekst || '');
  return rel(rab, t);
}

function parse_work(rab, r) {
  const razdel = base.section_of(pervyy(r.batch).file);
  const s = ['ТВОЯ РАБОТА, человека не спрашивай. Разбери раздел «' + nazv(razdel) + '»: выпиши факты о продукте из ' +
    'этих файлов. Читай встроенным инструментом чтения файлов только названные строки, частями по 300 строк.', ''];
  for (const x of r.batch) {
    s.push('- ' + x.file + ' — строки ' + x.from + '–' + x.to + ', читать: ' + _read_path(rab, r, x.file));
  }
  s.push('', 'Запиши своим инструментом записи файла в ' + rel(rab, draft_file(rab, r)) + ' — для каждого файла ' +
    'заголовок и факты:', '',
  '## <файл ровно как в списке выше>', '- <факт одной фразой>', '  > <цитата из файла слово в слово>', '',
  'Правила, их проверит программа:',
  '- у каждого факта — строка цитаты: слова подряд из файла, не меньше двух слов и восьми знаков, без ' +
  'пересказа; цитата не начинается и не кончается посреди слова или числа;',
  '- каждое число факта есть в его цитате — с теми же цифрами и знаком; периоды и единицы — как в файле;',
  '- строку таблицы цитируй словами ячеек подряд, разделители «|» можно не писать;',
  '- ничего не выдумывай и не обобщай сверх файла; дату факта не пиши — её ставит программа;',
  '- у исследования отдельным фактом — метод и выборка, если они названы («опрос, 400 респондентов, март ' +
  '2026»), с цитатой;',
  '- в файле нет фактов о продукте — под его заголовком строка «- фактов нет».', '',
  'Затем выполни: ' + F.KOM + ' next id=' + r.id,
  'Файл никак не проходит проверку — покажи человеку, что не так; если он скажет пропустить, передай его ' +
  'слова: ' + F.KOM + ' answer id=' + r.id + ' text="<слова человека>"');
  return s.join('\n') + '\n';
}

const RX_NET_FAKTOV = re.compile(String.raw`^фактов нет\.?$`, re.I);

/** → [ошибки, Map файл → [факты]]. */
function check_draft(rab, r) {
  const p = draft_file(rab, r);
  if (!ospath.isfile(p)) return [['нет файла ' + rel(rab, p)], new Map()];
  const stroki = read_model_file(p).split('\n');
  const nuzhno = new Set(r.batch.map((x) => x.file));
  const po_imeni = new Map();
  for (const x of nuzhno) {
    const k = base.nfc(ospath.basename(x));
    if (!po_imeni.has(k)) po_imeni.set(k, []);
    po_imeni.get(k).push(x);
  }
  const osh = [];
  const fakty = new Map();
  let tek = null;
  const pusto = new Set();
  let i = 0;
  while (i < stroki.length) {
    const s = str.rstrip(stroki[i]);
    if (s.startsWith('## ')) {
      const imya = re.sub(String.raw`\s+`, ' ', str.strip(str.strip(s.slice(3)), '`'));
      const pi = po_imeni.get(imya) || [];
      tek = nuzhno.has(imya) ? imya : (pi.length === 1 ? pi[0] : null);
      if (!tek) osh.push('заголовок «' + imya + '» — такого файла в задании нет');
      else if (!fakty.has(tek)) fakty.set(tek, []);
    } else if (str.lstrip(s).startsWith('- ') && tek) {
      const fakt = str.strip(str.lstrip(s).slice(2));
      if (RX_NET_FAKTOV.match(fakt)) pusto.add(tek);
      else {
        const cit = i + 1 < stroki.length ? str.strip(stroki[i + 1]) : '';
        if (!cit.startsWith('>')) osh.push(tek + ': у факта «' + kus(fakt, 0, 80) + '» нет строки цитаты «> …»');
        else {
          i += 1;
          fakty.get(tek).push({ text: fakt, quote: str.strip(str.lstrip(cit, '> ')) });
        }
      }
    }
    i += 1;
  }
  const teksty = new Map();
  const vse = base.base_files(rab);
  for (const [f, spisok] of fakty) {
    if (!teksty.has(f)) teksty.set(f, base.text_of(vse.get(f) || ospath.join(base.root(rab), ...f.split('/')))[0] || '');
    for (const x of spisok) {
      if (base.quote_short(x.quote)) {
        osh.push(f + ': цитата «' + kus(x.quote, 0, 80) + '» короче двух слов или восьми знаков — возьми фразу целиком');
      } else if (!base.quote_ok(x.quote, teksty.get(f))) {
        osh.push(f + ': цитаты «' + kus(x.quote, 0, 80) + '» в файле нет — копируй слова подряд, слово в слово, не ' +
          'обрезая слова и числа');
      } else {
        const lishnie = base.numbers_ok(x.text, x.quote);
        if (lishnie.length) {
          osh.push(f + ': в факте «' + kus(x.text, 0, 80) + '» числа ' + lishnie.join(', ') + ', которых нет в цитате — ' +
            'возьми цитату с ними или убери их из факта');
        }
      }
    }
  }
  for (const f of [...nuzhno].filter((x) => !fakty.has(x)).sort(json.cmpCodepoints)) osh.push('нет заголовка «## ' + f + '»');
  for (const f of [...fakty.keys()].filter((x) => !pusto.has(x)).sort(json.cmpCodepoints)) {
    if (!fakty.get(f).length) osh.push(f + ': ни одного факта — выпиши факты или напиши «- фактов нет»');
  }
  return [osh, fakty];
}

function accept_draft(rab, r, fakty, propusk = '') {
  const store = base.load_store(rab);
  const spisok = fakty instanceof Map ? fakty : new Map(Object.entries(fakty || {}));
  for (const x of r.batch) {
    const e = store.files[x.file];
    if (!e) throw new PyError('KeyError', "'" + x.file + "'");
    if (propusk) {
      postavit(e, 'status', 'пропущен');
      postavit(e, 'why', 'пропущен по слову человека: «' + kus(propusk, 0, 200) + '»');
      postavit(e, 'read_to', e.lines);
      r.skipped.push(x.file);
      continue;
    }
    const uzhe = new Set(e.facts.map((f) => JSON.stringify([f.text, f.quote])));
    for (const f of spisok.get(x.file) || []) {
      const k = JSON.stringify([f.text, f.quote]);
      if (!uzhe.has(k)) {
        e.facts.push(f);
        uzhe.add(k);
      }
    }
    e.read_to = x.to;
    e.status = x.to >= e.lines ? 'разобран' : 'частично';
    r.used += x.to - x.from + 1;
  }
  base.save_store(rab, store);
  return next_batch(rab, r);
}

// ---------------------------------------------------------------- пустые разделы и диалог

/** Раздел → файлов, фактов (всего и из файлов), не читается, не разобрано до конца, поля диалога. */
function section_states(rab) {
  const store = base.load_store(rab);
  const out = {};
  for (const k of base.KODY) {
    out[k] = { files: 0, facts: 0, file_facts: 0, unreadable: 0, partial: 0, skipped: 0, fields: {} };
  }
  json.setOrder(out, base.KODY);
  for (const relp of json.orderedKeys(store.files)) {
    const e = store.files[relp];
    const k = base.section_of(relp);
    if (!k) continue;
    const o = out[k];
    const n = (get(e, 'facts', []) || []).length;
    if (get(e, 'together')) {
      o.fields = get(e, 'fields', {});
      o.facts += n;
      continue;
    }
    o.files += 1;
    o.facts += n;
    o.file_facts += n;
    if (get(e, 'status') === 'не читается') o.unreadable += 1;
    else if (get(e, 'status') === 'пропущен') o.skipped += 1;
    else if (get(e, 'read_to', 0) < get(e, 'lines', 0)) o.partial += 1;
  }
  return out;
}

/** Поля диалога раздела: раздел без фактов из файлов — кандидат на диалог (пустой, недоговорённый или с
 * нечитаемым файлом); vse — все поля (человек просит переписать раздел). */
function missing_fields(st, k, vse = false) {
  if (!est(base.DIALOG, k) || st[k].file_facts) return [];
  const out = [];
  base.DIALOG[k].forEach(([p], i) => { if (vse || !est(st[k].fields, p)) out.push(i); });
  return out;
}

function to_empty(rab, r) {
  const st = section_states(rab);
  r.empty = base.KODY.filter((k) => st[k].facts === 0);
  r.missing = {};
  for (const k of base.DIALOG_KODY) if (missing_fields(st, k).length) r.missing[k] = missing_fields(st, k);
  r.rewrite = base.DIALOG_KODY.filter((k) => bool(st[k].fields) && !st[k].file_facts);
  if (bool(r.missing) || bool(r.rewrite)) {
    r.step = 'empty';
    return null;
  }
  return to_links(rab, r);
}

function empty_question(r) {
  const dialog = json.orderedKeys(r.missing).sort(json.cmpCodepoints);
  const drugie = r.empty.filter((k) => !est(base.DIALOG, k));
  const s = [];
  if (dialog.length) {
    s.push('Разделы, которые можно составить сейчас в диалоге со мной: ' + dialog.map((k) => nazv(k) +
      (r.empty.includes(k) ? '' : ' (не названо: ' + r.missing[k].map((i) => base.DIALOG[k][i][0]).join(', ') + ')'))
      .join(' · ') + '.');
  }
  if (drugie.length) {
    s.push('', 'В диалоге не составляются — нужна выгрузка или поиск:');
    for (const k of drugie) s.push('- ' + nazv(k) + ': ' + base.FROM_FILES[k] + '.');
  }
  if (bool(get(r, 'rewrite'))) s.push('', 'Составленное вместе можно переписать заново: «переписать ' + r.rewrite[0] + '».');
  s.push('', 'Какие составим сейчас? Ответьте номерами через запятую (например «01, 04»), «все» или «никакие». К ' +
    'любому разделу можно вернуться позже словами «обнови базу».');
  return s.join('\n');
}

const RX_NOMERA = re.compile(String.raw`(?<!\d)(\d{1,2})(?!\d)`);

function take_empty(rab, r, t) {
  const dialog = json.orderedKeys(r.missing).sort(json.cmpCodepoints);
  const low = str.lower(t);
  let nomera = RX_NOMERA.findall(t).map((x) => zfill(x, 2));
  if (re.search('переписа', low)) {
    const rewrite = get(r, 'rewrite', []) || [];
    const chto = nomera.filter((x) => rewrite.includes(x));
    if (!chto.length) {
      return [10, 'vhod', ask(r, 'Переписать можно только составленное вместе: ' + rewrite.join(', ') + '. Назовите номер ' +
        'раздела.', 'номер раздела')];
    }
    const st = section_states(rab);
    r.dialog_queue = [];
    for (const k of [...new Set(chto)].sort(json.cmpCodepoints)) {
      for (const i of missing_fields(st, k, true)) r.dialog_queue.push([k, i]);
    }
    r.step = 'dialog';
    return null;
  }
  if (re.search(String.raw`кроме|не надо|без\s`, low) && nomera.length) nomera = dialog.filter((k) => !nomera.includes(k));
  else if (re.search('(?<![а-яё])вс[её](?![а-яё])', low)) nomera = dialog;
  if (!nomera.length) {
    if (NONE.search(t)) return to_links(rab, r);
    return [10, 'vhod', ask(r, 'Не понял, какие разделы. Ответьте номерами через запятую (например «01, 04»), «все» ' +
      'или «никакие».', 'номера разделов или «никакие»')];
  }
  const chuzhie = nomera.filter((x) => !dialog.includes(x));
  if (chuzhie.length) {
    return [10, 'vhod', ask(r, 'Разделы ' + chuzhie.join(', ') + ' в диалоге сейчас не составляются: раздел уже собран из ' +
      'файлов или для него нужна выгрузка. Ответьте номерами из списка: ' + dialog.join(', ') + ' — или «никакие».',
    'номера разделов или «никакие»')];
  }
  r.dialog_queue = [];
  for (const k of [...new Set(nomera)].sort(json.cmpCodepoints)) for (const i of r.missing[k]) r.dialog_queue.push([k, i]);
  r.step = 'dialog';
  return null;
}

function take_field(rab, r, t) {
  if (STOP.match(t)) {  // «стоп» — закончить диалог, собранное уже записано
    r.dialog_queue = [];
    r.reask = 0;
    return to_links(rab, r);
  }
  const [k, i] = pervyy(r.dialog_queue);
  const [pole, vopros, forma] = base.DIALOG[k][i];
  let znachenie;
  if (UNKNOWN.match(t)) znachenie = null;
  else if (forma && !re.search(forma, base.norm(t), re.S) && r.reask === 0) {
    r.reask = 1;
    const ch = vopros.split('Формула: ');
    return [10, 'vhod', ask(r, 'Запишу точнее, если по формуле: ' + (ch.length > 1 ? ch.slice(1).join('Формула: ') : vopros) +
      ' Или ответьте «не знаю».')];
  } else znachenie = t;
  r.reask = 0;
  const store = base.load_store(rab);
  const relp = nazv(k) + '/' + base.TOGETHER;
  if (!est(store.files, relp)) postavit(store.files, relp, together_entry({}));
  const e = store.files[relp];
  if (znachenie) postavit(e.fields, pole, { text: znachenie, date: base.today() });
  else if (est(e.fields, pole)) ubrat(e.fields, pole);  // переписывая раздел, «не знаю» снимает прежний ответ
  const nov = together_entry(e.fields);
  for (const x of Object.keys(nov)) postavit(e, x, nov[x]);
  if (bool(e.fields)) {
    reports.write_together(rab, k, e);  // после каждого ответа: оборванный диалог ничего не теряет
    if (!r.written.includes(base.ROOT + '/' + relp)) r.written.push(base.ROOT + '/' + relp);
  } else {
    ubrat(store.files, relp);
    reports.remove_together(rab, k);
  }
  base.save_store(rab, store);
  r.dialog_queue.shift();
  if (!r.dialog_queue.length) return to_links(rab, r);
  return null;
}

// ---------------------------------------------------------------- связность

function to_links(rab, r) {
  reports.write_facts(rab);
  const st = section_states(rab);
  const est_ = new Set(base.KODY.filter((k) => st[k].facts));
  r.links_required = base.LINKS.filter(([, , a, b]) => a.some((x) => est_.has(x)) && b.some((x) => est_.has(x)))
    .map((x) => x[0]);
  if (r.links_required.length) {
    fresh(links_file(rab, r));
    r.step = 'links';
    return null;
  }
  return finish(rab, r);
}

function links_file(rab, r) {
  return ospath.join(run_dir(rab, r), 'связность.md');
}

function links_work(rab, r) {
  const s = ['ТВОЯ РАБОТА, человека не спрашивай. Сверь разделы базы между собой: прочитай ' +
    rel(rab, reports.facts_path(rab)) + ' и найди расхождения — где одно в одном разделе противоречит другому или не ' +
    'связано с ним.', '', 'Проверки (только эти номера):'];
  for (const [n, chto, a, b] of base.LINKS) {
    if (r.links_required.includes(n)) s.push(n + '. ' + chto + ' — разделы ' + a.join(', ') + ' и ' + b.join(', '));
  }
  s.push('', 'Запиши своим инструментом записи файла в ' + rel(rab, links_file(rab, r)) + ' по блоку на каждую проверку:',
    '', '## <номер проверки>', 'расхождений нет', '', 'или', '',
    '## <номер проверки>', '- <расхождение одной фразой>', '  > <цитата одной стороны> — <файл от корня базы>',
    '  > <цитата другой стороны> — <файл от корня базы>', '',
    'Цитаты — слова подряд из самих файлов или из цитат в «ФАКТАХ» (в «ёлочках»), не из формулировок фактов; файл ' +
    '— как в заголовке фактов. Одна сторона — из разделов слева, другая — из разделов справа. Чего нет в файлах ' +
    '— не расхождение.', '', 'Затем выполни: ' + F.KOM + ' next id=' + r.id,
    'Сверка никак не проходит — покажи человеку, что не так; скажет пропустить — передай его слова: ' + F.KOM +
    ' answer id=' + r.id + ' text="<слова человека>"');
  return s.join('\n') + '\n';
}

const RX_RAZDELITEL = re.compile(String.raw`\s[—–-]\s`);
const RX_POSLEDNIY = re.compile(String.raw`\s[—–-]\s(?!.*\s[—–-]\s)`);

/** Сверка строк «> цитата — файл» со стороны базы: файл — из фактов (по пути или по уникальному имени), цитата —
 * в тексте файла или в сверенных цитатах его фактов (не в формулировках модели). */
class Uliki {
  constructor(rab) {
    this.rab = rab;
    this.store = base.load_store(rab);
    this.vse = base.base_files(rab);
    this.by_name = new Map();
    for (const x of json.orderedKeys(this.store.files)) {
      const k = base.nfc(ospath.basename(x));
      if (!this.by_name.has(k)) this.by_name.set(k, []);
      this.by_name.get(k).push(x);
    }
    this.texts = new Map();
  }

  resolve(f) {
    f = str.strip(str.strip(base.nfc(f)), '`«»"');
    if (f.startsWith(base.ROOT + '/')) f = f.slice(base.ROOT.length + 1);
    if (est(this.store.files, f)) return f;
    const v = this.by_name.get(f) || [];
    return v.length === 1 ? v[0] : null;
  }

  /** «> цитата — файл» → [цитата, файл или null, как назван файл]: разделитель — тире, короткое тире или дефис
   * в пробелах; файл ищется с правого края, так что в имени файла тире тоже может быть. */
  split(stroka) {
    const s = str.strip(str.lstrip(str.strip(base.nfc(stroka)), '>'));
    for (const m of [...RX_RAZDELITEL.finditer(s)].reverse()) {
      const f = this.resolve(s.slice(m.end()));
      if (f) return [str.strip(str.strip(s.slice(0, m.start())), '«»'), f, s.slice(m.end())];
    }
    const m = RX_POSLEDNIY.search(s);
    return m ? [str.strip(str.strip(s.slice(0, m.start())), '«»'), null, s.slice(m.end())] : [s, null, ''];
  }

  text(f) {
    if (!this.texts.has(f)) {
      const e = this.store.files[f];
      this.texts.set(f, [base.text_of(this.vse.get(f) || ospath.join(base.root(this.rab), ...f.split('/')))[0] || '']
        .concat((get(e, 'facts', []) || []).map((x) => x.quote)).join('\n'));
    }
    return this.texts.get(f);
  }

  /** [файл, цитата, ''] или [null, null, ошибка]. */
  check(stroka, sections = null, where = '') {
    const [q, f, kak] = this.split(stroka);
    if (!kak) return [null, null, where + ': улика не в виде «> цитата — файл»: ' + kus(str.strip(stroka), 0, 80)];
    if (!f) return [null, null, where + ': файла «' + kus(kak, 0, 80) + '» нет в фактах базы — путь как в заголовке фактов'];
    if (base.quote_short(q) || !base.quote_ok(q, this.text(f))) {
      return [null, null, where + ': цитаты «' + kus(q, 0, 60) + '» в «' + f + '» нет — слова подряд, слово в слово'];
    }
    if (sections && sections.length && !sections.includes(this.razdel(f))) {
      return [null, null, where + ': улика из «' + f + '», а нужна из разделов ' + sections.join(', ')];
    }
    return [f, q, ''];
  }

  /** Раздел базы, к которому относится файл улики. */
  razdel(f) {
    return base.section_of(f);
  }
}

const RX_BLOK = re.compile(String.raw`^##\s*(\d{1,2})\b`);
const RX_NET_RASH = re.compile(String.raw`^расхождений нет\.?$`, re.I);

/** → [ошибки, Map номер → блок] по проверкам links_required. */
function check_links(rab, r) {
  const p = links_file(rab, r);
  if (!ospath.isfile(p)) return [['нет файла ' + rel(rab, p)], new Map()];
  const stroki = read_model_file(p).split('\n');
  const ul = new F.Uliki(rab);
  const stor = new Map(base.LINKS.map(([n, , a, b]) => [n, [a, b]]));
  const osh = [];
  const bloki = new Map();
  let n = null;
  let tek = null;
  for (const s of stroki) {
    const st = str.strip(s);
    const m = RX_BLOK.match(st);
    if (m) {
      n = base.pyInt(m.group(1));
      bloki.set(n, { none: false, items: [] });
      tek = null;
    } else if (n === null) continue;
    else if (RX_NET_RASH.match(st)) bloki.get(n).none = true;
    else if (st.startsWith('- ')) {
      tek = { text: str.strip(st.slice(2)), quotes: [], raw: [] };
      bloki.get(n).items.push(tek);
    } else if (st.startsWith('>') && tek !== null) tek.raw.push(st);
  }
  for (const n of r.links_required) {
    if (!bloki.has(n)) { osh.push('нет блока «## ' + n + '»'); continue; }
    const bl = bloki.get(n);
    if (!bl.items.length && !bl.none) osh.push('проверка ' + n + ': ни расхождения, ни строки «расхождений нет»');
    for (const it of bl.items) {
      if (it.raw.length < 2) {
        osh.push('проверка ' + n + ', «' + kus(it.text, 0, 60) + '»: нужны две цитаты — по одной с каждой стороны');
        continue;
      }
      const storony = new Set();
      let vse = true;
      for (const s of it.raw) {
        const [f, q, err] = ul.check(s, null, 'проверка ' + n);
        if (err) { osh.push(err); vse = false; continue; }
        it.quotes.push({ quote: q, file: f });
        const k = base.section_of(f);
        if (stor.get(n)[0].includes(k)) storony.add('a');
        if (stor.get(n)[1].includes(k)) storony.add('b');
      }
      if (vse && storony.size < 2) {
        osh.push('проверка ' + n + ', «' + kus(it.text, 0, 60) + '»: цитаты должны быть с обеих сторон — из разделов ' +
          stor.get(n)[0].join(', ') + ' и из ' + stor.get(n)[1].join(', '));
      }
    }
  }
  for (const bl of bloki.values()) for (const it of bl.items) delete it.raw;
  const out = new Map();
  for (const n of r.links_required) if (bloki.has(n)) out.set(n, bloki.get(n));
  return [osh, out];
}

// ---------------------------------------------------------------- итог

function finish(rab, r) {
  if (!est(r, 'written')) throw new PyError('KeyError', "'written'");  // r['written'] += … у Python — до записи отчётов
  r.written = r.written.concat(reports.write_all(rab, r));
  r.step = 'confirm';
  return null;
}

function confirm_question(rab, r) {
  return reports.summary(rab, r) + '\n\nЭто весь контекст по продукту — база собрана? ' + options(CONFIRM) + '.';
}

function done_text(rab, r) {
  const otm = get(r, 'confirmed');
  let s = 'База знаний — папка ' + base.ROOT + ', отчёты — ' + base.ROOT + '/' + base.REPORTS + '.';
  if (otm) s += ' Подтверждена вами ' + otm + '.';
  if (bool(get(r, 'unparsed'))) {
    s += ' Не разобрано в этот раз файлов: ' + r.unparsed.length + ' — скажите «обнови базу», разбор продолжится.';
  }
  return s + ' Дальше — что происходит с продуктом: сигналы и гипотезы по этой базе («что происходит с ' +
    'продуктом»).';
}

const SHAGI_OTVETA = ['source', 'copy_base', 'research', 'layout_ok', 'layout_fix', 'conflicts', 'parse', 'empty',
  'dialog', 'links', 'confirm'];

function answer(rab, r, text) {
  const st = r.step;
  const t = str.strip(text || '');
  if (!t) return [10, 'vhod', error('ответ пуст', 'Передай слова человека в файле text.')];
  if (!re.search(String.raw`\w`, t)) {  // «.», «!», «)» — не ответ: не согласие и не поправка (проверка Кими, круг 6)
    return [10, 'vhod', error('в ответе нет ни слова, ни номера', 'Спроси человека снова и передай его слова в ' +
      'файле text.\n' + where_cmd(r))];
  }
  if (!SHAGI_OTVETA.includes(st)) return [10, 'vhod', error('сейчас шаг «' + st + '» — ответа человека он не ждёт', where_cmd(r))];
  if ((st === 'parse' || st === 'links') && !SKIP.match(t)) {
    return [10, 'vhod', error('сейчас твоя работа — ' + (st === 'parse' ? 'разбор файлов' : 'сверка разделов') +
      '; ответ человека здесь — только «пропустить»', where_cmd(r))];
  }
  r.answers.push({ step: st, text: t, time: base.now() });
  let res = null;
  if (st === 'source') res = take_source(rab, r, t);
  else if (st === 'copy_base') {
    const n = vybor(t, COPY_BASE);
    if (n === 1) {
      copy_base(rab, r);
      r.mode = 'update';
      res = scan(rab, r);
    } else if (n === 2) res = take_materials(rab, r);
    else res = [10, 'vhod', ask(r, 'Ответьте номером: ' + options(COPY_BASE) + '.')];
  } else if (st === 'research') {
    const v = r.layout[String(pervyy(r.research))];
    const n = vybor(t, research_labels(v));
    if (n === null) res = [10, 'vhod', ask(r, 'Ответьте одним номером: ' + options(research_labels(v)) + '.')];
    else {
      r.research.shift();
      if (n === 1 || n === 2) v.section = n === 1 ? '08' : '13';
      else if (['08', '13'].includes(v.proposed)) v.section = v.proposed;
      v.about = t;
      r.step = r.research.length ? 'research' : 'layout_ok';
    }
  } else if (st === 'layout_ok') {
    const n = vybor(t, LAYOUT_OK);
    if (n === 1 || (n === null && yes(t))) {
      r.confirmations.push({ gate: 'раскладка', words: t, time: base.now() });
      r.conflicts = plan_copy(rab, r).filter((x) => x[2])
        .map(([, cel]) => ({ target: base.nfc(base.rel(base.root(rab), cel)) }));
      if (r.conflicts.length) r.step = 'conflicts';
      else {
        copy_materials(rab, r);
        res = scan(rab, r);
      }
    } else if (n === 3) res = scan(rab, r);
    else if (n === 2) r.step = 'layout_fix';
    else {  // поправка человека словами: модель переделывает таблицу
      r.popravka = t;
      r.step = 'layout';
      fresh(layout_file(rab, r));
    }
  } else if (st === 'layout_fix') {
    r.popravka = t;
    r.step = 'layout';
    fresh(layout_file(rab, r));
  } else if (st === 'conflicts') {
    const n = vybor(t, CONFLICTS);
    if (n === null) res = [10, 'vhod', ask(r, 'Ответьте номером: ' + options(CONFLICTS) + '.')];
    else {
      r.confirmations.push({ gate: 'файлы с теми же именами', words: t, time: base.now() });
      copy_materials(rab, r, n === 1);
      res = scan(rab, r);
    }
  } else if (st === 'parse') res = accept_draft(rab, r, new Map(), t);
  else if (st === 'links') {
    r.links_skipped = t;
    r.links = {};
    res = finish(rab, r);
  } else if (st === 'empty') res = take_empty(rab, r, t);
  else if (st === 'dialog') res = take_field(rab, r, t);
  else if (st === 'confirm') {
    const n = vybor(t, CONFIRM);
    if (n === 1 || (n === null && yes(t))) {
      r.confirmed = base.today();
      r.confirmations.push({ gate: 'база собрана', words: t, time: base.now() });
      reports.confirm(rab, r, t);
      r.step = 'done';
    } else if (n === 2) {
      r.mode = 'update';
      for (const k of ['materials', 'research', 'unparsed', 'removed', 'changed', 'links_required', 'in_base', 'later',
        'conflicts']) r[k] = [];
      r.layout = {};
      r.links = {};
      r.source_dir = null;
      r.links_skipped = '';
      r.step = 'source';
    } else if (n === 3) r.step = 'done';
    else res = [10, 'vhod', ask(r, 'Ответьте номером: ' + options(CONFIRM) + '.')];
  }
  save(rab, r);
  return res || instruction(rab, r);
}

function next_step(rab, r) {
  const st = r.step;
  if (st === 'layout') {
    const osh = check_layout(rab, r);
    if (osh.length) {
      return [10, 'vhod', error('раскладка не прошла проверку:\n- ' + osh.join('\n- '), 'Исправь таблицу в ' +
        rel(rab, layout_file(rab, r)) + ' и снова выполни: ' + F.KOM + ' next id=' + r.id)];
    }
    // про кого исследование — человек, по каждому файлу, который идёт в 08 или 13 или помечен исследованием
    r.research = json.orderedKeys(r.layout).map((n) => [base.pyInt(n), r.layout[n]]).sort((a, b) => a[0] - b[0])
      .filter(([, v]) => v.research || ['08', '13'].includes(v.section)).map((x) => x[0]);
    r.step = r.research.length ? 'research' : 'layout_ok';
    return null;
  }
  if (st === 'parse') {
    const [osh, fakty] = check_draft(rab, r);
    if (osh.length) {
      return [10, 'vhod', error('разбор не прошёл проверку:\n- ' + osh.slice(0, 30).join('\n- '), 'Исправь ' +
        rel(rab, draft_file(rab, r)) + ' и снова выполни: ' + F.KOM + ' next id=' + r.id)];
    }
    return accept_draft(rab, r, fakty);
  }
  if (st === 'links') {
    const [osh, bloki] = check_links(rab, r);
    if (osh.length) {
      return [10, 'vhod', error('сверка не прошла проверку:\n- ' + osh.slice(0, 30).join('\n- '), 'Исправь ' +
        rel(rab, links_file(rab, r)) + ' и снова выполни: ' + F.KOM + ' next id=' + r.id)];
    }
    const links = {};
    const por = [];
    for (const [n, b] of bloki) { links[String(n)] = b; por.push(String(n)); }
    r.links = json.setOrder(links, por);
    return finish(rab, r);
  }
  return [10, 'vhod', error('сейчас шаг «' + st + '» — next не нужен', where_cmd(r))];
}

Object.assign(F, {
  LIMIT, BATCH, HEAD, MAX_FILES, SOGLASIE, POSLE_DA, YES, NO_MATERIALS, UNKNOWN, STOP, SKIP, NONE, yes, vybor, options,
  LAYOUT_OK, CONFIRM, COPY_BASE, CONFLICTS, research_labels, kb_dir, run_dir, new_run, load, last_open, save, rel,
  read_model_file, fresh, ask, say, error, where_cmd, nazv, source_question, mat, instruction, start, _papka,
  take_source, base_shas, take_materials, layout_file, layout_work, otp, check_layout, layout_question, plan_copy,
  copy_materials, copy_base, read_together, together_entry, scan, next_batch, draft_file, _read_path, parse_work,
  check_draft, accept_draft, section_states, missing_fields, to_empty, empty_question, take_empty, take_field, to_links,
  links_file, links_work, Uliki, check_links, finish, confirm_question, done_text, answer, next_step,
});
