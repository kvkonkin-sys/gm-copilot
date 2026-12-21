'use strict';
// Сигналы и гипотезы: модель собирает сигналы по фактам базы и предлагает 0–3 гипотезы, код их проверяет. Перенос
// hyplib/signals.py на JavaScript (эталон — signals.py, сверка — js/sluchai/w1-16-hyp стендом js/stend/sverka.cjs).
//
// Шаги: work (модель пишет сигналы.md) → write_ok (человек: записать в журнал?) → decide … (решение по каждой) → done.
// Что держит код — как в signals.py: улики сигнала, контур по разделу, сегмент из 02 и метрика из 04, числа
// формулировки — из целей и метрик базы, дубли журнала, статус «требует проверки» после «да» человека.
//
// Чем отличается от signals.py: отчёт СИГНАЛЫ.md и журнал пишутся без перевода строк, как newline='\n' у Python.
const fs = require('fs');
const path = require('path');

function sovmPut() {  // как в kblib: в пакете — tools/sovm, в исходниках — js/sovm репозитория
  const vPakete = path.join(__dirname, '..', 'sovm', 'sovm.cjs');
  if (fs.existsSync(vPakete) || fs.existsSync(path.join(__dirname, '..', '..', '..', 'python.txt'))) return vPakete;
  return path.join(__dirname, '..', '..', '..', '..', 'js', 'sovm', 'sovm.cjs');
}
const { re, str, json, ospath } = require(sovmPut());
const base = require('../kblib/base.cjs');
const c = require('./common.cjs');
const jr = require('./journal.cjs');
const vklady = require('./vklady.cjs');
const { pisat_tekst } = require('../bllib/svod.cjs')._py;

const { get, kus, dlina } = c._py;
const S = module.exports;

const CONTOURS = { 'внутренний': ['01', '02', '03', '04', '05', '06', '07', '09'], 'внешний': ['10', '11', '12'],
  'обращения': ['08'], 'исследования': ['13'] };
const BASIS = json.setOrder({ '03': 'стратегия', '04': 'метрики', '08': 'потребности и обращения', '10': 'конкуренты',
  '11': 'рынок', '12': 'рынок', '13': 'исследования' }, ['03', '04', '08', '10', '11', '12', '13']);  // порядок dict
const RX_SIGNAL = re.compile(String.raw`^(\d{1,2})\.\s+(.+?)\s+·\s+(\S+)\s+·\s+(\S+)\s*$`);
const RX_SIGNAL_NACHALO = re.compile(String.raw`^\d{1,2}\.\s`);
const DECISIONS = { 1: 'взята в бэклог', 2: 'на подумать', 3: 'отклонена', 4: 'реализована', 5: 'не разобрана' };
const MAX_HYPS = 3;
const est = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

function start(rab, for_hyp = null) {
  const r = c.new_run(rab, 'signals');
  const net = c.base_ready(rab);
  if (net) {
    r.step = 'done';
    return [r, [0, 'gotovo', c.say(net)]];
  }
  if (for_hyp) {
    const j = jr.load(base.root(rab));
    const e = j.get(for_hyp);
    if (!e || j.kind(e) !== 'проблема' || j.closed(e)) {
      r.step = 'done';
      return [r, [0, 'gotovo', c.say('Решения предлагаются к гипотезе о проблеме, которая не отклонена и не ' +
        'опровергнута. Г' + for_hyp + ' ' + (!e ? 'в журнале нет' : 'такой не подходит: ' + j.kind(e) + ', ' +
        j.status(e)) + '.')]];
    }
  }
  Object.assign(r, { step: 'work', for: for_hyp, signals: [], conclusion: '', hyps: [], queue: [], written: [] });
  return [r, null];
}

function work_file(rab, r) {
  return c.draft(rab, r, 'сигналы.md');
}

function work_text(rab, r) {
  const fakty = c.rel(rab, ospath.join(base.root(rab), base.REPORTS, 'ФАКТЫ.md'));
  const zhurnal = c.rel(rab, jr.path(base.root(rab)));
  let s = ['ТВОЯ РАБОТА, человека не спрашивай. Разбери, что происходит с продуктом, по фактам базы знаний: прочитай ' +
    fakty + '; отчёты ' + base.ROOT + '/' + base.REPORTS + '/СВЯЗНОСТЬ.md и ИТОГ.md, журнал гипотез ' + zhurnal +
    ' — если они есть. Свои знания о продукте и рынке сигналом не считаются.', ''];
  s = s.concat(moduli_text(rab));
  if (get(r, 'for')) {
    s.push('Режим: решения к проблеме Г' + r.for + '. Гипотезы — только о решении, у каждой «Решает: Г' + r.for +
      '».', '');
  }
  s.push('Запиши своим инструментом записи файла в ' + c.rel(rab, work_file(rab, r)) + ':', '',
    '## Сигналы', '1. <тезис одной фразой> · <сильный или слабый> · <внутренний, внешний, обращения или ' +
    'исследования>', '   > <цитата слово в слово> — <файл от корня базы, как в ФАКТЫ.md>', '',
    '## Главный вывод', '<одно предложение>', '',
    '## Гипотеза: <короткое название>', 'Тип: <проблема или решение>', 'Решает: <Г<номер> или —>',
    'Сегмент: <сегмент словами базы>', '> <цитата из раздела 02> — <файл>',
    'Метрика: <метрика словами базы>', '> <цитата из раздела 04> — <файл>',
    'Формулировка: <по формуле ниже>', 'Основание: <номера сигналов через запятую>', '',
    'Правила, их проверит программа:',
    '- контур сигнала — по разделу файла: обращения — только 08, исследования — только 13 (помечай: внешнее ' +
    'исследование, не наш замер), внешний — 10, 11, 12, внутренний — остальные; у сигнала хотя бы одна улика;',
    get(r, 'for') ? '- гипотез от 0 до 3, все — о решении проблемы Г' + r.for + ';'
      : '- гипотез от 0 до 3, по умолчанию — о проблеме; о решении — только если решение уже есть в сигнале;',
    '- формула проблемы: «Мы верим, что у <сегмент> есть <боль>, потому что <основание>. Мы поймём, что правы, ' +
    'если <метрика> изменится на <величина> за <период>»; решения: «Мы верим, что <изменение> для <сегмент> ' +
    'приведёт к <эффект>, потому что <основание>. Мы поймём, что правы, если …»;',
    '- сегмент — словами из цитаты раздела 02, метрика — словами из цитаты раздела 04; нет сегмента или ' +
    'метрики в базе — гипотезу не пиши, скажи об этой дыре в главном выводе;',
    '- величина и период — только числа из целей и метрик базы (разделы 03, 04); оснований нет — вместо них ' +
    'дословно «изменится на величину и за период, ' + jr.PLACEHOLDER + '»;',
    '- похожая гипотеза уже есть в журнале — не повторяй; если твоя всё же другая, добавь строку «Не дубль: ' +
    '<чем отличается от Г<номер>>».', '',
    'Затем выполни: ' + c.KOM + ' next id=' + r.id);
  return s.join('\n') + '\n';
}

function kontur(razdel) {
  const k = Object.keys(CONTOURS).find((x) => CONTOURS[x].includes(razdel));
  return k === undefined ? '' : k;
}

/** Файлы модулей набора, объявленные источниками сигналов (vklady), — списком: какие есть сейчас. */
function moduli_text(rab) {
  const ist = vklady.istochniki(rab);
  if (!ist.size) return [];
  const s = ['Файлы модулей набора — тоже источники сигналов, прочитай и их:'];
  for (const rel of [...ist.keys()].sort(json.cmpCodepoints)) {
    const v = ist.get(rel);
    s.push('- ' + c.rel(rab, v.put) + ' — ' + (v.chto || 'данные модуля ' + v.modul) + '; контур «' +
      kontur(v.razdel) + '», в улике путь от корня базы: ' + rel);
  }
  s.push('Значения из них переноси как в файле, ничего не пересчитывай.');
  if ([...ist.values()].some((v) => v.data_i_adres)) {
    s.push('Строка с цитатой должна нести адрес страницы и дату чтения — без них значение в сигнал не берётся.');
  }
  const sroki = [...new Set([...ist.values()].map((v) => v.srok).filter((x) => x))].sort((a, b) => a - b);
  if (sroki.length) {
    s.push('Значение, прочитанное больше ' + sroki.join(' или ') + ' дней назад, — устарело: в тезисе такого ' +
      'сигнала напиши «устарело», основанием гипотезы его не бери.');
  }
  return s.concat(['']);
}

function check_work(rab, r) {
  const t = c.read_draft(work_file(rab, r));
  if (!t) return [c.net_fayla(rab, work_file(rab, r))];
  const ev = new c.Evidence(rab);
  const j = jr.load(base.root(rab));
  let osh = [];
  const signals = [];
  const hyps = [];
  let conclusion = '';
  for (const [head, lines] of c.parse_blocks(t)) {
    const low = str.lower(head);
    if (low.startsWith('сигналы')) {
      let tek = null;
      for (const s of lines) {
        const st = str.strip(s);
        const m = RX_SIGNAL.match(st);
        if (!m && RX_SIGNAL_NACHALO.match(st)) {
          osh.push('строка сигнала не по форме «N. тезис · сильный или слабый · контур»: ' + kus(st, 0, 100) +
            ' — контур одним словом, без пояснений в скобках');
          tek = null;
          continue;
        }
        if (m) {
          tek = { n: base.pyInt(m.group(1)), text: str.strip(m.group(2)), strength: str.lower(m.group(3)),
            contour: str.strip(str.lower(m.group(4)), '.,'), ev: [] };
          signals.push(tek);
          if (!['сильный', 'слабый'].includes(tek.strength)) osh.push('сигнал ' + tek.n + ': сила — «сильный» или «слабый»');
          if (!est(CONTOURS, tek.contour)) osh.push('сигнал ' + tek.n + ': контур — ' + Object.keys(CONTOURS).join(', '));
        } else if (st.startsWith('>') && tek) {
          let [f, q, e] = ev.check(s, get(CONTOURS, tek.contour), 'сигнал ' + tek.n);
          if (!e) {
            const [e2, ustarelo] = ev.modul(f, q);  // файл модуля: адрес и дата чтения в строке, срок годности
            e = e2 && 'сигнал ' + tek.n + ': «' + kus(q, 0, 60) + '» (' + f + '): ' + e2;
            if (ustarelo) {
              const bylo = get(tek, 'ustarelo', '');
              tek.ustarelo = json.cmpCodepoints(bylo, ustarelo) >= 0 ? bylo : ustarelo;
            }
          }
          if (e) osh.push(e);
          else tek.ev.push({ file: f, quote: q });
        }
      }
    } else if (low.startsWith('главный вывод')) {
      conclusion = lines.filter((x) => str.strip(x)).map((x) => str.strip(x)).join(' ');
    } else if (low.startsWith('гипотеза')) {
      const [pole, ul] = c.fields(lines);
      hyps.push({ title: head.includes(':') ? str.strip(head.slice(head.indexOf(':') + 1)) : head, f: pole, ul });
    }
  }
  const nomera = signals.map((x) => x.n);
  if (!signals.length) osh.push('нет ни одного сигнала в разделе «## Сигналы»');
  if (new Set(nomera).size !== nomera.length) osh.push('номера сигналов повторяются');
  for (const x of signals) {
    if (get(x, 'ustarelo') && !str.lower(x.text).includes('устарел')) {
      osh.push('сигнал ' + x.n + ': значение прочитано ' + x.ustarelo + ' — устарело; допиши в тезис «устарело»');
    }
    if (!x.ev.length && !osh.some((o) => o.includes('сигнал ' + x.n + ':'))) {
      osh.push('сигнал ' + x.n + ': нет улики «> цитата — файл»');
    } else if (x.ev.length) {
      const lishnie = base.numbers_ok(x.text, x.ev.map((u) => u.quote).join(' '));
      if (lishnie.length) osh.push('сигнал ' + x.n + ': в тезисе числа ' + lishnie.join(', ') + ', которых нет в его уликах');
    }
  }
  if (!conclusion) osh.push('нет главного вывода');
  if (hyps.length > MAX_HYPS) osh.push('гипотез ' + hyps.length + ' — не больше ' + MAX_HYPS);
  const known = ev.numbers_in_sections(['03', '04']);
  const vse_uliki = new Set(known);
  for (const x of signals) for (const u of x.ev) for (const n of base.numbers(u.quote)) vse_uliki.add(n);
  for (const [chto, tekst] of [['главном выводе', conclusion]].concat(hyps.map((h) => ['названии «' +
    kus(h.title, 0, 40) + '»', h.title]))) {
    const lishnie = c.unknown_numbers(tekst, vse_uliki);
    if (lishnie.length) osh.push('в ' + chto + ' числа ' + lishnie.join(', ') + ', которых нет в уликах и целях базы');
  }
  const ustarevshie = new Map(signals.filter((x) => get(x, 'ustarelo')).map((x) => [x.n, x.ustarelo]));
  hyps.forEach((h, i) => {
    osh = osh.concat(check_hyp(rab, r, j, ev, h, i + 1, new Set(nomera), known, ustarevshie));
  });
  if (!osh.length) Object.assign(r, { signals, conclusion, hyps });
  return osh;
}

const kapital = (s) => (s ? str.upper(s[0]) + str.lower(s.slice(1)) : s);

function check_hyp(rab, r, j, ev, h, i, nomera, known, ustarevshie = null) {
  const f = h.f;
  const ul = h.ul;
  let osh = [];
  const kto = 'гипотеза ' + i + ' «' + kus(h.title, 0, 40) + '»';
  if (!h.title) osh.push('гипотеза ' + i + ': нет названия после «## Гипотеза:»');
  const tip = str.lower(get(f, 'тип') || '');
  if (!jr.TYPES.includes(tip)) osh.push(kto + ': «Тип:» — проблема или решение');
  const reshaet = c.hyp_number(get(f, 'решает') || '');
  if (tip === 'решение' && reshaet) {
    const e = j.get(reshaet);
    if (!e || j.kind(e) !== 'проблема' || j.closed(e)) {
      osh.push(kto + ': «Решает: Г' + reshaet + '» — нужна гипотеза о проблеме, не отклонённая');
    }
  }
  if (get(r, 'for') && (tip !== 'решение' || reshaet !== r.for)) {
    osh.push(kto + ': в этом режиме — только решение с «Решает: Г' + r.for + '»');
  }
  if (tip === 'проблема' && reshaet) osh.push(kto + ': у гипотезы о проблеме «Решает:» — «—»');
  for (const [pole, razdel] of [['сегмент', '02'], ['метрика', '04']]) {
    if (!get(f, pole)) {
      osh.push(kto + ': нет поля «' + kapital(pole) + ':»');
      continue;
    }
    const uliki = get(ul, pole, []);
    if (!uliki.length) {
      osh.push(kto + ': под «' + kapital(pole) + ':» нужна улика из раздела ' + razdel + '; её нет в базе — гипотезу не пиши');
      continue;
    }
    const [, q, e] = ev.check(uliki[0], [razdel], kto + ', ' + pole);
    if (e) osh.push(e);
    else if (!base.norm(q).includes(base.norm(f[pole]))) {
      osh.push(kto + ': «' + pole + '» назови словами цитаты — «' + kus(f[pole], 0, 40) + '» в ней нет');
    }
  }
  const form = get(f, 'формулировка') || '';
  osh = osh.concat(c.check_formulation(form, tip, get(f, 'сегмент'), get(f, 'метрика'), known).map((x) => kto + ': ' + x));
  const osn = re.findall(String.raw`\d+`, get(f, 'основание') || '').map((x) => base.pyInt(x));
  if (!osn.length || !osn.every((x) => nomera.has(x))) osh.push(kto + ': «Основание:» — номера сигналов из раздела «Сигналы»');
  for (const n of osn) {
    if (ustarevshie && ustarevshie.get(n)) {
      osh.push(kto + ': сигнал ' + n + ' устарел (значение прочитано ' + ustarevshie.get(n) + ') — основанием гипотезы его ' +
        'не бери');
    }
  }
  return osh.concat(dubli(j, h, kto));
}

/** Повтор закрытой гипотезы — всегда отказ (смотрим все похожие, не только первую); похожая открытая — отказ,
 * пока нет «Не дубль». */
function dubli(j, h, kto, skip = null) {
  const f = h.f;
  const osh = [];
  const hits = jr.similar(j, h.title + ' ' + (get(f, 'формулировка') || ''), skip,
    [get(f, 'сегмент') || '', get(f, 'метрика') || '']);
  for (const [, n, zakryta] of hits) {
    if (zakryta) {
      osh.push(kto + ': это уже было и закрыто — Г' + n + '; заново не заводим. Причина: ' +
        kus(j.why_closed(j.get(n)), 0, 200));
    }
  }
  const otkrytye = hits.filter((x) => !x[2]).map((x) => x[1]);
  if (otkrytye.length && !get(f, 'не дубль') && !osh.length) {
    osh.push(kto + ': похожа на Г' + otkrytye[0] + ' — не повторяй её или добавь «Не дубль: <чем отличается>»');
  }
  return osh;
}

function write_ok_question(r) {
  const s = ['Гипотезы по сигналам базы:', ''];
  r.hyps.forEach((h, i) => s.push((i + 1) + '. ' + h.title + ' (' + h.f['тип'] + ') — ' + h.f['формулировка']));
  s.push('', 'Главный вывод: ' + r.conclusion, '',
    'Записать их в журнал гипотез со статусом «требует проверки»? «Да» — все; номера через запятую — только эти; ' +
    '«нет» — не записывать.');
  return s.join('\n');
}

/** → '' или почему не записано: журнал перечитан, дубли проверены заново — между разбором и «да» журнал мог
 * измениться, а другой прогон — записать ту же гипотезу (проверка Fable 04.12). */
function write(rab, r, chosen, words) {
  const b = base.root(rab);
  const j = jr.load(b);
  let osh = [];
  for (const i of chosen) osh = osh.concat(dubli(j, r.hyps[i - 1], 'гипотеза ' + i + ' «' + kus(r.hyps[i - 1].title, 0, 40) + '»'));
  if (osh.length) return osh.join('; ');
  const po_n = new Map(r.signals.map((x) => [x.n, x]));
  const ev = new c.Evidence(rab);  // раздел улики: файл базы — по папке, файл модуля — как объявил модуль
  const nomera = [];
  for (const i of chosen) {
    const h = r.hyps[i - 1];
    const f = h.f;
    const osn = re.findall(String.raw`\d+`, f['основание']).map((x) => base.pyInt(x)).filter((x) => po_n.has(x))
      .map((x) => po_n.get(x));
    const uliki = [].concat(...osn.map((s) => s.ev));
    const n = j.add({
      'название': h.title, 'тип': str.lower(f['тип']),
      'решает': c.hyp_number(get(f, 'решает') || '') ? 'Г' + c.hyp_number(f['решает']) : '—',
      'формулировка': f['формулировка'], 'сегмент': f['сегмент'] + ' (' + h.seg_file + ')',
      'метрика': f['метрика'] + ' (' + h.met_file + ')',
      'основание': [...new Set(uliki.map((u) => u.file))].sort(json.cmpCodepoints).join('; '),
      'основа': uliki.length ? get(BASIS, ev.razdel(uliki[0].file), 'стратегия') : 'нет',
      'источники': uliki.map((u) => u.file + ' «' + u.quote + '»').join('; '),
    }, 'требует проверки', 'signals');
    if (get(f, 'не дубль')) {
      const e = j.get(n);
      j.set_field(e, 'Основание', j.field(e, 'Основание') + '; не дубль: ' + f['не дубль']);
    }
    nomera.push(n);
  }
  const po = {};
  for (const [k, v] of [['вн', ['внутренний']], ['внеш', ['внешний', 'исследования']], ['обр', ['обращения']]]) {
    po[k] = r.signals.filter((x) => v.includes(x.contour)).length;
  }
  const dyry = ['02', '04', '08'].filter((k) => !c.section_has_facts(rab, k)).map((k) => base.FOLDERS[k]);
  if (chosen.some((i) => r.hyps[i - 1].f['формулировка'].includes(jr.PLACEHOLDER))) {
    dyry.push('порог и период гипотез не назначены — ' + (c.section_has_facts(rab, '03')
      ? 'в целях базы не нашлось величины' : 'целей периода в базе нет'));
  }
  const blok = { 'главный_вывод': r.conclusion, 'сигналы_внутренние': String(po['вн']),
    'сигналы_внешние': String(po['внеш']), 'сигналы_обращения': String(po['обр']),
    'гипотезы': nomera.map((n) => 'Г' + n).join(', ') || '—', 'дыры_базы': dyry.join('; ') || '—',
    'дата_базы': c.base_date(rab) };
  for (const n of nomera) j.set_section(j.get(n), 'РЕЗУЛЬТАТ · сигналы', blok);
  jr.save(b, j);
  r.written = nomera;
  r.queue = nomera.slice();
  r.confirmations.push({ gate: 'запись гипотез', words, time: c.now() });
  write_report(rab, r, blok);
  return '';
}

function write_report(rab, r, blok) {
  const s = ['# Сигналы о продукте', '', '> Пишет программа hyp.py, ' + c.now() + '. Каждый сигнал сверен: цитата есть ' +
    'в файле базы.', '', '## Главный вывод', '', r.conclusion, ''];
  for (const k of Object.keys(CONTOURS)) {
    const xs = r.signals.filter((x) => x.contour === k);
    s.push('## Вид сигналов: ' + k + ' (' + xs.length + ')', '');
    if (!xs.length) s.push('сигналов нет' + (k === 'обращения' ? ' — раздел 08 пуст' : ''), '');
    for (const x of xs) {
      s.push('- ' + x.text + ' · ' + x.strength);
      for (const u of x.ev) s.push('  - «' + u.quote + '» (' + u.file + ')');
    }
    s.push('');
  }
  s.push('## Гипотезы', '', blok['гипотезы'], '', '## Дыры базы', '', blok['дыры_базы'], '');
  const p = ospath.join(base.root(rab), base.REPORTS, 'СИГНАЛЫ.md');
  fs.mkdirSync(ospath.dirname(p), { recursive: true });
  pisat_tekst(p, s.join('\n'), 'w', '\n');
}

/** Гипотезы очереди, которых в журнале уже нет (удалили руками посреди прогона), — из очереди вон, с пометкой для
 * человека; очередь кончилась — прогон закончен (проверка Кими, круг 6: решение по удалённой падало сбоем). */
function ubrat_propavshie(rab, r) {
  if (!['decide', 'reason'].includes(r.step)) return;
  const j = jr.load(base.root(rab));
  while (r.queue.length && j.get(r.queue[0]) === null) {
    if (!est(r, 'propali')) r.propali = [];
    r.propali.push(r.queue.shift());
    r.step = 'decide';
  }
  if (!r.queue.length) r.step = 'done';
}

function propali_text(r) {
  const p = get(r, 'propali') || [];
  return p.length ? 'Гипотез ' + p.map((n) => 'Г' + n).join(', ') + ' в журнале больше нет — решение по ним не записано. '
    : '';
}

function decide_question(rab, r) {
  const n = r.queue[0];
  const j = jr.load(base.root(rab));
  const e = j.get(n);
  return 'Г' + n + ' «' + (e ? e.title : '') + '». Что с ней? 1 — взять в бэклог · 2 — на подумать · 3 — отклонить ' +
    '(номер и причина, например «3 — дорого») · 4 — уже реализована · 5 — разберу позже.';
}

function instruction(rab, r) {
  ubrat_propavshie(rab, r);
  const st = r.step;
  if (st === 'work') return [0, 'rabota', work_text(rab, r)];
  if (st === 'write_ok') return [0, 'vopros', c.ask(r, write_ok_question(r), '«да», номера или «нет» — словами человека')];
  if (st === 'decide') return [0, 'vopros', c.ask(r, decide_question(rab, r), 'номер и, если отклонить, причина')];
  if (st === 'reason') return [0, 'vopros', c.ask(r, 'Почему отклоняем Г' + r.queue[0] + '? Запишу вашими словами.')];
  return [0, 'gotovo', c.say(done_text(r))];
}

function done_text(r) {
  return propali_text(r) + _done_text(r);
}

function _done_text(r) {
  if (!(get(r, 'written') || []).length) {
    return (get(r, 'signals') || []).length ? 'Гипотезы в журнал не записаны. Сигналы — ' + base.ROOT + '/' +
      base.REPORTS + '/СИГНАЛЫ.md.' : 'Готово.';
  }
  const g = r.written.map((n) => 'Г' + n).join(', ');
  return 'Записал в журнал гипотез: ' + g + ', статус «требует проверки». Сигналы — ' + base.ROOT + '/' + base.REPORTS +
    '/СИГНАЛЫ.md. Дальше — проверка гипотезы: скажите «проверь гипотезу Г' + r.written[0] + '».';
}

function next_step(rab, r) {
  if (r.step !== 'work') return [10, 'vhod', c.error('сейчас шаг «' + r.step + '» — next не нужен', c.where_cmd(r))];
  const osh = check_work(rab, r);
  if (osh.length) return c.failed(r, 'разбор сигналов', osh, work_file(rab, r), rab);
  for (const h of r.hyps) {  // файлы улик сегмента и метрики — в поле записи
    const ev = new c.Evidence(rab);
    h.seg_file = ev.check(h.ul['сегмент'][0])[0];
    h.met_file = ev.check(h.ul['метрика'][0])[0];
  }
  if (!r.hyps.length) {
    write_report(rab, r, { 'гипотезы': '—', 'дыры_базы': 'гипотез нет — ' + r.conclusion });
    r.step = 'done';
    return [0, 'gotovo', c.say('Гипотез по базе не выходит. Главный вывод: ' + r.conclusion + ' Сигналы — ' + base.ROOT +
      '/' + base.REPORTS + '/СИГНАЛЫ.md.')];
  }
  r.step = 'write_ok';
  return null;
}

function answer(rab, r, t) {
  const st = r.step;
  if (st === 'write_ok') {
    if (c.NO.match(t)) {
      write_report(rab, r, { 'гипотезы': 'не записаны по слову владельца', 'дыры_базы': '—' });
      r.step = 'done';
      return null;
    }
    const vse = r.hyps.map((x, i) => i + 1);
    const nomera = c.YES.match(t) ? vse : c.nomera_spiskom(t);
    if (!nomera || !nomera.length || !nomera.every((x) => vse.includes(x))) {  // «все, кроме 2» — переспросить
      return [10, 'vhod', c.ask(r, 'Ответьте «да» — записать все, номерами через запятую — только эти (например ' +
        '«1, 3»), или «нет».')];
    }
    const ne = write(rab, r, [...new Set(nomera)].sort((a, b) => a - b), t);
    if (ne) {
      r.step = 'done';
      return [0, 'gotovo', c.say('Не записал: журнал изменился, пока шёл разбор — ' + ne + '. Начните заново: «что ' +
        'происходит с продуктом».')];
    }
    r.step = 'decide';
    return null;
  }
  if (st === 'decide' || st === 'reason') {
    const bylo = (get(r, 'propali') || []).length;
    ubrat_propavshie(rab, r);
    if ((get(r, 'propali') || []).length > bylo) {  // ответ был о пропавшей гипотезе — к следующей его не применять
      if (r.step === 'done') return null;
      return [10, 'vhod', c.ask(r, propali_text(r) + decide_question(rab, r), 'номер и, если отклонить, причина')];
    }
    const n = r.queue[0];
    const b = base.root(rab);
    const j = jr.load(b);
    const e = j.get(n);
    let k;
    let prichina;
    if (st === 'reason') {
      [k, prichina] = [3, t];
    } else {
      [k, prichina] = c.nomer_s_prichinoy(t);
      if (prichina && k !== 3) {  // оговорка при «взять», «подумать» — переспросить с объяснением, не молча (Кими, 6)
        return [10, 'vhod', c.ask(r, 'Вы ответили: «' + t + '». Оговорку к решению я не записываю — выберите вариант ' +
          'одним номером, без слов; слова нужны только к «3 — отклонить».\n\n' + decide_question(rab, r),
        'номер и, если отклонить, причина')];
      }
    }
    if (!est(DECISIONS, String(k))) return [10, 'vhod', c.ask(r, decide_question(rab, r), 'номер и, если отклонить, причина')];
    if (k === 3 && dlina(prichina) < 3) {
      r.step = 'reason';
      return null;
    }
    j.set_field(e, 'Решение', DECISIONS[k]);
    if (k !== 5) j.set_field(e, 'Ответ владельца', c.now().slice(0, 10) + ': «' + t + '»');
    jr.save(b, j);
    r.queue.shift();
    r.step = r.queue.length ? 'decide' : 'done';
    return null;
  }
  return [10, 'vhod', c.error('сейчас шаг «' + st + '» — ответа человека он не ждёт', c.where_cmd(r))];
}

Object.assign(S, {
  CONTOURS, BASIS, RX_SIGNAL, DECISIONS, MAX_HYPS, start, work_file, work_text, kontur, moduli_text, check_work,
  check_hyp, dubli, write_ok_question, write, write_report, ubrat_propavshie, propali_text, decide_question,
  instruction, done_text, _done_text, next_step, answer,
});
