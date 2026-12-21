'use strict';
// Утренний отчёт цеха — программа модуля shop-floor на JS, перенос shop.py (эталон — он, рядом). Node 18+, CommonJS,
// без пакетов; в сеть не ходит, в 1С и MES ничего не пишет. Команды, коды ответа и тексты — те же, что у shop.py
// (описание — в его шапке и в README модуля).
//
// Запуск в GM Copilot: {{node}} "{{tools}}/run.cjs" shop-floor tools/shop.cjs <команда> …
// Ответ — строка `SF <код> <слово> <файл>`, подробности — в .shop-floor/otvet.md. Короткое имя в текстах ответа —
// shop.py <команда>, как в навыке.
//
// Чем отличается от Python: команда профиля предприятия в вопросе — profile.cjs через Node (run.cjs в пакете);
// текст сбоя (код 14) — «тип: текст» ошибки JS, когда сбой — не ошибка Python-образца (у Python — его исключение).
const fs = require('fs');
const path = require('path');
const C = require(path.join(__dirname, 'shoplib', 'common.cjs'));
const checker = require(path.join(__dirname, 'shoplib', 'check.cjs'));
const dataset = require(path.join(__dirname, 'shoplib', 'dataset.cjs'));
const prof = require(path.join(__dirname, 'shoplib', 'profile.cjs'));
const recs = require(path.join(__dirname, 'shoplib', 'records.cjs'));
const compute = require(path.join(__dirname, 'shoplib', 'compute.cjs'));
const readers = require(path.join(__dirname, 'shoplib', 'readers.cjs'));
const render = require(path.join(__dirname, 'shoplib', 'render.cjs'));
const OF = require(path.join(__dirname, 'shoplib', 'oformlenie.cjs'));

const { PyError, str, ospath } = C._sovm;
const { Refusal, T, g, G, I, M, N, pct, strVse, srez, lovim, os_, answer, data_dir, fmt_day, fmt_num, parse_kv, path_in,
  read_json, say, show, work, write_json } = C;
const { Engine, read_figures, save_model } = compute;
const { ROLE_ROD, load_exports } = readers;

const E = module.exports;
E.VERSION = '0.1';
E.NEXT_DAY = 'повтори shop.py day';
const NEXT_DAY = E.NEXT_DAY;
const ili = (x, d) => (T(x) ? x : d);
const capitalize = (s) => str.upper(srez(s, 0, 1)) + str.lower(srez(s, 1));

const shop_file = (name) => path_in('цех', name);

function cmd_profile(args) {
  let pr = prof.load();
  const [kv, pos] = parse_kv(args);
  if (!pos.length && !kv.size) return answer(0, 'OK', say(prof.summary(pr)));
  if (pos[0] === 'set') {
    if (!kv.size) throw new Refusal(11, 'USAGE', work('profile set ключ=значение …: ключи — в README модуля.'));
    const redirect = prof.uses_enterprise(pr) ? prof.enterprise_redirect(args.slice(1)) : null;
    if (redirect) throw new Refusal(10, 'ENTERPRISE', work(redirect));
    let changed;
    [pr, changed] = prof.apply_set(pr, kv);
    const p = prof.save(pr);
    const done = pct('Профиль записан (%s): %s.', [show(p), changed.join('; ') || 'без изменений']);
    const q = prof.rate_name_question(pr, kv);
    if (q) return answer(10, 'ASK', done + '\n\n' + q);
    return answer(0, 'OK', work(pct('%s\nЕсли тебя сюда привёл вопрос человеку — %s.', [done, NEXT_DAY])));
  }
  if (pos[0] === 'approve') {
    const [nov, verdict] = prof.approve(pr, kv);
    if (verdict === 'no') {
      return answer(0, 'OK', work(pct('Человек ответил «нет»: приведение «%s» → «%s» не одобрено, ничего не '
        + 'записано. %s.', [I(kv, 'from'), I(kv, 'to'), capitalize(NEXT_DAY)])));
    }
    const p = prof.save(nov);
    return answer(0, 'OK', work(pct('Приведение «%s» → «%s» одобрено (%s), записано в %s. %s.', [
      I(kv, 'from'), I(kv, 'to'), I(kv, 'by'), show(p), capitalize(NEXT_DAY)])));
  }
  throw new Refusal(11, 'USAGE', work('profile | profile set ключ=значение … | profile approve from=… to=… answer=… by=…'));
}

function output_shift_hint(tables) {
  const out = T(tables) ? g(tables, 'output') : null;
  if (!out || !out.has('shift')) return null;
  const v = [...new Set(out.rows.filter((r) => C.valid_hm(g(r, 'shift'))).map((r) => C.norm_hm(r.get('shift'))))]
    .sort((a, b) => C.hm(a) - C.hm(b));
  return v.length ? v : null;
}

function has_files(folder) {
  return ospath.isdir(folder) && os_(() => fs.readdirSync(folder), folder).some((n) => !n.startsWith('.'));
}

/** Откуда выгрузки — exports=; своя папка выгрузок с файлами; набор данных компании. → [папка или null, набор или null]. */
function pick_source(kv) {
  if (T(G(kv, 'exports'))) {
    if (!ospath.isdir(kv.get('exports'))) throw new Refusal(12, 'ENV', say(pct('Папки с выгрузками нет: %s.', [show(kv.get('exports'))])));
    return [kv.get('exports'), null];
  }
  const own = ospath.join(data_dir(), 'выгрузки');
  if (has_files(own)) return [own, null];
  if (ospath.isfile(dataset.dataset_path())) return [null, dataset.dataset_path()];
  if (ospath.isdir(own)) return [own, null];
  throw new Refusal(12, 'ENV', say(pct('Выгрузок нет: ни набора данных компании, ни папки %s. Проще всего — собрать данные '
    + 'компании: тогда отчёт возьмёт выгрузки оттуда. Или положите в эту папку выгрузки 1С '
    + 'и MES (CSV или XLSX): план, выпуск по сменам, простои; по возможности — '
    + 'номенклатуру, заказы на производство, техпроцесс, оборудование, ремонты, акты о '
    + 'несоответствии и манифест выгрузок. Потом скажите мне.', [show(own)])));
}

function cmd_day(args) {
  const [kv] = parse_kv(args);
  const pr = prof.load();
  const [exports, ds] = pick_source(kv);
  const site = prof.site_name(pr, G(kv, 'site'));
  let tables = null, origin = null;
  if (ds && T(site)) {
    const [t, skipped, o] = dataset.load(ds, site);
    tables = [t, skipped];
    origin = o;
  }
  const hint = output_shift_hint(tables ? tables[0] : (exports ? load_exports(exports)[0] : null));
  const q = prof.missing_question(pr, site, NEXT_DAY, hint);
  if (q) return answer(10, 'ASK', q);
  const eng = new Engine(exports || ds, pr, site, { day: G(kv, 'day'), run_time: G(kv, 'run_time'),
    breakdowns: path_in('цех', 'поломки'), tables, origin });
  const model = eng.run();
  if (!checker.has_production(model)) {
    const d = fmt_day(model.get('freshness').get('production_day'));
    const plan = T(G(ili(G(model, 'today'), new Map()), 'planned_qty')) ? g(model.get('meta').get('files_used'), 'plan') : null;
    throw new Refusal(10, 'EMPTYDAY', say(pct('За сутки %s в выгрузках нет ни выпуска, ни простоев — отчёт о пустом дне не '
      + 'строю%s. Если сутки не те, назовите нужные; если выгрузки выпуска и '
      + 'простоев старые — выгрузите свежие и скажите мне.', [d, T(plan) ? pct('; план на эти сутки — из «%s»', [plan]) : ''])));
  }
  const failed = model.get('checks').get('failed');
  if (failed.length) {
    throw new Refusal(14, 'SELFCHECK', say(pct('Самопроверка счёта не прошла — отчёт не построен: %s. Это ошибка '
      + 'программы или выгрузок; покажите это сообщение тому, кто ведёт модуль.', [failed.slice(0, 5).join('; ')])));
  }
  save_model(model, shop_file('модель.json'));
  eng.F.write(shop_file('числа.csv'));
  write_json(shop_file('записи-прогона.json'), eng.records);
  return answer(0, 'OK', work(pct('Счёт готов: %s и %s (сутки %s; данные: %s). Числа сам не пересчитывай и не пиши. '
    + 'Следующая команда: shop.py render', [show(shop_file('модель.json')), show(shop_file('числа.csv')),
    fmt_day(model.get('freshness').get('production_day')), model.get('meta').get('origin')])));
}

E.MODEL_PARTS = ['meta', 'freshness', 'breakdowns', 'data_problems', 'exceptions', 'decisions', 'checks'];

/** Файл счёта испорчен: понятный отказ вместо сбоя (счёт переписывает day). */
function broken_state(p, why) {
  return new Refusal(10, 'STATE', work(pct('Счёт в папке данных цеха испорчен: %s %s — похоже, поверх него записан другой '
    + 'файл. Свои файлы в папку цеха не клади: там записи программы. Запусти shop.py '
    + 'day заново (с теми же сутками) — он перепишет счёт; потом shop.py render.', [show(p), why])));
}

function load_run() {
  const mp = shop_file('модель.json'), fp = shop_file('числа.csv');
  if (!(ospath.exists(mp) && ospath.exists(fp))) throw new Refusal(10, 'NORUN', work('Счёта ещё нет: сначала shop.py day.'));
  let model;
  try {
    model = read_json(mp);
  } catch (e) {
    if (lovim(e, ['OSError', 'ValueError'])) throw broken_state(mp, 'не читается');
    throw e;
  }
  if (!(model instanceof Map) || !E.MODEL_PARTS.every((k) => g(model, k) instanceof Map)
      || !(T(G(model.get('meta'), 'site')) && T(G(model.get('freshness'), 'production_day')))) {
    throw broken_state(mp, 'не похож на счёт программы');
  }
  let figs;
  try {
    figs = read_figures(fp);
  } catch (e) {
    if (lovim(e, ['OSError', 'ValueError', 'KeyError']) || (e instanceof PyError && e.pyType === 'csv.Error')) {
      throw broken_state(fp, 'не читается');
    }
    throw e;
  }
  if (!figs.size || ![...figs.values()].every((r) => r instanceof Map && r.has('value'))) {
    throw broken_state(fp, 'не похожа на таблицу чисел программы');
  }
  return [model, figs];
}

function page_path(model) {
  const safe = Array.from(strVse(model.get('meta').get('site'))).map((c) => (str.isalnum(c) || c === '-' || c === '_' ? c : '-')).join('');
  return shop_file(pct('%s-%s.html', [safe, model.get('freshness').get('production_day')]));
}

function cmd_render() {
  const [model, figs] = load_run();
  const html_text = new render.Page(model, figs).render();
  const errs = checker.check_page(html_text, figs, model);
  if (errs.length) {
    throw new Refusal(14, 'CHECK', say(pct('Страница отчёта не прошла собственную проверку — не записана: %s. Это ошибка '
      + 'программы; покажите сообщение тому, кто ведёт модуль.', [errs.slice(0, 5).join('; ')])));
  }
  const p = page_path(model);
  os_(() => fs.writeFileSync(p, html_text), p);
  return answer(0, 'OK', work('Страница отчёта собрана и прошла проверку. Следующая команда: shop.py store — она '
    + 'запишет записи дней и выпустит отчёт в папку «Документы», раздел «Цех».'));
}

function cmd_check(args) {
  const [model, figs] = load_run();
  const [, pos] = parse_kv(args);
  const p = pos.length ? pos[0] : page_path(model);
  if (!ospath.exists(p)) throw new Refusal(12, 'ENV', work(pct('Страницы %s нет: сначала shop.py render.', [show(p)])));
  const errs = checker.check_page(C.chitat_tekst(p), figs, model);
  if (errs.length) {
    return answer(10, 'CHECK', work(pct('Страница %s не прошла проверку:\n%s\nПравь текст, а не числа: число — только '
      + 'из таблицы чисел со своим data-fig. Не больше двух попыток; потом покажи '
      + 'этот список человеку.', [show(p), errs.map((e) => '- ' + e).join('\n')])));
  }
  return answer(0, 'OK', work(pct('Страница %s прошла проверку.', [show(p)])));
}

/** Строка безопасности сообщения — всегда, первой после заголовка. */
function safety_line(b) {
  const out = [];
  if (T(b.get('safety_flagged'))) {
    out.push(pct('есть угроза по записи поломки (%s) — смотрите первой', [b.get('safety_flagged').map((x) => pct('%s: %s', [
      G(x, 'asset'), ili(G(x, 'safety_reason'), 'причина не записана')])).join('; ')]));
  }
  if (T(b.get('blocked_safety_unknown'))) {
    out.push(pct('записи поломок без отметки о безопасности (%d) заблокированы — смотрите их первыми', [
      b.get('blocked_safety_unknown').length]));
  }
  if (T(b.get('rejected'))) out.push(pct('записи поломок не учтены (%d): в них не хватает данных — проверьте их', [b.get('rejected').length]));
  if (out.length) return pct('Безопасность: %s.', [out.join('; ')]);
  if (!T(b.get('records'))) return 'Безопасность: не оценивалась (записей поломок нет).';
  return 'Безопасность: в записях о поломках признаков угрозы нет.';
}

/** Проверенная страница → «Документы/Цех»: HTML как есть и PDF печатью браузера. → строка для человека. */
function vypustit_otchet(model, p) {
  const papka = OF.papka_dokumentov(process.cwd(), 'Цех');
  const imya = OF.imya_fayla(pct('Утро-цеха-%s-%s', [model.get('meta').get('site'), model.get('freshness').get('production_day')]));
  C.makedirs(papka);
  const ph = ospath.join(papka, imya + '.html');
  const t = C.chitat_tekst(p);
  os_(() => fs.writeFileSync(ph, t), ph);
  const gotovo = [['html', ph]], net = [];
  const beda = OF.pdf(ph, ospath.join(papka, imya + '.pdf'));
  (T(beda) ? net : gotovo).push(['pdf', T(beda) ? beda : imya + '.pdf']);
  return pct('Отчёт — в папке «Документы», раздел «Цех»: %s.', [OF.itog_vypuska(gotovo, net)]);
}

/** Сообщение человеку — числа из таблицы чисел, слова кода. ≤ 150 слов. */
function chat_text(model, figs, page, written, vypusk = '') {
  const v = (fid, scale = 1, digits = null) => {
    const x = G(g(figs, fid, new Map()), 'value');
    if (x === null || x === '' || x === 'не вычисляется') return null;
    return fmt_num(render_float(x) * scale, digits !== null ? digits : (scale !== 1 ? 1 : null));
  };
  const fr = model.get('freshness'), d = fr.get('production_day'), meta = model.get('meta');
  const parts = [pct('%s, сутки %s.', [meta.get('site'), fmt_day(d)])];
  parts.push(safety_line(model.get('breakdowns')));
  const head = [], stale = new Map();
  for (const [kind, ref] of fr.get('headline')) {
    if (['missing', 'untrusted', 'gap'].includes(kind)) {
      const x = I(I(figs, ref), 'value');
      head.push(str.lower(srez(x, 0, 1)) + srez(x, 1));
    } else if (kind === 'stale') {
      const s = fr.get('sources').find((x) => x.get('role') === ref);
      C.setdefault(stale, v('fresh.age.' + ref), []).push(g(ROLE_ROD, ref) || pct('«%s»', [s.get('name')]));
    } else if (kind === 'old') {
      head.push(pct('новейшие сутки в выгрузках — %s дн. назад', [v('fresh.days_old')]));
    }
  }
  for (const [age, k0] of stale) {
    const kakie = k0.length === 1 ? k0[0] : k0.slice(0, -1).join(', ') + ' и ' + k0[k0.length - 1];
    head.unshift(kakie.includes(' и ') ? pct('%s %s сформированы %s дн. назад', ['выгрузки', kakie, age])
      : pct('выгрузка %s сформирована %s дн. назад', [kakie, age]));
  }
  parts.push(pct('Свежесть: %s.', [head.length ? head.join('; ') : 'выгрузки свежие']));
  const t = ili(G(model, 'today'), new Map());
  if (T(t)) {
    const plan = [...t.get('planned_qty').keys()].map((u) => pct('%s %s', [v(pct('total.%s.planned.%s', [d, u])), u])).join(', ') || 'нет';
    const good = [...t.get('actual_qty').keys()].map((u) => pct('%s %s', [v(pct('total.%s.good.%s', [d, u])), u])).join(', ') || 'нет';
    parts.push(pct('Годные: %s%s%s.', [good, plan !== 'нет' ? ' при плане ' + plan : ', плана нет',
      T(t.get('output_provisional')) ? ' (предварительно)' : '']));
    const oee = v(pct('oee.%s.oee', [d]), 100);
    parts.push(pct('OEE площадки: %s.', [oee ? oee + ' %' : 'не посчитана — причины в отчёте']));
    if (G(t, 'events') === null) {
      parts.push(pct('Простои: не посчитаны — %s.', [!meta.get('files_used').has('downtime') ? 'выгрузки простоев нет'
        : 'выгрузка простоев не покрывает сутки']));
    } else {
      let down = v(pct('dt.open.%s', [d]));
      if (ili(v('dt.record_down'), '0') !== '0') {
        down = pct('по MES %s, по записи о поломке ещё %s — записи расходятся, уточните у мастера', [down, v('dt.record_down')]);
      }
      parts.push(pct('Простои: %s мин, событий %s, без причины — %s %% событий; стоят сейчас: %s.', [
        v(pct('dt.%s.minutes', [d])), v(pct('dt.%s.events', [d])), ili(v(pct('dt.%s.uncoded_share', [d]), 100), '—'), down]));
    }
  }
  const dec = [];
  for (const x of model.get('decisions').get('shown')) {
    const k = x.get('kind');
    if (k === 'export') dec.push('проверить задание выгрузки в 1С и MES');
    else if (k === 'machine') {
      let s = pct('%s%s: %s %% минут простоя за месяц', [x.get('asset'), T(G(x, 'down_since')) ? ' стоит с ' + x.get('down_since') : '',
        v('decision.machine.share', 100)]);
      if (T(G(x, 'has_cause'))) {
        const c = I(I(figs, 'cause.' + x.get('asset')), 'value');
        const vtor = srez(c, 1, 2);
        s += '; ' + (!(vtor && str.upper(vtor) === vtor && str.lower(vtor) !== vtor) ? str.lower(srez(c, 0, 1)) + srez(c, 1) : c);
      }
      if (!T(x.get('assessed')) && !T(x.get('safety'))) s += ', безопасность не оценивалась';
      if (T(x.get('precaution'))) s += '; предосторожность, не вывод: работы только по наряду-допуску';
      dec.push(s);
    } else if (k === 'quality_hold') {
      dec.push(pct('партия %s задержана по акту %s, заказчик %s', [x.get('lot'), x.get('ncr'), x.get('customer')]));
    } else if (k === 'late_orders') dec.push(pct('опаздывают заказы: %s', [v('decision.late.count')]));
  }
  if (dec.length) parts.push(pct('Решить на планёрке: %s.', [dec.map((s, i) => pct('%d) %s', [i + 1, s])).join('; ')]));
  const origin = ili(G(meta, 'origin'), '');
  if (origin && !origin.startsWith('выгрузки из папки')) parts.push(pct('Данные: %s.', [origin]));
  parts.push(vypusk || 'Отчёт собран.');
  return parts.join(' ');
}

// float(x) Python
const render_float = (x) => C.Z.pyFloat(strVse(x));

function cmd_store() {
  const [model, figs] = load_run();
  const p = page_path(model);
  if (!ospath.exists(p)) throw new Refusal(10, 'NOPAGE', work('Страницы отчёта нет: сначала shop.py render.'));
  const errs = checker.check_page(C.chitat_tekst(p), figs, model);
  if (errs.length) {
    throw new Refusal(10, 'CHECK', work(pct('Страница %s не проходит проверку — записи дней не пишу. Запусти shop.py '
      + 'check и исправь по списку.', [show(p)])));
  }
  const pending = shop_file('записи-прогона.json');
  if (!ospath.exists(pending)) throw new Refusal(10, 'NORUN', work('Записей прогона нет: сначала shop.py day.'));
  let day_records;
  try {
    day_records = read_json(pending);
  } catch (e) {
    if (lovim(e, ['OSError', 'ValueError'])) throw broken_state(pending, 'не читается');
    throw e;
  }
  if (!Array.isArray(day_records) || !day_records.every((r) => r instanceof Map)) throw broken_state(pending, 'не похож на записи прогона');
  const [written, bad, doubles, kept] = recs.store(day_records, path_in('цех', 'дни'));
  let text = chat_text(model, figs, p, written, vypustit_otchet(model, p));
  const sutki = (k) => fmt_day(k.slice(k.lastIndexOf('_') + 1));
  if (kept.length) {
    text += pct(' Записи суток %s не заменены: новые неполные, а прежние полнее — оставлены прежние.', [
      kept.map(([k]) => sutki(strVse(k))).join(', ')]);
  }
  if (bad.length) {   // отчёт человек получает всё равно; сбойная запись названа, а не молча пропущена
    text += pct(' Записи суток %s не записаны: они не прошли проверку формы — это сбой программы, покажите это '
      + 'сообщение тому, кто ведёт модуль.', [bad.map((b) => sutki(b.split(':')[0])).join(', ')]);
  }
  if (doubles.length) {
    text += pct(' Внимание: в папке записей дней два файла за одни и те же сутки площадки (%s) — ни один не берётся, '
      + 'пока лишний не убран.', [doubles.map((x) => pct('%s: %s и %s', x)).join('; ')]);
  }
  let then = 'Больше ничего не делай. В мессенджеры и почту сам не отправляй: если человек попросит, дай ему этот текст.\n';
  if (bad.length) then += pct('Для того, кто ведёт модуль (человеку не пересказывай): %s\n', [bad.slice(0, 3).join('; ')]);
  return answer(0, 'OK', say(text, then));
}

function cmd_demo() {
  const uchebnoe = require(path.join(__dirname, 'shoplib', 'uchebnoe.cjs'));
  if (ospath.exists(prof.profile_path())) {
    throw new Refusal(10, 'DEMO', say(pct('В папке данных цеха уже есть профиль (%s) — учебное предприятие кладётся '
      + 'только в пустую рабочую папку, чтобы не смешать его с вашими данными.', [show(prof.profile_path())])));
  }
  const [ex] = uchebnoe.write(data_dir(), path_in('цех', 'поломки'), prof.profile_path());
  return answer(0, 'OK', work(pct('Учебное предприятие положено: выгрузки — %s, профиль — %s. Прогон учебный: '
    + 'shop.py day run_time=%s', [show(ex), show(prof.profile_path()), uchebnoe.RUN_TIME])));
}

E.COMMANDS = M([['profile', cmd_profile], ['day', cmd_day], ['render', cmd_render], ['check', cmd_check], ['store', cmd_store],
  ['demo', cmd_demo]]);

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
    return answer(11, 'USAGE', work(pct('Команды: %s. Описание — в начале shop.py и в README модуля.', [
      [...E.COMMANDS.keys()].join(', ')])));
  }
  try {
    return E.COMMANDS.get(argv[0])(argv.slice(1));
  } catch (e) {
    if (e instanceof Refusal) return answer(e.code, e.word, e.text);
    // сбой строкой, а не трассой в чат
    return answer(14, 'CRASH', say(pct('Программа отчёта цеха остановилась на сбое (%s: %s). Ничего не записано. '
      + 'Покажите это сообщение тому, кто ведёт модуль.', [imyaOshibki(e), strOshibki(e)])));
  }
}

Object.assign(E, { shop_file, cmd_profile, output_shift_hint, has_files, pick_source, cmd_day, broken_state, load_run, page_path,
  cmd_render, cmd_check, safety_line, vypustit_otchet, chat_text, cmd_store, cmd_demo, strOshibki, imyaOshibki, main });

if (require.main === module) {
  main();
  process.exitCode = 0;  // итог — в строке SF; так run.cjs не прячет ответ за кодом выхода
}
