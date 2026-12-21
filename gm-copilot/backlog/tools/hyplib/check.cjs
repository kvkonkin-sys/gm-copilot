'use strict';
// Проверка гипотезы и план проверки: модель заполняет чек-лист с уликами, вердикт считает код. Перенос
// hyplib/check.py на JavaScript (эталон — check.py, сверка — js/sluchai/w1-16-hyp стендом js/stend/sverka.cjs).
//
// Шаги: pick → checklist (модель) → [reject_ok → reject_reason] → threshold → [вердикт и запись] → reformulate ⇄
// reform_ok | plan (модель) → voi (человек) → [план] → done. Правило вердикта, значения чек-листа и проверки — как в
// check.py.
//
// Чем отличается от check.py: пункты чек-листа в прогоне — словарь с ключами-строками «1»…«7» в порядке, в каком их
// записала модель (sovm json.setOrder: ключ-число не уходит вперёд); файл плана пишется без перевода строк, как
// newline='\n' у Python.
const fs = require('fs');
const path = require('path');

function sovmPut() {  // как в kblib: в пакете — tools/sovm, в исходниках — js/sovm репозитория
  const vPakete = path.join(__dirname, '..', 'sovm', 'sovm.cjs');
  if (fs.existsSync(vPakete) || fs.existsSync(path.join(__dirname, '..', '..', '..', 'python.txt'))) return vPakete;
  return path.join(__dirname, '..', '..', '..', '..', 'js', 'sovm', 'sovm.cjs');
}
const { re, str, json, ospath, dt } = require(sovmPut());
const base = require('../kblib/base.cjs');
const c = require('./common.cjs');
const jr = require('./journal.cjs');
const vklady = require('./vklady.cjs');
const { pisat_tekst } = require('../bllib/svod.cjs')._py;

const { get, kus } = c._py;
const K = module.exports;

const ITEMS = [[1, 'сегмент гипотезы есть в базе', ['02'], ['есть', 'нет', 'не удалось']],
  [2, 'метрика гипотезы есть в базе и связана с целью', ['04'], ['есть', 'нет', 'не удалось']],
  [3, 'обратная связь пользователей', ['08'], ['не противоречит', 'противоречит', 'риск', 'не удалось']],
  [4, 'внутренние соседи — нет ли того же у них', ['09'], ['не дубль', 'дубль', 'не удалось']],
  [5, 'эпики бэклога — нет ли той же работы', ['06'], ['не дубль', 'дубль', 'не удалось']],
  [6, 'конкурентная картина', ['10'], ['не противоречит', 'противоречит', 'риск', 'не удалось']],
  [7, 'основание — сигнал из «Источников» гипотезы', null, ['есть', 'нет', 'не удалось']]];
const RAZDEL = new Map(ITEMS.map(([n, , rz]) => [n, rz]));
const VALUES = new Map(ITEMS.map(([n, , , v]) => [n, v]));
const ULIKA = ['есть', 'противоречит', 'риск', 'дубль'];  // значения, которым нужна улика из раздела пункта
const ARCHETYPES = ['quick fix', 'кампания', 'классический', 'пересборка', 'стратегия'];
const RX_METHOD = re.compile(String.raw`^(?:QL-[1-5]|QT-[1-7]|I-[1-3]|X-[1-4]|DR-[1-5]|SIM)$`);
const AB = ['управляемость', 'рандомизация', 'изоляция', 'измеримость', 'метрика с guardrails', 'выборка',
  'допустимый риск'];
const ALTERNATIVES = ['fake door', 'пилот', 'campaign test', 'holdout', 'кластерный эксперимент'];
const REPO = ['применимо как есть', 'с оговорками', 'только как гипотеза', 'устарел'];
const RX_ITEM = re.compile(String.raw`^(\d)\.\s*(не противоречит|противоречит|не дубль|дубль|не удалось|риск|есть|нет)(?![а-яё])` +
  String.raw`\s*[—:-]?\s*(.*)$`, re.I);
const RX_ITEM_NACHALO = re.compile(String.raw`^\d\.\s`);
const OTKRYTYE = ['требует проверки', 'сформулирована', 'переформулировать'];
const NE_PO_ROGU = re.compile(String.raw`^\s*(?:не знаю|незнаю|пока не|спрошу|уточню|нет|не назнача|-|—)`, re.I);

/** {int(k): v for k, v in r['items'].items()} — Map в порядке ключей прогона. */
const punkty = (r) => new Map(json.orderedKeys(r.items).map((k) => [base.pyInt(k), r.items[k]]));
/** {str(k): v for k, v in it.items()} — словарь с ключами-строками в том же порядке. */
function slovar_punktov(it) {
  const o = {};
  const por = [];
  for (const [k, x] of it) { o[String(k)] = x; por.push(String(k)); }
  return json.setOrder(o, por);
}
/** it[k] Python: нет пункта — KeyError. */
function punkt(it, k) {
  if (!it.has(k)) throw Object.assign(new Error(String(k)), { pyType: 'KeyError' });
  return it.get(k);
}

function start(rab, n) {
  const r = c.new_run(rab, 'check');
  Object.assign(r, { hyp: null, items: {}, jtbd: '', plan_text: '', verdict: null, risks: [], plan: null, popravki: [],
    otlichie: '' });
  const net = c.base_ready(rab);
  if (net) {
    r.step = 'done';
    return [r, [0, 'gotovo', c.say(net)]];
  }
  r.step = 'pick';
  if (!n) return [r, null];
  return [r, take(rab, r, n)];
}

function candidates(j) {
  return j.entries.filter((e) => !j.closed(e) && (OTKRYTYE.includes(j.status(e)) || (j.status(e) === 'проверять' &&
    j.verdict(e) === 'проверять' && j.section(e, 'План проверки') === null)));
}

function take(rab, r, n) {
  const j = jr.load(base.root(rab));
  const e = j.get(n);
  if (!e) {
    r.step = 'pick';  // следующий ответ — номер (проверка Fable: «Г1» после неверного номера уходил в никуда)
    return [10, 'vhod', c.ask(r, 'Гипотезы Г' + n + ' в журнале нет. Какую проверяем? Назовите номер.', 'номер гипотезы')];
  }
  r.hyp = n;
  const st = j.status(e);
  let stop = null;
  if (!jr.TYPES.includes(j.kind(e))) {
    stop = 'У Г' + n + ' тип «' + j.kind(e) + '» — ни «проблема», ни «решение». Поправьте поле «Тип» в журнале.';
  } else if (j.closed(e)) {
    stop = 'Г' + n + ' закрыта (' + st + '). Причина: ' + kus(j.why_closed(e), 0, 300);
  } else if (!jr.STATUSES.includes(st)) {
    stop = 'У Г' + n + ' статус «' + st + '» — его нет в списке статусов журнала. Поправьте статус, и проверим.';
  } else if (['интент собран', 'в разработке', 'подтверждена'].includes(st)) {
    stop = 'Г' + n + ' уже в статусе «' + st + '» — проверка не нужна.';
  } else if (st === 'проверять') {
    if (j.verdict(e) !== 'проверять') {  // статус набран руками, проверки не было (проверка Fable 04.12)
      stop = 'У Г' + n + ' статус «проверять», но проверки в журнале нет. Верните статус «требует проверки» — и ' +
        'проверим.';
    } else if (j.section(e, 'План проверки') !== null) {
      stop = route(j, e);
    } else {
      r.verdict = 'проверять';
      r.step = 'plan';
      return null;
    }
  }
  if (stop) {
    r.step = 'done';
    return [0, 'gotovo', c.say(stop)];
  }
  r.step = 'checklist';
  return null;
}

function route(j, e) {
  if (j.kind(e) === 'решение') {
    return 'Г' + e.n + ' проверена, план проверки есть. Дальше — интент: скажите «собери интент по Г' + e.n + '».';
  }
  return 'Г' + e.n + ' — гипотеза о проблеме, план проверки есть. Дальше — решения к ней: скажите «предложи решения ' +
    'для Г' + e.n + '».';
}

function checklist_file(rab, r) {
  return c.draft(rab, r, 'проверка.md');
}

function plan_file(rab, r) {
  return c.draft(rab, r, 'план.md');
}

function form_file(rab, r) {
  return c.draft(rab, r, 'формулировка.md');
}

/** Запись гипотезы прогона; пропала из журнала — AttributeError, как у Python (e — None). */
function zapis(j, r) {
  const e = j.get(r.hyp);
  if (!e) throw Object.assign(new Error("'NoneType' object has no attribute 'start'"), { pyType: 'AttributeError' });
  return e;
}

function hyp_block(rab, r) {
  const j = jr.load(base.root(rab));
  const e = zapis(j, r);
  return str.strip(j.lines.slice(e.start, e.end).join('\n'));
}

/** Числа, которым можно быть в чек-листе и плане: цитаты фактов базы, формулировка гипотезы, порог владельца. */
function known_numbers(rab, r) {
  const j = jr.load(base.root(rab));
  const e = zapis(j, r);
  const out = new c.Evidence(rab).all_numbers();
  for (const x of base.numbers(j.formulation(e)).concat(base.numbers(j.threshold(e)))) out.add(x);
  return out;
}

function checklist_text(rab, r) {
  const s = ['ТВОЯ РАБОТА, человека не спрашивай. Проверь гипотезу Г' + r.hyp + ' по базе знаний: прочитай ' + base.ROOT +
    '/' + base.REPORTS + '/ФАКТЫ.md и запись гипотезы ниже. Вердикт не пиши — его посчитает программа по списку проверок.',
  '', '<<<', hyp_block(rab, r), '>>>', '',
  'Запиши своим инструментом записи файла в ' + c.rel(rab, checklist_file(rab, r)) + ':', '', '## Список проверок'];
  for (const [n, chto, razdely, vals] of ITEMS) {
    s.push(n + '. <' + vals.join(' | ') + '> — ' + chto + (razdely ? ' (раздел ' + razdely[0] + ')' : ''));
    s.push('> <цитата> — <файл>');
  }
  const ef = vklady.effekt(rab, r.hyp);
  s.push('', '## Ценность', 'JTBD: Когда <ситуация>, я хочу <действие>, чтобы <результат> — без названия продукта', '',
    '## План самой дешёвой проверки', '<что проверяем, как, на какой выборке, срок, критерий подтверждения>', '');
  if (ef) {
    s[0] += ' Для Г' + r.hyp + ' есть расчёт эффекта в деньгах — ' + c.rel(rab, ef.put) + ': прочитай его целиком.';
    s.push('## Эффект в деньгах', '<одна фраза: ' + (ef.nazvat.join(', ') || 'эффект в деньгах') +
      ' — числа слово в слово из файла эффекта>', '');
  }
  s.push('Правила, их проверит программа:',
    '- значение — ровно одно из перечисленных у пункта; «' + ULIKA.join('», «') + '» — с уликой «> цитата — файл» из ' +
    'раздела пункта;',
    '- «дубль» — цитата двойника из 09 или 06; «риск» — противоречие косвенное, «противоречит» — прямое;',
    '- раздел пункта пуст — только «не удалось»; раздел с фактами — проверь по нему;',
    '- числа в ценности и плане — только из фактов базы и формулировки; результаты проверки не выдумывай: план — ' +
    'что сделать, а не что получится.');
  if (ef) {
    s.push('- «Эффект в деньгах» — одна фраза, числа — только из файла эффекта; вердикт от неё не зависит' +
      (ef.pravilo ? '; ' + str.rstrip(ef.pravilo, '.') : '') + '.');
  }
  s.push('', 'Затем выполни: ' + c.KOM + ' next id=' + r.id);
  return s.join('\n') + '\n';
}

function check_checklist(rab, r) {
  const t = c.read_draft(checklist_file(rab, r));
  if (!t) return [c.net_fayla(rab, checklist_file(rab, r))];
  const ev = new c.Evidence(rab);
  const j = jr.load(base.root(rab));
  const e = zapis(j, r);
  const istochniki = str.strip(((j.field(e, 'Источники') || '') + ' ' + (j.field(e, 'Основание') || '')), ' —-;.');
  let osh = [];
  const items = new Map();
  let jtbd = '';
  let plan = '';
  let effekt_text = '';
  for (const [head, lines] of c.parse_blocks(t)) {
    const low = str.lower(head);
    if (low.startsWith('список проверок') || low.startsWith('чек-лист')) {  // «чек-лист» — так писали до 6.2
      let tek = null;
      for (const s of lines) {
        const st = str.strip(s);
        const m = RX_ITEM.match(st);
        if (m) {
          tek = base.pyInt(m.group(1));
          items.set(tek, { value: str.lower(m.group(2)), note: str.strip(m.group(3)), ev: [] });
        } else if (RX_ITEM_NACHALO.match(st)) {
          osh.push('строка списка проверок не по форме: ' + kus(st, 0, 80) + ' — значение одно из перечисленных у пункта');
          tek = null;
        } else if (st.startsWith('>') && RAZDEL.has(tek)) {
          const [f, q, err] = ev.check(s, RAZDEL.get(tek), 'пункт ' + tek);
          if (err) osh.push(err);
          else if (tek === 7 && istochniki && !istochniki.includes(ospath.basename(f)) && !istochniki.includes(f)) {
            osh.push('пункт 7: улика из «' + f + '», а основание гипотезы — ' + kus(istochniki, 0, 120));
          } else {
            items.get(tek).ev.push({ file: f, quote: q });
          }
        }
      }
    } else if (low.startsWith('ценность')) {
      jtbd = get(c.fields(lines)[0], 'jtbd', '');
    } else if (low.startsWith('план')) {
      plan = lines.filter((x) => str.strip(x)).map((x) => str.strip(x)).join(' ');
    } else if (low.startsWith('эффект')) {
      effekt_text = lines.filter((x) => str.strip(x)).map((x) => str.strip(x)).join(' ');
    }
  }
  const ef = vklady.effekt(rab, r.hyp);
  osh = osh.concat(check_effekt(ef, effekt_text, r.hyp));
  for (const [n, chto, razdely, vals] of ITEMS) {
    const it = items.get(n);
    if (!it) {
      osh.push('нет пункта ' + n + ' (' + chto + ')');
      continue;
    }
    if (!vals.includes(it.value)) {
      osh.push('пункт ' + n + ': «' + it.value + '» нельзя — ' + vals.join(' | '));
      continue;
    }
    if (razdely) {
      const pust = !c.section_has_facts(rab, razdely[0]);
      if (pust && it.value !== 'не удалось') osh.push('пункт ' + n + ': раздел ' + razdely[0] + ' пуст — только «не удалось»');
      if (!pust && it.value === 'не удалось') osh.push('пункт ' + n + ': раздел ' + razdely[0] + ' не пуст — проверь по нему');
    }
    if (ULIKA.includes(it.value) && !it.ev.length && !osh.some((o) => o.includes('пункт ' + n + ':'))) {
      osh.push('пункт ' + n + ': «' + it.value + '» — нужна улика «> цитата — файл»' +
        (razdely ? ' из раздела ' + razdely[0] : ''));
    }
  }
  if (!re.search('когда .+хоч.+чтобы', base.norm(jtbd), re.S)) osh.push('JTBD не по формуле «Когда …, я хочу …, чтобы …»');
  if ([...plan].length < 20) osh.push('нет плана самой дешёвой проверки');
  const known = known_numbers(rab, r);
  for (const [chto, tekst] of [['ценности', jtbd], ['плане', plan]]) {
    const lishnie = c.unknown_numbers(tekst, known);
    if (lishnie.length) {
      osh.push('в ' + chto + ' числа ' + lishnie.join(', ') + ' — их нет в фактах базы и формулировке; результат ' +
        'проверки не выдумывай');
    }
  }
  if (!osh.length) {
    r.items = slovar_punktov(items);
    r.jtbd = jtbd;
    r.plan_text = plan;
    r.bez_istochnikov = !istochniki;
    r.effekt = ef ? { file: ospath.basename(ef.file), text: effekt_text } : null;
  }
  return osh;
}

/** Фраза об эффекте в деньгах (файл эффекта модуля есть): числа — из файла, названо всё, что просит модуль. */
function check_effekt(ef, tekst, n) {
  if (!ef) return [];
  if (!tekst) {
    return ['для Г' + n + ' есть расчёт эффекта в деньгах (' + ef.file + ') — нужен раздел «## Эффект в деньгах» одной ' +
      'фразой'];
  }
  const v_fayle = new Set(base.numbers(base.text_of(ef.put)[0] || ''));
  const osh = [];
  if (!base.numbers(c.RX_DATA.sub(' ', tekst)).some((x) => v_fayle.has(x))) {
    osh.push('в «Эффекте в деньгах» нет чисел из файла ' + ef.file + ' — перенеси их слово в слово');
  }
  const lishnie = c.unknown_numbers(tekst, v_fayle);
  if (lishnie.length) {
    osh.push('в «Эффекте в деньгах» числа ' + lishnie.join(', ') + ', которых нет в файле ' + ef.file + ' — только ' +
      'числа файла, слово в слово');
  }
  const net = ef.nazvat.filter((x, i) => i < ef.slova.length && !base.norm(tekst).includes(base.norm(ef.slova[i])));
  if (net.length) osh.push('в «Эффекте в деньгах» не названо: ' + net.join(', '));
  return osh;
}

function verdict(r) {
  const it = punkty(r);
  const val = new Map([...it].map(([k, v]) => [k, v.value]));
  const v = (k) => punkt(val, k);
  const risks = [];
  if ([1, 2, 7].some((k) => ['нет', 'не удалось'].includes(v(k)))) {
    return ['переформулировать', [1, 2, 7].filter((k) => ['нет', 'не удалось'].includes(v(k))), risks];
  }
  if (v(4) === 'дубль' || v(5) === 'дубль') return ['отклонена', [4, 5].filter((k) => v(k) === 'дубль'), risks];
  if (v(3) === 'противоречит' || v(6) === 'противоречит') {
    return ['переформулировать', [3, 6].filter((k) => v(k) === 'противоречит'), risks];
  }
  for (const k of [3, 6]) {
    if (v(k) === 'риск') {
      const u = punkt(it, k).ev[0];
      risks.push('риск: «' + u.quote + '» (' + u.file + ')');
    }
  }
  for (const k of [3, 4, 5, 6]) {
    if (v(k) === 'не удалось') risks.push('риск: пункт ' + k + ' не проверен — раздел ' + RAZDEL.get(k)[0] + ' пуст, добрать');
  }
  return ['проверять', [], risks];
}

function osnovanie(r, prichiny) {
  const it = punkty(r);
  const s = [];
  for (const [n] of ITEMS) {
    const x = punkt(it, n);
    const u = x.ev.length ? '; «' + x.ev[0].quote + '» (' + x.ev[0].file + ')' : '';
    s.push('п.' + n + ' ' + x.value + (prichiny.includes(n) || ['дубль', 'противоречит', 'риск'].includes(x.value) ? u : ''));
  }
  if (get(r, 'otlichie')) s.push('не дубль — слово владельца: «' + r.otlichie + '»');
  if (get(r, 'bez_istochnikov')) s.push('у гипотезы не было «Источников» — основание проверено по базе');
  if (get(r, 'effekt')) s.push('эффект в деньгах (' + r.effekt.file + '): ' + r.effekt.text);
  return s.join('; ');
}

/** '' или что сказать: статус гипотезы изменился с начала хода (другой прогон, человек) — не пишем. */
function status_ne_tot(rab, r, dopustimye) {
  const j = jr.load(base.root(rab));
  const e = j.get(r.hyp);
  if (!e) return 'Г' + r.hyp + ' в журнале больше нет — ничего не записал.';
  if (j.closed(e) || !dopustimye.includes(j.status(e))) {
    return 'Статус Г' + r.hyp + ' изменился, пока шла проверка: «' + j.status(e) + '». Ничего не записал — начните ' +
      'проверку заново, если она ещё нужна.';
  }
  return '';
}

function apply_verdict(rab, r) {
  const stop = status_ne_tot(rab, r, OTKRYTYE);
  if (stop) return stop;
  const [v, prichiny, risks] = verdict(r);
  r.verdict = v;
  r.risks = risks;
  const b = base.root(rab);
  const j = jr.load(b);
  const e = j.get(r.hyp);
  let plan = r.plan_text;
  if (j.threshold_missing(e)) plan = 'порог подтверждения не назначен — эксперимент нечем закрыть; ' + plan;
  let zamechanie = '';
  const m = c.hyp_number(j.field(e, 'Решает') || '');
  if (j.kind(e) === 'решение' && m && j.get(m) && !['проверять', 'подтверждена'].includes(j.status(j.get(m)))) {
    zamechanie = '; решает непроверенную проблему Г' + m;
  }
  j.set_section(e, 'РЕЗУЛЬТАТ · проверка', {
    'гипотеза': 'Г' + e.n + ' — ' + e.title, 'сегмент': j.field(e, 'Сегмент') || '—',
    'метрика': j.field(e, 'Метрика') || '—', 'ценность': r.jtbd, 'вердикт': v,
    'основание_вердикта': osnovanie(r, prichiny) + zamechanie,
    'план_проверки': v === 'проверять' ? risks.concat([plan]).join('; ') : '—',
  });
  if (v === 'проверять' || v === 'отклонена') j.set_status(e, v, 'check');
  jr.save(b, j);
  return '';
}

function plain(v) {
  return str.strip(re.sub(String.raw`\s*\([^()]*\)\s*$`, '', v || ''));
}

function form_text(rab, r) {
  let s = 'ТВОЯ РАБОТА, человека не спрашивай. Вердикт по Г' + r.hyp + ' — переформулировать: ' + osnovanie_short(r) +
    '. Перепиши формулировку так, чтобы она держалась на базе, — по той же формуле; сегмент и метрика — те же, что в ' +
    'записи; величина и период — числами из 03 и 04, иначе «' + jr.PLACEHOLDER + '».\n\nЗапиши своим инструментом ' +
    'записи файла в ' + c.rel(rab, form_file(rab, r)) + ' одну строку:\nФормулировка: <новая формулировка>\n';
  if ((get(r, 'popravki') || []).length) s += '\nПоправки человека — учти их все:\n<<<\n' + r.popravki.join('\n') + '\n>>>\n';
  return s + '\nЗатем выполни: ' + c.KOM + ' next id=' + r.id + '\n';
}

function osnovanie_short(r) {
  const it = punkty(r);
  return [...it.keys()].sort((a, b) => a - b).filter((k) => !['есть', 'не противоречит', 'не дубль'].includes(it.get(k).value))
    .map((k) => 'п.' + k + ' ' + it.get(k).value).join(', ') || '—';
}

const RX_FORMULIROVKA = re.compile(String.raw`^Формулировка:\s*(.+)$`, re.M);

function check_form(rab, r) {
  const t = c.read_draft(form_file(rab, r));
  if (!t) return [[c.net_fayla(rab, form_file(rab, r))], ''];
  const m = RX_FORMULIROVKA.search(t);
  if (!m) return [['нет строки «Формулировка: …»'], ''];
  const form = str.strip(m.group(1));
  const j = jr.load(base.root(rab));
  const e = zapis(j, r);
  const known = new c.Evidence(rab).numbers_in_sections(['03', '04']);
  for (const p of get(r, 'popravki') || []) for (const x of base.numbers(p)) known.add(x);
  let osh = c.check_formulation(form, j.kind(e), plain(j.field(e, 'Сегмент')), plain(j.field(e, 'Метрика')), known);
  const sg = require('./signals.cjs');
  osh = osh.concat(sg.dubli(j, { title: e.title, f: { 'формулировка': form, 'сегмент': plain(j.field(e, 'Сегмент')),
    'метрика': plain(j.field(e, 'Метрика')), 'не дубль': 'та же' } }, 'новая формулировка', e.n));
  return [osh, form];
}

function plan_text(rab, r) {
  let s = ['ТВОЯ РАБОТА, человека не спрашивай. Составь план проверки Г' + r.hyp + ': что известно, что нет, можно ли не ' +
    'опрашивать, метод. Читай ' + base.ROOT + '/' + base.REPORTS + '/ФАКТЫ.md, исследования раздела 13 и запись гипотезы:',
  '<<<', hyp_block(rab, r), '>>>', '',
  'Запиши своим инструментом записи файла в ' + c.rel(rab, plan_file(rab, r)) + ':', '',
  'Архетип: <' + ARCHETYPES.join(' | ') + '>',
  'Известно: <что уже известно>', '> <цитата> — <файл>',
  'Неизвестно: <что именно неизвестно — для проблемы боль, для решения эффект>',
  'Исследования: <нет | файл из 13 — ' + REPO.join(' | ') + '>',
  'Метод: <один код: QL-1…5, QT-1…7, I-1…3, X-1…4, DR-1…5 или SIM>',
  'Исполнитель и срок: <кто и порядок срока словами: «неделя», «месяц», «квартал»>',
  'Останется неизвестным: <что не узнаем и этим методом — «ничего» не принимается>', 'A/B:'];
  s = s.concat(AB.map((x, i) => (i + 1) + '. ' + x + ': <да | нет | неизвестно> — <основание>'));
  s.push('Дизайн: <если в A/B есть «нет» — выбери один из: ' + ALTERNATIVES.join(', ') + '; программа проверит выбор>', '',
    'Числа — только из фактов базы и формулировки. Эффект подтверждает только тест на трафике; опрос эффект не ' +
    'подтверждает. Исследование 13 старше года — «устарел». Затем выполни: ' + c.KOM + ' next id=' + r.id);
  return s.join('\n') + '\n';
}

const RX_NET = re.compile(String.raw`^нет\b`, re.I);
const RX_NICHEGO = re.compile(String.raw`^ничего\b`, re.I);
const RX_BEZ_POLEY = re.compile(String.raw`^\s*(?:Метод|Архетип|Исследования):`, re.I);
const RX_NOMER = re.compile(String.raw`^\s*\d+\.\s`);

function check_plan(rab, r) {
  const t = c.read_draft(plan_file(rab, r));
  if (!t) return [c.net_fayla(rab, plan_file(rab, r))];
  const ev = new c.Evidence(rab);
  const [pole, ul] = c.fields(t.split('\n'));
  const osh = [];
  const arh = str.lower(get(pole, 'архетип') || '');
  if (!ARCHETYPES.includes(arh)) osh.push('«Архетип:» — ' + ARCHETYPES.join(' | '));
  for (const u of get(ul, 'известно', [])) {
    const err = ev.check(u, null, 'известно')[2];
    if (err) osh.push(err);
  }
  if (!get(pole, 'неизвестно')) osh.push('нет «Неизвестно:»');
  const issl = get(pole, 'исследования') || '';
  let repo = null;
  if (!RX_NET.match(issl)) {
    const i = issl.lastIndexOf(' — ');
    const [f0, st] = i < 0 ? ['', issl] : [issl.slice(0, i), issl.slice(i + 3)];
    const f = ev.resolve(f0);
    if (!f || base.section_of(f) !== '13' || !REPO.includes(str.lower(str.strip(st)))) {
      osh.push('«Исследования:» — «нет» или «<файл из 13> — ' + REPO.join(' | ') + '»');
    } else {
      repo = { file: f, status: str.lower(str.strip(st)) };
    }
  }
  if (!RX_METHOD.match(str.strip(get(pole, 'метод') || ''))) osh.push('«Метод:» — один код из перечня');
  if (!get(pole, 'исполнитель и срок')) osh.push('нет «Исполнитель и срок:»');
  const ost = str.strip(get(pole, 'останется неизвестным') || '');
  if (!ost || RX_NICHEGO.match(ost)) osh.push('«Останется неизвестным:» — назови, что не узнаем; «ничего» не принимается');
  const ab = {};
  AB.forEach((x, i) => {
    const m = re.search('^' + (i + 1) + String.raw`\.\s*` + re.escape(x) + String.raw`:\s*(да|нет|неизвестно)\b`, t,
      re.M | re.I);
    if (!m) osh.push('A/B, критерий ' + (i + 1) + ' «' + x + '»: да | нет | неизвестно');
    else ab[x] = str.lower(m.group(1));
  });
  const dizayn = str.lower(str.strip(get(pole, 'дизайн') || ''));
  const znach = Object.values(ab);
  if (znach.includes('нет') && !ALTERNATIVES.includes(dizayn)) {
    osh.push('в A/B есть «нет» — «Дизайн:» один из: ' + ALTERNATIVES.join(', '));
  }
  const tekst = t.split('\n').filter((s) => !RX_BEZ_POLEY.match(s)).map((s) => RX_NOMER.sub('', s, 1)).join('\n');
  const lishnie = c.unknown_numbers(tekst, known_numbers(rab, r));
  if (lishnie.length) osh.push('в плане числа ' + lishnie.join(', ') + ' — их нет в фактах базы и формулировке; сроки — словами');
  if (!osh.length) {
    let d;
    if (znach.every((x) => x === 'да')) d = 'A/B-тест на трафике';
    else if (znach.includes('нет')) d = dizayn + ' (A/B невозможен: ' + Object.keys(ab).filter((k) => ab[k] === 'нет').join(', ') + ')';
    else d = 'A/B-тест с запасным дизайном (неизвестно: ' + Object.keys(ab).filter((k) => ab[k] !== 'да').join(', ') + ')';
    r.plan = { 'архетип': arh, 'неизвестно': pole['неизвестно'], 'известно': get(pole, 'известно', ''),
      'известно_улики': get(ul, 'известно', []), repo, 'метод': str.strip(pole['метод']),
      'исполнитель': pole['исполнитель и срок'], 'останется': ost, ab, 'дизайн': d };
  }
  return osh;
}

function write_plan(rab, r, voi_words, voi) {
  const stop = status_ne_tot(rab, r, ['проверять']);
  if (stop) {
    r.step = 'done';
    return stop;
  }
  const p = r.plan;
  const repo = get(p, 'repo');
  let pole = voi === 2 ? 'не нужно: при любом исходе делаем одно и то же — слова владельца «' + voi_words + '»'
    : 'нужно: от результата зависит, что делать — слова владельца «' + voi_words + '»';
  if (repo && repo.status === 'применимо как есть') pole += '; ответ, возможно, уже есть: ' + repo.file;
  const b = base.root(rab);
  const data = dt.PyDate.today().isoformat();
  const imya = 'ПЛАН-ПРОВЕРКИ-Г' + r.hyp + '-' + data + '.md';
  const rel_plan = jr.DIR + '/' + imya;
  const j = jr.load(b);
  const e = j.get(r.hyp);
  let s = ['# План проверки Г' + e.n + ' — ' + e.title, '', '> Пишет программа hyp.py, ' + c.now() + '.', '',
    '## Гипотеза и архетип', '', j.field(e, 'Формулировка') || '', '', 'Архетип: ' + p['архетип'], '',
    '## Что известно и что нет', '', 'Известно: ' + p['известно']];
  s = s.concat(p['известно_улики'].map((u) => '- ' + str.lstrip(u, '> ')));
  s.push('', 'Неизвестно: ' + p['неизвестно'], '', '## Можно ли не опрашивать', '', pole, '',
    '## Найдено в репозитории', '', repo ? repo.file + ' — ' + repo.status : 'нет', '',
    '## Что именно неизвестно', '', p['неизвестно'], '', '## Метод', '',
    p['метод'] + '; исполнитель и срок: ' + p['исполнитель'], '',
    '## Что останется неизвестным', '', p['останется'], '', '## Проверка эффекта на трафике', '');
  const ab = json.orderedKeys(p.ab).map((k) => [k, p.ab[k]]);
  s = s.concat(ab.map(([k, x]) => '- ' + k + ': ' + x));
  s.push('', 'Дизайн: ' + p['дизайн'], '', '## Открытые вопросы', '', '| Вопрос | Кому |', '|---|---|');
  const vopr = ab.filter(([, x]) => x === 'неизвестно').map(([k]) => '| ' + k + ' — неизвестно | аналитик данных |');
  s = s.concat(vopr.length ? vopr : ['| открытых вопросов нет | — |']);
  pisat_tekst(ospath.join(b, ...rel_plan.split('/')), s.join('\n') + '\n', 'w', '\n');
  j.set_section(e, 'План проверки', {
    'архетип': p['архетип'], 'нужно_ли_поле': pole, 'что_неизвестно': p['неизвестно'],
    'метод': p['метод'], 'исполнитель_и_срок': p['исполнитель'], 'останется_неизвестным': p['останется'],
    'валидация_эффекта': p['дизайн'], 'файл': rel_plan,
  });
  jr.save(b, j);
  r.plan_file = rel_plan;
  r.step = 'done';
  return '';
}

function dvoynik(r) {
  const it = punkty(r);
  const k = [4, 5].find((n) => punkt(it, n).value === 'дубль');
  if (k === undefined) throw Object.assign(new Error(''), { pyType: 'StopIteration' });
  const u = it.get(k).ev[0];
  return '«' + u.quote + '» (' + u.file + ')';
}

function instruction(rab, r) {
  const st = r.step;
  if (st === 'pick') {
    const j = jr.load(base.root(rab));
    const ks = candidates(j);
    if (!ks.length) {
      r.step = 'done';
      return [0, 'gotovo', c.say('Проверять нечего: в журнале нет гипотез в статусе «требует проверки». Новые — ' +
        'скажите «что происходит с продуктом».')];
    }
    const spisok = ks.map((e) => 'Г' + e.n + ' — ' + e.title + ' (' + j.status(e) + ')').join('\n');
    return [0, 'vopros', c.ask(r, 'Какую гипотезу проверяем?\n' + spisok + '\nНазовите номер.', 'номер гипотезы')];
  }
  if (st === 'checklist') return [0, 'rabota', checklist_text(rab, r)];
  if (st === 'reject_ok') {
    return [0, 'vopros', c.ask(r, 'По списку проверок Г' + r.hyp + ' — дубль: ' + dvoynik(r) + '. 1 — отклонить ' +
      'гипотезу · 2 — это не дубль (номер и чем отличается, например «2 — у них другой сегмент»).',
    'номер и, если не дубль, чем отличается')];
  }
  if (st === 'reject_reason') {
    return [0, 'vopros', c.ask(r, 'Чем Г' + r.hyp + ' отличается от ' + dvoynik(r) + '? Запишу вашими словами.')];
  }
  if (st === 'threshold') {
    const j = jr.load(base.root(rab));
    const e = zapis(j, r);
    return [0, 'vopros', c.ask(r, 'Какой прирост метрики «' + plain(j.field(e, 'Метрика')) + '» и за какой срок считать ' +
      'подтверждением Г' + e.n + '? «Не знаю» — тоже ответ: тогда эксперимент будет нечем закрыть, так и запишу.')];
  }
  if (st === 'reformulate') return [0, 'rabota', form_text(rab, r)];
  if (st === 'reform_ok') {
    return [0, 'vopros', c.ask(r, 'Вердикт по Г' + r.hyp + ' — переформулировать (' + osnovanie_short(r) + '). Новая ' +
      'формулировка:\n' + r.new_form + '\nЗаписать её? «Да» — запишу и гипотеза снова пойдёт на проверку; или напишите ' +
      'свою поправку.', 'да или поправка человека')];
  }
  if (st === 'plan') return [0, 'rabota', plan_text(rab, r)];
  if (st === 'voi') {
    return [0, 'vopros', c.ask(r, 'От результата проверки Г' + r.hyp + ' зависит, что делать дальше? 1 — да, от ' +
      'результата зависит · 2 — при любом исходе сделаем одно и то же.')];
  }
  return [0, 'gotovo', c.say(get(r, 'itog') || done_text(rab, r))];
}

function done_text(rab, r) {
  const j = jr.load(base.root(rab));
  const e = get(r, 'hyp') ? j.get(r.hyp) : null;
  if (!e) return 'Готово.';
  const v = get(r, 'verdict');
  if (v === 'отклонена') return 'Г' + e.n + ' отклонена: двойник ' + dvoynik(r) + '. Новые гипотезы — «что происходит с продуктом».';
  if (v === 'переформулировать') {
    return get(r, 'reformed') ? 'Г' + e.n + ' переформулирована и снова ждёт проверки — скажите «проверь гипотезу Г' + e.n +
      '».' : 'Г' + e.n + ': вердикт — переформулировать (' + osnovanie_short(r) + '); формулировка не изменена.';
  }
  if (get(r, 'plan_file')) {
    return 'Г' + e.n + ' — проверять. План проверки — ' + base.ROOT + '/' + r.plan_file + '. ' + route(j, e) + bez_effekta(r, e.n);
  }
  return route(j, e) + bez_effekta(r, e.n);
}

/** Модуль набора считает эффект гипотезы в деньгах, а расчёта для неё не было — подсказать, кто посчитает. */
function bez_effekta(r, n) {
  const pyBool = c._py.bool;
  const navyk = pyBool(get(r, 'items')) && !get(r, 'effekt') ? vklady.navyk_effekta() : '';
  return navyk ? ' Эффекта в деньгах по Г' + n + ' ещё нет — его посчитает навык ' + navyk + ': скажите «посчитай эффект ' +
    'гипотезы Г' + n + '».' : '';
}

function after_verdict(rab, r) {
  const stop = apply_verdict(rab, r);
  if (stop) {
    r.step = 'done';
    r.itog = stop;
    return null;
  }
  r.step = { 'проверять': 'plan', 'переформулировать': 'reformulate' }[r.verdict] || 'done';
  return null;
}

/** После чек-листа (или слова владельца о дубле): отклонить — только с его «1»; порог — до записи. */
function k_verdiktu(rab, r) {
  const v = verdict(r)[0];
  if (v === 'отклонена') {
    r.step = 'reject_ok';
    return null;
  }
  const j = jr.load(base.root(rab));
  if (v === 'проверять' && j.threshold_missing(zapis(j, r))) {
    r.step = 'threshold';
    return null;
  }
  return after_verdict(rab, r);
}

function next_step(rab, r) {
  const st = r.step;
  if (st === 'checklist') {
    const osh = check_checklist(rab, r);
    if (osh.length) return c.failed(r, 'список проверок', osh, checklist_file(rab, r), rab);
    return k_verdiktu(rab, r);
  }
  if (st === 'reformulate') {
    const [osh, form] = check_form(rab, r);
    if (osh.length) return c.failed(r, 'формулировка', osh, form_file(rab, r), rab);
    r.new_form = form;
    r.step = 'reform_ok';
    return null;
  }
  if (st === 'plan') {
    const osh = check_plan(rab, r);
    if (osh.length) return c.failed(r, 'план проверки', osh, plan_file(rab, r), rab);
    r.step = 'voi';  // нужно ли поле — решает человек всегда (проверка Fable: архетип модели его пропускал)
    return null;
  }
  return [10, 'vhod', c.error('сейчас шаг «' + st + '» — next не нужен', c.where_cmd(r))];
}

function ne_dubl(r, slova) {
  const it = punkty(r);
  for (const k of [4, 5]) if (punkt(it, k).value === 'дубль') it.get(k).value = 'не дубль';
  r.items = slovar_punktov(it);
  r.otlichie = slova;
}

function answer(rab, r, t) {
  const st = r.step;
  if (st === 'pick') {
    const n = c.hyp_number(t);
    if (!n) return [10, 'vhod', c.ask(r, 'Назовите номер гипотезы, например «Г3».', 'номер гипотезы')];
    return take(rab, r, n);
  }
  if (st === 'reject_ok') {
    const [n, slova] = c.nomer_s_prichinoy(t);
    if (n === 1 && !slova) {
      r.confirmations.push({ gate: 'отклонить', words: t, time: c.now() });
      return after_verdict(rab, r);
    }
    if (n === 2 && slova) {
      ne_dubl(r, slova);
      return k_verdiktu(rab, r);
    }
    if (n === 2) {
      r.step = 'reject_reason';
      return null;
    }
    return [10, 'vhod', c.ask(r, 'Ответьте «1» — отклонить, или «2 — <чем отличается>» — не дубль.')];
  }
  if (st === 'reject_reason') {
    ne_dubl(r, t);
    return k_verdiktu(rab, r);
  }
  if (st === 'threshold') {
    const stop = status_ne_tot(rab, r, OTKRYTYE);
    if (stop) {
      r.step = 'done';
      r.itog = stop;
      return null;
    }
    if (!NE_PO_ROGU.match(t) && base.numbers(t).length) {  // «пока не знаю, спрошу» — порог не назначен
      const b = base.root(rab);
      const j = jr.load(b);
      j.add_threshold(zapis(j, r), t);
      jr.save(b, j);
    }
    return after_verdict(rab, r);
  }
  if (st === 'reform_ok') {
    if (c.YES.match(t)) {
      const stop = status_ne_tot(rab, r, OTKRYTYE);
      if (stop) {
        r.step = 'done';
        r.itog = stop;
        return null;
      }
      const b = base.root(rab);
      const j = jr.load(b);
      const e = j.get(r.hyp);
      j.rewrite_formulation(e, r.new_form);
      j.set_status(e, 'требует проверки', 'check');
      jr.save(b, j);
      r.reformed = true;
      r.confirmations.push({ gate: 'новая формулировка', words: t, time: c.now() });
      r.step = 'done';
      return null;
    }
    if (c.NO.match(t)) {
      r.step = 'done';
      return null;
    }
    if (!Object.prototype.hasOwnProperty.call(r, 'popravki')) r.popravki = [];
    r.popravki.push(t);  // поправка хранится в ходе: where её не теряет, её числа — известны
    r.step = 'reformulate';
    return null;
  }
  if (st === 'voi') {
    const n = c.nomer(t);
    if (n !== 1 && n !== 2) {
      return [10, 'vhod', c.ask(r, 'Ответьте номером: 1 — от результата зависит · 2 — при любом исходе сделаем ' +
        'одно и то же.')];
    }
    const stop = write_plan(rab, r, t, n);
    if (stop) r.itog = stop;
    return null;
  }
  return [10, 'vhod', c.error('сейчас шаг «' + st + '» — ответа человека он не ждёт', c.where_cmd(r))];
}

Object.assign(K, {
  ITEMS, RAZDEL, VALUES, ULIKA, ARCHETYPES, RX_METHOD, AB, ALTERNATIVES, REPO, RX_ITEM, OTKRYTYE, NE_PO_ROGU, start,
  candidates, take, route, checklist_file, plan_file, form_file, hyp_block, known_numbers, checklist_text,
  check_checklist, check_effekt, verdict, osnovanie, status_ne_tot, apply_verdict, plain, form_text, osnovanie_short,
  check_form, plan_text, check_plan, write_plan, dvoynik, instruction, done_text, bez_effekta, after_verdict, k_verdiktu,
  next_step, ne_dubl, answer,
});
