'use strict';
// Общее для трёх ходов (сигналы, проверка, интент): хранение прогона, тексты указаний, улики из базы. Перенос
// hyplib/common.py на JavaScript (эталон — common.py, сверка — js/sluchai/w1-16-hyp стендом js/stend/sverka.cjs).
//
// Улика — строка «> <цитата> — <файл от корня базы>»: файл есть в фактах базы (kb), цитата дословно есть в файле
// или в его сверенных фактах, раздел файла — из разрешённых для этого места. Числа модели — только те, что есть
// в уликах, фактах базы, журнале или словах человека (numbers_known).
//
// Чем отличается от common.py:
//   - множества чисел — Set строк; словари с путями в ключах — Map (ключ-число не уходит вперёд);
//   - файл прогона пишется, как open(…, 'w') Python: на Windows каждый «\n» — «\r\n» (base.dump_json).
const fs = require('fs');
const path = require('path');

function sovmPut() {  // как в kblib: в пакете — tools/sovm, в исходниках — js/sovm репозитория
  const vPakete = path.join(__dirname, '..', 'sovm', 'sovm.cjs');
  if (fs.existsSync(vPakete) || fs.existsSync(path.join(__dirname, '..', '..', '..', 'python.txt'))) return vPakete;
  return path.join(__dirname, '..', '..', '..', '..', 'js', 'sovm', 'sovm.cjs');
}
const { re, str, json, ospath, dt, PyError, PyFloat, truth } = require(sovmPut());
const base = require('../kblib/base.cjs');
const kbflow = require('../kblib/flow.cjs');
const vklady = require('./vklady.cjs');

const C = module.exports;

C.KOM = 'python tools/hyp.py';
// согласие одним словом — только явное; «хорошо», «конечно», «давай», «так» — лишь после «да» (проверка Кими, круг 6:
// «хорошо» записало гипотезу в журнал)
const SOGLASIE = 'yes|ок|ok|окей|подходит|верно|всё верно|все верно|согласен|согласна|подтверждаю|' +
  'записывай|запиши|записать|пиши';
const POSLE_DA = SOGLASIE + '|хорошо|конечно|давай|так';
const YES = re.compile(String.raw`^\s*(?:да\b[\s,!.]*(?:(?:` + POSLE_DA + String.raw`)\b[\s,!.]*)*|(?:` + SOGLASIE +
  String.raw`)\b[\s,!.]*)$`, re.I);
const NO = re.compile(String.raw`^\s*(?:нет|no|не надо|не записывай|не пиши|стоп|отмена)[\s.!)]*$`, re.I);
const RX_G = re.compile(String.raw`(?<![А-Яа-яЁёA-Za-z0-9])Г\s*(\d{1,6})(?!\d)`);
const RX_G_TOLKO = re.compile(String.raw`^\s*Г\s*(\d{1,6})\s*[.!]?\s*$`);
const RX_DATA = re.compile(String.raw`(?<![\d-])20\d\d-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?![\d-])`);

const est = (o, k) => o !== null && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k);
const get = (o, k, d = null) => (o instanceof Map ? (o.has(k) ? o.get(k) : d) : (est(o, k) ? o[k] : d));
/** Python-истинность — truth sovm (0.0 — ложь, как у Python). */
const bool = truth;
const kus = base.kus;
const dlina = (s) => [...s].length;  // len() Python — по кодовым точкам
const zamenit = (s, a, b) => s.split(a).join(b);  // str.replace Python — все вхождения

function now() {
  return dt.PyDateTime.now().strftime('%Y-%m-%d %H:%M');
}

/** Номер варианта — только когда весь ответ и есть номер («2», «вариант 2», «2.»): «3 дня подумаю» — не вариант 3
 * (проверка Fable 04.12). */
function nomer(t) {
  const m = re.match(String.raw`^\s*(?:вариант\s*|№\s*)?(\d{1,2})\s*[.!)]?\s*$`, str.lower(str.strip(t || '')));
  return m ? base.pyInt(m.group(1)) : null;
}

/** [номер, причина]: «3 — дорого», «3, дорого», «3: дорого»; номер без причины — [номер, '']; иначе [null, '']. */
function nomer_s_prichinoy(t) {
  const n = nomer(t);
  if (n !== null) return [n, ''];
  const m = re.match(String.raw`^\s*(\d{1,2})\s*[—–\-.,:)]\s*(\S.*)$`, str.strip(t || ''), re.S);
  return m ? [base.pyInt(m.group(1)), str.strip(m.group(2))] : [null, ''];
}

/** Номера через запятую — только когда весь ответ из них («1, 3», «1 и 3»); иначе null. */
function nomera_spiskom(t) {
  if (!re.match(String.raw`^\s*\d{1,2}(?:\s*(?:,|;|и)\s*\d{1,2})*\s*[.!]?\s*$`, t || '')) return null;
  return re.findall(String.raw`\d+`, t).map((x) => base.pyInt(x));
}

/** Номер гипотезы — «Г3» отдельным словом где угодно в ответе («проверим Г3»), или ответ — одно число. */
function hyp_number(t) {
  let m = RX_G.search(t || '');
  if (m) return base.pyInt(m.group(1));
  m = re.match(String.raw`^\s*(\d{1,6})\s*$`, t || '');
  return m ? base.pyInt(m.group(1)) : null;
}

// ---------------------------------------------------------------- хранение

function hyp_dir(rab) {
  return ospath.join(rab, '.backlog', 'hyp');
}

function run_dir(rab, r) {
  return ospath.join(hyp_dir(rab), r.id);
}

function new_run(rab, kind) {
  let rid = 'H' + dt.PyDateTime.now().strftime('%Y%m%d%H%M%S');
  let n = 1;
  while (ospath.exists(ospath.join(hyp_dir(rab), 'ход', rid + '.json'))) {
    n += 1;
    rid = rid.slice(0, 15) + '-' + n;
  }
  return { id: rid, kind, created: now(), step: null, answers: [], confirmations: [] };
}

const RX_ID = re.compile(String.raw`^H\d{14}(-\d+)?$`);

/** str(JSONDecodeError) Python: «…: line N column M (char K)». */
function tekst_json(e, t) {
  const c = / char (\d+)$/.exec(e.message || '');
  if (!c) return e;
  const i = Number(c[1]);
  const do_ = t.slice(0, i);
  return new PyError('JSONDecodeError', e.message.replace(/: char \d+$/, ': line ' + do_.split('\n').length +
    ' column ' + (i - (do_.lastIndexOf('\n') + 1) + 1) + ' (char ' + i + ')'));
}

/** Ошибка bytes.decode('utf-8') Python — тем же текстом: «'utf-8' codec can't decode byte 0x.. in position N: …». */
function utf8_oshibka(b) {
  const prodolzhenie = (x) => x !== undefined && (x & 0xc0) === 0x80;
  let i = 0;
  while (i < b.length) {
    const x = b[i];
    let n = 0;
    let nizh = 0x80;
    let verh = 0xbf;
    if (x < 0x80) { i += 1; continue; }
    if (x >= 0xc2 && x <= 0xdf) n = 1;
    else if (x >= 0xe0 && x <= 0xef) { n = 2; if (x === 0xe0) nizh = 0xa0; if (x === 0xed) verh = 0x9f; }
    else if (x >= 0xf0 && x <= 0xf4) { n = 3; if (x === 0xf0) nizh = 0x90; if (x === 0xf4) verh = 0x8f; }
    const hex = '0x' + x.toString(16).padStart(2, '0');
    if (!n) return "'utf-8' codec can't decode byte " + hex + ' in position ' + i + ': invalid start byte';
    for (let k = 1; k <= n; k++) {
      const y = b[i + k];
      if (y === undefined) {
        return "'utf-8' codec can't decode byte" + (k > 1 ? 's in position ' + i + '-' + (i + k - 1) : ' ' + hex +
          ' in position ' + i) + ': unexpected end of data';
      }
      if (!prodolzhenie(y) || (k === 1 && (y < nizh || y > verh))) {
        return "'utf-8' codec can't decode byte" + (k > 1 ? 's in position ' + i + '-' + (i + k - 1) : ' ' + hex +
          ' in position ' + i) + ': invalid continuation byte';
      }
    }
    i += n + 1;
  }
  return "'utf-8' codec can't decode bytes";
}

function load(rab, rid) {
  if (!RX_ID.match(rid || '')) return null;
  const p = ospath.join(hyp_dir(rab), 'ход', rid + '.json');
  if (!ospath.isfile(p)) return null;
  let b;
  try {
    b = fs.readFileSync(p);
  } catch (e) {
    throw base.os_oshibka(e);
  }
  let t;
  try {
    t = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(b).replace(/\r\n?/g, '\n');
  } catch (e) {
    throw new PyError('UnicodeDecodeError', utf8_oshibka(b));
  }
  if (t.startsWith('\ufeff')) {
    throw new PyError('JSONDecodeError', 'Unexpected UTF-8 BOM (decode using utf-8-sig): line 1 column 1 (char 0)');
  }
  try {
    return json.loads(t, { floats: 'tag' });
  } catch (e) {
    if (e && e.pyType === 'JSONDecodeError') throw tekst_json(e, t);
    throw e;
  }
}

function save(rab, r) {
  fs.mkdirSync(ospath.join(hyp_dir(rab), 'ход'), { recursive: true });
  base.dump_json(ospath.join(hyp_dir(rab), 'ход', r.id + '.json'), r);
}

function rel(rab, p) {
  return ospath.relpath(p, rab).split(path.sep).join('/');
}

function draft(rab, r, name) {
  fs.mkdirSync(run_dir(rab, r), { recursive: true });
  return ospath.join(run_dir(rab, r), name);
}

/** Текст файла модели; null — файла нет; false — файл не в UTF-8 (проверка Кими, круг 6: черновик в cp1251
 * проходил сверку с заменой знаков и падал сбоем при записи). */
function read_draft(p) {
  if (!ospath.isfile(p)) return null;
  let b;
  try {
    b = fs.readFileSync(p);
  } catch (e) {
    throw base.os_oshibka(e);
  }
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(b);
  } catch (e) {
    return false;
  }
  return kbflow.read_model_file(p);  // UTF-8 с меткой или без, NFC
}

/** Почему файла модели нет для сверки: не записан, пуст или записан не в UTF-8. */
function net_fayla(rab, p) {
  if (!ospath.isfile(p)) return 'нет файла ' + rel(rab, p);
  if (read_draft(p) === false) {
    return 'файл ' + rel(rab, p) + ' не в кодировке UTF-8 — запиши его заново своим инструментом записи, в UTF-8';
  }
  return 'файл ' + rel(rab, p) + ' пуст';
}

// ---------------------------------------------------------------- тексты указаний

function ask(r, question, hint = 'ответ человека') {
  return 'СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением, без своих добавлений:\n«' + question + '»\n\n' +
    'Его ответ передай как есть, его словами: ' + C.KOM + ' answer id=' + r.id + ' text="<' + hint + '>"\n';
}

function say(text, after = '') {
  return 'СКАЖИ ЧЕЛОВЕКУ дословно:\n«' + text + '»\n\n' + (after || 'Больше ничего не делай.\n');
}

function error(what, then) {
  return 'КОМАНДА НЕ ПРОШЛА: ' + what + '.\n' + then + '\n';
}

function where_cmd(r) {
  return 'Потерял нить — выполни: ' + C.KOM + ' where id=' + r.id;
}

function failed(r, what, osh, p, rab) {
  return [10, 'vhod', error(what + ' не прошёл проверку:\n- ' + osh.slice(0, 30).join('\n- '),
    'Исправь ' + rel(rab, p) + ' и снова выполни: ' + C.KOM + ' next id=' + r.id)];
}

function record_answer(r, t) {
  r.answers.push({ step: r.step, text: t, time: now() });
}

// ---------------------------------------------------------------- база и улики

/** Имя типа Python для значения JSON — для текста AttributeError, как у эталона. */
function pytip(v) {
  if (v === null || v === undefined) return 'NoneType';
  if (Array.isArray(v)) return 'list';
  if (typeof v === 'string') return 'str';
  if (typeof v === 'boolean') return 'bool';
  if (typeof v === 'number') return Number.isInteger(v) ? 'int' : 'float';
  if (v instanceof PyFloat) return 'float';
  return 'dict';
}
/** e.get(k, d) Python: у не-словаря — AttributeError. */
function pget(e, k, d = null) {
  if (pytip(e) !== 'dict') throw new PyError('AttributeError', "'" + pytip(e) + "' object has no attribute 'get'");
  return get(e, k, d);
}
const fakty = (e) => bool(pget(e, 'facts'));

/** '' — база знаний собрана (есть сверенные факты); иначе — что сказать человеку. */
function base_ready(rab) {
  const store = base.load_store(rab);
  if (!json.orderedKeys(store.files).some((x) => fakty(store.files[x]))) {
    return 'Базы знаний о продукте ещё нет — гипотезы строятся только на её фактах. Сначала соберите базу: ' +
      'скажите «собери базу знаний».';
  }
  return '';
}

function section_has_facts(rab, k) {
  const store = base.load_store(rab);
  return json.orderedKeys(store.files).some((x) => base.section_of(x) === k && fakty(store.files[x]));
}

function base_date(rab) {
  const p = ospath.join(base.root(rab), ...base.MARKER.split('/'));
  let t;
  try {
    t = new TextDecoder('utf-8', { ignoreBOM: true }).decode(fs.readFileSync(p)).replace(/\r\n?/g, '\n');
  } catch (e) {
    if (!(e && e.code)) throw e;
    return '—';
  }
  const m = re.search(String.raw`^(?:Обновлена knowledge-base|База подтверждена владельцем):\s*(\S+)`, t, re.M);
  return m ? m.group(1) : '—';
}

/** Сверка улик с базой — та же, что у связности базы знаний (kblib/flow.cjs Uliki): файл по пути или уникальному
 * имени, цитата — в тексте файла или в сверенных цитатах его фактов, не режет слово или число. Файлы модулей
 * набора, объявленные источниками сигналов (vklady), — тоже улики: раздел у них тот, что объявил модуль. */
class Evidence extends kbflow.Uliki {
  constructor(rab) {
    super(rab);
    this.dop = new Map();
    for (const [k, v] of vklady.istochniki(rab)) if (!est(this.store.files, k)) this.dop.set(k, v);
  }

  resolve(f) {
    const r = super.resolve(f);
    if (r || !this.dop.size) return r;
    f = str.strip(str.strip(base.nfc(f)), '`«»"');
    if (f.startsWith(base.ROOT + '/')) f = f.slice(base.ROOT.length + 1);
    if (this.dop.has(f)) return f;
    const v = [...this.dop.keys()].filter((x) => ospath.basename(x) === f);
    return v.length === 1 && !this.by_name.has(f) ? v[0] : null;
  }

  text(f) {
    if (this.dop.has(f)) {
      if (!this.texts.has(f)) this.texts.set(f, base.text_of(this.dop.get(f).put)[0] || '');
      return this.texts.get(f);
    }
    return super.text(f);
  }

  razdel(f) {
    return this.dop.has(f) ? this.dop.get(f).razdel : base.section_of(f);
  }

  /** Для улики из файла модуля: [ошибка или '', дата устаревшего значения или '']; файл базы — ['', '']. */
  modul(f, q) {
    if (!this.dop.has(f)) return ['', ''];
    return vklady.proverit_stroku(this.dop.get(f), this.text(f), q);
  }

  numbers_in_sections(sections) {
    const nado = new Set(sections);
    const out = new Set();
    for (const x of json.orderedKeys(this.store.files)) {
      if (nado.has(base.section_of(x))) {
        for (const f of pget(this.store.files[x], 'facts', [])) for (const n of base.numbers(f.quote)) out.add(n);
      }
    }
    return out;
  }

  all_numbers() {
    return this.numbers_in_sections(Object.keys(base.FOLDERS));
  }
}

const RX_ULIKA_FAYL = re.compile(String.raw`^(\s*>.*?)\s[—–-]\s(?!.*\s[—–-]\s)([^\n]*)$`, re.M);
const RX_RASSHIRENIE = re.compile(String.raw`\.[A-Za-z0-9]{2,5}$`);

/** Строки улик «> цитата — файл» без файла, когда хвост — путь или имя файла: путь в базе начинается с номера
 * раздела («04-Метрики-и-цели/…»), это не число текста (проверка Кими, круг 6: шаблон плана просил улики, а сверка
 * чисел их отклоняла). */
function bez_fayla_ulik(text) {
  return RX_ULIKA_FAYL.sub((m) => {
    const hvost = str.strip(m.group(2));
    return hvost.includes('/') || RX_RASSHIRENIE.search(hvost) ? m.group(1) : m.group(0);
  }, text || '');
}

/** Числа текста, которых нет в known. Не считаются: настоящие даты ГГГГ-ММ-ДД (пометки «со слов руководителя,
 * <дата>»; «2027-99-99» — не дата, его числа считаются) и файлы в строках улик. */
function unknown_numbers(text, known) {
  return base.numbers(RX_DATA.sub(' ', bez_fayla_ulik(text))).filter((x) => !known.has(x));
}

const RX_PROBLEM = re.compile('мы верим, что .+потому что.+мы поймем, что правы, если .+', re.S);
const RX_SOLUTION = re.compile('мы верим, что .+приведет к .+потому что.+мы поймем, что правы, если .+', re.S);
const RX_VELICHINA = re.compile(String.raw`изменит\w*\s+на\s+[^.;]*?\d[^.;]*?\s+за\s+\S`, re.S);
const PLACEHOLDER = 'которые назначит владелец продукта';

function _slova(t) {
  return re.findall('[а-яa-z0-9]+', base.norm(t)).filter((w) => dlina(w) >= 3);
}

/** Слова chto есть в gde с точностью до окончания («владельцы» ~ «владельцев»). */
function est_slova(chto, gde) {
  const v = _slova(gde).map((x) => [...x]);
  for (const s of _slova(chto)) {
    const a = [...s];
    if (a.length < 4) {  // «лет», «мсб», «при» — целиком (проверка Кими, круг 6: короткое слово не совпадало с собой)
      if (!v.some((b) => b.join('') === s)) return false;
      continue;
    }
    const k = Math.max(4, a.length - 3);
    if (!v.some((b) => b.slice(0, Math.min(k, b.length)).join('') === a.slice(0, Math.min(k, b.length)).join('') &&
      Math.min(a.length, b.length) >= Math.min(k, 4))) return false;
  }
  return true;
}

/** Ошибки формулировки гипотезы — одно правило для сигналов и переформулировки (проверка Fable 04.12): формула
 * по типу; сегмент и метрика — внутри формулировки; величина и период числом («изменится на … за …») или дословная
 * заглушка порога; числа — только из known. */
function check_formulation(form, tip, segment, metric, known) {
  const osh = [];
  const low = zamenit(str.lower(form || ''), 'ё', 'е');
  if (!(tip === 'решение' ? RX_SOLUTION : RX_PROBLEM).search(low)) {
    osh.push('формулировка не по формуле ' + (tip === 'решение' ? 'решения' : 'проблемы'));
  }
  for (const [pole, v] of [['сегмент', segment], ['метрика', metric]]) {
    if (v && !est_slova(v, form)) {
      osh.push('в формулировке нет ' + (pole === 'сегмент' ? 'сегмента' : 'метрики') + ' «' + v +
        '» — назови его словами базы');
    }
  }
  const lishnie = unknown_numbers(form, known);
  const i = low.indexOf('правы');
  if (lishnie.length) {
    osh.push('в формулировке числа ' + lishnie.join(', ') + ', которых нет в целях и метриках базы (03, 04) — возьми ' +
      'оттуда или напиши «' + PLACEHOLDER + '»');
  } else if (!(form || '').includes(PLACEHOLDER) &&
    !RX_VELICHINA.search(RX_DATA.sub('дата', i < 0 ? low : low.slice(i + 'правы'.length)))) {
    osh.push('нет величины и периода: «изменится на <число> за <период>» числами из 03, 04 — или дословно ' +
      '«изменится на величину и за период, ' + PLACEHOLDER + '»');
  }
  return osh;
}

/** Текст по заголовкам уровня: [[заголовок, [строки]]]. */
function parse_blocks(text, level = '## ') {
  const out = [];
  let tek = null;
  for (const s of (text || '').split('\n')) {
    if (s.startsWith(level) && !s.startsWith(level + '#')) {
      tek = [str.strip(s.slice(level.length)), []];
      out.push(tek);
    } else if (tek !== null) {
      tek[1].push(s);
    }
  }
  return out;
}

const RX_POLE = re.compile(String.raw`^([А-Яа-яЁёA-Za-z /-]+):\s*(.*)$`);

/** «Поле: значение» → словарь (ключ в нижнем регистре); улики «> …» — списком под последним полем. */
function fields(lines) {
  const out = {};
  const ul = {};
  let last = null;
  for (const s of lines) {
    const st = str.strip(s);
    if (st.startsWith('>') && last) {
      if (!est(ul, last)) ul[last] = [];
      ul[last].push(st);
      continue;
    }
    const m = RX_POLE.match(st);
    if (m) {
      last = str.lower(str.strip(m.group(1)));
      out[last] = str.strip(m.group(2));
    }
  }
  return [out, ul];
}

Object.assign(C, {
  SOGLASIE, POSLE_DA, YES, NO, RX_G, RX_G_TOLKO, RX_DATA, now, nomer, nomer_s_prichinoy, nomera_spiskom, hyp_number,
  hyp_dir, run_dir, new_run, load, save, rel, draft, read_draft, net_fayla, ask, say, error, where_cmd, failed,
  record_answer, base_ready, section_has_facts, base_date, Evidence, RX_ULIKA_FAYL, bez_fayla_ulik, unknown_numbers,
  RX_PROBLEM, RX_SOLUTION, RX_VELICHINA, PLACEHOLDER, _slova, est_slova, check_formulation, parse_blocks, fields,
  // помощники переноса: их берут signals, check, intent и hyp.cjs
  _py: { est, get, pget, pytip, bool, kus, dlina, zamenit, tekst_json, utf8_oshibka },
});
