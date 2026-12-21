'use strict';
// Разрешить навыкам бэклога запускать свои команды без вопроса — или снять разрешение. Перенос permissions.py на
// JavaScript (эталон — permissions.py, сверка — js/sluchai/js-05-vhod стендом js/stend/sverka.cjs). Имена, ответы,
// коды и файлы — те же.
//
//     node tools/permissions.cjs          — разрешить
//     node tools/permissions.cjs snyat    — снять
//
// Пишет узкие правила только для своих программ, не общий YOLO:
//   GigaCowork — ~/.wsc/config/opencode.json, permission.bash["<префикс>"] и ["<префикс> *"] = "allow";
//   GigaCode   — ~/.gigacode/settings.json, permissions.allow += "Bash(<префикс>)", "Bash(<префикс> *)".
// Префикс — ровно та строка, которой навык зовёт программу, и полный путь к входной программе .cjs — только из
// отпечатков пакета (launch.vhody и «Ход работы»): подложенный в tools/ файл разрешения не получит.
//
// Чем отличается от permissions.py — запускатель в правиле (план переноса, раздел 8.5):
// - GigaCowork — только встроенный Node: «ELECTRON_RUN_AS_NODE=1 "$GIGATOOL_NODE" "<пакет>/…/x.cjs"» (системные node
//   и python там запрещены, замер 13.12). Правил обёртки py.cjs нет: обёртка уходит вместе с Python;
// - GigaCode — Node из ключа "node" в <пакет>/nastroyka.json (его пишет установщик), иначе тот Node, что запустил
//   программу: «<node> "<пакет>/…/x.cjs"»;
// - программа в правиле — .cjs. Правилом набора считается и прежняя форма на Python (x.py, обёртка py.cjs).
// Переходный период (часть навыков пакета ещё на Python, их разрешения пишет permissions.py): правило Python этой
// установки уходит, только если программу x.py в пакете заменила x.cjs (обе — по отпечаткам). Правила permissions.py
// для программ без .cjs — ровно та форма, что пишет он сам (prefiksy_python), — остаются и при разрешении: иначе «да»
// в навыке на Node снимало бы «да», сказанное в навыке на Python. Снять — по-прежнему все правила этой установки.
// Признак установленного пакета — по-прежнему python.txt (launch.python), пока пакет ставит install.py.
const fs = require('fs');
const os = require('os');
const path = require('path');

function sovmPut() {  // как в launch.cjs: в пакете — tools/sovm, в исходниках — js/sovm репозитория
  const vPakete = path.join(__dirname, 'sovm', 'sovm.cjs');
  if (fs.existsSync(vPakete) || fs.existsSync(path.join(__dirname, '..', '..', 'python.txt'))) return vPakete;
  return path.join(__dirname, '..', '..', '..', 'js', 'sovm', 'sovm.cjs');
}
const { re, str, json, ospath, dt, pyPrint, PyError } = require(sovmPut());

// open(…, 'w') Python в текстовом режиме: каждый '\n' — конец строки системы
const tekstovyy = (t) => t.split('\n').join(os.EOL);

// установленный пакет: как звать инструмент и сверка кода с отпечатками (gm-copilot/python.txt, CHECKSUMS)
let launch = null;
let integrity = null;
try {
  launch = require('./launch.cjs');
  integrity = require('./integrity.cjs');
  if (![[integrity, 'verify'], [integrity, 'otkaz'], [launch, 'command'], [launch, 'proverit_python']]
    .every(([m, f]) => m && typeof m[f] === 'function')) {
    throw Object.assign(new Error('модуль проверки неполный'), { code: 'MODULE_NOT_FOUND' });  // пустой файл грузится
  }
} catch (sboy) {  // исходники мода без ядра рядом — или в пакете модуль проверки пропал или испорчен
  launch = integrity = null;
  if (ospath.isfile(path.join(__dirname, '..', '..', 'CHECKSUMS.sha256'))) {  // пакет без целого модуля проверки
    try {
      fs.mkdirSync('.backlog', { recursive: true });
      fs.writeFileSync(path.join('.backlog', 'otvet.md'), tekstovyy('СКАЖИ ЧЕЛОВЕКУ дословно: «Модуль проверки пакета ' +
        'GM Copilot пропал или испорчен — программу не запускаю. Распакуйте архив GM Copilot заново и запустите установку: ' +
        'install.cjs.» И закончи.\n'), 'utf8');
      pyPrint('BL 12 integrity .backlog/otvet.md');
    } catch (e) {
      if (!(e && e.code)) throw e;
      pyPrint('BL 12 integrity -');
    }
    process.exit(12);
  }
  if (!(sboy && sboy.code === 'MODULE_NOT_FOUND')) throw sboy;  // исходники: поломку не прятать
}
if (integrity && require.main === module && process.argv[2] !== 'snyat') {  // снять можно и с повреждённого пакета
  try {
    integrity.verify();  // до своих библиотек: пропавший или правленый модуль — отказ, а не трассировка
  } catch (sboy) {  // сама сверка упала (испорченный модуль проверки) — тоже отказ
    integrity.otkaz('Сверка кода не прошла (' + ((sboy && (sboy.pyType || sboy.name)) || 'Error') + ')');
  }
}

const P = module.exports;

const ZDES = ospath.dirname(ospath.abspath(__filename));
const RAB = process.cwd();
const OTVET = ospath.join(RAB, '.backlog', 'otvet.md');
const ZVEZDA = ' ' + String.fromCharCode(42);
const WIN = process.platform === 'win32';

// glob.glob(<папка>/<шаблон>) для одного уровня: на Windows без учёта регистра, имена с точкой в начале — нет
function spisok(papka, rx) {
  let imena;
  try {
    imena = fs.readdirSync(papka);
  } catch (e) {
    return [];
  }
  return imena.filter((f) => !f.startsWith('.') && rx.test(WIN ? f.toLowerCase() : f));
}

/** Программы на Python рядом (прежняя форма правил исходников «python3 tools/<программа>.py»). */
function programmy() {
  const sluzhebnye = ['permissions.py', 'launch.py', 'integrity.py', 'modlib.py'];
  return spisok(ZDES, /\.py$/).filter((f) => ospath.isfile(ospath.join(ZDES, f)) && !sluzhebnye.includes(f))
    .map((f) => f.slice(0, -3)).sort(json.cmpCodepoints);
}

// Правило набора — ровно та форма, что пишет эта программа: «<node> "<…>/gm-copilot/<часть>/tools/<программа>.cjs"»,
// голое или с « *», у GigaCode — в Bash(…); у GigaCowork запускатель — ELECTRON_RUN_AS_NODE=1 "$GIGATOOL_NODE".
// И прежняя форма permissions.py: «<python> "<…>.py"» и через обёртку
// «ELECTRON_RUN_AS_NODE=1 "$GIGATOOL_NODE" "[<…>/]gm-copilot/backlog/tools/py.cjs" "<…программа>.py"». Чужое правило, где
// путь пакета лишь встречается (git -C, rg, свой скрипт в похожей папке), не наше. Группы: 1 — папка пакета из пути
// обёртки (если она есть), 2 — папка пакета из пути программы.
const RX_PRAVILO = re.compile('^(?:ELECTRON_RUN_AS_NODE=1 "\\$GIGATOOL_NODE"(?: "((?:[^"]+/)?gm-copilot)/backlog/tools/py\\.cjs")?|' +
  'call "[^"]+"|"[^"]+"|[^\\s"]+) "((?:[^"]+/)?gm-copilot)/(?:backlog|portfolio|intent-to-spec)/tools/' +
  '[^"/]+\\.(?:py|cjs)"(?: \\*)?$');

/** Node для правил GigaCode: "node" из nastroyka.json пакета, если годится; иначе тот, что запустил программу (не
 * встроенный Node GigaCowork — его GigaCode не знает), иначе node из PATH. */
function node_gigacode() {
  try {
    const t = fs.readFileSync(ospath.join(launch.koren(__filename), 'nastroyka.json'), 'utf8').replace(/^\ufeff/, '');
    const n = json.loads(t);
    const s = n && typeof n === 'object' && typeof n.node === 'string' ? str.strip(n.node) : '';
    if (s && !launch.proverit_node(s)) return s;
  } catch (e) { /* нет файла или он не JSON — как без ключа */ }
  if (!process.versions.electron) return launch.python_dlya_obolochki(process.execPath);
  const w = ospath.which('node');
  return w ? launch.python_dlya_obolochki(w) : 'node';
}

/** Отпечатки пакета этой установки; испорчены — пусто: разрешать нечего, снять — по форме правил. */
function otpechatki_paketa() {
  try {
    return integrity.otpechatki(launch.koren(__filename)) || new Map();
  } catch (e) {
    if (!(e && e.pyType === 'ValueError')) throw e;
    return new Map();
  }
}

/** Префиксы правил; obertka — для GigaCowork (встроенный Node), иначе для GigaCode. */
function prefiksy(obertka = false) {
  if (P.v_pakete()) {  // установленный пакет GM Copilot: навыки зовут программы полным путём
    const otp = otpechatki_paketa();
    const celi = launch.vhody(__filename).filter((t) => otp.has('backlog/tools/' + t + '.cjs'))
      .map((t) => ospath.join(ZDES, t + '.cjs'));
    if (otp.has('portfolio/tools/portfolio.cjs')) {  // «Ход работы» — соседняя папка пакета со своей сверкой
      celi.push(ospath.join(launch.koren(__filename), 'portfolio', 'tools', 'portfolio.cjs'));
    }
    const n = obertka ? launch.NODE_GIGACOWORK : node_gigacode();
    return celi.map((c) => n + ' "' + c.replace(/\\/g, '/') + '"');
  }
  const out = [];
  for (const t of programmy()) for (const py of ['python3', 'python', 'py']) out.push(py + ' tools/' + t + '.py');
  return out;
}

/** Переходный период: префиксы правил permissions.py (его prefiksy в пакете) для программ, у которых в пакете нет
 * .cjs, — их зовут навыки на Python. obertka — для GigaCowork: ещё и через обёртку py.cjs, если она в отпечатках.
 * Вне пакета — пусто. */
function prefiksy_python(obertka = false) {
  if (!P.v_pakete()) return [];
  const otp = otpechatki_paketa();
  const bezZameny = (rel) => otp.has(rel + '.py') && !otp.has(rel + '.cjs');
  const celi = launch.vhody(__filename).filter((t) => bezZameny('backlog/tools/' + t))
    .map((t) => ospath.join(ZDES, t + '.py'));
  if (bezZameny('portfolio/tools/portfolio')) {
    celi.push(ospath.join(launch.koren(__filename), 'portfolio', 'tools', 'portfolio.py'));
  }
  const zapusk = [launch.python(__filename)];
  if (obertka && otp.has('backlog/tools/py.cjs')) zapusk.push(launch.obertka(ZDES));
  const out = [];
  for (const n of zapusk) for (const c of celi) out.push(n + ' "' + c.replace(/\\/g, '/') + '"');
  return out;
}

function v_pakete() {
  return !!(launch && launch.python(__filename));
}

function _razobrat(stroka) {
  if (typeof stroka !== 'string') return null;
  if (stroka.startsWith('Bash(') && stroka.endsWith(')')) stroka = stroka.slice(5, -1);
  return RX_PRAVILO.match(stroka.replace(/\\/g, '/'));
}

/** Папка gm-copilot/ установки, чью программу открывает правило; не правило набора GM Copilot — ''. */
function koren_pravila(stroka) {
  const m = _razobrat(stroka);
  return m ? m.group(2) : '';
}

/** Правило набора, где путь программы или обёртки — от рабочей папки: оно открывает gm-copilot/… любой папки. */
function otnositelnoe(stroka) {
  const m = _razobrat(stroka);
  return !!m && m.groups().some((g) => g !== null && g !== undefined && !ospath.isabs(g));
}

/** Одна папка под разными написаниями: регистр, ссылка, подставленный диск, короткое имя. */
function _odno(a, b) {
  try {
    return ospath.samefile(a, b);
  } catch (e) {
    if (!(e && (e.code || e.pyType))) throw e;
    return ospath.normcase(ospath.realpath(a)) === ospath.normcase(ospath.realpath(b));
  }
}

const disk = (p) => ospath.splitroot(p)[0];

/** Установки нет на диске; диск или сетевая папка недоступны — не знаем, правило не трогаем. */
function _ischezla(k) {
  if (ospath.isfile(ospath.join(k, 'CHECKSUMS.sha256'))) return false;
  const d = disk(k);
  return !d || ospath.isdir(d + ospath.SEP);
}

// Правило GM Copilot 5.x — ровно та форма, что писала его программа разрешений: «"<python>" "<путь>" *» или
// «<python> <путь> *», путь — к bz.py поставки конвейера или к pf.py «Хода работы», полный или от рабочей папки.
const _PY = '(?:python[\\d.]*|py)(?:\\.exe)?';
const RX_PRAVILO_5 = re.compile('^(?:"(?:[^"]*/)?' + _PY + '"|(?:[^\\s"]*/)?' + _PY + '|[^"]*/' + _PY + ') ' +
  '"?(?:(.*)/)?(bz-conveyor-[\\w.]+)/(?:tools/bz\\.py|моды/portfel/код/tools/pf\\.py)"?(?: \\*)?$', re.I);

/** Правило GM Copilot 5.x, которое уходит: его движка нет на диске. От рабочей папки — пока в этой папке нет живого
 * движка. */
function prezhnee_pravilo(stroka) {
  if (typeof stroka !== 'string') return false;
  if (stroka.startsWith('Bash(') && stroka.endsWith(')')) stroka = stroka.slice(5, -1);
  const m = RX_PRAVILO_5.match(stroka.replace(/\\/g, '/'));
  if (!m) return false;
  const papka = m.group(1);
  if (!papka || !ospath.isabs(papka)) {
    return !spisok(RAB, /^bz-conveyor-/).some((f) => ospath.isfile(ospath.join(RAB, f, 'tools', 'bz.py')));
  }
  if (ospath.isfile(ospath.join(papka, m.group(2), 'tools', 'bz.py'))) return false;
  const d = disk(papka);
  return !d || ospath.isdir(d + ospath.SEP);
}

/** Правило набора GM Copilot, которое уходит: путь в нём от рабочей папки; его установки нет на диске; или это правило
 * этой установки — при снятии любое, при разрешении то, чего нет ни в нынешнем наборе svoi, ни в правилах Python
 * ostavit (программы без .cjs — prefiksy_python). */
function snimaetsya(stroka, svoi, snyat, ostavit = []) {
  if (!P.v_pakete()) return false;
  const k = koren_pravila(stroka);
  if (!k) return prezhnee_pravilo(stroka);
  if (otnositelnoe(stroka)) return true;  // путь от рабочей папки: открывает подложенный gm-copilot/… любой папки
  if (_odno(k, launch.koren(__filename))) return snyat || !(svoi.includes(stroka) || ostavit.includes(stroka));
  return _ischezla(k);
}

const ValueError = (msg) => new PyError('ValueError', msg);
const slovar = (x) => x instanceof Map;

// json.load: ошибка разбора — текстом Python («Expecting value: line 1 column 1 (char 0)»)
function jsonOshibka(e, t) {
  const m = / char (\d+)$/.exec(e.message || '');
  if (!m) return e;
  const i = Number(m[1]);
  const do_ = t.slice(0, i);
  const stroka = do_.split('\n').length;
  const kolonka = i - (do_.lastIndexOf('\n') + 1) + 1;
  return ValueError(e.message.replace(/: char \d+$/, ': line ' + stroka + ' column ' + kolonka + ' (char ' + i + ')'));
}

function _prochitat(put) {
  let t;
  try {
    t = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(fs.readFileSync(put));
  } catch (e) {
    if (e instanceof TypeError) throw ValueError("'utf-8' codec can't decode the file");
    throw e;
  }
  if (t.startsWith('\ufeff')) t = t.slice(1);  // BOM от Блокнота — не повод отказаться
  let d;
  try {
    d = json.loads(t, { maps: true, floats: 'tag' });
  } catch (e) {
    if (e && e.pyType === 'JSONDecodeError') throw jsonOshibka(e, t);
    throw e;
  }
  if (!slovar(d)) throw ValueError('настройки не словарь JSON — не трогаю');
  return d;
}

function _kopiya(put) {
  const k = put + '.razreshit-' + dt.PyDateTime.now().strftime('%Y%m%d-%H%M%S') + '.bak';
  fs.copyFileSync(put, k);
  return k;
}

function zapisat(put, d) {
  fs.writeFileSync(put, tekstovyy(json.dumps(d, { ensureAscii: false, indent: 2 })), 'utf8');
}

// dict.setdefault
function setdefault(d, k, v) {
  if (!d.has(k)) d.set(k, v);
  return d.get(k);
}

function cowork(put, Pr, snyat, Ost = []) {
  const d = _prochitat(put);
  const perm = setdefault(d, 'permission', new Map());
  if (!slovar(perm)) throw ValueError('permission — не словарь, правила не трогаю');  // общее правило человека
  let bash = setdefault(perm, 'bash', new Map());
  if (typeof bash === 'string') {  // «bash: ask» — одно правило на всё: словарь с тем же правилом для «*»
    bash = new Map([[String.fromCharCode(42), bash]]);
    perm.set('bash', bash);
  }
  if (!slovar(bash)) throw ValueError('permission.bash — не словарь, правила не трогаю');
  const klyuchi = [];
  for (const p of Pr) klyuchi.push(p, p + ZVEZDA);
  const ostavit = [];
  for (const p of Ost) ostavit.push(p, p + ZVEZDA);
  // только «allow»: «ask» и «deny» на нашу программу поставил человек — это его решение
  const izm = [...bash].filter(([k, v]) => v === 'allow' && ((snyat && klyuchi.includes(k)) ||
    P.snimaetsya(k, klyuchi, snyat, ostavit))).map(([k]) => k);
  for (const k of izm) bash.delete(k);
  if (!snyat) {  // ключ, где человек сам поставил «ask» или «deny», не перебиваем
    const novye = klyuchi.filter((k) => !bash.has(k));
    for (const k of novye) bash.set(k, 'allow');
    izm.push(...novye);
  }
  if (izm.length) {
    const k = _kopiya(put);
    zapisat(put, d);
    return [izm.length, k];
  }
  return [0, ''];
}

function gigacode(put, Pr, snyat, Ost = []) {
  const d = _prochitat(put);
  const perm = setdefault(d, 'permissions', new Map());
  let allow = slovar(perm) ? setdefault(perm, 'allow', []) : null;
  if (!Array.isArray(allow)) throw ValueError('permissions.allow — не список, правила не трогаю');
  const pravila = [];
  for (const p of Pr) pravila.push('Bash(' + p + ')', 'Bash(' + p + ZVEZDA + ')');
  const ostavit = [];
  for (const p of Ost) ostavit.push('Bash(' + p + ')', 'Bash(' + p + ZVEZDA + ')');
  const izm = allow.filter((p) => (snyat && pravila.includes(p)) || P.snimaetsya(p, pravila, snyat, ostavit));
  allow = allow.filter((p) => !izm.includes(p));
  perm.set('allow', allow);
  if (!snyat) {
    const novye = pravila.filter((p) => !allow.includes(p));
    allow.push(...novye);
    izm.push(...novye);
  }
  if (izm.length) {
    const k = _kopiya(put);
    zapisat(put, d);
    return [izm.length, k];
  }
  return [0, ''];
}

/** Правило GM Copilot 5.x с путём от рабочей папки («bz-conveyor-…/tools/bz.py»): оно открывает поставку конвейера
 * в любой папке. */
function prezhnee_otnositelnoe(stroka) {
  if (typeof stroka !== 'string') return false;
  if (stroka.startsWith('Bash(') && stroka.endsWith(')')) stroka = stroka.slice(5, -1);
  const m = RX_PRAVILO_5.match(stroka.replace(/\\/g, '/'));
  return !!m && (!m.group(1) || !ospath.isabs(m.group(1)));
}

/** Правило, которое уходит при установке: правило набора с путём от рабочей папки или установки, которой нет на
 * диске; правило GM Copilot 5.x с путём от рабочей папки или к поставке, которой нет. */
function lishnee(stroka) {
  const k = koren_pravila(stroka);
  if (!k) return prezhnee_otnositelnoe(stroka) || prezhnee_pravilo(stroka);
  return otnositelnoe(stroka) || _ischezla(k);
}

// ошибки, которые Python ловит как (OSError, ValueError, AttributeError, TypeError): текст — для ответа
function nashaOshibka(e) {
  return !!e && (!!e.code || ['ValueError', 'JSONDecodeError', 'UnicodeDecodeError', 'TypeError', 'AttributeError']
    .includes(e.pyType) || e instanceof TypeError);
}
const tekstOshibki = (e) => [...String(e && e.message)].slice(0, 120).join('');

/** Для установщика: из настроек GigaCowork и GigaCode — правила набора с путями от рабочей папки и правила
 * установок, которых нет на диске; правила GM Copilot 5.x с путями от рабочей папки и к пропавшей поставке (lishnee).
 * Новых правил не пишет, «ask» и «deny» человека не трогает. → [[среда, снято, копия настроек]]; настройки не
 * читаются — [среда, -1, почему]. */
function pochistit(dom) {
  dom = dom || ospath.expanduser('~');
  const out = [];
  for (const [imya, put] of [['GigaCowork', ospath.join(dom, '.wsc', 'config', 'opencode.json')],
    ['GigaCode', ospath.join(dom, '.gigacode', 'settings.json')]]) {
    if (!ospath.isfile(put)) continue;
    try {
      const d = _prochitat(put);
      let izm;
      if (imya === 'GigaCowork') {
        const perm = d.get('permission');
        const bash = slovar(perm) ? perm.get('bash') : null;
        izm = slovar(bash) ? [...bash].filter(([k, v]) => v === 'allow' && lishnee(k)).map(([k]) => k) : [];
        for (const k of izm) bash.delete(k);
      } else {
        const perm = d.get('permissions');
        const allow = slovar(perm) ? perm.get('allow') : null;
        izm = Array.isArray(allow) ? allow.filter((p) => lishnee(p)) : [];
        if (izm.length) perm.set('allow', allow.filter((p) => !izm.includes(p)));
      }
      let kopiya = '';
      if (izm.length) {
        kopiya = _kopiya(put);
        zapisat(put, d);
      }
      out.push([imya, izm.length, kopiya]);
    } catch (e) {
      if (!nashaOshibka(e)) throw e;
      out.push([imya, -1, tekstOshibki(e)]);
    }
  }
  return out;
}

function main(argv) {
  const snyat = argv.length > 0 && argv[0] === 'snyat';
  const dom = ospath.expanduser('~');
  if (!snyat && !P.v_pakete()) {  // исходники: путь программы — только от папки исходников, а такого правила нет
    fs.mkdirSync(ospath.dirname(OTVET), { recursive: true });
    fs.writeFileSync(OTVET, tekstovyy('СКАЖИ ЧЕЛОВЕКУ дословно: «Это исходники набора, а не установленный пакет: ' +
      'правил не пишу — путь в них был бы от рабочей папки и открыл бы такую же папку где угодно. Поставьте набор ' +
      'установщиком и разрешите из него.»\n'), 'utf8');
    pyPrint('BL 0 nechego .backlog/otvet.md');
    return 0;
  }
  // GigaCowork зовёт программы встроенным Node, GigaCode — Node установки; правила Python программ без .cjs остаются
  const sredy = [['GigaCowork', ospath.join(dom, '.wsc', 'config', 'opencode.json'), cowork, P.prefiksy(true),
    P.prefiksy_python(true)],
  ['GigaCode', ospath.join(dom, '.gigacode', 'settings.json'), gigacode, P.prefiksy(), P.prefiksy_python()]];
  const itog = [];
  let neudach = 0;
  for (const [imya, put, f, Pr, Ost] of sredy) {
    if (!ospath.exists(put)) continue;
    let n;
    let kopiya;
    try {
      [n, kopiya] = f(put, Pr, snyat, Ost);
    } catch (e) {
      if (!nashaOshibka(e)) throw e;
      itog.push(imya + ': не получилось — ' + tekstOshibki(e));
      neudach += 1;
      continue;
    }
    itog.push(imya + ': ' + (snyat ? 'снято' : 'добавлено') + ' правил ' + n +
      (kopiya ? ' (копия настроек — ' + kopiya + ')' : ' (уже было так)'));
  }
  fs.mkdirSync(ospath.dirname(OTVET), { recursive: true });
  let t;
  let kod;
  let slovo;
  if (!itog.length) {
    t = ('СКАЖИ ЧЕЛОВЕКУ дословно: «Настроек GigaCowork и GigaCode на этой машине не нашёл — разрешать нечего. ' +
         'Подтверждайте команды, когда среда спросит.»\n');
    [kod, slovo] = [0, 'nechego'];
  } else if (neudach === itog.length) {  // ни одной среды не поправил — не говорить «теперь без вопроса»
    t = ('СКАЖИ ЧЕЛОВЕКУ дословно: «Разрешения не записал: ' + itog.join('; ') + '. Настройки не тронуты; ' +
         'подтверждайте команды, когда среда спросит.»\n');
    [kod, slovo] = [10, 'ne-zapisano'];
  } else {
    t = ('СКАЖИ ЧЕЛОВЕКУ дословно: «' + (snyat ? 'Разрешения сняты:' : 'Навык теперь запускает свои команды без ' +
         'вопроса —') + ' ' + itog.join('; ') + '. Чтобы правило заработало, перезапустите среду (окно GigaCowork ' +
         'или GigaCode).»\n');
    [kod, slovo] = [0, 'gotovo'];
  }
  fs.writeFileSync(OTVET, tekstovyy(t), 'utf8');
  pyPrint('BL ' + kod + ' ' + slovo + ' .backlog/otvet.md');
  return kod;
}

Object.assign(P, {
  launch, integrity, ZDES, RAB, OTVET, ZVEZDA, programmy, RX_PRAVILO, node_gigacode, otpechatki_paketa, prefiksy, prefiksy_python, v_pakete, _razobrat,
  koren_pravila, otnositelnoe, _odno, _ischezla, RX_PRAVILO_5, prezhnee_pravilo, snimaetsya, _prochitat, _kopiya,
  cowork, gigacode, prezhnee_otnositelnoe, lishnee, pochistit, main,
});

if (require.main === module) process.exitCode = main(process.argv.slice(2));
