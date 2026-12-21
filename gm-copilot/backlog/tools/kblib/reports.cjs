'use strict';
// Отчёты базы знаний пишет код — из сверенных фактов, а не из пересказа модели. Перенос kblib/reports.py на
// JavaScript (эталон — reports.py, сверка — js/sluchai/w1-15-kb). Файлы и тексты — те же:
// _Отчёты/ФАКТЫ.md, ПОКРЫТИЕ.md, СВЯЗНОСТЬ.md, ИТОГ.md, ЖУРНАЛ-ПРОГОНОВ.md; 00-Обзор/О-базе-знаний.md — отметка базы.
// Отчёты пишутся как open(…, 'w', newline='\n') у Python: «\n» как есть и на Windows.
const fs = require('fs');
const path = require('path');

function sovmPut() {  // как в bllib: в пакете — tools/sovm, в исходниках — js/sovm репозитория
  const vPakete = path.join(__dirname, '..', 'sovm', 'sovm.cjs');
  if (fs.existsSync(vPakete) || fs.existsSync(path.join(__dirname, '..', '..', '..', 'python.txt'))) return vPakete;
  return path.join(__dirname, '..', '..', '..', '..', 'js', 'sovm', 'sovm.cjs');
}
const { re, str, json, ospath } = require(sovmPut());
const base = require('./base.cjs');
const { pisat_tekst } = require('../bllib/svod.cjs')._py;

const R = module.exports;

const GOTOVO = '✅', CHAST = '⚠️', PUSTO = '❌', MOZHNO = '—';

const get = (o, k, d = null) => (o && Object.prototype.hasOwnProperty.call(o, k) ? o[k] : d);

function path_(rab, ...chasti) {
  return ospath.join(base.root(rab), ...chasti);
}

function facts_path(rab) {
  return path_(rab, base.REPORTS, 'ФАКТЫ.md');
}

function _write(p, tekst) {
  fs.mkdirSync(ospath.dirname(p), { recursive: true });
  pisat_tekst(p, tekst, 'w', '\n');
}

function _istochnik(relp, e) {
  if (get(e, 'together')) return 'составлено вместе с руководителем, ' + get(e, 'date', '');
  return ospath.basename(relp) + ', ' + get(e, 'date', '') + (get(e, 'date_kind') === 'дата файла' ? ' (дата файла)' : '');
}

function write_facts(rab) {
  const store = base.load_store(rab);
  const s = ['# Факты базы знаний', '',
    '> Пишет программа knowledge-base. Каждый факт сверен: цитата дословно есть в файле, числа факта — в цитате. ' +
    'Дата — из шапки документа, иначе дата файла. Руками не править: при следующем обновлении файл ' +
    'перепишется.', ''];
  const vse = json.orderedKeys(store.files);
  for (const [k, d] of base.SECTIONS) {
    const fayly = vse.filter((x) => base.section_of(x) === k).sort(json.cmpCodepoints);
    if (!fayly.length) continue;
    s.push('## ' + d, '');
    for (const relp of fayly) {
      const e = store.files[relp];
      s.push('### ' + relp);
      s.push('');
      s.push('Источник: ' + _istochnik(relp, e) + '.');
      if (['не читается', 'пропущен'].includes(get(e, 'status'))) {
        s.push('', 'Не разобрано: ' + get(e, 'why', 'формат не читается') + '.', '');
        continue;
      }
      if (get(e, 'read_to', 0) < get(e, 'lines', 0) && !get(e, 'together')) {
        s.push('Разобрано строк ' + get(e, 'read_to', 0) + ' из ' + get(e, 'lines', 0) + ' — остальное — в следующий раз.');
      }
      s.push('');
      const fakty = get(e, 'facts');
      if (!(fakty && fakty.length)) {
        s.push('- фактов о продукте нет', '');
        continue;
      }
      for (const x of fakty) s.push(get(e, 'together') ? '- ' + x.text : '- ' + x.text + ' — «' + x.quote + '»');
      s.push('');
    }
  }
  _write(facts_path(rab), str.rstrip(s.join('\n')) + '\n');
  return base.rel(rab, facts_path(rab));
}

function write_together(rab, k, e) {
  const s = ['# ' + base.FOLDERS[k] + ' — составлено вместе с руководителем', '',
    '> Записано словами руководителя в диалоге. Источник — разговор, не документ. Поправить — скажите ' +
    '«обнови базу» и на вопрос о разделах ответьте «переписать ' + k + '».', ''];
  for (const [pole] of base.DIALOG[k]) {
    const v = get(e.fields, pole);
    s.push('## ' + pole, '');
    if (v) s.push(v.text, '', '(составлено вместе с руководителем, ' + v.date + ')');
    else s.push('данных нет');
    s.push('');
  }
  _write(path_(rab, base.FOLDERS[k], base.TOGETHER), str.rstrip(s.join('\n')) + '\n');
}

function remove_together(rab, k) {
  try {
    fs.unlinkSync(base.L(path_(rab, base.FOLDERS[k], base.TOGETHER)));
  } catch (e) {
    if (!(e && e.code)) throw e;
  }
}

const nepusto = (o) => !!o && (Array.isArray(o) ? o.length > 0 : typeof o === 'object' ? json.orderedKeys(o).length > 0 : !!o);

function coverage(rab, r) {
  const { section_states } = require('./flow.cjs');
  const st = section_states(rab);
  const nerazob = new Map();
  for (const x of get(r, 'unparsed', [])) {
    const k = base.section_of(x);
    if (!nerazob.has(k)) nerazob.set(k, []);
    nerazob.get(k).push(ospath.basename(x));
  }
  const out = [];
  for (const [k, d] of base.SECTIONS) {
    const v = st[k];
    const nedost = [];
    if (v.unreadable) nedost.push('не читается файлов: ' + v.unreadable);
    if (v.skipped) nedost.push('пропущено по вашему слову файлов: ' + v.skipped);
    const nr = nerazob.get(k);
    if (nr && nr.length) nedost.push('не разобрано в этот раз: ' + nr.join(', '));
    else if (v.partial) nedost.push('разобрано не до конца');
    if (k in base.DIALOG && nepusto(v.fields) && !v.file_facts) {
      const pustye = base.DIALOG[k].map((x) => x[0]).filter((p) => !Object.prototype.hasOwnProperty.call(v.fields, p));
      if (pustye.length) nedost.push('в диалоге не названо: ' + pustye.join(', '));
    }
    if (v.files && !v.facts && !v.unreadable && !v.skipped && !(nr && nr.length)) {
      nedost.push('в файлах нет фактов о продукте');
    }
    let znak;
    if (!v.facts && !v.files) {
      znak = base.EMPTY_OK.includes(k) ? MOZHNO : PUSTO;
      nedost.push('пусто' + (base.EMPTY_OK.includes(k) ? ' — допустимо' : ''));
    } else {
      znak = nedost.length ? CHAST : GOTOVO;
    }
    out.push([k, d, znak, v.facts, nedost.join('; ') || '—', znak === CHAST || znak === PUSTO ? base.WHERE[k] : '—']);
  }
  return out;
}

function write_all(rab, r) {
  const napisano = [write_facts(rab)];
  const pokr = coverage(rab, r);
  let s = ['# Покрытие базы знаний', '',
    '> Пишет программа knowledge-base, ' + base.now() + '. Раздел закрыт (✅), когда в нём есть сверенные факты и всё ' +
    'разобрано; полноту по смыслу оцениваете вы.', '',
    '| Раздел | Состояние | Фактов | Чего не хватает | Где взять |', '|---|---|---|---|---|'];
  for (const [, d, z, n, chto, gde] of pokr) s.push('| ' + d + ' | ' + z + ' | ' + n + ' | ' + chto + ' | ' + gde + ' |');
  let p = path_(rab, base.REPORTS, 'ПОКРЫТИЕ.md');
  _write(p, s.join('\n') + '\n');
  napisano.push(base.rel(rab, p));

  s = ['# Связность разделов', '', '> Пишет программа knowledge-base, ' + base.now() +
    '. Цитаты обеих сторон сверены с файлами.', ''];
  const links = get(r, 'links', {}) || {};
  const est = new Set(json.orderedKeys(links).map((n) => base.pyInt(n)));
  let rash = 0;
  if (get(r, 'links_skipped')) s.push('Сверка пропущена по вашему слову: «' + r.links_skipped + '».', '');
  for (const [n, chto, a, b] of base.LINKS) {
    s.push('## ' + n + '. ' + chto, '');
    const bl = get(links, String(n));
    if (!est.has(n) && get(r, 'links_skipped') && get(r, 'links_required', []).includes(n)) {
      s.push('Не сверено: сверка пропущена.', '');
      continue;
    }
    if (!est.has(n)) {
      s.push('Нечем сверить: с одной из сторон нет фактов (разделы ' + a.join(', ') + ' ↔ ' + b.join(', ') + ').', '');
      continue;
    }
    if (!bl.items.length) {
      s.push('Расхождений нет.', '');
      continue;
    }
    for (const it of bl.items) {
      rash += 1;
      s.push('- ' + it.text);
      for (const q of it.quotes) s.push('  - «' + q.quote + '» (' + q.file + ')');
    }
    s.push('');
  }
  p = path_(rab, base.REPORTS, 'СВЯЗНОСТЬ.md');
  _write(p, str.rstrip(s.join('\n')) + '\n');
  napisano.push(base.rel(rab, p));
  r.discrepancies = rash;

  p = path_(rab, base.REPORTS, 'ИТОГ.md');
  _write(p, '# Итог сбора базы знаний\n\n' + summary(rab, r) + '\n');
  napisano.push(base.rel(rab, p));
  journal(rab, r, r.mode === 'collect' ? 'сбор' : 'обновление', 'отчёты записаны');
  marker(rab);
  return napisano;
}

function summary(rab, r) {
  const pokr = coverage(rab, r);
  const gotovo = pokr.filter((x) => x[2] === GOTOVO).map((x) => x[1]);
  const chast = pokr.filter((x) => x[2] === CHAST).map((x) => x[1] + ' — ' + x[4]);
  const pusto = pokr.filter((x) => x[2] === PUSTO).map((x) => x[1]);
  const faktov = pokr.reduce((a, x) => a + x[3], 0);
  const s = ['База знаний: фактов ' + faktov + ', разделов собрано ' + gotovo.length + ' из 13.'];
  if (nepusto(get(r, 'copied'))) s.push('Скопировано в разделы файлов: ' + r.copied.length + ' (оригиналы на месте).');
  if (nepusto(get(r, 'removed'))) s.push('Файлов больше нет в базе, их факты сняты: ' + r.removed.length + '.');
  if (nepusto(get(r, 'in_base'))) s.push('Уже были в базе, не копировал: ' + r.in_base.length + '.');
  const layout = get(r, 'layout', {}) || {};
  const neopr = get(r, 'materials', []).filter((m) => get(get(layout, String(m.n), {}) || {}, 'section') === '?')
    .map((m) => m.rel);
  if (neopr.length) s.push('Не разложено — нужна ваша подсказка: ' + neopr.join(', ') + '.');
  if (nepusto(get(r, 'not_copied'))) {
    s.push('Не скопировано: ' + r.not_copied.map((x) => x.file + ' — ' + x.why).join('; ') + '.');
  }
  if (nepusto(get(r, 'unparsed'))) {
    s.push('Не разобрано в этот раз файлов: ' + r.unparsed.length + ' — скажите «обнови базу», разбор продолжится с места ' +
      'остановки.');
  }
  if (nepusto(get(r, 'later'))) {
    s.push('Ещё не разложено файлов из папки материалов: ' + r.later.length + ' — «обнови базу» с той же папкой.');
  }
  if (chast.length) s.push('Собрано не полностью: ' + chast.join('; ') + '.');
  if (pusto.length) s.push('Пусто: ' + pusto.join(', ') + '.');
  s.push(get(r, 'links_skipped') ? 'Сверка разделов пропущена по вашему слову.'
    : nepusto(get(r, 'links')) ? 'Расхождений между разделами: ' + get(r, 'discrepancies', 0) + '.'
      : 'Сверять разделы между собой пока нечем.');
  s.push('Отчёты — папка ' + base.ROOT + '/' + base.REPORTS + ': ИТОГ, ПОКРЫТИЕ, СВЯЗНОСТЬ, ФАКТЫ.');
  return s.join('\n');
}

function journal(rab, r, rezhim, ishod) {
  const p = path_(rab, base.REPORTS, 'ЖУРНАЛ-ПРОГОНОВ.md');
  if (!ospath.isfile(p)) {
    _write(p, '# Журнал запусков\n\n| Дата | Навык | Режим или вход | Чем закончилось | Вопросов | Записано |\n' +
      '|---|---|---|---|---|---|\n');
  }
  const n = get(r, 'written', []).length + get(r, 'copied', []).length;
  pisat_tekst(p, '| ' + base.now() + ' | knowledge-base | ' + rezhim + ' | ' + ishod + ' | ' + get(r, 'answers', []).length +
    ' | ' + n + ' |\n', 'a', '\n');
}

/** open(…, errors='replace') Python: битые байты — U+FFFD, концы строк — «\n». */
function chitat_zamenyaya(p) {
  return new TextDecoder('utf-8', { ignoreBOM: true }).decode(fs.readFileSync(p)).replace(/\r\n?/g, '\n');
}

function marker(rab, podtverzhdena = null) {
  const p = path_(rab, ...base.MARKER.split('/'));
  let t = '';
  if (ospath.isfile(p)) t = chitat_zamenyaya(p);
  if (!str.strip(t)) {
    t = '# О базе знаний\n\nБаза знаний о продукте: тринадцать разделов, отчёты — в ' + base.REPORTS + '. Собирает навык ' +
      'knowledge-base (GM Copilot).\n\nВерсия схемы базы: ' + base.SCHEMA + '\n';
  }
  if (!re.search('^Версия схемы базы:', t, re.M)) t = str.rstrip(t, '\n') + '\nВерсия схемы базы: ' + base.SCHEMA + '\n';
  for (const [stroka, znach] of [['Обновлена knowledge-base', base.today()], ['База подтверждена владельцем', podtverzhdena]]) {
    if (!znach) continue;
    const rx = re.compile('^' + stroka + ':.*$', re.M);
    if (rx.search(t)) t = rx.sub(() => stroka + ': ' + znach, t);
    else t = str.rstrip(t, '\n') + '\n' + stroka + ': ' + znach + '\n';
  }
  _write(p, t);
}

function drop_confirmation(rab) {
  const p = path_(rab, ...base.MARKER.split('/'));
  let t;
  try {
    t = chitat_zamenyaya(base.L(p));
  } catch (e) {
    if (!(e && e.code)) throw e;
    return;
  }
  _write(p, re.sub('^База подтверждена владельцем:.*\n?', '', t, 0, re.M));
}

function confirm(rab, r, words) {
  marker(rab, base.today());
  journal(rab, r, 'подтверждение базы', 'завершён: «' + base.kus(words.split('|').join('/').split('\n').join(' '), 0, 200) + '»');
}

Object.assign(R, {
  GOTOVO, CHAST, PUSTO, MOZHNO, path: path_, facts_path, _write, _istochnik, write_facts, write_together,
  remove_together, coverage, write_all, summary, journal, marker, drop_confirmation, confirm,
});
