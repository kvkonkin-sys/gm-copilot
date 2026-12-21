'use strict';
// Журнал гипотез — 07-Гипотезы-и-эксперименты/ГИПОТЕЗЫ.md в формате базы GM Copilot: базы взаимно читаются. Перенос
// hyplib/journal.py на JavaScript (эталон — journal.py, сверка — js/sluchai/w1-16-hyp стендом js/stend/sverka.cjs).
//
// Контракт: new Journal(текст) — записи «## Г<N>. название» с полями «- **Поле:** значение» и секциями «### …»;
// правки — только через методы (add, set_status, set_field, set_section, add_intent, rewrite_formulation): чужие
// строки не трогаются ни на символ. Права на статусы — RIGHTS: какой навык какой статус ставит; «в разработке»,
// «подтверждена», «опровергнута» ставит только человек. similar() — дубли по основам слов (порог 0,6, как в основе).
const fs = require('fs');
const path = require('path');

function sovmPut() {  // как в kblib: в пакете — tools/sovm, в исходниках — js/sovm репозитория
  const vPakete = path.join(__dirname, '..', 'sovm', 'sovm.cjs');
  if (fs.existsSync(vPakete) || fs.existsSync(path.join(__dirname, '..', '..', '..', 'python.txt'))) return vPakete;
  return path.join(__dirname, '..', '..', '..', '..', 'js', 'sovm', 'sovm.cjs');
}
const { re, str, ospath, dt, PyFloat } = require(sovmPut());
const { pisat_tekst } = require('../bllib/svod.cjs')._py;

const J = module.exports;

const DIR = '07-Гипотезы-и-эксперименты';
const FILE = 'ГИПОТЕЗЫ.md';
const HEADER = '# Журнал гипотез';
const STATUSES = ['сформулирована', 'требует проверки', 'проверять', 'переформулировать', 'отклонена', 'интент собран',
  'в разработке', 'подтверждена', 'опровергнута'];
const RIGHTS = { signals: ['требует проверки'], check: ['проверять', 'требует проверки', 'отклонена'],
  intent: ['интент собран'] };
const CLOSED = ['отклонена', 'опровергнута'];
const TYPES = ['проблема', 'решение'];
const SECTIONS = ['РЕЗУЛЬТАТ · сигналы', 'РЕЗУЛЬТАТ · проверка', 'План проверки', 'Интент'];
const STUB = { 'РЕЗУЛЬТАТ · сигналы': 'не проводилось', 'РЕЗУЛЬТАТ · проверка': 'не проводилась', 'Интент': 'не собран' };
const KEYS = {
  'РЕЗУЛЬТАТ · сигналы': ['главный_вывод', 'сигналы_внутренние', 'сигналы_внешние', 'сигналы_обращения', 'гипотезы',
    'дыры_базы', 'дата_базы'],
  'РЕЗУЛЬТАТ · проверка': ['гипотеза', 'сегмент', 'метрика', 'ценность', 'вердикт', 'основание_вердикта',
    'план_проверки'],
  'План проверки': ['архетип', 'нужно_ли_поле', 'что_неизвестно', 'метод', 'исполнитель_и_срок',
    'останется_неизвестным', 'валидация_эффекта', 'файл'],
};
const PLACEHOLDER = 'которые назначит владелец продукта';
const RX_HEAD = re.compile(String.raw`^##\s*Г\s*(\d{1,6})\s*[.:]?\s*(.*)$`);
const RX_FIELD = re.compile(String.raw`^- \*\*([^*:]+):\*\*\s?(.*)$`);
const RX_SECTION = re.compile(String.raw`^###\s+(.+?)\s*(?:\[ОБНОВЛЕНО:[^\]]*\])?\s*$`);
const RX_OBNOVLENO = re.compile(String.raw`\s*\[ОБНОВЛЕНО:[^\]]*\].*$`, re.I);

const zamenit = (s, a, b) => s.split(a).join(b);
const est = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const { pyInt } = require('../kblib/base.cjs');

function today() {
  return dt.PyDate.today().isoformat();
}

function path_(base_root) {
  return ospath.join(base_root, DIR, FILE);
}

function one_line(v) {
  return str.strip(re.sub(String.raw`\s+`, ' ', zamenit(v || '', '[ОБНОВЛЕНО', '[обновлено')));
}

/** Журнал не в том виде, чтобы его править кодом: сказать человеку, что поправить (ValueError у Python). */
class JournalError extends Error {
  constructor(msg) { super(msg); this.name = 'JournalError'; this.pyType = 'JournalError'; }
}

class Entry {
  constructor(n, title, start, end) {
    this.n = n; this.title = title; this.start = start; this.end = end;
  }
}

class Journal {
  constructor(text = '') {
    this.lines = zamenit(text || '', '\r\n', '\n').split('\n');
    if (!str.strip(text || '')) this.lines = [HEADER, ''];
    this._parse();
  }

  _parse() {
    this.entries = [];
    const starts = [];
    let kod = false;
    this.lines.forEach((s, i) => {
      const st = str.strip(s);
      if (st.startsWith('```') || st.startsWith('~~~')) {
        kod = !kod;
        return;
      }
      const m = kod ? null : RX_HEAD.match(s);
      if (m) starts.push([i, pyInt(m.group(1)), str.strip(m.group(2))]);
    });
    if (kod) throw new JournalError('в журнале гипотез незакрытый блок кода — закройте его руками');
    const seen = new Set();
    starts.forEach(([i, n, t], k) => {
      if (seen.has(n)) throw new JournalError('в журнале гипотез номер Г' + n + ' встречается дважды — поправьте руками');
      seen.add(n);
      const end = k + 1 < starts.length ? starts[k + 1][0] : this.lines.length;
      this.entries.push(new Entry(n, t, i, end));
    });
  }

  text() {
    return this.lines.join('\n').replace(/\n+$/, '') + '\n';
  }

  get(n) {
    return this.entries.find((e) => e.n === n) || null;
  }

  field(e, name) {
    for (const s of this.lines.slice(e.start + 1, e.end)) {
      const m = RX_FIELD.match(s);
      if (m && str.lower(str.strip(m.group(1))) === str.lower(name)) return str.strip(m.group(2));
    }
    return null;
  }

  /** Статус из канона — как бы его ни набрал человек: «Опровергнута», «отклонена.», «в разработке (с 01.12)»;
   * не из канона — строка как есть (её вызывающий не примет: на неизвестном останавливаемся, проверка Fable). */
  status(e) {
    const v = str.strip(re.sub(String.raw`\s*\(обновл[её]н[^)]*\)\s*$`, '', this.field(e, 'Статус') || ''));
    const n = zamenit(str.lower(v), 'ё', 'е');
    for (const s of STATUSES.slice().sort((a, b) => [...b].length - [...a].length)) {
      const ss = zamenit(s, 'ё', 'е');
      if (n === ss || re.match('^' + re.escape(ss) + '(?![а-яa-z])', n)) return s;
    }
    return v;
  }

  /** «проблема», «решение» или как набрано, если иначе (вызывающий остановится); поля нет — «проблема». */
  kind(e) {
    const v = str.strip(this.field(e, 'Тип') || 'проблема');
    const n = str.lower(v);
    const x = TYPES.find((t) => n === t || n.startsWith(t + ' ') || str.rstrip(n, '.') === t);
    return x === undefined ? v : x;
  }

  /** Закрыта: статус «отклонена» или «опровергнута», или владелец решил «отклонена» (проверка Fable 04.12:
   * решение владельца не закрывало гипотезу, и её можно было завести и проверить заново). */
  closed(e) {
    const reshenie = str.lower(this.field(e, 'Решение') || '');
    return CLOSED.includes(this.status(e)) || reshenie.startsWith('отклонен');
  }

  why_closed(e) {
    const rez = this.section(e, 'РЕЗУЛЬТАТ · проверка') || '';
    const m = re.search(String.raw`^основание_вердикта:\s*(.+)$`, rez, re.M);
    return (m ? m.group(1) : '') || this.field(e, 'Ответ владельца') || '—';
  }

  /** Последний вердикт проверки из «РЕЗУЛЬТАТ · проверка» или null. */
  verdict(e) {
    const m = re.search(String.raw`^вердикт:\s*(\S+)`, this.section(e, 'РЕЗУЛЬТАТ · проверка') || '', re.M);
    return m ? m.group(1) : null;
  }

  /** Текст секции (без заголовка) или null. */
  section(e, name) {
    const [a, b] = this._section_span(e, name);
    if (a === null) return null;
    return str.strip(this.lines.slice(a + 1, b).join('\n'));
  }

  _section_span(e, name) {
    let a = null;
    for (let i = e.start + 1; i < e.end; i++) {
      const m = RX_SECTION.match(this.lines[i]);
      if (m && a === null && str.lower(str.strip(m.group(1))) === str.lower(name)) a = i;
      else if (m && a !== null) return [a, i];
    }
    return a !== null ? [a, e.end] : [null, null];
  }

  _reparse() {
    this._parse();
  }

  // ---------------------------------------------------------------- правки

  next_number() {
    return Math.max(0, ...this.entries.map((e) => e.n)) + 1;
  }

  /** Новая запись по канону; → номер. fields: название, тип, решает, формулировка, сегмент, метрика, основание,
   * откуда, основа, источники. */
  add(fields, status, who) {
    if (!(RIGHTS[who] || []).includes(status)) throw new JournalError('статус «' + status + '» этот навык не ставит');
    const n = this.next_number();
    const s = ['## Г' + n + '. ' + one_line(fields['название']),
      '- **Статус:** ' + status + ' (обновлён ' + today() + ')',
      '- **Тип:** ' + fields['тип']];
    if (fields['тип'] === 'решение') s.push('- **Решает:** ' + (fields['решает'] || '—'));
    for (const [k, name] of [['формулировка', 'Формулировка'], ['сегмент', 'Сегмент'], ['метрика', 'Метрика'],
      ['основание', 'Основание']]) {
      s.push('- **' + name + ':** ' + one_line(fields[k]));
    }
    s.push('- **Решение:** не разобрана',
      '- **Откуда:** ' + one_line(fields['откуда'] || 'предложил GM Copilot'),
      '- **Основа:** ' + one_line(fields['основа'] || 'нет'),
      '- **Источники:** ' + one_line(fields['источники'] || '—'),
      '- **Направление:** не указано', '- **Этап пути:** не указано', '');
    for (const sec of ['РЕЗУЛЬТАТ · сигналы', 'РЕЗУЛЬТАТ · проверка', 'Интент']) s.push('### ' + sec, STUB[sec], '');
    while (this.lines.length && !str.strip(this.lines[this.lines.length - 1])) this.lines.pop();
    this.lines.push('', ...s);
    this._reparse();
    return n;
  }

  /** gotovo — значение уже собрано программой (с пометкой [ОБНОВЛЕНО]): не пропускать через one_line, иначе
   * пометка станет строчной (проверка Fable). */
  set_field(e, name, value, gotovo = false) {
    value = gotovo ? value : one_line(value);
    for (let i = e.start + 1; i < e.end; i++) {
      const m = RX_FIELD.match(this.lines[i]);
      if (m && str.lower(str.strip(m.group(1))) === str.lower(name)) {
        this.lines[i] = '- **' + str.strip(m.group(1)) + ':** ' + value;
        return;
      }
    }
    // нет поля — дописать перед первой секцией
    let k = e.end;
    for (let i = e.start + 1; i < e.end; i++) if (RX_SECTION.match(this.lines[i])) { k = i; break; }
    while (k > e.start + 1 && !str.strip(this.lines[k - 1])) k -= 1;
    this.lines.splice(k, 0, '- **' + name + ':** ' + value);
    this._reparse();
  }

  set_status(e, status, who) {
    if (!(RIGHTS[who] || []).includes(status)) throw new JournalError('статус «' + status + '» этот навык не ставит');
    this.set_field(e, 'Статус', status + ' (обновлён ' + today() + ')', true);
  }

  block(name, values) {
    const keys = KEYS[name];
    const est_ = Object.keys(values);
    if (est_.length !== keys.length || !keys.every((k) => est(values, k))) {
      throw new JournalError('блок «' + name + '»: нужны ровно поля ' + keys.join(', '));
    }
    return keys.map((k) => k + ': ' + (one_line(values[k]) || '—'));
  }

  /** Блок секции целиком; заменяет заготовку, а прежний блок — с пометкой [ОБНОВЛЕНО: дата]. */
  set_section(e, name, values) {
    const body = this.block(name, values);
    const [a, b] = this._section_span(e, name);
    if (a === null) {  // «План проверки» — после «проверки», перед «Интент»
      const [a2] = this._section_span(e, 'Интент');
      const k = a2 !== null ? a2 : e.end;
      this.lines.splice(k, 0, '### ' + name, ...body, '');
    } else {
      const old = str.strip(this.lines.slice(a + 1, b).join('\n'));
      const head = '### ' + name + (old === '' || old === STUB[name] ? '' : ' [ОБНОВЛЕНО: ' + today() + ']');
      this.lines.splice(a, b - a, head, ...body, '');
    }
    this._reparse();
  }

  add_intent(e, rel) {
    if (!re.match(String.raw`^_Интенты/[^\s#` + '`' + String.raw`\[\]|]+\.md$`, rel)) {
      throw new JournalError('путь интента не в _Интенты/: ' + rel);
    }
    const [a, b] = this._section_span(e, 'Интент');
    if (a === null) {
      this.lines.splice(e.end, 0, '### Интент', rel, '');
    } else {
      let body = this.lines.slice(a + 1, b).filter((s) => str.strip(s));
      if (body.includes(rel)) return;
      body = body.filter((s) => str.strip(s) !== STUB['Интент']).concat([rel]);
      this.lines.splice(a, b - a, this.lines[a], ...body, '');
    }
    this._reparse();
  }

  rewrite_formulation(e, text) {
    this.set_field(e, 'Формулировка', one_line(text) + ' [ОБНОВЛЕНО: ' + today() + ']', true);
  }

  add_threshold(e, words) {
    const f = RX_OBNOVLENO.sub('', this.field(e, 'Формулировка') || '');
    this.set_field(e, 'Формулировка', f + ' [ОБНОВЛЕНО: ' + today() + '] Владелец назначил: ' + one_line(words), true);
  }

  threshold(e) {
    const m = re.search(String.raw`Владелец назначил:\s*(.+)$`, this.field(e, 'Формулировка') || '');
    return m ? str.strip(m.group(1)) : '';
  }

  /** Формулировка без пометки и назначенного порога. */
  formulation(e) {
    return str.strip(RX_OBNOVLENO.sub('', this.field(e, 'Формулировка') || ''));
  }

  threshold_missing(e) {
    const f = this.field(e, 'Формулировка') || '';
    return f.includes(PLACEHOLDER) && !f.includes('Владелец назначил:');
  }
}

function load(base_root) {
  const p = path_(base_root);
  if (!ospath.isfile(p)) return new Journal('');
  const b = fs.readFileSync(p);
  let t;
  try {
    t = new TextDecoder('utf-8', { fatal: true }).decode(b);
  } catch (e) {  // переписать с заменой знаков — испортить журнал человека (проверка Fable)
    throw new JournalError('журнал гипотез не в UTF-8 — пересохраните его в UTF-8, программа его не правит');
  }
  return new Journal(t);
}

function save(base_root, j) {
  const p = path_(base_root);
  fs.mkdirSync(ospath.dirname(p), { recursive: true });
  pisat_tekst(p, j.text(), 'w', '\n');
}

// ---------------------------------------------------------------- дубли

const STOP = new Set(('мы верим что у для при по на в во из от до за и а но или не же ли бы как так это эта этот эти есть ' +
  'быть будет приведёт приведет потому поймём поймем правы если изменится величина период их его её ее с со к ко о об ' +
  'то тот та те').split(' '));
const WORD = re.compile('[0-9A-Za-zА-Яа-яЁё]+');
const DUP_AT = 0.6;

function words(text) {
  const out = new Set();
  for (const w of WORD.findall(zamenit(str.lower(text || ''), 'ё', 'е'))) {
    if (STOP.has(w) || w.length < 3) continue;
    out.add(w.length > 4 ? w.slice(0, Math.max(4, w.length - 2)) : w);
  }
  return out;
}

/** Доля общих основ — float Python (PyFloat: печатается «1.0», сравнивается как число). */
function score(a, b) {
  if (!a.size || !b.size) return new PyFloat(0);
  const m = Math.min(a.size, b.size);
  const obshchie = [...a].filter((x) => b.has(x)).length;
  return new PyFloat(obshchie / (m >= 5 ? m : new Set([...a, ...b]).size));
}

function _bez_obshchego(text, obshchee) {
  const bez = words(obshchee.join(' '));
  return new Set([...words(zamenit(text || '', PLACEHOLDER, ' '))].filter((x) => !bez.has(x)));
}

/** [[оценка, номер, закрыта ли]] — похожие записи журнала, по убыванию. Заглушка порога и слова сегмента и
 * метрики (obshchee) не считаются: две разные боли одного сегмента — не дубль (проверка Fable 04.12). */
function similar(j, text, skip = null, obshchee = []) {
  const want = _bez_obshchego(text, obshchee);
  const hits = [];
  for (const e of j.entries) {
    if (e.n === skip) continue;
    const s = score(want, _bez_obshchego(e.title + ' ' + j.formulation(e), obshchee.concat([j.field(e, 'Сегмент') || '',
      j.field(e, 'Метрика') || ''])));
    if (s.v >= DUP_AT) hits.push([s, e.n, j.closed(e)]);
  }
  return hits.sort((x, y) => y[0].v - x[0].v);
}

Object.assign(J, {
  DIR, FILE, HEADER, STATUSES, RIGHTS, CLOSED, TYPES, SECTIONS, STUB, KEYS, PLACEHOLDER, RX_HEAD, RX_FIELD, RX_SECTION,
  today, path: path_, one_line, JournalError, Entry, Journal, load, save, STOP, WORD, DUP_AT, words, score,
  _bez_obshchego, similar,
});
