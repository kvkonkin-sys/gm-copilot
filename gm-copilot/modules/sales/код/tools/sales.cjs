'use strict';
// Продажи — цепочка «запрос заказчика → КП» на JS, перенос sales.py (эталон — он, рядом). Node 18+, CommonJS, без
// пакетов; в сеть не ходит, писем не отправляет. Команды, коды ответа и тексты — те же, что у sales.py (описание —
// в его шапке и в README модуля).
//
// Запуск в GM Copilot: {{node}} "{{tools}}/run.cjs" sales tools/sales.cjs <команда> …
// Ответ — строка `SL <код> <слово> <файл>`, что делать дальше — в файле .sales/otvet.md.
//
// Чем отличается от Python: следующая команда — sales.cjs через Node (run.cjs в пакете, иначе прямо файлом), команда
// общего профиля предприятия — tools/profile.cjs через Node; текст сбоя (код 14) — «тип: текст» ошибки JS, когда сбой —
// не ошибка Python-образца (у Python — его исключение).
const fs = require('fs');
const path = require('path');

const ZDES = __dirname;
const C = require(path.join(ZDES, 'saleslib', 'common.cjs'));
const CO = require(path.join(ZDES, 'saleslib', 'costing.cjs'));
const DOC = require(path.join(ZDES, 'saleslib', 'documents.cjs'));
const ES = require(path.join(ZDES, 'saleslib', 'estimate.cjs'));
const IN = require(path.join(ZDES, 'saleslib', 'intake.cjs'));
const L = require(path.join(ZDES, 'saleslib', 'ladder.cjs'));
const RZ = require(path.join(ZDES, 'saleslib', 'razbor.cjs'));
const O = require(path.join(ZDES, 'saleslib', 'outward.cjs'));
const TB = require(path.join(ZDES, 'saleslib', 'tables.cjs'));
const VY = require(path.join(ZDES, 'saleslib', 'vybor.cjs'));
const VP = require(path.join(ZDES, 'saleslib', 'vypusk.cjs'));

const { PyError, PyFloat, pyPrint, pyStr, pyRepr, pyRound, json, re, str, dt, ospath } = C._sovm;
const { Stop, refuse, T, N, fl, g, G, I, D, pct, keys, pset, pdel, kopiya, sorted, srez } = C;

const M = module.exports;
M.C = C; M.CO = CO; M.DOC = DOC; M.E = ES; M.I = IN; M.L = L; M.RZ = RZ; M.O = O; M.TB = TB; M.VY = VY; M.VP = VP;
M.Stop = Stop; M.refuse = refuse;

M.VERSION = '0.1';
const MOD = 'sales';
const BASE = 'База-знаний-продукта';
const FALLBACK = '.sales';
const READ = [];
Object.assign(M, { MOD, BASE, FALLBACK, READ });
M.GATE_STEP = { 1: 4, 2: 5, 3: 8, 4: 11 };
M.YES = ['верно', 'отправил', 'отправила', 'отправили', 'выпускаю', 'выпускаем', 'берёмся', 'беремся', 'браться'];
M.NO = ['неверно', 'не берёмся', 'не беремся', 'не браться', 'не выпускаю', 'не выпускаем', 'не отправил',
  'не отправила', 'не отправили'];
M.RX_REF = re.compile(String.raw`^(?!.*\.\.)[^\W_][\w.-]{0,63}(?<!\.)$`);
M.GENERIC = ['продолжай', 'продолжи', 'продолжаем', 'давай', 'дальше', 'ок', 'ok', 'окей', 'го', 'поехали', 'настрой',
  'делай', 'хорошо', 'ладно', 'как считаешь', 'используй что есть', 'на твоё усмотрение', 'угу'];

const ospathSep = path.sep;

// ---------------------------------------------------------------- место, ввод, ответ

/** Папка данных мода imya — правило в sales.py. */
function papka_moda(kb, imya) {
  const v_baze = ospath.join(kb, '_Моды', imya), zapas = '.' + imya;
  if (ospath.isdir(v_baze)) return v_baze;
  if (ospath.isdir(zapas) && fs.readdirSync(zapas).some((n) => n !== 'otvet.md' && !n.endsWith('.tmp'))) return zapas;
  return ospath.isdir(kb) ? v_baze : zapas;
}

const data_dir = () => papka_moda(BASE, MOD);

function path_in(...parts) {
  const p = ospath.join(data_dir(), ...parts);
  makedirs(ospath.dirname(p));
  return p;
}

// os.makedirs(p, exist_ok=True): путь занят файлом — FileExistsError, как у Python
function makedirs(p) {
  if (ospath.isdir(p)) return;
  try {
    fs.mkdirSync(p, { recursive: true });
  } catch (e) {
    throw osErr(e, p);
  }
  if (!ospath.isdir(p)) throw osErr({ code: 'EEXIST', syscall: 'mkdir', message: 'EEXIST' }, p);
}

/** Ошибка fs → PyError с именем класса Python и str(), как у OSError. */
function osErr(e, put) {
  if (!e || typeof e.code !== 'string' || !e.syscall) return e;
  const o = new PyError(C.imyaOs(e), '');
  o.osError = true; o.code = e.code; o.filename = put;
  o.message = C.strOs(o);
  return o;
}

const inq = (ref, ...parts) => path_in('запросы', ref, ...parts);
const show = (p) => p.split(ospathSep).join('/');

/** launch ядра, если программу запустил run.cjs (он его грузит) — как sys.modules.get('launch') у Python. */
function _launch() {
  for (const k of Object.keys(require.cache)) {
    if (path.basename(k) === 'launch.cjs' && require.cache[k].exports && typeof require.cache[k].exports.node === 'function') {
      return require.cache[k].exports;
    }
  }
  return null;
}

/** Начало следующей команды: Node пакета (launch.node ядра), в исходниках — Node, что запустил программу. */
function _node() {
  const Ln = _launch();
  if (Ln) {
    const n = Ln.node();
    if (n) return n;
  }
  return '"' + process.execPath.split('\\').join('/') + '"';
}

/** Команда этой программы: в пакете — через run.cjs ядра, в исходниках — прямо файлом. */
function command() {
  const py = _node();
  const mod_dir = path.dirname(path.dirname(ZDES));
  const run = path.join(path.dirname(path.dirname(mod_dir)), 'backlog', 'tools', 'run.cjs');
  if (ospath.isfile(run)) return pct('%s "%s" %s tools/sales.cjs', [py, run.split('\\').join('/'), MOD]);
  return pct('%s "%s"', [py, path.resolve(__filename).split('\\').join('/')]);
}

const CMD = command();
M.CMD = CMD;

function answer(code, word, text) {
  makedirs(FALLBACK);
  const p = ospath.join(FALLBACK, 'otvet.md');
  fs.writeFileSync(p, str.rstrip(text) + '\n');
  if (code === 0) {
    for (const r of READ) {
      try {
        fs.unlinkSync(r);
      } catch (e) { /* как OSError у Python — молча */ }
    }
  }
  pyPrint(pct('SL %d %s %s', [code, word, show(p)]));
  return code;
}

const ask = (question, then = 'Жди ответа человека.') =>
  pct('СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением, без своих добавлений:\n«%s»\n\n%s\n', [question, then]);
const say = (text, then = 'Больше ничего не делай.') => pct('СКАЖИ ЧЕЛОВЕКУ дословно, одним сообщением:\n«%s»\n\n%s\n', [text, then]);
const work = (text) => pct('ТВОЯ РАБОТА: %s\n', [text]);

const RX_VVOD = re.compile('^@([A-Za-z][A-Za-z0-9_-]{0,39})$');

/** «@ключ» — текст файла .backlog/vvod/<ключ>.txt; иначе — как есть. */
function vvod(value) {
  const m = RX_VVOD.match(value || '');
  if (!m) return value;
  const p = ospath.join('.backlog', 'vvod', m.group(1) + '.txt');
  let b;
  try {
    b = fs.readFileSync(p);
  } catch (e) {
    throw refuse(pct('нет файла %s — запиши в него слова человека своим инструментом записи файла и повтори команду.', [show(p)]));
  }
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) b = b.subarray(3);
  let t;
  try {
    t = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(b);
  } catch (e) {
    throw refuse(pct('файл %s не в UTF-8 — запиши его заново своим инструментом записи файла.', [show(p)]));
  }
  READ.push(p);
  return str.strip(t);
}

const RX_KV = re.compile('^([a-z_]+)=(.*)$');

function kv(args) {
  const out = D([]), rest = [];
  for (const a of args) {
    const m = RX_KV.match(a);
    if (m) pset(out, m.group(1), vvod(m.group(2)));
    else rest.push(a);
  }
  return [out, rest];
}

/** Испорченная запись или настройка — понятный отказ, а не сбой 14. */
function spoiled(p) {
  const rec = ospath.normcase(ospath.abspath(p)).startsWith(ospath.normcase(ospath.abspath(
    ospath.join(data_dir(), 'запросы'))) + ospathSep);
  return new Stop(12, 'STATE', say(pct('%s испорчена — прочитать её нельзя: похоже, поверх неё записан другой файл. Ничего '
    + 'не записано; продолжу, когда испорченную запись уберут в сторону.', [rec ? 'Запись хода работы по запросу'
    : 'Запись настроек']), pct('Файл %s переименуй (допиши в конец имени «.испорчен», не удаляй) и выполни %s status — '
    + 'программа скажет, с какого шага продолжить. Свои файлы в папку %s не клади: там записи программы.', [show(p), CMD,
    show(data_dir())])));
}

M.FORM_NEED = ['ref', 'line_items', 'source_documents'];
M.KP_NEED = ['revisions'];
M.EST_NEED = ['approval', 'geometry_path'];
M.REG_NEED = ['open', 'closed'];

/** Текст UTF-8 строго (ошибка — UnicodeDecodeError Python); \r\n и \r → \n, как open() Python. */
function chitat(p) {
  const b = fs.readFileSync(p);
  let t;
  try {
    t = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(b);
  } catch (e) {
    throw new PyError('UnicodeDecodeError', "'utf-8' codec can't decode bytes");
  }
  return t.replace(/\r\n?/g, '\n');
}

/** JSON-запись программы. need — ключи, без которых это не она; default — и форма записи. */
function load(p, def = null, need = null) {
  if (!ospath.isfile(p)) return def;
  let d;
  try {
    d = json.loads(chitat(p), { floats: 'tag' });
  } catch (e) {
    if (e instanceof PyError || C.oshibkaOs(e)) throw spoiled(p);
    throw e;
  }
  if ((def !== null && !(C.isDict(def) ? C.isDict(d) : true))
      || (need !== null && (!C.isDict(d) || need.some((k) => !C.own(d, k))))) throw spoiled(p);
  return d;
}

/** Вход модели — не из папки записей программы. */
function not_records(p, what) {
  let r;
  try {
    r = ospath.normcase(ospath.realpath(p));
  } catch (e) {
    return;
  }
  const papki = [...new Set([data_dir(), FALLBACK])];
  for (const d of papki) {
    let k;
    try {
      k = ospath.normcase(ospath.realpath(d));
    } catch (e) {
      return;
    }
    if (r === k || r.startsWith(k + ospathSep)) {
      throw refuse(pct('%s «%s» лежит в папке записей программы (%s) — туда свои файлы не клади и оттуда вход не бери: '
        + 'там её записи. Положи файлы в отдельную папку рабочей папки и повтори команду с ней.', [what, p, show(d)]));
    }
  }
}

const save = (p, obj) => fs.writeFileSync(p, C.dump(obj));
const write_text = (p, text) => fs.writeFileSync(p, text);
const read_file = (p) => chitat(p);

// ---------------------------------------------------------------- настройки: общий профиль предприятия и свои файлы

M.RU_OFFSETS = { UTC: 0, 'Europe/Kaliningrad': 2, 'Europe/Moscow': 3, 'Europe/Volgograd': 3, 'Europe/Kirov': 3,
  'Europe/Simferopol': 3, 'Europe/Samara': 4, 'Europe/Saratov': 4, 'Europe/Ulyanovsk': 4, 'Europe/Astrakhan': 4,
  'Asia/Yekaterinburg': 5, 'Asia/Omsk': 6, 'Asia/Novosibirsk': 7, 'Asia/Barnaul': 7, 'Asia/Tomsk': 7,
  'Asia/Novokuznetsk': 7, 'Asia/Krasnoyarsk': 7, 'Asia/Irkutsk': 8, 'Asia/Chita': 9, 'Asia/Yakutsk': 9,
  'Asia/Vladivostok': 10, 'Asia/Magadan': 11, 'Asia/Sakhalin': 11, 'Asia/Srednekolymsk': 11, 'Asia/Kamchatka': 12,
  'Asia/Anadyr': 12 };
M.RATE_KINDS = ['labor', 'overhead', 'vat'];

const enterprise_path = () => ospath.join(papka_moda(BASE, 'enterprise'), 'profile.json');
const enterprise = () => load(enterprise_path(), {});

/** Команда записи в общий профиль предприятия, которая выполнится как есть: в пакете — тем же Node и run.cjs, что у
 *  этой программы (программа профиля — tools/profile.cjs); в исходниках — прямо файлом модуля; нет — None. */
function enterprise_command() {
  if (CMD.includes('run.cjs')) return CMD.split(pct(' %s tools/sales.cjs', [MOD])).join(' enterprise tools/profile.cjs');
  const direct = path.join(path.dirname(path.dirname(path.dirname(ZDES))), 'enterprise', 'код', 'tools', 'profile.cjs');
  if (ospath.isfile(direct)) return pct('%s "%s"', [_node(), direct.split('\\').join('/')]);
  return null;
}

M.NO_ENT_PROG = 'ответ пишется в общий профиль предприятия, а его программы рядом нет — скажи человеку, что ответ нужно '
  + 'записать в профиль предприятия, и остановись';

function _ent_site(ent) {
  const sites = G(ent, 'sites') || {};
  const name = G(ent, 'default_site') || (keys(sites).length === 1 ? keys(sites)[0] : null);
  return [name, (name !== null ? G(sites, name) : null) || {}];
}

/** Пояс IANA → «+05:00». */
function _offset(name) {
  let h = C.own(M.RU_OFFSETS, name) ? M.RU_OFFSETS[name] : null;
  if (h === null) {
    try {
      h = new dt.PyDateTime(2026, 1, 15, 12, 0, 0, 0, dt.ZoneInfo(name)).utcoffset().total_seconds() / 3600.0;
    } catch (e) {
      return null;
    }
  }
  const m = Math.trunc(pyRound(Math.abs(h) * 60));
  return pct('%s%02d:%02d', [h >= 0 ? '+' : '-', Math.floor(m / 60), m % 60]);
}

/** Возможности цеха — свой profile.json; название, площадка и пояс — из общего профиля. Нет ничего — None. */
function profile() {
  const own = load(path_in('profile.json'), null, []);
  const ent = enterprise();
  if (own === null && !T(ent)) return null;
  const pr = kopiya(own || {}, D([['_own', own !== null]]));
  if (!T(ent)) return pr;
  if (T(G(ent, 'company'))) pr.company = ent.company;
  const [site, s] = _ent_site(ent);
  if (T(site)) pset(pr, 'site', site);
  if (T(G(s, 'time_zone')) && _offset(s.time_zone)) pset(pr, 'zone', _offset(s.time_zone));
  return pr;
}

const capabilities = (prof) => (T(prof) && T(G(prof, '_own')) ? prof : null);

function caps_missing() {
  return pct('искал в общем профиле предприятия (%s) и в настройках продаж (их нет) — виды обработки, наибольший '
    + 'габарит, материалы и сроки цеха не заданы', [T(enterprise()) ? 'там их не хранят' : 'его нет']);
}

const site_missing = () => 'Площадка не названа ни в общем профиле предприятия, ни в настройках продаж — в форме пусто.';

function _rate_from_enterprise(r) {
  const out = kopiya(r);
  if (G(r, 'state') === 'expired' && C.date(G(r, 'date'))) {
    pset(out, 'valid_until', C.date(r.date).sub(new dt.PyTimedelta({ days: 1 })).isoformat());
  }
  return out;
}

/** Ставки и правило прибыли: из общего профиля, где они заданы; иначе — свой rates.json. */
function rates() {
  const own = load(path_in('rates.json'), {});
  const ent = enterprise();
  if (!T(ent)) return own;
  const out = kopiya(own);
  const er = G(ent, 'rates') || {};
  for (const k of M.RATE_KINDS) {
    if (G(G(er, k) || {}, 'value') !== null) pset(out, k, _rate_from_enterprise(er[k]));
  }
  const m = G(ent, 'margin') || {};
  if (T(G(m, 'kind')) || G(m, 'value') !== null) pset(out, 'margin', margin_rule(m, G(own, 'margin') || {}));
  return out;
}

M.KIND_WORDS = { markup: 'наценка на себестоимость', share: 'доля в цене' };
M.ASK_MARGIN = 'Цену не считаю: вид и процент прибыли берутся из одной записи, иначе одно число даёт другую цену. '
  + 'Спросите: «Какой процент прибыли и как он считается — наценка на себестоимость или доля в цене?»';
const kw = (k, d) => (typeof k === 'string' && C.own(M.KIND_WORDS, k) ? M.KIND_WORDS[k] : d);

/** Правило прибыли — вид и процент из одной записи (правило — в sales.py). */
function margin_rule(m, own_m) {
  const kind = G(m, 'kind'), value = G(m, 'value');
  const words = (k, v) => (v !== null ? pct('%s %s %%', [kw(k, 'вид не назван'), C.fmt(v)]) : (kw(k, null) || 'правила нет'));
  const extras = D(['by_customer', 'by_job_type'].map((k) => [k, G(own_m, k) || {}]));
  if (T(kind) && value !== null) {
    const rule = _rate_from_enterprise(D(keys(m).filter((k) => k !== 'value' && k !== 'unit').map((k) => [k, m[k]])));
    pset(rule, 'default', value);
    const same = C.ravno(G(own_m, 'kind'), kind);
    for (const k of keys(extras)) pset(rule, k, same ? extras[k] : {});
    if (C.values(extras).some((x) => T(x)) && !same) {
      pset(rule, 'conflict', pct('правило прибыли разное: в общем профиле предприятия — %s, а надбавки для отдельных '
        + 'заказчиков и видов работ в настройках продаж записаны под «%s». %s', [words(kind, value),
        kw(G(own_m, 'kind'), 'вид не назван'), M.ASK_MARGIN]));
    }
    return rule;
  }
  const own_whole = typeof G(own_m, 'kind') === 'string' && C.own(M.KIND_WORDS, own_m.kind) && G(own_m, 'default') !== null
    && (T(kind) ? own_m.kind === kind : C.ravno(C.num(own_m.default), C.num(value)));
  if (own_whole) return kopiya(own_m);
  const half = T(kind) ? pct('только вид (%s), без процента', [kw(kind, kind)])
    : pct('только процент (%s %%), без вида', [C.fmt(value)]);
  return D([['kind', null], ['conflict', pct('правило прибыли записано не целиком: в общем профиле предприятия — %s; в '
    + 'настройках продаж — %s. %s', [half, words(G(own_m, 'kind'), G(own_m, 'default')), M.ASK_MARGIN])]]);
}

/** Откуда настройки продаж — словами. */
function settings_note() {
  const ent = enterprise();
  if (!T(ent)) {
    return pct('Настройки продаж — из своих файлов (%s, %s): общего профиля предприятия нет.', [show(path_in('profile.json')),
      show(path_in('rates.json'))]);
  }
  const er = G(ent, 'rates') || {}, m = G(ent, 'margin') || {};
  const titles = { labor: 'ставка труда', overhead: 'накладные', vat: 'НДС' };
  const common_ = M.RATE_KINDS.filter((k) => G(G(er, k) || {}, 'value') !== null).map((k) => titles[k]);
  if (T(G(m, 'kind')) || G(m, 'value') !== null) common_.push('правило прибыли');
  const own = M.RATE_KINDS.map((k) => titles[k]).filter((t) => !common_.includes(t))
    .concat(common_.includes('правило прибыли') ? [] : ['правило прибыли']);
  return pct('Настройки продаж: из общего профиля предприятия (%s) — %s; из своих файлов (%s) — %s и возможности цеха.', [
    show(enterprise_path()), ['название, площадка, пояс'].concat(common_).join(', '), show(path_in('rates.json')),
    own.join(', ') || 'ничего из ставок']);
}

function zone() {
  let z = C.zone_of(G(profile() || {}, 'zone'));
  if (!z) {
    const [, s] = _ent_site(enterprise());
    z = T(G(s, 'time_zone')) ? C.zone_of(_offset(s.time_zone)) : null;
  }
  return z || C.now().tzinfo;
}

/** Сегодняшняя дата площадки — по её поясу. */
const segodnya = () => C.now().astimezone(zone()).date();

const ref_ok = (ref) => T(ref) && !!M.RX_REF.match(ref);

/** Имя человека из by= — фамилия и имя (или инициалы); иначе отказ с вопросом человеку. */
function kto(o, what = 'кто ответил') {
  const by = str.strip(g(o, 'by') || '');
  if (!by) throw refuse(pct('нет имени (%s): by=@kto. %s', [what, C.SPROSI_IMYA]));
  if (!C.imya(by)) {
    throw refuse(pct('«%s» — не имя человека (%s): нужны фамилия и имя или фамилия с инициалами; должность, «да» или '
      + '«продолжай» — не имя. %s', [by, what, C.SPROSI_IMYA]));
  }
  return by;
}

function form_of(ref) {
  if (!ref_ok(ref)) throw new Stop(11, 'USAGE', pct('КОМАНДА НЕ ПРОШЛА: нужен номер запроса (как в «new»). Открытые: %s status', [CMD]));
  const f = load(inq(ref, 'форма.json'), null, M.FORM_NEED);
  if (!T(f)) throw new Stop(12, 'NOREF', pct('КОМАНДА НЕ ПРОШЛА: запроса «%s» нет. Открытые запросы: %s status', [ref, CMD]));
  if (!C.ravno(f.ref, ref)) throw spoiled(inq(ref, 'форма.json'));
  return f;
}

function save_form(form) {
  save(inq(form.ref, 'форма.json'), form);
  const reg = load(path_in('открытые.json'), D([['open', {}], ['closed', {}]]), M.REG_NEED);
  const item = D([['customer', g(form, 'customer')], ['file', show(inq(form.ref, 'форма.json'))],
    ['paused_at_step', g(form, 'paused_at_step')], ['waiting_on', g(form, 'waiting_on')],
    ['bid_decision_state', g(form, 'bid_decision_state')], ['inquiry_state', g(form, 'inquiry_state')]]);
  if (T(g(form, 'closed'))) {
    pdel(I(reg, 'open'), form.ref);
    pset(I(reg, 'closed'), form.ref, kopiya(item, D([['closed', form.closed]])));
  } else pset(I(reg, 'open'), form.ref, item);
  save(path_in('открытые.json'), reg);
}

function inputs() {
  const meta = load(path_in('входы.json'), null, ['folder']);
  if (!T(meta) || !T(G(meta, 'folder'))) return [{}, meta];
  if (!ospath.isdir(meta.folder)) {
    throw new Stop(12, 'INPUTS', pct('КОМАНДА НЕ ПРОШЛА: папки выгрузок %s больше нет — %s inputs <папка>', [meta.folder, CMD]));
  }
  const [found] = TB.scan(meta.folder);
  disputed_stop(found, meta.folder);
  return [found, meta];
}

/** Спорное число в выгрузке — вопрос человеку. */
function disputed_stop(found, folder) {
  const q = TB.check_disputed(found);
  if (q) {
    throw new Stop(10, 'NUMBER', ask(q, pct('Когда человек ответит, исправь ячейку в выгрузке по его словам (или он исправит '
      + 'сам) и выполни %s inputs %s заново.', [CMD, show(folder)])));
  }
}

M.MANUAL_PRICES = 'цены-вручную.json';
M.CENTERS = 'рабочие-центры.json';

/** Входы калькуляции: выгрузки + цены со слов человека + рабочие центры, названные человеком. */
function calc_inputs() {
  let [found, meta] = inputs();
  found = kopiya(found);
  pset(found, 'centers', load(path_in(M.CENTERS), {}));
  const manual = I(load(path_in(M.MANUAL_PRICES), D([['rows', []]]), ['rows']), 'rows');
  if (T(manual)) {
    const rows = manual.map((r, i) => D([['материал', I(r, 'material')], ['документ', I(r, 'source')], ['номер', null],
      ['дата', I(r, 'date')], ['поставщик', G(r, 'supplier')], ['цена_без_ндс', I(r, 'value')], ['ед', I(r, 'unit')],
      ['от_кол_во', null], ['_row', i + 1], ['_file', M.MANUAL_PRICES], ['_manual', D([['by', I(r, 'by')], ['at', I(r, 'at')]])]]));
    const p = g(found, 'prices');
    pset(found, 'prices', D([['file', T(p) ? p.file : M.MANUAL_PRICES], ['header', T(p) ? p.header : []],
      ['rows', (T(p) ? p.rows : []).concat(rows)]]));
  }
  return [found, meta];
}

/** Выгрузки калькуляции с датой изменения файла (прокси: дата файла, не дата выгрузки). */
function table_dates(found) {
  const meta = load(path_in('входы.json'), null, ['folder']) || {};
  const out = [];
  for (const k of ['routing', 'actuals', 'norms', 'load']) {
    if (T(g(found, k)) && T(G(meta, 'folder'))) {
      const p = ospath.join(meta.folder, found[k].file);
      if (ospath.isfile(p)) {
        const d = dt.PyDateTime.fromtimestamp(fs.statSync(p).mtimeMs / 1000).date();
        out.push([TB.TITLES[k], found[k].file, d]);
      }
    }
  }
  return out;
}

/** Где искали историю закрытых заказов. */
function history_where(found, meta) {
  if (meta === null) return { history_none: 'выгрузки ещё не переданы, факт закрытых заказов не читался' };
  if (!T(G(meta, 'folder'))) return { history_none: 'выгрузок нет — так сказал человек' };
  const a = g(found, 'actuals');
  if (!T(a)) return { history_none: 'в переданных выгрузках нет таблицы факта закрытых заказов' };
  const ds = sorted(a.rows.map((r) => C.date(g(r, 'дата_закрытия'))).filter((d) => d));
  return { history: pct('факте закрытых заказов %s (строк %d%s)', [a.file, a.rows.length, ds.length
    ? pct(', закрыты %s–%s', [ds[0].strftime('%d.%m.%Y'), ds[ds.length - 1].strftime('%d.%m.%Y')]) : '']) };
}

function history(found) {
  const out = [];
  for (const r of g(g(found, 'actuals') || {}, 'rows', [])) {
    const d = C.date(g(r, 'дата_закрытия'));
    if (d) {
      const s = segodnya();
      out.push({ order: g(r, 'заказ'), part: g(r, 'деталь'), closed: d.strftime('%d.%m.%Y'),
        age_months: (s.year - d.year) * 12 + s.month - d.month });
    }
  }
  return out;
}

const now_iso = () => C.now().astimezone(zone()).isoformat('T', 'minutes');

// ---------------------------------------------------------------- ход: что дальше

const questions = (form) => sorted(g(form, 'missing_register', []).concat(g(form, 'ambiguous_register', [])), (q) => I(q, 'no'));
const quotable = (ln) => I(ln, 'line_bid_decision') === 'confirmed';

function set_wait(form, step, waiting) {
  form.step = step;
  form.paused_at_step = T(waiting) ? step : null;
  form.waiting_on = waiting;
}

function gate2_text(form, ln) {
  const v = I(form, 'constraint_violations').filter((x) => C.ravno(x.line_no, ln.line_no));
  const t = [pct('Позиция %d — %s %s.', [ln.line_no, g(ln, 'description') || '', g(ln, 'part_number') || '']),
    pct('Рекомендация программы: %s%s.', [I(ln, 'line_recommendation') === 'bid' ? 'браться' : 'не браться',
      T(I(form, 'recommendation_provisional')) ? ' (предварительно, вопросы заказчику открыты)' : ''])];
  for (const x of v) {
    t.push(pct('%s: запрошено %s, у нас %s%s.', [x.constraint, x.requested, x.capability, T(x.hard) ? ' — стоп' : ' — оговорка']));
  }
  for (const r of I(form, 'recommendation_reasoning')) {
    if (r.startsWith(pct('Позиция %d: аналоги', [ln.line_no])) || !r.startsWith('Позиция')) t.push(r);
  }
  for (const w of I(form, 'would_change_recommendation')) {
    if (C.ravno(w.line, ln.line_no) || w.line === 'все') {
      t.push(pct('Что изменит (%s): %s.', [typeof w.question === 'number' ? pct('вопрос %s', [w.question]) : w.question,
        w.becomes]));
    }
  }
  if (T(g(form, 'bid_decision_reset')) && T(g(ln, 'reset'))) t.push(pct('Прежнее решение сброшено: %s.', [form.bid_decision_reset]));
  t.push(pct('Берёмся за позицию %d? Ответьте «да» или «нет» и назовите себя — имя и фамилию.', [ln.line_no]));
  const out = [];
  for (let s of t) {
    s = rec_words(s);
    if (!out.includes(s)) out.push(s);
  }
  return out.join('\n');
}

M.REC_WORDS = { bid: 'браться', no_bid: 'не браться', partial: 'браться за часть позиций' };
const RX_REC = re.compile(String.raw`\b(no_bid|bid|partial)\b`);
const rec_words = (text) => RX_REC.sub((m) => M.REC_WORDS[m.group(1)], text);

M.FIX_KP = 'Внутреннее убери из блока КП (калькуляцию не трогай). Цены и суммы в КП — только как в калькуляции: '
  + 'верни их; другая цена — не правка файла, а новая редакция по слову человека (revise). Потом выполни %s check %s';

const zakryt = () => C.now().date().isoformat();

/** Следующий шаг цепочки. Записывает в форму, что спрошено (asked), и паузу; → [код, слово, текст]. */
function flow(form, prefix = '') {
  const ref = form.ref;
  form.asked = null;
  const head = prefix + (prefix ? '\n' : '');
  if (![null, 'нет'].includes(g(form, 'security_marking')) && !T(g(form, 'restricted_allowed'))) {
    set_wait(form, g(form, 'step') || 1, 'человек: убрать закрытую часть документов');
    return [10, 'SECRET', head + say(pct('В документах запроса гриф «%s»%s. Дальше не работаю: уберите из папки закрытую часть '
      + '(или получите разрешение работать в аттестованном контуре и запишите его в профиль) и заведите запрос заново.', [
      form.security_marking, T(g(form, 'marking_found')) ? pct(' (%s)', [form.marking_found]) : '']))];
  }
  if (!T(g(form, 'put_at'))) {
    set_wait(form, 2, null);
    return [0, 'WORK', head + work(pct('прочитай документы запроса (%s) и заполни файл %s: строка «поле | значение | '
      + 'файл:место | основа». Не нашёл — оставь пустым. Потом выполни %s put %s', [
      I(form, 'source_documents').map((d) => I(d, 'name')).join(', '), show(inq(ref, 'извлечение.md')), CMD, ref]))];
  }
  const qs = questions(form);
  const open_qs = qs.length && !T(g(form, 'force_words'));
  if (qs.length && !T(g(form, 'questions_sent_at')) && !T(g(form, 'hard_disqualifier_stopped'))) {
    set_wait(form, 4, 'человек: точка 1 — отправить вопросы заказчику');
    form.asked = D([['what', 'gate1']]);
    const pis = VP.formaty_na_diske(VP.imya_pisma(ref));
    const text = pct('Письмо с вопросами заказчику — черновик, отправляете вы сами%s:\n\n%s\nОтправили? Ответьте '
      + '«отправил» и назовите себя — имя и фамилию.', [pis ? pct(' (в папке «Документы», раздел «КП»: %s)', [pis]) : '',
      I(form, 'open_questions')]);
    form.asked.hash = C.digest(text);
    return [0, 'GATE1', head + ask(text, pct('Ответ человека запиши в .backlog/vvod/otvet.txt, имя — в .backlog/vvod/kto.txt '
      + 'и выполни %s confirm %s answer=@otvet by=@kto', [CMD, ref]))];
  }
  for (const ln of I(form, 'line_items')) {
    if (I(ln, 'line_bid_decision') === 'draft') {
      set_wait(form, 5, pct('человек: точка 2 — браться или нет, позиция %d', [ln.line_no]));
      const text = gate2_text(form, ln);
      form.asked = D([['what', 'gate2'], ['line', ln.line_no], ['hash', C.digest(text)]]);
      return [0, 'GATE2', head + ask(text, pct('Ответ запиши в .backlog/vvod/otvet.txt, имя — в .backlog/vvod/kto.txt '
        + 'и выполни %s confirm %s answer=@otvet by=@kto', [CMD, ref]))];
    }
  }
  const lines = form.line_items.filter(quotable);
  if (!lines.length) {
    form.closed = zakryt();
    set_wait(form, 5, null);
    return [0, 'DECLINED', head + say(pct('По запросу %s решено не браться ни за одну позицию. Запрос закрыт.', [ref]))];
  }
  if (open_qs) {
    const nums = qs.map((q) => pyStr(q.no)).join(', ');
    set_wait(form, 6, pct('заказчик: ответы на вопросы %s', [nums]));
    return [0, 'PAUSE', head + say(pct('Ждём ответов заказчика на %s %s. Пришлёт ответ — покажите его мне. Считать КП, не '
      + 'дожидаясь ответов, буду только по вашему слову «считать с исключениями».', [qs.length === 1 ? 'вопрос' : 'вопросы',
      nums]), pct('Ответ заказчика — %s reply %s <файл>. Человек сказал «считать с исключениями» — его слова в '
      + '.backlog/vvod/slova.txt, имя в .backlog/vvod/kto.txt и %s proceed %s words=@slova by=@kto', [CMD, ref, CMD, ref]))];
  }
  const [, meta] = inputs();
  if (meta === null) {
    set_wait(form, 6, 'человек: где выгрузки техпроцесса, факта и цен');
    return [0, 'INPUTS', head + ask('Для расчёта нужны выгрузки из учётной системы: техпроцесс (операции, Тпз и Тшт), факт '
      + 'закрытых заказов, нормы расхода, цены закупки материалов и услуг с номером и датой документа, загрузка цеха, '
      + 'контрагенты. В какой папке они лежат? Если выгрузок нет — так и скажите.',
    pct('Папку передай командой %s inputs <папка>; выгрузок нет — %s inputs нет', [CMD, CMD]))];
  }
  for (const ln of lines) {
    const est = load(inq(ref, pct('оценка-%d.json', [ln.line_no])), null, M.EST_NEED);
    if (!T(est) || (!C.ravno(g(est, 'drawing_revision_priced_to'), g(ln, 'revision')) && est.geometry_path !== 'A')) {
      set_wait(form, 7, null);
      return [0, 'WORK', head + work(pct('выполни %s estimate %s line=%d', [CMD, ref, ln.line_no]))];
    }
    for (const s of I(ln, 'specs')) {
      if (G(s, 'confirmed') === null) {
        set_wait(form, 8, pct('человек: допуск %d, позиция %d', [I(s, 'no'), ln.line_no]));
        const text = pct('Допуск %d (позиция %d), прочитан с документа %s: %s. Прочитан верно? Ответьте «да» или «нет» и '
          + 'назовите себя.', [s.no, ln.line_no, I(s, 'source_ref'), I(s, 'as_read')]);
        form.asked = D([['what', 'tol'], ['line', ln.line_no], ['no', s.no], ['hash', C.digest(text)]]);
        return [0, 'TOLERANCE', head + ask(text, pct('Ответ — в .backlog/vvod/otvet.txt, имя — в .backlog/vvod/kto.txt, '
          + 'затем %s confirm %s answer=@otvet by=@kto', [CMD, ref]))];
      }
      if (T(G(s.confirmed, 'rejected'))) {
        set_wait(form, 2, null);
        return [0, 'WORK', head + work(pct('допуск %d отклонён человеком. Спроси его, как прочитать верно, исправь строку '
          + 'допуска в %s и выполни %s put %s', [s.no, show(inq(ref, 'извлечение.md')), CMD, ref]))];
      }
    }
    if (I(I(est, 'approval'), 'status') === 'draft') {
      set_wait(form, 8, pct('человек: точка 3 — оценка операций, позиция %d', [ln.line_no]));
      const text = ES.show(est) + '\nОценка операций верна? «Да» не утверждает часы и не покрывает новое изменение '
        + 'чертежа. Ответьте «да» или «нет» и назовите себя.';
      form.asked = D([['what', 'gate3'], ['line', ln.line_no], ['hash', C.digest(text)]]);
      return [0, 'GATE3', head + ask(text, pct('Ответ — в .backlog/vvod/otvet.txt, имя — в .backlog/vvod/kto.txt, затем '
        + '%s confirm %s answer=@otvet by=@kto', [CMD, ref]))];
    }
    if (est.approval.status === 'declined') {
      set_wait(form, 7, null);
      return [0, 'WORK', head + work(pct('оценка позиции %d отклонена. Спроси человека, что исправить, исправь %s и выполни '
        + '%s estimate %s line=%d', [ln.line_no, show(inq(ref, pct('оценка-%d.md', [ln.line_no]))), CMD, ref, ln.line_no]))];
    }
  }
  return flow_kp(form, head);
}

// продолжение flow: КП, его выпуск, заказ или отказ
function flow_kp(form, head) {
  const ref = form.ref;
  const kp = load(inq(ref, 'кп.json'), null, M.KP_NEED);
  if (!T(kp) || !T(kp.revisions)) {
    set_wait(form, 9, null);
    return [0, 'WORK', head + work(pct('выполни %s quote %s', [CMD, ref]))];
  }
  const rev = kp.revisions[kp.revisions.length - 1];
  const rel = released_rev(kp);
  if (rel && T(g(rel, 'refused')) && !T(g(rel, 'ordered'))) {
    const x = rel.refused;
    form.closed = g(form, 'closed') || zakryt();
    set_wait(form, 12, null);
    return [0, 'REFUSED', head + say(pct('Заказчик отказался от КП: редакция %d — записал %s, %s%s. Ожидаемой выручки по '
      + 'этому КП больше нет. Запрос закрыт.', [rel.rev, I(x, 'by'), srez(I(x, 'at'), 0, 10),
      T(g(x, 'reason')) ? pct('; причина: %s', [x.reason]) : '']))];
  }
  if (rel && T(g(rel, 'ordered'))) {
    const x = rel.ordered;
    set_wait(form, 12, null);
    return [0, 'ORDER', head + say(pct('Заказ по КП получен: редакция %d, позиция %d, %s %s — записал %s, %s. Запрос до КП '
      + 'доведён.', [rel.rev, I(x, 'line'), C.fmt(I(x, 'qty')), I(x, 'uom'), I(x, 'by'), srez(I(x, 'at'), 0, 10)]))];
  }
  if (T(g(rev, 'need_hours'))) return hours_question(form, rev, head);
  const priced = I(rev, 'lines').flatMap((ln) => g(ln, 'breaks') || []).filter((b) => I(b, 'price_unit_rub') !== null);
  if (!priced.length) {
    const why = C.sortedSet(rev.lines.flatMap((ln) => (g(ln, 'breaks') || []).flatMap((b) => I(b, 'blocked'))));
    set_wait(form, 10, 'человек: ставки или цены для расчёта');
    const ent_cmd = T(enterprise()) ? enterprise_command() : null;
    return [0, 'NOPRICE', head + say(pct('Цены нет ни по одной позиции: %s. КП не выпускается. Цену не придумываю.', [
      why.join('; ')]), pct('Ставки — в %s (с датой, источником и сроком), цены — в выгрузке цен. Потом %s quote %s', [
      T(enterprise()) ? (ent_cmd ? pct('общем профиле предприятия: %s set rate.<вид>=… (вид: labor, overhead, vat; правило '
        + 'прибыли — margin.kind и margin.value вместе)', [ent_cmd]) : pct('общем профиле предприятия (%s)', [M.NO_ENT_PROG]))
        : show(path_in('rates.json')), CMD, ref]))];
  }
  const kp_path = inq(ref, pct('КП-ред%d.md', [rev.rev]));
  const chk = I(rev, 'check');
  if (!T(I(chk, 'ok')) || I(chk, 'hash') !== C.digest(read_file(kp_path))) {
    set_wait(form, 11, null);
    return [0, 'WORK', head + work(pct('КП %s не прошло проверку перед отправкой или изменено после неё. Находки: %s. %s', [
      show(kp_path), (T(g(chk, 'found')) ? chk.found : ['изменено']).join('; '), pct(M.FIX_KP, [CMD, ref])]))];
  }
  if (!T(g(rev, 'released'))) {
    set_wait(form, 11, pct('человек: точка 4 — выпуск КП, редакция %d', [rev.rev]));
    const text = pct('%sКП, редакция %d, целиком:\n\n%s\nВнутренняя калькуляция заказчику не уходит.%s%s\nВыпускаете эту '
      + 'редакцию? Отправляете её вы сами. Ответьте «да» или «нет» и назовите себя.', [
      T(g(rev, 'freshness')) ? rev.freshness + '\n' : '', rev.rev, str.strip(read_file(kp_path)),
      dokumenty_slovami(ref, rev.rev), T(g(rev, 'warnings')) ? '\nВнимание: ' + rev.warnings.join('; ') + '.' : '']);
    form.asked = D([['what', 'gate4'], ['rev', rev.rev], ['hash', C.digest(text)]]);
    return [0, 'GATE4', head + ask(text, pct('Ответ — в .backlog/vvod/otvet.txt, имя — в .backlog/vvod/kto.txt, затем '
      + '%s confirm %s answer=@otvet by=@kto', [CMD, ref]))];
  }
  set_wait(form, 12, pct('заказчик: ответ на КП, редакция %d', [rev.rev]));
  return [0, 'DONE', head + say(pct('КП, редакция %d, выпустил %s. Отправляете его вы сами.%s Попросит заказчик другую цену '
    + 'или количество — сделаю новую редакцию того же КП; придёт новое изменение чертежа — заново оценим операции.', [
    rev.rev, I(rev.released, 'by'), dokumenty_slovami(ref, rev.rev)]),
  pct('Ответ заказчика на КП: его слова дословно — в .backlog/vvod/zapros.txt, причину изменения со слов человека — в '
    + '.backlog/vvod/prichina.txt, затем %s revise %s request=@zapros reason=@prichina [qty=…] [margin=…]. Человек сказал, '
    + 'что заказ получен, — спроси, какое количество заказано, если не сказал; его слова — в .backlog/vvod/slova.txt, имя '
    + '— в .backlog/vvod/kto.txt, затем %s order %s qty=<количество> words=@slova by=@kto [line=<N>] [at=<когда получен>]',
  [CMD, ref, CMD, ref]))];
}

function hours_question(form, rev, head) {
  const [line, op] = rev.need_hours[0];
  set_wait(form, 9, pct('человек: оценка часов, позиция %d, операция %s', [line, op]));
  let rec = {};
  for (const ln of rev.lines) {
    if (!C.ravno(ln.line_no, line)) continue;
    const o = (g(ln, 'ops') || []).find((x) => C.ravno(x.op, op));
    if (o) { rec = o; break; }
  }
  const where = g(rec, 'searched') || [];
  return [0, 'HOURS', head + ask(pct('Для операции %s (позиция %d) норм времени не нашёл%s. Нужна ваша оценка: наладка — '
    + 'часов на партию, штучное — минут на штуку. И кто её уточнит и когда (например, «технолог по первой партии»). '
    + 'Назовите себя.', [op, line, where.length ? ' — искал: ' + where.join('; ') : '']),
  pct('Ответы передай: %s hand-hours %s line=%d op=%s tpz=<часы> tsht=<минуты> refine=@utochnit by=@kto (кто уточнит — '
    + 'в .backlog/vvod/utochnit.txt), затем %s quote %s', [CMD, form.ref, line, op, CMD, form.ref]))];
}

// ---------------------------------------------------------------- команды: запрос

const RX_NE_SLOVO = re.compile(String.raw`[^\w.-]+`);
const nesekr = (form) => [null, 'нет'].includes(g(form, 'security_marking'));

function cmd_new(args) {
  const [o, rest] = kv(args);
  if (!rest.length) throw new Stop(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: нужно «new <папка с документами запроса>».');
  const folder = rest[0];
  if (!ospath.isdir(folder)) throw new Stop(12, 'FILE', pct('КОМАНДА НЕ ПРОШЛА: нет папки %s.', [folder]));
  not_records(folder, 'папка документов запроса');
  const ref = g(o, 'ref') || str.strip(RX_NE_SLOVO.sub('-', ospath.basename(ospath.abspath(folder))), '-.');
  if (!ref_ok(ref)) {
    throw refuse(pct('номер запроса «%s» не годится: он становится именем папки, поэтому в нём только буквы, цифры, '
      + 'точка, дефис и подчёркивание — без косых черт, пробелов и «..», до 64 знаков. Например, «118/2026» — пиши '
      + '«118-2026»: ref=<номер>.', [ref]));
  }
  const old = load(inq(ref, 'форма.json'), null, M.FORM_NEED);
  if (T(old) && nesekr(old)) {
    throw refuse(pct('запрос «%s» уже заведён — продолжай его: %s status %s. Новый запрос взамен прежнего — другой номер и '
      + 'supersedes=%s', [ref, CMD, ref, ref]));
  }
  const names = sorted(fs.readdirSync(folder)).filter((n) => ospath.isfile(ospath.join(folder, n)) && !n.startsWith('.')
    && !n.startsWith('~$'));
  if (!names.length) throw refuse(pct('в папке %s нет документов.', [folder]));
  const docs = names.map((n) => D([['name', n], ['type', str.lower(str.lstrip(TB.rasshirenie(n), '.')) || 'файл'],
    ['lines', C.splitlines(IN.read_text(ospath.join(folder, n)) || '').length || null],
    ['path', ospath.abspath(ospath.join(folder, n))]]));
  const prof = profile();
  const [received, guessed] = C.moment(g(o, 'received'), zone());
  const form = D([['contract', 'intake-form'], ['contract_version', IN.CONTRACT_VERSION], ['site', G(prof || {}, 'site')],
    ['ref', ref], ['received_at', received || now_iso()], ['source_documents', docs], ['answers_received', []],
    ['supersedes_rfq', g(o, 'supersedes')], ['inquiry_state', 'open'], ['bid_decision_state', 'draft'],
    ['bid_decision_by', null], ['bid_decision_at', null], ['bid_decision_basis', null], ['bid_decision_reset', null],
    ['questions_sent_at', null], ['questions_sent_by', null], ['gates_passed', []], ['step', 1], ['paused_at_step', null],
    ['waiting_on', null], ['line_items', []], ['missing_register', []], ['ambiguous_register', []], ['security_marking', null]]);
  const notes = [];
  if (!received) notes.push('Время поступления — время заведения запроса; другое — received=<время>.');
  else if (guessed) notes.push('У времени поступления нет пояса — взят пояс площадки.');
  if (!T(form.site)) notes.push(site_missing());
  const hits = IN.scan_marking(folder, names);
  if (hits.length) {
    form.security_marking = hits.some((h) => str.lower(h[1]).includes('тайн') || str.lower(h[1]).includes('екрет'))
      ? 'гостайна' : 'ДСП';
    form.marking_found = hits.map((h) => pct('%s — «%s»', h)).join(', ');
    if (T(G(prof || {}, 'restricted_allowed'))) {
      const ra = prof.restricted_allowed;
      form.restricted_allowed = ra;
      notes.push(pct('Гриф найден (%s); работа разрешена профилем: %s, %s.', [form.marking_found, G(ra, 'by'), G(ra, 'at')]));
    }
  }
  if (T(g(o, 'supersedes'))) {
    const prev = load(inq(o.supersedes, 'форма.json'), null, M.FORM_NEED);
    if (!T(prev)) throw refuse(pct('прежнего запроса «%s» нет.', [o.supersedes]));
    prev.inquiry_state = 'superseded';
    prev.closed = zakryt();
    save_form(prev);
    notes.push(pct('Запрос %s заменён этим — его КП не считается.', [o.supersedes]));
  }
  const tpl = inq(ref, 'извлечение.md');
  if (!ospath.isfile(tpl) || T(g(o, 'supersedes'))) write_text(tpl, IN.template(2));
  form.step = 2;
  const [code, word, text] = flow(form, notes.join(' '));
  save_form(form);
  return answer(code, word, text);
}

const KEEP = ['contract', 'contract_version', 'site', 'ref', 'received_at', 'source_documents', 'answers_received',
  'supersedes_rfq', 'inquiry_state', 'bid_decision_state', 'bid_decision_by', 'bid_decision_at', 'bid_decision_basis',
  'questions_sent_at', 'questions_sent_by', 'gates_passed', 'force_words', 'restricted_allowed'];

function cmd_put(args) {
  const [, rest] = kv(args);
  let form = form_of(rest.length ? rest[0] : null);
  if (!nesekr(form) && !T(g(form, 'restricted_allowed'))) {
    const [code, word, text] = flow(form);
    return answer(code, word, text);
  }
  const p = inq(form.ref, 'извлечение.md');
  if (!ospath.isfile(p)) throw new Stop(12, 'FILE', pct('КОМАНДА НЕ ПРОШЛА: нет файла %s — заполни его по заготовке.', [show(p)]));
  const docs = D(form.source_documents.map((d) => [I(d, 'name'), d]));
  const answers = new Set(g(form, 'answers_received', []).map((a) => I(a, 'file')));
  const folder = ospath.dirname(I(form.source_documents[0], 'path'));
  const [rows, errors] = IN.parse(read_file(p), docs, answers, folder);
  if (errors.length) {
    throw refuse(pct('извлечение не принято:\n- %s\nИсправь %s и повтори %s put %s', [errors.join('\n- '), show(p), CMD,
      form.ref]));
  }
  const data = IN.build(rows, form);
  const errs = IN.validate(data);
  if (errs.length) throw refuse('форма не пишется:\n- ' + errs.join('\n- '));
  const prof = profile();
  const keep = D(KEEP.map((k) => [k, g(form, k)]));
  form = kopiya(data, keep);
  form.bid_decision_reset = null;
  form.term_clashes = IN.term_clashes(form, capabilities(prof));
  const [found, meta] = inputs();
  const received = C.date(form.received_at);
  const where = kopiya(history_where(found, meta), D([['caps', capabilities(prof) ? null : caps_missing()]]));
  IN.score(form, capabilities(prof), received, history(found), where);
  reset_on_change(form);
  form.open_questions = IN.letter(form);
  form.put_at = now_iso();
  if (form.open_questions) {
    write_text(inq(form.ref, 'письмо-вопросы.md'), 'ЧЕРНОВИК — отправляет человек сам.\n\n' + form.open_questions);
    VP.vypustit(VP.pismo_doc(form, prof, enterprise(), segodnya(), questions(form).map((q) => q.question)),
      VP.imya_pisma(form.ref), ['html', 'pdf', 'docx']);
  }
  const msg = [pct('Запрос %s разобран.', [form.ref])];
  if (T(g(form, 'procedure_note'))) msg.push(form.procedure_note + '.');
  if (['223', '44'].includes(form.procedure)) {
    msg.push(pct('Закупка по %s-ФЗ ведётся вручную: заявку на площадке готовит и подаёт человек; %s.', [form.procedure,
      T(g(form, 'nmc')) ? pct('НМЦ — %s', [C.rub(G(form.nmc, 'amount'))]) : 'НМЦ не указана']));
  }
  if (T(form.hard_disqualifier_stopped)) {
    msg.push(pct('Ни одну позицию сделать нельзя: %s. Вопросы заказчику не готовлю.', [form.constraint_violations
      .filter((v) => T(v.hard)).map((v) => pct('%s — запрошено %s, у нас %s', [v.constraint, v.requested, v.capability]))
      .join('; ')]));
  }
  const nm = form.missing_register.length, na = form.ambiguous_register.length;
  msg.push(pct('В запросе не сказано: %d, сказано по-разному: %d. Рекомендация%s — %s.', [nm, na,
    T(form.recommendation_provisional) ? ' предварительная' : '', C.own(M.REC_WORDS, form.recommendation)
      ? M.REC_WORDS[form.recommendation] : form.recommendation]));
  const [code, word, text] = flow(form, say(msg.join(' '), 'Потом сделай следующее:'));
  save_form(form);
  return answer(code, word, text);
}

/** «Да» покрывает показанное: рекомендация строки изменилась — её решение снова draft. */
function reset_on_change(form) {
  const basis = G(G(form, 'bid_decision_basis') || {}, 'lines') || {};
  const changed = [];
  for (const ln of form.line_items) {
    const was = G(basis, pyStr(ln.line_no));
    pdel(ln, 'reset');
    if (ln.line_bid_decision === 'confirmed' && T(was) && was !== ln.line_recommendation) {
      ln.line_bid_decision = 'draft';
      ln.reset = true;
      changed.push(pct('позиция %d: было %s, стало %s', [ln.line_no, C.own(M.REC_WORDS, was) ? M.REC_WORDS[was] : was,
        C.own(M.REC_WORDS, ln.line_recommendation) ? M.REC_WORDS[ln.line_recommendation] : null]));
    }
  }
  if (changed.length) {
    form.bid_decision_reset = pct('%s — %s', [now_iso(), changed.join('; ')]);
    form.bid_decision_state = 'draft';
    form.gates_passed = form.gates_passed.filter((gp) => !(I(gp, 'gate') === 2 && form.line_items.some((ln) => T(g(ln, 'reset'))
      && C.ravno(ln.line_no, G(gp, 'line')))));
  }
}

function cmd_reply(args) {
  const [, rest] = kv(args);
  const form = form_of(rest.length ? rest[0] : null);
  if (rest.length < 2 || !ospath.isfile(rest[1])) {
    throw new Stop(12, 'FILE', pct('КОМАНДА НЕ ПРОШЛА: нужно «reply %s <файл ответа заказчика>», файл должен быть.', [form.ref]));
  }
  not_records(rest[1], 'ответ заказчика');
  const name = ospath.basename(rest[1]);
  const folder = ospath.dirname(I(form.source_documents[0], 'path'));
  const dst = ospath.join(folder, name);
  if (ospath.abspath(rest[1]) !== ospath.abspath(dst)) {
    if (fs.existsSync(dst)) throw refuse(pct('в папке запроса уже есть файл %s — переименуй ответ.', [name]));
    fs.copyFileSync(rest[1], dst);
  }
  form.source_documents.push(D([['name', name], ['type', 'ответ'], ['lines', null], ['path', ospath.abspath(dst)]]));
  I(form, 'answers_received').push(D([['file', name], ['at', now_iso()]]));
  set_wait(form, 2, null);
  save_form(form);
  return answer(0, 'WORK', work(pct('прочитай ответ заказчика %s и допиши в %s строки с тем, что он ответил, источник — '
    + '«%s:место». Прежние строки не удаляй: ответ главнее. Потом выполни %s put %s', [name,
    show(inq(form.ref, 'извлечение.md')), name, CMD, form.ref])));
}

const RX_NE_SLOVO_PRYAMO = re.compile(String.raw`\bне\s+(?:считать|считай|надо|нужно|стоит)\b|\bнет\b|\bно\b|`
  + String.raw`\bесли\b|\bтолько\b|\bпока\b|\?`);

function cmd_proceed(args) {
  const [o, rest] = kv(args);
  const form = form_of(rest.length ? rest[0] : null);
  const words = g(o, 'words', '');
  const t = C.bare(words);
  if (!t.includes('с исключениями') || RX_NE_SLOVO_PRYAMO.search(t)) {
    throw refuse(pct('«%s» — не слово «считать с исключениями»: считать без ответов заказчика можно только по прямым словам '
      + 'человека, без «но», «если», «только» и отказа; «продолжай» и «давай» — не они. Спроси: «Считать КП без ответов '
      + 'заказчика, с вопросами в исключениях?»', [words]));
  }
  const by = kto(o, 'кто сказал считать с исключениями');
  form.force_words = D([['words', words], ['by', by], ['at', now_iso()]]);
  const [code, word, text] = flow(form);
  save_form(form);
  return answer(code, word, text);
}

const RX_ZNAKI = re.compile('[!.,]');
const RX_PROB = re.compile(String.raw`\s+`);

/** 'yes', 'no', 'generic' («продолжай» и подобное) или None. */
function parse_answer(text) {
  const v = C.soglasie(text, M.YES, M.NO);
  if (v) return v;
  const t = str.strip(RX_PROB.sub(' ', RX_ZNAKI.sub(' ', C.bare(text))));
  if (t && (M.GENERIC.includes(t) || M.GENERIC.some((x) => t.startsWith(x + ' ')))) return 'generic';
  return null;
}

M.SPROSI_DA_NET = 'Спроси человека снова: «Ответьте «да» или «нет»».';

function cmd_confirm(args) {
  const [o, rest] = kv(args);
  const form = form_of(rest.length ? rest[0] : null);
  const asked = g(form, 'asked');
  if (!T(asked)) throw refuse(pct('сейчас вопроса человеку нет. Выполни %s status %s и сделай, что в ответе.', [CMD, form.ref]));
  if (!C.own(o, 'answer')) throw refuse('нет ответа человека: answer=@otvet (его слова дословно в .backlog/vvod/otvet.txt).');
  const verdict = parse_answer(o.answer);
  if (verdict === 'generic') {
    throw refuse(pct('«%s» — не согласие и не отказ: так двигают работу, но не отвечают на вопрос. Ничего не записано. %s', [
      o.answer, M.SPROSI_DA_NET]));
  }
  if (verdict === null) {
    throw refuse(pct('ответ «%s» — не «да» и не «нет»: согласие — только «да» без оговорок, а «да, но…», «наверное да», '
      + '«да нет» и отказ с причиной — не согласие. Ничего не записано. Если человек просит изменить — это не ответ на '
      + 'вопрос: выполни его просьбу и задай вопрос заново. Иначе %s', [o.answer,
      str.lower(srez(M.SPROSI_DA_NET, 0, 1)) + srez(M.SPROSI_DA_NET, 1)]));
  }
  const by = kto(o);
  const current = kopiya(form);
  flow(current);
  if (!T(g(current, 'asked')) || !C.ravno(current.asked, asked)) {
    throw refuse(pct('показанное изменилось с тех пор, как вопрос задан. Выполни %s status %s и задай вопрос заново.', [CMD,
      form.ref]));
  }
  let at = now_iso();
  if (T(g(o, 'at'))) at = C.moment_ne_pozzhe(o.at, zone()) || at;
  const what = I(asked, 'what');
  const yes = verdict === 'yes';
  if (what === 'gate1') {
    if (!yes) throw refuse('письмо не отправлено — точка 1 не пройдена. Спроси человека, что исправить в вопросах.');
    form.questions_sent_at = at;
    form.questions_sent_by = by;
    I(form, 'gates_passed').push(D([['gate', 1], ['line', null], ['by', by], ['at', at]]));
  } else if (what === 'gate2') {
    const ln = form.line_items.find((x) => C.ravno(x.line_no, asked.line));
    if (!ln) throw new PyError('StopIteration', '');
    ln.line_bid_decision = yes ? 'confirmed' : 'declined';
    pdel(ln, 'reset');
    form.gates_passed.push(D([['gate', 2], ['line', ln.line_no], ['by', by], ['at', at], ['decision', ln.line_bid_decision]]));
    if (form.line_items.every((x) => x.line_bid_decision !== 'draft')) {
      form.bid_decision_state = form.line_items.some((x) => x.line_bid_decision === 'confirmed') ? 'confirmed' : 'declined';
      form.bid_decision_by = by;
      form.bid_decision_at = at;
      form.bid_decision_basis = D([['recommendation', form.recommendation], ['lines', D(form.line_items.map((x) => [
        pyStr(x.line_no), x.line_recommendation]))]]);
    }
  } else if (what === 'tol') {
    const ln = form.line_items.find((x) => C.ravno(x.line_no, asked.line));
    const s = ln ? ln.specs.find((x) => C.ravno(x.no, asked.no)) : null;
    if (!s) throw new PyError('StopIteration', '');
    s.confirmed = yes ? D([['by', by], ['at', at]]) : D([['rejected', true], ['by', by], ['at', at]]);
  } else if (what === 'gate3') {
    const p = inq(form.ref, pct('оценка-%d.json', [asked.line]));
    const est = load(p, null, M.EST_NEED);
    est.approval = D([['status', yes ? 'confirmed' : 'declined'], ['by', by], ['at', at]]);
    save(p, est);
    if (yes) form.gates_passed.push(D([['gate', 3], ['line', asked.line], ['by', by], ['at', at]]));
  } else if (what === 'gate4') {
    const kp = load(inq(form.ref, 'кп.json'), null, M.KP_NEED);
    const rev = kp.revisions[kp.revisions.length - 1];
    if (!yes) {
      rev.declined_by = D([['by', by], ['at', at]]);
      save(inq(form.ref, 'кп.json'), kp);
      throw new Stop(0, 'NOTRELEASED', say(pct('КП, редакция %d, не выпущено (%s). Скажите, что изменить.', [rev.rev, by]),
        'Правка цены по слову человека — revise; правка текста КП — исправь файл и check.'));
    }
    rev.released = D([['by', by], ['at', at]]);
    save(inq(form.ref, 'кп.json'), kp);
    write_effect(form, kp);
    form.gates_passed.push(D([['gate', 4], ['line', null], ['by', by], ['at', at], ['rev', rev.rev]]));
  }
  const [code, word, text] = flow(form, pct('Записано: %s, %s.', [yes ? 'да' : 'нет', by]));
  save_form(form);
  return answer(code, word, text);
}

// ---------------------------------------------------------------- команды: расчёт

function cmd_inputs(args) {
  const [, rest] = kv(args);
  if (!rest.length) throw new Stop(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: нужно «inputs <папка с выгрузками>» или «inputs нет».');
  if (C.norm_key(rest[0]) === 'нет') {
    save(path_in('входы.json'), D([['folder', null], ['at', now_iso()]]));
    return answer(0, 'OK', say('Выгрузок нет: нормы времени — только из оценки человека, цены материалов посчитать нельзя, '
      + 'срок по загрузке не проверяется.', pct('Выполни %s status', [CMD])));
  }
  const folder = ospath.abspath(rest[0]);
  if (!ospath.isdir(folder)) throw new Stop(12, 'FILE', pct('КОМАНДА НЕ ПРОШЛА: нет папки %s.', [rest[0]]));
  not_records(folder, 'папка выгрузок');
  const [found, unknown] = TB.scan(folder);
  disputed_stop(found, folder);
  save(path_in('входы.json'), D([['folder', folder], ['at', now_iso()], ['files', D(keys(found).map((k) => [k, found[k].file]))]]));
  const lines = [pct('Выгрузки узнаны: %s.', [keys(found).map((k) => pct('%s — %s', [TB.TITLES[k], found[k].file])).join('; ')
    || 'ни одной'])];
  const missing = TB.KINDS.filter(([k]) => !C.own(found, k)).map(([k]) => TB.TITLES[k]);
  if (missing.length) lines.push(pct('Нет: %s.', [missing.join(', ')]));
  if (unknown.length) lines.push(pct('Не учтены: %s.', [unknown.join('; ')]));
  return answer(0, 'OK', say(lines.join(' '), pct('Выполни %s status', [CMD])));
}

const intNum = (x) => Math.trunc(T(C.num(x)) ? C.num(x) : 0);   // int(C.num(x) or 0)

function cmd_estimate(args) {
  const [o, rest] = kv(args);
  const form = form_of(rest.length ? rest[0] : null);
  const n = intNum(g(o, 'line'));
  const ln = I(form, 'line_items').find((x) => C.ravno(x.line_no, n)) || null;
  if (!ln) throw refuse(pct('нет позиции line=%s в запросе.', [g(o, 'line')]));
  if (!quotable(ln)) throw refuse(pct('по позиции %d нет решения «браться» (точка 2) — оценку операций не строю.', [n]));
  if (I(ln, 'geometry_path') === 'none' || ES.path_for(ln.geometry_path)[0] === 'none') {
    throw refuse(pct('у позиции %d нет чертежа и текста (путь %s): цена — по техпроцессу и факту или вопрос заказчику. '
      + 'Оценки операций нет.', [n, ln.geometry_path]));
  }
  const [found] = inputs();
  const md = inq(form.ref, pct('оценка-%d.md', [n]));
  const cur = ES.current_routing(ln, g(found, 'routing')).current;
  let est;
  if (cur.length && !ospath.isfile(md)) est = ES.from_routing(ln, form, g(form, 'site'), found.routing, g(found, 'norms'));
  else {
    if (!ospath.isfile(md)) {
      write_text(md, ES.template(ln, form));
      return answer(0, 'WORK', work(pct('техпроцесса изменения %s нет — оценка операций вручную с чертежа. Заполни %s: '
        + 'элементы уже выписаны из формы, допиши заготовку, норму расхода, базы и операции. Часов не пиши. Потом выполни '
        + '%s estimate %s line=%d', [g(ln, 'revision') || '—', show(md), CMD, form.ref, n])));
    }
    est = ES.parse(read_file(md), ln, form, g(form, 'site'));
  }
  const old = load(inq(form.ref, pct('оценка-%d.json', [n])), null, M.EST_NEED);
  let text = ES.show(est);
  est.shown_hash = C.digest(text);
  if (T(old) && g(old, 'shown_hash') === est.shown_hash && I(old.approval, 'status') !== 'draft') est.approval = old.approval;
  est.shown_at = now_iso();
  save(inq(form.ref, pct('оценка-%d.json', [n])), est);
  let code, word;
  [code, word, text] = flow(form, pct('Оценка операций записана: %s.', [show(inq(form.ref, pct('оценка-%d.json', [n])))]));
  save_form(form);
  return answer(code, word, text);
}

function cmd_hand_hours(args) {
  const [o, rest] = kv(args);
  const form = form_of(rest.length ? rest[0] : null);
  const n = intNum(g(o, 'line')), op = str.strip(g(o, 'op') || '');
  const tpz = C.num(g(o, 'tpz')), tsht = C.num(g(o, 'tsht'));
  if (!op || tpz === null || tsht === null) throw refuse('нужно line=<N> op=<номер операции> tpz=<наладка, ч> tsht=<штучное, мин>.');
  if (!str.strip(g(o, 'refine') || '')) throw refuse('оценка человека без того, кто её уточнит, не принимается: refine=@utochnit.');
  const by = kto(o, 'кто оценил');
  const p = inq(form.ref, pct('часы-%d.json', [n]));
  const hand = load(p, {});
  pset(hand, op, D([['tpz_h', fl(tpz)], ['tsht_min', fl(tsht)], ['by', by], ['refine', o.refine], ['at', now_iso()]]));
  save(p, hand);
  return answer(0, 'OK', work(pct('выполни %s quote %s', [CMD, form.ref])));
}

function others_names(form, found, prof) {
  const names = [];
  for (const r of g(g(found, 'parties') || {}, 'rows', [])) names.push(g(r, 'наименование'));
  for (const r of g(g(found, 'prices') || {}, 'rows', [])) names.push(g(r, 'поставщик'));
  names.push(...VY.imena(VY.sobytiya(form.ref)));
  for (const n of G(prof || {}, 'customers') || []) names.push(n);
  const base = ospath.join(data_dir(), 'запросы');
  if (ospath.isdir(base)) {
    for (const d of fs.readdirSync(base)) {
      const f = load(ospath.join(base, d, 'форма.json'), null, M.FORM_NEED);
      if (T(f) && T(g(f, 'customer'))) names.push(f.customer);
    }
  }
  return C.sortedSet(names.filter((n) => T(n)));
}

function build_rev(form, kp, lines_ops, prof, rts, found, today, margin_override = null) {
  const rev = D([['rev', I(kp, 'revisions').length + 1], ['at', now_iso()], ['lines', []], ['warnings', []]]);
  found = kopiya(found, D([['awards', VY.sobytiya(form.ref)]]));
  for (const ln of I(form, 'line_items')) {
    const item = D([['line_no', ln.line_no], ['description', g(ln, 'description')], ['part_number', g(ln, 'part_number')],
      ['revision', g(ln, 'revision')], ['material', g(ln, 'material')], ['path', I(ln, 'geometry_path')],
      ['basis_docs', C.sortedSet((g(ln, 'geometry_inputs') || []).map((x) => I(x, 'name')))],
      ['specs', I(ln, 'specs').filter((s) => T(G(s, 'confirmed')) && !T(G(s.confirmed, 'rejected')))]]);
    if (I(ln, 'line_bid_decision') === 'declined') {
      item.not_quoted = 'по решению предприятия';
      rev.lines.push(item);
      continue;
    }
    if (!lines_ops.has(N(ln.line_no))) continue;
    if (!T(g(ln, 'quantities')) || !T(g(ln, 'material'))) {
      item.not_quoted = pct('нет %s', [!T(g(ln, 'quantities')) ? 'количества' : 'материала']);
      rev.lines.push(item);
      continue;
    }
    const [est, ops] = lines_ops.get(N(ln.line_no));
    item.ops = ops;
    item.estimate_state = pct('%s, подтверждена %s', [I(est, 'origin'), G(I(est, 'approval'), 'by')]);
    item.breaks = CO.calc_line(ln, est, ops, found, rts, prof, I(form, 'customer'), today, margin_override);
    item.exclusions = [];
    for (const x of g(form, 'constraint_violations', [])) {
      if (C.ravno(x.line_no, ln.line_no)) {
        item.exclusions.push(pct('Не выполним: %s — запрошено %s, у нас %s', [x.constraint, x.requested, x.capability]));
      }
    }
    for (const q of questions(form)) {
      if (q.line_no === null || C.ravno(q.line_no, ln.line_no)) {
        item.exclusions.push(pct('Без ответа заказчика (вопрос %d): %s', [q.no, q.question]));
      }
    }
    item.open_for_customer = T(g(form, 'force_words')) ? questions(form).filter((q) => q.line_no === null
      || C.ravno(q.line_no, ln.line_no)).map((q) => pct('Без ответа на вопрос %d нашего письма: %s.', [q.no,
      g(q, 'question_kp') || str.rstrip(q.question, '?.')])) : [];
    let req = [];
    if (T(g(ln, 'required_delivery'))) req = [C.date(ln.required_delivery)];
    else {
      for (const a of form.ambiguous_register) {
        if (C.ravno(a.line_no, ln.line_no) && a.field === 'required_delivery') {
          req = a.values_found.filter((x) => C.date(x.value)).map((x) => C.date(x.value));
        }
      }
    }
    for (const b of item.breaks) {
      if (b.price_unit_rub === null) continue;
      const [fin, txt] = CO.finish_date(ops, b.qty, found, prof || {}, today, b.outside);
      b.finish_date = fin ? fin.isoformat() : null;
      b.date_text = txt;
      b.verdict = CO.verdict(fin, req);
      if (b.verdict && b.verdict.startsWith('не выдерживаем')) rev.warnings.push(pct('%s шт: срок %s', [C.fmt(b.qty), b.verdict]));
      if (fin === null && req.length && ops.some((o) => T(g(o, 'work_center_missing')))) {
        const w = pct('позиция %d: срока в КП нет — %s', [ln.line_no, txt]);
        if (!rev.warnings.includes(w)) rev.warnings.push(w);
      }
      const nmc = g(form, 'nmc');
      if (['223', '44'].includes(g(form, 'procedure')) && T(nmc) && T(G(nmc, 'amount'))) {
        const cmp = G(nmc, 'vat') !== 'без НДС' ? b.total_with_vat_rub : b.price_total_rub;
        if (N(cmp) > N(nmc.amount)) {
          rev.warnings.push(pct('%s шт: цена выше НМЦ — по %s-ФЗ такое КП не подаётся', [C.fmt(b.qty), form.procedure]));
        }
      }
      for (const lbl of g(b, 'labels', [])) if (!rev.warnings.includes(lbl)) rev.warnings.push(lbl);
    }
    rev.lines.push(item);
  }
  return rev;
}

function emit(form, kp, rev, prof, rts, found, threshold) {
  const ref = form.ref;
  const today = segodnya();
  const fresh = DOC.freshness(rev, table_dates(found), rts, today,
    G(prof || {}, 'material_price_max_age_days') || CO.DEFAULT_PRICE_AGE);
  rev.freshness = fresh;
  const kp_text = DOC.kp(form, rev, prof, today);
  const labels = C.sortedSet(rev.lines.flatMap((ln) => (g(ln, 'breaks') || []).flatMap((b) => g(b, 'labels', []))));
  const states = { confirmed: 'подтверждена', placeholder: 'условное значение, не подтверждено' };
  const rates_note = ['labor', 'overhead', 'margin', 'vat'].map((k) => {
    const st = G(G(rts, k) || {}, 'state');
    return pct('%s — %s', [CO.TITLES[k], typeof st === 'string' && C.own(states, st) ? states[st] : 'не задана']);
  }).join('; ') + (labels.length ? '; ' + labels.join('; ') : '');
  write_text(inq(ref, pct('КП-ред%d.md', [rev.rev])), kp_text);
  const calc_text = DOC.internal(form, rev, rates_note, threshold, fresh);
  write_text(inq(ref, pct('калькуляция-ред%d.md', [rev.rev])), calc_text);
  run_check(form, rev, kp_text, rts, found, prof);
  return [vypusk_kp(form, rev, prof), VP.vypustit(VP.kalk_doc(form, rev, calc_text), VP.imya_kalk(ref, rev.rev), ['html', 'pdf'])];
}

/** КП для людей — в «Документы/КП»: HTML, PDF, DOCX. */
const vypusk_kp = (form, rev, prof) => VP.vypustit(VP.kp_doc(form, rev, prof, enterprise(), segodnya()),
  VP.imya_kp(form.ref, rev.rev), ['html', 'pdf', 'docx']);

function dokumenty_slovami(ref, rev_no) {
  const kp = VP.formaty_na_diske(VP.imya_kp(ref, rev_no));
  const kalk = VP.formaty_na_diske(VP.imya_kalk(ref, rev_no));
  if (!kp) return '';
  return pct(' КП — в папке «Документы», раздел «КП»: %s.%s', [kp, kalk ? pct(' Калькуляция — там же: %s.', [kalk]) : '']);
}

function run_check(form, rev, kp_text, rts, found, prof) {
  const path_a = rev.lines.filter((ln) => T(g(ln, 'breaks'))).some((ln) => ln.path === 'A');
  const res = O.check(kp_text, rev, rts, form.customer, others_names(form, found, prof), path_a, G(prof || {}, 'company'));
  rev.check = D([['ok', !res.length], ['hash', C.digest(kp_text)], ['at', now_iso()], ['found', res]]);
  return res;
}

function gather_ops(form, found, prof) {
  const out = new Map(), need = [];
  let threshold = fl(L.DEFAULT_THRESHOLD);
  for (const ln of I(form, 'line_items')) {
    if (!quotable(ln)) continue;
    const est = load(inq(form.ref, pct('оценка-%d.json', [ln.line_no])), null, M.EST_NEED);
    if (!T(est) || I(est.approval, 'status') !== 'confirmed') {
      throw refuse(pct('позиция %d: оценка операций не подтверждена на точке 3 — КП не считаю. %s status %s', [ln.line_no,
        CMD, form.ref]));
    }
    if (est.geometry_path !== 'A' && !C.ravno(g(est, 'drawing_revision_priced_to'), g(ln, 'revision'))) {
      throw refuse(pct('позиция %d: оценка по изменению %s, а в запросе изменение %s — назад к оценке операций и точке 3: '
        + '%s estimate %s line=%d', [ln.line_no, g(est, 'drawing_revision_priced_to'), g(ln, 'revision'), CMD, form.ref,
        ln.line_no]));
    }
    const hand = load(inq(form.ref, pct('часы-%d.json', [ln.line_no])), {});
    let ops;
    [ops, threshold] = L.ladder(ln, est, found, prof, hand);
    for (const o of ops) if (T(g(o, 'blocked'))) need.push([ln.line_no, o.op]);
    out.set(N(ln.line_no), [est, ops]);
  }
  return [out, need, threshold];
}

const RX_AT = re.compile(String.raw`^(\d{4})-(\d\d)-(\d\d)T(\d\d:\d\d).*$`);
const blockedVse = (rev) => rev.lines.flatMap((ln) => (g(ln, 'breaks') || []).flatMap((b) => b.blocked));

function cmd_quote(args) {
  const [, rest] = kv(args);
  const form = form_of(rest.length ? rest[0] : null);
  if (!nesekr(form) && !T(g(form, 'restricted_allowed'))) {
    const [code, word, text] = flow(form);
    return answer(code, word, text);
  }
  if (I(form, 'line_items').some((ln) => I(ln, 'line_bid_decision') === 'draft')) {
    throw refuse(pct('не по всем позициям решено «браться или нет» (точка 2). %s status %s', [CMD, form.ref]));
  }
  if (questions(form).length && !T(g(form, 'force_words'))) {
    throw refuse(pct('вопросы заказчику открыты — КП в том же проходе, что вопросы, не считаю. Считать с исключениями — '
      + 'только по слову человека: %s proceed %s words=@slova by=@kto', [CMD, form.ref]));
  }
  const rts = rates();
  CO.check_rules(rts);
  const kp = load(inq(form.ref, 'кп.json'), null, M.KP_NEED) || D([['contract', 'quote'], ['ref', form.ref],
    ['customer', I(form, 'customer')], ['revisions', []]]);
  pset(kp, 'contract_version', DOC.CONTRACT_VERSION);
  pset(kp, 'currency', 'RUB');
  const last = kp.revisions.length ? kp.revisions[kp.revisions.length - 1] : null;
  if (last && T(g(last, 'released'))) {
    throw refuse(pct('КП, редакция %d, уже выпущено. Ответ заказчика — новая редакция: %s revise %s request=@zapros '
      + 'reason=@prichina', [last.rev, CMD, form.ref]));
  }
  if (last && N(I(last, 'rev')) > 1) {
    throw refuse(pct('редакция %d ещё не выпущена — её меняют командой revise, а не quote.', [last.rev]));
  }
  kp.revisions = [];
  const [found] = calc_inputs();
  const prof = profile() || {};
  const [lines_ops, need, threshold] = gather_ops(form, found, prof);
  const rev = build_rev(form, kp, lines_ops, prof, rts, found, segodnya());
  if (T(g(form, 'force_words'))) {
    const fw = form.force_words;
    const at = RX_AT.sub('\\3.\\2.\\1 \\4', g(fw, 'at') || '');
    rev.unconfirmed = pct('%s, %s: «%s»', [I(fw, 'by'), at, I(fw, 'words')]);
  }
  rev.threshold = threshold;
  if (need.length) {
    rev.need_hours = need;
    rev.check = D([['ok', false], ['hash', null], ['found', ['нет часов по операциям']]]);
    kp.revisions.push(rev);
    save(inq(form.ref, 'кп.json'), kp);
    const [code, word, text] = flow(form);
    save_form(form);
    return answer(code, word, text);
  }
  const [vyp_kp, vyp_kalk] = emit(form, kp, rev, prof, rts, found, threshold);
  kp.revisions.push(rev);
  save(inq(form.ref, 'кп.json'), kp);
  const blocked = rev.lines.flatMap((ln) => (g(ln, 'breaks') || []).filter((b) => b.blocked.length).map((b) =>
    pct('позиция %d, %s шт: %s', [ln.line_no, C.fmt(b.qty), b.blocked.join('; ')])));
  let msg = pct('КП и калькуляция, редакция %d, — в папке «Документы», раздел «КП». КП: %s. Калькуляция: %s.', [rev.rev,
    vyp_kp, vyp_kalk]);
  if (blocked.length) msg += pct(' Нет цены: %s. Цену не придумываю.', [blocked.join(' | ')]);
  const hint = [];
  if (blockedVse(rev).some((x) => x.includes('нет в документах закупки'))) {
    hint.push(pct('Цены материала нет — спроси человека: «Какая цена у этого материала без НДС, за какую единицу, от какой '
      + 'даты и по какому документу (счёт, УПД, письмо поставщика)? Назовите себя.» Ответ запиши: название материала — в '
      + '.backlog/vvod/mat.txt (как в строке «НЕТ ЦЕНЫ»), документ — в .backlog/vvod/ist.txt, имя — в .backlog/vvod/kto.txt, '
      + 'затем %s price material=@mat value=<цена> unit=<ед.> date=<дата документа> source=@ist by=@kto и снова %s quote %s',
    [CMD, CMD, form.ref]));
  }
  if (blockedVse(rev).some((x) => x === CO.ASK_CONTRIB)) {
    const ec = enterprise_command();
    hint.push(pct('Процент взносов не назван — спроси человека: «Ставка труда у вас без взносов. Какой процент страховых '
      + 'взносов начисляете на зарплату?» Ответ — в .backlog/vvod/vznosy.txt, затем %s и снова %s quote %s', [
      T(enterprise()) ? (ec ? pct('%s set rate.labor.contributions=@vznosy', [ec]) : M.NO_ENT_PROG)
        : pct('запиши число в %s: «labor» → «contributions_pct»', [show(path_in('rates.json'))]), CMD, form.ref]));
  }
  if (rev.lines.some((ln) => (g(ln, 'ops') || []).some((o) => T(g(o, 'work_center_missing'))))) {
    hint.push(pct('Рабочий центр не назван (срок не посчитан) — спроси человека: «На каком рабочем центре делается операция '
      + 'класса <класс>?» Ответ: имя — в .backlog/vvod/kto.txt, затем %s center class=<класс> center=<центр как в загрузке '
      + 'цеха> by=@kto и снова %s quote %s', [CMD, CMD, form.ref]));
  }
  const msg_then = hint.length ? 'Потом: ' + hint.join(' ') + '\nЕсли человек не знает — продолжай:' : 'Потом:';
  const [code, word, text] = flow(form, say(msg, msg_then));
  save_form(form);
  return answer(code, word, text);
}

function cmd_check(args) {
  const [, rest] = kv(args);
  const form = form_of(rest.length ? rest[0] : null);
  const kp = load(inq(form.ref, 'кп.json'), null, M.KP_NEED);
  if (!T(kp) || !T(kp.revisions)) throw refuse(pct('КП ещё нет: %s quote %s', [CMD, form.ref]));
  const rev = kp.revisions[kp.revisions.length - 1];
  const p = inq(form.ref, pct('КП-ред%d.md', [I(rev, 'rev')]));
  const [found] = calc_inputs();
  const res = run_check(form, rev, read_file(p), rates(), found, profile());
  save(inq(form.ref, 'кп.json'), kp);
  vypusk_kp(form, rev, profile());
  if (res.length) {
    return answer(10, 'OUTBOUND', pct('КОМАНДА НЕ ПРОШЛА: КП %s не прошло проверку перед отправкой:\n- %s\n%s', [show(p),
      res.join('\n- '), pct(M.FIX_KP, [CMD, form.ref])]));
  }
  const [code, word, text] = flow(form, 'Наружная проверка КП пройдена.');
  save_form(form);
  return answer(code, word, text);
}

const RX_QTY = re.compile(String.raw`[;,\s]+`);

function cmd_revise(args) {
  const [o, rest] = kv(args);
  const form = form_of(rest.length ? rest[0] : null);
  const kp = load(inq(form.ref, 'кп.json'), null, M.KP_NEED);
  if (!T(kp) || !T(kp.revisions) || T(g(kp.revisions[kp.revisions.length - 1], 'need_hours'))) {
    throw refuse(pct('КП ещё нет — сначала %s quote %s', [CMD, form.ref]));
  }
  if (T(g(released_rev(kp) || {}, 'ordered'))) {
    throw refuse('заказ по КП уже получен — новая редакция не делается. Новая просьба заказчика — новый запрос.');
  }
  if (T(g(released_rev(kp) || {}, 'refused'))) {
    throw refuse('заказчик от КП отказался — новая редакция не делается. Новая просьба заказчика — новый запрос.');
  }
  pset(kp, 'contract_version', DOC.CONTRACT_VERSION);
  pset(kp, 'currency', 'RUB');
  const request = str.strip(g(o, 'request') || ''), reason = str.strip(g(o, 'reason') || '');
  if (!request) throw refuse('нет слов заказчика: request=@zapros — его просьба дословно.');
  if (!reason) {
    throw refuse('новая редакция без причины не делается: reason=@prichina — почему меняется цена (количество выросло, '
      + 'цена материала пересмотрена, уступка по прибыли). Спроси человека.');
  }
  const prev = kp.revisions[kp.revisions.length - 1];
  const quoted = I(prev, 'lines').filter((ln) => T(g(ln, 'breaks')));
  if (T(g(o, 'revision'))) {
    const bad = quoted.filter((ln) => C.norm_key(o.revision) !== C.norm_key(g(ln, 'revision')));
    if (bad.length) {
      throw refuse(pct('новое изменение чертежа (%s) — это не ответ на цену: назад к оценке операций и точке 3. Ответ '
        + 'заказчика с новым чертежом — %s reply %s <файл>, потом %s put %s', [o.revision, CMD, form.ref, CMD, form.ref]));
    }
  }
  const target = intNum(g(o, 'line')) || (quoted.length === 1 ? quoted[0].line_no : 0);
  if (T(g(o, 'qty')) && !T(target)) throw refuse('в КП несколько позиций — назови, какую меняешь: line=<N>.');
  const margin = T(g(o, 'margin')) ? C.num(o.margin) : null;
  const rts = rates();
  CO.check_rules(rts);
  const [found] = calc_inputs();
  const prof = profile() || {};
  const lines_ops = new Map();
  const view = json.loads(json.dumps(form), { floats: 'tag' });
  for (const ln of view.line_items) {
    const item = quoted.find((x) => C.ravno(x.line_no, ln.line_no)) || null;
    if (!item) continue;
    const est = load(inq(form.ref, pct('оценка-%d.json', [ln.line_no])), null, M.EST_NEED);
    lines_ops.set(N(ln.line_no), [est, item.ops]);
    if (T(g(o, 'qty')) && C.ravno(ln.line_no, target)) {
      ln.quantities = RX_QTY.split(o.qty).filter((x) => T(C.num(x))).map((x) => D([['qty', fl(C.num(x))],
        ['uom', T(ln.quantities) ? I(ln.quantities[0], 'uom') : 'шт']]));
    }
  }
  const rev = build_rev(view, D([['revisions', kp.revisions]]), lines_ops, prof, rts, found, segodnya(), margin);
  Object.assign(rev, { request, reason, declined: g(o, 'declined') || null, changes: [], changes_for_customer: [],
    threshold: g(prev, 'threshold') });
  let scope_same = true;
  for (const ln of rev.lines) {
    const old = prev.lines.find((x) => C.ravno(x.line_no, ln.line_no)) || {};
    const ob = new Map(), nb = new Map();
    for (const b of g(old, 'breaks') || []) ob.set(N(b.qty), b);
    for (const b of g(ln, 'breaks') || []) nb.set(N(b.qty), b);
    if (ob.size !== nb.size || [...ob.keys()].some((q) => !nb.has(q))) scope_same = false;
    for (const q of [...new Set([...ob.keys(), ...nb.keys()])].sort((a, b) => a - b)) {
      const a = ob.get(q) || null, b = nb.get(q) || null;
      const was = a ? C.rub(a.price_unit_rub) : 'не было';
      const now = b ? C.rub(b.price_unit_rub) : 'снят';
      if (was !== now) {
        rev.changes.push(D([['line', ln.line_no], ['qty', a ? a.qty : b.qty], ['uom', g(a || b, 'uom')],
          ['field', 'цена за единицу без НДС'], ['was', was], ['now', now]]));
        rev.changes_for_customer.push(pct('позиция %d, %s шт: цена за единицу без НДС — было %s, стало %s', [ln.line_no,
          C.fmt(q), was, now]));
      }
      if (a && b && G(a, 'margin_rub') !== null && G(b, 'margin_rub') !== null && N(b.price_unit_rub) < N(a.price_unit_rub)
          && scope_same) {
        rev.margin_moved = pct('Прибыль сдвинулась: позиция %d, %s шт — было %s ₽, стало %s ₽ (объём не менялся)', [
          ln.line_no, C.fmt(q), C.rub(a.margin_rub), C.rub(b.margin_rub)]);
      }
    }
  }
  if (!rev.changes.length) {
    throw refuse('пересчёт не изменил ни одной цены — новая редакция не нужна. Если человек соглашается на уступку, нужен '
      + 'margin=<процент> с его слов.');
  }
  emit(form, kp, rev, prof, rts, found, T(g(prev, 'threshold')) ? prev.threshold : fl(L.DEFAULT_THRESHOLD));
  kp.revisions.push(rev);
  save(inq(form.ref, 'кп.json'), kp);
  write_effect(form, kp);
  const [code, word, text] = flow(form, say(pct('Редакция %d того же КП: %s.', [rev.rev, rev.changes_for_customer.join('; ')]),
    'Потом:'));
  save_form(form);
  return answer(code, word, text);
}

const released_rev = (kp) => {
  const r = g(T(kp) ? kp : {}, 'revisions') || [];
  for (let i = r.length - 1; i >= 0; i--) if (T(g(r[i], 'released'))) return r[i];
  return null;
};

/** Эффект для Co-CFO — одна запись на КП, по последней выпущенной редакции. */
function write_effect(form, kp) {
  const rel = released_rev(kp);
  if (rel && T(g(rel, 'refused')) && !T(g(rel, 'ordered'))) {
    const p = inq(form.ref, 'эффект.json');
    if (ospath.isfile(p)) fs.unlinkSync(p);
    return;
  }
  if (!rel) return;
  const last = kp.revisions[kp.revisions.length - 1];
  const draft = N(last.rev) > N(rel.rev) && !T(g(rel, 'ordered')) ? last.rev : null;
  save(inq(form.ref, 'эффект.json'), DOC.effect(form, rel, now_iso(), draft));
}

/** Заказ получен — со слов человека: какой вариант, кто, когда. */
function cmd_order(args) {
  const [o, rest] = kv(args);
  const form = form_of(rest.length ? rest[0] : null);
  const kp = load(inq(form.ref, 'кп.json'), null, M.KP_NEED);
  const rel = released_rev(kp);
  if (!rel) {
    throw refuse(pct('выпущенного КП нет — заказ записывается только на выпущенную редакцию (точка 4). %s status %s', [CMD,
      form.ref]));
  }
  if (T(g(rel, 'ordered'))) {
    const x = rel.ordered;
    throw refuse(pct('заказ по КП уже записан: позиция %d, %s %s, %s, %s. Другой заказ — другой запрос.', [I(x, 'line'),
      C.fmt(I(x, 'qty')), I(x, 'uom'), I(x, 'by'), I(x, 'at')]));
  }
  if (T(g(rel, 'refused'))) {
    throw refuse(pct('по КП записан отказ заказчика (%s, %s). Заказчик передумал — это новый запрос.', [I(rel.refused, 'by'),
      srez(I(rel.refused, 'at'), 0, 10)]));
  }
  const words = str.strip(g(o, 'words') || ''), by = str.strip(g(o, 'by') || '');
  const errs = [];
  const verdict = parse_answer(words);
  if (!words) errs.push('нет слов человека: words=@slova — что он сказал о заказе, дословно');
  else if (verdict === 'generic' || verdict === 'no') {
    errs.push(pct('«%s» — не слова о полученном заказе: так двигают работу или отказываются. Спроси человека: «Заказ по КП '
      + 'получен? Какое количество заказано? Назовите себя.»', [words]));
  }
  if (!by) errs.push('нет имени: by=@kto — кто сказал, что заказ получен; имя из учётной записи или памяти не бери');
  else if (!C.imya(by)) errs.push(pct('«%s» — не имя человека: нужны фамилия и имя (или инициалы). %s', [by, C.SPROSI_IMYA]));
  const qty = C.num(g(o, 'qty'));
  if (qty === null) errs.push('нет количества: qty=<сколько заказано> — одно из количеств выпущенной редакции');
  if (errs.length) throw refuse('заказ не записан:\n- ' + errs.join('\n- '));
  const lines = I(rel, 'lines').filter((ln) => (g(ln, 'breaks') || []).some((b) => I(b, 'price_total_rub') !== null));
  const line = intNum(g(o, 'line')) || (lines.length === 1 ? lines[0].line_no : 0);
  if (!T(line)) throw refuse('в КП несколько позиций — назови, какую заказали: line=<N>.');
  const ln = rel.lines.find((x) => C.ravno(x.line_no, line)) || null;
  const b = (g(ln || {}, 'breaks') || []).find((x) => C.ravno(x.qty, qty)) || null;
  if (!b || b.price_total_rub === null) {
    const have = (g(ln || {}, 'breaks') || []).filter((x) => x.price_total_rub !== null).map((x) => pct('%s %s', [C.fmt(x.qty),
      x.uom])).join(', ') || 'вариантов с ценой нет';
    throw refuse(pct('в выпущенной редакции %d по позиции %d нет варианта %s с ценой (есть: %s). Заказ на другое количество '
      + '— ответ заказчика: новая редакция (revise), её выпуск, потом заказ.', [rel.rev, line, C.fmt(qty), have]));
  }
  let at = now_iso();
  if (T(g(o, 'at'))) at = C.moment_ne_pozzhe(o.at, zone(), 'время заказа') || at;
  rel.ordered = D([['line', line], ['qty', b.qty], ['uom', b.uom], ['rev', rel.rev], ['by', by], ['at', at], ['words', words],
    ['doc', str.strip(g(o, 'doc') || '') || null]]);
  save(inq(form.ref, 'кп.json'), kp);
  write_effect(form, kp);
  const [code, word, text] = flow(form);
  save_form(form);
  return answer(code, word, text);
}

/** Заказчик отказался от выпущенного КП — со слов человека. */
function cmd_refused(args) {
  const [o, rest] = kv(args);
  const form = form_of(rest.length ? rest[0] : null);
  const kp = load(inq(form.ref, 'кп.json'), null, M.KP_NEED);
  const rel = released_rev(kp);
  if (!rel) {
    throw refuse(pct('выпущенного КП нет — отказ записывается только на выпущенную редакцию (точка 4). %s status %s', [CMD,
      form.ref]));
  }
  if (T(g(rel, 'ordered'))) {
    throw refuse(pct('по КП уже записан заказ (%s, %s) — отказ к нему не пишется. Заказчик отменил заказ — это не отказ от '
      + 'КП: запишите его в учётной системе.', [I(rel.ordered, 'by'), srez(I(rel.ordered, 'at'), 0, 10)]));
  }
  if (T(g(rel, 'refused'))) {
    const x = rel.refused;
    throw refuse(pct('отказ заказчика по КП уже записан: %s, %s.', [I(x, 'by'), srez(I(x, 'at'), 0, 10)]));
  }
  const words = str.strip(g(o, 'words') || ''), by = str.strip(g(o, 'by') || '');
  const errs = [];
  const verdict = parse_answer(words);
  if (!words) errs.push('нет слов человека: words=@slova — что он сказал об отказе заказчика, дословно');
  else if (verdict === 'generic' || verdict === 'no') {
    errs.push(pct('«%s» — не слова об отказе заказчика. Спроси человека: «Заказчик отказался от КП? Что он сказал? Назовите '
      + 'себя.»', [words]));
  }
  if (!by) errs.push('нет имени: by=@kto — кто сказал, что заказчик отказался; имя из учётной записи или памяти не бери');
  else if (!C.imya(by)) errs.push(pct('«%s» — не имя человека: нужны фамилия и имя (или инициалы). %s', [by, C.SPROSI_IMYA]));
  if (errs.length) throw refuse('отказ не записан:\n- ' + errs.join('\n- '));
  let at = now_iso();
  if (T(g(o, 'at'))) at = C.moment_ne_pozzhe(o.at, zone(), 'время отказа') || at;
  rel.refused = D([['rev', rel.rev], ['by', by], ['at', at], ['words', words], ['reason', str.strip(g(o, 'reason') || '') || null]]);
  pset(kp, 'contract_version', DOC.CONTRACT_VERSION);
  save(inq(form.ref, 'кп.json'), kp);
  write_effect(form, kp);
  const [code, word, text] = flow(form);
  save_form(form);
  return answer(code, word, text);
}

function cmd_status(args) {
  const [, rest] = kv(args);
  if (rest.length) {
    const form = form_of(rest[0]);
    stale_mark(form);
    const [code, word, text] = flow(form, pct('Запрос %s: шаг %s, %s.', [form.ref, g(form, 'step'),
      g(form, 'waiting_on') || 'ждёт работы']));
    save_form(form);
    return answer(code, word, text);
  }
  const reg = load(path_in('открытые.json'), D([['open', {}], ['closed', {}]]), M.REG_NEED);
  if (!T(reg.open)) return answer(0, 'OK', say('Открытых запросов нет.\n' + settings_note()));
  const lines = [];
  for (const ref of sorted(keys(reg.open))) {
    const f = load(inq(ref, 'форма.json'), null, M.FORM_NEED);
    if (!T(f)) continue;
    stale_mark(f);
    save_form(f);
    lines.push(pct('%s — %s: шаг %s, ждёт: %s%s', [ref, g(f, 'customer') || '?', g(f, 'paused_at_step') || g(f, 'step'),
      g(f, 'waiting_on') || 'работы', g(f, 'inquiry_state') === 'stale' ? pct(' (залежался с %s)', [srez(f.stale_since, 0, 10)])
        : '']));
  }
  return answer(0, 'OK', say('Открытые запросы:\n' + lines.join('\n') + '\n' + settings_note(),
    pct('Продолжить запрос — %s status <номер>', [CMD])));
}

/** Залежался: ответов нет дольше порога профиля (иначе 5 рабочих дней). Решения не трогает. */
function stale_mark(form) {
  if (g(form, 'bid_decision_state') === 'declined' || g(form, 'inquiry_state') === 'superseded') return;
  const sent = g(form, 'questions_sent_at') || g(form, 'received_at');
  const prof = profile() || {};
  const days = G(prof, 'stale_workdays') || 5;
  const d = C.date(sent);
  const waiting = (g(form, 'waiting_on') || '').startsWith('заказчик');
  if (d && waiting && C.workdays_between(d, segodnya(), new Set(G(prof, 'holidays') || [])) > N(days)) {
    if (g(form, 'inquiry_state') !== 'stale') {
      form.inquiry_state = 'stale';
      form.stale_since = now_iso();
    }
  } else if (g(form, 'inquiry_state') === 'stale') {
    form.inquiry_state = 'open';
    form.stale_since = null;
  }
}

/** Цена материала со слов человека — по правилам ставок. Строка добавляется, в расчёт идёт самая свежая по дате. */
function cmd_price(args) {
  const [o] = kv(args);
  const mat = str.strip(g(o, 'material') || ''), src = str.strip(g(o, 'source') || ''), by = str.strip(g(o, 'by') || '');
  const value = C.num(g(o, 'value')), unit = str.strip(g(o, 'unit') || ''), d = C.date(g(o, 'date'));
  const errs = [];
  if (!mat) errs.push('нет материала: material=@mat — название, как в строке «НЕТ ЦЕНЫ» калькуляции');
  if (value === null || value <= 0) errs.push('нет цены: value=<цена без НДС за единицу>, число больше нуля');
  if (!unit) errs.push('нет единицы: unit=<кг, м, шт…> — та, за которую названа цена');
  if (!d) errs.push('нет даты: date=<дата документа, ДД.ММ.ГГГГ> — сказанная человеком, а не сегодняшняя');
  else if (RZ.iz_budushchego(d, zone(), C.now())) {
    errs.push(pct('дата %s — в будущем: нужна дата документа, по которому цена', [d.strftime('%d.%m.%Y')]));
  }
  if (!src) errs.push('нет источника: source=@ist — документ (счёт, УПД, письмо поставщика с номером) или «со слов …»');
  if (!by) errs.push('нет имени: by=@kto — кто назвал цену; имя из учётной записи или памяти не бери');
  else if (!C.imya(by)) errs.push(pct('«%s» — не имя человека: нужны фамилия и имя (или инициалы). %s', [by, C.SPROSI_IMYA]));
  if (errs.length) throw refuse('цена не записана:\n- ' + errs.join('\n- '));
  const p = path_in(M.MANUAL_PRICES);
  const rec = load(p, D([['rows', []]]), ['rows']);
  const row = D([['material', mat], ['value', fl(value)], ['unit', unit], ['date', d.isoformat()], ['source', src], ['by', by],
    ['at', now_iso()]]);
  if (T(g(o, 'supplier'))) row.supplier = str.strip(o.supplier);
  rec.rows.push(row);
  save(p, rec);
  return answer(0, 'OK', say(pct('Цена записана: «%s» — %s ₽ за %s без НДС, по документу «%s» от %s, назвал %s.', [mat,
    C.rub(value), unit, src, d.strftime('%d.%m.%Y'), by]), pct('Пересчитай КП: %s quote <номер>', [CMD])));
}

/** Рабочий центр для класса станка со слов человека — для срока по загрузке цеха. */
function cmd_center(args) {
  const [o] = kv(args);
  const cls = str.strip(g(o, 'class') || ''), center = str.strip(g(o, 'center') || ''), by0 = str.strip(g(o, 'by') || '');
  if (!cls || !center || !by0) {
    throw refuse('нужно class=<класс станка, как в оценке операций> center=<рабочий центр, как в загрузке цеха> by=@kto.');
  }
  const by = kto(o, 'кто назвал центр');
  const [found] = inputs();
  const load_t = g(found, 'load');
  if (T(load_t) && !load_t.rows.some((r) => C.norm_key(g(r, 'рц')) === C.norm_key(center))) {
    const names = C.sortedSet(load_t.rows.map((r) => g(r, 'рц')).filter((x) => T(x)));
    throw refuse(pct('центра «%s» нет в загрузке цеха %s (там: %s) — спроси человека снова.', [center, load_t.file,
      names.join(', ')]));
  }
  const p = path_in(M.CENTERS);
  const rec = load(p, {});
  pset(rec, C.norm_key(cls), D([['class', cls], ['center', center], ['by', by], ['at', now_iso()]]));
  save(p, rec);
  return answer(0, 'OK', say(pct('Записано: операции класса «%s» — на рабочем центре %s (%s).', [cls, center, by]),
    pct('Пересчитай КП: %s quote <номер>', [CMD])));
}

M.COMMANDS = D([['new', cmd_new], ['put', cmd_put], ['confirm', cmd_confirm], ['reply', cmd_reply], ['proceed', cmd_proceed],
  ['inputs', cmd_inputs], ['estimate', cmd_estimate], ['hand-hours', cmd_hand_hours], ['quote', cmd_quote],
  ['check', cmd_check], ['revise', cmd_revise], ['status', cmd_status], ['price', cmd_price], ['center', cmd_center],
  ['order', cmd_order], ['refused', cmd_refused]]);

// type(e).__name__ и str(e) ошибки — как у Python, где ошибка — Python-образца
function imyaOshibki(e) {
  if (e instanceof RZ.Otkaz) return 'Otkaz';
  if (e instanceof PyError) return e.pyType;
  if (C.oshibkaOs(e)) return C.imyaOs(e);
  return (e && e.name) || 'Error';
}
function strOshibki(e) {
  if (e instanceof RZ.Otkaz) return e.prichina;
  if (e instanceof PyError) return e.osError ? C.strOs(e) : e.message;
  if (C.oshibkaOs(e)) return C.strOs(e);
  return String(e && e.message);
}

function main(argv = null) {
  argv = argv === null ? process.argv.slice(2) : argv;
  READ.length = 0;
  if (!argv.length || !C.own(M.COMMANDS, argv[0])) {
    return answer(11, 'USAGE', pct('КОМАНДА НЕ ПРОШЛА: команды — %s. Начало: %s new <папка запроса>; где остановились — '
      + '%s status', [keys(M.COMMANDS).join(', '), CMD, CMD]));
  }
  try {
    return M.COMMANDS[argv[0]](argv.slice(1));
  } catch (e) {
    if (e instanceof Stop) return answer(e.code, e.word, e.text);
    return answer(14, 'FAILURE', say(pct('Программа «Продажи» остановилась на сбое (%s: %s). Ход сохранён на прошлом шаге. '
      + 'Перешлите этот текст разработчику.', [imyaOshibki(e), strOshibki(e)])));
  }
}

Object.assign(M, { papka_moda, data_dir, path_in, makedirs, inq, show, _launch, _node, command, answer, ask, say, work, vvod,
  kv, spoiled, load, not_records, save, write_text, read_file, enterprise_path, enterprise, enterprise_command, _ent_site,
  _offset, profile, capabilities, caps_missing, site_missing, _rate_from_enterprise, rates, margin_rule, settings_note,
  zone, segodnya, ref_ok, kto, form_of, save_form, inputs, disputed_stop, calc_inputs, table_dates, history_where, history,
  now_iso, questions, quotable, set_wait, gate2_text, rec_words, flow, flow_kp, hours_question, cmd_new, cmd_put,
  reset_on_change, cmd_reply, cmd_proceed, parse_answer, cmd_confirm, cmd_inputs, cmd_estimate, cmd_hand_hours, others_names,
  build_rev, emit, vypusk_kp, dokumenty_slovami, run_check, gather_ops, cmd_quote, cmd_check, cmd_revise, released_rev,
  write_effect, cmd_order, cmd_refused, cmd_status, stale_mark, cmd_price, cmd_center, imyaOshibki, strOshibki, main });

if (require.main === module) process.exitCode = main();
void pyRepr; void PyFloat; void I;
