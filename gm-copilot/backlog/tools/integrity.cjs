'use strict';
// Сверка установленного пакета GM Copilot с отпечатками — до всякой работы. Перенос integrity.py на JavaScript (эталон —
// integrity.py, сверка — js/sluchai/js-03-karkas стендом js/stend/sverka.cjs). Имена, ответы, коды и файлы — те же.
//
// gm-copilot/CHECKSUMS.sha256 пишет сборка: строка «<sha256>  <путь от gm-copilot/>» на каждый файл кода и правил. Программа
// при запуске — до своих библиотек — зовёт verify(): файл изменён или пропал, в tools/ лишняя программа, python.txt не
// команда Python — отказ с кодом 12 и просьбой переустановить; модель код не чинит. Отпечатков нет (исходники,
// тесты) — проверки нет.
//
// Чем отличается от integrity.py:
// - папка «не рабочая» — папка Node, который запустил программу (у Python — папка Python), и слово в ответе — Node;
// - выход с кодом — sys_exit(): process.exit после записи (у Python — SystemExit). Её можно подменить в тесте.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function sovmPut() {  // как в launch.cjs: в пакете — tools/sovm, в исходниках — js/sovm репозитория
  const vPakete = path.join(__dirname, 'sovm', 'sovm.cjs');
  if (fs.existsSync(vPakete) || fs.existsSync(path.join(__dirname, '..', '..', 'python.txt'))) return vPakete;
  return path.join(__dirname, '..', '..', '..', 'js', 'sovm', 'sovm.cjs');
}
const { re, str, ospath, pyPrint, PyError, json } = require(sovmPut());

const I = module.exports;

const ZDES = ospath.dirname(ospath.abspath(__filename));
const KOREN = ospath.dirname(ospath.dirname(ZDES));  // tools → backlog → gm-copilot

const RX_STROKA = re.compile('^([0-9a-f]{64})  (\\S.*)$');
const CHASTI = ['backlog/', 'intent-to-spec/tools/', 'modules/'];  // код программ бэклога, постановки и модулей набора
// лишний такой файл — отказ. Пока как у Python: .py и .pyw. Когда разрешения среды откроют программы .cjs (правило
// «<node> "<пакет>/…/*.cjs"»), сюда — .cjs, .mjs и .js: лишняя программа на JS пройдёт без вопроса так же
const PROGRAMMY = ['.py', '.pyw'];

const ValueError = (msg) => new PyError('ValueError', msg);
// по имени типа, не instanceof: ошибку может бросить код с другой копией sovm (мод)
const eValueError = (e) => !!e && ['ValueError', 'UnicodeDecodeError', 'JSONDecodeError'].includes(e.pyType);

/** Выход с кодом, как sys.exit(kod). */
function sys_exit(kod) {
  process.exit(kod);
}

// modlib.cjs — перенос modlib.py (следующая задача); пока его нет — как ImportError у Python
function modlib() {
  try {
    return require('./modlib.cjs');
  } catch (e) {
    if (e && e.code === 'MODULE_NOT_FOUND' && String(e.message).includes('modlib.cjs')) return null;
    throw e;
  }
}

// str.splitlines() Python
const RX_KONEC = /\r\n|[\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/;
function splitlines(t) {
  const out = t.split(RX_KONEC);
  if (out.length && out[out.length - 1] === '') out.pop();
  return out;
}

/** {путь от gm-copilot/: sha256} (Map) или null — отпечатков нет; файл испорчен (не та кодировка, строка не той формы) —
 * PyError ValueError. */
function otpechatki(koren = KOREN) {
  const mf = ospath.join(koren, 'CHECKSUMS.sha256');
  if (!ospath.isfile(mf)) return null;
  let tekst;
  try {
    tekst = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(fs.readFileSync(mf));
  } catch (e) {
    if (e instanceof TypeError) throw ValueError("'utf-8' codec can't decode CHECKSUMS.sha256");
    throw e;
  }
  const yadro = new Map();
  for (const s of splitlines(tekst)) {
    if (str.strip(s)) {
      const m = RX_STROKA.match(s);
      if (!m) throw ValueError('строка отпечатков не той формы');
      yadro.set(m.group(2), m.group(1));
    }
  }
  const out = new Map();
  const ml = modlib();  // стоящие моды — их файлы лежат в тех же папках со своими отпечатками
  if (ml) {
    let otp;
    try {
      otp = ml.otpechatki(koren);
    } catch (e) {  // испорченный MOD.json или отпечатки мода — как испорченные свои
      if ((e && e.code) || eValueError(e) || e instanceof SyntaxError) throw ValueError(String(e.message));
      throw e;
    }
    for (const [k, v] of otp instanceof Map ? otp : Object.entries(otp || {})) out.set(k, v);
  }
  for (const [k, v] of yadro) out.set(k, v);
  return out;
}

/** Стоящие моды и активный профиль (modlib.problemy): [строка]. */
function problemy_modov(koren = KOREN) {
  const ml = modlib();
  return ml ? ml.problemy(koren) : [];
}

const poKodovymTochkam = (a, b) => json.cmpCodepoints(a, b);

/** [[путь, что не так]] для папок chasti; null — отпечатков нет. */
function rashozhdeniya(koren = KOREN, chasti = CHASTI) {
  let otp;
  try {
    otp = I.otpechatki(koren);
  } catch (e) {
    if (eValueError(e)) return [['CHECKSUMS.sha256', 'испорчен']];
    throw e;
  }
  if (otp === null) return null;
  const out = [];
  for (const rel of [...otp.keys()].sort(poKodovymTochkam)) {
    if (chasti.length && !chasti.some((c) => rel.startsWith(c))) continue;
    const p = ospath.join(koren, ...rel.split('/'));
    if (!ospath.isfile(p)) {
      out.push([rel, 'нет файла']);
      continue;
    }
    if (crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex') !== otp.get(rel)) out.push([rel, 'изменён']);
  }
  for (const chast of chasti) {  // лишняя программа: её не сверить, а разрешение среды открыло бы её без вопроса
    for (const [k, dd, ff] of ospath.walk(ospath.join(koren, ...str.strip(chast, '/').split('/')))) {
      for (let i = dd.length - 1; i >= 0; i--) if (dd[i] === '__pycache__') dd.splice(i, 1);
      for (const f of ff) {
        const rel = ospath.relpath(ospath.join(k, f), koren).split(path.sep).join('/');
        if (PROGRAMMY.some((x) => f.toLowerCase().endsWith(x)) && !otp.has(rel)) out.push([rel, 'лишний файл']);
      }
    }
  }
  return out;
}

/** Рабочая папка — внутри установленного пакета? Экзамен слабой моделью 05.12: модель делала `cd` в папку набора. */
function v_pakete(cwd, koren) {
  koren = koren || I.KOREN;
  if (!ospath.isfile(ospath.join(koren, 'python.txt'))) return false;  // исходники, тесты
  const c = ospath.normcase(ospath.realpath(cwd || process.cwd()));
  const k = ospath.normcase(ospath.realpath(koren));
  return c === k || c.startsWith(k + ospath.SEP);
}

/** Папки Node, который запустил программу, — там рабочей папки не бывает (у Python — папки Python). */
function _papki_python() {
  return new Set([ospath.dirname(ospath.realpath(process.execPath))]);
}

/** Программу пакета запустили из папки Node? Экзамен GM Copilot 11.12: модель делала `cd` в папку интерпретатора. */
function ne_v_rabochey(cwd, koren) {
  koren = koren || I.KOREN;
  if (!ospath.isfile(ospath.join(koren, 'python.txt'))) return false;  // исходники, тесты
  const c = str.rstrip(ospath.normcase(ospath.realpath(cwd || process.cwd())), ospath.SEP);
  for (let p of I._papki_python()) {
    p = str.rstrip(ospath.normcase(ospath.realpath(p)), ospath.SEP);
    if (p && (c === p || c.startsWith(p + ospath.SEP))) return true;
  }
  return false;
}

/** Запуск из папки пакета или из папки Node — отказ с кодом 10 до всякой записи; ответ — в вывод, файла нет. */
function ne_iz_paketa(protokol = 'BL', papka = '.backlog') {
  let tekst;
  if (I.v_pakete()) {
    tekst = ('ТВОЯ РАБОТА: команда запущена из папки набора «' + ospath.realpath(I.KOREN) + '», а работать нужно из ' +
             'рабочей папки человека — той, что открыта в среде: там лежат данные навыков. Перейди в неё и повтори ' +
             'ту же команду ровно как написана. Человеку об этом не говори.\n');
  } else if (I.ne_v_rabochey()) {
    tekst = ('ТВОЯ РАБОТА: команда запущена из папки Node, а работать нужно из рабочей папки человека — той, что ' +
             'открыта в среде: там лежат данные навыков. Перейди в неё и повтори ту же команду ровно как написана: ' +
             'Node — полным путём, в его папку не переходи. Человеку об этом не говори.\n');
  } else {
    return;
  }
  pyPrint(protokol + ' 10 papka -');
  pyPrint(tekst);
  I.sys_exit(10);
}

/** Пакет цел — молча дальше; иначе ответ инструмента с кодом 12 и выход. Запуск из папки пакета — код 10. */
function verify(protokol = 'BL', papka = '.backlog') {
  I.ne_iz_paketa(protokol, papka);
  const pt = ospath.join(I.KOREN, 'python.txt');
  let plohie = rashozhdeniya();
  if (plohie === null) {
    if (!ospath.isfile(pt)) return;  // исходники, тесты: ни отпечатков, ни установки
    plohie = [['CHECKSUMS.sha256', 'нет файла']];  // установленный пакет без отпечатков: сверку не выключить удалением
  }
  const launch = require('./launch.cjs');
  if (!ospath.isfile(pt)) {
    plohie.push(['python.txt', 'нет — установка не закончена']);
  } else {
    const t = new TextDecoder('utf-8', { ignoreBOM: true }).decode(fs.readFileSync(pt)).replace(/\r\n?/g, '\n');
    const pochemu = launch.proverit_python(str.strip(t));
    if (pochemu) plohie.push(['python.txt', pochemu]);
  }
  const mody = problemy_modov();
  if (mody.length) {  // повреждён мод — чинится его архивом, а не архивом ядра: сказать о нём первым
    I.otkaz('Мод подразделения повреждён (' + mody.slice(0, 3).join('; ') + ')', protokol, papka, true);
  }
  if (plohie.length) {
    I.otkaz('Код навыка изменён после установки (' + plohie.slice(0, 5).map((p) => p[0] + ' — ' + p[1]).join(', ') + ')',
      protokol, papka);
  }
}

/** Ответ «код 12»: что сказать человеку — в otvet.md; записать нельзя — строка протокола без файла. */
function otkaz(chto, protokol = 'BL', papka = '.backlog', mod = false) {
  const chtoDelat = mod
    ? 'Распакуйте архив этого мода заново рядом с install.cjs и запустите установку: install.cjs. Архив ' +
      'своего мода, собранного настройкой, лежит в рабочей папке: gm-copilot-mod-<имя>-<дата>.zip. Мод ' +
      'больше не нужен — удалите его папку gm-copilot/mods/<имя> и запустите установку'
    : 'Распакуйте архив GM Copilot заново и запустите установку: install.cjs';
  let zapisano = false;
  try {
    const otvet = ospath.join(process.cwd(), papka, 'otvet.md');
    fs.mkdirSync(ospath.dirname(otvet), { recursive: true });
    // open(…, 'w') Python в текстовом режиме: каждый '\n' — конец строки системы
    fs.writeFileSync(otvet, ('СКАЖИ ЧЕЛОВЕКУ дословно: «' + chto + ' — я ' + (mod ? 'программу' : 'его') +
      ' не запускаю. ' + chtoDelat + '.» И закончи. Код сам не правь.\n').split('\n').join(require('os').EOL), 'utf8');
    zapisano = true;
  } catch (e) {
    if (!(e && e.code)) throw e;
  }
  pyPrint(zapisano ? protokol + ' 12 integrity ' + papka + '/otvet.md' : protokol + ' 12 integrity -');
  I.sys_exit(12);
}

Object.assign(I, {
  ZDES, KOREN, RX_STROKA, CHASTI, PROGRAMMY, sys_exit, otpechatki, problemy_modov, rashozhdeniya, v_pakete,
  _papki_python, ne_v_rabochey, ne_iz_paketa, verify, otkaz, splitlines,
});
