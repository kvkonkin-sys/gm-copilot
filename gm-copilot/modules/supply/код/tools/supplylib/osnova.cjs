'use strict';
// supply.py, строки 1–597 на JS: постоянные, вывод, места и файлы, стандартный ввод, согласие и имя, числа и даты,
// единицы, имена поставщиков. Эталон — supply.py; функции — те же, с теми же именами, в общем объекте M.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const o = require('./obshchee.cjs');
const Z = require(path.join(__dirname, '..', 'razbor.cjs'));

const { PyError, PyFloat, pyPrint, pyFormat, json, re, str, dt, ospath } = o._sovm;
const { M, T, N, g, I, D, pset, pct, strPy, srez, dlina } = o;

M.RZ = Z;
M.VERSIYA = '0.2';
M.KONTRAKT = '1+ru.5';   // 1+ru.5 — запись учёта ответов учёт.json для «Предприятия сегодня» и «что дальше»
M.BAZA = 'База-знаний-продукта';
M.PAPKA_BAZY = ospath.join(M.BAZA, '_Моды', 'supply');
M.ZAPASNAYA = '.supply';
[M.ZAPROS, M.HOD, M.PAKET, M.PISMA, M.NAPOMINANIYA] = ['zapros.json', 'ход.json', 'пакет.md', 'письма.md', 'напоминания.md'];
[M.SRAVNENIE, M.SRAVNENIE_J, M.VARIANTY] = ['сравнение.md', 'сравнение.json', 'варианты-для-сравнения.csv'];
[M.VYBOR, M.ISTORIYA, M.UCHET] = ['выбор.json', 'выборы.jsonl', 'учёт.json'];
M.SEGODNYA = null;  // тесты подставляют дату; иначе — сегодняшняя
M.SEYCHAS = null;   // тесты подставляют «сейчас» (datetime с поясом) — для правила «из будущего»
M.REZHIMY = ['свободная', '223', '44'];
M.ODOBREN = ['approved', 'approved_single_source'];
M.VALYUTA_TEKST = D([['RUB', 'руб.'], ['USD', 'долл. США'], ['EUR', 'евро'], ['CNY', 'юаней']]);
M.ODOBRENIE_TEKST = D([['approved', 'одобрен'], ['approved_single_source', 'одобрен, единственный'],
  ['not_confirmed_approved', 'не подтверждён как одобренный']]);
M.DOLZHNOSTI = ['директор', 'руководитель', 'начальник', 'главный', 'заместитель', 'технолог', 'инженер', 'менеджер',
  'закупщик', 'снабженец', 'я', 'мы', 'пользователь'];
M.PUSTO = ['', '—', '–', '-', 'не указано', 'не указана', 'не указан', 'нет данных', 'н/д', '?'];
[M.MOZHNO, M.ZADERZHANO, M.KONEC] = ['МОЖНО ОТПРАВЛЯТЬ', 'ЗАДЕРЖАНО', '=== КОНЕЦ ==='];
M.SLUZHEBNYE = ['Поставщик', 'ИНН', 'Получен', 'Как получен', 'Источник'];
M.POLYA = ['Валюта', 'НДС', 'Срок первой партии', 'Срок серийной партии', 'Оснастка', 'Оснастка в цене', 'Чья оснастка',
  'Минимальная партия', 'Цена действует', 'Базис поставки', 'Требования к качеству'];
M.POVTORNYE = ['Исключение по требованиям', 'Прочее исключение'];
M.KAK_POLUCHEN = D([['письмо', 'email'], ['файл', 'pdf'], ['таблица', 'spreadsheet'], ['вставлено', 'pasted']]);
M.PODSKAZKI = D([
  ['Поставщик', 'название компании'], ['ИНН', 'ИНН'], ['Валюта', 'валюта цен'],
  ['НДС', 'ставка НДС или «не облагается» с основанием'],
  ['Срок первой партии', 'срок от названного события, например «… рабочих дней от получения деталей»'],
  ['Срок серийной партии', 'то же для серийных партий'],
  ['Оснастка', 'цена разовой оснастки отдельно от цены детали или «не нужна»'],
  ['Оснастка в цене', 'да или нет'], ['Чья оснастка', 'чья оснастка после заказа'],
  ['Минимальная партия', 'количество с единицей'], ['Цена действует', 'до какой даты'],
  ['Базис поставки', 'доставка или самовывоз, условия'],
  ['Требования к качеству', 'принимаете все или с исключениями'],
  ['Исключение по требованиям', 'по строке на каждое исключение'],
  ['Прочее исключение', 'по строке на каждую оговорку'],
]);
M.TOVAR_POLYA = ['payment', 'freight', 'packaging', 'liability', 'tooling_ownership'];
M.TOVAR_IMENA = D([['payment', 'Оплата'], ['freight', 'Доставка'], ['packaging', 'Упаковка'], ['liability', 'Ответственность'],
  ['tooling_ownership', 'Оснастка']]);
M.GRIF_RX = re.compile(String.raw`\bДСП\b|для служебного пользования|секретно|особой важности|двойного назначения|гостайн`
  + String.raw`|государственн\w+ тайн|\bГОЗ\b`, re.I);
M.PRIKAZ_RX = re.compile(String.raw`(?:^|[^а-яё])(?:выпусти|отправь|отправьте|разошли|подпиши)(?:[^а-яё]|$)`, re.I);
M.OTPRAVIL_RX = re.compile('отправил|отправила|отправили|отправлено|выслал|выслала|выслали|послал|послала|послали|'
  + 'разослал|разослала|разослали|ушло|ушли|ушёл|ушел', re.I);
M.NE_OTPRAVIL_RX = re.compile(String.raw`(?:^|[^а-яё])(?:не|нет)\s+(?:\w+\s+)?(?:отправ|выслал|послал|разослал|ушл|уш[её]л)`);
M.ORG_RX = re.compile(String.raw`^(?:ООО|ОАО|ЗАО|ПАО|АО|ИП|НАО|ООО\s+ПК|ООО\s+НПП)\s+`, re.I);
M.STOP_SLOVA = ['поставщик', 'компания', 'завод', 'сервис', 'группа', 'производство', 'торговый', 'предприятие'];
M.UTECHKA_PISMO_RX = re.compile(String.raw`конкурент|други\w*\s+(?:предложени|участник|поставщик|заявк)|остальн\w*\s+участник|`
  + String.raw`уже\s+ответил|последн\w*\s+(?:из|кто|ответ)|\d+\s+(?:ответ|предложени|заявк)`, re.I);

/** Отказ программы: код, слово, текст для модели. */
class Otkaz extends Error {
  constructor(kod, slovo, tekst) {
    super(tekst);
    this.name = 'Otkaz';
    this.kod = kod; this.slovo = slovo; this.tekst = tekst;
  }
}
M.Otkaz = Otkaz;

// ---------------------------------------------------------------- вывод, места, файлы

function _otvet(kod, slovo, tekst) {
  try {
    o.makedirs(M.ZAPASNAYA);
  } catch (e) {
    if (o.jeOs(e)) {
      pyPrint(pct('SP 12 ENV — в рабочую папку нельзя писать: %s', [e instanceof PyError ? e.message : o.strOs(o.osErr(e))]));
      return 12;
    }
    throw e;
  }
  const p = ospath.join(M.ZAPASNAYA, 'otvet.md');
  fs.writeFileSync(p, str.rstrip(tekst) + '\n');
  pyPrint(pct('SP %d %s %s', [kod, slovo, _put(p)]));
  return kod;
}

/** Папка данных мода imya — одно правило у всех модулей производства (см. supply.py). */
function papka_moda(kb, imya) {
  const v_baze = ospath.join(kb, '_Моды', imya), zapas = '.' + imya;
  if (ospath.isdir(v_baze)) return v_baze;
  if (ospath.isdir(zapas) && o.listdir(zapas).some((n) => n !== 'otvet.md' && !n.endsWith('.tmp'))) return zapas;
  return ospath.isdir(kb) ? v_baze : zapas;
}

const koren = () => papka_moda(M.BAZA, ospath.basename(M.PAPKA_BAZY));

const _put = (p) => p.split(path.sep).join('/');

const RX_REF = re.compile(String.raw`[\\/:*?"<>|]|^\.|\.\.`);

function papka(ref, sozdat = false) {
  const r = str.strip(strPy(o.or(ref, '')));
  if (!r || RX_REF.search(r) || dlina(r) > 60) {
    throw new Otkaz(11, 'USAGE', pct('КОМАНДА НЕ ПРОШЛА: номер события «%s» — короткое имя без / \\ : * ? " < > | и без '
      + 'точки в начале, например ЗК-2026-031.', [r]));
  }
  const p = ospath.join(koren(), r);
  if (sozdat) {
    try {
      o.makedirs(p);
    } catch (e) {
      if (o.jeOs(e)) {
        throw new Otkaz(12, 'ENV', pct('СКАЖИ ЧЕЛОВЕКУ дословно:\n«Папку события нельзя создать: %s.»\n\nБольше ничего '
          + 'не делай.', [e instanceof PyError ? e.message : o.strOs(o.osErr(e))]));
      }
      throw e;
    }
  } else if (!ospath.isdir(p)) {
    throw new Otkaz(10, 'NOEVENT', pct('ТВОЯ РАБОТА: события «%s» нет (%s). Начни с команды `new %s`.', [r, _put(p), r]));
  }
  return p;
}

const _seychas = () => dt.PyDateTime.now().astimezone().isoformat('T', 'seconds');

const _segodnya = () => M.SEGODNYA || dt.PyDate.today();

/** Дата или время из будущего — правило набора (razbor.iz_budushchego). */
const _budushchaya = (t) => Z.iz_budushchego(t, null, M.SEYCHAS || M.SEGODNYA || null);

/** Дата получения из будущего: время получения с поясом — со «сейчас», иначе дата (_budushchaya). */
function _poluchen_iz_budushchego(received_at, d) {
  if (!T(d)) return false;
  return _budushchaya((received_at || '').includes('T') ? Z.vremya(received_at) : d);
}

function _zapisat(p, tekst) {
  const tmp = p + '.tmp';
  try {
    fs.writeFileSync(tmp, tekst);
    fs.renameSync(tmp, p);
  } catch (e) {
    throw o.osErr(e);
  }
}

const _zapisat_json = (p, obj) => _zapisat(p, json.dumps(obj, { ensureAscii: false, indent: 1 }) + '\n');

function _json(p) {
  let t;
  try {
    t = o.chitatTekst(p);
    return o.jsonLoads(t);
  } catch (e) {
    if (o.jeOs(e)) {
      throw new Otkaz(12, 'NOFILE', pct('ТВОЯ РАБОТА: файл %s не открывается: %s.', [_put(p), o.strerror(e)]));
    }
    if (e instanceof PyError && ['JSONDecodeError', 'UnicodeDecodeError'].includes(e.pyType)) {
      throw new Otkaz(10, 'BADJSON', pct('ТВОЯ РАБОТА: файл %s — не JSON (%s). Исправь запятые и кавычки и повтори '
        + 'команду.', [_put(p), e.message]));
    }
    throw e;
  }
}

function _tekst(p) {
  try {
    return o.chitatTekst(p);
  } catch (e) {
    if (o.jeOs(e)) {
      throw new Otkaz(12, 'NOFILE', pct('ТВОЯ РАБОТА: файл %s не открывается: %s.', [_put(p), o.strerror(e)]));
    }
    if (e instanceof PyError && e.pyType === 'UnicodeDecodeError') {
      throw new Otkaz(10, 'ENCODING', pct('ТВОЯ РАБОТА: файл %s не в UTF-8 — сохрани его в UTF-8 и повтори.', [_put(p)]));
    }
    throw e;
  }
}

const otpechatok = (obj) => crypto.createHash('sha256')
  .update(Buffer.from(json.dumps(obj, { ensureAscii: false, sortKeys: true }), 'utf8')).digest('hex').slice(0, 16);

Object.assign(M, { _otvet, papka_moda, koren, _put, papka, _seychas, _segodnya, _budushchaya, _poluchen_iz_budushchego,
  _zapisat, _zapisat_json, _json, _tekst, otpechatok });

// Записи, которые пишет и читает сама программа. Файл модели сюда не кладётся (см. supply.py).
M.SVOI_ZAPISI_RX = re.compile(String.raw`^(?:ход|выбор|сравнение)\.json$|^выборы\.jsonl$|^предложение-\d+(?:-\d+)?\.json$`);
M.POLYA_PREDLOZHENIYA = ['bid_ref', 'supplier_inn', 'supplier_name', 'approval_status', 'currency', 'vat_rate',
  'vat_status', 'breaks', 'tooling_price', 'moq', 'moq_uom', 'validity_until',
  'quality_clause_acceptance', 'clause_exceptions', 'exceptions', 'conformance', 'fields_missing'];

/** Путь ведёт в запись программы — в папке события под папкой данных модуля? */
function svoya_zapis(p) {
  try {
    const r = ospath.normcase(ospath.realpath(p));
    for (let k of [M.PAPKA_BAZY, M.ZAPASNAYA]) {
      k = ospath.normcase(ospath.realpath(k));
      if (r.startsWith(k + path.sep) && M.SVOI_ZAPISI_RX.match(ospath.basename(r))) return true;
    }
  } catch (e) {
    if (o.jeOs(e) || (e instanceof PyError && e.pyType === 'ValueError')) return false;
    throw e;
  }
  return false;
}

// ошибки, которые Python ловит в проверке вида записи: KeyError, TypeError, AttributeError, IndexError, ValueError
const PROVERKA = ['KeyError', 'TypeError', 'AttributeError', 'IndexError', 'ValueError'];

/** Запись программы. Не JSON или не того вида — понятный отказ, а не сбой (см. supply.py). */
function _zapis_programmy(p, celaya, chto, chelovek, novoe_imya, dalshe) {
  let d;
  try {
    d = o.jsonLoads(o.chitatTekst(p));
  } catch (e) {
    if (o.jeOs(e)) throw new Otkaz(12, 'NOFILE', pct('ТВОЯ РАБОТА: файл %s не открывается: %s.', [_put(p), o.strerror(e)]));
    if (e instanceof PyError && ['JSONDecodeError', 'UnicodeDecodeError'].includes(e.pyType)) d = null;
    else throw e;
  }
  let ok;
  try {
    ok = o.isDict(d) && T(celaya(d));
  } catch (e) {
    if ((e instanceof PyError && PROVERKA.includes(e.pyType)) || e instanceof TypeError) ok = false;
    else throw e;
  }
  if (!ok) {
    throw new Otkaz(12, 'STATE', pct('СКАЖИ ЧЕЛОВЕКУ дословно:\n«%s испорчена — похоже, поверх неё записан другой файл. '
      + '%s»\n\nЗатем: файл %s не правь и не удаляй — переименуй его в %s и %s', [chto, chelovek, _put(p), novoe_imya, dalshe]));
  }
  return d;
}

function _hod(P) {
  const p = ospath.join(P, M.HOD);
  if (!ospath.isfile(p)) return D([['suppliers', D([])]]);
  const ref = ospath.basename(P);
  return _zapis_programmy(
    p, (d) => o.isDict(o.G(d, 'suppliers')) && o.values(d.suppliers).every((z) => o.isDict(z)),
    pct('Запись хода запроса по событию %s', [ref]),
    'Отметки о выпуске пакета и об отправке писем из неё не читаются — их нужно внести заново.', 'ход-испорчен.json',
    pct('пройди событие заново с `package %s`: выпуск — словами закупщика, отправку писем отметь по его словам.', [ref]));
}

/** int(str) Python для номера версии: пробелы по краям, знак, цифры с одиночным «_». */
function intPy(s) {
  const t = str.strip(s);
  if (!/^[+-]?\d+(?:_\d+)*$/.test(t)) throw new PyError('ValueError', "invalid literal for int() with base 10: " + o.reprPy(s));
  return Number(t.replace(/_/g, ''));
}

/** str.rsplit('/', 1) */
function rsplit1(s, sep) {
  const i = s.lastIndexOf(sep);
  return i < 0 ? [s] : [s.slice(0, i), s.slice(i + sep.length)];
}

function _predlozhenie(P, inn) {
  const p = ospath.join(P, pct('предложение-%s.json', [inn]));
  return _zapis_programmy(
    p, (d) => M.POLYA_PREDLOZHENIYA.every((k) => o.own(d, k)) && o.ravno(d.supplier_inn, inn)
      && Array.isArray(d.breaks) && intPy(o.I(rsplit1(strPy(d.bid_ref), '/'), 1)) > 0,
    pct('Запись ответа поставщика с ИНН %s', [inn]), 'Соберу её заново из его ответа.',
    pct('предложение-%s-испорчено.json', [inn]),
    pct('выполни `ingest %s %s` — программа соберёт запись заново из ответа и карточки.', [ospath.basename(P), inn]));
}

function _vybor(P) {
  const ref = ospath.basename(P);
  return _zapis_programmy(
    ospath.join(P, M.VYBOR), (d) => ['decision', 'decided_by', 'decided_at'].every((k) => typeof o.G(d, k) === 'string'),
    pct('Запись выбора поставщика по событию %s', [ref]), 'Выбор нужно записать заново.', 'выбор-испорчен.json',
    pct('снова `compare %s`, затем вопрос о выборе из его ответа.', [ref]));
}

const _hod_zapisat = (P, H) => _zapisat_json(ospath.join(P, M.HOD), H);

/** Запись учёта ответов (договор supplier-bid, раздел «Учёт ответов»). */
function _uchet_zapisat(P, Z_, H) {
  const out = [];
  for (const c of M._priglasheny(Z_)) {
    const z = o.or(o.G(I(H, 'suppliers'), I(c, 'inn')), D([]));
    out.push(D([['inn', I(c, 'inn')], ['name', o.or(o.G(c, 'name'), null)], ['sent_at', o.or(o.G(z, 'sent_at'), null)],
      ['due', o.or(o.G(z, 'extended_to'), null)], ['declined', o.ravno(o.G(z, 'status'), 'отказался')]]));
  }
  const srok = M._data(o.G(Z_, 'response_due'));
  _zapisat_json(ospath.join(P, M.UCHET), D([
    ['contract', 'supplier-bid'], ['contract_version', M.KONTRAKT], ['event_ref', I(Z_, 'event_ref')],
    ['site', o.or(o.G(Z_, 'site'), null)], ['response_due', T(srok) ? srok.isoformat() : null],
    ['rfq_issued_at', o.or(o.G(H, 'rfq_issued_at'), null)], ['suppliers', out], ['written_at', _seychas()]]));
}

M.RX_VVOD = re.compile('^@([A-Za-z][A-Za-z0-9_-]{0,39})$');
M.METKA = 'OTVET';
M._VVOD = [];

/** Стандартный ввод (читается один раз за вызов). Ввода нет или он с клавиатуры — пусто; не UTF-8 — None. */
function _standartnyy_vvod() {
  if (!M._VVOD.length) {
    let b = Buffer.alloc(0);
    if (!process.stdin.isTTY) {
      try {
        b = fs.readFileSync(0);
      } catch (e) {
        b = Buffer.alloc(0);
      }
    }
    if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) b = b.subarray(3);
    try {
      M._VVOD.push(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(b).split('\r\n').join('\n'));
    } catch (e) {
      M._VVOD.push(null);
    }
  }
  return M._VVOD[0];
}

/** Как передать слова человека: дословно стандартным вводом (6.6.1), без файла. */
const _v_vvod = (komanda, chto = 'его слова как есть') => pct("Его ответ передай программе дословно, стандартным вводом, "
  + "без файла: `%s <<'%s'`, следом %s, последней строкой %s.", [komanda, M.METKA, chto, M.METKA]);

/** «-» — стандартный ввод; «@ключ» — прежний файл .backlog/vvod/<ключ>.txt рабочей папки (понимается, не предлагается). */
function _vvod(value, klyuch = 'text') {
  if (value === '-') {
    const t = _standartnyy_vvod();
    if (t === null || !str.strip(t)) {
      throw new Otkaz(10, 'NOINPUT', pct('ТВОЯ РАБОТА: слов человека для %s= нет — стандартный ввод %s. Ничего не '
        + 'записано. Повтори команду и передай их так: `… %s=- <<\'%s\'`, следом его слова как есть, последней строкой %s.',
      [klyuch, t === null ? 'не в UTF-8' : 'пуст', klyuch, M.METKA, M.METKA]));
    }
    return str.strip(t);
  }
  const m = M.RX_VVOD.match(value || '');
  if (!m) return value;
  const p = ospath.join('.backlog', 'vvod', m.group(1) + '.txt');
  let b;
  try {
    b = fs.readFileSync(p);
  } catch (e) {
    throw new Otkaz(10, 'VVOD', pct('ТВОЯ РАБОТА: слов человека для %s= нет. Передай их стандартным вводом: `… %s=- '
      + '<<\'%s\'`, следом его слова как есть, последней строкой %s.', [klyuch, klyuch, M.METKA, M.METKA]));
  }
  let t;
  try {
    if ((b[0] === 0xff && b[1] === 0xfe) || (b[0] === 0xfe && b[1] === 0xff)) {
      t = new TextDecoder(b[0] === 0xfe ? 'utf-16be' : 'utf-16le', { fatal: true, ignoreBOM: true }).decode(b.subarray(2));
    } else {
      if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) b = b.subarray(3);
      t = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(b);
    }
  } catch (e) {
    throw new Otkaz(10, 'VVOD', pct('ТВОЯ РАБОТА: слова человека для %s= пришли не в UTF-8 — передай их стандартным '
      + 'вводом: `… %s=- <<\'%s\'`.', [klyuch, klyuch, M.METKA]));
  }
  return str.strip(t.split('\r\n').join('\n'));
}

/** str.split('=', 1) */
function delit1(a) {
  const i = a.indexOf('=');
  return i < 0 ? [a] : [a.slice(0, i), a.slice(i + 1)];
}

function _kv(args) {
  const out = D([]);
  const minus = args.filter((a) => a.includes('=') && str.strip(delit1(a)[1]) === '-').map((a) => str.strip(delit1(a)[0]));
  if (minus.length > 1) {
    throw new Otkaz(11, 'USAGE', pct('КОМАНДА НЕ ПРОШЛА: стандартный ввод в команде один, а «-» стоит у %s. Передай одно; '
      + 'недостающее программа спросит сама.', [minus.join(', ')]));
  }
  for (const a of args) {
    if (!a.includes('=')) throw new Otkaz(11, 'USAGE', pct('КОМАНДА НЕ ПРОШЛА: «%s» — нужно ключ=значение, например text=-.', [a]));
    let [k, v] = delit1(a);
    k = str.strip(k); v = str.strip(v);
    pset(out, k, v === '-' || M.RX_VVOD.match(v) ? _vvod(v, k) : str.strip(str.strip(v, '"«»')));
  }
  return out;
}

Object.assign(M, { svoya_zapis, _zapis_programmy, _hod, _predlozhenie, _vybor, _hod_zapisat, _uchet_zapisat,
  _standartnyy_vvod, _v_vvod, _vvod, _kv, _intPy: intPy, _rsplit1: rsplit1 });

// ---------------------------------------------------------------- согласие и имя (одно правило набора)

M.DA_SLOVA = ['да', 'согласен', 'согласна', 'подтверждаю', 'утверждаю'];
M.NET_RX = re.compile(String.raw`^(?:нет|пока\s+нет|позже|отказ\w*)(?:[^а-яё]|$)|^не\s+(?:выпуска|годит|соглас|бер|будем|`
  + String.raw`отправ|надо|нужн)`, re.I);
M.OTRICANIE_RX = re.compile(String.raw`(?:^|[^а-яё])(?:не|нет|ни)(?:[^а-яё]|$)|отказ|против`);
M.NE_IMYA = M.DOLZHNOSTI.concat(['мастер', 'бригадир', 'оператор', 'наладчик', 'кладовщик', 'бухгалтер', 'экономист',
  'продолжай', 'давай', 'да', 'нет', 'ок', 'окей', 'не', 'скажу', 'знаю', 'отк']);
M.SLOVO_IMENI = '[А-ЯЁA-Z][а-яёa-z]+(?:-[А-ЯЁA-Z][а-яёa-z]+)?';
M.INICIAL = String.raw`[А-ЯЁA-Z]\.`;

/** 'да' — голое «да» или прямой синоним; 'нет' — отказ словами; None — всё остальное: вопрос повторяется. */
function soglasie(t) {
  const s = str.strip(re.sub(String.raw`[\s.!,;:…]+`, ' ', _norm(t)));
  if (M.DA_SLOVA.includes(s)) return 'да';
  if (M.NET_RX.search(s)) return 'нет';
  return null;
}

/** Фамилия и имя (или фамилия с инициалами), после запятой можно должность. */
function imya_cheloveka(t) {
  const golova = str.strip(strPy(o.or(t, '')).split(',')[0]);
  const slova = str.split(re.sub(String.raw`\.\s*(?=[А-ЯЁA-Z]\.)`, '. ', golova));
  if (!(slova.length >= 2 && slova.length <= 3) || !re.fullmatch(M.SLOVO_IMENI, slova[0])) return false;
  if (slova.some((x) => M.NE_IMYA.includes(str.strip(_norm(x), '.')))) return false;
  return slova.slice(1).every((x) => re.fullmatch(M.SLOVO_IMENI, x) || re.fullmatch(M.INICIAL, x));
}

// ---------------------------------------------------------------- числа и даты

/** Деньги и количества так, как пишет человек: 14 500, 41,50. */
function den(x) {
  if (x === null || x === undefined) return '—';
  if (typeof x === 'string') {
    Z.pyFloat(x);   // float(x): не число — ValueError, как у Python; число строкой — '{:,.0f}' на str: тоже ValueError
    throw new PyError('ValueError', "Unknown format code 'f' for object of type 'str'");
  }
  if (!o.isNum(x)) throw new PyError('TypeError', "float() argument must be a string or a real number, not '" + o.tipPy(x) + "'");
  const v = N(x);
  let t = Number.isInteger(v) ? pyFormat(new PyFloat(v), ',.0f') : pyFormat(new PyFloat(v), ',.2f');
  t = t.split(',').join(' ').split('.').join(',');
  return v < 0 ? t.split('-').join('−') : t;
}

const RX_ISO_DATA = re.compile(String.raw`\d{4}-\d{2}-\d{2}`);
const RX_RU_DATA = re.compile(String.raw`\d{1,2}\.\d{1,2}\.\d{4}`);

/** Первая дата в тексте (ГГГГ-ММ-ДД или ДД.ММ.ГГГГ) по общему разбору; нет или такой даты нет — None. */
function _data(s) {
  s = str.strip(strPy(o.or(s, '')));
  const m = RX_ISO_DATA.search(s) || RX_RU_DATA.search(s);
  if (!m) return null;
  try {
    return Z.data(m.group(0));
  } catch (e) {
    if (e instanceof Z.Otkaz) return null;
    throw e;
  }
}

/** Дата «данные на …» как названа; позже сегодняшней — с пометкой. */
function _na(s) {
  s = str.strip(strPy(o.or(s, '')));
  const d = _data(s);
  if (T(d) && _budushchaya(d)) return pct('%s — эта дата позже сегодняшней (%s), ей не доверяю', [s, _segodnya().isoformat()]);
  return s;
}

/** Дата «данные на» для пакета поставщикам: дата позже сегодняшней поставщику не идёт, закупщику — в «Чего нет». */
function _na_vneshne(x, propuski, chego) {
  const s = str.strip(strPy(o.or(o.G(x, 'as_of'), '')));
  const d = _data(s);
  if (T(d) && _budushchaya(d)) {
    propuski.push([pct('дата %s', [chego]), pct('указана %s — позже сегодняшней (%s), ей не доверяю', [
      s, _segodnya().isoformat()]), 'выгрузка из 1С с датой выгрузки']);
    return 'дата не подтверждена';
  }
  return s;
}

function _bez_dat(s) {
  s = re.sub(String.raw`\d{4}-\d{2}-\d{2}(?:[T ][\d:]+)?(?:\s*[+-]\d{2}:?\d{2})?`, ' ', s);
  return re.sub(String.raw`\d{1,2}\.\d{1,2}\.\d{2,4}`, ' ', s);
}

/** Числа текста по общему правилу набора: [(начало, конец, значение, причина отказа)]. */
const _chisla_teksta = (t) => Z.najti_chisla(t, true).map((n) => [n.nachalo, n.konec, n.znachenie, n.otkaz]);

const chisla = (s) => _chisla_teksta(_bez_dat(strPy(o.or(s, '')))).filter((x) => !x[3]).map((x) => x[2]);

/** Спорные числа текста («1,250» — тысяча двести пятьдесят или 1,25?). */
const spornye = (s) => Z.najti_chisla(_bez_dat(strPy(o.or(s, ''))), true).filter((t) => t.otkaz);

/** Количество из ячейки выгрузки по общему правилу; спорное — RZ.Otkaz с причиной. */
const kolichestvo = (v, desyatichnaya = null) => Z.pervoe_chislo(v, desyatichnaya);

function _plus_mesyacy(d, n) {
  const m = d.month - 1 + n;
  const god = d.year + Math.floor(m / 12), mes = ((m % 12) + 12) % 12 + 1;
  return new dt.PyDate(god, mes, Math.min(d.day, dt.daysInMonth(god, mes)));
}

function _plus_rabochie(d, n) {
  while (n > 0) {
    d = d.add(new dt.PyTimedelta({ days: 1 }));
    if (d.weekday() < 5) n -= 1;
  }
  return d;
}

function _norm(s) {
  s = str.lower(strPy(o.or(s, ''))).split('ё').join('е');
  s = re.sub('[«»“”„"\']', '"', s);
  s = re.sub('[–—−]', '-', s);
  return str.strip(re.sub(String.raw`[\s\u00a0\u202f]+`, ' ', s));
}

Object.assign(M, { soglasie, imya_cheloveka, den, _data, _na, _na_vneshne, _bez_dat, _chisla_teksta, chisla, spornye,
  kolichestvo, _plus_mesyacy, _plus_rabochie, _norm });

// ---------------------------------------------------------------- единицы

// слово единицы → (как пишем, мера, сколько базовых единиц меры); пересчёт — только внутри одной меры и точно
M.EDINICY = [
  [String.raw`шт\w*|штук\w*|ед|единиц\w*`, 'шт', 'шт', 1],
  [String.raw`компл\w*`, 'компл', 'компл', 1],
  ['кг|килограмм\\w*', 'кг', 'масса', 1],
  [String.raw`т|тн|тонн\w*`, 'т', 'масса', 1000],
  [String.raw`г|гр|грамм\w*`, 'г', 'масса', 0.001],
  [String.raw`мм|миллиметр\w*`, 'мм', 'длина', 0.001],
  [String.raw`см|сантиметр\w*`, 'см', 'длина', 0.01],
  [String.raw`м|п\.\s*м|пог\.?\s*м|метр\w*`, 'м', 'длина', 1],
  [String.raw`л|литр\w*`, 'л', 'объём', 1],
];
M.ED_RX = pct(String.raw`(?:%s)\.?(?![а-яa-z])`, [M.EDINICY.map((x) => x[0]).join('|')]);

/** (как пишем, мера, во скольких базовых единицах меры) для слова единицы или None. */
function edinica(slovo) {
  const s = str.strip(str.rstrip(_norm(slovo), '.'));
  for (const [rx, imya, mera, k] of M.EDINICY) {
    if (re.fullmatch(rx, s)) return [imya, mera, k];
  }
  return null;
}

/** Количество x в единице `iz` — в единице `v` (1 т → 1 000 кг); другая мера или единица не известна — None. */
function kolichestvo_v(x, iz, v) {
  const a = edinica(iz), b = edinica(v);
  if (!a || !b || a[1] !== b[1]) return null;
  return N(x) * a[2] / b[2];
}

// ---------------------------------------------------------------- имена поставщиков

function _yadro(imya) {
  const t = M.ORG_RX.sub('', str.strip(strPy(o.or(imya, ''))));
  return str.strip(re.sub('[«»"“”„\']', ' ', t));
}

const _kuski = (imya) => re.split('[^0-9A-Za-zА-Яа-яЁё]+', _norm(_yadro(imya))).filter((k) => k);

const _osnova = (k) => (dlina(k) < 4 ? k : srez(k, 0, Math.max(4, dlina(k) - 2)));

/** Имя целиком, с гибкими окончаниями: «Сомов Д. Н.» ловит «Сомову Д. Н.», «Поставщик-А» — «Поставщика-А». */
function _shablon_polnyy(imya) {
  const kuski = _kuski(imya);
  if (!kuski.length) return null;
  const chasti = kuski.map((k) => re.escape(_osnova(k)) + (dlina(k) >= 4 ? String.raw`\w{0,4}` : '(?![0-9a-zа-я])'));
  return re.compile('(?<![0-9a-zа-я])' + chasti.join(String.raw`[\s\-"().,]*`), re.I);
}

/** Назван ли поставщик в словах человека: ИНН, имя целиком или отличительная часть имени. */
function nazvan(tekst, kand, vse) {
  const t = _norm(tekst);
  if (T(o.G(kand, 'inn')) && t.includes(I(kand, 'inn'))) return true;
  const sh = _shablon_polnyy(o.G(kand, 'name'));
  if (sh && sh.search(t)) return true;
  const chuzhie = new Set();
  for (const c of vse) if (c !== kand) for (const k of _kuski(o.G(c, 'name'))) chuzhie.add(_osnova(k));
  for (const k of _kuski(o.G(kand, 'name'))) {
    if (dlina(k) >= 4 && !M.STOP_SLOVA.includes(k) && !chuzhie.has(_osnova(k))) {
      if (re.search('(?<![0-9a-zа-я])' + re.escape(_osnova(k)) + String.raw`\w{0,4}`, t)) return true;
    }
  }
  return false;
}

Object.assign(M, { edinica, kolichestvo_v, _yadro, _kuski, _osnova, _shablon_polnyy, nazvan });
