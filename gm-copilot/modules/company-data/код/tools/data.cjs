'use strict';
// Данные компании на JS — перенос data.py (эталон — он, рядом): сведение выгрузок (1С, MES, ТОиР, банк; CSV и XLSX) в
// один набор по шести ключам с отчётом «что сведено и что нет». Node 18+, CommonJS, без пакетов; в сеть не ходит, в
// учётные системы ничего не пишет. Команды, коды ответа и тексты — те же, что у data.py (описание — в его шапке и в
// README модуля).
//
// Запуск в GM Copilot: {{node}} "{{tools}}/run.cjs" company-data tools/data.cjs <команда> …
// Ответ — строка `DT <код> <слово> <файл>`, что делать дальше — в файле .company-data/otvet.md.
//
// Части — в datalib/ (по модулям data.py): obshchee — поведение Python в JS и общий объект M; soglasie, keys, roles,
// reader, consolidate, report, vid — те же модули, что у Python, с теми же именами функций.
//
// Чем отличается от Python: следующая команда — data.cjs через Node (run.cjs в пакете, иначе прямо файлом); текст
// сбоя (код 14) — «тип: текст» ошибки JS, когда сбой — не ошибка Python-образца (у Python — его исключение).
const fs = require('fs');
const path = require('path');

const ZDES = __dirname;
const LIB = path.join(ZDES, 'datalib');
const o = require(path.join(LIB, 'obshchee.cjs'));
const C = require(path.join(LIB, 'consolidate.cjs'));
const R = require(path.join(LIB, 'reader.cjs'));
const RP = require(path.join(LIB, 'report.cjs'));
const RL = require(path.join(LIB, 'roles.cjs'));
const { imya, otkaz, soglasie } = require(path.join(LIB, 'soglasie.cjs'));

const { PyError, pyPrint, re, str, dt, ospath } = o._sovm;
const { T, N, I, g, G, D, pset, pdel, keys, items, values, kopiya, ravno, vIn, sorted, pct, strPy } = o;

const M = o.M;
M.data = M;
Object.assign(M, { C, R, RP, RL });

M.VERSION = '0.1';
const MOD = 'company-data';
const BASE = 'База-знаний-продукта';
const FALLBACK = '.company-data';
M.NOW = null;            // тесты ставят время сведения (PyDateTime с поясом)
M.SHOWN_HOURS = 6;       // ставка: показанное человеку покрывается «да на всё» шесть часов
const EXT = ['.csv', '.xlsx', '.xlsm'];
const NUMERIC = new Set(['qty', 'good', 'scrap', 'minutes', 'cost', 'price', 'amount', 'hours', 'factor']);
M.SYSTEM_TITLE = { '1c_export': '1С', odata_1c: '1С (OData)', mes_export: 'MES', cmms_export: 'ТОиР',
  historian_export: 'история датчиков', qms_export: 'система качества',
  planning_export: 'планирование', bank_export: 'банк', manual: 'ручная таблица' };
const READ = [];          // файлы ввода, прочитанные командой: снимаются, когда команда прошла
// общий профиль предприятия (договор enterprise-profile): код системы выгрузки → категория системы в профиле
M.SYSTEM_CAT = { '1c_export': 'erp', odata_1c: 'erp', mes_export: 'mes', cmms_export: 'cmms',
  historian_export: 'historian', qms_export: 'qms', planning_export: 'planning' };
// что за данные в файле — то и система в профиле (правило — в data.py)
M.ROLE_CAT = { maintenance_work_orders: 'cmms', production_output: 'mes', downtime_events: 'mes' };
M.LOCAL_WORDS = ['local', 'местное', 'местный', 'по местному', 'по местному времени', 'местное время',
  'местное время площадки', 'по местному времени площадки'];
const FROM_PROFILE = 'профиль предприятия: ';
Object.assign(M, { MOD, BASE, FALLBACK, EXT, NUMERIC, READ, FROM_PROFILE });

class Stop extends Error {
  constructor(code, word, text) {
    super(text);
    this.name = 'Stop';
    this.code = code; this.word = word; this.text = text;
  }
}
M.Stop = Stop;

// ---------------------------------------------------------------- место и вывод

const now = () => M.NOW || dt.PyDateTime.now().astimezone();

/** Папка данных мода imya — правило в data.py (одно у всех модулей производства). */
function papka_moda(kb, imya_) {
  const v_baze = ospath.join(kb, '_Моды', imya_), zapas = '.' + imya_;
  if (ospath.isdir(v_baze)) return v_baze;
  if (ospath.isdir(zapas) && o.listdir(zapas).some((n) => n !== 'otvet.md' && !n.endsWith('.tmp'))) return zapas;
  return ospath.isdir(kb) ? v_baze : zapas;
}

const data_dir = () => papka_moda(BASE, MOD);

function path_in(name) {
  const d = data_dir();
  o.makedirs(d);
  return ospath.join(d, name);
}

const show = (p) => p.split(path.sep).join('/');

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

/** Как модели звать программу дальше: через run.cjs установленного набора, иначе напрямую. */
function command() {
  const py = _node();
  const mod_dir = path.dirname(path.dirname(ZDES));
  const run = path.join(path.dirname(path.dirname(mod_dir)), 'backlog', 'tools', 'run.cjs');
  if (ospath.isfile(run)) return pct('%s "%s" %s tools/data.cjs', [py, run.split('\\').join('/'), MOD]);
  return pct('%s "%s"', [py, path.resolve(__filename).split('\\').join('/')]);
}

const CMD = command();
M.CMD = CMD;

function answer(code, word, text) {
  o.makedirs(FALLBACK);
  const p = ospath.join(FALLBACK, 'otvet.md');
  fs.writeFileSync(p, str.rstrip(text) + '\n');
  if (code === 0) {
    for (const r of READ) {
      try {
        fs.unlinkSync(r);
      } catch (e) { /* как OSError у Python — молча */ }
    }
  }
  pyPrint(pct('DT %d %s %s', [code, word, show(p)]));
  return code;
}

const ask = (question, then) => pct('СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением, без своих добавлений:\n«%s»\n\n%s\n', [question, then]);
const say = (text, then = 'Больше ничего не делай.') => pct('СКАЖИ ЧЕЛОВЕКУ дословно, одним сообщением:\n«%s»\n\n%s\n', [text, then]);

const RX_VVOD = re.compile('^@([A-Za-z][A-Za-z0-9_-]{0,39})$');

/** «@имя» → текст .backlog/vvod/<имя>.txt; иначе значение как есть. */
function vvod(value) {
  const m = RX_VVOD.match(T(value) ? value : '');
  if (!m) return value;
  const p = ospath.join('.backlog', 'vvod', m.group(1) + '.txt');
  let b;
  try {
    b = fs.readFileSync(p);
  } catch (e) {
    if (!o.oshibkaOs(e)) throw e;
    throw new Stop(10, 'INPUT', pct('КОМАНДА НЕ ПРОШЛА: нет файла %s — запиши в него ответ человека своим инструментом '
      + 'записи файла и повтори команду.', [show(p)]));
  }
  let t;
  try {
    if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) b = b.subarray(3);
    t = o.utf8Strogo(b);
  } catch (e) {
    if (!(e instanceof PyError && e.pyType === 'UnicodeDecodeError')) throw e;
    throw new Stop(10, 'INPUT', pct('КОМАНДА НЕ ПРОШЛА: файл %s не в UTF-8 — запиши его заново своим инструментом '
      + 'записи файла.', [show(p)]));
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

// Файлы записей программы: что в них словами человека, что потерять при порче и чем записать заново.
M.STATE_FILES = {
  'источники.json': ['Список узнанных выгрузок', 'Выгрузки нужно узнать заново; пояса систем и площадку, возможно, '
    + 'придётся назвать ещё раз.', 'sources <папка с выгрузками>'],
  'решения.json': ['Записанные решения о приведении ключей (с именами)', 'Если есть их копия — верните её; если нет — '
    + 'решения нужно принять заново: я задам вопросы по одному.', 'consolidate'],
};

/** Файл записей испорчен или поверх него записан чужой файл — понятный отказ вместо сбоя. */
function state_broken(name, p) {
  const [what, then, cmd] = g(M.STATE_FILES, name, ['Записи данных компании', 'Их нужно собрать заново.', 'consolidate']);
  return new Stop(12, 'STATE', say(
    pct('%s испорчен — его нельзя прочитать, похоже, поверх записан другой файл. Ничего не сведено. %s', [what, then]),
    pct('Потом перенеси испорченный файл в сторону — переименуй %s, добавив к имени «.испорчен» (он сохранится), — и '
      + 'выполни %s %s. Свои файлы в папку данных компании не клади: там записи программы.', [show(p), CMD, cmd])));
}

/** json.load(open(p, encoding='utf-8')): метка BOM не снимается (как у Python — ошибка JSON); ошибки — как у Python. */
function chitat_json(p) {
  let b;
  try {
    b = fs.readFileSync(p);
  } catch (e) {
    throw o.osErr(e, p);
  }
  return o.jsonLoads(o.utf8Strogo(b).replace(/\r\n?/g, '\n'));
}
/** Ошибка, которую Python ловит как (OSError, ValueError) */
const osIliValue = (e) => o.jeOs(e) || (e instanceof PyError && ['ValueError', 'JSONDecodeError', 'UnicodeDecodeError'].includes(e.pyType));

function load_json(name, dflt) {
  const p = path_in(name);
  if (!ospath.isfile(p)) return dflt;
  let d;
  try {
    d = chitat_json(p);
  } catch (e) {
    if (!osIliValue(e)) throw e;
    throw state_broken(name, p);
  }
  if (!o.isDict(d)) throw state_broken(name, p);
  return d;
}

function save_json(name, obj) {
  fs.writeFileSync(path_in(name), RP.dump(obj));
}

/** Список выгрузок того вида, что пишет sources: у каждой — имя, известная роль и путь. */
function sources_ok(reg) {
  return Array.isArray(G(reg, 'sources')) && reg.sources.every((s) => o.isDict(s) && T(G(s, 'name'))
    && o.dictIn(G(s, 'role'), RL.ROLES) && T(G(s, 'path')));
}

function registry() {
  const reg = load_json('источники.json', null);
  if (T(reg) && !sources_ok(reg)) throw state_broken('источники.json', path_in('источники.json'));
  if (!T(reg) || !T(G(reg, 'sources'))) {
    throw new Stop(10, 'NOSOURCES', pct('КОМАНДА НЕ ПРОШЛА: выгрузки ещё не узнаны. Выполни %s sources <папка с '
      + 'выгрузками>.', [CMD]));
  }
  return reg;
}

function decisions() {
  const d = load_json('решения.json', {});
  for (const k of ['normalizations', 'units', 'clock']) o.setdefault(d, k, []);
  o.setdefault(d, 'shown', D([]));
  if (!(['normalizations', 'units', 'clock'].every((k) => Array.isArray(d[k]) && d[k].every((x) => o.isDict(x)))
    && o.isDict(d.shown))) throw state_broken('решения.json', path_in('решения.json'));
  return d;
}

// ---------------------------------------------------------------- sources и set

/** Ошибка, которую Python ловит как (R.ReadError, OSError) */
const chteniya = (e) => e instanceof R.ReadError || o.jeOs(e);
const strE = (e) => (e instanceof R.ReadError ? e.prichina : o.jeOs(e) ? o.strOs(e) : String(e.message));

function cmd_sources(args) {
  if (!args.length) throw new Stop(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: нужно «sources <папка с выгрузками>» или список файлов.');
  const paths = [];
  for (const a of args) {
    if (ospath.isdir(a)) {
      for (const n of sorted(o.listdir(a))) {
        const nz = str.lower(n);
        if (EXT.some((x) => nz.endsWith(x)) && !n.startsWith('~$') && !n.startsWith('.')) paths.push(ospath.join(a, n));
      }
    } else if (ospath.isfile(a)) paths.push(a);
    else throw new Stop(12, 'FILE', pct('КОМАНДА НЕ ПРОШЛА: нет папки или файла %s.', [a]));
  }
  const old = o.or(load_json('источники.json', {}), {});
  if (T(old) && !sources_ok(old)) throw state_broken('источники.json', path_in('источники.json'));
  const prior = new Map();
  for (const s of G(old, 'sources', [])) prior.set(I(s, 'name'), s);
  const sources = [], unused = [];
  for (const p of paths) {
    const name = ospath.basename(p);
    let table;
    try {
      table = R.read_table(p);
    } catch (e) {
      if (!chteniya(e)) throw e;
      unused.push(D([['file', name], ['why', o.or(strE(e), 'не читается')]]));
      continue;
    }
    const pr = prior.has(name) ? prior.get(name) : {};
    let role, hr, fields;
    if (T(G(pr, 'role_set'))) {
      hr = I(pr, 'header_row'); role = I(pr, 'role');
      fields = N(hr) < table.rows.length ? RL.map_header(role, I(table.rows, N(hr)).map(R.norm_header)) : null;
      if (fields === null) [role, hr, fields] = RL.detect(table.rows, R.norm_header);
    } else [role, hr, fields] = RL.detect(table.rows, R.norm_header);
    if (role === null) {
      unused.push(D([['file', name], ['why', fields]]));
      continue;
    }
    const headers = I(table.rows, N(hr)).map(R.norm_header);
    const vals = [];
    for (const row of table.rows.slice(N(hr) + 1)) {
      for (const [f, i] of items(fields)) if (NUMERIC.has(f) && N(i) < row.length) vals.push(row[N(i)]);
    }
    const src = D([['name', name], ['path', ospath.abspath(p)], ['role', role], ['header_row', hr], ['fields', fields],
      ['encoding', table.encoding], ['delimiter', table.delimiter],
      ['comma_decimal', R.has_comma_decimal(vals, table.delimiter)],
      ['system', RL.guess_system(role, table, headers)], ['system_set', false], ['zone', null],
      ['zone_text', null], ['role_set', T(G(pr, 'role_set'))]]);
    if (T(G(pr, 'system_set'))) { src.system = I(pr, 'system'); src.system_set = true; }
    if (G(pr, 'zone') !== null && !strPy(o.or(G(pr, 'zone_text'), '')).startsWith(FROM_PROFILE)) {
      src.zone = pr.zone; src.zone_text = G(pr, 'zone_text');   // слово человека здесь — главнее профиля
    }
    sources.push(src);
  }
  const names = sources.map((s) => s.name);
  const dup = o.sortedSet(names.filter((n) => names.filter((x) => x === n).length > 1));
  if (dup.length) {
    throw new Stop(10, 'DUPLICATE', pct('КОМАНДА НЕ ПРОШЛА: файлы с одинаковым именем из разных папок: %s — дай одну '
      + 'папку.', [dup.join(', ')]));
  }
  const reg = D([['site', G(old, 'site')], ['sources', sources], ['unused', unused]]);
  from_enterprise(reg);
  save_json('источники.json', reg);
  return answer(0, needs_answers(reg) ? 'ASK' : 'OK', sources_text(reg));
}

const enterprise_path = () => ospath.join(papka_moda(BASE, 'enterprise'), 'profile.json');

/** Общий профиль предприятия или null; не читается — отказ. */
function read_enterprise() {
  const p = enterprise_path();
  if (!ospath.isfile(p)) return null;
  try {
    return chitat_json(p);
  } catch (e) {
    if (!osIliValue(e)) throw e;
    throw new Stop(10, 'PROFILE', pct('КОМАНДА НЕ ПРОШЛА: профиль предприятия %s не читается — исправьте или удалите '
      + 'его.', [show(p)]));
  }
}

/** len(x) Python для словаря, списка и строки из JSON. */
function dlinaPy(x) {
  if (o.isDict(x)) return keys(x).length;
  if (Array.isArray(x)) return x.length;
  if (typeof x === 'string') return o.dlina(x);
  throw new PyError('TypeError', "object of type '" + o.tipPy(x) + "' has no len()");
}
/** next(iter(x)) Python: первый ключ словаря, первый элемент списка, первый знак строки. */
const pervyy = (x) => (o.isDict(x) ? keys(x)[0] : Array.isArray(x) ? x[0] : [...x][0]);

/** Пояс площадки из профиля предприятия (имя пояса) или null. */
function site_zone(ent, site) {
  const sites = o.or(G(o.or(ent, {}), 'sites'), {});
  site = o.or(site, o.or(G(o.or(ent, {}), 'default_site'), dlinaPy(sites) === 1 ? pervyy(sites) : null));
  return G(o.or(G(sites, site), {}), 'time_zone');
}

/** Пояс системы файла из профиля: сначала по тому, что за данные, потом по системе. */
function profile_zone(ent, src) {
  const systems = o.or(G(o.or(ent, {}), 'systems'), {});
  for (const cat of [g(M.ROLE_CAT, src.role), g(M.SYSTEM_CAT, src.system)]) {
    const z = T(cat) ? G(o.or(G(systems, cat), {}), 'zone') : null;
    if (T(z)) return z;
  }
  return null;
}

/** Пояса систем и площадка из общего профиля предприятия — туда, где их не назвали здесь. «local» — пояс площадки. */
function from_enterprise(reg) {
  const ent = read_enterprise();
  pset(reg, 'enterprise', null);
  if (ent === null) return;
  reg.enterprise = show(enterprise_path());
  const sites = o.or(G(ent, 'sites'), {});
  const site = o.or(G(ent, 'default_site'), dlinaPy(sites) === 1 ? pervyy(sites) : null);
  if (!T(G(reg, 'site')) && T(site)) { pset(reg, 'site', site); pset(reg, 'site_from', 'enterprise'); }
  const tz = G(o.or(G(sites, site), {}), 'time_zone');
  for (const s of reg.sources) {
    if (s.zone !== null || s.role === 'manifest') continue;
    let z = profile_zone(ent, s);
    z = z === 'local' ? tz : z;
    const off = T(z) ? RL.parse_zone(z) : null;
    if (off !== null) { s.zone = off; s.zone_text = FROM_PROFILE + z; }
  }
}

function freshness_of(reg) {
  const manifest = C.read_manifest(reg.sources);
  const fresh = [], errors = [];
  for (const s of reg.sources) {
    if (s.role === 'manifest') continue;
    try {
      fresh.push(C.load_source(kopiya(s), manifest, now())[1]);
    } catch (e) {
      if (!(chteniya(e) || (e instanceof PyError && e.pyType === 'IndexError'))) throw e;
      errors.push(D([['file', s.name], ['why', e instanceof PyError && e.pyType === 'IndexError' ? e.message : strE(e)]]));
    }
  }
  return [fresh, errors];
}

const needs_answers = (reg) => !T(G(reg, 'site')) || reg.sources.some((s) => s.zone === null && s.role !== 'manifest');
const izProfilya = (s) => strPy(o.or(G(s, 'zone_text'), '')).startsWith(FROM_PROFILE);

function sources_text(reg) {
  const [fresh, errors] = freshness_of(reg);
  const lines = [RP.freshness_line({ freshness: fresh }), '', 'Узнал выгрузки:'];
  if (T(G(reg, 'enterprise'))) {
    const took = reg.sources.filter(izProfilya).map((s) => s.name);
    const chto = (G(reg, 'site_from') === 'enterprise' ? [pct('площадка «%s»', [reg.site])] : [])
      .concat(took.length ? [pct('пояс для %s', [took.join(', ')])] : []).join('; ');
    lines.splice(1, 0, pct('Из общего профиля предприятия (%s): %s.', [reg.enterprise,
      o.or(chto, 'ничего — пояса систем и площадка в нём не заданы')]));
  }
  for (const s of reg.sources) {
    if (s.role === 'manifest') {
      lines.push(pct('- %s — опись выгрузок: когда сформирован каждый файл', [s.name]));
      continue;
    }
    lines.push(pct('- %s — %s; система: %s%s; пояс: %s%s', [
      s.name, RL.ROLES[s.role].title, I(M.SYSTEM_TITLE, s.system),
      T(s.system_set) ? '' : ' (выведено из файла — подтвердите)', RL.zone_label(s.zone),
      izProfilya(s) ? ' (из профиля предприятия)' : '']));
  }
  for (const u of G(reg, 'unused', []).concat(errors)) lines.push(pct('- не использовал %s: %s', [u.file, u.why]));
  const summary = lines.join('\n');
  if (!needs_answers(reg)) return say(summary, pct('Дальше выполни %s consolidate', [CMD]));
  const q = [summary, ''];
  const nozone = reg.sources.filter((s) => s.zone === null && s.role !== 'manifest');
  if (nozone.length) {
    const systems = [];
    for (const s of nozone) {
      const t = I(M.SYSTEM_TITLE, s.system);
      if (!systems.includes(t)) systems.push(t);
    }
    q.push(pct('Чтобы сопоставлять события разных систем по времени, нужен часовой пояс каждой. В каком поясе '
      + 'пишет время: %s? Если система у файла названа неверно — поправьте.', [systems.join(', ')]));
  }
  if (!T(G(reg, 'site'))) q.push('Как называется площадка (производство, цех), к которой относятся выгрузки?');
  const then = pct('Ответ человека передай командами, по одной на каждое его слово:\n'
    + '- пояс системы: %s set <система> zone=<пояс>, где <система> — код из списка: %s; пояс пиши так: '
    + 'Europe/Moscow, Asia/Yekaterinburg, UTC или UTC+5; у одного файла — %s set <файл> zone=<пояс>;\n'
    + '- система файла неверна: %s set <файл> system=<код>;\n'
    + '- площадка: запиши её название, как сказал человек, в файл .backlog/vvod/site.txt своим инструментом '
    + 'записи файла и выполни %s set all site=@site.\n'
    + 'Пояса человек не знает — не придумывай: время без пояса годится для счёта, но не для сопоставления. '
    + 'Когда всё передано, выполни %s consolidate', [
    CMD, o.or(o.sortedSet(nozone.map((s) => s.system)).join(', '), '1c_export'), CMD, CMD, CMD, CMD]);
  return ask(q.join('\n'), then);
}

function cmd_set(args) {
  const [opts, rest] = kv(args);
  if (rest.length !== 1 || !keys(opts).length) {
    throw new Stop(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: нужно «set <файл|all|система> ключ=значение», ключи: zone, '
      + 'system, role, site.');
  }
  const reg = registry();
  const target = rest[0];
  let chosen;
  if (target === 'all') chosen = reg.sources.slice();
  else if (RL.SYSTEMS.includes(target)) chosen = reg.sources.filter((s) => s.system === target);
  else chosen = reg.sources.filter((s) => s.name === target || s.name === ospath.basename(target));
  if (!chosen.length && keys(opts).some((k) => k !== 'site')) {
    throw new Stop(10, 'TARGET', pct('КОМАНДА НЕ ПРОШЛА: нет выгрузки «%s». Есть: %s; или all, или код системы.', [
      target, reg.sources.map((s) => s.name).join(', ')]));
  }
  const done = [];
  for (let [k, v] of items(opts)) {
    if (k === 'zone') {
      let z = RL.parse_zone(v);
      if (z === null && M.LOCAL_WORDS.includes(str.lower(str.strip(T(v) ? v : '')).split('ё').join('е'))) {
        const tz = site_zone(read_enterprise(), G(reg, 'site'));
        z = T(tz) ? RL.parse_zone(tz) : null;
        if (z === null) {
          throw new Stop(10, 'ZONE', pct('КОМАНДА НЕ ПРОШЛА: «%s» — это пояс площадки, а он не задан в профиле '
            + 'предприятия. Спроси человека, в каком поясе площадка (город или «МСК+1»), '
            + 'и повтори команду с этим поясом.', [v]));
        }
        v = pct('%s (местное: %s)', [v, tz]);
      }
      if (z === null) {
        throw new Stop(10, 'ZONE', pct('КОМАНДА НЕ ПРОШЛА: пояс «%s» не понят. Пиши так: Europe/Moscow, '
          + 'Asia/Yekaterinburg, UTC, UTC+5, МСК+2.', [v]));
      }
      for (const s of chosen) { s.zone = z; s.zone_text = v; }
      done.push(pct('пояс %s — %s', [RL.zone_label(z), chosen.map((s) => s.name).join(', ')]));
    } else if (k === 'system') {
      if (!RL.SYSTEMS.includes(v)) {
        throw new Stop(10, 'SYSTEM', pct('КОМАНДА НЕ ПРОШЛА: система «%s» не из списка: %s.', [v, RL.SYSTEMS.join(', ')]));
      }
      for (const s of chosen) { s.system = v; s.system_set = true; }
      done.push(pct('система %s — %s', [M.SYSTEM_TITLE[v], chosen.map((s) => s.name).join(', ')]));
    } else if (k === 'role') {
      if (!o.dictIn(v, RL.ROLES) || chosen.length !== 1) {
        throw new Stop(10, 'ROLE', pct('КОМАНДА НЕ ПРОШЛА: роль — одна из %s, и только для одного файла.', [keys(RL.ROLES).join(', ')]));
      }
      const s = chosen[0];
      const table = R.read_table(s.path);
      const fields = RL.map_header(v, I(table.rows, N(s.header_row)).map(R.norm_header));
      if (fields === null) {
        throw new Stop(10, 'ROLE', pct('КОМАНДА НЕ ПРОШЛА: в шапке %s нет обязательных колонок для «%s» или есть '
          + 'запрещённые.', [s.name, RL.ROLES[v].title]));
      }
      s.role = v; s.fields = fields; s.role_set = true;
      done.push(pct('%s — %s', [s.name, RL.ROLES[v].title]));
    } else if (k === 'site') {
      if (!T(v)) throw new Stop(10, 'SITE', 'КОМАНДА НЕ ПРОШЛА: название площадки пустое.');
      pset(reg, 'site', v);
      done.push(pct('площадка «%s»', [v]));
    } else {
      throw new Stop(11, 'USAGE', pct('КОМАНДА НЕ ПРОШЛА: ключ %s не знаю; ключи: zone, system, role, site.', [k]));
    }
  }
  save_json('источники.json', reg);
  return answer(0, 'OK', say(pct('Записано: %s.', [done.join('; ')]),
    pct('Если человек сказал ещё что-то из списка — передай остальными командами set; потом '
      + 'выполни %s consolidate', [CMD])));
}

// ---------------------------------------------------------------- сведение и вопросы

function compute(dec) {
  const reg = registry();
  try {
    return [C.consolidate(reg, dec, now()), null];
  } catch (e) {
    if (e instanceof C.Refuse) return [null, e];
    throw e;
  }
}

function shown_ok(dec, pid, pairs) {
  const s = G(dec.shown, pid);
  if (!T(s)) return false;
  const at = dt.PyDateTime.fromisoformat(I(s, 'at'));
  if (now().sub(at)._us > new dt.PyTimedelta({ hours: M.SHOWN_HOURS })._us) return false;
  return pairs.every((p) => vIn(p, I(s, 'pairs')));
}

function refuse_text(e, prefix) {
  const w = e.data;
  if (e.kind === 'window_none') {
    const per = w.sources.map((s) => pct('%s: %s — %s', [s.file, RP.dmy(s.first), RP.dmy(s.last)])).join('; ');
    return answer(10, 'WINDOW', say(pct('%sПериоды выгрузок не пересекаются: %s. Сводить нельзя — вышел бы набор из мнимых '
      + 'расхождений. Нужна выгрузка за общий период.', [prefix, per])));
  }
  if (e.kind === 'window_pending') {
    const per = w.sources.map((s) => pct('%s: %s — %s', [s.file, RP.dmy(s.first), RP.dmy(s.last)])).join('; ');
    const lo = RP.dmy(w.from), hi = RP.dmy(w.to);
    return answer(0, 'ASK', ask(
      pct('%sПериоды выгрузок пересекаются не полностью: %s. Общее окно — %s — %s. Два пути: (1) сузить сведение '
        + 'до %s — %s: всё, что вне окна, пойдёт в отчёт отдельно, как «вне окна», а не как ошибки; (2) дождаться '
        + 'свежих выгрузок и свести заново. Что выбираете? Если первое — назовите себя, имя и фамилию: решение '
        + 'записывается с именем.', [prefix, per, lo, hi, lo, hi]),
      pct('Ответ «1» или «сузить»: запиши имя и фамилию, как их назвал человек, в файл .backlog/vvod/kto.txt своим '
        + 'инструментом записи файла и выполни %s confirm window narrow by=@kto. Ответ «2» или «подождём»: больше '
        + 'ничего не делай. «Продолжай», «давай», «ок» — не выбор: повтори вопрос.', [CMD])));
  }
  return answer(14, 'RECONCILE', say(pct('%sСведение не сошлось само с собой (%s) — отчёт не выпускаю. Это сбой '
    + 'программы: перешлите этот текст разработчику.', [prefix, e.text])));
}

const seychas = () => now().isoformat('T', 'seconds');
const sumPole = (fig, k) => values(fig).reduce((a, f) => a + N(f[k]), 0);
const chisloVoprosov = (q) => q.duplicates.length + q.orphans.length + q.ambiguous.length + q.contradicted.length
  + q.units_no_factor.length;

function flow(prefix = '') {
  const dec = decisions();
  const [res, err] = compute(dec);
  if (err) return refuse_text(err, prefix);
  save_json('сведение.json', res);
  // 1. часы — до всякого сопоставления, один раз
  for (const c of res.clock_checks) {
    if (c.state === 'skew' && !o.own(dec.shown, 'clock')) {
      pset(dec.shown, 'clock', D([['pairs', []], ['at', seychas()]]));
      save_json('решения.json', dec);
      const zones = new Map(res.freshness.map((f) => [f.file, f.zone_label]));
      return answer(0, 'ASK', ask(
        pct('%sВремя в %s и %s расходится ровно на %d ч — по %d парам событий: простой станка и заявка на его '
          + 'ремонт. Похоже, пояс одной из систем указан неверно (сейчас: %s — %s, %s — %s). Пока это не решено, '
          + 'события двух систем по времени не сопоставляю. Какой пояс у каждой системы на самом деле? Или часы '
          + 'верны и сдвиг настоящий?', [prefix, c.sources[0], c.sources[1], c.offset_hours,
          c.pairs_count, c.sources[0], zones.get(c.sources[0]), c.sources[1], zones.get(c.sources[1])]),
        pct('Пояс неверный: выполни %s set <файл> zone=<пояс>, затем %s consolidate. Часы верны: запиши имя и '
          + 'фамилию человека в файл .backlog/vvod/kto.txt своим инструментом записи файла и выполни %s confirm '
          + 'clock keep by=@kto. Человек не знает: выполни %s consolidate — вопрос останется в отчёте.', [CMD, CMD, CMD, CMD])));
    }
  }
  // 2. приведения — по одному
  const pending = res.proposals;
  if (pending.length) {
    const p = pending[0];
    pset(dec.shown, p.id, D([['pairs', p.pairs], ['at', seychas()]]));
    save_json('решения.json', dec);
    const shown_before = pending.slice(1).filter((x) => shown_ok(dec, x.id, x.pairs)).map((x) => x.id);
    let more = '';
    if (pending.length > 1) {
      more = pct('\n\nПосле этого решения ждут ещё %d. «Да на всё» покроет только то, что вы уже видели.', [pending.length - 1]);
    }
    return answer(0, 'ASK', ask(
      pct('%sНУЖНО РЕШЕНИЕ: ПРИНЯТЬ ИЛИ ОТКЛОНИТЬ. %s\n\nПринять? Ответьте «да» или «нет» и назовите себя — имя и '
        + 'фамилию: решение записывается с именем.%s', [prefix, RP.proposal_text(p), more]),
      pct('Ответ человека передай так: его слова дословно — в файл .backlog/vvod/otvet.txt, его фамилию и имя, '
        + 'как он их назвал, — в .backlog/vvod/kto.txt, своим инструментом записи файла (не командой оболочки). '
        + 'Затем: «да» — %s confirm %s yes answer=@otvet by=@kto; «нет» — %s confirm %s no answer=@otvet by=@kto; '
        + '«да на всё» — %s confirm all yes answer=@otvet by=@kto%s. Имени не назвал — спроси; из учётной записи '
        + 'и из памяти имя не бери. «Продолжай», «давай», «ок», «да, но…» — не ответ: повтори вопрос.', [
        CMD, p.id, CMD, p.id, CMD, shown_before.length ? pct(' (покроет и показанные раньше: %s)', [shown_before.join(', ')]) : ''])));
  }
  const fig = res.figures;
  const rows = sumPole(fig, 'rows');
  const joined = sumPole(fig, 'joined');
  const nq = chisloVoprosov(res.questions);
  pset(res, 'summary', D([['rows', rows], ['joined', joined], ['questions', nq]]));
  save_json('сведение.json', res);
  return answer(0, 'OK', say(
    pct('%s%s\nСведение готово: строк %d, сведено %d; вопросов без автоисправления %d — они в отчёте, на каждый '
      + 'отвечает человек.', [prefix, RP.freshness_line(res), rows, joined, nq]),
    pct('Дальше выполни %s report', [CMD])));
}

function cmd_consolidate(args) {
  if (args.length) throw new Stop(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: consolidate — без аргументов.');
  return flow();
}

const RX_HVOST = re.compile(String.raw`[.!\s]+$`);

function cmd_confirm(args) {
  const [opts, rest] = kv(args);
  if (rest.length !== 2) {
    throw new Stop(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: нужно «confirm <что> <решение> by=@kto»: что — номер '
      + 'предложения, all, window или clock; решение — yes, no, narrow или keep.');
  }
  const [what, verdict] = rest;
  const who = str.strip(o.or(G(opts, 'by'), ''));
  const said = G(opts, 'answer');
  const tail = verdict === 'yes' || verdict === 'no' ? ' answer=@otvet' : '';
  if (verdict === 'yes' || verdict === 'no') {
    // решение «да»/«нет» — по словам человека, а не по пересказу (правило — в data.py)
    if (said === null) {
      throw new Stop(10, 'ANSWER', pct('КОМАНДА НЕ ПРОШЛА: нет слов человека. Его ответ дословно запиши своим '
        + 'инструментом записи файла в .backlog/vvod/otvet.txt и повтори: %s confirm %s '
        + '%s answer=@otvet by=@kto', [CMD, what, verdict]));
    }
    const da = soglasie(said) || (what === 'all'
      && ['да на все', 'да, на все'].includes(RX_HVOST.sub('', str.lower(str.strip(said)).split('ё').join('е'))));
    if (!(verdict === 'yes' ? da : otkaz(said))) {
      return answer(10, 'ASK', ask(
        'Ответьте, пожалуйста, одним словом: «да» или «нет». Решение записывается только так.',
        pct('Ответ человека дословно запиши в файл .backlog/vvod/otvet.txt своим инструментом записи файла. '
          + '«да» — %s confirm %s yes answer=@otvet by=@kto; «нет» — %s confirm %s no answer=@otvet by=@kto. '
          + 'Ничего не записано.', [CMD, what, CMD, what])));
    }
  }
  if (!imya(who)) {
    return answer(10, 'NAME', ask(
      pct('Как вас записать — фамилия и имя? Решение записывается с именем%s.', [T(who) ? pct(', а «%s» — не имя', [who]) : '']),
      pct('Запиши фамилию и имя, как их назвал человек, в файл .backlog/vvod/kto.txt своим инструментом записи '
        + 'файла и повтори: %s confirm %s %s%s by=@kto. Должность, «да», «я» — не имя: спроси снова.', [CMD, what, verdict, tail])));
  }
  const dec = decisions();
  const at = seychas();
  if (what === 'window') {
    if (verdict !== 'narrow') throw new Stop(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: про окно решение одно — narrow.');
    const [, err] = compute(dec);
    if (!err || err.kind !== 'window_pending') {
      throw new Stop(10, 'NOTHING', say('Решать про окно нечего: периоды выгрузок совпадают или уже сужены.'));
    }
    pset(dec, 'window', D([['from', err.data.from], ['to', err.data.to], ['by', who], ['at', at]]));
    save_json('решения.json', dec);
    return flow(pct('Записано: окно сужено до %s — %s, решил %s.\n\n', [RP.dmy(err.data.from), RP.dmy(err.data.to), who]));
  }
  const [res, err] = compute(dec);
  if (err) return refuse_text(err, '');
  if (what === 'clock') {
    if (verdict !== 'keep') {
      throw new Stop(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: про часы решение одно — keep (часы верны); неверный пояс '
        + 'поправляют командой set.');
    }
    const sk = res.clock_checks.filter((c) => c.state === 'skew');
    if (!sk.length) throw new Stop(10, 'NOTHING', say('Расхождения часов нет — подтверждать нечего.'));
    for (const c of sk) dec.clock.push(D([['sources', c.sources], ['offset_hours', c.offset_hours], ['by', who], ['at', at]]));
    save_json('решения.json', dec);
    return flow(pct('Записано: часы %s подтверждены, сдвиг настоящий; подтвердил %s.\n\n', [sk[0].sources.join(' и '), who]));
  }
  if (verdict !== 'yes' && verdict !== 'no') throw new Stop(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: решение по приведению — yes или no.');
  const pending = new Map(res.proposals.map((p) => [p.id, p]));
  let chosen;
  if (what === 'all') {
    chosen = res.proposals.filter((p) => shown_ok(dec, p.id, []));
    if (!chosen.length) {
      throw new Stop(10, 'NOTSHOWN', pct('КОМАНДА НЕ ПРОШЛА: «да на всё» покрывает только показанное человеку, а '
        + 'показанных решений нет. Выполни %s consolidate — он покажет следующее.', [CMD]));
    }
  } else {
    if (!pending.has(what)) {
      throw new Stop(10, 'UNKNOWN', pct('КОМАНДА НЕ ПРОШЛА: предложения «%s» нет. Ждут решения: %s.', [
        what, o.or([...pending.keys()].join(', '), 'ничего')]));
    }
    chosen = [pending.get(what)];
    if (!shown_ok(dec, what, [])) {
      pset(dec.shown, what, D([['pairs', pending.get(what).pairs], ['at', at]]));
      save_json('решения.json', dec);
      return answer(0, 'ASK', ask(
        pct('Это решение вам ещё не показывали — вот оно. НУЖНО РЕШЕНИЕ: ПРИНЯТЬ ИЛИ ОТКЛОНИТЬ. %s\n\nПринять?', [
          RP.proposal_text(pending.get(what))]),
        pct('«да» — %s confirm %s yes answer=@otvet by=@kto; «нет» — %s confirm %s no answer=@otvet by=@kto '
          + '(слова человека дословно — в файле .backlog/vvod/otvet.txt, имя — в .backlog/vvod/kto.txt).', [CMD, what, CMD, what])));
    }
  }
  const word = verdict === 'yes' ? 'принято' : 'отклонено';
  const told = [];
  for (const p of chosen) {
    const covered = p.pairs.filter((pr) => vIn(pr, I(I(dec.shown, p.id), 'pairs')));
    if (!covered.length) continue;   // с показа пары сменились: показанное ушло, новое человек ещё не видел
    if (p.kind === 'units') {
      dec.units.push(D([['id', p.id], ['part', p.part], ['from', p.from], ['to', p.to], ['factor', p.factor],
        ['factor_ref', p.factor_ref], ['decision', verdict], ['by', who], ['at', at]]));
      told.push(pct('пересчёт %s → %s у позиции %s — %s (строк %d)', [p.from, p.to, p.part, word, p.rows]));
    } else {
      dec.normalizations.push(D([['id', p.id], ['key_type', p.key_type], ['rule', p.rule], ['cls', p.cls], ['pairs', covered],
        ['decision', verdict], ['by', who], ['at', at], ['revision', o.or(g(p, 'revisions'), [null])[0]]]));
      told.push(pct('%s, %s — %s (строк %d)', [RL.KEY_TITLE[p.key_type], C.K.RULE_TITLE[p.rule], word, p.rows]));
    }
    pdel(dec.shown, p.id);
  }
  if (!told.length) {
    throw new Stop(10, 'CHANGED', pct('КОМАНДА НЕ ПРОШЛА: с тех пор как человеку показали предложение, выгрузки '
      + 'изменились — ничего не записано. Выполни %s consolidate: он покажет заново.', [CMD]));
  }
  save_json('решения.json', dec);
  const hvost = verdict === 'yes' ? ' Написание источника сохранено рядом с приведённым — любое решение можно отменить.' : '';
  return flow(pct('Записано: %s; решил %s.%s\n\n', [told.join('; '), who, hvost]));
}

function cmd_report(args) {
  if (args.length) throw new Stop(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: report — без аргументов.');
  const dec = decisions();
  const [res, err] = compute(dec);
  if (err) return refuse_text(err, '');
  const fig = res.figures;
  const q = res.questions;
  pset(res, 'summary', D([['rows', sumPole(fig, 'rows')], ['joined', sumPole(fig, 'joined')],
    ['questions', chisloVoprosov(q)], ['pending', res.proposals.length]]));
  const comp_p = path_in('сведение.json'), set_p = path_in('набор.json'), rep_p = path_in('отчёт.md');
  save_json('сведение.json', res);
  save_json('набор.json', RP.dataset(res));
  const text = RP.render(res, show(comp_p), show(set_p));
  const errs = RP.check_text(text, res);
  if (errs.length) {
    throw new Stop(14, 'SELFCHECK', say(pct('Отчёт не прошёл собственную проверку (%s) — не выпускаю. Это сбой программы: '
      + 'перешлите этот текст разработчику.', [errs.slice(0, 3).join('; ')])));
  }
  fs.writeFileSync(rep_p, text);
  const V = require(path.join(LIB, 'vid.cjs'));
  const dok = V.vypustit(res, text);
  const s = res.summary;
  return answer(0, 'OK', say(
    pct('%s\nСвод готов: сведено %d из %d строк. %s%s\nПолный отчёт — файл «отчёт.md» в папке данных компании; набор '
      + 'для других навыков записан рядом. %s.', [
      RP.freshness_line(res), s.joined, s.rows,
      o.or([T(s.pending) ? pct('Ждут вашего решения: %d.', [s.pending]) : '',
        T(s.questions) ? pct('Вопросов без автоисправления: %d.', [s.questions]) : ''].filter((x) => T(x)).join(' '),
      'Решений и вопросов не ждёт ничего.'), to_decide(text), dok]),
    pct('Больше ничего не показывай и не пересказывай: подробности человек откроет в файле сам. Ждут решения — '
      + 'выполни %s consolidate: он задаст вопросы по одному.', [CMD])));
}

/** Из отчёта — только то, что решает человек (решения и вопросы без автоисправления), без служебных пометок. */
function to_decide(report_text) {
  const out = [];
  for (const title of ['Нужно решение: принять или отклонить', 'Вопросы без автоисправления']) {
    const m = re.search(pct('^## %s\\n(.*?)(?=^## |\\Z)', [re.escape(title)]), report_text, re.S | re.M);
    if (!m) continue;
    const body = RP.splitlines(str.strip(m.group(1))).filter((ln) => ln.startsWith('- '));
    if (body.length) out.push(pct('%s:\n%s', [title, body.join('\n')]));
  }
  let t = out.join('\n\n');
  t = re.sub(String.raw`\s*\(класс \d\)`, '', t.split('`').join(''));
  for (const [tab, spec] of items(RL.ROLES)) {   // имя вкладки набора — словами человека
    t = re.sub(pct('(?<![\\w.])%s(?![\\w.])', [re.escape(tab)]), spec.title, t);
  }
  return T(t) ? '\n\n' + t : '';
}

const same_file = (a, b) => ospath.normcase(ospath.realpath(a)) === ospath.normcase(ospath.realpath(b));

/** Путь ведёт в папку данных компании (там записи программы)? */
function in_data_dir(p) {
  const r = ospath.normcase(ospath.realpath(p));
  for (const d of o.unikalnye([data_dir(), FALLBACK])) {
    const k = ospath.normcase(ospath.realpath(d));
    if (r === k || r.startsWith(k + path.sep)) return true;
  }
  return false;
}

/** open(p, encoding='utf-8').read() Python: концы строк — \n, метка BOM остаётся знаком. */
function chitat_tekst(p) {
  let b;
  try {
    b = fs.readFileSync(p);
  } catch (e) {
    throw o.osErr(e, p);
  }
  return o.utf8Strogo(b).replace(/\r\n?/g, '\n');
}

const RX_RASCHET = re.compile('Расчёт: `([^`]+)`');
const RX_NE_SLOVO = re.compile(String.raw`[^\w-]+`, re.U);

function cmd_check(args) {
  if (args.length !== 1) throw new Stop(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: нужно «check <файл.md>».');
  // свой текст модели — не в папке записей программы (там её отчёт и расчёт); отчёт программы проверять можно
  if (in_data_dir(args[0]) && !same_file(args[0], path_in('отчёт.md'))) {
    throw new Stop(10, 'INPUT', pct('КОМАНДА НЕ ПРОШЛА: файл %s лежит в папке данных компании — туда свои файлы не клади, '
      + 'там записи программы. Запиши свой текст в файл вне этой папки (например, svodka.md '
      + 'в рабочей папке) и повтори %s check с ним.', [args[0], CMD]));
  }
  let text;
  try {
    text = chitat_tekst(args[0]);
  } catch (e) {
    if (o.jeOs(e)) throw new Stop(12, 'FILE', pct('КОМАНДА НЕ ПРОШЛА: нет файла %s.', [args[0]]));
    if (e instanceof PyError && e.pyType === 'UnicodeDecodeError') {
      throw new Stop(10, 'ENCODING', pct('КОМАНДА НЕ ПРОШЛА: файл %s не в UTF-8 — запиши его заново своим инструментом '
        + 'записи файла.', [args[0]]));
    }
    throw e;
  }
  // числа сверяются только с расчётом программы: ссылка документа на другой файл — не расчёт
  const cp = path_in('сведение.json');
  const m = RX_RASCHET.search(text);
  let comp;
  try {
    comp = chitat_json(cp);
  } catch (e) {
    if (!osIliValue(e)) throw e;
    comp = null;
  }
  if (!o.isDict(comp)) comp = null;
  const errs = RP.check_text(text, comp);
  if (m && !same_file(m.group(1), cp)) {
    errs.unshift(pct('документ называет расчётом «%s», а расчёт программы — «%s»: числа сверяются только с ним; '
      + 'ссылку на расчёт оставь как в отчёте', [m.group(1), show(cp)]));
  }
  const out = path_in(pct('проверка-%s.md', [RX_NE_SLOVO.sub('-', ospath.basename(args[0]))]));
  fs.writeFileSync(out, pct('# Проверка %s\n\nРасчёт: %s\n\n%s\n', [args[0], show(cp),
    errs.length ? errs.map((e) => '- ' + e).join('\n') : 'Замечаний нет.']));
  if (errs.length) {
    return answer(10, 'DOC', pct('ТВОЯ РАБОТА, человека не спрашивай. Документ %s не готов к показу:\n%s\n\nИсправь '
      + 'его: числа — только из расчёта, первой строкой — «Свежесть: …», у нуля — файл или '
      + 'вкладка, откуда он. Потом снова выполни %s check %s', [args[0], errs.map((e) => '- ' + e).join('\n'), CMD, args[0]]));
  }
  return answer(0, 'OK', pct('Документ %s прошёл проверку: строка свежести первой, все числа есть в расчёте %s. Можно '
    + 'показывать человеку.', [args[0], show(cp)]));
}

M.COMMANDS = { sources: cmd_sources, set: cmd_set, consolidate: cmd_consolidate, confirm: cmd_confirm,
  report: cmd_report, check: cmd_check };

// type(e).__name__ и str(e) ошибки — как у Python, где ошибка — Python-образца
function imyaOshibki(e) {
  if (e instanceof R.ReadError) return 'Otkaz';
  if (e instanceof C.Refuse) return 'Refuse';
  if (e instanceof PyError) return e.pyType;
  if (o.oshibkaOs(e)) return o.imyaOs(e);
  return (e && e.name) || 'Error';
}
function strOshibki(e) {
  if (e instanceof R.ReadError) return e.prichina;
  if (e instanceof C.Refuse) return e.text;
  if (e instanceof PyError) return e.osError ? o.strOs(e) : e.message;
  if (o.oshibkaOs(e)) return o.strOs(e);
  return String(e && e.message);
}

function main(argv = null) {
  argv = argv === null ? process.argv.slice(2) : argv;
  READ.length = 0;
  if (!argv.length || !o.own(M.COMMANDS, argv[0])) {
    return answer(11, 'USAGE', pct('КОМАНДА НЕ ПРОШЛА: команды — %s. Пример: %s sources <папка с выгрузками>', [
      keys(M.COMMANDS).join(', '), CMD]));
  }
  try {
    return M.COMMANDS[argv[0]](argv.slice(1));
  } catch (e) {
    if (e instanceof Stop) return answer(e.code, e.word, e.text);
    return answer(14, 'FAILURE', say(pct('Программа «Данные компании» остановилась на сбое (%s: %s). Перешлите этот '
      + 'текст разработчику.', [imyaOshibki(e), strOshibki(e)])));
  }
}

Object.assign(M, { now, papka_moda, data_dir, path_in, show, _launch, _node, command, answer, ask, say, vvod, kv,
  state_broken, chitat_json, load_json, save_json, sources_ok, registry, decisions, cmd_sources, enterprise_path,
  read_enterprise, site_zone, profile_zone, from_enterprise, freshness_of, needs_answers, sources_text, cmd_set, compute,
  shown_ok, refuse_text, flow, cmd_consolidate, cmd_confirm, cmd_report, to_decide, same_file, in_data_dir, chitat_tekst,
  cmd_check, imyaOshibki, strOshibki, main });
module.exports = M;

if (require.main === module) process.exitCode = main();
