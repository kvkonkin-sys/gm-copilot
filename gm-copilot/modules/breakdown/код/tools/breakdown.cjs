'use strict';
// Поломка оборудования — программа модуля breakdown на JS, перенос breakdown.py (эталон — он, рядом). Node 18+,
// CommonJS, без пакетов; в сеть не ходит, в ТОиР, MES и 1С ничего не пишет. Команды, коды ответа и тексты — те же,
// что у breakdown.py (описание — в его шапке и в README модуля).
//
// Запуск в GM Copilot: {{node}} "{{tools}}/run.cjs" breakdown tools/breakdown.cjs <команда> …
// Ответ — строка `BD <код> <слово> <файл>`, подробности — в .breakdown/otvet.md. Короткое имя в текстах ответа —
// breakdown.py <команда>, как в навыке.
//
// Чем отличается от Python: команда профиля предприятия в вопросе — profile.cjs через Node (run.cjs в пакете), отчёта
// цеха — shop.cjs через Node (run.cjs): запускатель — по расширению программы (common.launcher). Текст сбоя (код 14) —
// «тип: текст» ошибки JS, когда сбой — не ошибка Python-образца (у Python — его исключение).
const fs = require('fs');
const path = require('path');
const C = require(path.join(__dirname, 'bdlib', 'common.cjs'));
const logic = require(path.join(__dirname, 'bdlib', 'logic.cjs'));
const S = require(path.join(__dirname, 'bdlib', 'sources.cjs'));

const { PyError, pyRound, re, str, dt, ospath } = C._sovm;
const { Refusal, T, g, G, I, M, pct, pjoin, answer, arg, ask, data_dir, ensure, fmt_num, fmt_ts, launcher, parse_dt,
  parse_kv, parse_ts, read_json, records_dir, safe_name, say, show, work, write_json, write_text, os_ } = C;

const E = module.exports;
E.VERSION = '0.1';
E.CMD = 'breakdown.py';
E.TECH_WORDS = M([['pending', 'ждёт'], ['skipped', 'пропущен'], ['confirmed', 'подтверждён']]);
const CMD = E.CMD;
const ili = (x, d) => (T(x) ? x : d);
const komanda = (imya, args) => pct('%s %s %s', [CMD, imya, args.map(arg).join(' ')]);
const minut = (n) => new dt.PyTimedelta({ minutes: n });

function case_dir(kase, make = false) {
  const c = str.strip(T(kase) ? C.strVse(kase) : '');
  if (!c || !re.match('^[\\w.-]+$', c) || re.search('^\\.|\\.\\.', c)) {
    throw new Refusal(11, 'USAGE', work('Укажи разбор — имя папки из ответа команды event, например ИНВ-0007-20261204-1840.'));
  }
  const p = ospath.join(data_dir(), c);
  if (make) return ensure(p);
  if (!ospath.isdir(p)) throw new Refusal(10, 'NOCASE', work(pct('Разбора «%s» нет (%s). Начни с команды event.', [c, show(p)])));
  return p;
}

function site_and_rules(kv, command) {
  const [pr, put, whose] = S.load_profile();
  const site = S.site_name(pr, G(kv, 'site'));
  const gap = S.missing(pr, site);
  if (gap) {
    const [key, q] = gap;
    if (whose === 'enterprise' || whose === 'shop') {
      const run = whose === 'enterprise' ? launcher('enterprise', 'profile.cjs') : launcher('shop-floor', 'shop.cjs');
      if (run) {
        throw new Refusal(10, 'ASK', ask(q, key, run + (whose === 'enterprise' ? ' set' : ' profile set'))
          + pct('Потом повтори: %s\n', [command]));
      }
      throw new Refusal(10, 'ASK', pct('СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением, без своих добавлений:\n«%s»\n\n%s', [
        q, work(pct('Ответ — в профиль %s (ключ «%s»), но программы, которая его пишет, в этой папке набора нет: '
          + 'покажи человеку этот вопрос и путь к профилю, своей командой не подменяй.', [show(put), key]))]));
    }
    throw new Refusal(10, 'ASK', ask(q, key, pct('%s profile set', [CMD])) + pct('Потом повтори: %s\n', [command]));
  }
  return [pr, S.site_rules(pr, site)];
}

function need(kv, key, question, command) {
  if (!T(G(kv, key))) throw new Refusal(10, 'ASK', ask(question, key, command));
  return kv.get(key);
}

const minutes = (start, end) => pyRound(end.sub(start).total_seconds() / 60.0);

// ---------------------------------------------------------------- команды

function cmd_profile(args) {
  const [kv, pos] = parse_kv(args);
  const [pr, put, whose] = S.load_profile();
  if (pos[0] === 'set') {
    if (!kv.size) {
      throw new Refusal(11, 'USAGE', work('profile set site=… tz=… day_start=ЧЧ:ММ shifts=ЧЧ:ММ,ЧЧ:ММ '
        + 'night_shift=начала|окончания clock.downtime=local …'));
    }
    if (!T(G(kv, 'site')) && !T(G(pr, 'default_site'))) {
      return answer(10, 'ASK', ask(I(S.QUESTIONS, 'site'), 'site', pct('%s profile set %s', [CMD, args.slice(1).map(arg).join(' ')])));
    }
    const [p, changed] = S.apply_set(kv);
    return answer(0, 'OK', work(pct('Профиль площадки записан (%s): %s. Если сюда привёл вопрос человеку — повтори '
      + 'прежнюю команду.', [show(p), changed.join('; ')])));
  }
  if (!T(pr)) return answer(0, 'OK', work(pct('Профиля площадки нет (%s). Его спросит первая же команда event.', [show(put)])));
  const lines = [pct('Профиль площадки: %s (%s).', [show(put), I(S.WHOSE_TEXT, whose)])];
  for (const [name, s] of C.pitems(ili(G(pr, 'sites'), new Map()))) {
    lines.push(pct('Площадка «%s»: пояс %s; сутки с %s; смены %s; %s; часы выгрузок: %s.', [
      name, ili(G(s, 'time_zone'), 'НЕ ЗАДАН'), ili(G(s, 'day_start'), 'НЕ ЗАДАНО'),
      pjoin(', ', ili(G(s, 'shifts'), [])) || 'не заданы', g(S.NIGHT_TEXT, ili(G(s, 'night_shift'), 'start')),
      C.pitems(ili(G(s, 'source_clocks'), new Map())).map((kv2) => pct('%s — %s', kv2)).join(', ') || 'не объявлены']));
  }
  return answer(0, 'OK', say(lines.join('\n')));
}

function cmd_event(args) {
  const [kv] = parse_kv(args);
  const command = komanda('event', args);
  // Угроза людям — первый вопрос, до площадки и пояса (экзамен слабой моделью 05.12).
  const said = need(kv, 'safety', logic.SAFETY_QUESTION, command);
  const [, rules] = site_and_rules(kv, command);
  const tz = I(rules, 'tz');
  const now = S.now_local(kv, tz);
  const raw_asset = need(kv, 'asset', 'Какой станок встал? Назовите инвентарный номер.', command);
  const started = need(kv, 'started', 'Когда станок встал? Дата и время, например: 04.12.2026 18:40.', command);
  const symptom = need(kv, 'symptom', 'Что видно и слышно у станка — словами наладчика? Коды ошибок на пульте, если есть.',
    command);
  const [s, had_zone] = parse_ts(started, tz);
  if (s === null) {
    throw new Refusal(10, 'ASK', ask(pct('Не понял время «%s». Когда станок встал? Например, 04.12.2026 18:40.', [started]),
      'started', command));
  }
  if (s > now.add(minut(5))) {
    throw new Refusal(10, 'ASK', ask(pct('Время %s ещё не наступило. Когда станок встал на самом деле?', [fmt_ts(s.astimezone(tz))]),
      'started', command));
  }
  let e = null;
  if (T(G(kv, 'ended'))) {
    [e] = parse_ts(kv.get('ended'), tz);
    if (e === null || e < s) {
      throw new Refusal(10, 'ASK', ask(pct('Время пуска «%s» не читается или раньше остановки. Когда станок снова '
        + 'заработал?', [kv.get('ended')]), 'ended', command));
    }
  }
  const src = S.find_sources(kv);
  const [asset, how] = logic.asset_match(raw_asset, src.assets);
  const [flagged, reason] = logic.safety_from_words(symptom, ili(G(kv, 'codes'), ''), said);
  const s_loc = s.astimezone(tz);
  // имя разбора идёт в путь и в следующую команду — только безопасные знаки (проверка Fable 05.12)
  const kase = pct('%s-%s', [safe_name(asset), s_loc.strftime('%Y%m%d-%H%M')]);
  const folder = case_dir(kase, true);
  const event = M([
    ['case', kase], ['site', I(rules, 'site')], ['asset_id', asset], ['asset_id_verbatim', raw_asset], ['asset_note', how],
    ['started_at', s_loc.isoformat()], ['time_note', had_zone ? null : pct('время прочитано как местное время '
      + 'площадки (%s)', [I(rules, 'tzname')])],
    ['ended_at', e ? e.astimezone(tz).isoformat() : null],
    ['duration_minutes', e ? minutes(s, e) : null], ['symptom', symptom], ['codes', ili(G(kv, 'codes'), '')],
    ['reason_code', ili(G(kv, 'reason_code'), '')], ['production_wo', ili(G(kv, 'wo'), '')],
    ['ppr_interval', ili(G(kv, 'ppr'), '')], ['safety_answer', said], ['safety', [flagged, reason]],
    ['written_at', now.isoformat()]]);
  write_json(ospath.join(folder, 'событие.json'), event);
  for (const stale of ['проверка.json']) {
    const p = ospath.join(folder, stale);
    if (ospath.exists(p)) os_(() => fs.unlinkSync(p), p);
  }
  const line2 = flagged ? pct('Безопасность: угроза есть — %s. Работы только по наряду-допуску, после снятия энергии и '
    + 'вывешивания бирок.', [reason]) : pct('Безопасность: %s.', [reason]);
  const notes = [event.get('time_note'), how ? pct('станок: %s', [how]) : null].filter((x) => T(x));
  return answer(0, 'OK', say(pct('%s\n%s', [logic.SAFETY_LINE, line2]), work(pct(
    'Разбор заведён: %s (папка %s).%s Следующая команда: %s history %s', [kase, show(folder),
      notes.length ? pct(' Заметь: %s.', [notes.join('; ')]) : '', CMD, kase]))));
}

function cmd_history(args) {
  const [kv, pos] = parse_kv(args);
  const folder = case_dir(pos.length ? pos[0] : null);
  const event = read_json(ospath.join(folder, 'событие.json'));
  const command = komanda('history', args);
  const kv2 = new Map(kv);
  kv2.set('site', I(event, 'site'));
  const [pr, rules] = site_and_rules(kv2, command);
  const now = S.now_local(kv, I(rules, 'tz'));
  if (T(G(kv, 'ppr'))) {
    event.set('ppr_interval', kv.get('ppr'));
    write_json(ospath.join(folder, 'событие.json'), event);
  }
  const src = S.find_sources(kv);
  const [h, F] = logic.history(event, src, rules, pr, now);
  let [flagged, reason] = C.para(I(event, 'safety'));
  const newly = T(h.get('safety_extra')) && !T(flagged);
  if (T(h.get('safety_extra'))) {
    flagged = true;
    reason = (T(I(I(event, 'safety'), 0)) ? [reason] : []).concat(h.get('safety_extra')).join('; ');
  }
  h.set('safety', [flagged, reason]);
  h.set('figure_values', [...F.values()].sort(C.cmpPy));
  const head = logic.header(event, h, F, [flagged, reason]);
  h.set('header', head);
  const p = ospath.join(folder, 'разбор.md');
  let mine = logic.SKELETON;
  if (ospath.exists(p)) {
    const [, old] = logic.split(C.chitat_tekst(p));
    if (str.strip(old)) mine = str.lstrip(old, '\n');
  }
  write_text(p, head + '\n' + mine);
  write_json(ospath.join(folder, 'история.json'), h);
  F.write(ospath.join(folder, 'числа.csv'));
  const pp = ospath.join(folder, 'проверка.json');
  if (ospath.exists(pp)) os_(() => fs.unlinkSync(pp), pp);
  const cit = h.get('citable').join(', ') || 'нет — каждая причина будет «догадкой»';
  const tpl = h.get('templates_shown').map((t) => pct('«%s» (%s)', [t.get('text'), pjoin(', ', t.get('tickets'))])).join('; ') || 'нет';
  const todo = work(pct(
    'Разбор начат: %s. Выше метки — часть программы, её не правь. Ниже метки допиши:\n'
    + '1) «## Причины»: каждая причина — заголовок «### Причина N: название — уверенность: высокая, средняя или '
    + 'низкая» и четыре строки ровно в таком порядке: **Доводы за:**, **Доводы против:**, **Первая проверка:**, '
    + '**Ожидаемый ремонт:**. Первая проверка — самая дешёвая и быстрая, которая отличит эту причину от следующей.\n'
    + '2) Ссылайся только на эти заявки: %s. Шаблоны не цитируй: %s. Нет номера заявки — напиши «догадка».\n'
    + '3) «## Предложение по ППР — черновик для планировщика»: что поменять в интервале или в работах ППР для '
    + 'этого узла.%s\n'
    + 'Числа — только из таблицы чисел разбора. Потом: %s check %s', [show(p), cit, tpl, T(G(event, 'ppr_interval')) ? ''
      : pct(' Интервала не знаем — первой строкой раздела вопрос дословно: «%s»', [logic.ppr_question(I(event, 'asset_id'))]),
    CMD, I(event, 'case')]));
  if (newly) {
    return answer(0, 'OK', say(pct('%s\nБезопасность: угроза есть — %s. Работы только по наряду-допуску, после снятия '
      + 'энергии и вывешивания бирок.', [logic.SAFETY_LINE, reason]), todo));
  }
  return answer(0, 'OK', todo);
}

function load_case(kase) {
  const folder = case_dir(kase);
  const hp = ospath.join(folder, 'история.json');
  if (!ospath.exists(hp)) throw new Refusal(10, 'NOHISTORY', work(pct('Истории ещё нет: сначала %s history %s.', [CMD, kase])));
  const p = ospath.join(folder, 'разбор.md');
  const text = C.chitat_tekst(p);
  return [folder, read_json(ospath.join(folder, 'событие.json')), read_json(hp), p, text];
}

function verify(event, h, p, text) {
  const [head, mine] = logic.split(text);
  const [want] = logic.split(I(h, 'header'));
  const stroki = (t) => t.split('\n').map((x) => str.rstrip(x));
  if (head === null || !C.ravno(stroki(head), stroki(want))) {
    throw new Refusal(10, 'HEADER', work(pct('Часть программы в %s изменена или потеряна (строка безопасности и запросы '
      + 'истории — первыми, как их написала программа). Запусти %s history %s — твоя '
      + 'часть ниже метки сохранится.', [show(p), CMD, I(event, 'case')])));
  }
  return logic.check_part(mine, h, event);
}

Object.assign(E, { case_dir, site_and_rules, need, minutes, cmd_profile, cmd_event, cmd_history, load_case, verify });

function cmd_check(args) {
  const [, pos] = parse_kv(args);
  const [folder, event, h, p, text] = load_case(pos.length ? pos[0] : null);
  const [cands, errs] = verify(event, h, p, text);
  if (errs.length) {
    return answer(10, 'CHECK', work(pct('Разбор %s не прошёл проверку:\n%s\nИсправь свою часть и повтори %s check %s. '
      + 'Не больше трёх попыток; потом покажи этот список человеку.', [show(p), errs.map((x) => '- ' + x).join('\n'), CMD,
      I(event, 'case')])));
  }
  write_json(ospath.join(folder, 'проверка.json'), M([['digest', logic.digest(text)], ['candidates', cands.length]]));
  return answer(0, 'OK', work(pct('Разбор %s прошёл проверку (причин: %d). Следующая команда: %s record %s', [
    show(p), cands.length, CMD, I(event, 'case')])));
}

function cmd_record(args) {
  const [kv, pos] = parse_kv(args);
  const [folder, event, h, p, text] = load_case(pos.length ? pos[0] : null);
  const command = komanda('record', args);
  const ok = ospath.join(folder, 'проверка.json');
  if (!ospath.exists(ok) || !C.ravno(G(read_json(ok), 'digest'), logic.digest(text))) {
    throw new Refusal(10, 'NOCHECK', work(pct('Разбор не проверен или изменён после проверки: сначала %s check %s.', [
      CMD, I(event, 'case')])));
  }
  const tech = ili(G(kv, 'technician'), 'pending');
  if (!E.TECH_WORDS.has(tech)) {
    throw new Refusal(11, 'USAGE', work('technician — pending (ждём наладчика), confirmed (наладчик подтвердил) или '
      + 'skipped (в отчёт без наладчика).'));
  }
  kv.set('technician', tech);
  if (tech === 'confirmed') need(kv, 'cause', 'Что подтвердил наладчик у станка? Причина его словами.', command);
  const kv2 = new Map(kv);
  kv2.set('site', I(event, 'site'));
  const [, rules] = site_and_rules(kv2, command);
  const tz = I(rules, 'tz');
  const now = S.now_local(kv, tz);
  if (T(G(kv, 'ended'))) {
    const s = parse_dt(I(event, 'started_at'));
    const [e] = parse_ts(kv.get('ended'), tz);
    if (e === null || e < s || e > now.add(minut(5))) {
      throw new Refusal(10, 'ASK', ask(pct('Время пуска «%s» не читается, раньше остановки или ещё не наступило. Когда '
        + 'станок снова заработал?', [kv.get('ended')]), 'ended', command));
    }
    event.set('ended_at', e.astimezone(tz).isoformat());
    event.set('duration_minutes', minutes(s, e));
    write_json(ospath.join(folder, 'событие.json'), event);
  }
  const [cands, errs] = verify(event, h, p, text);
  if (errs.length) throw new Refusal(10, 'CHECK', work(pct('Разбор не проходит проверку: %s check %s.', [CMD, I(event, 'case')])));
  const rec = logic.build_record(I(event, 'case'), event, h, cands, kv, rules);
  const bad = logic.validate_record(rec);
  if (bad.length) {
    throw new Refusal(14, 'SELFCHECK', say(pct('Запись простоя не прошла проверку формы и не записана: %s. Покажите это тому, кто '
      + 'ведёт модуль.', [bad.join('; ')])));
  }
  const out_dir = ensure(records_dir());
  const name = pct('%s.json', [I(event, 'case')]);
  const other = logic.same_stoppage(rec, out_dir, name, rules);
  let replaced = null, threat_note = null;
  if (other) {
    const words = str.strip(ili(G(kv, 'supersede'), ''));
    // угроза прежней записи не пропадает молча: новый разбор без угрозы заменяет её только по прямому слову
    const threat = T(rec.get('safety_flagged')) ? null : logic.stoppage_threat(rec, out_dir, other, rules);
    let question = pct('В папке записей поломок уже есть запись этого станка в ту же смену тех же суток: %s. Утренний '
      + 'отчёт считает это одной остановкой. Это та же остановка и новый разбор заменяет прежний? Прежняя '
      + 'запись останется в папке с пометкой «заменено» и в отчёт не пойдёт. ', [other]);
    if (T(threat)) {
      question += pct('В прежней записи отмечена угроза людям: %s. В новом разборе угрозы нет. Если остановка та же, '
        + 'скажите про эту угрозу: «та же, угроза снята» или «та же, угроза остаётся». Если остановки '
        + 'разные — «разные».', [threat]);
    } else question += 'Ответьте «та же, заменить» или «разные».';
    if (!words) throw new Refusal(10, 'DOUBLE', ask(question, 'supersede', command));
    const verdict = logic.supersede_answer(words, threat);
    if (verdict === 'different') {
      throw new Refusal(10, 'DOUBLE', say(pct(
        'Не заменяю: «%s» — не «та же, заменить». Запись не сделана: две действующие записи одной остановки (тот же '
        + 'станок, та же смена тех же суток) утренний отчёт свёл бы в одну строку и потерял бы одну причину. '
        + 'Прежняя запись — %s.', [words, other])));
    }
    if (verdict === null) throw new Refusal(10, 'DOUBLE', ask(pct('«%s» — не ответ на этот вопрос. %s', [words, question]), 'supersede', command));
    if (verdict === 'threat_stays') {
      rec.set('safety_flagged', true);
      rec.set('safety_reason', pct('угроза из прежнего разбора остаётся (со слов человека «%s»): %s', [words, threat]));
      threat_note = pct('Угроза из прежнего разбора перенесена в новую запись: %s.', [threat]);
    } else if (verdict === 'threat_cleared') {
      rec.set('safety_reason', pct('%s; угроза прежнего разбора (%s) снята — со слов человека: «%s»', [rec.get('safety_reason'), threat, words]));
      threat_note = pct('Угроза прежнего разбора записана снятой с ваших слов: «%s».', [words]);
    }
    replaced = logic.supersede(rec, out_dir, other, rules);
  }
  const src = S.find_sources(kv);
  let [row, pair] = logic.mes_pair(rec, src, rules, now);
  if (row !== null && !T(rec.get('reason_code')) && T(G(row, 'reason'))) {
    rec.set('reason_code', I(row, 'reason'));      // код причины предприятия как есть — из той же остановки в MES
    pair += pct(' Код причины — %s, из этой строки MES.', [I(row, 'reason')]);
  }
  const out = ospath.join(out_dir, name);
  write_json(out, rec);
  const V = require(path.join(__dirname, 'bdlib', 'vid.cjs'));
  const dok = V.slovami(...V.vypustit(V.razbor(event, h, text, rec), pct('Разбор %s', [I(event, 'case')])), 'Разбор поломки');
  let cause;
  if (tech === 'confirmed') cause = pct('%s — подтвердил наладчик', [V.prichina_slovami(rec.get('leading_cause'))]);
  else {
    cause = pct(g(M([['pending', '«%s» — предположение, наладчик ещё не смотрел'],
      ['skipped', '«%s» — предположение, в отчёт без наладчика']]), tech, '«%s»'), [rec.get('leading_cause')]);
  }
  const mins = rec.get('duration_minutes') !== null ? pct('простой %s мин', [rec.get('duration_minutes')])
    : 'станок стоит, минуты простоя не считаем, пока он не заработает (это не ноль)';
  let text_h = pct('Простой записан для утреннего отчёта цеха. Причина: %s. %s. %s Разбор и запись — черновик: в ТОиР, MES '
    + 'и 1С ничего не записано.', [cause, V.zaglavnaya(mins), pair.endsWith('.') ? pair : pair + '.']);
  if (replaced) text_h += pct(' Прежний разбор этой остановки (%s) помечен «заменено» и в отчёт не пойдёт.', [replaced]);
  if (threat_note) text_h = threat_note + ' ' + text_h;
  text_h += pct(' %s.', [dok]);
  // Строки безопасности — первыми и в этом тексте (экзамен 6.1 07.12). Берутся из шапки разбора: verify выше
  // сверил её с частью программы.
  const head = str.strip(logic.split(text)[0].split('\n\n')[0]);
  text_h = head + '\n\n' + text_h;
  const then = work(pct('Затем покажи человеку разбор целиком (%s).%s', [show(p), tech === 'pending' ? pct(
    ' Цепочка ждёт наладчика у станка. Скажет человек, что подтвердилось, — запиши его слова в '
    + '.backlog/vvod/cause.txt и запусти %s record %s technician=confirmed cause=@cause. Скажет «в отчёт как есть» '
    + '— %s record %s technician=skipped. Станок заработал — добавь ended=@ended (время пуска словами человека).', [
      CMD, I(event, 'case'), CMD, I(event, 'case')]) : ' Больше ничего не делай.']));
  return answer(0, 'OK', say(text_h, then));
}

const RX_DEN = re.compile('^\\d{4}-\\d{2}-\\d{2}$');

function cmd_fleet(args) {
  const [kv] = parse_kv(args);
  const command = komanda('fleet', args);
  const [pr, rules] = site_and_rules(kv, command);
  const now = S.now_local(kv, I(rules, 'tz'));
  const src = S.find_sources(kv);
  if (!src.maintenance.length) {
    throw new Refusal(10, 'NOHISTORY', say(pct(
      'Рейтинг худшего оборудования не построить: выгрузки ремонтов нет (%s). Журнал простоев описывает '
      + 'остановки, а не станки: он не видит поломок, пойманных до остановки. Нужна выгрузка заявок на ремонт из '
      + 'ТОиР: заявка, инвентарный номер, вид, открыта, закрыта, причина, что сделано.', [src.origin])));
  }
  for (const k of ['from', 'to']) {
    if (T(G(kv, k)) && !RX_DEN.match(kv.get(k))) throw new Refusal(11, 'USAGE', work(pct('%s= — дата ГГГГ-ММ-ДД.', [k])));
  }
  const [m, F] = logic.fleet(src, rules, pr, now, G(kv, 'from'), G(kv, 'to'));
  if (!m.get('rows').size) {
    throw new Refusal(10, 'EMPTY', say(pct('В окне %s событий нет — рейтинг пуст. Это не значит, что станки надёжны.', [m.get('period')])));
  }
  const folder = ensure(ospath.join(data_dir(), 'худшее'));
  const page = ospath.join(folder, 'рейтинг.md');
  write_text(page, logic.fleet_page(m, F));
  write_json(ospath.join(folder, 'рейтинг.json'), m);
  F.write(ospath.join(folder, 'числа.csv'));
  const rows = m.get('rows');
  const tops = m.get('by_events').filter((a) => C.ravno(rows.get(a).get('rank_events'), 1));
  const mtops = m.get('by_minutes').filter((a) => C.ravno(rows.get(a).get('rank_minutes'), 1));
  const parts = [pct('Худшее оборудование за %s.', [m.get('period')])];
  if (m.get('uncoded_share') !== null && m.get('uncoded_share') >= 0.2) {
    parts.push(pct('Причина не записана или «прочее» у %s %% событий — рейтинг по причинам ненадёжен.', [
      fmt_num(C.kakChislo(m.get('uncoded_share')) * 100, 1)]));
  }
  parts.push(pct('По минутам первым — %s; по частоте — %s (событий: %d).', [
    mtops.length ? pct('%s (%s мин)', [mtops.join(', '), fmt_num(rows.get(mtops[0]).get('minutes'), 1)])
      : 'никто: доверенных минут нет', tops.join(', '), rows.get(tops[0]).get('events')]));
  if (m.get('ongoing').length) parts.push(pct('Стоит сейчас, вне минут: %s.', [m.get('ongoing').join(', ')]));
  if (m.get('no_history').length) parts.push(pct('Без истории ремонтов: %s — это не значит, что надёжны.', [pjoin(', ', m.get('no_history'))]));
  const V = require(path.join(__dirname, 'bdlib', 'vid.cjs'));
  parts.push(V.slovami(...V.vypustit(V.reyting(m, F), pct('Худшее оборудование %s', [m.get('to')])), 'Рейтинг с таблицами') + '.');
  return answer(0, 'OK', say(parts.join(' '), work(pct('Покажи человеку таблицы из %s как есть; своих чисел не '
    + 'добавляй.', [show(page)]))));
}

function cmd_demo() {
  const uchebnoe = require(path.join(__dirname, 'bdlib', 'uchebnoe.cjs'));
  const own = ospath.join(data_dir(), 'выгрузки');
  if (ospath.isdir(own) && os_(() => fs.readdirSync(own), own).length) {
    throw new Refusal(10, 'DEMO', say(pct('В папке выгрузок поломки уже есть файлы (%s) — учебное предприятие кладётся '
      + 'только в пустую папку, чтобы не смешать его с вашими данными.', [show(own)])));
  }
  const [put] = S.profile_where();
  const ex = uchebnoe.write(data_dir(), ospath.exists(put) ? null : put);
  const ev = uchebnoe.EVENT;
  return answer(0, 'OK', work(pct(
    'Учебное предприятие положено: выгрузки — %s, профиль площадки — %s. Учебный прогон: запиши в .backlog/vvod/ '
    + 'started.txt «%s», symptom.txt «%s» и ответ человека на вопрос о безопасности в safety.txt, затем %s event '
    + 'asset=%s started=@started symptom=@symptom safety=@safety now=%s', [
      show(ex), show(put), ev.get('started'), ev.get('symptom'), CMD, ev.get('asset'), uchebnoe.NOW])));
}

E.COMMANDS = M([['event', cmd_event], ['history', cmd_history], ['check', cmd_check], ['record', cmd_record],
  ['fleet', cmd_fleet], ['profile', cmd_profile], ['demo', cmd_demo]]);

/** str(e) Python для сбоя: ошибка ОС — «[Errno N] …: 'путь'», ошибка образца Python — её текст. */
function strOshibki(e) {
  if (C.oshibkaOs(e)) return C.strOs(e);
  return e && e.message !== undefined ? String(e.message) : String(e);
}
function imyaOshibki(e) {
  if (e instanceof C.Z.Otkaz) return 'Otkaz';
  if (e instanceof PyError) return e.pyType;
  if (C.oshibkaOs(e)) return C.imyaOshibki(e);
  return (e && e.name) || 'Error';
}

function main(argv = null) {
  argv = argv === null ? process.argv.slice(2) : argv.slice();
  if (!argv.length || !E.COMMANDS.has(argv[0])) {
    return answer(11, 'USAGE', work(pct('Команды: %s. Описание — в начале breakdown.py и в README модуля.', [
      [...E.COMMANDS.keys()].join(', ')])));
  }
  try {
    return E.COMMANDS.get(argv[0])(argv.slice(1));
  } catch (e) {
    if (e instanceof Refusal) return answer(e.code, e.word, e.text);
    // сбой строкой, а не трассой в чат
    return answer(14, 'CRASH', say(pct('Программа разбора поломки остановилась на сбое (%s: %s). Ничего не записано. '
      + 'Покажите это сообщение тому, кто ведёт модуль.', [imyaOshibki(e), strOshibki(e)])));
  }
}

Object.assign(E, { cmd_check, cmd_record, cmd_fleet, cmd_demo, strOshibki, imyaOshibki, main });

if (require.main === module) {
  main();
  process.exitCode = 0;  // итог — в строке BD; так run.cjs не прячет ответ за кодом выхода
}
