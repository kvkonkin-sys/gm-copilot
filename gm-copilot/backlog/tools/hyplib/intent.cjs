'use strict';
// Интент: из гипотезы о решении (или изменения вне цикла гипотез) — интент из 8 разделов, проверку держит код. Перенос
// hyplib/intent.py на JavaScript (эталон — intent.py, сверка — js/sluchai/w1-16-hyp стендом js/stend/sverka.cjs).
//
// Шаги: pick → [ворота по статусу и типу] (→ unchecked) | kind → questions (модель) → ask_block (человек) → draft
// (модель) → write_ok (человек) → done. Проверки интента, запись файла в _Интенты/, реестр интентов и отметка в
// журнале — как в intent.py.
//
// Чем отличается от intent.py: файл интента пишется без перевода строк (newline='\n' у Python), реестр интентов —
// как open(…, 'w'): на Windows каждый «\n» — «\r\n».
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function sovmPut() {  // как в kblib: в пакете — tools/sovm, в исходниках — js/sovm репозитория
  const vPakete = path.join(__dirname, '..', 'sovm', 'sovm.cjs');
  if (fs.existsSync(vPakete) || fs.existsSync(path.join(__dirname, '..', '..', '..', 'python.txt'))) return vPakete;
  return path.join(__dirname, '..', '..', '..', '..', 'js', 'sovm', 'sovm.cjs');
}
const { re, str, json, ospath, dt, PyError } = require(sovmPut());
const base = require('../kblib/base.cjs');
const c = require('./common.cjs');
const jr = require('./journal.cjs');
const vklady = require('./vklady.cjs');
const { pisat_tekst } = require('../bllib/svod.cjs')._py;

const { get, kus } = c._py;
const I = module.exports;

const HEADS = ['1. Шапка', '2. Зачем и для кого', '3. Ожидаемый результат', '4. Что меняется для пользователя',
  '5. Готово, когда', '6. Границы и гардрейлы', '7. Риски', '8. Открытые вопросы'];
const RESULT = ['Целевая метрика', 'Опережающий индикатор', 'Период подтверждения', 'Условие пересмотра',
  'Признаем ошибкой, если'];
const KINDS = { 1: 'Customer Outcome', 2: 'System Evolution', 3: 'Compliance & Risk', 4: 'Operational Improvement' };
const PURPOSE = { experiment: 'проверка гипотезы экспериментом', rollout: 'раскатка подтверждённого',
  outside: 'изменение вне цикла гипотез' };
const MARK = 'собрано без вердикта проверки — риск: непроверенная гипотеза';
const FORBIDDEN = ['как обычно', 'см. базу', 'смотри базу', 'и т.д', 'и т. д', 'и прочее'];
const DIR = '_Интенты';
const MAX_Q = 5;
const KTO = 'Кто принимает';  // строка раздела «Готово, когда»: кто принимает результат и по какому признаку
const OCHEVIDNOE = 'Что в этом изменении вам кажется очевидным и потому нигде не записано?';  // задаётся всегда
const est = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const today = () => dt.PyDate.today().isoformat();

function start(rab, n = null, text = null) {
  const r = c.new_run(rab, 'intent');
  Object.assign(r, { hyp: null, change: null, purpose: null, itype: null, mark: false, questions: [], owner: '',
    path: null, popravki: [] });
  const net = c.base_ready(rab);
  if (net) {
    r.step = 'done';
    return [r, [0, 'gotovo', c.say(net)]];
  }
  text = str.strip(text || '');
  if (n && text) {  // и гипотеза, и текст — непонятно, по чему собирать (проверка Fable: текст молча побеждал)
    r.step = 'done';
    return [r, [10, 'vhod', c.error('названы и гипотеза, и текст изменения',
      'Выполни одно из двух: intent hyp=Г<N> или intent text=@text.')]];
  }
  const m = c.RX_G_TOLKO.match(text);
  if (m) {  // весь текст — «Г3»
    n = base.pyInt(m.group(1));
    text = '';
  }
  if (text) {
    r.step = 'done';
    const j = jr.load(base.root(rab));
    for (const [, nn, zakryta] of jr.similar(j, text)) {
      if (zakryta) {
        return [r, [0, 'gotovo', c.say('Это изменение похоже на гипотезу Г' + nn + ', а она закрыта: ' +
          kus(j.why_closed(j.get(nn)), 0, 200) + '. Интент по ней не собирается.')]];
      }
      return [r, [0, 'gotovo', c.say('Это изменение похоже на гипотезу Г' + nn + '. Если это она — скажите «собери ' +
        'интент по Г' + nn + '»; если другое — опишите, чем отличается, и начнём заново.')]];
    }
    Object.assign(r, { change: text, purpose: 'outside', step: 'kind' });
    const dok = vklady.dokument_intenta(rab, text);  // «собери интент по решению <файл>»: документ модуля набора
    if (dok) r.dokument = { file: dok.file, chto: dok.chto };
    return [r, null];
  }
  r.step = 'pick';
  if (!n) return [r, null];
  return [r, take(rab, r, n)];
}

function take(rab, r, n) {
  const j = jr.load(base.root(rab));
  const e = j.get(n);
  if (!e) {
    r.step = 'pick';
    return [10, 'vhod', c.ask(r, 'Гипотезы Г' + n + ' в журнале нет. По какой собираем интент? Назовите номер.',
      'номер гипотезы')];
  }
  r.hyp = n;
  const stop = vorota(j, e);
  if (stop) {
    r.step = 'done';
    return [0, 'gotovo', c.say(stop)];
  }
  r.itype = KINDS[1];
  const st = j.status(e);
  if (st === 'требует проверки') {
    r.step = 'unchecked';
    return null;
  }
  r.purpose = st === 'проверять' ? 'experiment' : 'rollout';
  r.step = 'questions';
  return null;
}

/** '' — по гипотезе можно собирать интент; иначе — почему нет. На неизвестном статусе или типе останавливаемся,
 * а не считаем «раскаткой» (проверка Fable 04.12: «Опровергнута» с большой буквы проходила). */
function vorota(j, e) {
  const n = e.n;
  const st = j.status(e);
  const kind = j.kind(e);
  if (!jr.TYPES.includes(kind)) return 'У Г' + n + ' тип «' + kind + '» — ни «проблема», ни «решение». Поправьте поле «Тип» в журнале.';
  if (kind === 'проблема') {
    return 'Интент собирается только из гипотезы о решении, а Г' + n + ' — гипотеза о проблеме. Сначала решения к ней: ' +
      'скажите «предложи решения для Г' + n + '».';
  }
  if (j.closed(e)) return 'Г' + n + ' закрыта (' + st + '); интент по ней не собирается. Причина: ' + kus(j.why_closed(e), 0, 300);
  if (!jr.STATUSES.includes(st)) return 'У Г' + n + ' статус «' + st + '» — его нет в списке статусов журнала. Поправьте статус.';
  if (st === 'сформулирована' || st === 'переформулировать') {
    return 'Г' + n + ' ещё не проверена. Сначала проверка: скажите «проверь гипотезу Г' + n + '».';
  }
  if (st === 'требует проверки' && j.verdict(e) === 'переформулировать') {
    return 'Проверка Г' + n + ' вынесла «переформулировать», новая формулировка не записана. Сначала она: скажите ' +
      '«проверь гипотезу Г' + n + '».';
  }
  if (st === 'интент собран' || st === 'в разработке') {
    return 'По Г' + n + ' интент уже есть (' + st + '): ' + (j.section(e, 'Интент') || '—').split('\n').join(', ') + '.';
  }
  if ((st === 'проверять' || st === 'подтверждена') && j.verdict(e) !== 'проверять') {
    return 'У Г' + n + ' статус «' + st + '», но проверки в журнале нет. Сначала проверка: скажите «проверь гипотезу Г' +
      n + '».';
  }
  return '';
}

function entry(rab, r) {
  const j = jr.load(base.root(rab));
  return [j, get(r, 'hyp') ? j.get(r.hyp) : null];
}

/** Значение поля журнала без хвоста «(файл)» и пометок. */
function plain(v) {
  v = re.sub(String.raw`\s*\[ОБНОВЛЕНО:[^\]]*\].*$`, '', v || '');
  return str.strip(re.sub(String.raw`\s*\([^()]*\)\s*$`, '', v));
}

/** Текст документа модуля, по которому собирается интент ('' — его нет или файл пропал). */
function dokument_text(rab, r) {
  const d = get(r, 'dokument');
  if (!d) return '';
  return base.text_of(ospath.join(base.root(rab), ...d.file.split('/')))[0] || '';
}

function context_block(rab, r) {
  if (get(r, 'change')) {
    let s = 'Изменение словами человека:\n<<<\n' + r.change + '\n>>>';
    if (get(r, 'dokument')) {
      s += '\nДокумент, по которому собираешь интент' + (r.dokument.chto ? ' (' + r.dokument.chto + ')' : '') + ', — ' +
        base.ROOT + '/' + r.dokument.file + ': прочитай его целиком. Из него — что решаем и зачем, варианты, эффект в ' +
        'деньгах, ограничения и риски; числа из него можно, переноси слово в слово. Решение человека — только если оно ' +
        'записано в документе его словами и с датой; иначе — в открытые вопросы.';
    }
    return s;
  }
  const [j, e] = entry(rab, r);
  if (!e) throw new PyError('AttributeError', "'NoneType' object has no attribute 'start'");
  let s = 'Запись гипотезы:\n<<<\n' + str.strip(j.lines.slice(e.start, e.end).join('\n')) + '\n>>>';
  const plan = re.search(String.raw`^файл:\s*(\S+)`, j.section(e, 'План проверки') || '', re.M);
  if (plan) s += '\nПлан проверки — ' + base.ROOT + '/' + plan.group(1) + '.';
  return s;
}

function questions_file(rab, r) {
  return c.draft(rab, r, 'вопросы.md');
}

function draft_file(rab, r) {
  return c.draft(rab, r, 'интент.md');
}

function questions_text(rab, r) {
  return 'ТВОЯ РАБОТА, человека не спрашивай. Собираем интент (' + PURPOSE[r.purpose] + '). Прочитай ' + base.ROOT + '/' +
    base.REPORTS + '/ФАКТЫ.md и контекст ниже и реши, чего не хватает для интента: результат и порог, сроки, ограничения ' +
    'на запуск, кто затронут. Спрашивай только то, что человек знает по своей роли; что он знать не может (данные, ' +
    'замеры) — не спрашивай, это уйдёт в открытые вопросы.\n\n' + context_block(rab, r) + '\n\nЗапиши своим ' +
    'инструментом записи файла в ' + c.rel(rab, questions_file(rab, r)) + ' — до ' + MAX_Q + ' строк вида:\n- <вопрос> — ' +
    'зачем: <почему без ответа интент неполон>\nили одну строку «вопросов нет».\n\nЗатем выполни: ' + c.KOM +
    ' next id=' + r.id + '\n';
}

const RX_NET_VOPROSOV = re.compile(String.raw`^\s*вопросов нет\.?\s*$`, re.M | re.I);

function check_questions(rab, r) {
  const t = c.read_draft(questions_file(rab, r));
  if (!t) return [c.net_fayla(rab, questions_file(rab, r))];
  if (RX_NET_VOPROSOV.search(t)) {
    r.questions = [];
    return [];
  }
  const qs = t.split('\n').filter((s) => str.strip(s).startsWith('- ')).map((s) => str.strip(str.strip(s).slice(2)));
  const osh = [];
  if (!qs.length) osh.push('нет ни одного вопроса «- … — зачем: …» и нет строки «вопросов нет»');
  if (qs.length > MAX_Q) osh.push('вопросов ' + qs.length + ' — не больше ' + MAX_Q);
  for (const q of qs) if (!q.includes(' — зачем:')) osh.push('у вопроса «' + kus(q, 0, 60) + '» нет « — зачем: …»');
  if (!osh.length) r.questions = qs;
  return osh;
}

/** Строки шапки — их пишет программа, модель переносит как есть; программа сверяет каждую (проверка Fable:
 * тип интента в шапке не сверялся). Дата — первого показа, чтобы переход через полночь не ломал проверку. */
function shapka(rab, r) {
  const [j, e] = entry(rab, r);
  if (!est(r, 'data')) r.data = today();
  const s = ['Дата: ' + r.data];
  if (e) s.push('Гипотеза: Г' + e.n + ' — ' + e.title + '. ' + j.formulation(e));
  else s.push('Изменение: ' + r.change.split('\n').join(' '));
  s.push('Тип интента: ' + r.itype, 'Назначение: ' + PURPOSE[r.purpose]);
  if (r.mark) s.push('Пометка: ' + MARK);
  return s;
}

function draft_text(rab, r) {
  const [j, e] = entry(rab, r);
  let s = ['ТВОЯ РАБОТА, человека не спрашивай. Собери интент — что и зачем меняем, для кого и как поймём, что вышло; ' +
    'без технических деталей: имён полей, систем и экранов. Источники — ' + base.ROOT + '/' + base.REPORTS + '/ФАКТЫ.md, ' +
    'контекст и ответы человека ниже. Чего нет в них — не выдумывай: в открытые вопросы.', '', context_block(rab, r), ''];
  if (r.owner) {
    s.push('Ответы человека на вопросы (помечай факт из них «(со слов руководителя, ' + today() + ')»):', '<<<', r.owner,
      '>>>', '');
  }
  s.push('Запиши своим инструментом записи файла в ' + c.rel(rab, draft_file(rab, r)) + ':', '',
    '# Интент: <название без чисел>', '', '## 1. Шапка');
  s = s.concat(shapka(rab, r));
  s.push('', '## 2. Зачем и для кого', '<проблема с источником; что будет без изменений; сегмент' +
    (e ? ' — «' + plain(j.field(e, 'Сегмент')) + '»' : '') + '; почему сейчас>', '', '## 3. Ожидаемый результат');
  s = s.concat(RESULT.map((x) => '- ' + x + ': <…>'));
  s.push('', '## 4. Что меняется для пользователя', '<сейчас и после; не меньше двух неочевидных ситуаций>',
    '', '## 5. Готово, когда', '- При <ситуации> пользователь <результат> — не меньше трёх строк',
    '- ' + KTO + ': <кто принимает результат и по какому признаку>',
    '', '## 6. Границы и гардрейлы', '<что входит и что нет; ограничения с источником; гардрейл с порогом ' +
    'остановки или «гардрейл не определён»>',
    '', '## 7. Риски', '- <риск> — что делаем, если сбудется; или «рисков не выявлено»',
    '', '## 8. Открытые вопросы', '| Вопрос | Почему без ответа не начать | Кто отвечает |', '|---|---|---|', '',
    'Правила, их проверит программа: шапку перенеси как есть; в «Ожидаемом результате» все пять строк и в «Готово, ' +
    'когда» строка «' + KTO + '», неизвестное — «не определён» и вопрос в разделе 8' +
    (e ? '; целевая метрика — «' + plain(j.field(e, 'Метрика')) + '»' : '') + '; каждое число — только из базы, ' +
    'гипотезы, плана проверки или ответов человека; без «как обычно», «см. базу», «и т. д.».', '',
    'Затем выполни: ' + c.KOM + ' next id=' + r.id);
  if ((get(r, 'popravki') || []).length) {  // поправки хранятся в ходе: where их не теряет (проверка Fable)
    s.push('', 'Человек поправил интент — внеси все его поправки, его числа можно:', '<<<', r.popravki.join('\n'), '>>>');
  }
  return s.join('\n') + '\n';
}

/** Числа, которым можно быть в интенте: цитаты фактов базы, проверенная формулировка гипотезы и назначенный
 * владельцем порог, ответы и поправки человека, текст изменения. Не берутся тексты модели из журнала и плана
 * (проверка Fable 04.12: через них в интент проходили числа из ниоткуда). */
function known_numbers(rab, r) {
  const known = new c.Evidence(rab).all_numbers();
  const [j, e] = entry(rab, r);
  const dob = (t) => { for (const x of base.numbers(t)) known.add(x); };
  if (e) {
    dob(j.formulation(e));
    dob(j.threshold(e));
  }
  for (const x of [get(r, 'owner') || '', get(r, 'change') || '', dokument_text(rab, r)].concat(get(r, 'popravki', []))) dob(x);
  return known;
}

const RX_ZAGOLOVOK = re.compile(String.raw`^# Интент:\s*(.+)$`, re.M);
const RX_PREAMBULA = re.compile(String.raw`^# Интент:.*$`, re.M);
const RX_OTKR_SHAPKA = re.compile(String.raw`^\|\s*Вопрос.*$`, re.M);
const RX_OTKR_RAZDEL = re.compile(String.raw`\|[\s|-]*\|`);
const RX_NET_OTKR = re.compile('открытых вопросов нет', re.I);
const RX_NE_OPR = re.compile('^не определ', re.I);
const RX_PRI = re.compile(String.raw`\bпри\b`, re.I);
const RX_NOMER_STROKI = re.compile(String.raw`^\s*\d+\.\s`, re.M);

function check_draft(rab, r) {
  const t = c.read_draft(draft_file(rab, r));
  if (!t) return [c.net_fayla(rab, draft_file(rab, r))];
  const osh = [];
  const m = RX_ZAGOLOVOK.search(t);
  if (!m) osh.push('первая строка — «# Интент: <название>»');
  const bloki = c.parse_blocks(t);
  const imena = bloki.map(([h]) => h);
  if (imena.map((h) => base.norm(h)).join('\u0000') !== HEADS.map((h) => base.norm(h)).join('\u0000') ||
    imena.length !== HEADS.length) {
    osh.push('разделы — ровно эти 8 по порядку: ' + HEADS.join(' · ') + '; сейчас: ' + (imena.join(' · ') || '—'));
    return osh;
  }
  const sec_ = new Map();
  for (const [h, lines] of bloki) sec_.set(h, str.strip(lines.join('\n')));
  // sec[h] Python: заголовок, равный канону лишь по norm (регистр, пробелы), — KeyError, как у эталона
  const sec = new Proxy({}, { get: (_, h) => {
    if (!sec_.has(h)) throw new PyError('KeyError', "'" + h + "'");
    return sec_.get(h);
  } });
  const [j, e] = entry(rab, r);
  const nado = shapka(rab, r).map((x) => base.norm(x));
  const est_ = sec[HEADS[0]].split('\n').filter((x) => str.strip(x)).map((x) => base.norm(str.lstrip(x, '- ')));
  if (est_.join('\u0000') !== nado.join('\u0000') || est_.length !== nado.length) {
    osh.push('шапка — ровно эти строки, как выдала программа, без своих добавлений: ' + shapka(rab, r).join(' | '));
  }
  const preambula = t.includes('## 1.') ? t.slice(0, t.indexOf('## 1.')) : '';
  if (str.strip(RX_PREAMBULA.sub('', preambula))) osh.push('между «# Интент:» и «## 1. Шапка» ничего не пиши');
  if (e && !base.norm(sec[HEADS[1]]).includes(base.norm(plain(j.field(e, 'Сегмент'))))) {
    osh.push('в «Зачем и для кого» нет сегмента гипотезы «' + plain(j.field(e, 'Сегмент')) + '»');
  }
  const rez = {};
  for (const x of RESULT) {
    const mm = re.search(String.raw`^\s*-?\s*` + re.escape(x) + String.raw`:\s*(.+)$`, sec[HEADS[2]], re.M);
    if (!mm || !str.strip(mm.group(1))) osh.push('в «Ожидаемом результате» нет строки «' + x + ': …»');
    else rez[x] = str.strip(mm.group(1));
  }
  if (e && rez[RESULT[0]] && !base.norm(rez[RESULT[0]]).includes(base.norm(plain(j.field(e, 'Метрика'))))) {
    osh.push('целевая метрика — та же, что в гипотезе: «' + plain(j.field(e, 'Метрика')) + '»');
  }
  const otkr = sec[HEADS[7]];
  const pusto = !str.strip(RX_OTKR_RAZDEL.sub('', RX_OTKR_SHAPKA.sub('', otkr))) || !!RX_NET_OTKR.search(otkr);
  if (Object.values(rez).some((v) => RX_NE_OPR.match(v)) && pusto) {
    osh.push('«не определён» в ожидаемом результате — значит, вопрос в разделе 8');
  }
  const kto = re.search(String.raw`^\s*-?\s*` + KTO + String.raw`:\s*(.*)$`, sec[HEADS[4]], re.M);
  if (!kto || !str.strip(kto.group(1))) {
    osh.push('в «Готово, когда» нет строки «' + KTO + ': …» — кто принимает результат и по какому признаку');
  } else if (RX_NE_OPR.match(str.strip(kto.group(1))) && pusto) {
    osh.push('«' + KTO + ': не определён» — значит, вопрос в разделе 8');
  }
  if (sec[HEADS[3]].split('\n').filter((s) => str.strip(s)).length < 2) {
    osh.push('«Что меняется для пользователя» — сейчас, после и не меньше двух ситуаций');
  }
  if (sec[HEADS[4]].split('\n').filter((s) => RX_PRI.search(s)).length < 3) {
    osh.push('«Готово, когда» — не меньше трёх строк «При <ситуации> пользователь <результат>»');
  }
  for (const h of HEADS.slice(5, 7)) if (!sec[h]) osh.push('раздел «' + h + '» пуст');
  if (!otkr) osh.push('раздел «8. Открытые вопросы» пуст — таблица или «открытых вопросов нет»');
  const low = base.norm(t);
  for (const x of FORBIDDEN) if (low.includes(base.norm(x))) osh.push('убери «' + x + '» — интент читается без базы и без догадок');
  let telo = [m ? m.group(1) : ''].concat(...bloki.filter(([h]) => h !== HEADS[0]).map(([, lines]) => lines)).join('\n');
  telo = RX_NOMER_STROKI.sub('', telo);
  const lishnie = c.unknown_numbers(telo, known_numbers(rab, r));
  if (lishnie.length) {
    osh.push('числа ' + [...new Set(lishnie)].sort(json.cmpCodepoints).join(', ') + ' не из фактов базы, формулировки ' +
      'гипотезы или слов человека — убери или вынеси в открытые вопросы');
  }
  if (!osh.length) {
    r.title = str.strip(m.group(1));
    r.open = pusto ? 0 : otkr.split('\n').filter((s) => str.strip(s).startsWith('|')).length - 2;
    r.result = rez;
    r.prinimaet = str.strip(kto.group(1));
  }
  return osh;
}

function slug(t) {
  const w = re.findall('[0-9A-Za-zА-Яа-яЁё]+', str.lower(t || ''));
  const s = str.strip(kus(w.join('-'), 0, 40), '-');
  return s || 'интент';
}

function target(rab, r) {
  const data = today();
  const imya = 'ИНТЕНТ-' + (get(r, 'hyp') ? 'Г' + r.hyp + '-' : '') + slug(r.title) + '-' + data;
  const papka = ospath.join(base.root(rab), DIR);
  let p = ospath.join(papka, imya + '.md');
  let k = 2;
  while (ospath.exists(p)) {
    p = ospath.join(papka, imya + '-' + k + '.md');
    k += 1;
  }
  return p;
}

const REESTR = base.REPORTS + '/интенты.json';  // интенты, записанные программой: постановка задачи считает их «в цепочке»

function otpechatok(t) {
  return crypto.createHash('sha256').update(t.split('\r\n').join('\n'), 'utf8').digest('hex').slice(0, 16);
}

const slovar = (d) => d !== null && typeof d === 'object' && !Array.isArray(d) &&
  (Object.getPrototypeOf(d) === Object.prototype || Object.getPrototypeOf(d) === null);

/** json.load(open(p, encoding='utf-8')) реестра; ValueError (битый JSON, не UTF-8) — пустой реестр. */
function chitat_reestr(rp) {
  if (!ospath.isfile(rp)) return {};
  let b;
  try {
    b = fs.readFileSync(rp);
  } catch (e) {
    throw base.os_oshibka(e);
  }
  try {
    const t = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(b).replace(/\r\n?/g, '\n');
    return json.loads(t, { floats: 'tag' });
  } catch (e) {
    if (e instanceof TypeError || (e && e.pyType === 'JSONDecodeError')) return {};
    throw e;
  }
}

/** → '' записано; 'izmenen' — черновик изменён после показа; иначе — что сказать человеку (журнал или статус
 * гипотезы не те). Журнал читается и проверяется до записи файла (проверка Fable: сбой журнала после записи давал
 * «ничего не записано» и второй файл при повторе). */
function write(rab, r, words) {
  const t = c.read_draft(draft_file(rab, r));
  if (!t || otpechatok(t) !== get(r, 'shown')) return 'izmenen';  // человек сказал «да» другому тексту
  let j = null;
  let e = null;
  if (get(r, 'hyp')) {
    j = jr.load(base.root(rab));
    e = j.get(r.hyp);
    let stop = e ? vorota(j, e) : 'Г' + r.hyp + ' в журнале больше нет.';
    if (!stop && j.status(e) === 'требует проверки' && !r.mark) stop = 'статус Г' + r.hyp + ' сменился на «требует проверки»';
    if (stop) return 'Пока собирался интент, гипотеза изменилась: ' + stop + ' Интент не записан.';
  }
  const p = target(rab, r);
  fs.mkdirSync(ospath.dirname(p), { recursive: true });
  pisat_tekst(p, t, 'w', '\n');
  const relp = DIR + '/' + ospath.basename(p);
  r.path = relp;
  r.confirmations.push({ gate: 'запись интента', words, time: c.now() });
  const rp = ospath.join(base.root(rab), ...REESTR.split('/'));
  const reestr = chitat_reestr(rp);
  const zapis = json.setOrder({ 'отпечаток': otpechatok(t), 'гипотеза': get(r, 'hyp') ? 'Г' + r.hyp : null,
    'назначение': PURPOSE[r.purpose], 'записан': c.now() }, ['отпечаток', 'гипотеза', 'назначение', 'записан']);
  if (Array.isArray(reestr)) throw new PyError('TypeError', 'list indices must be integers or slices, not str');
  if (!slovar(reestr)) {
    const tip = typeof reestr === 'string' ? 'str' : reestr === null ? 'NoneType' : typeof reestr === 'boolean' ? 'bool'
      : Number.isInteger(reestr) ? 'int' : 'float';
    throw new PyError('TypeError', "'" + tip + "' object does not support item assignment");
  }
  const por = json.orderedKeys(reestr);
  if (!est(reestr, relp)) por.push(relp);
  reestr[relp] = zapis;
  json.setOrder(reestr, por);
  base.dump_json(rp, reestr);
  if (e !== null) {
    j.add_intent(e, relp);
    if (j.status(e) === 'проверять' && r.purpose === 'experiment') j.set_status(e, 'интент собран', 'intent');
    jr.save(base.root(rab), j);
  }
  return '';
}

function instruction(rab, r) {
  const st = r.step;
  if (st === 'pick') {
    const j = jr.load(base.root(rab));
    const ks = j.entries.filter((e) => j.kind(e) === 'решение' && ['проверять', 'подтверждена'].includes(j.status(e)) &&
      !vorota(j, e));
    if (!ks.length) {
      r.step = 'done';
      return [0, 'gotovo', c.say('Готовых гипотез о решении нет: интент собирается по решению в статусе ' +
        '«проверять» или «подтверждена». Изменение вне гипотез — опишите его словами.')];
    }
    return [0, 'vopros', c.ask(r, 'По какой гипотезе собираем интент?\n' + ks.map((e) => 'Г' + e.n + ' — ' + e.title +
      ' (' + j.status(e) + ')').join('\n') + '\nНазовите номер.', 'номер гипотезы')];
  }
  if (st === 'unchecked') {
    return [0, 'vopros', c.ask(r, 'Г' + r.hyp + ' ещё не проверена. 1 — сначала проверить гипотезу · 2 — собрать интент ' +
      'без проверки (риск: строим непроверенное). Ответьте номером.')];
  }
  if (st === 'kind') {
    return [0, 'vopros', c.ask(r, 'Какого рода изменение? 1 — результат для клиента · 2 — развитие системы или ' +
      'платформы · 3 — регуляторика и риск · 4 — улучшение процесса. Ответьте номером.')];
  }
  if (st === 'questions') return [0, 'rabota', questions_text(rab, r)];
  if (st === 'ask_block') {
    const q = ['Чтобы собрать интент, нужны ваши ответы. «Не знаю» — нормальный ответ: такой пункт уйдёт в открытые ' +
      'вопросы.', ''];
    r.questions.concat([OCHEVIDNOE]).forEach((x, i) => {
      const k = x.indexOf(' — зачем:');
      q.push((i + 1) + '. ' + (k < 0 ? x : x.slice(0, k)));
    });
    return [0, 'vopros', c.ask(r, q.join('\n'))];
  }
  if (st === 'draft') return [0, 'rabota', draft_text(rab, r)];
  if (st === 'write_ok') {
    const q = ['Интент «' + r.title + '» собран (' + PURPOSE[r.purpose] + ').'];
    for (const k of json.orderedKeys(r.result)) q.push(k + ': ' + r.result[k]);
    if (get(r, 'prinimaet')) q.push(KTO + ': ' + r.prinimaet);
    q.push('Открытых вопросов: ' + r.open + '.', 'Черновик — ' + c.rel(rab, draft_file(rab, r)) + '.', '',
      'Записать интент в ' + base.ROOT + '/' + DIR + '? «Да» — запишу' + (get(r, 'hyp') ? ' и отмечу в журнале гипотез'
        : '') + '; или напишите поправку.');
    return [0, 'vopros', c.ask(r, q.join('\n'), 'да или поправка человека')];
  }
  return [0, 'gotovo', c.say(done_text(r))];
}

function done_text(r) {
  if (!get(r, 'path')) return 'Интент не записан.';
  let s = 'Интент записан: ' + base.ROOT + '/' + r.path + '.';
  if (get(r, 'open')) s += ' Открытых вопросов: ' + r.open + ' — закройте их до начала работы.';
  return s + ' Дальше — постановка задачи: скажите «поставь задачу» и назовите этот файл.';
}

function next_step(rab, r) {
  const st = r.step;
  if (st === 'questions') {
    const osh = check_questions(rab, r);
    if (osh.length) return c.failed(r, 'список вопросов', osh, questions_file(rab, r), rab);
    r.step = 'ask_block';  // вопрос об очевидном — и когда у модели вопросов нет
    return null;
  }
  if (st === 'draft') {
    const osh = check_draft(rab, r);
    if (osh.length) return c.failed(r, 'интент', osh, draft_file(rab, r), rab);
    r.shown = otpechatok(c.read_draft(draft_file(rab, r)));
    r.step = 'write_ok';
    return null;
  }
  return [10, 'vhod', c.error('сейчас шаг «' + st + '» — next не нужен', c.where_cmd(r))];
}

function answer(rab, r, t) {
  const st = r.step;
  if (st === 'pick') {
    const n = c.hyp_number(t);
    if (!n) return [10, 'vhod', c.ask(r, 'Назовите номер гипотезы, например «Г3».', 'номер гипотезы')];
    return take(rab, r, n);
  }
  if (st === 'unchecked') {
    const n = c.nomer(t);
    if (n === 1) {
      r.step = 'done';
      return [0, 'gotovo', c.say('Хорошо. Скажите «проверь гипотезу Г' + r.hyp + '».')];
    }
    if (n !== 2) return [10, 'vhod', c.ask(r, 'Ответьте номером: 1 — сначала проверить · 2 — собрать без проверки.')];
    r.mark = true;
    r.purpose = 'experiment';
    r.confirmations.push({ gate: 'без проверки', words: t, time: c.now() });
    r.step = 'questions';
    return null;
  }
  if (st === 'kind') {
    const n = c.nomer(t);
    if (!est(KINDS, String(n))) return [10, 'vhod', c.ask(r, 'Ответьте номером от 1 до 4.')];
    r.itype = KINDS[n];
    r.step = 'questions';
    return null;
  }
  if (st === 'ask_block') {
    r.owner = t;
    r.step = 'draft';
    return null;
  }
  if (st === 'write_ok') {
    if (c.YES.match(t)) {
      const ne = write(rab, r, t);
      if (ne === 'izmenen') {
        r.step = 'draft';
        c.save(rab, r);
        return [10, 'vhod', c.error('черновик интента изменён после показа человеку — его «да» относилось ' +
          'к другому тексту', 'Выполни: ' + c.KOM + ' next id=' + r.id + ' — программа проверит черновик и ' +
          'покажет его заново.')];
      }
      r.step = 'done';
      if (ne) return [0, 'gotovo', c.say(ne)];
      return null;
    }
    if (c.NO.match(t)) {
      r.step = 'done';
      return [0, 'gotovo', c.say('Хорошо, интент не записываю. Черновик — ' + c.rel(rab, draft_file(rab, r)) + '.')];
    }
    if (!est(r, 'popravki')) r.popravki = [];
    r.popravki.push(t);
    r.step = 'draft';
    c.save(rab, r);
    return [0, 'rabota', draft_text(rab, r)];
  }
  return [10, 'vhod', c.error('сейчас шаг «' + st + '» — ответа человека он не ждёт', c.where_cmd(r))];
}

Object.assign(I, {
  HEADS, RESULT, KINDS, PURPOSE, MARK, FORBIDDEN, DIR, MAX_Q, KTO, OCHEVIDNOE, start, take, vorota, entry, plain,
  dokument_text, context_block, questions_file, draft_file, questions_text, check_questions, shapka, draft_text,
  known_numbers, check_draft, slug, target, REESTR, otpechatok, write, instruction, done_text, next_step, answer,
});
