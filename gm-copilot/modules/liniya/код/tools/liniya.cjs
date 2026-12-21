'use strict';
// «Линия» на JS — перенос liniya.py (эталон — он, рядом): заготовка онбординга на линию и проверка карточек на всех
// языках. Node 18+, CommonJS, без пакетов; в сеть не ходит. Команды, коды ответа и тексты — те же, что у liniya.py
// (описание — в его шапке, она же DOC ниже).
//
// Запуск в GM Copilot: {{node}} "{{tools}}/run.cjs" liniya tools/liniya.cjs <команда> …; напрямую — node liniya.cjs.
// Части — pechat.cjs (печать HTML и PDF) и velichiny.cjs (величины), PDF — oformlenie.cjs (копия gm-copilot/dizayn).
//
// Как JS держит поведение Python: словари с порядком вставки — Map (карточки, разделы, словарь), Counter — Map по
// ключу величины; шаблоны регулярных выражений — Python-шаблоны через sovm.re; длины слов — по кодовым точкам; glob —
// своим обходом папки (имена с точкой впереди «*» не берёт, на Windows без учёта регистра, как glob Python).
// Чем отличается от Python: текст сбоя (код 14) — «тип: текст» ошибки JS, если ошибка — не Python-образца.
const fs = require('fs');
const os = require('os');
const path = require('path');

function najtiSovm() {
  let d = __dirname;
  for (;;) {
    for (const k of [['sovm'], ['backlog', 'tools', 'sovm'], ['js', 'sovm'], ['tools', 'sovm']]) {
      const p = path.join(d, ...k, 'sovm.cjs');
      if (fs.existsSync(p)) return p;
    }
    const v = path.dirname(d);
    if (v === d) throw new Error('liniya.cjs: не найден модуль совместимости sovm (sovm/sovm.cjs)');
    d = v;
  }
}
const sovm = require(najtiSovm());
const { re, str: S, dt, ospath, json, pyPercent, pyPrint, pyRepr, PyError } = sovm;
const pechat = require(path.join(__dirname, 'pechat.cjs'));
const velichiny = require(path.join(__dirname, 'velichiny.cjs'));

const E = module.exports;
const DOC = "«Линия» — инструмент навыка: заготовка онбординга на линию и проверка карточек на всех языках.\n\n    python liniya.py start <имя линии> [языки через запятую, по умолчанию ru,zh,uz,tg,ky]\n    python liniya.py check <имя линии>\n    python liniya.py print <имя линии> [bez-pdf]     инструкция HTML и PDF — только после проверки\n\nПапка линии — .liniya/<имя>/ в рабочей папке: fakty.md (факты из документов производителя со ссылкой на\nстраницу), slovar.md (термины на всех языках), kartochka-<язык>.md (карточка оператора), voprosy.md (чего\nв документах нет). Ответ — строка `LN <код> <слово> <файл>`. Коды: 0 — готово; 10 — проверка не прошла, по\nотчёту; 11 — неверный вызов; 12 — папка недоступна; 14 — сбой.\n\nПроверка — кодом, без модели. Величина — число со знаком и единицей: «−0,09 МПа» не равно «0,09 МПа» и «−0,09 бар».\nВеличины русской карточки есть в столбце фактов с той же единицей; в каждом шаге, строке и пункте всех языков —\nте же величины; разделы, шаги, строки, пункты и знаки безопасности на месте; термины словаря стоят в тех же шагах\n(так ловится и перестановка шагов). Смысл перевода код не проверяет: карточка без подписи носителя языка — черновик.\n";

const PAPKA = '.liniya';
const YAZYKI = { ru: 'русский', zh: 'китайский', uz: 'узбекский', tg: 'таджикский', ky: 'киргизский',
  en: 'английский', kk: 'казахский' };
const PO_UMOLCHANIYU = ['ru', 'zh', 'uz', 'tg', 'ky'];
const RAZDELY = [['liniya', 'Что это за линия'], ['pusk', 'Пуск'], ['ostanovka', 'Остановка'],
  ['neispravnosti', 'Неисправности'], ['bezopasnost', 'Безопасность'], ['uhod', 'Ежедневный уход']];
const RX_RAZDEL = re.compile('<!--\\s*razdel:\\s*([a-z]+)\\s*-->');
const RX_SHAG = re.compile('^\\s*(\\d+)[.)](?:\\s+(.*))?$');  // пустой «1.» заготовки — пустой шаг, а не число «1» в тексте
// Пункт списка и его знак: [!] осторожно, [x] запрещено, [o] обязательно (средства защиты) — метки не переводятся,
// поэтому знаки безопасности сверяются на всех языках
const RX_PUNKT_STR = re.compile('^\\s*[-*]\\s+(?:\\[([!xo])\\]\\s*)?(.*)$');
const RX_NOSITEL = re.compile('(?im)^Проверил носитель языка:[ \\t]*(.*)$');  // не \s*: перескочит строку
// Подпись носителя — имя и фамилия и дата проверки: «Анвар Каримов, 2026-11-28». Прочерк, «нет», «модель» — не подпись.
const RX_PODPIS = re.compile("^(?P<imya>[^\\W\\d_][^\\W\\d_'’ʻ.\\-]*(?:\\s+[^\\W\\d_][^\\W\\d_'’ʻ.\\-]*)+)\\s*,\\s*(?P<data>\\d{4}-\\d{2}-\\d{2})$");
const NE_PODPIS = new Set(['модель', 'нейросеть', 'ии', 'ai', 'gpt', 'нет', 'не', 'проверено', 'проверен', 'проверила',
  'черновик', 'никто', 'автоматически', 'машинный', 'перевод', 'model', 'none', 'no', 'translator', 'переводчик',
  'носитель', 'языка', 'основа', 'claude', 'gigachat', 'гигачат', 'chatgpt', 'deepseek']);
const VID = { tekst: 'текст раздела', shag: 'шаг', stroka: 'строка', punkt: 'пункт', zag: 'заголовок' };

const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const getYaz = (y) => (own(YAZYKI, y) ? YAZYKI[y] : y);
const cps = (s) => Array.from(s);
const zamenitVse = (s, a, b) => s.split(a).join(b);
const RAZDELY_MAP = new Map(RAZDELY);

class Otkaz extends Error {
  constructor(kod, slovo, tekst) {
    super(tekst);
    this.name = 'Otkaz';
    this.kod = kod; this.slovo = slovo; this.tekst = tekst;
  }
}

// ---------- ошибки ОС — как str(OSError) у Python ----------

const WIN = process.platform === 'win32';
const ERRNO = { EPERM: [1, 'Operation not permitted'], ENOENT: [2, 'No such file or directory'],
  EACCES: [13, 'Permission denied'], EEXIST: [17, 'File exists'], ENOTDIR: [20, 'Not a directory'],
  EISDIR: [21, 'Is a directory'], EINVAL: [22, 'Invalid argument'] };
const kodOs = (e) => (e.code === 'EISDIR' && WIN ? 'EACCES' : e.code);
const oshibkaOs = (e) => !!e && typeof e.code === 'string' && typeof e.syscall === 'string';
function imyaOs(e) {
  const k = kodOs(e);
  if (k === 'ENOENT') return 'FileNotFoundError';
  if (k === 'EACCES' || k === 'EPERM') return 'PermissionError';
  if (k === 'EISDIR') return 'IsADirectoryError';
  if (k === 'ENOTDIR') return 'NotADirectoryError';
  if (k === 'EEXIST') return 'FileExistsError';
  return 'OSError';
}
/** str(OSError) Python: «[Errno N] текст: 'путь'». */
function strOs(e) {
  const z = ERRNO[kodOs(e)];
  if (!z) return String(e.message);
  return '[Errno ' + z[0] + '] ' + z[1] + (typeof e.path === 'string' ? ': ' + pyRepr(e.path) : '');
}
/** Ошибка fs с путём, как его назвал Python (os.path.join, а не путь Node). */
function sPutem(e, put) {
  if (oshibkaOs(e)) e.path = put;
  return e;
}

function _put(liniya, ...chasti) {
  const imya = S.strip(re.sub('[^\\w.-]+', '-', S.strip(liniya), 0, re.U), '-');
  if (!imya) throw new Otkaz(11, 'USAGE', 'Нужно имя линии, например «розлив-SICI».');
  return ospath.join(PAPKA, imya, ...chasti);
}

/** open(p, 'w', encoding='utf-8', newline=…).write(tekst); eol — чем Python заменит '\n' (newline=None: os.linesep). */
function zapisat(p, tekst, eol = '\n') {
  try {
    fs.writeFileSync(p, eol === '\n' ? tekst : zamenitVse(tekst, '\n', eol), 'utf8');
  } catch (e) {
    throw sPutem(e, p);
  }
}

function _otvet(kod, slovo, tekst) {
  const p = ospath.join(PAPKA, 'otvet.md');
  try {
    try {
      fs.mkdirSync(PAPKA, { recursive: true });
    } catch (e) {
      throw sPutem(e, PAPKA);
    }
    zapisat(p, S.rstrip(tekst) + '\n');
  } catch (e) {
    if (!oshibkaOs(e)) throw e;
    pyPrint('LN 12 ENV — в рабочую папку нельзя писать: ' + strOs(e));
    return 12;
  }
  pyPrint(pyPercent('LN %d %s %s', [kod, slovo, zamenitVse(p, ospath.SEP, '/')]));
  return kod;
}

function _chitat(p) {
  try {
    return pechat.chitat(p);  // -sig: Блокнот Windows пишет BOM
  } catch (e) {
    throw sPutem(e, p);
  }
}

/** glob.glob(os.path.join(papka, shablon)): «*» — любые знаки; имена с точкой впереди не берёт; на Windows регистр
 *  не важен. Порядок — как отдаёт папка (Python его потом сортирует сам, где нужно). */
function glob(papka, shablon) {
  let imena;
  try {
    imena = fs.readdirSync(papka);
  } catch (e) {
    return [];
  }
  const rx = new RegExp('^' + shablon.split('*').map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\s\\S]*') + '$',
    WIN ? 'iu' : 'u');
  return imena.filter((n) => !n.startsWith('.') && rx.test(n)).map((n) => ospath.join(papka, n));
}

const mtime = (p) => fs.statSync(p, { bigint: true }).mtimeNs;

// ---------- заготовка ----------

function shablon_kartochki(yazyk) {
  let s = ['# Карточка оператора — ' + getYaz(yazyk), '', 'Язык: ' + yazyk, 'Проверил носитель языка: ', '',
    '<!-- Заголовки и текст — на языке карточки. Метки razdel не переводить и не удалять. Подпись носителя —'
    + ' «Имя Фамилия, ГГГГ-ММ-ДД», ставит только человек. -->', ''];
  for (const [kod, zag] of RAZDELY) {
    s = s.concat(['<!-- razdel: ' + kod + ' -->', '## ' + zag, '']);
    if (kod === 'neispravnosti') s = s.concat(['| Что видно | Почему | Что сделать | Кого звать |', '|---|---|---|---|', '']);
    else if (['pusk', 'ostanovka', 'uhod'].includes(kod)) s = s.concat(['1. ', '']);
    else if (kod === 'bezopasnost') s = s.concat(['- [x] ', '']);
    else s = s.concat(['', '']);
  }
  return s.join('\n');
}

const FAKTY = `# Факты из документов производителя

Каждая строка — один факт и где он написан: документ, страница или раздел. Числа карточек берутся только
из столбца «Факт», с той же единицей. Чего в документах нет — в voprosy.md, а не сюда.

| Факт | Документ, страница |
|---|---|
`;
const SLOVAR = (shapka, cherty) => `# Словарь терминов

Один термин — одна строка, на каждом языке линии. Термин в карточке пишется так, как здесь (окончание может
меняться). Строку подтверждает инженер или носитель языка — отметка в последнем столбце.

| ${shapka} | Подтвердил |
|${cherty}---|
`;
const SCHEMA = `# Схема линии

Узлы или этапы по порядку, каждый строкой «- <термин>» — русским термином из словаря: подписи на других
языках инструмент берёт из словаря. Пусто — схемы в инструкции не будет.

`;
const VOPROSY = `# Чего в документах нет

Что нужно оператору, но в документах производителя не нашлось. Не додумывать — спросить инженера.

`;

function nachat(liniya, yazyki = null) {
  yazyki = (yazyki || PO_UMOLCHANIYU.join(',')).split(',').filter((y) => S.strip(y)).map((y) => S.strip(y));
  const chuzhie = yazyki.filter((y) => !own(YAZYKI, y));
  if (chuzhie.length || !yazyki.includes('ru')) {
    throw new Otkaz(10, 'LANGUAGES', 'Языки — коды из списка: ' + Object.entries(YAZYKI).map(([k, v]) => k + ' (' + v + ')')
      .join(', ') + '; русский обязателен. Не узнал: ' + (chuzhie.join(', ') || '—'));
  }
  const papka = _put(liniya);
  try {
    fs.mkdirSync(papka, { recursive: true });
  } catch (e) {
    if (!oshibkaOs(e)) throw e;
    throw new Otkaz(12, 'ENV', 'Папку линии не создать: ' + strOs(sPutem(e, papka)));
  }
  const sozdano = [];
  const fayly = [['fakty.md', FAKTY], ['voprosy.md', VOPROSY], ['schema.md', SCHEMA],
    ['slovar.md', SLOVAR(yazyki.join(' | '), '---|'.repeat(yazyki.length))],
    ['yazyki.txt', yazyki.join(',') + '\n']].concat(yazyki.map((y) => ['kartochka-' + y + '.md', shablon_kartochki(y)]));
  for (const [imya, tekst] of fayly) {
    const p = ospath.join(papka, imya);
    if (!ospath.exists(p)) {
      zapisat(p, tekst);
      sozdano.push(imya);
    }
  }
  const uzhe = [...new Set(fayly.map(([i]) => i))].filter((i) => !sozdano.includes(i)).sort(json.cmpCodepoints);
  return 'Линия «' + liniya + '»: папка ' + zamenitVse(papka, ospath.SEP, '/') + '\nСоздано: ' + (sozdano.join(', ') || '—')
    + '\nУже было — не тронуто: ' + (uzhe.join(', ') || '—') + '\n\nДальше: факты из документов → fakty.md, '
    + 'термины → slovar.md, карточка на русском, затем остальные языки; в конце `check`.';
}

// ---------- разбор ----------

function _bez_sluzhebnogo(tekst) {
  tekst = re.sub('<!--.*?-->', ' ', tekst, 0, re.S);
  return re.sub('(?m)^(Язык|Проверил носитель языка):.*$', ' ', tekst);
}

/** Мешок величин: Map «ключ» → [величина, сколько] (collections.Counter с порядком первого появления). */
function schet(vel) {
  const c = new Map();
  for (const v of vel) {
    const k = v.join('\u0000');
    if (c.has(k)) c.get(k)[1] += 1; else c.set(k, [v, 1]);
  }
  return c;
}
const ravnySchety = (a, b) => a.size === b.size && [...a].every(([k, [, n]]) => b.has(k) && b.get(k)[1] === n);
/** (a - b).elements() */
function raznost(a, b) {
  const out = [];
  for (const [k, [v, n]] of a) {
    const m = n - (b.has(k) ? b.get(k)[1] : 0);
    for (let i = 0; i < m; i++) out.push(v);
  }
  return out;
}
/** sorted() кортежей строк — по кодовым точкам */
function sortVel(sp) {
  return sp.slice().sort((x, y) => {
    for (let i = 0; i < 3; i++) { const c = json.cmpCodepoints(x[i], y[i]); if (c) return c; }
    return 0;
  });
}

/** Величины текста мешком: служебные строки и номера шагов не считаются. */
function chisla(tekst) {
  tekst = re.sub('(?m)^\\s*\\d+[.)]\\s', ' ', _bez_sluzhebnogo(tekst));
  return schet(velichiny.velichiny(tekst));
}

/** Карточка → Map {раздел: [[вид, номер, текст, знак]]}; заголовок карточки — раздел 'zag'. */
function chasti(tekst) {
  const kuski = RX_RAZDEL.split(tekst);
  const out = new Map();
  const zag = re.search('(?m)^#\\s+(.+)$', kuski[0]);
  out.set('zag', [['zag', 0, zag ? S.strip(zag.group(1)) : '', '']]);
  for (let i = 1; i < kuski.length - 1; i += 2) {
    const elementy = [], svobodno = [];
    let tablica = 0, n_punkt = 0;
    for (const s of re.sub('<!--.*?-->', ' ', kuski[i + 1], 0, re.S).split('\n')) {
      const st = S.strip(s);
      if (!st || st.startsWith('## ')) continue;
      const m = RX_SHAG.match(st), p = RX_PUNKT_STR.match(st);
      if (st.startsWith('|')) {
        if (re.match('^\\|[\\s|:-]*$', st)) continue;
        tablica += 1;
        if (tablica > 1) {  // первая строка — шапка
          elementy.push(['stroka', tablica - 1, S.strip(st, '|').split('|').map((k) => S.strip(k)).join(' '), '']);
        }
      } else if (m) {
        if (S.strip(m.group(2) || '')) elementy.push(['shag', intPy(m.group(1)), S.strip(m.group(2)), '']);
      } else if (p) {
        if (S.strip(p.group(2))) {
          n_punkt += 1;
          elementy.push(['punkt', n_punkt, S.strip(p.group(2)), p.group(1) || '']);
        }
      } else {
        svobodno.push(st);
      }
    }
    out.set(kuski[i], (svobodno.length ? [['tekst', 0, svobodno.join(' '), '']] : []).concat(elementy));
  }
  return out;
}

/** int() Python для \d+: цифры Юникода — их значения. */
function intPy(s) {
  let n = 0;
  for (const ch of s) {
    let c = ch.codePointAt(0), k = 0;
    while (/\p{Nd}/u.test(String.fromCodePoint(c - 1)) && k < 100) { c -= 1; k += 1; }
    n = n * 10 + (k % 10);
  }
  return n;
}

/** Map {код раздела: [шагов, строк таблицы, пунктов списка, знаки пунктов]} по меткам razdel. */
function razdely(tekst) {
  const out = new Map();
  for (const [kod, el] of chasti(tekst)) {
    if (kod === 'zag') continue;
    const n = (vid) => el.filter((e) => e[0] === vid).length;
    out.set(kod, [n('shag'), n('stroka'), n('punkt'), el.filter((e) => e[0] === 'punkt').map((e) => e[3] || '·').join('')]);
  }
  return out;
}

/** Строки словаря: [Map {язык: термин, '_podtverdil': кто}] — по шапке таблицы. */
function slovar(tekst, yazyki) {
  const stroki = tekst.split('\n').filter((s) => S.strip(s).startsWith('|'));
  if (stroki.length < 2) return [];
  const shapka = S.strip(S.strip(stroki[0]), '|').split('|').map((k) => S.strip(k));
  const out = [];
  for (const s of stroki.slice(1)) {
    if (re.match('^\\|[\\s|:-]*$', S.strip(s))) continue;
    const kl = S.strip(S.strip(s), '|').split('|').map((k) => S.strip(k));
    const zapis = new Map();
    for (const y of yazyki) if (shapka.includes(y) && shapka.indexOf(y) < kl.length) zapis.set(y, kl[shapka.indexOf(y)]);
    if ([...zapis.values()].some((v) => v)) {
      if (shapka.includes('Подтвердил') && shapka.indexOf('Подтвердил') < kl.length) {
        zapis.set('_podtverdil', kl[shapka.indexOf('Подтвердил')]);
      }
      out.push(zapis);
    }
  }
  return out;
}
const zget = (z, k, d = undefined) => (z.has(k) ? z.get(k) : d);

function _prostoy(t) {
  return re.sub("['’ʻ`]", "'", zamenitVse(S.lower(t), 'ё', 'е'));
}

function _osnova(slovo) {
  const a = cps(slovo);
  return a.length <= 4 ? slovo : a.slice(0, Math.max(4, a.length - 2)).join('');
}

/** Стоит ли термин в тексте: иероглифы — дословно; слова — по основе, окончание может меняться. */
function termin_v(termin, tekst) {
  termin = _prostoy(S.strip(termin));
  tekst = _prostoy(tekst);
  if (!termin) return false;
  if (re.search('[\u3000-\u9fff]', termin)) return tekst.includes(termin);
  return S.split(termin).every((w) => re.search(_rx_slova(w), tekst));
}

/** Основа и окончание разумной длины: «слив» — «слива», но не «сливайте». */
function _rx_slova(w) {
  const o = _osnova(w);
  const lw = cps(w).length, lo = cps(o).length;
  const k = lo < lw ? lw - lo + 4 : 3;
  return "(?<![^\\W\\d_'])" + re.escape(o) + "[^\\W\\d_']{0," + k + "}(?![^\\W\\d_'])";
}

/** [подписано ли, что не так] — подпись «Имя Фамилия, ГГГГ-ММ-ДД». */
function podpis_nositelya(tekst) {
  const m = RX_NOSITEL.search(tekst);
  const z = m ? S.strip(m.group(1)) : '';
  if (!z) return [false, 'подписи нет'];
  const p = RX_PODPIS.match(z);
  if (!p) return [false, '«' + z + '» — не подпись: нужно «Имя Фамилия, ГГГГ-ММ-ДД»'];
  if (S.split(zamenitVse(_prostoy(p.group('imya')), '.', ' ')).some((x) => NE_PODPIS.has(x))) {
    return [false, '«' + z + '» — подпись ставит человек, носитель языка, своим именем'];
  }
  let d;
  try {
    d = dt.date(...p.group('data').split('-').map(intPy));
  } catch (e) {
    if (e instanceof PyError && e.pyType === 'ValueError') return [false, '«' + z + '» — такой даты нет'];
    throw e;
  }
  if (d.toordinal() > dt.PyDate.today().toordinal()) return [false, '«' + z + '» — дата проверки ещё не наступила'];
  return [true, ''];
}

/** Величины столбца «Факт» таблицы фактов: номера страниц и даты чтения из столбца документа не в счёт. */
function fakty_velichiny(tekst) {
  const out = [];
  const stroki = tekst.split('\n').filter((s) => S.strip(s).startsWith('|') && !re.match('^\\|[\\s|:-]*$', S.strip(s)));
  for (const s of stroki.slice(1)) out.push(...velichiny.velichiny(S.strip(S.strip(s), '|').split('|')[0]));
  return schet(out);
}

function _gde(kod, el) {
  const zag = RAZDELY_MAP.has(kod) ? RAZDELY_MAP.get(kod) : kod;
  if (el[0] === 'tekst' || el[0] === 'zag') return el[0] === 'tekst' ? '«' + zag + '», ' + VID[el[0]] : 'заголовок';
  return '«' + zag + '», ' + VID[el[0]] + ' ' + el[1];
}

/** {(раздел, вид, номер): элемент} — ключ строкой. */
function _po_klyuchu(ch) {
  const out = new Map();
  for (const [kod, el] of ch) for (const e of el) out.set([kod, e[0], e[1]].join('\u0000'), [kod, e]);
  return out;
}

/** Печать в print/ старше карточек, фактов или словаря — значит, напечатаны прежние карточки. */
function _ustarelo(papka) {
  const pechat_ = glob(ospath.join(papka, 'print'), 'instrukciya*.*');
  if (!pechat_.length) return false;
  const istochniki = glob(papka, '*.md');
  if (!istochniki.length) return false;
  const maks = istochniki.map(mtime).reduce((a, b) => (b > a ? b : a));
  const min = pechat_.map(mtime).reduce((a, b) => (b < a ? b : a));
  return maks > min;
}

// ---------- проверка ----------

function _yazyki_iz(papka) {
  return S.strip(_chitat(ospath.join(papka, 'yazyki.txt'))).split(',').filter((y) => S.strip(y)).map((y) => S.strip(y));
}

function proverit(liniya) {
  const papka = _put(liniya);
  if (!ospath.isdir(papka)) throw new Otkaz(10, 'NOTFOUND', 'Линии «' + liniya + '» нет — начните командой `start`.');
  let yazyki;
  try {
    yazyki = _yazyki_iz(papka);
  } catch (e) {
    if (!oshibkaOs(e)) throw e;
    yazyki = PO_UMOLCHANIYU.slice();
  }
  const oshibki = [], chernoviki = [];
  let lishnie = glob(papka, 'kartochka-*.md').map((p) => cps(ospath.basename(p)).slice(10, -3).join(''))
    .sort(json.cmpCodepoints);
  lishnie = lishnie.filter((y) => !yazyki.includes(y));
  if (lishnie.length) {
    oshibki.push('карточки на языках ' + lishnie.join(', ') + ' есть, а в yazyki.txt их нет — они не проверяются: '
      + 'добавьте языки в yazyki.txt через запятую');
  }
  const kartochki = new Map();
  for (const y of yazyki) {
    const p = ospath.join(papka, 'kartochka-' + y + '.md');
    if (!ospath.isfile(p)) oshibki.push('нет карточки на языке «' + getYaz(y) + '» (' + ospath.basename(p) + ')');
    else kartochki.set(y, _chitat(p));
  }
  if (!kartochki.has('ru')) {
    throw new Otkaz(10, 'CHECK', 'Нет русской карточки — с неё сверяются остальные.\n\n' + oshibki.map((o) => '- ' + o).join('\n'));
  }
  const ru = kartochki.get('ru');
  const ru_ch = chasti(ru);
  const ru_razd = razdely(ru);
  // разделы на месте и не пустые; безопасность — каждым пунктом со знаком
  for (const [kod, zag] of RAZDELY) {
    if (!ru_razd.has(kod)) oshibki.push('в русской карточке нет раздела «' + zag + '» (метка razdel: ' + kod + ')');
    else if (!ru_ch.get(kod).length) oshibki.push('в русской карточке раздел «' + zag + '» пуст');
  }
  for (const kod of ['pusk', 'ostanovka']) {
    if (ru_razd.has(kod) && ru_ch.get(kod).length && ru_razd.get(kod)[0] === 0) {
      oshibki.push('в русской карточке раздел «' + RAZDELY_MAP.get(kod) + '» без шагов');
    }
  }
  if (ru_razd.has('neispravnosti') && ru_ch.get('neispravnosti').length && ru_razd.get('neispravnosti')[1] === 0) {
    oshibki.push('в русской карточке в «Неисправностях» нет ни одной строки таблицы');
  }
  if (ru_razd.has('bezopasnost') && ru_ch.get('bezopasnost').length) {
    const punkty = ru_ch.get('bezopasnost').filter((e) => e[0] === 'punkt');
    if (!punkty.length) {
      oshibki.push('в русской карточке в «Безопасности» нет пунктов: каждое предупреждение — пунктом «- [x] …»');
    }
    const bez = punkty.filter((e) => !e[3]).map((e) => e[1]);
    if (bez.length) {
      oshibki.push('в русской карточке в «Безопасности» пункты ' + bez.join(', ') + ' без знака: [!] осторожно, '
        + '[x] запрещено, [o] обязательно');
    }
  }
  // величины русской карточки — из столбца фактов, с тем же знаком и единицей
  const p_fakty = ospath.join(papka, 'fakty.md');
  const fakty = ospath.isfile(p_fakty) ? fakty_velichiny(_chitat(p_fakty)) : new Map();
  const pridumano = [];
  for (const [kod, el] of ru_ch) {
    for (const e of el) {
      for (const v of velichiny.velichiny(e[2])) {
        if (!fakty.has(v.join('\u0000'))) {
          const pohozhie = [...fakty.values()].map(([f]) => f).filter((f) => f[1] === v[1] && f.join('\u0000') !== v.join('\u0000'))
            .map(velichiny.pokaz);
          pridumano.push(velichiny.pokaz(v) + ' (' + _gde(kod, e) + ')' + (pohozhie.length ? '; в фактах — '
            + pohozhie.join(', ') : ''));
        }
      }
    }
  }
  if (pridumano.length) {
    oshibki.push('в русской карточке величины, которых нет в фактах из документов (столбец «Факт», с той же '
      + 'единицей и знаком): ' + pridumano.join('; ') + ' — откуда они?');
  }
  const p_slovar = ospath.join(papka, 'slovar.md');
  const terminy = ospath.isfile(p_slovar) ? slovar(_chitat(p_slovar), yazyki) : [];
  if (kartochki.size > 1 && !terminy.length) {
    oshibki.push('словарь пуст или в шапке не коды языков (нужно «| ru | zh | … | Подтвердил |»): без словаря '
      + 'не сверить термины и порядок шагов');
  }
  const ispolzovany = terminy.filter((z) => zget(z, 'ru') && termin_v(z.get('ru'), ru));
  const ru_po = _po_klyuchu(ru_ch);
  for (const [y, t] of kartochki) {
    if (y === 'ru') continue;
    const imya = getYaz(y);
    const raz = razdely(t);
    for (const [kod, zag] of RAZDELY) {
      if (ru_razd.has(kod) && !raz.has(kod)) {
        oshibki.push(imya + ': нет раздела «' + zag + '» (метка razdel: ' + kod + ')');
      } else if (ru_razd.has(kod) && raz.get(kod).join('\u0000') !== ru_razd.get(kod).join('\u0000')) {
        const a = raz.get(kod), b = ru_razd.get(kod);
        oshibki.push(pyPercent('%s: в разделе «%s» шагов %d, строк таблицы %d, пунктов %d (знаки %s) — в русской %d, %d, '
          + '%d (знаки %s)', [imya, zag].concat(a, b)));
      }
    }
    const y_po = _po_klyuchu(chasti(t));
    for (const [klyuch, [kod, e]] of ru_po) {
      if (!y_po.has(klyuch)) continue;  // пропавший шаг или пункт уже назван выше
      const ey = y_po.get(klyuch)[1];
      const mesto = _gde(kod, e);
      const a = schet(velichiny.velichiny(e[2])), b = schet(velichiny.velichiny(ey[2]));
      if (!ravnySchety(a, b)) {
        const net = raznost(a, b), lishnee = raznost(b, a);
        oshibki.push(imya + ', ' + mesto + ': числа не совпадают с русской'
          + (net.length ? '; потеряно: ' + sortVel(net).map(velichiny.pokaz).join(', ') : '')
          + (lishnee.length ? '; лишнее: ' + sortVel(lishnee).map(velichiny.pokaz).join(', ') : ''));
      }
      for (const z of ispolzovany) {
        if (!termin_v(z.get('ru'), e[2])) continue;
        const t_y = zget(z, y, '');
        if (!t_y) continue;  // нет перевода в словаре — ниже, одной строкой на термин
        if (!termin_v(t_y, ey[2])) {
          oshibki.push(imya + ', ' + mesto + ': термин «' + z.get('ru') + '» должен стоять как «' + t_y + '» (по словарю) — '
            + 'его там нет; переставлены шаги или термин заменён');
        }
      }
    }
    for (const z of ispolzovany) {
      if (!zget(z, y)) oshibki.push('словарь: у термина «' + z.get('ru') + '» нет перевода на ' + imya);
    }
    const [ok, pochemu] = podpis_nositelya(t);
    if (!ok) chernoviki.push(imya + ' (' + pochemu + ')');
  }
  // узлы схемы — термины словаря на всех языках: подписи схемы берутся только оттуда и влезают в узел
  for (const uzel of pechat.uzly_shemy(papka)) {
    const zapis = terminy.find((z) => S.lower(zget(z, 'ru', '')) === S.lower(uzel));
    if (!zapis) {
      oshibki.push('схема: узла «' + uzel + '» нет в словаре — подпись на других языках взять неоткуда');
      continue;
    }
    const net = [...kartochki.keys()].filter((y) => y !== 'ru' && !zget(zapis, y)).map(getYaz);
    if (net.length) oshibki.push('схема: у узла «' + uzel + '» нет перевода в словаре на ' + net.join(', '));
    const dlinnye = [...kartochki.keys()].filter((y) => !pechat.podpis_vlezaet(zget(zapis, y) || uzel))
      .map((y) => zget(zapis, y) || uzel);
    if (dlinnye.length) {
      oshibki.push('схема: подпись узла не влезает в три строки — ' + dlinnye.map((d) => '«' + d + '»').join(', ')
        + '; сократите термин в словаре');
    }
  }
  const ustarelo = _ustarelo(papka);
  if (ustarelo) {
    try {
      zapisat(ospath.join(papka, 'print', 'УСТАРЕЛО — напечатать заново.txt'), 'Карточки менялись после печати. Эти HTML '
        + 'и PDF — прежние; команда print напечатает заново.\n', os.EOL);
    } catch (e) {
      if (!oshibkaOs(e)) throw e;
    }
  }
  if (oshibki.length) {
    throw new Otkaz(10, 'CHECK', 'Карточки линии «' + liniya + '» не прошли проверку:\n\n' + oshibki.map((o) => '- ' + o)
      .join('\n') + (ustarelo ? '\n\nВ print/ лежит печать прежних карточек — операторам её не выдавать.' : ''));
  }
  const nepodtv = terminy.filter((z) => zget(z, 'ru') && !zget(z, '_podtverdil')).map((z) => z.get('ru'));
  const s = ['Карточки линии «' + liniya + '» прошли проверку программой: ' + [...kartochki.keys()].map(getYaz).join(', ') + '.',
    'Величины русской карточки — из фактов, с той же единицей и знаком; в каждом шаге, строке и пункте всех языков '
    + '— те же величины; разделы, шаги, пункты и знаки безопасности на месте; термины словаря стоят в тех же шагах.',
    'Программа не проверяет смысл перевода (не стал ли запрет разрешением), полноту безопасности по документам и то, '
    + 'к какому узлу относится предел, — это читают инженер и носитель языка.'];
  if (terminy.length && nepodtv.length) {
    s.push('Термины без подтверждения в словаре: ' + nepodtv.length + ' из ' + terminy.length + ' (' + nepodtv.join(', ') + ').');
  }
  if (chernoviki.length) {
    s.push('Черновик, перевод не подписан носителем языка: ' + chernoviki.join('; ') + '. Перевод сделан моделью — перед '
      + 'выдачей операторам его читает носитель и сам ставит подпись «Проверил носитель языка: Имя Фамилия, ГГГГ-ММ-ДД».');
  }
  if (ustarelo) s.push('В print/ — печать прежних карточек: напечатайте заново командой print.');
  return s.join('\n');
}

/** `print`: только после проверки — красивая страница с потерянным числом опаснее некрасивой. */
function pechat_instrukcii(liniya, rezhim = '') {
  let otchet_proverki = proverit(liniya);
  const papka = _put(liniya);
  const yazyki = _yazyki_iz(papka);
  const kartochki = new Map(yazyki.map((y) => [y, _chitat(ospath.join(papka, 'kartochka-' + y + '.md'))]));
  const terminy = ospath.isfile(ospath.join(papka, 'slovar.md')) ? slovar(_chitat(ospath.join(papka, 'slovar.md')), yazyki)
    : [];
  const podpisany = new Set(yazyki.filter((y) => y !== 'ru' && podpis_nositelya(kartochki.get(y))[0]));
  const [vse, stroki] = pechat.napechatat(papka, yazyki, kartochki, terminy, RAZDELY, YAZYKI, rezhim !== 'bez-pdf',
    podpisany);
  try {
    fs.unlinkSync(ospath.join(papka, 'print', 'УСТАРЕЛО — напечатать заново.txt'));
  } catch (e) {
    if (!oshibkaOs(e)) throw e;
  }
  otchet_proverki = zamenitVse(otchet_proverki, '\nВ print/ — печать прежних карточек: напечатайте заново командой print.', '');
  return 'Инструкция линии «' + liniya + '» напечатана.\n\nВсе языки, с выбором языка: ' + zamenitVse(vse, ospath.SEP, '/')
    + '\nПо языкам:\n' + stroki.join('\n') + '\n\n' + otchet_proverki;
}

const KOMANDY = { start: nachat, check: proverit, print: pechat_instrukcii };
const RX_YAZYKI = re.compile('^[a-z]+(,[a-z]+)+$|^(' + Object.keys(YAZYKI).join('|') + ')$');

// Языки словами («русский,узбекский», «узбекский таджикский») — тоже языки, а не хвост имени линии (раньше
// слова уходили в имя, и заготовка ставила все пять языков по умолчанию). Сравнение — по началу слова.
const OSNOVY_YAZYKOV = { русск: 'ru', китай: 'zh', узбек: 'uz', таджи: 'tg', кирги: 'ky', кыргы: 'ky', англи: 'en',
  казах: 'kk' };

function _kod_yazyka(slovo) {
  slovo = S.lower(S.strip(slovo));
  if (own(YAZYKI, slovo)) return slovo;
  const k = Object.entries(OSNOVY_YAZYKOV).find(([osn]) => slovo.startsWith(osn));
  return k ? k[1] : null;
}

/** С конца аргументов — слова и коды языков (через запятую или пробел): [сколько слов с конца, 'ru,uz'] или [0, null]. */
function _yazyki_v_hvoste(ostatok) {
  let kody = [], n = 0;
  for (const tok of ostatok.slice(1).reverse()) {
    const chasti_ = tok.split(',').filter((c) => S.strip(c));
    const k = chasti_.map(_kod_yazyka);
    if (!chasti_.length || k.includes(null)) break;
    kody = k.concat(kody);
    n += 1;
  }
  return n ? [n, [...new Set(kody)].join(',')] : [0, null];
}

/** Имя линии с пробелом без кавычек («розлив SICI») — тоже имя: склеиваем всё, кроме режима или языков в конце. */
function _argumenty(komanda, ostatok) {
  if (komanda === 'start' && ostatok.length > 1) {
    const [n, kody] = _yazyki_v_hvoste(ostatok);
    if (n) return [ostatok.slice(0, -n).join(' '), kody];
  }
  if (komanda === 'start' && ostatok.length > 1 && RX_YAZYKI.match(ostatok[ostatok.length - 1])) {
    return [ostatok.slice(0, -1).join(' '), ostatok[ostatok.length - 1]];
  }
  if (komanda === 'print' && ostatok.length > 1 && ostatok[ostatok.length - 1] === 'bez-pdf') {
    return [ostatok.slice(0, -1).join(' '), 'bez-pdf'];
  }
  return [ostatok.join(' ')];
}

// Прежние имена команд (латиницей по-русски) — молча понимаются; в тексте навыка только английские
const STARYE_KOMANDY = { nachat: 'start', proverit: 'check' };

// type(e).__name__ и str(e) ошибки — как у Python, где ошибка — Python-образца
function imyaOshibki(e) {
  if (e instanceof PyError) return e.pyType;
  if (oshibkaOs(e)) return imyaOs(e);
  return (e && e.name) || 'Error';
}
function strOshibki(e) {
  if (e instanceof PyError) return e.message;
  if (oshibkaOs(e)) return strOs(e);
  return String(e && e.message);
}

function main(argv = null) {
  argv = (argv === null ? process.argv.slice(2) : argv).slice();
  if (argv.length) argv[0] = own(STARYE_KOMANDY, argv[0]) ? STARYE_KOMANDY[argv[0]] : argv[0];
  if (argv.length < 2 || !own(KOMANDY, argv[0])) {
    pyPrint(DOC);
    pyPrint('LN 11 USAGE —');
    return 11;
  }
  try {
    return _otvet(0, 'OK', KOMANDY[argv[0]](..._argumenty(argv[0], argv.slice(1))));
  } catch (e) {
    if (e instanceof Otkaz) return _otvet(e.kod, e.slovo, e.tekst);
    // сбой — строкой, а не трассой в чат
    return _otvet(14, 'FAILURE', 'Сбой инструмента: ' + imyaOshibki(e) + ': ' + strOshibki(e));
  }
}

Object.assign(E, { DOC, PAPKA, YAZYKI, PO_UMOLCHANIYU, RAZDELY, RX_RAZDEL, RX_SHAG, RX_PUNKT_STR, RX_NOSITEL, RX_PODPIS,
  NE_PODPIS, VID, Otkaz, _put, _otvet, _chitat, glob, shablon_kartochki, FAKTY, SLOVAR, SCHEMA, VOPROSY, nachat,
  _bez_sluzhebnogo, schet, chisla, chasti, intPy, razdely, slovar, _prostoy, _osnova, termin_v, _rx_slova,
  podpis_nositelya, fakty_velichiny, _gde, _po_klyuchu, _ustarelo, proverit, pechat_instrukcii, KOMANDY, RX_YAZYKI,
  OSNOVY_YAZYKOV, _kod_yazyka, _yazyki_v_hvoste, _argumenty, STARYE_KOMANDY, imyaOshibki, strOshibki, main });

if (require.main === module) process.exitCode = main();
