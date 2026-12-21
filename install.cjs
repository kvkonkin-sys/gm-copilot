'use strict';
// Установка GM Copilot одной командой — для ГигаКода и GigaCowork. Перенос install.py на JavaScript (эталон — install.py,
// сверка — js/sluchai/js-06-install стендом js/stend/sverka.cjs): те же шаги, тот же вывод, те же файлы.
//
//     GigaCowork:          ELECTRON_RUN_AS_NODE=1 "$GIGATOOL_NODE" install.cjs --da
//     ГигаКод и Терминал:  node install.cjs --da [--v-papku]
//
// Ключи — как у install.py: --da, --v-papku, --navyki=<папка навыков среды>, --obertka, --bez-obertki, --iz-cjs.
// И ключи прежнего входа install.cjs: kuda=<папка навыков среды> (то же, что --navyki), python=<полный путь к Python>.
//
// Лежит в корне архива рядом с папкой gm-copilot/ (навыки, программы, правила, словарь). Конвейера нет: навыки зовут свои
// программы сами. Рабочая папка — всегда та, что открыта в среде. Два режима (как в install.py):
// - по умолчанию — один пакет на машину: ~/.co-pilot/gm-copilot, навыки — в ~/.gigacode/skills и ~/.wsc/config/skills с
//   полными путями к нему; прежние установки в рабочих папках заменяются целиком (настройки и моды самой свежей
//   переносятся, их навыки убираются, папки пакетов и данные остаются);
// - --v-papku — пакет остаётся в папке архива, навыки — в .gigacode/skills этой папки.
// Порядок: вопрос «да» до первой записи; сверка кода с отпечатками (gm-copilot/CHECKSUMS.sha256); команда Python для
// навыков ({{python}}, gm-copilot/python.txt) и Node ({{node}}, nastroyka.json); навыки с путями этой машины; GigaCowork —
// те же навыки в его папке.
//
// Какой Python впишется в навыки (программы навыков пока на Python): python=<путь>, иначе ключ "python" в
// nastroyka.json пакета (того, куда ставим, затем архива), иначе стандартные места обёртки py.cjs — первый, что
// отвечает Python 3.10 или новее (как прежний вход install.cjs). Самому установщику Python не нужен.
//
// Программы на JS ({{node}} в навыках): в папке навыков среды (GigaCowork, ~/.wsc/config/skills) — встроенный Node,
// «ELECTRON_RUN_AS_NODE=1 "$GIGATOOL_NODE"»; в навыках ГигаКода — полный путь к Node в кавычках (node=<путь>, иначе тот,
// что запустил установку, а из GigaCowork — node из PATH и стандартных мест); та же строка — ключ "node" в
// nastroyka.json пакета (его читают permissions.cjs и launch.cjs). Правила разрешений набора установка не пишет — только
// снимает лишние (permissions.cjs, pochistit).
//
// В GigaCowork (в окружении есть $GIGATOOL_NODE) — как прежний вход install.cjs: ответ на вопрос — ключом --da
// (без него — вопрос человеку, код 0), навыки — в ~/.wsc/config/skills, программы на Python там — через обёртку py.cjs
// (не на Windows), после установки — путь Python в nastroyka.json пакета и самопроверка обёрткой.
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');

const I = module.exports;

const RAB = __dirname;  // папка архива: пакет, посылки модов, прежние поставки 5.x рядом
const ISTOCHNIK = path.join(RAB, 'gm-copilot');  // пакет из архива

// sovm (поведение Python): в пакете архива — backlog/tools/sovm (кладёт сборка); в исходниках — js/sovm репозитория
const SOVM = [path.join(ISTOCHNIK, 'backlog', 'tools', 'sovm', 'sovm.cjs'),
  path.join(RAB, '..', 'js', 'sovm', 'sovm.cjs')].find((p) => fs.existsSync(p));
const sovm = SOVM ? require(SOVM) : null;
const { re, str, json, ospath, dt, pyPrint, pyStr, PyError } = sovm || {};
const op = ospath;
const WIN = process.platform === 'win32';

// Куда ставится пакет и чья папка навыков ГигаКода — решает rezhim(): глобально — <дом>/.co-pilot/gm-copilot и
// <дом>/.gigacode/skills; с --v-papku — пакет архива на месте и .gigacode/skills папки архива.
let PAKET = ISTOCHNIK;
let KOREN = RAB;  // папка, в которой лежит пакет; её пишет метка навыка («папка»), по ней узнают живую установку
let NAVYKI_GK = path.join(RAB, '.gigacode', 'skills');
let GLOBALNO = false;
const COWORK = sovm ? op.expanduser(op.join('~', '.wsc', 'config')) : '';
const VHOD = 'co-pilot-start';
const NABOR = 'GM Copilot';  // имя набора; сборка набора GM меняет его на своё, как и VHOD, и папку пакета
// Прежние имена собраны из кусков: сборка переименовывает набор во всём тексте установщика, а прежнее должно остаться
// прежним, иначе установщик не узнает версию, которую обновляет.
const PAKET_6_0 = 'co-' + 'cpo';  // папка пакета банковского набора под прежним именем (6.0, 6.1)
const NAVYKI_6_0 = ['co-' + 'cpo-start', 'co-' + 'cpo-setup'];
// входы наборов, которые могут стоять на одной машине: в общей папке GigaCowork они не должны делить одни слова
const DVERI = { ['co-' + 'cpo-start']: 'Co-' + 'CPO', ['co-' + 'cib-start']: 'Co-' + 'CIB', 'co-pilot-start': 'GM Copilot' };
const SLOVA_DVERI = ['старт', '/старт', 'начать', 'начинаем работу', 'с чего начать', 'что ты умеешь', 'онбординг',
  'помощь', 'привет'];
const METKA = '.nabor.json';  // метка в папке поставленного навыка: какой набор, из какой рабочей папки, какой версии
// прежние навыки набора: основа конвейера 5.9.0, её примеры модов, имена GM Copilot до 6.0 (их место заняли новые)
const PREZHNIE_NAVYKI = ["co-pilot-conveyor", "co-pilot-conveyor-mods", "co-pilot-kb-start", "co-pilot-kb-context", "co-pilot-signals-hypotheses", "co-pilot-research-method", "co-pilot-base-search", "co-pilot-interview-review"];
const PREZHNIE_AGENTY = ['bz-basis-check', 'bz-doctor', 'bz-graph', 'bz-hyp-dedup', 'bz-layout-scan', 'bz-map-keeper',
  'bz-mod-analyst', 'bz-mod-builder', 'bz-neighbours', 'bz-review', 'bz-section-reader', 'bz-step',
  'bz-web-scout', 'bz-worker'];
// путь к поставке конвейера, вписанный в установленный навык: «…/<рабочая папка>/bz-conveyor-5.9.0/…»
const RX_POSTAVKA = sovm ? re.compile('(?:(?<=["`\'(\\s])|^)((?:[A-Za-z]:)?/[^"`\'\\n]*?)/(bz-conveyor-[\\w.]+)/', re.M) : null;
I.PREDEL_NAVYKA = 10240;  // байт: SKILL.md больше — среда его не загрузит
const PREDEL_PUTI = 150;  // Windows: путь файла — до 260 знаков; внутри пакета пути длиннее рабочей папки на сотню

// ---------------------------------------------------------------- поведение Python, которого нет в sovm

const sorted = (a) => a.slice().sort(json.cmpCodepoints);
const dlina = (s) => [...s].length;  // len() Python — в кодовых точках
const fmt = (f, ...a) => {  // '%s' и '%d' Python
  let i = 0;
  return f.replace(/%([sd%])/g, (_, c) => (c === '%' ? '%' : pyStr(a[i++])));
};
function islink(p) {
  try { return fs.lstatSync(p).isSymbolicLink(); } catch (e) { return false; }
}
function lexists(p) {
  try { fs.lstatSync(p); return true; } catch (e) { return false; }
}
// open(p, encoding='utf-8'[, errors='replace']).read(): концы строк — '\n', метка BOM остаётся знаком
function chitat(p, zamena) {
  const b = fs.readFileSync(p);
  let t;
  try {
    t = new TextDecoder('utf-8', { fatal: !zamena, ignoreBOM: true }).decode(b);
  } catch (e) {
    throw new PyError('UnicodeDecodeError', "'utf-8' codec can't decode bytes in " + p);
  }
  return t.replace(/\r\n?/g, '\n');
}
// open(p, 'w', encoding='utf-8', newline='\n').write(t)
function pisat(p, t) {
  fs.writeFileSync(p, t, 'utf8');
}
// json.load(f) из файла с текстом utf-8
const jsonIz = (p) => json.loads(chitat(p), { floats: 'tag' });
// str.splitlines()
const splitlines = (t) => {
  const out = t.split(/\r\n|[\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/);
  if (out[out.length - 1] === '') out.pop();
  return out;
};
// except OSError / except ValueError
const osOshibka = (e) => !!e && typeof e.code === 'string' && typeof e.errno === 'number';
const znachOshibka = (e) => !!e && ['ValueError', 'JSONDecodeError', 'UnicodeDecodeError', 'ModError']
  .includes(e.pyType);
const tekstOshibki = (e) => (e && e.message !== undefined ? String(e.message) : String(e));
const get = (d, k, def) => (d && typeof d === 'object' && Object.prototype.hasOwnProperty.call(d, k) ? d[k] : def);
// истинность Python
function pyBool(v) {
  if (v === null || v === undefined || v === false || v === '' || v === 0) return false;
  if (Array.isArray(v)) return v.length > 0;
  if (v instanceof Map || v instanceof Set) return v.size > 0;
  if (typeof v === 'object' && v.constructor === Object) return json.orderedKeys(v).length > 0;
  return true;
}
const isDict = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Map) &&
  (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);
// os.path.splitdrive
const splitdrive = (p) => {
  const [d, r, o] = op.splitroot(p);
  return [d, r + o];
};
// os.walk(top) списком: [[папка, [папки], [файлы]]] — для обхода целиком (без сокращения папок)
const obojti = (top) => [...op.walk(top)];
// glob.glob(<папка>/<шаблон>) одного уровня: «*» — любые знаки; имена с точкой в начале — только если шаблон с неё
// начинается; на Windows без учёта регистра. → полные пути по порядку listdir.
function glob1(papka, shablon) {
  let imena;
  try { imena = fs.readdirSync(papka); } catch (e) { return []; }
  const rx = new RegExp('^' + shablon.split('*').map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$',
    WIN ? 'is' : 's');
  return imena.filter((n) => rx.test(n) && (!n.startsWith('.') || shablon.startsWith('.'))).map((n) => op.join(papka, n));
}

function skazat(t) {
  pyPrint(t);
}

// ================================================================ часть 1: пакет — поиск, отпечатки, режим

function dlinnye_puti_vklyucheny() {
  // HKLM\SYSTEM\CurrentControlSet\Control\FileSystem, LongPathsEnabled = 1; не прочитать — нет
  try {
    const r = cp.spawnSync('reg', ['query', 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\FileSystem', '/v',
      'LongPathsEnabled'], { encoding: 'latin1', windowsHide: true, timeout: 10000 });
    return r.status === 0 && /LongPathsEnabled\s+REG_DWORD\s+0x0*1\s*$/m.test(String(r.stdout));
  } catch (e) {
    return false;
  }
}

/** Текст отказа, если на Windows путь рабочей папки не даст записать вложенные файлы; иначе ''. */
function put_slishkom_dlinnyy(rab = RAB, windows = null) {
  windows = windows === null ? WIN : windows;
  if (!windows || dlina(rab) <= PREDEL_PUTI || I.dlinnye_puti_vklyucheny()) return '';
  return fmt('Путь рабочей папки — %d знаков, а Windows записывает файлы с путём не длиннее 260 знаков: внутри установки\n' +
    '   пути на сотню знаков длиннее, и установка оборвётся на середине. Перенесите папку ближе к диску —\n' +
    '   например, C:\\gm-copilot — и запустите установку оттуда. Сейчас ничего не изменено.', dlina(rab));
}

/** Файлы пакета, не совпавшие с отпечатками: [[путь, что не так]]; отпечатков нет — [['CHECKSUMS.sha256', …]]. */
function rashozhdeniya(paket = ISTOCHNIK) {
  const mf = op.join(paket, 'CHECKSUMS.sha256');
  if (!op.isfile(mf)) return [['CHECKSUMS.sha256', 'нет файла']];
  const out = [];
  let stroki;
  try {
    stroki = splitlines(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(fs.readFileSync(mf)));
  } catch (e) {
    return [['CHECKSUMS.sha256', 'не читается']];
  }
  const rx = re.compile('^[0-9a-f]{64}  \\S');
  for (const stroka of stroki) {
    if (!str.strip(stroka)) continue;
    if (!rx.match(stroka)) return [['CHECKSUMS.sha256', 'испорчен']];
    const i = stroka.indexOf('  ');
    const [digest, rel] = [stroka.slice(0, i), stroka.slice(i + 2)];
    const p = op.join(paket, ...rel.split('/'));
    if (!op.isfile(p)) out.push([rel, 'нет файла']);
    else if (require('crypto').createHash('sha256').update(fs.readFileSync(p)).digest('hex') !== digest) {
      out.push([rel, 'изменён']);
    }
  }
  return out;
}

const KOD_PAKETA = ['backlog', 'intent-to-spec/tools', 'portfolio/tools'];  // где программы ищут лишний код

// пути из файла отпечатков (вторая часть строки); строка без двух пробелов — IndexError, как у Python
function putiOtpechatkov(mf) {
  return splitlines(chitat(mf)).filter((s) => str.strip(s)).map((s) => {
    const i = s.indexOf('  ');
    if (i < 0) throw new PyError('IndexError', 'list index out of range');
    return s.slice(i + 2);
  });
}

/** Файлы .py в папках кода пакета, которых нет в отпечатках: остались от прежней версии после распаковки поверх —
 * программы такой файл не запускают, установщик его удаляет. И свод rules/<x>.json без отпечатка, и папки программ в
 * tools/, где нет ни одного известного файла. → отсортированные пути от пакета. */
function lishniy_kod(paket = null) {
  paket = paket || PAKET;
  const izvestnye = new Set(putiOtpechatkov(op.join(paket, 'CHECKSUMS.sha256')));
  for (const k of I._modlib().otpechatki(paket).keys()) izvestnye.add(k);  // код стоящих модов — их
  const out = [];
  const rel = (k, f) => op.relpath(op.join(k, f), paket).split(op.SEP).join('/');
  for (const chast of KOD_PAKETA) {
    for (const [k, dd, ff] of op.walk(op.join(paket, ...chast.split('/')))) {
      dd.splice(0, dd.length, ...dd.filter((d) => d !== '__pycache__'));
      for (const f of ff) {
        const r = rel(k, f);
        if ((f.toLowerCase().endsWith('.py') || f.toLowerCase().endsWith('.pyw')) && !izvestnye.has(r)) out.push(r);
      }
    }
  }
  const rules = op.join(paket, 'backlog', 'rules');
  for (const f of op.isdir(rules) ? sorted(fs.readdirSync(rules)) : []) {
    const r = 'backlog/rules/' + f;
    if (f.toLowerCase().endsWith('.json') && op.isfile(op.join(rules, f)) && !izvestnye.has(r)) out.push(r);
  }
  const tools = op.join(paket, 'backlog', 'tools');
  for (const d of op.isdir(tools) ? sorted(fs.readdirSync(tools)) : []) {
    const pref = 'backlog/tools/' + d + '/';
    if (d === '__pycache__' || !op.isdir(op.join(tools, d)) || [...izvestnye].some((x) => x.startsWith(pref))) continue;
    for (const [k, , ff] of op.walk(op.join(tools, d))) {
      for (const f of ff) {
        const r = rel(k, f);
        if (!out.includes(r)) out.push(r);
      }
    }
  }
  return sorted(out);
}

/** Модуль пакета для установщика: из пакета архива (тот же код, что встанет), нет его там — из пакета установки. */
function _programma(imya) {
  for (const paket of [ISTOCHNIK, PAKET]) {
    const p = op.join(paket, 'backlog', 'tools', imya);
    if (op.isfile(p)) return p;
  }
  return op.join(ISTOCHNIK, 'backlog', 'tools', imya);
}

/** launch.cjs пакета архива — тот же разбор команды Python, что у программ: что запишем, то они и примут. */
function _launch() {
  return require(_programma('launch.cjs'));
}

/** modlib.cjs пакета архива — устройство модов: посылки, отпечатки, куски входа. */
function _modlib() {
  return require(_programma('modlib.cjs'));
}

/** [строка для python.txt, '' или почему не годится]. pythonw — берём python рядом: у pythonw нет вывода. */
function komanda_python(exe) {
  let [papka, imya] = op.split(exe);
  if (imya.toLowerCase().startsWith('pythonw')) {
    const ryadom = op.join(papka, imya.slice(0, 6) + imya.slice(7));
    if (op.isfile(ryadom)) exe = ryadom;
  }
  const launch = I._launch();
  const stroka = launch.python_dlya_obolochki(exe);
  return [stroka, launch.proverit_python(stroka)];
}

/** Куда ставить: глобально (по умолчанию) или в папку архива (--v-papku). → GLOBALNO. */
function rezhim(argv) {
  GLOBALNO = !argv.includes('--v-papku');
  if (GLOBALNO) {
    const dom = op.expanduser('~');
    KOREN = op.join(dom, '.co-pilot');
    PAKET = op.join(KOREN, op.basename(ISTOCHNIK));  // имя папки пакета сохраняется
    NAVYKI_GK = op.join(dom, '.gigacode', 'skills');
  } else {
    [PAKET, KOREN, NAVYKI_GK] = [ISTOCHNIK, RAB, op.join(RAB, '.gigacode', 'skills')];
  }
  return GLOBALNO;
}

function _odna(a, b) {
  try {
    return op.samefile(a, b);
  } catch (e) {
    return op.normcase(op.realpath(a)) === op.normcase(op.realpath(b));
  }
}

/** Одна папка, даже если её ещё нет на диске (тогда — по написанию пути). */
function _odna_papka(a, b) {
  if (op.exists(a) && op.exists(b)) return _odna(a, b);
  return op.normcase(op.abspath(a)) === op.normcase(op.abspath(b));
}

/** Метка поставленного навыка: {набор, папка, версия} или null (навык без метки — до 6.1 или чужой). */
function metka(papka_navyka) {
  try {
    const m = jsonIz(op.join(papka_navyka, METKA));
    return isDict(m) ? m : null;
  } catch (e) {
    if (osOshibka(e) || znachOshibka(e)) return null;
    throw e;
  }
}

function _versiya(papka) {
  try {
    return str.strip(chitat(op.join(papka, 'VERSION')));
  } catch (e) {
    if (osOshibka(e)) return '';
    throw e;
  }
}

const versiya_yadra = () => _versiya(PAKET);

/** Имена навыков ядра — из его отпечатков (skills/<навык>/…), а не из папки. */
function navyki_yadra(paket = null) {
  paket = paket || PAKET;
  const mf = op.join(paket, 'CHECKSUMS.sha256');
  if (!op.isfile(mf)) {  // исходники и тесты: отпечатков нет — навыки по папке
    const papka = op.join(paket, 'skills');
    return sorted(fs.readdirSync(papka).filter((x) => op.isdir(op.join(papka, x))));
  }
  return sorted([...new Set(putiOtpechatkov(mf).filter((r) => r.startsWith('skills/')).map((r) => r.split('/')[1]))]);
}

/** [папка навыков среды или null, через обёртку ли]. --navyki=<папка> — куда ставить навыки вместо
 * ~/.wsc/config/skills; --obertka — в навыки этой папки команда Python вписывается Node-обёрткой (launch.OBERTKA). */
function klyuchi_sredy(argv) {
  const a = argv.find((x) => x.startsWith('--navyki='));
  const navyki = a === undefined ? null : a.split('=').slice(1).join('=');
  return [navyki ? op.abspath(op.expanduser(navyki)) : null, argv.includes('--obertka')];
}

/** Вписывать ли в навыки папки kuda Node-обёртку вместо Python: папка навыков GigaCowork — по умолчанию не на Windows
 * (команда обёртки — для bash); --bez-obertki — Python напрямую и туда; --obertka — обёртка в любую папку среды. */
function obertka_dlya(kuda, obertka, argv, platform = null) {
  if (argv.includes('--bez-obertki')) return false;
  if (obertka) return true;
  return (platform || process.platform) !== 'win32' && _odna_papka(kuda, op.join(COWORK, 'skills'));
}

/** Обёртка, как её пишет установка в навыки среды: путь к py.cjs — полный, к пакету установки. */
function obertka_v_navykah() {
  return I._launch().obertka(op.join(PAKET, 'backlog', 'tools'));
}

/** Строки правил разрешений из настроек среды (ключи permission.bash, permissions.allow); нет — []. */
function _stroki_pravil(put) {
  let d;
  try {
    d = json.loads(chitat(put).replace(/^\ufeff/, ''), { floats: 'tag' });  // encoding='utf-8-sig'
  } catch (e) {
    if (osOshibka(e) || znachOshibka(e)) return [];
    throw e;
  }
  const out = [];
  if (isDict(d)) {
    const perm = get(d, 'permission', null);
    const bash = isDict(perm) ? get(perm, 'bash', null) : null;
    if (isDict(bash)) out.push(...json.orderedKeys(bash));
    const perms = get(d, 'permissions', null);
    const allow = isDict(perms) ? get(perms, 'allow', null) : null;
    if (Array.isArray(allow)) out.push(...allow.filter((x) => typeof x === 'string'));
  }
  return out;
}

/** Рабочие папки прежних установок набора на этой машине (пакет лежал в рабочей папке): из меток навыков в общих
 * папках навыков, из полных путей в правилах разрешений и папка архива, если в ней уже стоял пакет. Только те, где
 * пакет на месте; глобальный корень — не прежняя установка. → [папка]. */
function starye_ustanovki(kuda_sredy = null) {
  const imya = op.basename(ISTOCHNIK);
  const dom = op.expanduser('~');
  const kandidaty = [];
  for (const kuda of [kuda_sredy, op.join(COWORK, 'skills'), op.join(dom, '.gigacode', 'skills')]) {
    if (kuda && op.isdir(kuda)) {
      for (const n of sorted(fs.readdirSync(kuda))) {
        const m = metka(op.join(kuda, n));
        if (m && get(m, 'набор', null) === NABOR && pyBool(get(m, 'папка', null))) kandidaty.push(pyStr(m['папка']));
      }
    }
  }
  const rx = re.compile('((?:[A-Za-z]:)?/[^"]*?)/' + re.escape(imya) + '/(?:backlog|portfolio|intent-to-spec)/tools/');
  for (const put of [op.join(COWORK, 'opencode.json'), op.join(dom, '.gigacode', 'settings.json')]) {
    for (const s of _stroki_pravil(put)) {
      for (const m of rx.finditer(s.split('\\').join('/'))) kandidaty.push(m.group(1));
    }
  }
  if (op.isfile(op.join(RAB, imya, 'python.txt'))) kandidaty.push(RAB);
  const out = [];
  for (const p of kandidaty) {
    if (!op.isabs(p) || !op.isfile(op.join(p, imya, 'VERSION')) || _odna_papka(p, KOREN)) continue;
    if (!out.some((x) => _odna(p, x))) out.push(op.normpath(p));
  }
  return out;
}

// os.path.getmtime: секунды с дробью, как их считает Python (целые секунды + наносекунды * 1e-9)
function getmtime(p) {
  const ns = fs.statSync(p, { bigint: true }).mtimeNs;
  return Number(ns / 1000000000n) + Number(ns % 1000000000n) * 1e-9;
}

/** Самая свежая прежняя установка — по времени её последней установки (python.txt пишет каждая). */
function noveyshaya(starye) {
  const kogda = (p) => {
    for (const f of ['python.txt', 'VERSION']) {
      try {
        return getmtime(op.join(p, op.basename(ISTOCHNIK), f));
      } catch (e) {
        if (!osOshibka(e)) throw e;
      }
    }
    return 0;
  };
  if (!starye.length) return '';
  let luchshiy = starye[0];
  let v = kogda(luchshiy);
  for (const p of starye.slice(1)) {
    const k = kogda(p);
    if (k > v) [luchshiy, v] = [p, k];
  }
  return luchshiy;
}

// ---------------------------------------------------------------- Python для навыков (программы пока на Python)

const NUZHNA = [3, 10];  // как у прежнего входа install.cjs: Python 3.10 или новее

/** [мажор, минор] — версия Python по его ответу на --version; не запустился или ответил не как Python — null. */
function versiya(python) {
  let r;
  try {
    r = cp.spawnSync(python, ['--version'], { encoding: 'utf8', timeout: 30000, windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    return null;
  }
  if (r.error || r.status !== 0) return null;
  const m = /^Python (\d+)\.(\d+)/m.exec((r.stdout || '') + '\n' + (r.stderr || ''));
  return m ? [Number(m[1]), Number(m[2])] : null;
}

const goditsya = (v) => v[0] > NUZHNA[0] || (v[0] === NUZHNA[0] && v[1] >= NUZHNA[1]);

/** Из кандидатов [{put, otkuda}] — первый, что запустился и отвечает нужной версией; proba(put) → [мажор, минор] | null.
 * → {python, otkuda, versiya, otkazy}; python '' — ни один не годится. */
function vybrat(spisok, proba) {
  const otkazy = [];
  for (const k of spisok) {
    const v = (proba || versiya)(k.put);
    if (!v) {
      otkazy.push(k.put + ' — не запустился или ответил не как Python');
      continue;
    }
    if (goditsya(v)) return { python: k.put, otkuda: k.otkuda, versiya: v.join('.'), otkazy };
    otkazy.push(k.put + ' — Python ' + v.join('.') + ', нужен ' + NUZHNA.join('.') + ' или новее');
  }
  return { python: '', otkuda: '', versiya: '', otkazy };
}

const znachenie = (argv, klyuch) => {
  const a = argv.find((x) => x.startsWith(klyuch + '='));
  return a === undefined ? '' : a.slice(klyuch.length + 1);
};
const raskryt = (p) => (p === '~' || /^~[\\/]/.test(p) ? path.join(os.homedir(), p.slice(1)) : p);

/** Python для {{python}}: python=<путь>, nastroyka.json пакета (куда ставим, иначе архива), стандартные места py.cjs.
 * → {python, otkuda} или {otkaz: текст, kod}. Пропущенные кандидаты — в skazano. */
function naiti_python(argv, cel) {
  const py = require(_programma('py.cjs'));
  const svoy = znachenie(argv, 'python');
  if (svoy) {
    const p = raskryt(svoy);
    if (!path.isAbsolute(p) || !py.RX_IMYA.test(path.basename(p)) || !fs.existsSync(p)) {
      return { otkaz: 'python=' + svoy + ' — не полный путь к интерпретатору Python, который есть на диске. Сейчас ' +
        'ничего не изменено.', kod: 1 };
    }
    return { python: p, otkuda: 'python=', propushcheny: [] };
  }
  const k = py.kandidaty(fs.existsSync(path.join(cel, 'nastroyka.json')) ? cel : ISTOCHNIK);
  if (k.spisok[0] && k.spisok[0].otkuda === 'nastroyka.json') {
    return { python: k.spisok[0].put, otkuda: 'nastroyka.json', propushcheny: [] };
  }
  // GigaCowork запрещает запуск Python: версию не спрашиваем — берём первый, что есть на диске (его найдёт и обёртка)
  const v = vGigaCowork() ? I.vybrat(k.spisok, (p) => (op.isfile(p) ? NUZHNA : null)) : I.vybrat(k.spisok);
  if (!v.python) {
    return { otkaz: 'Python ' + NUZHNA.join('.') + ' или новее не найден.' + (v.otkazy.length ? ' Не годятся:\n' +
      v.otkazy.map((p) => '  ' + p).join('\n') : '') + '\nГде искал:\n' + k.iskal.map((p) => '  ' + p).join('\n') +
      '\nУкажите его полным путём: та же команда с python=<полный путь к python>. Сейчас ничего не изменено.',
    kod: py.KOD_NET_PYTHON };
  }
  return { python: v.python, otkuda: v.otkuda, propushcheny: v.otkazy };
}

// ================================================================ часть 2: перенос профиля и модов, прежние версии

// моды, которые ставил сам GM Copilot 5.x: поставка 5.9 с примерами и «Ходом работы», бэклог, постановка, словарь
const MODY_5 = new Set(["co-cfo", "co-cfo-2", "co-pilot", "fin-bro", "intent-to-spec", "liniya", "portfel", "regular-management", "slovar", "пример-mcp-база", "пример-разбор-интервью", "пример-шаблон-интента"]);
// моды личной поставки 5.9, которые с 6.0 живут в GM Copilot
const MODY_V_GM = ['co-cfo', 'co-cfo-2', 'fin-bro', 'liniya', 'regular-management'];

/** Имена папок пакета, которые носил набор с 6.0: прежнее банковское и нынешнее (у GM Copilot — только своё). */
function _pakety_6() {
  const svoe = op.basename(PAKET);
  return svoe !== 'gm-copilot' && svoe !== PAKET_6_0 ? [svoe, PAKET_6_0] : [svoe];
}

/** Моды поставки конвейера, которых GM Copilot 5.x не ставил (свои моды человека, моды коллег), — и снятые. */
function mody_cheloveka(postavka) {
  const mody = op.join(postavka, 'моды');
  const chuzhie = op.isdir(mody) ? fs.readdirSync(mody).filter((m) => op.isdir(op.join(mody, m)) && !MODY_5.has(m) &&
    m !== '_снятые') : [];
  const snyatye = op.join(mody, '_снятые');
  if (op.isdir(snyatye)) {
    for (const m of fs.readdirSync(snyatye)) {
      if (![...MODY_5].some((z) => re.match(re.escape(z) + '(?:$|-\\d)', m))) chuzhie.push('_снятые/' + m);
    }
  }
  return sorted(chuzhie);
}

/** [удалить, оставлено] — поставка GM Copilot 5.x в этой папке: bz-conveyor-* с модом бэклога или «Хода работы», без мода
 * GM Copilot и без модов человека, её установщик и отложенный вход основы. */
function staraya_postavka(rab = RAB) {
  const out = [];
  const ostavleno = [];
  for (const p of sorted(fs.readdirSync(rab))) {
    const d = op.join(rab, p);
    if (p.startsWith('bz-conveyor-') && op.isdir(d) && !islink(d)) {
      const mody = op.join(d, 'моды');
      if (op.isdir(op.join(mody, 'co-pilot'))) {  // поставка GM Copilot 5.9
        const svoi = mody_cheloveka(d);
        if (svoi.length) ostavleno.push([p, svoi]);
        else out.push(d);
      }
    }
  }
  if (out.length && !ostavleno.length) {
    const u = op.join(rab, 'ustanovit.py');
    if (op.isfile(u)) {
      if (chitat(u, true).includes('GM Co')) out.push(u);  // установщик GM Copilot 5.9
    }
    const v = op.join(rab, '.gigacode', 'vhod-co-cpo');
    if (op.isdir(v)) out.push(v);
  }
  return [out, ostavleno];
}

const METKA_5 = op ? op.join('.gigacode', '.gm-copilot-5-ubiraetsya') : '';  // 5.x была здесь: помнит и после обрыва
const METKA_5_PREZHNYAYA = op ? op.join('.gigacode', '.co-' + 'cpo-5-ubiraetsya') : '';  // она же под прежним именем

/** «Кисть» 1.x из её отдельного архива: папка kist/ в рабочей папке (у модуля «Кисти» её нет). */
function kist_1(rab = RAB) {
  return op.isfile(op.join(rab, 'kist', 'tools', 'kist.py'));
}

const KIST_1 = new Set(['README.md', 'nastroyka.json', 'skills', 'svod', 'tools']);  // что клали архивы «Кисти» 1.1–1.2
const KIST_1_SVOD = new Set(['kist.json', 'jira-banka.json', 'gmmc.json']);

/** В папке kist только то, что клал наш архив 1.x. */
function kist_1_netronuta(rab = RAB) {
  const d = op.join(rab, 'kist');
  try {
    if (!fs.readdirSync(d).every((x) => KIST_1.has(x)) ||
        !fs.readdirSync(op.join(d, 'svod')).every((x) => KIST_1_SVOD.has(x))) return false;
    const n = jsonIz(op.join(d, 'nastroyka.json'));
    return isDict(n) && json.orderedKeys(n).every((k) => k === 'profil');
  } catch (e) {
    if (e && e.code === 'ENOENT') return !op.exists(op.join(d, 'nastroyka.json'));
    if (osOshibka(e) || znachOshibka(e)) return false;
    throw e;
  }
}

/** Пакет под прежним именем (6.0 и 6.1 рядом с новым) или ''. Только наш: VERSION, отпечатки и навыки на месте. */
function staryy_paket(rab = RAB) {
  const p = op.join(rab, PAKET_6_0);
  if (!_pakety_6().includes(PAKET_6_0) || PAKET_6_0 === op.basename(PAKET) || !op.isdir(p)) return '';
  const nash = ['VERSION', 'CHECKSUMS.sha256', 'skills'].every((x) => op.exists(op.join(p, x)));
  return nash ? p : '';
}

/** Моды стоящего прежнего пакета, которых нет в этом: свой мод подразделения, мод коллег — их не удаляем. */
function chuzhie_mody(paket) {
  const d = op.join(paket, 'mods');
  const novye = new Set(op.isdir(op.join(PAKET, 'mods')) ? fs.readdirSync(op.join(PAKET, 'mods')) : []);
  return sorted((op.isdir(d) ? fs.readdirSync(d) : []).filter((m) => op.isdir(op.join(d, m)) && !novye.has(m)));
}

/** Ключи settings.json прежнего пакета (трекер, роль), которых нет в новом, — в новый. */
function perenesti_nastroyku(staryy) {
  let bylo;
  try {
    bylo = jsonIz(op.join(staryy, 'backlog', 'settings.json'));
  } catch (e) {
    if (osOshibka(e) || znachOshibka(e)) return;
    throw e;
  }
  if (!isDict(bylo)) return;
  const p = op.join(PAKET, 'backlog', 'settings.json');
  let stalo;
  try {
    stalo = jsonIz(p);
  } catch (e) {
    if (!(osOshibka(e) || znachOshibka(e))) throw e;
    stalo = {};
  }
  stalo = isDict(stalo) ? stalo : {};
  const est = json.orderedKeys(stalo);
  const dobavit = json.orderedKeys(bylo).filter((k) => !est.includes(k) && k !== 'profil');
  if (dobavit.length) {
    for (const k of dobavit) stalo[k] = bylo[k];
    json.setOrder(stalo, est.concat(dobavit));
    pisat(p, json.dumps(stalo, { ensureAscii: false }) + '\n');
  }
}

/** Моды, собранные навыком настройки (свой мод подразделения), в стоящем пакете: [имя]. */
function svoi_mody(paket) {
  const out = [];
  const mods = op.join(paket, 'mods');
  const puti = glob1(mods, '*').map((d) => op.join(d, 'MOD.json')).filter((p) => op.exists(p));
  for (const p of sorted(puti)) {
    const imya = op.basename(op.dirname(p));
    try {
      const m = jsonIz(p);
      if (!isDict(m)) out.push(imya);  // не словарь — AttributeError у Python: не наше решение, оставляем
      else if (get(m, 'источник', null) === 'настройка') out.push(imya);
    } catch (e) {
      if (!(osOshibka(e) || znachOshibka(e))) throw e;
      out.push(imya);
    }
  }
  return out;
}

const NE_KOPIROVAT = ['python.txt', 'nastroyka.json', 'backlog/settings.json'];  // своё у каждой установки; mods/ — тоже

// shutil.copyfile: только содержимое (время изменения — новое, как у Python; fs.copyFileSync на Windows его переносит)
function kopirovatFayl(iz, v) {
  fs.writeFileSync(v, fs.readFileSync(iz));
}

/** Пакет архива — в пакет установки (глобальный): файлы поверх, как распаковка поверх прежней версии. Профиль, моды,
 * python.txt и nastroyka.json установки не трогаются. Одна папка — ничего не делает. → сколько файлов. */
function skopirovat_paket(iz = null, v = null) {
  iz = iz || ISTOCHNIK;
  v = v || PAKET;
  if (_odna_papka(iz, v)) return 0;
  let n = 0;
  for (const [k, dd, ff] of op.walk(iz)) {
    dd.splice(0, dd.length, ...dd.filter((d) => d !== '__pycache__' && !(k === iz && d === 'mods')));
    for (const f of ff) {
      const rel = op.relpath(op.join(k, f), iz).split(op.SEP).join('/');
      if (NE_KOPIROVAT.includes(rel) || f.endsWith('.pyc')) continue;
      const cel = op.join(v, ...rel.split('/'));
      fs.mkdirSync(op.dirname(cel), { recursive: true });
      kopirovatFayl(op.join(k, f), cel);
      n += 1;
    }
  }
  return n;
}

/** В README.md пакета (вне отпечатков) — полный путь пакета вместо {{paket}}. */
function readme_puti() {
  const p = op.join(PAKET, 'README.md');
  let t;
  try {
    t = chitat(p);
  } catch (e) {
    if (osOshibka(e)) return;
    throw e;
  }
  if (t.includes('{{paket}}')) pisat(p, t.split('{{paket}}').join(PAKET.split('\\').join('/')));
}

/** Два файла с одним содержимым (нет или не читается — разные). */
function _odinakovye(a, b) {
  try {
    return fs.readFileSync(a).equals(fs.readFileSync(b));
  } catch (e) {
    if (osOshibka(e)) return false;
    throw e;
  }
}

function _mody_paketa(paket) {
  const ml = I._modlib();
  try {
    return ml.mody(paket);
  } catch (e) {
    if (ml.osIliZnachenie(e)) return [];
    throw e;
  }
}

/** zipfile.ZipFile(arhiv).extractall(kuda) — для архива мода, который только что упаковал modlib (без zip64). */
function raspakovat(arhiv, kuda) {
  const zlib = require('zlib');
  const buf = fs.readFileSync(arhiv);
  let e = buf.length - 22;
  while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw new PyError('BadZipFile', 'File is not a zip file');
  const n = buf.readUInt16LE(e + 10);
  let p = buf.readUInt32LE(e + 16);
  for (let i = 0; i < n; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new PyError('BadZipFile', 'Bad magic number for central directory');
    const metod = buf.readUInt16LE(p + 10);
    const szhat = buf.readUInt32LE(p + 20);
    const dlImeni = buf.readUInt16LE(p + 28);
    const lok = buf.readUInt32LE(p + 42);
    const imya = buf.slice(p + 46, p + 46 + dlImeni).toString('utf8');
    const nachalo = lok + 30 + buf.readUInt16LE(lok + 26) + buf.readUInt16LE(lok + 28);
    const chasti = imya.split('/').filter((c) => c && c !== '.' && c !== '..');
    const cel = op.join(kuda, ...chasti);
    if (imya.endsWith('/')) fs.mkdirSync(cel, { recursive: true });
    else {
      const dannye = buf.slice(nachalo, nachalo + szhat);
      fs.mkdirSync(op.dirname(cel), { recursive: true });
      fs.writeFileSync(cel, metod === 8 ? zlib.inflateRawSync(dannye) : dannye);
    }
    p += 46 + dlImeni + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
}

/** Настройки (backlog/settings.json), свои моды (собранные настройкой) и готовые моды (из архивов модов) прежнего
 * пакета — в глобальный, если в нём их нет. Мод переносится его же архивом: упаковать из прежнего, поставить в новый.
 * → [[что перенесено], [[что не перенесено, полный путь, почему]]]. Одинаковое с глобальным не названо. */
function perenesti_iz_staroy(staryy) {
  const ml = I._modlib();
  const out = [];
  const ne = [];
  const sIz = op.join(staryy, 'backlog', 'settings.json');
  const sV = op.join(PAKET, 'backlog', 'settings.json');
  if (op.isfile(sIz) && !op.isfile(sV)) {
    fs.mkdirSync(op.dirname(sV), { recursive: true });
    kopirovatFayl(sIz, sV);
    out.push('настройки (backlog/settings.json)');
  } else if (op.isfile(sIz) && !_odinakovye(sIz, sV)) {
    ne.push(['настройки', sIz, fmt('в общем пакете уже есть свои (%s)', sV)]);
  }
  const stoyat = _mody_paketa(PAKET);
  const est = new Map(stoyat.map((m) => [m['имя'], m]));
  const s = stoyat.find((m) => get(m, 'источник', null) === 'настройка');
  const svoyEst = s ? s['имя'] : '';
  for (const m of _mody_paketa(staryy)) {
    const imya = m['имя'];
    const svoy = get(m, 'источник', null) === 'настройка';
    const chto = svoy ? 'свой мод' : 'готовый мод';
    if (est.has(imya)) {  // в глобальном он уже стоит
      if (!_odinakovye(op.join(m.papka, 'CHECKSUMS.sha256'), op.join(est.get(imya).papka, 'CHECKSUMS.sha256'))) {
        ne.push([chto + ' ' + imya, m.papka, fmt('в общем пакете уже стоит мод с этим именем (%s)', est.get(imya).papka)]);
      }
      continue;
    }
    if (svoy && svoyEst) {  // свой мод — один на пакет: в глобальном он свой
      ne.push([chto + ' ' + imya, m.papka, 'в общем пакете уже есть свой мод ' + svoyEst]);
      continue;
    }
    const vrem = fs.mkdtempSync(op.join(os.tmpdir(), 'co-cib-perenos-'));
    try {
      const arhiv = ml.upakovat(staryy, imya, op.join(vrem, imya + '.zip'));
      raspakovat(arhiv, vrem);
      ml.postavit_posylku(op.join(vrem, ml.POSYLKA + imya), PAKET, versiya_yadra());
      out.push(chto + ' ' + imya);
    } catch (e) {
      if (!(ml.osIliZnachenie(e) || (e && e.pyType === 'BadZipFile'))) throw e;
      out.push(fmt('%s %s НЕ перенесён (%s) — %s', chto, imya, tekstOshibki(e), svoy ? 'соберите его заново навыком ' +
        'настройки' : 'распакуйте его архив рядом с install.cjs и запустите установку снова'));
    } finally {
      fs.rmSync(vrem, { recursive: true, force: true });
    }
  }
  return [out, ne];
}

/** Прежняя установка не самая свежая: из неё не переносится ничего. → [[что, полный путь, почему]]. */
function ne_iz_noveyshey(staryy) {
  const pochemu = 'переносится только из самой свежей прежней установки';
  const ne = [];
  const sIz = op.join(staryy, 'backlog', 'settings.json');
  const sV = op.join(PAKET, 'backlog', 'settings.json');
  if (op.isfile(sIz) && !_odinakovye(sIz, sV)) ne.push(['настройки', sIz, pochemu]);
  const est = new Map(_mody_paketa(PAKET).map((m) => [m['имя'], m]));
  for (const m of _mody_paketa(staryy)) {
    if (est.has(m['имя']) && _odinakovye(op.join(m.papka, 'CHECKSUMS.sha256'),
      op.join(est.get(m['имя']).papka, 'CHECKSUMS.sha256'))) continue;
    ne.push([(get(m, 'источник', null) === 'настройка' ? 'свой мод' : 'готовый мод') + ' ' + m['имя'], m.papka, pochemu]);
  }
  return ne;
}

// ================================================================ часть 3: навыки и самопроверка

const METKA_RAB = '{{rab}}';

/** В тексте навыка — метка рабочей папки: вписать её нельзя, рабочая папка — та, что открыта в среде. */
class MetkaRab extends Error {
  constructor(msg) {
    super(msg);
    this.name = 'MetkaRab';
  }
}

/** Пути этой машины в текст навыка — всегда полные, к пакету установки (PAKET). Рабочей папки ({{rab}}) в навыке
 * нет: метка осталась — MetkaRab. {{node}} — чем навык этой папки зовёт программу на JS (nodeDlya). */
function podstavit(tekst, python, papka_navyka, istochnik = '', node = 'node') {
  if (tekst.includes(METKA_RAB)) throw new MetkaRab(istochnik || papka_navyka);
  const zam = [['{{python}}', python], ['{{node}}', node], ['{{tools}}', op.join(PAKET, 'backlog', 'tools')],
    ['{{portfolio}}', op.join(PAKET, 'portfolio', 'tools')], ['{{glossary}}', op.join(PAKET, 'glossary')],
    ['{{its}}', op.join(PAKET, 'intent-to-spec')], ['{{modules}}', op.join(PAKET, 'modules')],
    ['{{paket}}', PAKET], ['{{skill}}', papka_navyka]];
  for (const [k, v] of zam) tekst = tekst.split(k).join(k !== '{{python}}' && k !== '{{node}}' ? v.split('\\').join('/') : v);
  return tekst;
}

/** Файлы .md навыков, где осталась метка {{rab}}: [путь] — проверка до всякой записи. */
function metki_rab(papki) {
  const out = [];
  for (const papka of papki) {
    for (const [k, , ff] of op.walk(papka)) {
      for (const f of ff) {
        if (!f.endsWith('.md')) continue;
        try {
          if (chitat(op.join(k, f), true).includes(METKA_RAB)) out.push(op.join(k, f));
        } catch (e) {
          if (!osOshibka(e)) throw e;
        }
      }
    }
  }
  return sorted(out);
}

function skazat_metka_rab(faily) {
  skazat('Установка остановлена: в навыках набора осталась метка {{rab}} — место для пути рабочей папки (' +
    faily.slice(0, 5).map((f) => f.split('\\').join('/')).join(', ') + '). Пакет\n' +
    '   ставится один на машину, а рабочая папка — та, что открыта в среде: вписать её в навык нельзя. Это ошибка\n' +
    '   сборки архива — сообщите тому, кто его прислал. Сейчас ничего не изменено.');
}

/** Удалить папку, файл или ссылку; ссылку — саму, не то, куда она ведёт. */
function ubrat(p) {
  let l;
  try { l = fs.lstatSync(p); } catch (e) { return; }
  if (l.isSymbolicLink()) {
    try { fs.unlinkSync(p); } catch (e) { fs.rmdirSync(p); }  // ссылка на папку в Windows снимается как папка
  } else if (l.isFile()) fs.unlinkSync(p);
  else if (l.isDirectory()) fs.rmSync(p, { recursive: true });
}

const KOPII = op ? op.join('~', '.co-pilot', 'backup') : '';  // свой навык человека с именем навыка набора — сюда
const _KOGDA = [];  // дата и время этой установки: одна папка копий на запуск

/** ~/.co-pilot/backup/<дата-время> этой установки (папки ещё может не быть). */
function papka_kopiy() {
  if (!_KOGDA.length) _KOGDA.push(dt.PyDateTime.now().strftime('%Y-%m-%d_%H-%M-%S'));
  return op.join(op.expanduser(KOPII), _KOGDA[0]);
}

/** Имя папки навыков для копии: от дома — .gigacode-skills, .wsc-config-skills; вне дома — три последние части. */
function imya_istochnika(kuda) {
  const a = op.abspath(kuda);
  const dom = op.expanduser('~');
  const rel = splitdrive(a)[0].toLowerCase() === splitdrive(dom)[0].toLowerCase() ? op.relpath(a, dom) : '..';
  const chasti = rel !== '.' && !rel.startsWith('..') ? rel.split(op.SEP) :
    splitdrive(a)[1].split(op.SEP).filter((x) => x).slice(-3);
  return chasti.join('-') || 'skills';
}

/** Свой навык человека, чьё имя заняло навык набора: не удалять — переложить целиком в
 * ~/.co-pilot/backup/<дата-время>/<папка навыков>/<навык>. → полный путь копии. */
function v_kopiyu(p) {
  const nachalo = op.join(papka_kopiy(), imya_istochnika(op.dirname(p)), op.basename(p));
  let cel = nachalo;
  for (let n = 2; lexists(cel); n++) cel = nachalo + '-' + n;
  fs.mkdirSync(op.dirname(cel), { recursive: true });
  try {
    fs.renameSync(p, cel);
  } catch (e) {
    if (e.code !== 'EXDEV') throw e;
    fs.cpSync(p, cel, { recursive: true });
    ubrat(p);
  }
  return cel;
}

/** Папка навыка без следа нашего набора (конвейера, пакета 6.x, метки, «Кисти» 1.x) — свой навык человека. */
function svoy_navyk(p) {
  return op.isdir(p) && !islink(p) && !nash_sled(p) && !nash_6(p) && metka(p) === null && !nash_kist_1(p);
}

// тексты файлов папки навыка (обход os.walk): [[путь, текст]]; не читается — пропуск
function teksty(papka, tolkoMd) {
  const out = [];
  for (const [k, , ff] of op.walk(papka)) {
    for (const f of ff) {
      if (tolkoMd && !f.toLowerCase().endsWith('.md')) continue;
      try {
        out.push([op.join(k, f), chitat(op.join(k, f), true)]);
      } catch (e) {
        if (!osOshibka(e)) throw e;
      }
    }
  }
  return out;
}

const NE_VIDNO = '?';
const RX_POSTAVKA_OTN = re ? re.compile('bz-conveyor-[\\w.]+/tools/bz\\.py') : null;

/** Рабочая папка живой установки, чью поставку конвейера зовёт установленный навык; ничей или установки нет — ''. */
function hozyain(papka_navyka) {
  let tekst = '';
  for (const [, t] of teksty(papka_navyka, true)) tekst += t.split('\\').join('/') + '\n';
  const polnye = [...RX_POSTAVKA.finditer(tekst)];
  for (const m of polnye) {
    if (op.isfile(op.join(m.group(1), m.group(2), 'tools', 'bz.py'))) return m.group(1);
  }
  if (!polnye.length && RX_POSTAVKA_OTN.search(tekst)) return NE_VIDNO;  // путь только от рабочей папки
  return '';
}

/** В навыке есть след конвейера (bz-conveyor-…, bz.py): прежний навык набора, а не свой навык человека. */
function nash_sled(papka_navyka) {
  const rx = re.compile('bz-conveyor-|bz\\.py');
  for (const [k, , ff] of op.walk(papka_navyka)) {
    for (const f of ff) {
      try {
        if (rx.search(chitat(op.join(k, f), true))) return true;
      } catch (e) {
        if (!osOshibka(e)) throw e;
      }
    }
  }
  return false;
}

/** Навык набора 6.x (прежняя установка): зовёт программы пакета <пакет>/backlog|portfolio|intent-to-spec;
 * rab — только навык этой рабочей папки. */
function nash_6(papka_navyka, rab = null) {
  const kuda = _pakety_6().map((p) => re.escape(p)).join('|');
  const pref = rab ? re.escape(op.abspath(rab).split('\\').join('/')) : '';
  const rx = re.compile(pref + '/(?:' + kuda + ')/(?:backlog|portfolio|intent-to-spec)/', WIN ? re.I : 0);
  for (const [k, , ff] of op.walk(papka_navyka)) {
    for (const f of ff) {
      try {
        if (rx.search(chitat(op.join(k, f), true).split('\\').join('/'))) return true;
      } catch (e) {
        if (!osOshibka(e)) throw e;
      }
    }
  }
  return false;
}

/** Навык «Кисти» 1.x, поставленный руками из её отдельного архива: зовёт tools/kist.py мимо пакета. */
function nash_kist_1(papka_navyka) {
  let t;
  try {
    t = chitat(op.join(papka_navyka, 'SKILL.md'), true);
  } catch (e) {
    if (osOshibka(e)) return false;
    throw e;
  }
  return t.includes('tools/kist.py') && !t.split('\\').join('/').includes('backlog/tools/kist.py');
}

/** В рабочей папке ещё стоит пакет этого набора — его навыки чужие для нашей установки и остаются. */
function zhivaya(rab) {
  return pyBool(rab) && _pakety_6().some((p) => op.isfile(op.join(rab, p, 'VERSION')));
}

/** Почему прежний навык в общей папке остаётся ('' — удаляем): он живой установки в другой папке; или он конвейера,
 * а чей — не видно, и в этой папке не стояло GM Copilot 5.x. */
function ostavit(papka_navyka, byla_staraya, rab = RAB, dvizhok_zdes = false) {
  const h = hozyain(papka_navyka);
  if (h === NE_VIDNO) {
    return byla_staraya && !dvizhok_zdes ? '' : 'он конвейера, чей — не видно: его может звать другая установка';
  }
  if (h && !_odna(h, rab)) return fmt('он установки в другой папке (%s), она жива', op.normpath(h));
  if (h && dvizhok_zdes) return 'его зовёт движок конвейера, который остаётся в этой папке';
  return '';
}

/** Папки gm-copilot/skills/<навык> прежней версии, которых нет в отпечатках этой: удалить. → [имена]. */
function ubrat_starye_navyki_yadra(paket = null) {
  paket = paket || PAKET;
  const yadra = new Set(navyki_yadra(paket));
  const papka = op.join(paket, 'skills');
  const out = [];
  for (const imya of op.isdir(papka) ? sorted(fs.readdirSync(papka)) : []) {
    if (!yadra.has(imya) && op.isdir(op.join(papka, imya))) {
      fs.rmSync(op.join(papka, imya), { recursive: true });
      out.push(imya);
    }
  }
  return out;
}

/** [[навык, папка-источник, куски входа]]: навыки ядра — с кусками активного мода, затем навыки стоящих модов. */
function istochniki_navykov() {
  const ml = I._modlib();
  const out = navyki_yadra().map((imya) => [imya, op.join(PAKET, 'skills', imya), ml.kuski(PAKET, imya)]);
  const yadra = new Set(out.map((x) => x[0]));
  for (const m of ml.mody(PAKET)) {
    for (const imya of get(m, 'навыки', [])) {
      const papka = op.join(m.papka, 'skills', imya);
      if (!yadra.has(imya) && op.isdir(papka)) out.push([imya, papka, new Map()]);
    }
  }
  return out;
}

/** Навык этой установки, который зовёт программу gm-copilot/backlog/tools/<x>.py, а её нет: навык снятого мода. */
function mertvyy_nash(papka_navyka) {
  const vid = (s) => {
    s = s.split('\\').join('/');
    return WIN ? s.toLowerCase() : s;
  };
  const kuda = vid(op.abspath(PAKET)) + '/backlog/tools/';
  const rx = re.compile(re.escape(kuda) + '(\\w+)\\.py');
  for (const [k, , ff] of op.walk(papka_navyka)) {
    for (const f of ff) {
      let t;
      try {
        t = vid(chitat(op.join(k, f), true));
      } catch (e) {
        if (osOshibka(e)) continue;
        throw e;
      }
      for (const m of rx.finditer(t)) {
        if (!op.isfile(op.join(PAKET, 'backlog', 'tools', m.group(1) + '.py'))) return true;
      }
    }
  }
  return false;
}

/** В навыке есть путь к поставке конвейера (полный или от рабочей папки), а не просто слово bz.py. */
function put_konveyera(papka_navyka) {
  for (const [, s0] of teksty(papka_navyka, false)) {
    const s = s0.split('\\').join('/');
    if (RX_POSTAVKA.search(s) || RX_POSTAVKA_OTN.search(s)) return true;
  }
  return false;
}

/** В текстах навыка — путь этой рабочей папки (целиком: C:/Work не совпадает с C:/Work2). */
function upominaet(papka_navyka, rab) {
  rab = str.rstrip(op.abspath(rab).split('\\').join('/'), '/') + '/';
  rab = WIN ? rab.toLowerCase() : rab;
  for (const [, s0] of teksty(papka_navyka, false)) {
    const s = s0.split('\\').join('/');
    if ((WIN ? s.toLowerCase() : s).includes(rab)) return true;
  }
  return false;
}

/** Рабочая папка, чей пакет 6.x зовёт навык без метки; не видно — ''. */
function hozyain_6(papka_navyka) {
  const kuda = _pakety_6().map((p) => re.escape(p)).join('|');
  const rx = re.compile('((?:[A-Za-z]:)?/[^"`\'\\n]*?)/(?:' + kuda + ')/(?:backlog|portfolio|intent-to-spec)/');
  for (const [, t] of teksty(papka_navyka, false)) {
    const m = rx.search(t.split('\\').join('/'));
    if (m) return m.group(1);
  }
  return '';
}

/** Входы двух наборов в одной папке навыков — у каждого слова со своим именем набора. → [наборы] или []. */
function razvesti_dveri(kuda) {
  const est = sorted(Object.keys(DVERI)).filter((imya) => op.isfile(op.join(kuda, imya, 'SKILL.md')))
    .map((imya) => [imya, DVERI[imya]]);
  if (est.length < 2) return [];
  const rx = re.compile('^description: ?(.*)$', re.M);
  for (const [imya, nabor] of est) {
    const s = op.join(kuda, imya, 'SKILL.md');
    let t;
    try {
      t = chitat(s);
    } catch (e) {
      if (osOshibka(e) || (e && e.pyType === 'UnicodeDecodeError')) continue;  // чужой файл не в UTF-8 — не трогаем
      throw e;
    }
    const m = rx.search(t);
    if (!m || m.group(1).startsWith('Вход набора') || ['>', '|', '"', "'"].includes([...m.group(1)].slice(0, 1).join(''))) {
      continue;  // уже разведён; или описание в кавычках или многострочное
    }
    let d = m.group(1);
    for (const w of SLOVA_DVERI) d = d.split('«' + w + '»').join('«' + w + ' ' + nabor + '»');
    d = 'Вход набора ' + nabor + '. ' + d;
    if (dlina(d) > 1024) {  // предел описания навыка: без приставки, слова с именем набора остаются
      const i = d.indexOf('. ');
      d = d.slice(i + 2);
    }
    pisat(s, t.slice(0, m.start(1)) + d + t.slice(m.end(1)));
  }
  return est.map((x) => x[1]);
}

const nashNabor = (m) => get(m, 'набор', null) === NABOR || (get(m, 'набор', null) === 'Co-' + 'CPO' &&
  _pakety_6().includes(PAKET_6_0));

/** Навыки пакета — в папку навыков среды с путями этой машины; прежние того же набора удаляются. Остаются: навык без
 * следа конвейера (свой навык человека), в общей папке — навык чужой установки (ostavit), в папке рабочей папки —
 * навыки живого движка здесь (dvizhok_zdes). rab — чья это папка навыков (по умолчанию KOREN). tolko_ubrat — новых
 * навыков не ставить, только убрать прежние набора и наши с теми же именами. → [навыки, [[оставленный, почему]]]. */
function postavit_navyki(kuda, python, o = {}) {
  const obshchaya = !!o.obshchaya;
  const byla_staraya = !!o.byla_staraya;
  const dvizhok_zdes = !!o.dvizhok_zdes;
  const snyat = o.snyat || [];
  const rab = o.rab || KOREN;
  const tolko_ubrat = !!o.tolko_ubrat;
  if (tolko_ubrat && !op.isdir(kuda)) return [[], []];
  fs.mkdirSync(kuda, { recursive: true });
  const istochniki = o.istochniki !== undefined && o.istochniki !== null ? o.istochniki : istochniki_navykov();
  const navyki = istochniki.map((x) => x[0]);
  const ostavleny = [];
  for (const imya of snyat) {  // навыки мода, которых в его новой версии нет
    const p = op.join(kuda, imya);
    const m = op.isdir(p) ? metka(p) : null;
    const chuzhoy = m !== null && pyBool(get(m, 'папка', null)) && !_odna(m['папка'], rab) && zhivaya(m['папка']);
    if (!navyki.includes(imya) && op.isdir(p) && !chuzhoy) ubrat(p);
  }
  for (const imya of sorted(fs.readdirSync(kuda))) {  // навыки снятого мода: зовут программы, которых уже нет
    const p = op.join(kuda, imya);
    if (!navyki.includes(imya) && op.isdir(p) && !islink(p) && mertvyy_nash(p)) ubrat(p);
  }
  for (const imya of sorted(fs.readdirSync(kuda))) {  // прежние навыки набора, которых в этой версии нет
    const p = op.join(kuda, imya);
    if (navyki.includes(imya) || !op.isdir(p) || islink(p)) continue;
    const m = metka(p);
    if (m !== null) {  // с 6.1 — по метке: наш и этой папки, или наш, а его установки больше нет
      const papka = pyStr(get(m, 'папка', null) || '');
      if (nashNabor(m) && (!papka || _odna(papka, rab) || !zhivaya(papka))) ubrat(p);
    } else if (nash_6(p, rab)) {  // до 6.1, этой рабочей папки
      ubrat(p);
    } else if (obshchaya && nash_6(p) && !zhivaya(hozyain_6(p))) {  // другой папки, а её пакета уже нет
      ubrat(p);
    } else if (!PREZHNIE_NAVYKI.includes(imya) && nash_sled(p) && put_konveyera(p)) {  // навык 5.x без поставки
      const h = hozyain(p);
      if ((h === '' && (!obshchaya || upominaet(p, RAB))) || (h === NE_VIDNO && !obshchaya && !dvizhok_zdes)) ubrat(p);
    }
  }
  for (const imya of PREZHNIE_NAVYKI) {
    const p = op.join(kuda, imya);
    if (!lexists(p)) continue;
    const papka = op.isdir(p) && !islink(p);
    if (navyki.includes(imya)) {  // имя прежней основы, которое теперь носит наш навык
      const chuzhoy = papka && nash_sled(p) && ((!obshchaya && dvizhok_zdes) ||
        (obshchaya && pyBool(ostavit(p, byla_staraya, RAB, dvizhok_zdes))));
      if (chuzhoy) {
        ostavleny.push([imya, 'ЗАМЕНЁН навыком GM Copilot с тем же именем — GM Copilot обновите до 5.9.0.32: ' +
          'у него свои имена навыков']);
      }
      continue;
    }
    if (papka && !nash_sled(p)) {
      ostavleny.push([imya, 'в нём нет следа нашего набора — похоже, это ваш навык с тем же именем']);
      continue;
    }
    if (!obshchaya && dvizhok_zdes) {
      ostavleny.push([imya, 'его зовёт движок конвейера, который остаётся в этой папке']);
      continue;
    }
    const pochemu = obshchaya && papka ? ostavit(p, byla_staraya, RAB, dvizhok_zdes) : '';
    if (pochemu) ostavleny.push([imya, pochemu]);
    else ubrat(p);
  }
  const ml = I._modlib();
  const uzhe = new Set(ostavleny.map((x) => x[0]));
  for (const [imya, iz, kuski] of istochniki) {  // папка, файл или ссылка с именем нашего навыка — на её место наш
    const p = op.join(kuda, imya);
    const svoy = !uzhe.has(imya) && svoy_navyk(p);
    if (tolko_ubrat) {  // прежняя установка в рабочей папке: наш навык — убрать, свой навык человека — нет
      if (lexists(p) && !svoy) ubrat(p);
      continue;
    }
    if (svoy) {  // свой навык человека не удаляется: копия целиком, путь — в отчёте
      ostavleny.push([imya, 'ЗАМЕНЁН навыком GM Copilot с тем же именем — похоже, это был ваш навык: он сохранён ' +
        'целиком в ' + v_kopiyu(p)]);
    }
    ubrat(op.join(kuda, imya));
    const v = op.join(kuda, imya);
    fs.mkdirSync(v);
    for (const f of sorted(fs.readdirSync(iz))) {
      if (!f.endsWith('.md')) continue;
      const t = I.podstavit(ml.otrisovat(chitat(op.join(iz, f)), kuski), python, v, op.join(iz, f), o.node);
      pisat(op.join(v, f), t);
    }
    const metkaD = json.setOrder({}, []);
    for (const [k, x] of [['набор', NABOR], ['папка', KOREN], ['версия', versiya_yadra()]]) metkaD[k] = x;
    json.setOrder(metkaD, ['набор', 'папка', 'версия']);
    pisat(op.join(v, METKA), json.dumps(metkaD, { ensureAscii: false }) + '\n');
  }
  if (tolko_ubrat) return [navyki, ostavleny];
  razvesti_dveri(kuda);
  return [navyki, ostavleny];
}

/** [[навык, байт]] — поставленные SKILL.md больше предела (PREDEL_NAVYKA). */
function bolshie_navyki(kuda, navyki, predel = null) {
  predel = predel === null ? I.PREDEL_NAVYKA : predel;
  const out = [];
  for (const imya of navyki) {
    const p = op.join(kuda, imya, 'SKILL.md');
    if (op.isfile(p) && fs.statSync(p).size > predel) out.push([imya, fs.statSync(p).size]);
  }
  return out;
}

/** Навыки, которые встанут, — до всякой записи: [[навык, папка-источник, [варианты кусков входа]]]. Ядро — из пакета
 * архива; моды — посылки рядом с install.cjs, моды пакета установки, моды самой свежей прежней установки. */
function navyki_do_zapisi(starye = []) {
  const ml = I._modlib();
  const mody = [];
  const est = new Set();
  const dobavit = (m) => {
    if (!est.has(get(m, 'имя', null))) {
      est.add(get(m, 'имя', null));
      mody.push(m);
    }
  };
  for (const posylka of ml.posylki(RAB)[0]) {
    let m;
    try {
      m = ml.proverit_posylku(posylka)[0];
    } catch (e) {
      if (ml.osIliZnachenie(e)) continue;
      throw e;
    }
    m.papka = posylka;
    dobavit(m);
  }
  const korni = [PAKET].concat(starye.length ? [op.join(noveyshaya(starye), op.basename(ISTOCHNIK))] : []);
  for (const koren of korni) {
    try {
      for (const m of ml.mody(koren)) dobavit(m);
    } catch (e) {
      if (!ml.osIliZnachenie(e)) throw e;
    }
  }
  const yadra = navyki_yadra(ISTOCHNIK);
  const bez = mody.filter((m) => !pyBool(get(m, 'профиль', null)));
  const sProf = mody.filter((m) => pyBool(get(m, 'профиль', null)));
  const out = [];
  for (const imya of yadra) {
    const baza = new Map();
    for (const m of bez) for (const [k, t] of ml._kuski_moda(m, imya)) baza.set(k, t);
    const varianty = [baza].concat(sProf.map((m) => {
      const v = new Map(baza);
      for (const [k, t] of ml._kuski_moda(m, imya)) v.set(k, t);
      return v;
    }));
    out.push([imya, op.join(ISTOCHNIK, 'skills', imya), varianty]);
  }
  for (const m of mody) {
    for (const imya of get(m, 'навыки', [])) {
      const papka = op.join(m.papka, 'skills', imya);
      if (!yadra.includes(imya) && !out.some((x) => x[0] === imya) && op.isdir(papka)) out.push([imya, papka, [new Map()]]);
    }
  }
  return out;
}

/** [[навык, байт]] — SKILL.md каждого навыка после подстановки путей этой машины для папки kuda, ещё не записанный
 * (наибольший из вариантов кусков). MetkaRab — метка {{rab}} в тексте. */
function razmery_do_zapisi(kuda, python, istochniki, node = 'node') {
  const ml = I._modlib();
  const out = [];
  for (const [imya, iz, varianty] of istochniki) {
    const s = op.join(iz, 'SKILL.md');
    if (!op.isfile(s)) continue;
    const t = chitat(s);
    const v = op.join(kuda, imya);
    out.push([imya, Math.max(...varianty.map((k) =>
      Buffer.byteLength(I.podstavit(ml.otrisovat(t, k), python, v, s, node), 'utf8')))]);
  }
  return out;
}

/** Размер навыков — до первой записи на диск. celi — [[папка навыков, команда Python, команда Node]].
 * → [[папка, [[навык, байт]]]] — только навыки больше PREDEL_NAVYKA. */
function bolshie_do_zapisi(celi, istochniki) {
  const out = [];
  for (const [kuda, python, node] of celi) {
    const bolshie = I.razmery_do_zapisi(kuda, python, istochniki, node).filter(([, b]) => b > I.PREDEL_NAVYKA);
    if (bolshie.length) out.push([kuda, bolshie]);
  }
  return out;
}

/** Свои навыки человека в папках навыков, чьи имена займут навыки набора: [полный путь]. */
function svoi_s_imenami(papki, imena) {
  const out = [];
  for (const kuda of papki) {
    if (!kuda || !op.isdir(kuda)) continue;
    for (const n of sorted([...new Set(imena)])) if (svoy_navyk(op.join(kuda, n))) out.push(op.join(kuda, n));
  }
  return out;
}

/** Отказ установки: какие навыки больше предела, их размер и что сделать. */
function skazat_bolshie(kuda, bolshie) {
  skazat(fmt('Установка остановлена: SKILL.md больше %d байт — среда такой навык не загрузит:\n%s\n' +
    '   Пути этой машины в навыке слишком длинные. %s', I.PREDEL_NAVYKA,
  bolshie.map(([n, b]) => fmt('   — навык %s: %d байт (%s)', n, b, op.join(kuda, n, 'SKILL.md'))).join('\n'),
  GLOBALNO ? 'Путь к домашней папке длинный — сообщите тому, кто прислал архив: навыку нужен запас.' :
    'Перенесите рабочую папку в папку с путём покороче (на Маке — прямо в домашней папке) или поставьте ' +
    'без --v-papku, и запустите установку снова.'));
}

/** Навыки установок этого набора в папку (метка: набор — этот или он же под прежним именем, папка — не папка
 * глобального пакета) в папках навыков. → [[папка, навык]]. */
function navyki_prezhnih(papki) {
  const out = [];
  for (const kuda of papki) {
    for (const n of kuda && op.isdir(kuda) ? sorted(fs.readdirSync(kuda)) : []) {
      const p = op.join(kuda, n);
      const m = metka(p) || {};
      if (!islink(p) && nashNabor(m) && pyBool(get(m, 'папка', null)) && !_odna_papka(pyStr(m['папка']), KOREN)) {
        out.push([kuda, n]);
      }
    }
  }
  return out;
}

/** Навыки установок в папку, что остались после глобальной установки навыков, — убрать. → [[папка, навык]]. */
function ubrat_navyki_prezhnih(papki) {
  const out = navyki_prezhnih(papki);
  for (const [kuda, n] of out) ubrat(op.join(kuda, n));
  return out;
}

/** Где искать навыки прежних установок: общие папки ГигаКода и GigaCowork и .gigacode/skills их рабочих папок. */
function papki_navykov_prezhnih(starye, navyki_sredy) {
  return [NAVYKI_GK, navyki_sredy || op.join(COWORK, 'skills')]
    .concat(starye.map((p) => op.join(p, '.gigacode', 'skills')));
}

let PYTHON_EXE = '';  // найденный Python (файл): его путь — в nastroyka.json в GigaCowork (обёртка py.cjs)
let NODE_EXE = '';  // Node для ГигаКода (файл); '' — не найден
let NODE_GK = 'node';  // {{node}} в навыках ГигаКода и ключ "node" в nastroyka.json: полный путь к Node в кавычках
const NODE_SREDY = 'ELECTRON_RUN_AS_NODE=1 "$GIGATOOL_NODE"';  // {{node}} в навыках среды: встроенный Node GigaCowork

// где Node бывает на машине, кроме PATH
const MESTA_NODE = WIN ? [path.join(process.env.ProgramFiles || 'C:\\Program Files', 'nodejs', 'node.exe'),
  path.join(process.env.LOCALAPPDATA || '', 'Programs', 'nodejs', 'node.exe')] :
  ['/usr/local/bin/node', '/opt/homebrew/bin/node', '/usr/bin/node'];

/** Node, которым ГигаКод будет звать программы на JS: node=<полный путь>; иначе тот, что запустил установку (если это
 * не встроенный Node GigaCowork — ГигаКод его не знает); иначе node из PATH и стандартные места. → путь или ''. */
function naiti_node(argv, env = process.env, electron = !!process.versions.electron) {
  const svoy = znachenie(argv, 'node');
  if (svoy) return raskryt(svoy);
  if (!electron) return process.execPath;
  const vPath = op.which('node');
  if (vPath) return op.abspath(vPath);
  return MESTA_NODE.find((p) => p && op.isfile(p)) || '';
}

/** Ключ "node" в nastroyka.json пакета — та же строка, что {{node}} в навыках ГигаКода (её берут permissions.cjs и
 * launch.cjs); прочие ключи файла остаются. */
function zapisat_node(node) {
  const f = op.join(PAKET, 'nastroyka.json');
  let n = {};
  try {
    n = JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\ufeff/, ''));
  } catch (e) {
    n = {};
  }
  if (!n || typeof n !== 'object' || Array.isArray(n)) n = {};
  n.node = node;
  fs.writeFileSync(f, JSON.stringify(n, null, 1) + '\n', 'utf8');
}

/** Правила разрешений набора с путями от рабочей папки и пропавших установок — снять (permissions.cjs поставленного
 * пакета, pochistit). Новых правил установка не пишет. → [[среда, снято, копия или почему]]. */
function pochistit_razresheniya() {
  const tools = op.join(PAKET, 'backlog', 'tools');
  try {
    // без модулей проверки permissions.cjs при загрузке завершает процесс (BL 12) — установщик так не обрывается
    for (const f of ['permissions.cjs', 'launch.cjs', 'integrity.cjs']) {
      if (!op.isfile(op.join(tools, f))) throw new PyError('FileNotFoundError', 'нет ' + f);
    }
    return require(op.join(tools, 'permissions.cjs')).pochistit().map((x) => [x[0], x[1], x[2]]);
  } catch (e) {  // разрешения не чистятся: установка не рушится, говорим
    return [['разрешения', -1, ((e && (e.pyType || e.name)) || 'Error') + ' ' + tekstOshibki(e)]];
  }
}

/** Что в рабочей папке уже стоит — до вопроса: человек видит, что заменится. → строки. */
function obzor(rab = RAB) {
  const out = [];
  const sp = staryy_paket(rab);
  if (sp) {
    out.push(fmt('%s %s — заменю на %s', 'Co-' + 'CPO', _versiya(sp) || '6.0', NABOR));
  } else if (_versiya(PAKET) && op.isfile(op.join(NAVYKI_GK, VHOD, 'SKILL.md'))) {
    out.push(fmt('%s уже стоит%s — обновлю до %s', NABOR, GLOBALNO ? fmt(' на этой машине (%s)', PAKET) : '',
      _versiya(ISTOCHNIK)));
  }
  for (const p of sorted(glob1(rab, 'bz-conveyor-*'))) {
    out.push(fmt('прежняя поставка на конвейере (%s) — уберу', op.basename(p)));
  }
  if (kist_1(rab)) out.push('«Кисть» 1.x, поставленная из отдельного архива (папка kist)');
  for (const [drugoy, imya] of [['gm-copilot', 'GM Copilot'], [PAKET_6_0, 'Co-' + 'CPO'], ['co-' + 'cib', 'Co-' + 'CIB']]) {
    if (!_pakety_6().includes(drugoy) && drugoy !== op.basename(PAKET) && op.isdir(op.join(rab, drugoy))) {
      out.push(fmt('в этой же папке лежит %s — его не трогаю; наборы лучше держать в разных папках: у их ' +
        'установщиков одно имя, install.cjs одного затирает другой', imya));
    }
  }
  return out;
}

class EOFError extends Error {}

/** input(podskazka): подсказка — в stdout, строка — со стандартного входа без конца строки; ввода нет — EOFError. */
function vvod(podskazka) {
  process.stdout.write(podskazka);
  const b = Buffer.alloc(1);
  const bajty = [];
  for (;;) {
    let n;
    try {
      n = fs.readSync(0, b, 0, 1, null);
    } catch (e) {
      if (e.code === 'EAGAIN') {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
        continue;
      }
      if (['EOF', 'EBADF', 'ENXIO', 'EINVAL', 'ENOTCONN'].includes(e.code)) n = 0;
      else throw e;
    }
    if (n === 0) {
      if (!bajty.length) throw new EOFError('EOF when reading a line');
      break;
    }
    if (b[0] === 0x0a) break;
    bajty.push(b[0]);
  }
  return Buffer.from(bajty).toString('utf8').replace(/\r$/, '');
}

// ---------------------------------------------------------------- установка

function main(argv) {
  if (!sovm || !fs.existsSync(path.join(ISTOCHNIK, 'skills'))) {
    process.stdout.write('Рядом с этим файлом нет папки gm-copilot: распакуйте архив целиком в рабочую папку и запустите ' +
      'снова.' + os.EOL);
    return 1;
  }
  const [navyki_sredy, obertka] = klyuchi_sredy(argv);
  const globalno = rezhim(argv);
  if (!op.isdir(op.join(ISTOCHNIK, 'skills'))) {
    skazat('Рядом с этим файлом нет папки gm-copilot: распакуйте архив целиком в рабочую папку и запустите снова.');
    return 1;
  }
  const nayden = naiti_python(argv, PAKET);  // Python для навыков: установщику он не нужен, программам — да
  if (nayden.otkaz) {
    skazat(nayden.otkaz);
    return nayden.kod;
  }
  for (const o of nayden.propushcheny) skazat('Пропущен: ' + o);
  PYTHON_EXE = nayden.python;
  NODE_EXE = naiti_node(argv);
  NODE_GK = NODE_EXE ? '"' + NODE_EXE.split('\\').join('/') + '"' : 'node';
  const dlinnyy = put_slishkom_dlinnyy(KOREN);
  if (dlinnyy) {
    skazat(dlinnyy);
    return 1;
  }
  const starye = globalno ? starye_ustanovki(navyki_sredy) : [];
  const naydeno = obzor();
  if (naydeno.length) {
    skazat(str.rstrip('В этой папке нашёл:\n' + naydeno.map((s) => '   — ' + s + '\n').join(''), '\n'));
  }
  if (starye.length) {
    skazat(fmt('Прежние установки %s в рабочих папках:\n%s\n   Их заменит общая: настройки, свои и готовые моды самой ' +
      'свежей перенесу (если в общей их нет), навыки\n   прежних установок уберу; папки пакетов и данные в них ' +
      'останутся.', NABOR, str.rstrip(starye.map((s) => '   — ' + s + '\n').join(''), '\n')));
  }
  // папка навыков GigaCowork (или --navyki) и команда Python в её навыках — до вопроса
  const kuda_sredy = navyki_sredy || op.isdir(COWORK) ? (navyki_sredy || op.join(COWORK, 'skills')) : null;
  const obertka_sredy = kuda_sredy ? obertka_dlya(kuda_sredy, obertka, argv) : false;
  const istochniki = navyki_do_zapisi(starye);
  const svoi = svoi_s_imenami([NAVYKI_GK, kuda_sredy], istochniki.map((x) => x[0]));
  const pravila_5 = '   Правила разрешений GM Copilot 5.x с путями от рабочей папки снимутся: конвейер 5.x будет спрашивать\n' +
    '   подтверждение на каждую команду.';
  if (globalno) {
    skazat(fmt('Поставить GM Copilot на эту машину? Пакет встанет в %s — один на машину, навыки — в %s (и в GigaCowork,\n' +
      '   если он есть), в них впишутся полные пути к пакету. Работает в любой рабочей папке — той, что открыта\n' +
      '   в среде. Прежние версии набора удалятся: навыки, код, поставка 5.x на конвейере в этой папке.\n' +
      '   Установка GM Copilot в рабочую папку на этой машине (если есть) перестанет работать: её навыки уйдут из\n' +
      '   общих папок навыков и из .gigacode её папки.\n%s\n' +
      '   Ваши данные (.backlog, .portfel, .bz, база знаний) остаются. Поставить пакет в эту папку, как прежде, —\n' +
      '   ключ --v-papku.', PAKET, NAVYKI_GK, pravila_5));
  } else {
    skazat(fmt('Поставить навыки GM Copilot в эту папку? Они встанут в .gigacode/skills (и в GigaCowork, если он есть), в них\n' +
      '   впишутся пути этой машины. Прежние версии набора в этой папке удалятся: навыки, код, поставка 5.x на конвейере.\n' +
      '%s\n' +
      '   Ваши данные (.backlog, .portfel, .bz, база знаний) остаются. Вернуть прежнюю — поставить её архив.', pravila_5));
  }
  if (svoi.length) {
    skazat(fmt('   Ваши навыки с теми же именами, что у навыков GM Copilot, — их место займут навыки набора, а сами они\n' +
      '   переедут целиком в %s (путь каждой копии назову):\n%s', papka_kopiy(), svoi.map((x) => '   — ' + x).join('\n')));
  }
  let otvet;
  try {
    otvet = argv.includes('--da') ? 'да' : str.strip(vvod('   Ответьте «да» или «нет»: ')).toLowerCase();
  } catch (e) {
    if (!(e instanceof EOFError)) throw e;
    if (obertka || argv.includes('--iz-cjs')) {  // вопрос задаёт агент среды, ответ — ключом --da
      skazat('   Спросите человека; на «да» повторите ту же команду с --da.');
      return 0;  // вопрос человеку — не сбой
    }
    skazat('   Ответить на вопрос здесь нельзя: запустите установку в Терминале сами — команда в «Первых шагах».');
    return 1;
  }
  if (!['да', 'yes', 'y', 'д'].includes(otvet)) {
    skazat('   Не ставлю и ничего не меняю. Запустите установку снова, когда решите.');
    return 1;
  }
  const plohie = rashozhdeniya();
  if (plohie.length) {
    skazat(fmt('Сверка кода не прошла — архив повреждён или правлен (%s). Распакуйте архив заново.',
      plohie.slice(0, 5).map((p) => p[0] + ' — ' + p[1]).join(', ')));
    return 1;
  }
  skazat('1. Код пакета сверен с отпечатками');
  const ml = I._modlib();
  const metki = metki_rab([op.join(ISTOCHNIK, 'skills'), op.join(PAKET, 'mods')]
    .concat(ml.posylki(RAB)[0].map((x) => op.join(x, 'skills'))));
  if (metki.length) {
    skazat_metka_rab(metki);
    return 1;
  }
  const [python, ne_tak] = komanda_python(PYTHON_EXE);
  if (ne_tak) {
    skazat(fmt('Этим Python навыки звать не смогут (%s): в пути к нему знаки & %% ! ^ $ или это не python. Поставьте Python\n' +
      '   в папку без этих знаков или запустите установку другим Python. Сейчас ничего не изменено.', ne_tak));
    return 1;
  }
  const python_sredy = obertka_sredy ? obertka_v_navykah() : python;
  let bolshie;
  try {  // размер навыков — до первой записи на диск
    bolshie = bolshie_do_zapisi([[NAVYKI_GK, python, NODE_GK]].concat(kuda_sredy ? [[kuda_sredy, python_sredy,
      NODE_SREDY]] : []), istochniki);
  } catch (e) {
    if (!(e instanceof MetkaRab)) throw e;
    skazat_metka_rab([e.message]);
    return 1;
  }
  if (bolshie.length) {
    for (const [kuda, b] of bolshie) skazat_bolshie(kuda, b);
    skazat('   Сейчас ничего не изменено.');
    return 1;
  }
  return ustanovit({ argv, globalno, navyki_sredy, starye, kuda_sredy, obertka_sredy, python, python_sredy, ml });
}

const oshibkaOs = (e) => {
  if (!osOshibka(e)) throw e;
  return tekstOshibki(e);
};

// main после вопроса и проверок до записи: пакет, моды, навыки, прежние версии, разрешения
function ustanovit(o) {
  const { argv, globalno, navyki_sredy, starye, kuda_sredy, obertka_sredy, python, python_sredy, ml } = o;
  let perenos = [];
  let ne_pereneseno = [];
  let iz_staroy = '';
  try {
    if (globalno) skazat(fmt('   Пакет — в %s: %d файлов', PAKET, skopirovat_paket()));
    pisat(op.join(PAKET, 'python.txt'), python + '\n');
    if (NODE_EXE) zapisat_node(NODE_GK);
    I.readme_puti();
    if (starye.length) {
      iz_staroy = op.join(noveyshaya(starye), op.basename(ISTOCHNIK));
      [perenos, ne_pereneseno] = perenesti_iz_staroy(iz_staroy);
      for (const p of starye) {
        if (!_odna(p, noveyshaya(starye))) ne_pereneseno = ne_pereneseno.concat(ne_iz_noveyshey(op.join(p, op.basename(ISTOCHNIK))));
      }
    }
  } catch (e) {
    skazat(fmt('Пакет поставить не получилось (%s): папку держит другая программа или нет прав. Закройте ГигаКод и ' +
      'GigaCowork и запустите установку снова.', oshibkaOs(e)));
    return 1;
  }
  skazat('2. Команда Python для навыков: ' + python);
  if (!NODE_EXE) {
    skazat('   Node для ГигаКода не найден — в его навыках программы на JS зовёт «node» по имени. Укажите полный путь:\n' +
      '   та же команда с node=<полный путь к node>.');
  }
  if (perenos.length) skazat(fmt('   Из прежнего пакета %s перенесено: %s', iz_staroy, perenos.join('; ')));
  if (ne_pereneseno.length) {
    skazat('   Из прежних установок НЕ перенесено — оно осталось на месте, перенесите сами, если нужно:\n' +
      ne_pereneseno.map((x) => fmt('   — %s: %s — %s', ...x)).join('\n'));
  }
  let snyat;
  try {
    snyat = ubrat_starye_navyki_yadra();  // навыки, которые прежняя версия ставила в ядре
  } catch (e) {
    skazat(fmt('Прежние навыки набора убрать не получилось (%s): закройте ГигаКод и GigaCowork и запустите установку ' +
      'снова.', oshibkaOs(e)));
    return 1;
  }
  const postavleny = [];
  const bylo = ml.aktivnyy(PAKET);
  const [posylki, ne_posylki] = ml.posylki(RAB);
  let stoyat;
  try {
    stoyat = ml.mody(PAKET).map((m) => m['имя']);
  } catch (e) {
    if (!(e instanceof ml.ModError || (e && e.pyType === 'ModError'))) throw e;
    stoyat = [];
  }
  for (const x of ne_posylki) {
    if (x.toLowerCase().endsWith('.zip')) {
      if (stoyat.some((s) => x.toLowerCase().startsWith((ml.POSYLKA + s).toLowerCase()))) continue;  // архив стоящего мода
      skazat(fmt('   Рядом лежит архив мода %s, но он не распакован — распакуйте его в эту папку и запустите ' +
        'установку снова.', x));
    } else {
      skazat(fmt('   Папка %s похожа на мод, но в ней нет MOD.json — распакуйте архив мода прямо в эту папку, рядом ' +
        'с install.cjs.', x));
    }
  }
  for (const posylka of posylki) {
    const imya_p = op.basename(posylka);
    let m;
    let prezhniy;
    try {
      const reg = op.join(ml.mods_dir(PAKET), imya_p.slice(ml.POSYLKA.length), 'MOD.json');
      try {
        prezhniy = jsonIz(reg);
      } catch (e) {
        if (!(osOshibka(e) || znachOshibka(e))) throw e;
        prezhniy = null;
      }
      m = ml.postavit_posylku(posylka, PAKET, versiya_yadra())[0];
    } catch (e) {
      if (!ml.osIliZnachenie(e)) throw e;
      const dlinno = dlina(op.abspath(posylka)) > 140;  // «Извлечь всё» вкладывает посылку ещё на уровень
      skazat(fmt('Мод из папки %s не поставлен: %s. Остальное ставлю дальше; прежняя версия этого мода, если ' +
        'стояла, остаётся.%s', imya_p, tekstOshibki(e), dlinno ? ' Путь к посылке длинный — Windows мог распаковать её ' +
        'не целиком: распакуйте архив мода прямо в эту папку, без вложенной папки.' : ''));
      continue;
    }
    if (isDict(prezhniy) && Array.isArray(get(prezhniy, 'навыки', null))) {
      snyat = snyat.concat(prezhniy['навыки'].filter((x) => !get(m, 'навыки', []).includes(x)));
    }
    postavleny.push(m);
  }
  const sProf = postavleny.slice().reverse().find((m) => pyBool(get(m, 'профиль', null)));
  const novyy = sProf ? sProf['профиль'] : null;
  let bitye = ml.problemy(PAKET, false);  // до включения профиля: битый мод не включается
  if (bitye.length) {
    skazat(fmt('Мод подразделения повреждён (%s). Распакуйте архив этого мода заново рядом с install.cjs и запустите ' +
      'установку снова (архив своего мода лежит в рабочей папке: gm-copilot-mod-<имя>-<дата>.zip); мод больше не ' +
      'нужен — удалите его папку в gm-copilot/mods и запустите установку. Сейчас навыки и настройка не менялись.',
    bitye.slice(0, 3).join('; ')));
    return 1;
  }
  let profil;
  try {
    profil = ml.vybrat_profil(PAKET, novyy);  // поставленный сейчас мод и включается
  } catch (e) {
    if (!(osOshibka(e) || (e && e.pyType === 'ModError'))) throw e;
    skazat(fmt('Мод в пакете не читается (%s). Распакуйте архив этого мода заново рядом с install.cjs и запустите ' +
      'установку снова; мод больше не нужен — удалите его папку в gm-copilot/mods и запустите установку.', tekstOshibki(e)));
    return 1;
  }
  bitye = ml.problemy(PAKET);
  if (bitye.length) {
    skazat(fmt('Мод подразделения повреждён (%s). Распакуйте архив этого мода заново рядом с install.cjs и запустите ' +
      'установку снова (архив своего мода лежит в рабочей папке: gm-copilot-mod-<имя>-<дата>.zip); мод больше не ' +
      'нужен — удалите его папку в gm-copilot/mods и запустите установку. Сейчас навыки не менялись.',
    bitye.slice(0, 3).join('; ')));
    return 1;
  }
  for (const m of postavleny) {
    skazat(fmt('   Мод %s %s поставлен: навыки — %s', get(m, 'название', null) || m['имя'], get(m, 'версия', ''),
      get(m, 'навыки', []).join(', ') || 'нет'));
  }
  if (profil) {
    const mp = ml.mod_profilya(PAKET, profil) || {};
    skazat(fmt('   Настройка подразделения: %s%s', get(mp, 'название', profil),
      bylo && str.casefold(bylo) !== str.casefold(profil) ? fmt(' (была — %s)', bylo) : ''));
  } else {
    // GM: настройки под подразделение нет
  }
  return ustanovit_navyki(Object.assign({}, o, { snyat }));
}

// навыки: прежние версии и поставка 5.x убираются, навыки ставятся в ГигаКод и GigaCowork, разрешения чистятся
function ustanovit_navyki(o) {
  const { globalno, navyki_sredy, starye, kuda_sredy, obertka_sredy, python, python_sredy, snyat } = o;
  const g = op.join(RAB, '.gigacode');
  const byli_prezhnih = globalno ? navyki_prezhnih(papki_navykov_prezhnih(starye, navyki_sredy)) : [];
  let lishnie, staroe, ostavlena, byla_staraya, v_gm, dvizhok_zdes, navyki, ostavleny_zdes, sp, sp_svoi;
  let kist_zamenena, kist_ostavlena;
  try {
    lishnie = lishniy_kod();
    for (const rel of lishnie) fs.unlinkSync(op.join(PAKET, ...rel.split('/')));  // код прежней версии
    const tools = op.join(PAKET, 'backlog', 'tools');
    const papki = [...op.walk(tools)].map((x) => x[0]).sort((a, b) => b.length - a.length);
    for (const k of papki) if (k !== tools && !fs.readdirSync(k).length) fs.rmdirSync(k);  // опустевшие папки
    for (const papka of sorted(glob1(op.join(PAKET, 'modules'), '*').map((d) => op.join(d, 'тесты'))
      .filter((p) => op.isdir(p)))) {  // тесты прежней версии
      for (const [k, , ff] of op.walk(papka)) {
        for (const f of ff) lishnie.push(op.relpath(op.join(k, f), PAKET).split(op.SEP).join('/'));
      }
      fs.rmSync(papka, { recursive: true, force: true });
    }
    [staroe, ostavlena] = staraya_postavka();
    const metka5 = op.join(RAB, METKA_5);
    byla_staraya = staroe.length > 0 || op.isfile(metka5) || op.isfile(op.join(RAB, METKA_5_PREZHNYAYA));
    if (staroe.length) {
      fs.mkdirSync(g, { recursive: true });
      fs.writeFileSync(metka5, '');
    }
    v_gm = sorted([...new Set(staroe.filter((p) => op.isdir(op.join(p, 'моды')))
      .flatMap((p) => fs.readdirSync(op.join(p, 'моды'))).filter((m) => MODY_V_GM.includes(m)))]);
    for (const p of staroe) ubrat(p);
    // движок конвейера остаётся в этой папке (GM Copilot или 5.x с модами человека) — его навыки и агенты не наши
    const dvizhok = (papka) => glob1(papka, 'bz-conveyor-*').some((d) => op.isfile(op.join(d, 'tools', 'bz.py')));
    dvizhok_zdes = dvizhok(RAB);
    [navyki, ostavleny_zdes] = postavit_navyki(NAVYKI_GK, python, { obshchaya: globalno, byla_staraya, dvizhok_zdes,
      snyat, node: NODE_GK });
    if (globalno) {  // .gigacode папки архива и прежних установок: наши навыки там задвоили бы общие
      ostavleny_zdes = ostavleny_zdes.concat(postavit_navyki(op.join(g, 'skills'), python, { dvizhok_zdes, snyat, node: NODE_GK,
        rab: RAB, tolko_ubrat: true })[1]);
      for (const papka of starye) {
        if (!_odna(papka, RAB) && op.isdir(op.join(papka, '.gigacode', 'skills'))) {
          postavit_navyki(op.join(papka, '.gigacode', 'skills'), python, { snyat, rab: papka, tolko_ubrat: true, node: NODE_GK,
            dvizhok_zdes: dvizhok(papka) });
        }
      }
    }
    for (const a of dvizhok_zdes ? [] : PREZHNIE_AGENTY) {  // агенты основы: им больше некого обслуживать
      const p = op.join(g, 'agents', a + '.md');
      if (op.isfile(p)) fs.unlinkSync(p);
    }
    sp = staryy_paket();  // GM Copilot 6.0 под прежним именем: его навыки уже убраны, код — следом (свой мод — нет)
    sp_svoi = sp ? sorted([...new Set(svoi_mody(sp).concat(chuzhie_mody(sp)))]) : [];
    if (sp) perenesti_nastroyku(sp);
    if (sp && !sp_svoi.length) {
      ubrat(sp);
      // распакованная посылка прежнего имени — копия мода, что стоит теперь под новым; другие не трогаем
      const stoyat_teper = new Set(op.isdir(op.join(PAKET, 'mods')) ? fs.readdirSync(op.join(PAKET, 'mods')) : []);
      for (const p of glob1(RAB, PAKET_6_0 + '-mod-*')) {
        if (op.isdir(p) && stoyat_teper.has([...op.basename(p)].slice(PAKET_6_0.length + 5).join(''))) ubrat(p);
      }
    }
    kist_zamenena = kist_1() && navyki.includes('kist');  // «Кисть» 1.x уступает место модулю «Кисти»
    kist_ostavlena = kist_zamenena && !kist_1_netronuta();
    if (kist_zamenena && !kist_ostavlena) ubrat(op.join(RAB, 'kist'));
  } catch (e) {
    if (e instanceof MetkaRab) {
      skazat_metka_rab([e.message]);
      return 1;
    }
    skazat(fmt('Навыки поставить не получилось (%s): папку держит другая программа или нет прав. Закройте ГигаКод\n' +
      '   и GigaCowork и запустите установку снова.', oshibkaOs(e)));
    return 1;
  }
  if (lishnie.length) skazat(fmt('   Код прежней версии, которого нет в этой, удалён: %d файлов', lishnie.length));
  if (staroe.length) {
    skazat('   Прежняя версия набора (5.x на конвейере) в этой папке удалена: ' + staroe.map((p) => op.basename(p)).join(', '));
  }
  if (v_gm.length && op.basename(PAKET) !== 'gm-copilot') {
    skazat(fmt('   Навыки прежней поставки %s теперь входят в GM Copilot — поставьте его в отдельную папку, если они ' +
      'нужны.', v_gm.join(', ')));
  }
  if (sp && sp_svoi.length) {
    skazat(fmt('   Прежний пакет %s не удаляю: в нём ваш мод — %s. Соберите его заново навыком настройки и удалите ' +
      'папку сами.', op.basename(sp), sp_svoi.join(', ')));
  } else if (sp) {
    skazat(fmt('   Прежний пакет %s удалён — его заменил %s.', op.basename(sp), NABOR));
  }
  if (kist_ostavlena) {
    skazat('   «Кисть» 1.x заменена модулем «Кисти», но папку kist не удаляю: в ней не только файлы архива (свой профиль ' +
      'или правки). Перенесите нужное и удалите папку сами.');
  } else if (kist_zamenena) {
    skazat('   «Кисть» 1.x (папка kist) заменена модулем «Кисти»; периметр и история в .backlog/kist остались.');
  } else if (kist_1()) {
    skazat('   «Кисть» 1.x (папка kist) оставлена: модуля «Кисти» в этом архиве нет.');
  }
  for (const [papka, svoi] of ostavlena) {
    skazat(fmt('   Прежнюю версию GM Copilot (%s) не удаляю: в ней ваши моды — %s. Перенесите их и удалите папку сами.',
      papka, svoi.join(', ')));
  }
  for (const [imya, pochemu] of ostavleny_zdes) {
    skazat(fmt('   Навык %s в .gigacode %s.', imya, pochemu.startsWith('ЗАМЕНЁН') ? pochemu : 'оставлен: ' + pochemu));
  }
  if (starye.length) {
    skazat(fmt('   Прежние установки остались на месте — папки пакетов и данные: %s. Их навыки убраны;\n' +
      '   папку %s в них удалите сами, когда убедитесь, что всё на месте.',
    starye.map((p) => op.join(p, op.basename(ISTOCHNIK))).join(', '), op.basename(ISTOCHNIK)));
  }
  const rx = re.compile('\\{\\{\\w+\\}\\}');
  const ostalos = [];
  for (const n of navyki) {  // все файлы навыка, не только SKILL.md
    for (const f of fs.readdirSync(op.join(NAVYKI_GK, n))) if (rx.search(chitat(op.join(NAVYKI_GK, n, f)))) ostalos.push(n);
  }
  if (ostalos.length) {
    skazat('   В навыках остались неподставленные пути: ' + ostalos.join(', '));
    return 1;
  }
  let bolshie = bolshie_navyki(NAVYKI_GK, navyki);
  if (bolshie.length) {
    skazat_bolshie(NAVYKI_GK, bolshie);
    return 1;
  }
  skazat(fmt('3. Навыки — в %s: %d — %s', globalno ? NAVYKI_GK : op.join('.gigacode', 'skills'), navyki.length,
    navyki.join(', ')));
  return ustanovit_sredu(Object.assign({}, o, { navyki, byla_staraya, dvizhok_zdes, byli_prezhnih }));
}

// навыки GigaCowork, навыки прежних установок, разрешения — и итог
function ustanovit_sredu(o) {
  const { globalno, navyki_sredy, starye, kuda_sredy, obertka_sredy, python_sredy, snyat, byla_staraya, dvizhok_zdes,
    byli_prezhnih } = o;
  if (kuda_sredy) {
    let postavleny_sredy;
    let ostavleny;
    try {
      [postavleny_sredy, ostavleny] = postavit_navyki(kuda_sredy, python_sredy, { obshchaya: true, byla_staraya,
        dvizhok_zdes, snyat, node: NODE_SREDY });
    } catch (e) {
      if (e instanceof MetkaRab) {
        skazat_metka_rab([e.message]);
        return 1;
      }
      skazat(fmt('Навыки GigaCowork поставить не получилось (%s): закройте GigaCowork и запустите установку снова.',
        oshibkaOs(e)));
      return 1;
    }
    const bolshie = bolshie_navyki(kuda_sredy, postavleny_sredy);
    if (bolshie.length) {
      skazat_bolshie(kuda_sredy, bolshie);
      return 1;
    }
    skazat(fmt('4. GigaCowork: навыки в %s%s. Перезапустите GigaCowork и откройте в нём %s', kuda_sredy,
      obertka_sredy ? ' (Python — через Node-обёртку py.cjs)' : '', globalno ? 'свою рабочую папку.' : 'эту папку: ' + RAB));
    for (const [imya, pochemu] of ostavleny) {
      skazat(fmt('   Навык %s %s.', imya, pochemu.startsWith('ЗАМЕНЁН') ? pochemu : 'оставлен: ' + pochemu));
    }
  } else {
    skazat('4. GigaCowork на этой машине не найден — ставим только для ГигаКода.');
  }
  if (globalno) {  // установки в папку заменены целиком: их навыки, которых нет в этом наборе, — тоже убрать
    try {
      ubrat_navyki_prezhnih(papki_navykov_prezhnih(starye, navyki_sredy));
    } catch (e) {
      skazat(fmt('   Навыки прежних установок убрать не получилось (%s): закройте ГигаКод и GigaCowork и запустите ' +
        'установку снова.', oshibkaOs(e)));
      return 1;
    }
    const obshchie = papki_navykov_prezhnih([], navyki_sredy);
    for (const kuda of sorted([...new Set(byli_prezhnih.map((x) => x[0]))])) {  // и заменённые тем же именем, и убранные
      const imena = byli_prezhnih.filter((x) => x[0] === kuda).map((x) => x[1]);
      // в общей папке замена — там же; в .gigacode рабочей папки — общие навыки ГигаКода (~/.gigacode/skills)
      const gde = obshchie.includes(kuda) ? kuda : NAVYKI_GK;
      const novye = imena.filter((n) => op.isfile(op.join(gde, n, 'SKILL.md')));
      const bez = imena.filter((n) => !novye.includes(n));
      skazat(fmt('   Навыки прежних установок в %s убраны: %d%s%s', kuda, imena.length,
        novye.length ? fmt(' (%d заменены навыками общего пакета с теми же именами)', novye.length) : '',
        bez.length ? '; без замены: ' + bez.join(', ') : ''));
    }
  }
  for (const [sreda, n, kopiya] of I.pochistit_razresheniya()) {
    if (n) {
      skazat(fmt('   Разрешения %s: %s', sreda, n > 0 ? fmt('снято правил набора с путями от рабочей папки или ' +
        'пропавших установок — %d (копия настроек — %s)', n, kopiya) : 'не почищены — ' + kopiya));
    }
  }
  for (const m of [METKA_5, METKA_5_PREZHNYAYA]) {  // установка дошла до конца — помнить, что здесь был 5.x, незачем
    try {
      fs.unlinkSync(op.join(RAB, m));
    } catch (e) {
      if (!osOshibka(e)) throw e;
    }
  }
  skazat(fmt('\nДальше: откройте %s в ГигаКоде или GigaCowork и напишите в чате «старт».',
    globalno ? 'свою рабочую папку' : 'эту папку'));
  return 0;
}

// ---------------------------------------------------------------- вход из командной строки

/** GigaCowork: $GIGATOOL_NODE задаёт сама среда (в Терминале он пуст). */
const vGigaCowork = (env = process.env) => !!env.GIGATOOL_NODE;

/** Ключи для main: kuda=<папка> — это --navyki=<папка>; в GigaCowork — как прежний вход install.cjs: --iz-cjs (без --da —
 * вопрос человеку, код 0), --navyki (по умолчанию ~/.wsc/config/skills), --obertka не на Windows (команда — для bash). */
function klyuchi(argv, env = process.env) {
  const args = argv.slice();
  const kuda = znachenie(argv, 'kuda');
  if (kuda && !args.some((a) => a.startsWith('--navyki='))) args.push('--navyki=' + path.resolve(raskryt(kuda)));
  if (vGigaCowork(env)) {
    if (!args.some((a) => a.startsWith('--navyki='))) {
      args.push('--navyki=' + path.join(os.homedir(), '.wsc', 'config', 'skills'));
    }
    if (!WIN && !args.includes('--obertka')) args.push('--obertka');
    if (!args.includes('--iz-cjs')) args.push('--iz-cjs');
  }
  return args;
}

const STROKA_README = 'Установлено на этой машине';

/** Строка самопроверки в README.md пакета (вне отпечатков): прежняя заменяется, остальной текст не трогается. */
function zapisat_readme(paket, node, data = new Date()) {
  const f = path.join(paket, 'README.md');
  const dd = String(data.getDate()).padStart(2, '0') + '.' + String(data.getMonth() + 1).padStart(2, '0') + '.' +
    data.getFullYear();
  const stroka = STROKA_README + ': ' + dd + ', Node: ' + node;
  let t = '';
  try {
    t = fs.readFileSync(f, 'utf8');
  } catch (e) {
    t = '# ' + path.basename(paket) + '\n';
  }
  const rx = new RegExp('^' + STROKA_README + ':.*$', 'm');
  t = rx.test(t) ? t.replace(rx, stroka) : t.replace(/\n*$/, '\n\n') + stroka + '\n';
  fs.writeFileSync(f, t, 'utf8');
  return stroka;
}

/** Самопроверка в GigaCowork — только Node, тем же, что ставил (Python там под запретом среды): готовность набора
 * readiness.cjs поставленного пакета из текущей папки; в наборе без неё (GM Copilot) — сверка кода integrity.cjs.
 * Прошла — строка «Установлено на этой машине» в README.md пакета. → код выхода (0 — прошла). */
function samoproverka(paket, rab = process.cwd()) {
  const tools = path.join(paket, 'backlog', 'tools');
  const gotov = path.join(tools, 'readiness.cjs');
  const env = Object.assign({}, process.env, { ELECTRON_RUN_AS_NODE: '1' });
  const f = (p) => p.replace(/\\/g, '/');
  let args;
  if (fs.existsSync(gotov)) {
    args = [gotov];
    skazat('\nСамопроверка: ' + NODE_SREDY + ' "' + f(gotov) + '"');
  } else {
    const integrity = path.join(tools, 'integrity.cjs');
    args = ['-e', 'require(process.argv[1]).verify(); process.stdout.write("BL 0 integrity -\\n");', integrity];
    skazat('\nСамопроверка: сверка кода пакета (' + f(integrity) + ')');
  }
  const r = cp.spawnSync(process.execPath, args, { cwd: rab, env, encoding: 'utf8', timeout: 120000,
    windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const out = r.stdout || '';
  if (out) process.stdout.write(out.endsWith('\n') ? out : out + '\n');
  const stroka = out.split(/\r?\n/)[0] || '';
  const m = /^[A-Z]{2} \d+ \S+ (\S+)/.exec(stroka);
  if (m && m[1] !== '-') {
    try {
      const otvet = fs.readFileSync(path.isAbsolute(m[1]) ? m[1] : path.join(rab, m[1]), 'utf8');
      process.stdout.write('Ответ программы:\n' + otvet + (otvet.endsWith('\n') ? '' : '\n'));
    } catch (e) { /* файла ответа нет — его нет и в выводе */ }
  }
  const protokol = /^[A-Z]{2} (\d+) (\S*)/.exec(stroka);
  // «BL 10 papka» — программа отказала: запущена из папки пакета, а не из рабочей папки (ревью 11.12)
  if (r.error || !protokol || protokol[1] === '12' || protokol[2] === 'papka') {
    skazat('Самопроверка не прошла: ' + (r.error ? 'Node не запустил программу (' + r.error.message + ')' :
      !protokol ? 'программа не ответила строкой протокола' + (r.stderr ? ':\n' + r.stderr.trim() : '') :
        protokol[2] === 'papka' ? 'программа запущена не из рабочей папки (' + stroka + ') — откройте свою рабочую ' +
          'папку и повторите установку оттуда' : 'код пакета не сверился (' + stroka + ')') + '. README не тронут.');
    return r.status || 1;
  }
  skazat('README.md пакета: ' + zapisat_readme(paket, f(process.execPath)) + '\n\nСамопроверка прошла.');
  return 0;
}

/** Установка целиком; в GigaCowork после неё — путь Python в nastroyka.json пакета (обёртка py.cjs навыков, ещё не
 * перенесённых на JS) и самопроверка одним Node (samoproverka) из текущей папки. */
function zapusk(argv) {
  const args = klyuchi(argv);
  const kod = I.main(args);
  if (kod !== 0 || !args.includes('--da') || !vGigaCowork()) return kod;
  const f = path.join(PAKET, 'nastroyka.json');  // путь, которым установка прошла, — обёртке на каждый вызов навыка
  let n = {};
  try {
    n = JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\ufeff/, ''));
  } catch (e) {
    n = {};
  }
  if (!n || typeof n !== 'object' || Array.isArray(n)) n = {};
  n.python = PYTHON_EXE.replace(/\\/g, '/');
  fs.writeFileSync(f, JSON.stringify(n, null, 1) + '\n', 'utf8');
  process.stdout.write('nastroyka.json: python = ' + n.python + '\n');
  const ks = samoproverka(PAKET);
  if (ks !== 0) {
    process.stdout.write('Навыки поставлены, но самопроверка не прошла (код ' + ks + ') — её вывод выше.\n');
    return ks;
  }
  return 0;
}

Object.assign(I, {
  RAB, ISTOCHNIK, COWORK, VHOD, NABOR, PAKET_6_0, NAVYKI_6_0, DVERI, SLOVA_DVERI, METKA, PREZHNIE_NAVYKI,
  PREZHNIE_AGENTY, RX_POSTAVKA, PREDEL_PUTI, KOD_PAKETA, METKA_RAB, MetkaRab, NE_VIDNO, MODY_5, MODY_V_GM, KIST_1,
  KIST_1_SVOD, NE_KOPIROVAT, NUZHNA, EOFError,
  skazat, dlinnye_puti_vklyucheny, put_slishkom_dlinnyy, rashozhdeniya, lishniy_kod, _programma, _launch, _modlib,
  komanda_python, rezhim, _odna, _odna_papka, metka, _versiya, versiya_yadra, navyki_yadra, klyuchi_sredy, obertka_dlya,
  obertka_v_navykah, _stroki_pravil, starye_ustanovki, getmtime, noveyshaya, versiya, vybrat, naiti_python,
  _pakety_6, mody_cheloveka, staraya_postavka, kist_1, kist_1_netronuta, staryy_paket, chuzhie_mody,
  perenesti_nastroyku, svoi_mody, skopirovat_paket, readme_puti, _odinakovye, _mody_paketa, raspakovat,
  perenesti_iz_staroy, ne_iz_noveyshey,
  podstavit, metki_rab, skazat_metka_rab, ubrat, papka_kopiy, imya_istochnika, v_kopiyu, svoy_navyk, hozyain, nash_sled,
  nash_6, nash_kist_1, zhivaya, ostavit, ubrat_starye_navyki_yadra, istochniki_navykov, mertvyy_nash, postavit_navyki,
  put_konveyera, upominaet, hozyain_6, razvesti_dveri, bolshie_navyki, navyki_do_zapisi, razmery_do_zapisi,
  bolshie_do_zapisi, svoi_s_imenami, skazat_bolshie, navyki_prezhnih, ubrat_navyki_prezhnih, papki_navykov_prezhnih,
  pochistit_razresheniya, naiti_node, zapisat_node, NODE_SREDY, MESTA_NODE, obzor, vvod, main, vGigaCowork, klyuchi,
  zapusk, samoproverka, zapisat_readme, STROKA_README,
  sostoyanie: () => ({ PAKET, KOREN, NAVYKI_GK, GLOBALNO, PYTHON_EXE, NODE_EXE, NODE_GK }),
});

if (require.main === module) process.exitCode = zapusk(process.argv.slice(2));
