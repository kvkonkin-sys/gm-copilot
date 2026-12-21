'use strict';
// Как модели звать инструмент в установленном пакете GM Copilot — перенос launch.py на JavaScript (эталон — launch.py,
// сверка — js/sluchai/js-03-karkas стендом js/stend/sverka.cjs). Имена, ответы и файлы — те же.
//
// Пакет: <корень>/gm-copilot/backlog/tools/<инструмент>.cjs, в gm-copilot/ — python.txt (его пишет установщик). Пока пакет
// ставит install.py, python.txt остаётся признаком установки и здесь: нет его или он не годится — nachalo() и
// command() дают null, программа зовёт себя по-старому, а integrity.verify() отказывает.
//
// Чем отличается от launch.py — только начало следующей команды (nachalo). Программа на JS зовёт дальше Node, а не
// Python: в GigaCowork (встроенный Node, process.versions.electron и $GIGATOOL_NODE) — «ELECTRON_RUN_AS_NODE=1
// "$GIGATOOL_NODE"», иначе — Node из ключа "node" в <пакет>/nastroyka.json (его пишет установщик), иначе — тот Node,
// что запустил программу, в виде для оболочки (python_dlya_obolochki). Обёртка py.cjs — только для программ на
// Python: её функции (obertka, obertka_zapuska) перенесены для тех, кто называет команду программе на Python.
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const { performance } = require('perf_hooks');

// sovm: в пакете — рядом (tools/sovm, кладёт сборка); в исходниках (нет python.txt) — js/sovm репозитория
function sovmPut() {
  const vPakete = path.join(__dirname, 'sovm', 'sovm.cjs');
  if (fs.existsSync(vPakete) || fs.existsSync(path.join(__dirname, '..', '..', 'python.txt'))) return vPakete;
  return path.join(__dirname, '..', '..', '..', 'js', 'sovm', 'sovm.cjs');
}
const { re, str, json, ospath, PyError } = require(sovmPut());

const L = module.exports;

// программы, которые навыки и ответы инструментов зовут сами; служебные модули (launch, integrity) и permissions —
// не входы: разрешение не открывает их без вопроса
const VHODY = ['backlog', 'slicing', 'readiness', 'its', 'spec', 'kb', 'hyp', 'setup', 'run'];

// modlib.cjs — перенос modlib.py (следующая задача); пока его нет — как ImportError у Python
function modlib() {
  try {
    return require('./modlib.cjs');
  } catch (e) {
    if (e && e.code === 'MODULE_NOT_FOUND' && String(e.message).includes('modlib.cjs')) return null;
    throw e;
  }
}

/** Входы ядра и программы стоящих модов (их объявляет мод в MOD.json). */
function vhody(put) {
  const m = modlib();
  if (!m) return VHODY.slice();
  return VHODY.concat(m.vhody(koren(put || __filename)).filter((x) => !VHODY.includes(x)));
}

// в кавычках — без знаков, которые оболочки разбирают и там (cmd: & | < > ^ % !; bash: $ `); без кавычек — ещё и без
// разделителей cmd ( ) = , ; и кавычки ' (проверка Fable 03.12: путь с «(», «=» или «,» ставился и ломался в cmd)
const RX_PYTHON = re.compile('^(?:call "([^"&|<>^%!$`]+)"|"([^"&|<>^%!$`]+)"|([^\\s"&|<>^%!$`()=,;\']+))$');
const BEZ_KAVYCHEK = re.compile('^[A-Za-z0-9_./:~+-]+$');  // такой путь одинаково понимают cmd, PowerShell и bash
// Среда, которая не даёт звать Python по имени, пропускает его полным путём из .cjs под встроенным Node: обёртка py.cjs
// рядом с программами находит Python сама. %s — папка программ. Та же строка — OBERTKA в py.cjs и launch.py.
const OBERTKA = 'ELECTRON_RUN_AS_NODE=1 "$GIGATOOL_NODE" "%s/py.cjs"';
// Программа на JS в GigaCowork: встроенный Node. Системные node и python там запрещены (замер 13.12).
const NODE_GIGACOWORK = 'ELECTRON_RUN_AS_NODE=1 "$GIGATOOL_NODE"';

/** Команда, которой навык зовёт программу на Python через Node-обёртку (полным путём, ревью 11.12). */
function obertka(tools) {
  return OBERTKA.replace('%s', ospath.abspath(tools).replace(/\\/g, '/'));
}

// py.cjs кладёт в среду программы полный путь к себе. Та же строка — в py.cjs.
const SREDA_OBERTKI = 'OBERTKA_PY_CJS';

/** Папка программ пакета, если программу запустила обёртка py.cjs этого же пакета; иначе ''. */
function cherez_obertku(put) {
  const p = process.env[SREDA_OBERTKI] || '';
  const tools = ospath.join(koren(put), 'backlog', 'tools');
  const svoya = ospath.join(tools, 'py.cjs');
  if (!p || !ospath.isfile(p) || !ospath.isfile(svoya)) return '';
  try {
    return ospath.samefile(p, svoya) ? tools : '';
  } catch (e) {
    return '';
  }
}

/** Команда обёртки пакета (полным путём), если программу запустила обёртка py.cjs этого пакета; иначе ''. */
function obertka_zapuska(put) {
  const tools = cherez_obertku(put || __filename);
  return tools ? obertka(tools) : '';
}

/** '' — строка годится как команда Node; иначе — почему нет (та же форма, что у python.txt). */
function proverit_node(stroka) {
  const m = RX_PYTHON.match(stroka || '');
  if (!m) return 'не одна команда Node';
  const exe = m.groups().find((g) => g);
  if (!(ospath.isfile(exe) || ospath.which(exe))) return 'такого Node нет: ' + exe;
  if (!re.match('^node(?:\\.exe)?$', ospath.basename(exe).toLowerCase())) return 'не Node: ' + exe;
  return '';
}

/** Node для следующей команды: GigaCowork — встроенный; иначе "node" из nastroyka.json пакета, если годится; иначе
 * тот, что запустил программу. */
function node(put) {
  if (process.versions.electron && process.env.GIGATOOL_NODE) return NODE_GIGACOWORK;
  const f = ospath.join(koren(put || __filename), 'nastroyka.json');
  try {
    const n = json.loads(fs.readFileSync(f, 'utf8').replace(/^\ufeff/, ''));
    const s = n && typeof n === 'object' && typeof n.node === 'string' ? str.strip(n.node) : '';
    if (s && !proverit_node(s)) return s;
  } catch (e) { /* нет файла или он не JSON — как без ключа */ }
  return python_dlya_obolochki(process.execPath);
}

/** Начало команды, которой модель зовёт программу пакета дальше; null — не пакет (или python.txt не годится). */
function nachalo(put) {
  if (!L.python(put)) return null;
  return L.node(put);
}

// Слова человека — файлом, а не в командной строке: одинаково на Windows, Маке и Linux.
// Значение «@имя» программа берёт из <рабочая папка>/.backlog/vvod/<имя>.txt. Файлы, прочитанные командой, и всё, что
// лежало в папке дольше 15 минут до её начала, удаляются только когда команда прошла (zakryt, код 0).
// NACHALO — настоящие часы, как time.time() у Python (часы стенда подменяют только Date).
const NACHALO = (performance.timeOrigin + performance.now()) / 1000;
const ZASTOY = 15 * 60;  // непрочитанный файл старше — остался от прошлых команд, а не заготовлен моделью на следующие
const PROCHITANO = [];
const NAPISANO = new Set();  // файлы повтора, записанные этой командой: их прочтёт следующая
const RX_VVOD = re.compile('^@([A-Za-z][A-Za-z0-9_-]{0,39})$');
const RX_ZNACHENIE = re.compile('(?<![\\w@])([a-z][a-z0-9_]*)="<([^"<>]*)>"');  // подсказка: ключ="<что вписать>"
const RX_PROSTOE = re.compile('^[\\w.:/-]*$');  // значение, которое любая оболочка передаёт как есть
const RX_UPRAVLYAYUSHCHIE = re.compile('[\\x00-\\x08\\x0b\\x0c\\x0e-\\x1f]');
const PRAVILO_VVODA = ('\nКак передать значения с @ — так слова доходят целыми в любой оболочке (Windows, Мак, Linux):\n' +
                 '- Каждое значение запиши своим инструментом записи файла, не командой оболочки: папка %s, файл ' +
                 '<ключ>.txt, текст как есть, без кавычек. Вписать нечего — пустой файл.\n' +
                 '- В команде оставь ключ=@ключ ровно как выше. Несколько таких команд подряд — у каждой свои файлы с ' +
                 'номером: <ключ>-1.txt и <ключ>=@<ключ>-1, <ключ>-2.txt и <ключ>=@<ключ>-2.\n' +
                 '- Что в каком файле: %s.\n');

/** Файла со значением нет или он не читается: сказать модели, какой файл записать (у Python — ValueError). */
class NetVvoda extends PyError {
  constructor(msg) { super('NetVvoda', msg); }
}

function papka_vvoda(rab) {
  return ospath.join(rab || process.cwd(), '.backlog', 'vvod');
}

// type(e).__name__ ошибки ОС у Python
function imyaOshibki(e) {
  const k = e && e.code;
  if (k === 'EACCES' || k === 'EPERM') return 'PermissionError';
  if (k === 'EISDIR') return process.platform === 'win32' ? 'PermissionError' : 'IsADirectoryError';
  if (k === 'ENOTDIR') return 'NotADirectoryError';
  return 'OSError';
}

// bytes.decode('utf-16') строго: метка задаёт порядок байт и снимается; нечётный байт или одинокий суррогат — ошибка
function utf16(b) {
  const le = b[0] === 0xff;
  if ((b.length - 2) % 2) return null;
  let out = '';
  for (let i = 2; i < b.length; i += 2) {
    const c = le ? b[i] | (b[i + 1] << 8) : (b[i] << 8) | b[i + 1];
    if (c >= 0xd800 && c <= 0xdbff) {
      const j = i + 2;
      if (j + 1 >= b.length) return null;
      const d = le ? b[j] | (b[j + 1] << 8) : (b[j] << 8) | b[j + 1];
      if (d < 0xdc00 || d > 0xdfff) return null;
      out += String.fromCharCode(c, d);
      i = j;
    } else if (c >= 0xdc00 && c <= 0xdfff) return null;
    else out += String.fromCharCode(c);
  }
  return out;
}

function utf8(b) {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(b);
  } catch (e) {
    return null;
  }
}

/** Значение аргумента: «@имя» — текст файла .backlog/vvod/<имя>.txt; иначе — как есть. Файла нет или он не
 * читается — NetVvoda с тем, что сделать. */
function vvod(znachenie, rab) {
  const m = RX_VVOD.match(znachenie || '');
  if (!m) return znachenie;
  const p = ospath.join(papka_vvoda(rab), m.group(1) + '.txt');
  const pp = p.replace(/\\/g, '/');
  let b;
  try {
    b = fs.readFileSync(p);
  } catch (e) {
    if (e && e.code === 'ENOENT') {
      throw new NetVvoda('нет файла ' + pp + ' — запиши в него значение своим инструментом записи файла и повтори команду');
    }
    if (e && e.code) throw new NetVvoda('файл ' + pp + ' не читается (' + imyaOshibki(e) + ')');
    throw e;
  }
  let t;
  if ((b[0] === 0xff && b[1] === 0xfe) || (b[0] === 0xfe && b[1] === 0xff)) t = utf16(b);
  else t = utf8(b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf ? b.subarray(3) : b);
  if (t === null || RX_UPRAVLYAYUSHCHIE.search(t)) {  // UTF-16 без метки читается как UTF-8 с нулевыми байтами
    throw new NetVvoda('файл ' + pp + ' не в UTF-8 — запиши его заново своим инструментом записи файла');
  }
  PROCHITANO.push(p);
  return str.rstrip(t.split('\r\n').join('\n'), '\n');
}

/** Словарь аргументов: значения «@имя» — из файлов. Сначала все прочитать, потом подставить. → '' или что не так. */
function vvod_vse(a, rab) {
  const novoe = {};
  try {
    for (const k of Object.keys(a)) if (typeof a[k] === 'string') novoe[k] = vvod(a[k], rab);
  } catch (e) {
    if (e instanceof NetVvoda) return e.message;
    throw e;
  }
  Object.assign(a, novoe);
  return '';
}

/** Команда ответила: прошла (0) — удалить прочитанные ею файлы и всё, что лежало в папке до её начала. */
function zakryt(kod, rab) {
  if (kod !== 0) return;
  const papka = papka_vvoda(rab);
  const lishnie = new Set(PROCHITANO);
  try {
    for (const f of fs.readdirSync(papka)) {
      const p = ospath.join(papka, f);
      if (f.endsWith('.txt') && ospath.getmtime(p) < NACHALO - ZASTOY && !NAPISANO.has(p)) lishnie.add(p);
    }
  } catch (e) {
    if (!(e && e.code)) throw e;
  }
  for (const p of lishnie) {
    if (NAPISANO.has(p)) continue;
    try {
      fs.unlinkSync(p);
    } catch (e) {
      if (!(e && e.code)) throw e;
    }
  }
  PROCHITANO.length = 0;
}

/** Значение для команды, которую программа даёт модели сама: простое — как есть, иначе — в файл
 * .backlog/vvod/povtor-<ключ>.txt и «@povtor-<ключ>». */
function v_fayl(klyuch, znachenie, rab) {
  if (RX_PROSTOE.match(znachenie)) return znachenie;
  const imya = 'povtor-' + klyuch;
  fs.mkdirSync(papka_vvoda(rab), { recursive: true });
  const p = ospath.join(papka_vvoda(rab), imya + '.txt');
  fs.writeFileSync(p, znachenie, 'utf8');
  NAPISANO.add(p);
  return '@' + imya;
}

/** Ответ программы модели: подсказки ключ="<что вписать>" → ключ=@ключ и правило, как передать значение файлом.
 * Текст человека, вставленный в ответ между <<< и >>>, не трогаем. */
function cherez_fayly(tekst, rab) {
  const chto = new Map();
  const zamena = (m) => {
    if (!chto.has(m.group(1))) chto.set(m.group(1), m.group(2));
    return m.group(1) + '=@' + m.group(1);
  };
  const out = [];
  let vTekste = false;
  for (const s of tekst.split('\n')) {
    if (str.strip(s) === '<<<') vTekste = true;
    else if (str.strip(s) === '>>>') vTekste = false;
    out.push(vTekste ? s : RX_ZNACHENIE.sub(zamena, s));
  }
  if (!chto.size) return tekst;
  try {  // инструмент записи файла модели папку может и не создать
    fs.mkdirSync(papka_vvoda(rab), { recursive: true });
  } catch (e) {
    if (!(e && e.code)) throw e;
  }
  const spisok = [...chto].map(([k, v]) => k + '.txt — ' + v).join('; ');
  const [a, b, c] = PRAVILO_VVODA.split('%s');  // PRAVILO_VVODA % (папка, список): подстановка по месту, как у Python
  return str.rstrip(out.join('\n'), '\n') + '\n' + a + papka_vvoda(rab).replace(/\\/g, '/') + b + spisok + c;
}

/** Папка gm-copilot/ установленного пакета для файла инструмента: tools → backlog → gm-copilot. */
function koren(put) {
  return ospath.dirname(ospath.dirname(ospath.dirname(ospath.abspath(put))));
}

/** '' — строка годится как команда Python; иначе — почему нет. */
function proverit_python(stroka) {
  const m = RX_PYTHON.match(stroka || '');
  if (!m) return 'не одна команда Python';
  const exe = m.groups().find((g) => g);
  if (!(ospath.isfile(exe) || ospath.which(exe))) return 'такого интерпретатора нет: ' + exe;
  if (!re.match('^(?:python[\\d.]*|py)(?:\\.exe)?$', ospath.basename(exe).toLowerCase())) {
    return 'не интерпретатор Python: ' + exe;
  }
  return '';
}

// текст файла как у open(…, encoding='utf-8'): метка остаётся знаком, концы строк — '\n'; не UTF-8 — ошибка
function chitatTekst(p, zamenyat) {
  const b = fs.readFileSync(p);
  const t = new TextDecoder('utf-8', { fatal: !zamenyat, ignoreBOM: true }).decode(b);
  return t.replace(/\r\n?/g, '\n');
}

function python(put) {
  const p = ospath.join(koren(put), 'python.txt');
  if (!ospath.isfile(p)) return null;
  let s;
  try {
    s = str.strip(chitatTekst(p, false));
  } catch (e) {
    if (e instanceof TypeError) throw new PyError('UnicodeDecodeError', String(e.message));
    throw e;
  }
  return s && !proverit_python(s) ? s : null;
}

/** «<node> "<полный путь к инструменту>"» в пакете; null — не пакет (или python.txt не годится). */
function command(put) {
  const py = L.nachalo(put);
  if (!py) return null;
  return py + ' "' + ospath.abspath(put).replace(/\\/g, '/') + '"';
}

/** Короткое имя Windows (C:/PROGRA~1/…): без пробелов и кириллицы, его понимает любая оболочка; нет — ''. У Python —
 * GetShortPathNameW; в Node его нет, поэтому — cmd («%~sI»). Короткое имя бывает только у того, что есть на диске. */
function _korotkiy_put(put) {
  if (process.platform !== 'win32') return '';
  if (/["%]/.test(put) || !ospath.exists(put)) return '';
  try {
    const r = cp.spawnSync(process.env.ComSpec || 'cmd.exe',
      ['/d', '/s', '/c', '"for %I in ("' + put.replace(/\//g, '\\') + '") do @echo %~sI"'],
      { windowsVerbatimArguments: true, encoding: 'latin1', windowsHide: true, timeout: 10000 });
    const k = r.status === 0 ? String(r.stdout).trim() : '';
    return k.split(/\r?\n/).length === 1 ? k.replace(/\\/g, '/') : '';
  } catch (e) {
    return '';
  }
}

/** Строка команды для оболочки среды: путь из простых знаков — как есть; иначе на Windows короткое имя, нет его —
 * «call "…"» (cmd /c срезает кавычки в начале строки); не на Windows — в кавычках. */
function python_dlya_obolochki(exe, windows) {
  windows = windows === undefined || windows === null ? process.platform === 'win32' : windows;
  exe = exe.replace(/\\/g, '/');
  if (BEZ_KAVYCHEK.match(exe)) return exe;
  if (windows) {
    const k = _korotkiy_put(exe);
    if (k && BEZ_KAVYCHEK.match(k)) return k;
    return 'call "' + exe + '"';
  }
  return '"' + exe + '"';
}

Object.assign(L, {
  VHODY, vhody, RX_PYTHON, BEZ_KAVYCHEK, OBERTKA, NODE_GIGACOWORK, obertka, SREDA_OBERTKI, cherez_obertku,
  obertka_zapuska, nachalo, node, proverit_node, NACHALO, ZASTOY, PROCHITANO, NAPISANO, RX_VVOD, RX_ZNACHENIE,
  RX_PROSTOE, RX_UPRAVLYAYUSHCHIE, PRAVILO_VVODA, NetVvoda, papka_vvoda, vvod, vvod_vse, zakryt, v_fayl, cherez_fayly,
  koren, proverit_python, python, command, _korotkiy_put, python_dlya_obolochki, sovmPut,
});
