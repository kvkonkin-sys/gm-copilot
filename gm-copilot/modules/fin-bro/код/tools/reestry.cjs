'use strict';
// Открытые госреестры для Fin-Bro на JS — перенос reestry.py (эталон — он, рядом; сверка — стенд js/stend/sverka.cjs,
// случаи js/sluchai/w3-17-finbro с заглушкой HTTP). Те же функции, те же файлы в «Открытых источниках», те же ответы.
// Node 18+, CommonJS, без пакетов.
//
// R — общий объект модуля (module.exports): функции зовут друг друга через R, поэтому подмена R.X действует везде (как
// monkeypatch в тестах Python). Сеть в Node асинхронная: всё, что ходит в сеть, возвращает Promise. Пауза — R.sleep
// (у Python — time.sleep). Открыватель сети — R._opener (у Python — reestry._opener): стенд подменяет его, чтобы адреса
// госсайтов уходили в заглушку.
const fs = require('fs');
const o = require('./obshchee.cjs');
const Z = require('./razbor.cjs');

const sovm = o._sovm;
const { PyError, PyFloat, pyFormat, pyRound, pyRepr, json, dt, ospath, re, html } = sovm;
const S = sovm.str;
const { T, N, g, G, I, pct, srez, dlina } = o;

const R = module.exports;

R.DOC = "Открытые госреестры для Fin-Bro: что про компанию и её рынок видно снаружи — по просьбе человека.\n\n    company <ИНН>        ФНС «Прозрачный бизнес» (ЕГРЮЛ: статус, адрес и отметки о недостоверности, руководитель,\n                           учредители, реестр МСП, налоговый режим, другие организации по адресу), ГИР БО\n                           (бухотчётность), Федресурс (сообщения: лизинг, залоги, недостоверность), ФСА (декларации,\n                           где заявитель — компания: по названию из ЕГРЮЛ с отбором по ИНН — по ИНН ФСА не ищет)\n    tenders <слова>        ЕИС: закупки по словам (44-ФЗ и 223-ФЗ) — номер, заказчик, начальная цена, статус, даты\n    tender <номер>        ЕИС: закупка 223-ФЗ целиком — извещение, документы (и их текст), протоколы\n                           и заготовка расчёта .fin-bro/vhod/tender-<номер>.json: факты документов и выписки\n                           вписаны с источником, пусто (null) — только то, что знает человек\n    declarations <слова>     ФСА: декларации соответствия на товар за два года — заявитель, изготовитель, страна\n    market <слова>          кто ввозит товар (заявители ФСА) и как живёт: бухотчётность ГИР БО за два года —\n                           маржа, дни оплаты покупателей, запасы, займы; Федресурс; модель и сигналы по правилам\n    collect <ИНН> <товар>   всё разом: компания (с её декларациями ФСА), закупки по товару и свежие из них целиком,\n                           рынок товара по декларациям — одна сводка (правило: цепочку собирает код, а не модель)\n\nВсё ложится в папку «Открытые источники» рабочей папки: у каждого файла первой строкой — откуда взято (адрес)\nи когда. Своих данных у модуля нет. Логика — та же, что у сборщиков по одному ИНН (ФНС, ГИР БО, Федресурс,\nЕИС, ФСА), перенесена сюда без зависимостей: навык работает на машине клиента.\n\nКапча ФНС: после нескольких запросов подряд «Прозрачный бизнес» просит цифры с картинки. Модуль ждёт и пробует\nещё раз; не прошло — говорит человеку. Капчу не обходит.\n";

R.PAPKA = 'Открытые источники';
R.UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 '
  + 'Safari/537.36';
R.GOS = ['pb.nalog.ru', 'egrul.nalog.ru', 'bo.nalog.gov.ru', 'fedresurs.ru', 'zakupki.gov.ru', 'pub.fsa.gov.ru'];
R.FSA_ANONIM = o.D([['username', 'anonymous'], ['password', 'hrgesf7HDR67Bd']]);  // учётка самой публичной страницы ФСА
R.MSP = o.D([['1', 'микропредприятие'], ['2', 'малое предприятие'], ['3', 'среднее предприятие']]);
R.REZHIMY = o.D([['usn', 'упрощённая система (УСН)'], ['ausn', 'автоматизированная УСН'], ['eshn', 'ЕСХН'], ['envd', 'ЕНВД'],
  ['spr', 'соглашение о разделе продукции']]);
R.STROKI_BO = [['2110', 'Выручка'], ['2120', 'Себестоимость продаж'], ['2100', 'Валовая прибыль'],
  ['2210', 'Коммерческие расходы'], ['2400', 'Чистая прибыль (убыток)'], ['1600', 'Активы (баланс)'],
  ['1210', 'Запасы'], ['1230', 'Дебиторская задолженность'],
  ['1240', 'Финансовые и другие оборотные активы'], ['1250', 'Денежные средства'],
  ['1300', 'Капитал'], ['1410', 'Долгосрочные заёмные средства'], ['1510', 'Краткосрочные заёмные средства'],
  ['1520', 'Кредиторская задолженность']];
R.PAUZA = 0.6;
R.NEPROVERENO = new Set();  // госсайты, у которых среда не проверила сертификат

/** Источник не дался: (код, слово, текст) — как у Otkaz в finbro. */
class Oshibka extends Error {
  constructor(kod, slovo, tekst) {
    super(tekst);
    this.kod = kod; this.slovo = slovo; this.tekst = tekst;
  }
}
class Kapcha extends Error {}
R.Oshibka = Oshibka;
R.Kapcha = Kapcha;

R.sleep = (sek) => new Promise((ok) => setTimeout(ok, sek * 1000));

// ---------- сеть ----------

R._opener = (proverka = true) => new o.Opener({ proverka, cookies: true });

/** except (URLError, OSError, ValueError) — сбои сети и разбора ответа (SBOI_SETI у Python). */
const sboySeti = (e) => o.jeURLError(e) || o.jeOSError(e) || o.jeValueError(e);
R._sboySeti = sboySeti;

/** Сессия к госсайтам (Set у Python): вызов s(url, {data, headers, method, timeout}) → [status, заголовки, тело];
 *  s.json(url, …) — тело как JSON. Сертификат не проверился — повтор без проверки, только для адресов из GOS. */
function SetGos() {
  const s = async (url, { data = null, headers = null, method = null, timeout = 60 } = {}) => {
    const host = o.urlsplit(url).hostname || '';
    if (!R.GOS.includes(host)) throw new Oshibka(11, 'USAGE', 'адрес не из списка госреестров: ' + url);
    const h = Object.assign({ 'User-Agent': R.UA, 'Accept-Language': 'ru-RU,ru;q=0.9' }, headers || {});
    if (o.isDict(data)) data = Buffer.from(o.urlencode(data), 'utf8');
    const req = o.Request(url, { data, headers: h, method });
    try {
      const op = R.NEPROVERENO.has(host) && s.op_bez ? s.op_bez : s.op;
      const r = await op.open(req, timeout);
      return [r.status, r.headers, r.telo];
    } catch (e) {
      if (o.jeURLError(e) && e.sertifikat) {
        R.NEPROVERENO.add(host);
        s.op_bez = s.op_bez || R._opener(false);
        const r = await s.op_bez.open(req, timeout);
        return [r.status, r.headers, r.telo];
      }
      throw e;
    }
  };
  s.op = R._opener();
  s.op_bez = null;
  s.json = async (url, kw = {}) => {
    const [, , b] = await s(url, kw);
    return o.jsonLoads(o.utf8Strogo(b));
  };
  return s;
}
R.Set = SetGos;

R._seychas = () => dt.PyDateTime.now().astimezone().strftime('%Y-%m-%d %H:%M');

R._shapka = (zag, otkuda, adres) => ['# ' + zag, '', 'Взято: ' + otkuda + ' — ' + adres + ' · ' + R._seychas()
  + '. Открытый госреестр, без входа: ссылку можно открыть самому.', ''];

R._imya = function _imya(s, n = 60) {
  s = S.strip(S.strip(re.sub(String.raw`[\\/:*?"<>|\r\n\t]+`, ' ', o.strPy(s))), '.');
  s = re.sub(String.raw`\s+`, ' ', s);
  return S.rstrip(srez(s, 0, n)) || 'файл';
};

R._papka = function _papka(...chasti) {
  const p = ospath.join(R.PAPKA, ...chasti.map((c) => R._imya(c, 40)));
  o.makedirs(p);
  return p;
};

// Windows: путь файла — до 260 знаков; если путь длинный, запись идёт длинным путём Windows.
R.IMYA_DOKUMENTA = 45;

R._dlya_zapisi = function _dlya_zapisi(put) {
  const a = ospath.abspath(put);
  if (process.platform === 'win32' && dlina(a) >= 250 && !a.startsWith('\\\\?\\')) return '\\\\?\\' + a;
  return put;
};

R._zapisat = function _zapisat(put, stroki) {
  try {
    fs.writeFileSync(R._dlya_zapisi(put), S.rstrip(stroki.join('\n')) + '\n', 'utf8');
  } catch (e) {
    throw o.osErr(e, put);
  }
  return put;
};

R._rub = (x) => pyFormat(N(x), ',.0f').replace(/,/g, '\u202f') + ' \u20bd';

// ---------- текст из документов (без зависимостей) ----------

R.html_v_tekst = function html_v_tekst(t) {
  t = re.sub(String.raw`(?is)<(script|style|noscript)\b.*?</\1>`, ' ', t);
  t = re.sub(String.raw`(?i)<br\s*/?>|</(p|div|tr|li|h\d|table|section|caption)>`, '\n', t);
  t = re.sub(String.raw`(?i)</t[dh]>`, ' | ', t);
  t = html.unescape(re.sub('<[^>]+>', ' ', t));
  const stroki = t.split('\n').map((s) => S.strip(re.sub(String.raw`[ \t\u00a0]+`, ' ', s), ' |'));
  const out = [];
  for (const s of stroki) if (s || (out.length && out[out.length - 1])) out.push(s);
  return S.strip(out.join('\n'));
};

R._xml_tekst = (x) => html.unescape(re.sub('<[^>]+>', '', x));

R.docx_v_tekst = function docx_v_tekst(b) {
  const z = new Z.ZipFile(Buffer.from(b));
  let x = new TextDecoder('utf-8').decode(z.prochitat(z.getinfo('word/document.xml')));
  x = re.sub('<w:tab/>', '\t', x);
  x = re.sub('</w:p>', '\n', x);
  x = re.sub('</w:tc>', ' | ', x);
  return S.strip(re.sub(String.raw`\n{3,}`, '\n\n', R._xml_tekst(x)));
};

/** Книга из ЕИС → текст: «## Лист N», строки ячеек через « | ». */
R.xlsx_v_tekst = function xlsx_v_tekst(b) {
  const out = [];
  Z.chitat_knigu(Buffer.from(b)).forEach(([, stroki], n) => {
    out.push('## Лист ' + (n + 1));
    for (const yach of stroki) {
      if (yach.some((c) => S.strip(c))) out.push(yach.map((c) => S.strip(c)).join(' | '));
    }
  });
  return out.join('\n');
};

/** Текст docx/xlsx/html; None — формат без извлечения (PDF, картинка): человек открывает файл сам. */
R.tekst_fayla = function tekst_fayla(imya, b) {
  const i = S.lower(imya);
  try {
    if (i.endsWith('.docx')) return R.docx_v_tekst(b);
    if (i.endsWith('.xlsx') || i.endsWith('.xlsm')) return R.xlsx_v_tekst(b);
    if (i.endsWith('.html') || i.endsWith('.htm')) return R.html_v_tekst(new TextDecoder('utf-8').decode(b));
    if (i.endsWith('.txt')) return new TextDecoder('utf-8').decode(b);
  } catch (e) {
    if (e instanceof Z.BadZipFile || (e && e.pyType === 'KeyError') || o.jeValueError(e)) return null;
    throw e;
  }
  return null;
};

// ---------- ФНС «Прозрачный бизнес» ----------

R.PB = 'https://pb.nalog.ru/';
R.PB_H = o.D([['Accept', 'application/json, text/javascript, */*'], ['X-Requested-With', 'XMLHttpRequest'], ['Referer', R.PB]]);

R._pb_post = async function _pb_post(s, put, dannye) {
  let b;
  try {
    [, , b] = await s(R.PB + put, { data: dannye, headers: R.PB_H });
  } catch (e) {
    if (e instanceof PyError && e.pyType === 'HTTPError') {
      const telo = new TextDecoder('utf-8').decode(e.read());
      if (e.code === 400 && telo.includes('aptcha')) throw new Kapcha();
    }
    throw e;
  }
  const d = o.jsonLoads(o.utf8Strogo(b));
  if (o.isDict(d) && T(g(d, 'captchaRequired'))) throw new Kapcha();
  return d;
};

R._pb_otvet = async function _pb_otvet(s, put, dannye, popytok = 8) {
  let d;
  for (let i = 0; i < popytok; i++) {
    await R.sleep(1.2);
    d = await R._pb_post(s, put, dannye);
    if (o.isDict(d) && (T(g(d, 'ul')) || T(g(d, 'ip')) || T(g(d, 'vyp')) || T(g(d, 'upr')))) return d;
  }
  return d;
};

const ili = (...v) => { for (const x of v) if (T(x)) return x; return v[v.length - 1]; };

/** → (карточка vyp + служебное, адрес страницы компании). Капча — одно ожидание и повтор. */
R.pb_kartochka = async function pb_kartochka(s, inn, zhdat = 40) {
  for (const popytka of [1, 2]) {
    try {
      try {
        await s(R.PB + 'index.html', { headers: { Accept: 'text/html' } });
      } catch (e) {
        if (!o.jeURLError(e)) throw e;
      }
      const a = await R._pb_post(s, 'search-proc.json', o.D([['mode', 'search-all'], ['queryAll', inn], ['page', '1'], ['pageSize', '10']]));
      const b = await R._pb_otvet(s, 'search-proc.json', o.D([['id', G(a, 'id')], ['method', 'get-response']]));
      const stroki = [].concat(o.seq(ili(G(ili(G(b, 'ul'), {}), 'data'), [])), o.seq(ili(G(ili(G(b, 'ip'), {}), 'data'), [])));
      const nashi = stroki.filter((r) => o.strPy(G(r, 'inn')) === inn);
      if (!nashi.length) return [null, null];
      const tok = I(nashi[0], 'token');
      const c = await R._pb_post(s, 'company-proc.json', o.D([['token', tok], ['method', 'get-request']]));
      const d = await R._pb_otvet(s, 'company-proc.json', o.D([['token', tok], ['id', G(c, 'id')], ['method', 'get-response']]));
      return [d, R.PB + 'company.html?token=' + tok];
    } catch (e) {
      if (!(e instanceof Kapcha)) throw e;
      if (popytka === 2) {
        throw new Oshibka(12, 'CAPTCHA', 'ФНС просит ввести цифры с картинки («Прозрачный бизнес» так защищается от '
          + 'частых запросов). Откройте https://pb.nalog.ru, найдите компанию по ИНН '
          + 'вручную и введите цифры — потом повторите команду. Капчу навык не обходит.');
      }
      await R.sleep(zhdat);
    }
  }
  return [null, null];
};

const nach1 = (x) => o.strPy(x).startsWith('1');

R.pb_v_md = function pb_v_md(d, adres) {
  const v = ili(g(d, 'vyp'), {});
  const inn = o.strPy(ili(g(v, 'ИНН'), g(v, 'inn'), ''));
  const korotko = ili(g(v, 'НаимЮЛСокр'), g(v, 'НаимЮЛПолн'), inn);
  let s = R._shapka(pct('Выписка ЕГРЮЛ — %s (ИНН %s)', [korotko, inn]), 'ФНС, «Прозрачный бизнес»', adres);
  const glavnoe = [];
  for (const nedost of o.seq(ili(g(v, 'СвНедАдресЮЛ'), []))) {
    glavnoe.push(pct('**Адрес: %s** — запись в ЕГРЮЛ %s.', [G(nedost, 'ТекстНедАдресЮЛ', 'сведения недостоверны'), G(nedost, 'ДатаЗаписи', '—')]));
  }
  if (nach1(g(v, 'masrukinvalid', '0'))) glavnoe.push('**Руководитель: сведения недостоверны.**');
  if (nach1(g(v, 'masuchrinvalid', '0'))) glavnoe.push('**Учредитель: сведения недостоверны.**');
  if (nach1(g(v, 'invalid', '0')) && !glavnoe.length) glavnoe.push('**В ЕГРЮЛ есть отметка о недостоверности сведений.**');
  glavnoe.push(pct('Статус: %s.', [ili(g(v, 'sulst_name_ex'), T(g(d, 'liquidated')) ? 'ликвидирована' : '—')]));
  const kk = o.strPy(g(v, 'rsmpcategory', '')).split('.')[0];
  const kat = o.own(R.MSP, kk) ? R.MSP[kk] : null;
  if (kat) {
    glavnoe.push(pct('Реестр МСП: %s, в реестре с %s (%s).', [kat, srez(o.strPy(g(v, 'rsmpdate', '—')), 0, 10),
      ili(g(v, 'rsmppdf'), 'https://rmsp.nalog.ru')]));
  } else glavnoe.push('Реестр МСП: не найдена.');
  const rezh = o.items(R.REZHIMY).filter(([k]) => nach1(g(v, k, '0'))).map(([, n]) => n);
  glavnoe.push('Налоговый режим: ' + (rezh.length ? rezh.join(', ')
    : 'специальных режимов в данных ФНС нет — значит, общий режим, плательщик НДС (вывод из отсутствия спецрежима)') + '.');
  if (o.own(v, 'sschr')) {
    glavnoe.push(pct('Среднесписочная численность за %s: %s.', [o.strPy(g(v, 'sschr_yearcode', '—')).split('.')[0],
      o.strPy(g(v, 'sschr')).split('.')[0]]));
  }
  if (o.seq(ili(g(d, 'form1'), [{}])).every((f) => o.strPy(G(f, 'empty', '')).startsWith('1'))) glavnoe.push('Бухотчётности в данных ФНС нет.');
  const sosedi = o.seq(ili(g(d, 'masaddress'), []));
  if (sosedi.length) {
    glavnoe.push(pct('По этому адресу в ЕГРЮЛ ещё %d организаций (%s%s) — признак адреса массовой регистрации.', [sosedi.length,
      sosedi.slice(0, 3).map((x) => ili(G(x, 'massnamec'), G(x, 'massnamep'), '')).join('; '), sosedi.length > 3 ? ' и др.' : '']));
  }
  s = s.concat(['## Главное', ''], glavnoe.map((x) => '- ' + x), ['', '## Реквизиты', '']);
  for (const [k, n] of [['НаимЮЛПолн', 'Полное наименование'], ['ИНН', 'ИНН'], ['КПП', 'КПП'], ['ОГРН', 'ОГРН'],
    ['ДатаОГРН', 'Дата регистрации'], ['АдресРФ', 'Адрес'], ['КодОКВЭД', 'ОКВЭД основной'],
    ['НаимОКВЭД', 'Вид деятельности'], ['СумКап', 'Уставный капитал, ₽'], ['НаимРО', 'Регистрирующий орган'],
    ['ДатаВып', 'Сведения на дату']]) {
    const x = g(v, k);
    if (x !== null && x !== '') s.push(pct('- %s: %s', [n, x]));
  }
  for (const r of o.seq(ili(g(v, 'masruk'), []))) s.push(pct('- Руководитель: %s — %s', [G(r, 'name', '—'), S.lower(ili(G(r, 'position'), ''))]));
  for (const u of o.seq(ili(g(v, 'masuchr'), []))) s.push(pct('- Учредитель: %s', [G(u, 'name', '—')]));
  s.push('', 'Проверить самому: ' + adres + '; выписка PDF — https://egrul.nalog.ru (поиск по ИНН).');
  return [s, glavnoe];
};

// ---------- ГИР БО ----------

R.BO = 'https://bo.nalog.gov.ru';

/** ' '.join(…) Python: не строка в списке — TypeError, как у Python. */
function join(sep, sp) {
  sp.forEach((x, i) => {
    if (typeof x !== 'string') {
      throw new PyError('TypeError', 'sequence item ' + i + ': expected str instance, ' + o.tipPy(x) + ' found');
    }
  });
  return sp.join(sep);
}
R._join = join;

/** zn * 1000.0 Python */
function tysyachi(zn) {
  if (!o.jeChislo(zn) && typeof zn !== 'boolean') {
    throw new PyError('TypeError', typeof zn === 'string' || Array.isArray(zn) ? "can't multiply sequence by non-int of type 'float'"
      : "unsupported operand type(s) for *: '" + o.tipPy(zn) + "' and 'float'");
  }
  return N(zn) * 1000.0;
}

/** Бухотчётность ГИР БО по ИНН: (краткое имя, адрес карточки, [годы], {код строки: {год: рубли}}) или None. */
R.girbo_dannye = async function girbo_dannye(s, inn) {
  const adres = R.BO + '/advanced-search/organizations/search?' + o.urlencode(o.D([['query', inn], ['page', 0]]));
  const d = await s.json(adres, { headers: { Accept: 'application/json' } });
  const chisto = (x) => re.sub('<[^>]+>', '', T(x) ? o.strPy(x) : '');
  const org = o.seq(ili(G(d, 'content'), [])).filter((c) => chisto(G(c, 'inn')) === inn);
  if (!org.length) return null;
  const ident = G(org[0], 'id');
  const kart = R.BO + '/organizations-card/' + o.strPy(ident);
  const komplekty = await s.json(R.BO + '/nbo/organizations/' + o.strPy(ident) + '/bfo/', { headers: { Accept: 'application/json' } });
  const gody = [], ryady = o.D([]);
  for (const k of T(komplekty) ? o.seq(komplekty) : []) {
    const god = G(k, 'period');
    if (!re.fullmatch(String.raw`\d{4}`, T(god) ? o.strPy(god) : '')) continue;
    gody.push(god);
    for (const pr of o.seq(ili(G(k, 'typeCorrections'), []))) {
      const c = ili(G(pr, 'correction'), {});
      for (const forma of ['balance', 'financialResult']) {
        for (const [kl, zn] of o.items(ili(G(c, forma), {}))) {
          const m = re.fullmatch(String.raw`current(\d{4})`, kl);
          if (m && zn !== null) o.pset(o.setdefault(ryady, m.group(1), o.D([])), o.strPy(god), tysyachi(zn));
        }
      }
    }
  }
  return [chisto(G(org[0], 'shortName')), kart, o.sortedSet(gody), ryady];
};

R.girbo_v_md = async function girbo_v_md(s, inn) {
  const dannye = await R.girbo_dannye(s, inn);
  if (!dannye) {
    const st = R._shapka('Бухотчётность ГИР БО — ИНН ' + inn, 'ФНС, ГИР БО', R.BO + '/search?query=' + inn);
    return [st.concat(['Отчётности в ГИР БО нет: компания её ещё не сдавала (первый отчётный год сдаётся до 31 марта '
      + 'следующего года) или освобождена.']), 'отчётности в ГИР БО нет'];
  }
  const [imya, kart, gody, ryady] = dannye;
  let st = R._shapka(pct('Бухотчётность ГИР БО — %s (ИНН %s)', [imya, inn]), 'ФНС, ГИР БО', kart);
  if (!gody.length) return [st.concat(['Карточка есть, сданных годовых комплектов нет.']), 'годовой отчётности в ГИР БО нет'];
  st = st.concat(['| Строка | ' + join(' | ', gody) + ' |', '|---|' + '---|'.repeat(gody.length)]);
  for (const [kod, nazv] of R.STROKI_BO) {
    if (o.own(ryady, kod)) {
      st.push(pct('| %s (%s) | %s |', [nazv, kod, gody.map((g_) => (o.own(ryady[kod], o.strPy(g_)) ? R._rub(ryady[kod][o.strPy(g_)]) : '—')).join(' | ')]));
    }
  }
  st.push('', 'Единицы: ГИР БО отдаёт тысячи рублей, здесь — рубли.');
  return [st, 'отчётность в ГИР БО за ' + join(', ', gody)];
};

// ---------- Федресурс ----------

R.FED = 'https://fedresurs.ru/backend';
R.FED_H = o.D([['Accept', 'application/json, text/plain, */*'], ['Referer', 'https://fedresurs.ru/']]);

R.fedresurs_v_md = async function fedresurs_v_md(s, inn) {
  const d = await s.json(R.FED + '/companies?limit=15&offset=0&searchString=' + inn, { headers: R.FED_H });
  const kart = o.seq(ili(G(d, 'pageData'), [])).filter((x) => o.strPy(G(x, 'inn')) === inn);
  const adres = 'https://fedresurs.ru/search/entity?code=' + inn;
  let st = R._shapka('Федресурс — ИНН ' + inn, 'Единый федеральный реестр сведений о фактах деятельности (Федресурс)', adres);
  if (!kart.length) return [st.concat(['Компании в Федресурсе нет.']), 'в Федресурсе не найдена'];
  let soobshcheniya = [];
  for (const k of kart) {
    await R.sleep(R.PAUZA);
    const l = await s.json(R.FED + '/companies/' + o.strPy(I(k, 'guid')) + '/publications?limit=50&offset=0&searchSfactsMessage=true',
      { headers: R.FED_H });
    soobshcheniya = soobshcheniya.concat(o.seq(ili(G(l, 'pageData'), [])));
  }
  if (!soobshcheniya.length) {
    return [st.concat(['Сообщений о компании нет: лизинга, залогов, банкротства и других фактов не публиковалось.']),
      'в Федресурсе сообщений нет'];
  }
  st = st.concat(['| Дата | Сообщение | Кто опубликовал | Номер |', '|---|---|---|---|']);
  const tip = (m) => ili(G(m, 'type'), G(m, 'typeName'), '—');
  for (const m of soobshcheniya) {
    st.push(pct('| %s | %s%s | %s | %s |', [srez(ili(G(m, 'datePublish'), ''), 0, 10), tip(m), T(G(m, 'isAnnulled')) ? ' (аннулировано)' : '',
      G(ili(G(m, 'publisher'), {}), 'name', '—'), G(m, 'number', '—')]));
  }
  const tipy = o.sortedSet(soobshcheniya.map(tip));
  return [st, pct('в Федресурсе %d сообщ.: %s', [soobshcheniya.length, tipy.join('; ')])];
};

R.kompaniya = async function kompaniya(inn) {
  inn = re.sub(String.raw`\D`, '', o.strPy(inn));
  if (![10, 12].includes(dlina(inn))) {
    throw new Oshibka(10, 'INPUT', 'ИНН — 10 цифр у организации или 12 у предпринимателя: ' + pyRepr(inn));
  }
  const s = R.Set();
  let d, adres;
  try {
    [d, adres] = await R.pb_kartochka(s, inn);
  } catch (e) {
    if (!sboySeti(e)) throw e;
    throw new Oshibka(12, 'NETWORK', 'ФНС «Прозрачный бизнес» не ответил: ' + o.strOshibki(e) + '. Сеть до госсайтов закрыта (корпоративная '
      + 'сеть?) или сайт недоступен — повторите позже.');
  }
  if (!T(d)) throw new Oshibka(10, 'NOTFOUND', 'В ЕГРЮЛ по ИНН ' + inn + ' ничего не найдено — проверьте цифры.');
  const [md, glavnoe] = R.pb_v_md(d, adres);
  const v = ili(G(d, 'vyp'), {});
  const imya = ili(G(v, 'НаимЮЛСокр'), inn);
  const papka = R._papka(pct('%s %s', [inn, imya]));
  const fayly = [R._zapisat(ospath.join(papka, 'выписка ЕГРЮЛ — ' + inn + '.md'), md)];
  const stop = R.stop_spisok_iz_vypiski(v, inn);
  let itog = [pct('**%s, ИНН %s** — что видно в открытых госреестрах на %s:', [imya, inn, R._seychas()]), ''];
  itog = itog.concat(glavnoe.map((x) => '- ' + x));
  for (const [zag, fn, fayl] of [['ГИР БО', R.girbo_v_md, 'бухотчётность ГИР БО — %s.md'], ['Федресурс', R.fedresurs_v_md, 'Федресурс — %s.md']]) {
    await R.sleep(R.PAUZA);
    try {
      const [st, kratko] = await fn(s, inn);
      fayly.push(R._zapisat(ospath.join(papka, pct(fayl, [inn])), st));
      itog.push(pct('- %s: %s.', [zag, kratko]));
    } catch (e) {
      if (!sboySeti(e)) throw e;
      itog.push('- ' + zag + ': не ответил (' + o.imyaOshibki(e) + ') — повторите позже.');
    }
  }
  const imena = [g(v, 'НаимЮЛСокр'), g(v, 'НаимЮЛПолн'), g(v, 'ФИО')].filter(T);
  if (imena.length) {
    try {
      const [st, kratko] = await R.fsa_kompanii_v_md(s, inn, imena);
      fayly.push(R._zapisat(ospath.join(papka, 'декларации ФСА — ' + inn + '.md'), st));
      itog.push(pct('- ФСА: %s.', [kratko]));
    } catch (e) {
      if (!sboySeti(e)) throw e;
      itog.push('- ФСА: не ответила (' + o.imyaOshibki(e) + ') — повторите позже.');
    }
  }
  itog = itog.concat(['', 'Файлы (у каждого — адрес источника и время):'], fayly.map((f) => '- ' + f.split(ospath.SEP).join('/')));
  if (stop.length) {
    itog.push('', 'Стоп-список поиска `.fin-bro/nelzya.txt` пополнен из выписки: ' + stop.join('; ') + '. Контрагентов из своих файлов '
      + 'допишите туда сами, по строке.');
  }
  return itog.concat(R._primechanie()).join('\n');
};

R.STOP_FAYL = ospath.join('.fin-bro', 'nelzya.txt');

/** Стоп-список поиска Fin-Bro (`.fin-bro/nelzya.txt`) — из выписки. Дописывает только новые строки. → что добавлено. */
R.stop_spisok_iz_vypiski = function stop_spisok_iz_vypiski(v, inn) {
  let kandidaty = [R.yadro_imeni(ili(g(v, 'НаимЮЛСокр'), '')), g(v, 'НаимЮЛСокр'), g(v, 'НаимЮЛПолн'), inn, g(v, 'ОГРН')];
  kandidaty = kandidaty.concat(o.seq(ili(g(v, 'masruk'), [])).map((r) => G(r, 'name')), o.seq(ili(g(v, 'masuchr'), [])).map((u) => G(u, 'name')));
  let est = new Set();
  if (ospath.isfile(R.STOP_FAYL)) {
    const t = o.chitatTekst(R.STOP_FAYL);
    est = new Set(t.split(/(?<=\n)/).filter((x) => x !== '').map((x) => S.lower(S.strip(x))));
  }
  const novye = [];
  for (let k of kandidaty) {
    k = S.strip(re.sub(String.raw`\s+`, ' ', T(k) ? o.strPy(k) : ''));
    if (dlina(k) >= 3 && !est.has(S.lower(k)) && !novye.some((x) => S.lower(x) === S.lower(k))) novye.push(k);
  }
  if (novye.length) {
    o.makedirs(ospath.dirname(R.STOP_FAYL));
    let t = '';
    if (!est.size) t += '# стоп-список поиска: этих слов в запросе к поисковику быть не должно; по строке\n';
    t += '# из выписки ЕГРЮЛ, ИНН ' + inn + ', ' + R._seychas() + '\n' + novye.map((k) => k + '\n').join('');
    try { fs.appendFileSync(R.STOP_FAYL, t, 'utf8'); } catch (e) { throw o.osErr(e, R.STOP_FAYL); }
  }
  return novye;
};

R._primechanie = function _primechanie() {
  if (!R.NEPROVERENO.size) return [];
  return ['', 'Сертификат госсайта (' + [...R.NEPROVERENO].sort(o.cmpPy).join(', ') + ') проверить не удалось — данные прочитаны без проверки сертификата, только '
    + 'чтение.'];
};

// ---------- ЕИС ----------

R.EIS = 'https://zakupki.gov.ru';
// ссылка на файл закупки: в атрибутах есть подсказка с «>» внутри кавычек — атрибуты пропускаются целиком
R.RX_FAYL_EIS = re.compile(String.raw`href="(https://zakupki\.gov\.ru/223/filestore/public/1\.0/download/fz223/file\.html\?uid=\w+)"`
  + String.raw`(?:'[^']*'|"[^"]*"|[^'">])*>\s*([^<]+?)\s*</a>`);

R._eis = async function _eis(s, put) {
  await R.sleep(R.PAUZA);
  const [, , b] = await s(put.startsWith('http') ? put : R.EIS + put, { headers: { Accept: 'text/html' }, timeout: 90 });
  return new TextDecoder('utf-8').decode(b);
};

/** Текст ошибки, если ЕИС вместо файла отдала короткий JSON {"message": …, "status": "ERROR"}, иначе ''. */
R._oshibka_eis = function _oshibka_eis(b) {
  b = Buffer.from(b);
  let i = 0;
  while (i < b.length && [0x20, 0x09, 0x0a, 0x0d, 0x0b, 0x0c].includes(b[i])) i++;
  if (b.length > 4096 || b[i] !== 0x7b) return '';
  let d;
  try {
    d = o.jsonLoads(new TextDecoder('utf-8').decode(b));
  } catch (e) {
    if (o.jeValueError(e)) return '';
    throw e;
  }
  if (o.isDict(d) && (S.upper(o.strPy(g(d, 'status', ''))) === 'ERROR' || (o.own(d, 'message') && o.keys(d).length <= 3))) {
    return srez(o.strPy(ili(g(d, 'message'), 'ошибка')), 0, 160);
  }
  return '';
};

R._ochistit = function _ochistit(x) {
  const t = S.strip(re.sub(String.raw`\s+`, ' ', html.unescape(re.sub('<[^>]+>', ' ', T(x) ? x : ''))));
  // «" ГРИНБИОФАРМ""» → «"ГРИНБИОФАРМ"»: пробел после открывающей кавычки и двойная закрывающая
  return re.sub('"{2,}', '"', re.sub(String.raw`(?:(?<=\s)|^)"\s+(?=\w)`, '"', t));
};

R.razobrat_poisk = function razobrat_poisk(t) {
  const out = [];
  for (const blk of re.split('search-registry-entry-block', t).slice(1)) {
    const nomer = re.search(String.raw`№\s*(\d{11,19})`, blk);
    if (!nomer) continue;
    const pole = (rx) => { const m = re.search(rx, blk, re.S); return m ? R._ochistit(m.group(1)) : ''; };
    const zakaz = re.search(String.raw`Заказчик</div>\s*<div class="registry-entry__body-href">\s*<a[^>]*inn=(\d+)[^>]*>(.*?)</a>`, blk, re.S);
    const ssylka = re.search(String.raw`href="(https://zakupki\.gov\.ru/[^"]*(?:regNumber|purchaseNumber)=\d+[^"]*)"`, blk);
    out.push(o.D([
      ['nomer', nomer.group(1)],
      ['sposob', pole(String.raw`registry-entry__header-top__title[^>]*>(.*?)</div>`)],
      ['status', pole(String.raw`registry-entry__header-mid__title[^>]*>(.*?)</div>`)],
      ['obekt', pole(String.raw`Объект закупки</div>\s*<div class="registry-entry__body-value">(.*?)</div>`)],
      ['zakazchik', zakaz ? R._ochistit(zakaz.group(2)) : ''],
      ['inn_zakazchika', zakaz ? zakaz.group(1) : ''],
      ['cena', pole(String.raw`price-block__value[^>]*>(.*?)</div>`)],
      ['razmeshcheno', pole(String.raw`Размещено</div>\s*<div class="data-block__value">(.*?)</div>`)],
      ['okonchanie', pole(String.raw`Окончание подачи заявок</div>\s*<div class="data-block__value">(.*?)</div>`)],
      ['ssylka', ssylka ? html.unescape(ssylka.group(1)) : R.EIS + '/epz/order/extendedsearch/results.html']]));
  }
  return out;
};

R.zakupki = async function zakupki(slova) {
  const zapros = S.strip(slova.join(' '));
  const q = o.D([['searchString', zapros], ['morphology', 'on'], ['fz44', 'on'], ['fz223', 'on'], ['sortBy', 'UPDATE_DATE'],
    ['sortDirection', 'false'], ['pageNumber', '1'], ['recordsPerPage', '_50'], ['af', 'on'], ['ca', 'on'], ['pc', 'on'],
    ['pa', 'on']]);
  const adres = R.EIS + '/epz/order/extendedsearch/results.html?' + o.urlencode(q);
  const s = R.Set();
  let spisok;
  try {
    spisok = R.razobrat_poisk(await R._eis(s, adres));
  } catch (e) {
    if (!(o.jeURLError(e) || o.jeOSError(e))) throw e;
    throw new Oshibka(12, 'NETWORK', 'ЕИС не ответила: ' + o.strOshibki(e) + ' — сеть до госсайтов закрыта или сайт недоступен.');
  }
  let st = R._shapka('ЕИС — закупки по словам «' + zapros + '»', 'Единая информационная система в сфере закупок', adres);
  if (!spisok.length) st.push('Закупок по этим словам нет.');
  else {
    st = st.concat(['| № | Способ | Заказчик (ИНН) | Объект | Начальная цена | Размещено | Окончание заявок | Статус |',
      '|---|---|---|---|---|---|---|---|']);
    for (const z of spisok) {
      st.push(pct('| [%s](%s) | %s | %s (%s) | %s | %s | %s | %s | %s |', [z.nomer, z.ssylka, z.sposob, z.zakazchik, z.inn_zakazchika,
        srez(z.obekt, 0, 120), z.cena, z.razmeshcheno, z.okonchanie, z.status]));
    }
    st.push('', 'Закупку 223-ФЗ целиком (документы, протоколы, тексты) — командой `tender <номер>`.');
  }
  const fayl = R._zapisat(ospath.join(R._papka('ЕИС'), 'поиск — ' + R._imya(zapros, 40) + ' — ' + R._seychas().slice(0, 10) + '.md'), st);
  const korotko = [pct('ЕИС, «%s»: %d закупок.', [zapros, spisok.length])].concat(spisok.slice(0, 15).map((z) =>
    pct('- %s · %s · %s · %s · %s', [z.nomer, z.zakazchik, z.cena, z.razmeshcheno, z.status])));
  return korotko.concat(['', 'Файл: ' + fayl.split(ospath.SEP).join('/')], R._primechanie()).join('\n');
};

R.zakupka = async function zakupka(nomer) {
  nomer = re.sub(String.raw`\D`, '', o.strPy(nomer));
  if (dlina(nomer) !== 11) {
    throw new Oshibka(10, 'INPUT', 'Номер закупки 223-ФЗ — 11 цифр (у 44-ФЗ — 19: их документы — по ссылке из поиска '
      + '`tenders`): ' + pyRepr(nomer));
  }
  const s = R.Set();
  const papka = R._papka('ЕИС', 'закупка ' + nomer);
  let obshch;
  try {
    obshch = await R._eis(s, '/epz/order/extendedsearch/results.html?' + o.urlencode(o.D([['searchString', nomer], ['fz223', 'on'],
      ['af', 'on'], ['ca', 'on'], ['pc', 'on'], ['pa', 'on']])));
  } catch (e) {
    if (!(o.jeURLError(e) || o.jeOSError(e))) throw e;
    throw new Oshibka(12, 'NETWORK', 'ЕИС не ответила: ' + o.strOshibki(e));
  }
  let guid = re.search(String.raw`noticeGuid=([0-9a-f-]{36})`, obshch) || re.search(String.raw`purchaseNoticeGuid=([0-9a-f-]{36})`, obshch);
  if (!guid) throw new Oshibka(10, 'NOTFOUND', 'Закупки ' + nomer + ' в ЕИС нет (или страница изменилась).');
  guid = guid.group(1);
  try {
    return await R._zakupka_celikom(s, nomer, guid, papka);
  } catch (e) {
    const imya = o.imyaOshibki(e);
    if (o.jeURLError(e) || ['TimeoutError', 'ConnectionError', 'ConnectionRefusedError', 'ConnectionResetError',
      'ConnectionAbortedError', 'BrokenPipeError'].includes(imya) || o.jeValueError(e)) {
      throw new Oshibka(12, 'NETWORK', 'ЕИС оборвала ответ посреди закупки ' + nomer + ' (' + imya + ') — повторите; скачанное лежит в папке.');
    }
    if (o.jeOSError(e)) {  // не сеть, а папка: путь, права, место
      throw new Oshibka(12, 'ENV', 'Закупка ' + nomer + ' не записалась в рабочую папку (' + imya + ': ' + o.strOshibki(e) + ') — путь к папке длинный или нет '
        + 'прав; скачанное лежит в папке.');
    }
    throw e;
  }
};

R._zakupka_celikom = async function _zakupka_celikom(s, nomer, guid, papka) {
  const fayly = [], tekst = [];
  const pech = R.EIS + '/epz/order/notice/notice223/printForm/view.html?purchaseNoticeGuid=' + guid + '&purchaseNoticeNumber=' + nomer;
  const izv = R.html_v_tekst(await R._eis(s, pech));
  // номер в имени: в базе знаний извещения разных закупок ложатся в один раздел и не должны затирать друг друга
  fayly.push(R._zapisat(ospath.join(papka, 'извещение ' + nomer + ' — текст.md'),
    R._shapka('Извещение о закупке ' + nomer + ' — печатная форма ЕИС', 'ЕИС', pech).concat([izv])));
  tekst.push(izv);
  const dokAdres = R.EIS + '/epz/order/notice/notice223/documents.html?purchaseNoticeNumber=' + nomer + '&noticeGuid=' + guid;
  const doki = await R._eis(s, dokAdres);
  const vidennye = new Set(), neOtdala = [];
  for (const [uid, imya0] of R.RX_FAYL_EIS.findall(doki)) {
    const imya = S.strip(html.unescape(imya0));
    if (vidennye.has(imya)) continue;
    vidennye.add(imya);
    await R.sleep(R.PAUZA);
    let b;
    try {
      [, , b] = await s(uid, { timeout: 120 });
    } catch (e) {
      if (!(o.jeURLError(e) || o.jeOSError(e))) throw e;
      neOtdala.push(imya + ' (сеть)');
      continue;
    }
    const oshibkaEis = R._oshibka_eis(b);
    if (oshibkaEis) {  // ЕИС вместо файла отдала ошибку JSON-ом — это не документ закупки
      neOtdala.push(imya + ' («' + oshibkaEis + '»)');
      continue;
    }
    const [osn, ras] = splitext(imya);
    const put = ospath.join(papka, R._imya(osn, R.IMYA_DOKUMENTA) + S.lower(ras));
    try {  // один файл не записался — остальные документы закупки идут
      try { fs.writeFileSync(R._dlya_zapisi(put), b); } catch (e) { throw o.osErr(e, put); }
      fayly.push(put);
      const t = R.tekst_fayla(imya, b);
      if (t) {
        fayly.push(R._zapisat(ospath.join(papka, R._imya(osn, R.IMYA_DOKUMENTA) + ' — текст.md'),
          R._shapka(imya + ' — текст', 'ЕИС, документы закупки ' + nomer, uid).concat([t])));
        tekst.push(t);
      }
    } catch (e) {
      if (!o.jeOSError(e)) throw e;
      neOtdala.push(imya + ' (не записался в папку: ' + o.imyaOshibki(e) + ')');
    }
  }
  const prot = await R._eis(s, '/epz/order/notice/notice223/protocols.html?purchaseNoticeNumber=' + nomer);
  const protokoly = [];
  const pguidy = o.unikalnye(re.findall(String.raw`protocol223/printForm/view\.html\?protocolGuid=([0-9a-f-]{36})`, prot));
  for (const pguid of pguidy) {
    const adres = R.EIS + '/epz/order/notice/protocol223/printForm/view.html?protocolGuid=' + pguid + '&purchaseNoticeNumber=' + nomer;
    const t = R.html_v_tekst(await R._eis(s, adres));
    const zag = (t.split('\n').find((x) => S.lower(x).includes('протокол')) !== undefined)
      ? S.strip(t.split('\n').find((x) => S.lower(x).includes('протокол'))) : 'Протокол';
    fayly.push(R._zapisat(ospath.join(papka, 'протокол — ' + R._imya(zag, 35) + ' — текст.md'),
      R._shapka(zag + ' — закупка ' + nomer, 'ЕИС, протоколы', adres).concat([t])));
    protokoly.push(t);
  }
  const primety = [];
  // итог заявок — только из протоколов: в документации те же слова стоят условиями («если подана одна заявка…»)
  for (const [rx, chto, gde] of [
    [String.raw`не\s+(?:было\s+)?подано\s+ни\s+одной\s+заявки|заявки\s+отсутствуют`, 'по протоколу заявок не подано — закупка не состоялась', protokoly],
    [String.raw`подана\s+только\s+одна\s+заявка`, 'по протоколу подана одна заявка', protokoly],
    [String.raw`в\s+том\s+числе\s+НДС`, 'в документах цена — «в том числе НДС»', tekst],
    [String.raw`ЕГРЮЛ[^.]{0,120}достоверн|недостоверн\w*\s+сведени\w*[^.]{0,80}ЕГРЮЛ`, 'в документах — требование о достоверных сведениях в ЕГРЮЛ', tekst],
    [String.raw`субъект\w*\s+малого\s+и\s+среднего`, 'только для малого и среднего бизнеса', tekst.concat(protokoly)]]) {
    if (re.search(rx, gde.join('\n'), re.I)) primety.push(chto);
  }
  if (fayly.some((f) => S.lower(f).endsWith('.doc'))) primety.push('файлы .doc (старый Word) — текст не извлечён, откройте сами');
  if (neOtdala.length) {
    primety.push('ЕИС не отдала: ' + neOtdala.join('; ') + ' — этих документов в папке нет, их условий (сроки оплаты, требования) расчёт '
      + 'не видит; откройте на странице закупки');
  }
  let itog = [pct('ЕИС, закупка %s: извещение; документов: %d; протоколов: %d — тексты рядом с файлами.',
    [nomer, vidennye.size - neOtdala.length, pguidy.length])];
  if (primety.length) itog.push('Что видно сразу (по тексту, проверьте в файлах): ' + primety.join('; ') + '.');
  const teksty = fayly.filter((x) => x.endsWith('— текст.md')).slice(0, tekst.length).map((f, i) => [f, tekst[i]]);
  const [putZ, vzyato, sprosit] = R.zagotovka_tendera(nomer, fayly[0], izv, teksty);
  const pz = putZ.split(ospath.SEP).join('/');
  itog = itog.concat(['', 'Заготовка расчёта: ' + pz + ' — из документов и выписки вписано: ' + (vzyato.join(', ') || 'ничего')
    + '. Спросить человека: ' + o.values(sprosit).join('; ') + '. Впишите ответы '
    + 'вместо null и посчитайте: `calc ' + pz + '`.']);
  itog = itog.concat(['', 'Файлы:'], fayly.map((f) => '- ' + f.split(ospath.SEP).join('/')));
  return itog.concat(R._primechanie()).join('\n');
};

/** os.path.splitext */
function splitext(p) {
  let sepI = p.lastIndexOf('/');
  if (ospath.SEP === '\\') sepI = Math.max(sepI, p.lastIndexOf('\\'));
  const dotI = p.lastIndexOf('.');
  if (dotI > sepI) {
    for (let i = sepI + 1; i < dotI; i++) if (p[i] !== '.') return [p.slice(0, dotI), p.slice(dotI)];
  }
  return [p, ''];
}

// ---------- заготовка расчёта тендера (правило П9: что есть в документах, вписывает код) ----------

R.RX_NMC = re.compile(String.raw`Начальная \(максимальная\) цена договора:\s*(\d[\d\s]*(?:[.,]\d+)?)\s*Российский рубль`);
// строка товара в печатной форме: ОКВЭД2 «10.89 Название» → единица → количество
R.RX_OBEM = re.compile(String.raw`\n\d{2}(?:\.\d{1,3}){0,3} [^\n]+\n([^\n\d][^\n]{0,40})\n(\d[\d\s]*(?:\.\d+)?)\n`);
R.RX_STAVKA_NDS = re.compile(String.raw`НДС\s*(?:\(\s*)?(?:по ставке\s*)?(\d{1,2})\s*%|(\d{1,2})\s*%\s*\)?\s*НДС`);
R.STAVKI_NDS = [0, 5, 7, 10, 20, 22];
R.RX_EGRUL_V_DOKAH = String.raw`ЕГРЮЛ[^.\n]{0,160}достоверн|достоверн[^.\n]{0,160}ЕГРЮЛ`;

/** Число печатной формы ЕИС («11 508 000,00») по общему правилу; спорное — ValueError с причиной. */
R._chislo_eis = function _chislo_eis(s) {
  const v = Z.chislo(s);
  if (v === null || v === undefined) throw new Z.Otkaz('пустое число в печатной форме');
  return v;
};

/** Выписка ЕГРЮЛ компании в «Открытых источниках»: путь или None, если нет или их несколько. */
R._vypiska_kompanii = function _vypiska_kompanii() {
  const nashli = [];
  for (const [koren, , fl] of ospath.walk(R.PAPKA)) {
    for (const f of fl) if (f.startsWith('выписка ЕГРЮЛ — ') && f.endsWith('.md')) nashli.push(ospath.join(koren, f));
  }
  return nashli.length === 1 ? nashli[0] : null;
};

R._stroka = function _stroka(tekst, rx) {
  for (const s of tekst.split('\n')) if (re.search(rx, s, re.I)) return srez(S.strip(s, ' -'), 0, 160);
  return '';
};

/** Заготовка уже есть — ответы человека из неё переходят в новую. → перенесено ли что-то. */
R._sohranit_otvety = function _sohranit_otvety(put, r) {
  let staraya;
  try {
    const d = o.jsonLoads(o.utf8Strogo(fs.readFileSync(put)).replace(/\r\n?/g, '\n'));
    const sp = ili(G(d, 'raschety'), [{}]);
    if (o.isDict(sp)) throw new PyError('KeyError', '0');
    staraya = Array.isArray(sp) ? (sp.length ? sp[0] : (() => { throw new PyError('IndexError', 'list index out of range'); })())
      : typeof sp === 'string' ? sp[0] : sp;
  } catch (e) {
    if (o.oshibkaOs(e) || o.jeOSError(e) || o.jeValueError(e) || (e instanceof PyError && ['AttributeError', 'IndexError'].includes(e.pyType))) return false;
    throw e;
  }
  if (!o.isDict(staraya)) return false;
  let pereneseno = false;
  for (const pole of o.keys(g(r, 'sprosit', {}))) {
    if (pole === 'statyi' || pole === 'trebovaniya') continue;
    if (g(r, pole) === null && g(staraya, pole) !== null) {
      o.pset(r, pole, staraya[pole]);
      o.pset(r.istochniki, pole, G(ili(g(staraya, 'istochniki'), {}), pole, 'слова человека'));
      pereneseno = true;
    }
  }
  const st = g(staraya, 'statyi');
  if (Array.isArray(st) && st.some((s) => o.isDict(s) && (g(s, 'za_edinicu') !== null || g(s, 'summa') !== null))) {
    o.pset(r, 'statyi', st);
    pereneseno = true;
  }
  return pereneseno;
};

/** Файл расчёта `tender` с тем, что код нашёл сам, и null там, где знает только человек. → (путь, что вписано, {поле: вопрос}). */
R.zagotovka_tendera = function zagotovka_tendera(nomer, faylIzv, izv, teksty) {
  const fIzv = faylIzv.split(ospath.SEP).join('/');
  const r = o.D([['id', 'tender-' + nomer], ['vid', 'tender'], ['chto', 'закупка ' + nomer], ['istochniki', o.D([])]]);
  const ist = r.istochniki, sprosit = o.D([]), vzyato = [], izDok = [];
  const iz = (pole, znach, fayl, stroka, chto, citata = null) => {
    o.pset(r, pole, znach);
    o.pset(ist, pole, citata || pct('%s, «%s»', [fayl, stroka]));
    vzyato.push(chto);
    izDok.push(pole);
  };
  const flt = (x) => new PyFloat(N(x));
  let m = R.RX_NMC.findall(izv);
  if (m.length === 1) {
    // цитаты — дословные строки файла: заголовок поля и строка значения (в печатной форме они на разных строках)
    iz('nmc', flt(R._chislo_eis(m[0])), fIzv, null, 'начальная цена', fIzv + ', «Начальная (максимальная) цена договора:» — '
      + '«' + S.strip(re.sub(String.raw`\s+`, ' ', m[0])) + ' Российский рубль»');
  } else {
    o.pset(r, 'nmc', null);
    o.pset(sprosit, 'nmc', 'начальная цена договора — «итого» в обосновании цены (в извещении не одна цена или не в рублях)');
  }
  m = R.RX_OBEM.findall(izv);
  let ed;
  if (m.length === 1) {
    ed = S.strip(m[0][0]);
    iz('obem', flt(R._chislo_eis(m[0][1])), fIzv, null, 'объём', fIzv + ', «' + ed + '» — «' + S.strip(m[0][1]) + '»');
    o.pset(r, 'edinica', ed);
  } else {
    o.pset(r, 'obem', null);
    ed = 'единицу';
    o.pset(sprosit, 'obem', 'объём закупки в единицах товара — из технического задания (в извещении не одна позиция)');
  }
  for (const [pole, dni, rx, chto] of [['obesp_zayavki_proc', 'dni_zayavki', 'Обеспечение заявки не требуется', 'заявки'],
    ['obesp_ispolneniya_proc', 'dni_ispolneniya', 'Обеспечение исполнения договора не требуется', 'исполнения']]) {
    if (re.search(rx, izv)) {
      iz(pole, 0, fIzv, rx, 'обеспечение ' + chto + ' — не требуется');
      o.pset(r, dni, 0);
      o.pset(ist, dni, ist[pole]);
      izDok.push(dni);
    } else {
      o.pset(r, pole, null);
      o.pset(r, dni, null);
      o.pset(sprosit, pole, 'обеспечение ' + chto + ' — процент от начальной цены (информационная карта)');
      o.pset(sprosit, dni, 'сколько дней заморожено обеспечение ' + chto + ' (информационная карта, проект договора)');
    }
  }
  const stavki = [];  // множество (ставка, файл) — в порядке находки (у Python порядок множества: см. отчёт)
  let vtch = '';
  for (const [f, t] of teksty) {
    for (const [a, b] of R.RX_STAVKA_NDS.findall(t)) {
      const x = o.intPy(a || b);
      if (R.STAVKI_NDS.includes(x) && !stavki.some(([s0, f0]) => s0 === x && f0 === f)) stavki.push([x, f]);
    }
    vtch = vtch || (re.search(String.raw`в\s+том\s+числе\s+НДС`, t, re.I) ? f : '');
  }
  if (new Set(stavki.map(([s0]) => s0)).size === 1) {
    const [s0, f] = stavki[0];
    iz('nds_v_nmc_proc', s0, f.split(ospath.SEP).join('/'), 'НДС ' + s0 + ' %', 'НДС в цене');
  } else {
    o.pset(r, 'nds_v_nmc_proc', null);
    o.pset(sprosit, 'nds_v_nmc_proc', 'какая ставка НДС на товар: 22 — общая (в закупках до 2026 года — 20), 10 — часть '
      + 'продуктов питания, 0 — без НДС' + (vtch ? ' (в документах цена «в том числе НДС», ставка не названа)' : ''));
  }
  o.pset(r, 'platit_nds', null);
  o.pset(ist, 'platit_nds', 'слова человека');
  o.pset(sprosit, 'platit_nds', 'платит ли компания НДС: да — true, нет — false');
  for (const [pole, vopros] of [['dni_razryva', 'сколько дней от оплаты поставщику до оплаты заказчиком (с хранением на складе)'],
    ['stavka_god', 'сколько стоят деньги компании, % в год'], ['marzha_cel_proc', 'какую маржу хочет в цене, % (не нужно — оставьте null)']]) {
    o.pset(r, pole, null);
    o.pset(ist, pole, 'слова человека');
    o.pset(sprosit, pole, vopros);
  }
  const za = 'за ' + (ed !== 'единицу' ? S.lower(ed) : ed);
  o.pset(r, 'statyi', [o.D([['chto', 'закупка и ввоз, ' + za], ['za_edinicu', null], ['istochnik', 'слова человека']]),
    o.D([['chto', 'доставка до заказчика, ' + za], ['za_edinicu', null], ['istochnik', 'слова человека']])]);
  o.pset(sprosit, 'statyi', 'закупка с ввозом и доставка до заказчика — ' + za + ', в рублях (компания платит НДС — без НДС, нет — '
    + 'с НДС); статьи затрат сверх них — так же, отдельной строкой');
  const tr = [];
  const vyp = R._vypiska_kompanii();
  let tv = '', fv = '';
  if (vyp) {
    tv = o.chitatTekst(vyp);
    fv = vyp.split(ospath.SEP).join('/');
    const s = R._stroka(tv, 'недостоверн');
    // опора в документации — цитатой, если она там есть; нет — так и сказано: выписку читаем всегда
    const nashl = teksty.find(([, t]) => R._stroka(t, R.RX_EGRUL_V_DOKAH));
    const opora = nashl ? nashl[0].split(ospath.SEP).join('/') + ', «' + R._stroka(nashl[1], R.RX_EGRUL_V_DOKAH) + '»' : '';
    tr.push(o.D([['chto', 'сведения в ЕГРЮЛ достоверны'], ['prohodit', s ? 'нет' : 'да'],
      ['istochnik', fv + ', «' + (s || 'Главное: отметок о недостоверности нет') + '»; '
        + (opora ? 'документация: ' + opora : 'в документах закупки этого требования нет — по выписке')]]));
  } else {
    tr.push(o.D([['chto', 'сведения в ЕГРЮЛ достоверны'], ['prohodit', 'не знаю'], ['istochnik', fIzv]]));
    o.pset(sprosit, 'trebovaniya', 'выписки компании в папке нет — `company <ИНН>`, затем `tender ' + nomer + '` ещё раз');
  }
  if (re.search(String.raw`только субъект\w*\s+малого\s+и\s+среднего`, izv, re.I)) {
    let s = vyp ? R._stroka(tv, 'Реестр МСП') : '';
    s = re.sub(String.raw`\s*\(https?://[^)]*\)?`, '', s);
    tr.push(o.D([['chto', 'только малый и средний бизнес'], ['prohodit', s ? (s.includes('не найдена') ? 'нет' : 'да') : 'не знаю'],
      ['istochnik', s ? fv + ', «' + s + '»' : fIzv]]));
  }
  if (re.search('реестре недобросовестных поставщиков', izv, re.I)) {
    tr.push(o.D([['chto', 'нет в реестре недобросовестных поставщиков'], ['prohodit', 'не знаю'], ['istochnik', fIzv]]));
  }
  o.pset(r, 'trebovaniya', tr);
  if (vyp) vzyato.push('требования к участнику по выписке');
  for (const pole of o.keys(sprosit)) {  // ответ человека — со своим источником: модели остаётся вписать число
    if (pole !== 'statyi' && pole !== 'trebovaniya' && g(r, pole) === null) o.pset(ist, pole, 'слова человека');
  }
  o.pset(r, 'sprosit', sprosit);
  o.pset(r, 'iz_dokumenta', izDok);  // calc не примет у этих полей источник «слова человека»: факт документа не правится
  const dano = o.D([['zadacha', 'закупка ' + nomer + ' — нижняя цена заявки'],
    ['kak', 'Заготовка от `tender ' + nomer + '`: факты документов и выписки вписаны с источником — не меняйте. Вместо null '
      + '— ответы человека на вопросы из «sprosit»; источник «слова человека» уже стоит. Затем: calc <этот '
      + 'файл>.'], ['raschety', [r]]]);
  o.makedirs(ospath.join('.fin-bro', 'vhod'));
  const put = ospath.join('.fin-bro', 'vhod', 'tender-' + nomer + '.json');
  if (R._sohranit_otvety(put, r)) vzyato.push('ответы человека из прежней заготовки сохранены');
  try { fs.writeFileSync(put, json.dumps(dano, { ensureAscii: false, indent: 1 }) + '\n', 'utf8'); } catch (e) { throw o.osErr(e, put); }
  return [put, vzyato, sprosit];
};

// ---------- ФСА ----------

R.FSA = 'https://pub.fsa.gov.ru';
R.FSA_API = R.FSA + '/api/v1/rds/common/declarations/get';
R.FSA_STRANIC = 21;          // больше — 400 «Достигнуто ограничение по загрузке страниц: 20»: 2 100 строк на запрос
R.FSA_S_GODA = 2014;         // реестр деклараций ЕАЭС — с 2014 года
R.RX_FORMA_ORG = re.compile(String.raw`^\s*(ОБЩЕСТВО С ОГРАНИЧЕННОЙ ОТВЕТСТВЕННОСТЬЮ|ПУБЛИЧНОЕ АКЦИОНЕРНОЕ ОБЩЕСТВО|`
  + String.raw`АКЦИОНЕРНОЕ ОБЩЕСТВО|ИНДИВИДУАЛЬНЫЙ ПРЕДПРИНИМАТЕЛЬ|ООО|ОАО|ЗАО|ПАО|НАО|АО|ИП|ГУП|МУП|ФГУП)\s+`, re.I);

R._fsa_vhod = async function _fsa_vhod(s) {
  const [, h] = await s(R.FSA + '/login', { data: Buffer.from(json.dumps(R.FSA_ANONIM), 'utf8'), method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: R.FSA } });
  return o.D([['Content-Type', 'application/json'], ['Accept', 'application/json'], ['Origin', R.FSA],
    ['Authorization', ili(h.get('Authorization'), h.get('authorization'))]]);
};

/** Все страницы запроса → (декларации, упёрлись ли в предел 2 100). */
R._fsa_poisk = async function _fsa_poisk(s, H, filtr) {
  let out = [];
  for (let stranica = 0; stranica < R.FSA_STRANIC; stranica++) {
    const telo = o.D([['size', 100], ['page', stranica], ['filter', filtr],
      ['columnsSort', [o.D([['column', 'declDate'], ['sort', 'DESC']])]]]);
    let d;
    try {
      d = await s.json(R.FSA_API, { data: Buffer.from(json.dumps(telo), 'utf8'), method: 'POST', headers: zagolovkiHttp(H), timeout: 120 });
    } catch (e) {
      if (e instanceof PyError && e.pyType === 'HTTPError' && e.code === 400 && stranica) return [out, true];
      throw e;
    }
    const it = o.seq(ili(G(d, 'items'), []));
    out = out.concat(it);
    if (it.length < 100) return [out, false];
    await R.sleep(R.PAUZA);
  }
  return [out, true];
};

/** Заголовки для запроса: None у Python — заголовок «None»; в Node — строкой. */
const zagolovkiHttp = (H) => Object.fromEntries(o.items(H).map(([k, v]) => [k, v === null ? 'None' : o.strPy(v)]));

/** «ООО "РОМАШКА"» → «РОМАШКА»: в поиск ФСА по названию — без формы и кавычек. */
R.yadro_imeni = function yadro_imeni(imya) {
  let t = re.sub('[«»"“”\']', ' ', R._ochistit(imya));
  t = R.RX_FORMA_ORG.sub('', t);
  return S.strip(re.sub(String.raw`\s+`, ' ', t));
};

/** sorted(sp, key=…, reverse=True) Python: по убыванию, равные — в прежнем порядке. */
const sortedReverse = (sp, key) => sp.map((x, i) => [key(x), i, x]).sort((a, b) => o.cmpVal(b[0], a[0]) || a[1] - b[1]).map((x) => x[2]);
R._sortedReverse = sortedReverse;

/** Декларации, где заявитель — эта компания: по каждому названию, только строки с её ИНН; упёрлись в 2 100 строк —
 *  режем по годам, год — по месяцам. → (декларации, где упёрлись). */
R.fsa_po_kompanii = async function fsa_po_kompanii(s, inn, imena, sDaty = null, po = null, H = null) {
  H = T(H) ? H : await R._fsa_vhod(s);
  const segodnya = dt.PyDate.today();
  const vse = new Map(), upor = [];
  const okno = (imya, a, b) => {
    const f = o.D([['columnsSearch', [o.D([['name', 'applicantName'], ['search', imya], ['type', 0]])]]]);
    if (a || b) o.pset(f, 'regDate', o.D([['minDate', a || R.FSA_S_GODA + '-01-01'], ['maxDate', b || segodnya.isoformat()]]));
    return R._fsa_poisk(s, H, f);
  };
  const imenaYadra = o.unikalnye(imena.filter((i) => T(i) && R.yadro_imeni(i)).map((i) => R.yadro_imeni(i)));
  for (const imya of imenaYadra) {
    let [items, polno] = await okno(imya, sDaty, po);
    if (polno) {
      items = [];
      const ot = Number(String(sDaty || String(R.FSA_S_GODA)).slice(0, 4)), doG = Number(String(po || segodnya.isoformat()).slice(0, 4));
      for (let god = ot; god <= doG; god++) {
        const [ig, pg] = await okno(imya, god + '-01-01', god + '-12-31');
        if (!pg) { items = items.concat(ig); continue; }
        for (let mes = 1; mes <= 12; mes++) {
          const konec = new dt.PyDate(god + Math.floor(mes / 12), mes % 12 + 1, 1).sub(new dt.PyTimedelta({ days: 1 }));
          const [im, pm] = await okno(imya, god + '-' + String(mes).padStart(2, '0') + '-01', konec.isoformat());
          items = items.concat(im);
          if (pm) upor.push(imya + ', ' + god + '-' + String(mes).padStart(2, '0'));
        }
      }
    }
    for (const x of items) {
      if (o.strPy(ili(G(x, 'applicantInn'), '')) === inn) vse.set(o.kluch(G(x, 'id')), x);
    }
  }
  return [sortedReverse([...vse.values()], (x) => ili(G(x, 'declDate'), '')), upor];
};

R._svod = function _svod(items) {
  const poZayav = o.D([]), poIzgot = o.D([]), imena = o.D([]);
  for (const x of items) {
    const z = pct('%s (ИНН %s)', [R._ochistit(G(x, 'applicantName')), ili(G(x, 'applicantInn'), '—')]);
    o.pset(poZayav, z, g(poZayav, z, 0) + 1);
    const izg = S.strip(re.sub('[«»"“”\']', '', R._ochistit(G(x, 'manufacterName'))), ' .,');
    const klyuch = re.sub(String.raw`[\W_]+`, '', S.lower(izg));  // один изготовитель в разных кавычках и регистре — один
    o.setdefault(imena, klyuch, pct('%s — %s', [izg, ili(G(x, 'productOrig'), '—')]));
    o.pset(poIzgot, imena[klyuch], g(poIzgot, imena[klyuch], 0) + 1);
  }
  const poryadok = (d) => o.sorted(o.items(d), (kv) => -kv[1]);
  return [poryadok(poZayav), poryadok(poIzgot)];
};

R._tablica_deklaraciy = function _tablica_deklaraciy(items) {
  const st = ['| Дата | Номер | Заявитель | Изготовитель | Страна | Товар |', '|---|---|---|---|---|---|'];
  for (const x of items) {
    st.push(pct('| %s | [%s](%s/rds/declaration/view/%s/common) | %s | %s | %s | %s |', [ili(G(x, 'declDate'), '—'),
      ili(G(x, 'number'), G(x, 'id')), R.FSA, G(x, 'id'), srez(R._ochistit(G(x, 'applicantName')), 0, 60),
      srez(R._ochistit(G(x, 'manufacterName')), 0, 50), ili(G(x, 'productOrig'), '—'),
      srez(R._ochistit(G(x, 'productFullName')), 0, 120).replace(/\|/g, '/')]));
  }
  return st;
};

R.fsa_kompanii_v_md = async function fsa_kompanii_v_md(s, inn, imena) {
  const [items, upor] = await R.fsa_po_kompanii(s, inn, imena);
  const poisk = o.unikalnye(imena.map((i) => R.yadro_imeni(i))).filter((y) => y).map((y) => '«' + y + '»').join(', ');
  let st = R._shapka('Декларации ФСА, где заявитель — ИНН ' + inn, 'Росаккредитация, реестр деклараций', R.FSA + '/rds/declaration');
  st = st.concat(['Как искали: ФСА с 26.10.2026 не ищет по ИНН — поиск по названию из ЕГРЮЛ (' + poisk + '), из найденного оставлены '
    + 'только декларации с ИНН ' + inn + '.', '']);
  if (!items.length) {
    return [st.concat(['Деклараций, где заявитель — эта компания, в реестре нет. Если компания ввозит или выпускает '
      + 'товар, его декларирует кто-то другой: производитель, импортёр или партнёр.']),
      'деклараций, где заявитель — компания, нет (поиск по названию ' + poisk + ', отбор по ИНН)'];
  }
  const [, izgot] = R._svod(items);
  st = st.concat(['## Чьё производство', ''], izgot.map((kv) => pct('- %s — %d', kv)), ['', '## Декларации', ''], R._tablica_deklaraciy(items));
  if (upor.length) st.push('', 'Предел реестра (2 100 строк на запрос) не дал снять всё за: ' + upor.join('; ') + '.');
  return [st, pct('%d деклараций (последняя %s); изготовители: %s', [items.length, ili(G(items[0], 'declDate'), '—'),
    izgot.slice(0, 4).map((kv) => pct('%s — %d', kv)).join('; ')])];
};

R._DEKLARACII = new Map();

R.deklaracii = async function deklaracii(slova, let_ = 2) {
  const zapros = S.strip(slova.join(' '));
  const s = R.Set();
  const segodnya = dt.PyDate.today();
  let items, upor;
  try {
    const H = await R._fsa_vhod(s);
    [items, upor] = await R._fsa_poisk(s, H, o.D([
      ['columnsSearch', [o.D([['name', 'productFullName'], ['search', zapros], ['type', 0]])]],
      ['regDate', o.D([['minDate', segodnya.sub(new dt.PyTimedelta({ days: 365 * let_ })).isoformat()], ['maxDate', segodnya.isoformat()]])]]));
  } catch (e) {
    if (!sboySeti(e)) throw e;
    throw new Oshibka(12, 'NETWORK', 'ФСА не ответила: ' + o.strOshibki(e) + ' — повторите позже.');
  }
  R._DEKLARACII.set(JSON.stringify([zapros, let_]), items);  // рынок в том же прогоне берёт их отсюда
  let st = R._shapka('ФСА — декларации соответствия на «' + zapros + '» за ' + let_ + ' года', 'Росаккредитация, реестр деклараций',
    R.FSA + '/rds/declaration');
  const [zayav, izgot] = R._svod(items);
  if (items.length) {
    st = st.concat(['## Кто декларирует (заявитель)', ''], zayav.map((kv) => pct('- %s — %d', kv)),
      ['', '## Чьё производство (изготовитель — страна)', ''], izgot.map((kv) => pct('- %s — %d', kv)),
      ['', '## Декларации', ''], R._tablica_deklaraciy(items));
    if (upor) st.push('', 'Показаны первые 2 100 — предел реестра на запрос; уточните слова о товаре.');
  } else st.push('Деклараций на этот товар за период нет.');
  const fayl = R._zapisat(ospath.join(R._papka('ФСА'), 'декларации — ' + R._imya(zapros, 40) + ' — ' + R._seychas().slice(0, 10) + '.md'), st);
  let korotko = [pct('ФСА, «%s» за %d года: %d деклараций, %d заявителей, %d изготовителей.', [zapros, let_, items.length, zayav.length, izgot.length])];
  if (items.length) {
    const esche = (vse, n) => (vse.length > n ? '; и ещё ' + (vse.length - n) + ' — в файле' : '');
    korotko = korotko.concat(['Чаще всего декларируют: ' + zayav.slice(0, 5).map((kv) => pct('%s — %d', kv)).join('; ') + esche(zayav, 5),
      'Изготовители: ' + izgot.slice(0, 6).map((kv) => pct('%s — %d', kv)).join('; ') + esche(izgot, 6)]);
  }
  return korotko.concat(['', 'Файл: ' + fayl.split(ospath.SEP).join('/')], R._primechanie()).join('\n');
};

// ---------- рынок: кто ввозит товар и как живёт (ФСА → ГИР БО → Федресурс) ----------

R.ZAYAVITELEY = 8;
// в оценку рынка и в метки модели — компании с выручкой от 10 млн ₽
R.VYRUCHKA_RYNKA = 10e6;
R.RX_POSREDNIK = re.compile('СЕРТИФ|ЭКСПЕРТ|СТАНДАРТ|ИСПЫТА|ДЕКЛАРИР|ТЕСТ', re.I);

R._znach = function _znach(ryady, kod, god) {
  const v = g(ili(g(ryady, kod), {}), o.strPy(god));
  return o.jeChislo(v) || typeof v === 'boolean' ? v : null;
};

/** Показатели года по строкам ГИР БО; нет строки — None. Дни — по остатку на конец года: прокси. */
R.metriki_goda = function metriki_goda(ryady, god) {
  const z = (kod) => R._znach(ryady, kod, god);
  const r = z('2110'), c = z('2120');
  let dz = z('1230'), dz1240 = false;
  if (dz === null && z('1240') !== null) { dz = z('1240'); dz1240 = true; }
  const dni = (ostatok, baza) => (ostatok !== null && T(baza) ? pyRound(N(ostatok) / N(baza) * 365) : null);
  const zaymy = [z('1410'), z('1510')].filter((x) => x !== null);
  const pr = z('2400');
  return o.D([['vyruchka', r], ['marzha', T(r) && c !== null ? new PyFloat(pyRound((N(r) - N(c)) / N(r) * 100, 1)) : null],
    ['chistaya', T(r) && pr !== null ? new PyFloat(pyRound(N(pr) / N(r) * 100, 1)) : null],
    ['dni_pokupateley', dni(dz, r)], ['dz_1240', dz1240], ['dni_zapasov', dni(z('1210'), c)], ['dni_postavshchikov', dni(z('1520'), c)],
    ['zaymy', zaymy.length ? o.pySum(zaymy)[0] : null], ['kapital', z('1300')], ['pribyl', pr]]);
};

const nn = (x) => (x === null || x === undefined ? null : N(x));

/** Метка модели и сигналы по правилам — гипотеза с цифрами внутри, не факт. m1 — последний год, m0 — прошлый. */
R.model_i_signaly = function model_i_signaly(m1, m0) {
  const k = (m, kl) => nn(g(m, kl));
  if (k(m1, 'kapital') !== null && k(m1, 'kapital') < 0) {
    return ['капитал отрицательный (' + R._mln(k(m1, 'kapital')) + ' млн ₽): держится на займах или собственнике', []];
  }
  if ((k(m1, 'vyruchka') || 0) < R.VYRUCHKA_RYNKA) return ['выручка меньше 10 млн ₽ — по такому отчёту модель не оцениваем', []];
  const mz = k(m1, 'marzha'), zap = k(m1, 'dni_zapasov');
  let model;
  if (k(m1, 'pribyl') !== null && k(m1, 'pribyl') < 0 && T(m0) && k(m0, 'pribyl') !== null && k(m0, 'pribyl') < 0) model = 'в минус второй год подряд';
  else if (mz !== null && mz < 8) model = 'тонкая валовая маржа (' + R._proc(mz) + ' %, меньше 8)';
  else if (mz !== null && mz >= 15 && zap !== null && zap >= 45) model = 'валовая маржа ' + R._proc(mz) + ' %, товар лежит ' + R._dn(zap) + ' дн.: держит склад';
  else if (mz !== null && mz >= 15) model = 'валовая маржа ' + R._proc(mz) + ' %, склад небольшой (' + R._dn(zap) + ' дн.)';
  else model = 'модель по отчётности не видна';
  const sig = [];
  if (T(m0)) {
    const rost = (a, b) => (a !== null && T(b) ? (a / b - 1) * 100 : null);
    const rv = rost(k(m1, 'vyruchka'), k(m0, 'vyruchka'));
    if (k(m1, 'dni_pokupateley') !== null && k(m0, 'dni_pokupateley') !== null) {
      const d = k(m1, 'dni_pokupateley') - k(m0, 'dni_pokupateley');
      if (d >= 7 && rv !== null && rv < 0) {
        sig.push(pct('продаёт меньше (%+.0f %%), а платят ему дольше (%d → %d дн.)', [rv, k(m0, 'dni_pokupateley'), k(m1, 'dni_pokupateley')]));
      } else if (d >= 7) sig.push(pct('покупатели платят дольше (%d → %d дн.)', [k(m0, 'dni_pokupateley'), k(m1, 'dni_pokupateley')]));
    }
    const rz = rost(k(m1, 'zaymy'), k(m0, 'zaymy'));
    if (rz !== null && rv !== null && rz >= 20 && rz - rv >= 20) sig.push(pct('займы растут быстрее выручки (%+.0f %% против %+.0f %%)', [rz, rv]));
    if (k(m1, 'dni_zapasov') !== null && k(m0, 'dni_zapasov') !== null && k(m1, 'dni_zapasov') - k(m0, 'dni_zapasov') >= 15) {
      sig.push(pct('товар лежит дольше (%d → %d дн.)', [k(m0, 'dni_zapasov'), k(m1, 'dni_zapasov')]));
    }
    if (rv !== null && rv <= -10) sig.push(pct('выручка падает (%+.0f %%)', [rv]));
  }
  if (k(m1, 'dni_postavshchikov') !== null && k(m1, 'dni_pokupateley') !== null && k(m1, 'dni_postavshchikov') > k(m1, 'dni_pokupateley')) {
    sig.push('живёт на отсрочке поставщиков (поставщикам платит за ' + R._dn(k(m1, 'dni_postavshchikov')) + ' дн., покупатели ему — за '
      + R._dn(k(m1, 'dni_pokupateley')) + ')');
  }
  return [model, sig];
};

/** Ввозит или выпускает — по декларациям ФСА. */
R.rol_po_deklaraciyam = function rol_po_deklaraciyam(strany, izgotoviteli, imya) {
  const chuzhie = [...strany].filter((s) => T(s) && !re.search('Росси', s)).sort(o.cmpPy);
  if (chuzhie.length) {
    return 'ввозит (' + chuzhie.map((s) => re.sub('^(Китайская Народная Республика)$', 'Китай', re.sub(String.raw`^Республика\s+`, '', s))).join(', ') + ')';
  }
  const svoe = S.lower(R.yadro_imeni(imya));
  if (svoe && [...izgotoviteli].some((i) => S.lower(R.yadro_imeni(i)) === svoe)) return 'выпускает в России';
  return 'продаёт российский товар';
};

R._mln = (x) => (x === null || x === undefined ? '—' : pct('%.1f', [N(x) / 1e6]).replace('.', ','));
R._proc = (x) => (x === null || x === undefined ? '—' : N(x) < -100 ? '< −100' : pct('%.1f', [N(x)]).replace('.', ','));
R._dn = (x) => (x === null || x === undefined ? '—' : N(x) > 365 ? '> 365' : pct('%d', [N(x)]));
R._mediana = function _mediana(x) {
  const d = [...x].map(N).sort((a, b) => a - b);
  const n = d.length;
  return n % 2 ? d[Math.floor(n / 2)] : (d[n / 2 - 1] + d[n / 2]) / 2;
};

// компания против рынка: показатель, подпись, коротко, что хуже, база денег в днях, куда уходят деньги, ситуация
R.SRAVNENIE = [['marzha', 'Валовая маржа, %', 'валовая маржа', 'ниже', null, '', 'О3'],
  ['chistaya', 'Чистая маржа, %', 'чистая маржа', 'ниже', null, '', null],
  ['dni_pokupateley', 'Срок оплаты покупателями, дней', 'покупатели платят', 'дольше', 'vyruchka', 'дольше ждут у покупателей', 'Д2'],
  ['dni_zapasov', 'Товар лежит, дней', 'товар лежит', 'дольше', 'sebestoimost', 'дольше лежат в товаре', 'Д5'],
  ['dni_postavshchikov', 'Отсрочка поставщиков, дней', 'отсрочка поставщиков', 'короче', 'sebestoimost', 'раньше уходят поставщикам', 'Д1']];
R.RYNKA_MINIMUM = 3;  // меньше трёх компаний — медиана ничего не говорит

/** Компания на фоне рынка по последнему сданному году: (строки раздела сводки, строка короткого ответа). */
R.kompaniya_protiv_rynka = async function kompaniya_protiv_rynka(s, inn, rynokM) {
  let st = ['## Компания против рынка', ''];
  let dannye;
  try {
    await R.sleep(R.PAUZA);
    dannye = await R.girbo_dannye(s, inn);
  } catch (e) {
    if (!sboySeti(e)) throw e;
    return [st.concat(['Сравнения нет: ГИР БО не ответил по компании (ИНН ' + inn + ') — повторите сбор позже.']),
      'сравнения нет: ГИР БО не ответил по компании'];
  }
  let prichina = null, m = null, imya, god, ryady;
  if (!T(dannye)) prichina = 'отчётности компании (ИНН ' + inn + ') в ГИР БО нет — не сдавала или освобождена';
  else if (!dannye[2].length) prichina = 'карточка компании в ГИР БО есть, а сданных годовых отчётов нет';
  else {
    [imya, , , ryady] = dannye;
    const gody = dannye[2];
    god = gody[gody.length - 1];
    m = R.metriki_goda(ryady, god);
    if (m.vyruchka === null) prichina = 'в отчёте компании за ' + o.strPy(god) + ' нет выручки';
    else if (N(m.vyruchka) < R.VYRUCHKA_RYNKA) {
      prichina = pct('выручка компании за %s — %s млн ₽, меньше 10 млн: по такому отчёту дни и доли теряют смысл', [god, R._mln(m.vyruchka)]);
    }
  }
  if (prichina) return [st.concat(['Сравнения нет: ' + prichina + '.']), 'сравнения нет: ' + prichina];
  rynokM = rynokM.filter((x) => (nn(g(x, 'vyruchka')) || 0) >= R.VYRUCHKA_RYNKA);
  const baza = { vyruchka: m.vyruchka, sebestoimost: R._znach(ryady, '2120', god) };
  st = st.concat([pct('%s (ИНН %s), отчёт за %s, выручка %s млн ₽. Рынок — компании из таблицы выше с выручкой от 10 млн ₽ (%d), '
    + 'у каждой свой последний сданный год; дни больше 365 в рынок не идут.', [ili(imya, 'Компания'), inn, god, R._mln(m.vyruchka), rynokM.length]), '',
  '| Показатель | Компания | Рынок, медиана | Разброс | Компаний в расчёте | Вывод |', '|---|---|---|---|---|---|']);
  const huzhe = [];
  let sravneno = 0;
  for (const [kl, podp, kratko, hudoSlovo, bazaKl, kuda, sit] of R.SRAVNENIE) {
    const dni = kl.startsWith('dni');
    const fmt = dni ? R._dn : R._proc;
    const ryad = rynokM.map((x) => nn(g(x, kl))).filter((x) => x !== null && (!dni || x <= 365));
    const ya = nn(m[kl]);
    if (ryad.length < R.RYNKA_MINIMUM) {
      st.push(pct('| %s | %s | мало данных (%d) | — | %d | не сравниваем |', [podp, fmt(ya), ryad.length, ryad.length]));
      continue;
    }
    const med = dni ? pyRound(R._mediana(ryad)) : pyRound(R._mediana(ryad), 1);
    let vyvod;
    if (ya === null) vyvod = 'в отчёте компании этой строки нет';
    else {
      sravneno++;
      const r = dni ? ya - med : pyRound(ya - med, 1);
      if (!r) vyvod = 'как рынок';
      else if (dni) vyvod = pct('%s рынка на %d дн.', [r > 0 ? 'дольше' : 'короче', Math.abs(r)]);
      else vyvod = (r > 0 ? 'выше' : 'ниже') + ' рынка на ' + R._proc(Math.abs(r)) + ' п.п.';
      if (r && vyvod.startsWith(hudoSlovo)) {
        let kak = vyvod;
        vyvod += ' — хуже рынка';
        if (dni && T(baza[bazaKl])) {
          const dengi = N(baza[bazaKl]) / 365 * Math.abs(r);
          vyvod += pct('; оценка: %s млн ₽ %s (%s за год ÷ 365 × %d дн.)', [R._mln(dengi), kuda, bazaKl === 'vyruchka' ? 'выручка' : 'себестоимость', Math.abs(r)]);
          kak += ', оценка ' + R._mln(dengi) + ' млн ₽';
        }
        if (sit && !dni) {  // маржа ниже рынка — ещё не О3: О3 — рост доли себестоимости, его видно по годам
          vyvod += '; сверьте с ситуацией ' + sit + ': растёт ли доля себестоимости';
          kak += ' — сверьте с ' + sit;
        } else if (sit) {
          vyvod += '; ситуация ' + sit;
          kak += ' — ситуация ' + sit;
        }
        huzhe.push(kratko + ': ' + kak);
      }
    }
    st.push(pct('| %s | %s | %s | %s–%s | %d | %s |', [podp, fmt(ya), fmt(med), fmt(Math.min(...ryad)), fmt(Math.max(...ryad)), ryad.length, vyvod]));
  }
  st = st.concat(['', 'Вывод считает программа: последний сданный год компании против медианы рынка. Дни — по остаткам на конец года, '
    + 'деньги — оценка: выручка за год (для товара и поставщиков — себестоимость) ÷ 365 × разница дней. '
    + 'Ситуация — строка из `situacii.md`: признак сверьте с файлами компании.']);
  let korotko;
  if (huzhe.length) korotko = 'хуже рынка — ' + huzhe.join('; ');
  else if (sravneno) korotko = 'хуже рынка нет ни по одному показателю, где рынок посчитан';
  else korotko = 'сравнения нет: у рынка мало компаний с отчётностью (нужно от ' + R.RYNKA_MINIMUM + ')';
  return [st, korotko];
};

/** Кто ввозит товар (заявители деклараций ФСА) и как они живут: бухотчётность ГИР БО за два последних года и
 *  сообщения Федресурса. Метки модели и сигналы считает код по правилам; это прокси. */
R.rynok = async function rynok(slova, let_ = 2, svoyInn = null, n = R.ZAYAVITELEY) {
  const zapros = S.strip(slova.join(' '));
  const s = R.Set();
  let items = R._DEKLARACII.get(JSON.stringify([zapros, let_]));
  if (items === undefined) {
    const segodnya = dt.PyDate.today();
    try {
      const H = await R._fsa_vhod(s);
      [items] = await R._fsa_poisk(s, H, o.D([
        ['columnsSearch', [o.D([['name', 'productFullName'], ['search', zapros], ['type', 0]])]],
        ['regDate', o.D([['minDate', segodnya.sub(new dt.PyTimedelta({ days: 365 * let_ })).isoformat()], ['maxDate', segodnya.isoformat()]])]]));
    } catch (e) {
      if (!sboySeti(e)) throw e;
      throw new Oshibka(12, 'NETWORK', 'ФСА не ответила: ' + o.strOshibki(e) + ' — повторите позже.');
    }
  }
  const zayaviteli = new Map();
  for (const x of items) {
    const inn = re.sub(String.raw`\D`, '', o.strPy(ili(G(x, 'applicantInn'), '')));
    if (!inn || inn === svoyInn) continue;
    if (!zayaviteli.has(inn)) {
      zayaviteli.set(inn, { imya: R._ochistit(G(x, 'applicantName')), n: 0, posl: '', izg: [], strany: [], tovar: '' });
    }
    const z = zayaviteli.get(inn);
    z.n += 1;
    const d = srez(o.strPy(ili(G(x, 'declDate'), '')), 0, 10);
    if (o.cmpPy(d, z.posl) > 0) z.posl = d;
    const izg = R._ochistit(G(x, 'manufacterName'));
    if (!z.izg.includes(izg)) z.izg.push(izg);
    const strana = S.strip(o.strPy(ili(G(x, 'productOrig'), '')));
    if (!z.strany.includes(strana)) z.strany.push(strana);
    z.tovar = z.tovar || R._ochistit(G(x, 'productFullName'));
  }
  for (const z of zayaviteli.values()) {
    z.rol = R.rol_po_deklaraciyam(z.strany, z.izg, z.imya);
    z.izg = o.unikalnye(z.izg.map((i) => srez(R.yadro_imeni(i), 0, 40) || srez(i, 0, 40)));  // не обрубок формы
  }
  const vse = [...zayaviteli.entries()];
  const posredniki = vse.filter(([, z]) => R.RX_POSREDNIK.search(z.imya));
  const ip = vse.filter(([i, z]) => dlina(i) === 12 && !R.RX_POSREDNIK.search(z.imya));
  const kompanii = sortedReverse(vse.filter(([i, z]) => dlina(i) === 10 && !R.RX_POSREDNIK.search(z.imya)), ([, z]) => [z.n, z.posl]).slice(0, n);
  const papka = R._papka('Рынок — ' + R._imya(zapros, 30));
  const stroki = [], fayly = [], dniRynka = [];
  for (const [inn, z] of kompanii) {
    await R.sleep(R.PAUZA);
    let dannye;
    try {
      dannye = await R.girbo_dannye(s, inn);
    } catch (e) {
      if (!sboySeti(e)) throw e;
      dannye = 'сеть';
    }
    let fed = '';
    try {
      await R.sleep(R.PAUZA);
      [, fed] = await R.fedresurs_v_md(s, inn);
    } catch (e) {
      if (!sboySeti(e)) throw e;
      fed = 'Федресурс не ответил';
    }
    if (!Array.isArray(dannye)) {
      stroki.push([z, inn, null, null, dannye === 'сеть' ? 'ГИР БО не ответил' : 'отчётности в ГИР БО нет', [], fed, null]);
      continue;
    }
    const [imya, kart, gody, ryady] = dannye;
    z.imya = imya || z.imya;  // краткое имя ГИР БО («ООО "…"»), а не полная форма из декларации
    const g1 = gody.length ? gody[gody.length - 1] : null;
    const g0 = gody.length > 1 ? gody[gody.length - 2] : null;
    const m1 = g1 !== null ? R.metriki_goda(ryady, g1) : null;
    const m0 = g0 !== null ? R.metriki_goda(ryady, g0) : null;
    const [model, sig] = m1 ? R.model_i_signaly(m1, m0) : ['годовой отчётности нет', []];
    if (m1 && m1.dni_pokupateley !== null && (nn(m1.vyruchka) || 0) >= R.VYRUCHKA_RYNKA && m1.dni_pokupateley <= 365) {
      dniRynka.push(m1.dni_pokupateley);
    }
    let st = R._shapka(pct('%s (ИНН %s) — бухотчётность и Федресурс', [imya || z.imya, inn]), 'ФНС, ГИР БО', kart);
    const izgS = [...z.izg].sort(o.cmpPy);
    st = st.concat([pct('По декларациям: **%s**. Деклараций на «%s» за %d года: %d, последняя %s; изготовители: %s; товар в '
      + 'декларации: «%s».', [z.rol, zapros, let_, z.n, z.posl, izgS.join('; '), srez(z.tovar, 0, 120)]), '',
    '**Модель (по правилам программы, гипотеза):** ' + model + '.']);
    const gg = [g0, g1].filter((x) => x !== null && T(x));
    st = st.concat([sig.length ? '**Сигналы (гипотеза):** ' + sig.join('; ') + '.' : '**Сигналы:** нет.', '',
      '| Показатель | ' + join(' | ', gg) + ' |', '|---|' + '---|'.repeat(gg.length)]);
    for (const [kl, podp, fmt] of [['vyruchka', 'Выручка, млн ₽', R._mln], ['marzha', 'Валовая маржа, %', R._proc],
      ['chistaya', 'Чистая маржа, %', R._proc], ['dni_pokupateley', 'Срок оплаты покупателями, дней', R._dn],
      ['dni_zapasov', 'Товар лежит, дней', R._dn], ['dni_postavshchikov', 'Отсрочка поставщиков, дней', R._dn],
      ['zaymy', 'Займы, млн ₽', R._mln], ['kapital', 'Капитал, млн ₽', R._mln], ['pribyl', 'Чистая прибыль, млн ₽', R._mln]]) {
      st.push('| ' + podp + ' | ' + [m0, m1].filter((m) => T(m)).map((m) => fmt(m[kl])).join(' | ') + ' |');
    }
    const posl2 = gody.slice(-2);
    st = st.concat(['', 'Строки отчёта, рубли:', '', '| Строка | ' + join(' | ', posl2) + ' |', '|---|' + '---|'.repeat(posl2.length)]);
    for (const [kod, nazv] of R.STROKI_BO) {
      if (o.own(ryady, kod)) {
        st.push(pct('| %s (%s) | %s |', [nazv, kod, posl2.map((g_) => (o.own(ryady[kod], o.strPy(g_)) ? R._rub(ryady[kod][o.strPy(g_)]) : '—')).join(' | ')]));
      }
    }
    if ([m0, m1].some((m) => T(m) && m.dz_1240)) {
      st.push('', 'Дебиторская задолженность за год без строки 1230 взята из строки 1240 «финансовые и другие оборотные активы» — '
        + 'так её показывает упрощённая отчётность.');
    }
    st.push('', 'Дни — по остаткам на конец года к выручке или себестоимости года: оценка, а не средний срок. '
      + 'Компания продаёт не только этот товар. Федресурс: ' + fed + ' — https://fedresurs.ru/search/entity?code=' + inn);
    fayly.push(R._zapisat(ospath.join(papka, inn + ' ' + R._imya(imya || z.imya, 35) + '.md'), st));
    stroki.push([z, inn, m0, m1, model, sig, fed, kart]);
  }
  let sv = R._shapka('Рынок «' + zapros + '» — кто ввозит и выпускает и как живёт', 'Росаккредитация (декларации), ФНС ГИР БО '
    + '(бухотчётность), Федресурс', R.FSA + '/rds/declaration; ' + R.BO + '; https://fedresurs.ru');
  sv = sv.concat(['| Компания (ИНН) | По декларациям | Товар в декларации | Деклараций | Выручка, млн ₽ | Валовая маржа, % | '
    + 'Чистая маржа, % | Оплата покупателями, дн. | Товар лежит, дн. | Займы, млн ₽ | Модель (гипотеза) | Сигналы (гипотеза) | '
    + 'Федресурс |', '|---|---|---|---|---|---|---|---|---|---|---|---|---|']);
  const pole = (m, kl) => (T(m) ? m[kl] : m);
  for (const [z, inn, m0, m1, model, sig, fed] of stroki) {
    const v = T(m0) && T(m1) ? R._mln(m0.vyruchka) + ' → ' + R._mln(m1.vyruchka) : T(m1) ? R._mln(m1.vyruchka) : '—';
    sv.push(pct('| %s (%s) | %s | %s | %d | %s | %s | %s | %s | %s | %s | %s | %s | %s |', [srez(z.imya, 0, 45), inn, z.rol,
      srez(z.tovar, 0, 50).replace(/\|/g, '/'), z.n, v, R._proc(pole(m1, 'marzha')), R._proc(pole(m1, 'chistaya')),
      T(m0) && T(m1) ? R._dn(m0.dni_pokupateley) + ' → ' + R._dn(m1.dni_pokupateley) : R._dn(pole(m1, 'dni_pokupateley')),
      R._dn(pole(m1, 'dni_zapasov')), R._mln(pole(m1, 'zaymy')), model, sig.join('; ') || '—', fed || '—']));
  }
  if (posredniki.length || ip.length) {
    sv.push('', 'Не в таблице: посредники по сертификации — ' + (posredniki.map(([i, z]) => srez(R.yadro_imeni(z.imya), 0, 40) + ' (' + i + ')').join('; ') || '—')
      + '; предприниматели (бухотчётность не сдают) — ' + (ip.map(([i, z]) => srez(z.imya, 0, 40) + ' (' + i + ')').join('; ') || '—') + '.');
  }
  let protiv = null;
  if (svoyInn) {
    let razdel;
    [razdel, protiv] = await R.kompaniya_protiv_rynka(s, svoyInn, stroki.map((x) => x[3]).filter((x) => T(x)));
    sv = sv.concat([''], razdel);
  }
  if (dniRynka.length) {
    const d = dniRynka.map(N).sort((a, b) => a - b);
    const med = pyRound(R._mediana(d));
    sv.push('', '## Что это значит для компании', '',
      pct('- Покупатели платят этим компаниям (с выручкой от 10 млн ₽, %d из таблицы) за %d–%d дней, в середине — '
        + '%d. Чтобы продавать тем же покупателям, придётся давать похожую отсрочку: деньги в отсрочке = выручка в '
        + 'день × дни. Дни — по остаткам на конец года: оценка, не договорный срок.', [d.length, d[0], d[d.length - 1], med]),
      '- Сравните со сроком оплаты в своих договорах и в документах закупок: короче рыночного — это канал, где '
      + 'деньги возвращаются быстрее.');
  }
  sv.push('', 'Факты — строки бухотчётности и декларации. Модель и сигналы — гипотезы по правилам программы, числа — внутри '
    + 'них. Маржа валовая — выручка минус себестоимость; чистая — прибыль к выручке. «Ввозит» или «выпускает» — '
    + 'по стране происхождения в декларациях. Компании продают не только этот товар, данные годовые, дни — по '
    + 'остаткам на конец года.');
  const fayl = R._zapisat(ospath.join(papka, 'сводка рынка — ' + R._seychas().slice(0, 10) + '.md'), sv);
  let korotko = [pct('Рынок «%s»: с бухотчётностью — %d, заявителей деклараций — %d. Метки ниже — гипотезы по правилам программы, '
    + 'не факты: человеку — со словом «гипотеза» и числами.', [zapros, stroki.filter((x) => T(x[3])).length, zayaviteli.size])];
  // «гипотеза» — только у метки по правилам; «отчёта нет», «выручка меньше 10 млн» — не метка, а факт об отчёте
  const metka = (m1, model) => m1 !== null && !model.startsWith('выручка меньше');
  korotko = korotko.concat(stroki.map(([z, inn, , m1, model, sig]) => '- ' + srez(z.imya, 0, 40) + ' (' + inn + '), ' + z.rol + ': '
    + (metka(m1, model) ? 'гипотеза — ' : '') + model + (sig.length ? '; ' + sig.join('; ') : '')));
  if (dniRynka.length) {
    korotko.push(pct('Покупатели платят им (компаниям с выручкой от 10 млн ₽) за %d–%d дней.', [Math.min(...dniRynka.map(N)), Math.max(...dniRynka.map(N))]));
  }
  if (protiv) korotko.push('Компания против рынка (раздел в сводке): ' + protiv + '.');
  return korotko.concat(['', 'Сводка: ' + fayl.split(ospath.SEP).join('/'), 'Карточки компаний: ' + papka.split(ospath.SEP).join('/')],
    R._primechanie()).join('\n');
};

// ---------- всё разом (правило П9: цепочку собирает код, а не модель) ----------

/** Компания и её рынок одним вызовом. Упал один источник — остальные идут; капча ФНС останавливает всё. */
R.sobrat = async function sobrat(inn, slova, zakupok = 2) {
  const chasti = [], nomera = [];
  for (const [zag, fn] of [['Компания', () => R.kompaniya(inn)], ['Закупки по товару', () => R._zakupki_i_nomera(slova, nomera)]]) {
    try {
      chasti.push([zag, await fn()]);
    } catch (e) {
      if (e instanceof Oshibka) {
        if (e.slovo === 'CAPTCHA' || (e.kod === 10 && zag === 'Компания')) throw e;
        chasti.push([zag, 'не получилось: ' + e.tekst]);
      } else if (sboySeti(e)) chasti.push([zag, 'не получилось: источник не ответил (' + o.imyaOshibki(e) + ')']);
      else throw e;
    }
  }
  for (const nomer of nomera.slice(0, zakupok)) {
    try {
      chasti.push(['Закупка ' + nomer, await R.zakupka(nomer)]);
    } catch (e) {
      if (e instanceof Oshibka) chasti.push(['Закупка ' + nomer, 'не получилось: ' + e.tekst]);
      else if (sboySeti(e)) chasti.push(['Закупка ' + nomer, 'не получилось: ЕИС не ответила (' + o.imyaOshibki(e) + ')']);
      else throw e;
    }
  }
  try {
    chasti.push(['Рынок товара (ФСА)', await R.deklaracii(slova)]);
  } catch (e) {
    if (e instanceof Oshibka) chasti.push(['Рынок товара (ФСА)', 'не получилось: ' + e.tekst]);
    else if (sboySeti(e)) chasti.push(['Рынок товара (ФСА)', 'не получилось: ФСА не ответила (' + o.imyaOshibki(e) + ')']);
    else throw e;
  }
  const zag = 'Кто ввозит и выпускает товар и как живёт (ГИР БО, Федресурс)';
  try {
    chasti.push([zag, await R.rynok(slova, 2, re.sub(String.raw`\D`, '', o.strPy(inn)))]);
  } catch (e) {
    if (e instanceof Oshibka) chasti.push([zag, 'не получилось: ' + e.tekst]);
    else if (sboySeti(e)) chasti.push([zag, 'не получилось: источник не ответил (' + o.imyaOshibki(e) + ')']);
    else throw e;
  }
  let st = ['# Сводка из открытых источников — ИНН ' + inn + ', товар «' + slova.join(' ') + '»', '',
    'Собрано: ' + R._seychas() + '. Всё ниже — из открытых госреестров (ФНС, ГИР БО, Федресурс, ЕИС, ФСА); у каждого файла — адрес '
    + 'и время. Своих данных у навыка нет.', ''];
  for (const [z, tekst] of chasti) st = st.concat(['## ' + z, '', tekst, '']);
  const fayl = R._zapisat(ospath.join(R._papka(), 'сводка — ' + re.sub(String.raw`\D`, '', o.strPy(inn)) + ' — ' + R._seychas().slice(0, 10) + '.md'), st);
  return st.slice(2).concat(['Сводка: ' + fayl.split(ospath.SEP).join('/')]).join('\n');
};

R._zakupki_i_nomera = async function _zakupki_i_nomera(slova, nomera) {
  const tekst = await R.zakupki(slova);
  // свежие закупки 223-ФЗ, кроме отменённых — в порядке выдачи (свежие сверху)
  for (const m of re.finditer(String.raw`^- (\d{11}) · .*· ([^·\n]+)$`, tekst, re.M)) {
    if (!S.lower(m.group(2)).includes('отмен')) nomera.push(m.group(1));
  }
  return tekst;
};

