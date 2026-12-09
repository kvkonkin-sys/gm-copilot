# -*- coding: utf-8 -*-
"""Открытые госреестры для Fin-Bro: что про компанию и её рынок видно снаружи — по просьбе человека.

    company <ИНН>        ФНС «Прозрачный бизнес» (ЕГРЮЛ: статус, адрес и отметки о недостоверности, руководитель,
                           учредители, реестр МСП, налоговый режим, другие организации по адресу), ГИР БО
                           (бухотчётность), Федресурс (сообщения: лизинг, залоги, недостоверность), ФСА (декларации,
                           где заявитель — компания: по названию из ЕГРЮЛ с отбором по ИНН — по ИНН ФСА не ищет)
    tenders <слова>        ЕИС: закупки по словам (44-ФЗ и 223-ФЗ) — номер, заказчик, начальная цена, статус, даты
    tender <номер>        ЕИС: закупка 223-ФЗ целиком — извещение, документы (и их текст), протоколы
                           и заготовка расчёта .fin-bro/vhod/tender-<номер>.json: факты документов и выписки
                           вписаны с источником, пусто (null) — только то, что знает человек
    declarations <слова>     ФСА: декларации соответствия на товар за два года — заявитель, изготовитель, страна
    market <слова>          кто ввозит товар (заявители ФСА) и как живёт: бухотчётность ГИР БО за два года —
                           маржа, дни оплаты покупателей, запасы, займы; Федресурс; модель и сигналы по правилам
    collect <ИНН> <товар>   всё разом: компания (с её декларациями ФСА), закупки по товару и свежие из них целиком,
                           рынок товара по декларациям — одна сводка (правило: цепочку собирает код, а не модель)

Всё ложится в папку «Открытые источники» рабочей папки: у каждого файла первой строкой — откуда взято (адрес)
и когда. Своих данных у модуля нет. Логика — та же, что у сборщиков по одному ИНН (ФНС, ГИР БО, Федресурс,
ЕИС, ФСА), перенесена сюда без зависимостей: навык работает на машине клиента.

Капча ФНС: после нескольких запросов подряд «Прозрачный бизнес» просит цифры с картинки. Модуль ждёт и пробует
ещё раз; не прошло — говорит человеку. Капчу не обходит.
"""
import datetime
import html as _html
import http.cookiejar
import io
import json
import os
import re
import ssl
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile

_ZDES = os.path.dirname(os.path.abspath(__file__))
if _ZDES not in sys.path:
    sys.path.insert(0, _ZDES)
import razbor as Z  # noqa: E402  числа и книги — общий разбор набора (xlsx с защитой от «бомб»)

PAPKA = 'Открытые источники'
UA = ('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 '
      'Safari/537.36')
GOS = ('pb.nalog.ru', 'egrul.nalog.ru', 'bo.nalog.gov.ru', 'fedresurs.ru', 'zakupki.gov.ru', 'pub.fsa.gov.ru')
FSA_ANONIM = {'username': 'anonymous', 'password': 'hrgesf7HDR67Bd'}  # учётка самой публичной страницы ФСА
MSP = {'1': 'микропредприятие', '2': 'малое предприятие', '3': 'среднее предприятие'}
REZHIMY = {'usn': 'упрощённая система (УСН)', 'ausn': 'автоматизированная УСН', 'eshn': 'ЕСХН', 'envd': 'ЕНВД',
           'spr': 'соглашение о разделе продукции'}
STROKI_BO = (('2110', 'Выручка'), ('2120', 'Себестоимость продаж'), ('2100', 'Валовая прибыль'),
             ('2210', 'Коммерческие расходы'), ('2400', 'Чистая прибыль (убыток)'), ('1600', 'Активы (баланс)'),
             ('1210', 'Запасы'), ('1230', 'Дебиторская задолженность'),
             ('1240', 'Финансовые и другие оборотные активы'), ('1250', 'Денежные средства'),
             ('1300', 'Капитал'), ('1410', 'Долгосрочные заёмные средства'), ('1510', 'Краткосрочные заёмные средства'),
             ('1520', 'Кредиторская задолженность'))
PAUZA = 0.6
NEPROVERENO = set()  # госсайты, у которых среда не проверила сертификат (на macOS у python бывает без корней РФ)


class Oshibka(Exception):
    """Источник не дался: (код, слово, текст) — как у Otkaz в finbro."""
    def __init__(self, kod, slovo, tekst):
        super().__init__(tekst)
        self.kod, self.slovo, self.tekst = kod, slovo, tekst


class Kapcha(Exception):
    pass


# ---------- сеть ----------

def _opener(proverka=True):
    ctx = ssl.create_default_context() if proverka else ssl._create_unverified_context()  # noqa: S323
    return urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()),
                                       urllib.request.HTTPSHandler(context=ctx))


class Set:
    """Сессия к госсайтам: cookies, браузерные заголовки; сертификат не проверился — повтор без проверки, только
    для адресов из GOS и только на чтение, с пометкой в ответе."""

    def __init__(self):
        self.op = _opener()
        self.op_bez = None

    def __call__(self, url, data=None, headers=None, method=None, timeout=60):
        host = urllib.parse.urlsplit(url).hostname or ''
        if host not in GOS:
            raise Oshibka(11, 'USAGE', 'адрес не из списка госреестров: %s' % url)
        h = {'User-Agent': UA, 'Accept-Language': 'ru-RU,ru;q=0.9'}
        h.update(headers or {})
        if isinstance(data, dict):
            data = urllib.parse.urlencode(data).encode()
        req = urllib.request.Request(url, data=data, headers=h, method=method)
        try:
            op = self.op_bez if host in NEPROVERENO and self.op_bez else self.op
            with op.open(req, timeout=timeout) as o:
                return o.status, o.headers, o.read()
        except urllib.error.URLError as e:
            if isinstance(getattr(e, 'reason', None), ssl.SSLCertVerificationError):
                NEPROVERENO.add(host)
                self.op_bez = self.op_bez or _opener(False)
                with self.op_bez.open(req, timeout=timeout) as o:
                    return o.status, o.headers, o.read()
            raise

    def json(self, url, **kw):
        _, _, b = self(url, **kw)
        return json.loads(b.decode('utf-8'))


def _seychas():
    return datetime.datetime.now().astimezone().strftime('%Y-%m-%d %H:%M')


def _shapka(zag, otkuda, adres):
    return ['# %s' % zag, '', 'Взято: %s — %s · %s. Открытый госреестр, без входа: ссылку можно открыть самому.'
            % (otkuda, adres, _seychas()), '']


def _imya(s, n=60):
    s = re.sub(r'[\\/:*?"<>|\r\n\t]+', ' ', str(s)).strip().strip('.')
    s = re.sub(r'\s+', ' ', s)
    return (s[:n].rstrip() or 'файл')


def _papka(*chasti):
    p = os.path.join(PAPKA, *[_imya(c, 40) for c in chasti])
    os.makedirs(p, exist_ok=True)
    return p


# Windows: путь файла — до 260 знаков; рабочая папка бывает до 150 (предел установщика), и длинное имя документа
# закупки вылезало за предел — FileNotFoundError ронял всю закупку. Имена — короче, а если путь
# всё равно длинный, запись идёт длинным путём Windows.
IMYA_DOKUMENTA = 45


def _dlya_zapisi(put):
    a = os.path.abspath(put)
    if os.name == 'nt' and len(a) >= 250 and not a.startswith('\\\\?\\'):
        return '\\\\?\\' + a
    return put


def _zapisat(put, stroki):
    with open(_dlya_zapisi(put), 'w', encoding='utf-8', newline='\n') as f:
        f.write('\n'.join(stroki).rstrip() + '\n')
    return put


def _rub(x):
    return '{:,.0f}'.format(x).replace(',', ' ') + ' ₽'


# ---------- текст из документов (без зависимостей) ----------

def html_v_tekst(t):
    t = re.sub(r'(?is)<(script|style|noscript)\b.*?</\1>', ' ', t)
    t = re.sub(r'(?i)<br\s*/?>|</(p|div|tr|li|h\d|table|section|caption)>', '\n', t)
    t = re.sub(r'(?i)</t[dh]>', ' | ', t)
    t = _html.unescape(re.sub(r'<[^>]+>', ' ', t))
    stroki = [re.sub(r'[ \t ]+', ' ', s).strip(' |') for s in t.split('\n')]
    out = []
    for s in stroki:
        if s or (out and out[-1]):
            out.append(s)
    return '\n'.join(out).strip()


def _xml_tekst(x):
    return _html.unescape(re.sub(r'<[^>]+>', '', x))


def docx_v_tekst(b):
    with zipfile.ZipFile(io.BytesIO(b)) as z:
        x = z.read('word/document.xml').decode('utf-8', 'replace')
    x = re.sub(r'<w:tab/>', '\t', x)
    x = re.sub(r'</w:p>', '\n', x)
    x = re.sub(r'</w:tc>', ' | ', x)
    return re.sub(r'\n{3,}', '\n\n', _xml_tekst(x)).strip()


def xlsx_v_tekst(b):
    """Книга из ЕИС → текст: «## Лист N», строки ячеек через « | ». Читает общий разбор набора (с пределом размера
    и без DTD)."""
    out = []
    for n, (_, stroki) in enumerate(Z.chitat_knigu(b), 1):
        out.append('## Лист %d' % n)
        for yach in stroki:
            if any(c.strip() for c in yach):
                out.append(' | '.join(c.strip() for c in yach))
    return '\n'.join(out)


def tekst_fayla(imya, b):
    """Текст docx/xlsx/html; None — формат без извлечения (PDF, картинка): человек открывает файл сам."""
    i = imya.lower()
    try:
        if i.endswith('.docx'):
            return docx_v_tekst(b)
        if i.endswith(('.xlsx', '.xlsm')):
            return xlsx_v_tekst(b)
        if i.endswith(('.html', '.htm')):
            return html_v_tekst(b.decode('utf-8', 'replace'))
        if i.endswith('.txt'):
            return b.decode('utf-8', 'replace')
    except (zipfile.BadZipFile, KeyError, ValueError):   # Z.Otkaz — ValueError: книга не читается
        return None
    return None


# ---------- ФНС «Прозрачный бизнес» ----------

PB = 'https://pb.nalog.ru/'
PB_H = {'Accept': 'application/json, text/javascript, */*', 'X-Requested-With': 'XMLHttpRequest', 'Referer': PB}


def _pb_post(s, put, dannye):
    try:
        _, _, b = s(PB + put, data=dannye, headers=PB_H)
    except urllib.error.HTTPError as e:
        telo = e.read().decode('utf-8', 'replace')
        if e.code == 400 and 'aptcha' in telo:
            raise Kapcha()
        raise
    d = json.loads(b.decode('utf-8'))
    if isinstance(d, dict) and d.get('captchaRequired'):
        raise Kapcha()
    return d


def _pb_otvet(s, put, dannye, popytok=8):
    for _ in range(popytok):
        time.sleep(1.2)
        d = _pb_post(s, put, dannye)
        if isinstance(d, dict) and (d.get('ul') or d.get('ip') or d.get('vyp') or d.get('upr')):
            return d
    return d


def pb_kartochka(s, inn, zhdat=40):
    """→ (карточка vyp + служебное, адрес страницы компании). Капча — одно ожидание и повтор."""
    for popytka in (1, 2):
        try:
            try:
                s(PB + 'index.html', headers={'Accept': 'text/html'})
            except urllib.error.URLError:
                pass
            a = _pb_post(s, 'search-proc.json', {'mode': 'search-all', 'queryAll': inn, 'page': '1', 'pageSize': '10'})
            b = _pb_otvet(s, 'search-proc.json', {'id': a.get('id'), 'method': 'get-response'})
            stroki = ((b.get('ul') or {}).get('data') or []) + ((b.get('ip') or {}).get('data') or [])
            nashi = [r for r in stroki if str(r.get('inn')) == inn]
            if not nashi:
                return None, None
            tok = nashi[0]['token']
            c = _pb_post(s, 'company-proc.json', {'token': tok, 'method': 'get-request'})
            d = _pb_otvet(s, 'company-proc.json', {'token': tok, 'id': c.get('id'), 'method': 'get-response'})
            return d, PB + 'company.html?token=' + tok
        except Kapcha:
            if popytka == 2:
                raise Oshibka(12, 'CAPTCHA', 'ФНС просит ввести цифры с картинки («Прозрачный бизнес» так защищается от '
                                            'частых запросов). Откройте https://pb.nalog.ru, найдите компанию по ИНН '
                                            'вручную и введите цифры — потом повторите команду. Капчу навык не обходит.')
            time.sleep(zhdat)


def pb_v_md(d, adres):
    v = d.get('vyp') or {}
    inn = str(v.get('ИНН') or v.get('inn') or '')
    korotko = v.get('НаимЮЛСокр') or v.get('НаимЮЛПолн') or inn
    s = _shapka('Выписка ЕГРЮЛ — %s (ИНН %s)' % (korotko, inn), 'ФНС, «Прозрачный бизнес»', adres)
    glavnoe = []
    for nedost in v.get('СвНедАдресЮЛ') or []:
        glavnoe.append('**Адрес: %s** — запись в ЕГРЮЛ %s.' % (nedost.get('ТекстНедАдресЮЛ', 'сведения недостоверны'),
                                                             nedost.get('ДатаЗаписи', '—')))
    if str(v.get('masrukinvalid', '0')).startswith('1'):
        glavnoe.append('**Руководитель: сведения недостоверны.**')
    if str(v.get('masuchrinvalid', '0')).startswith('1'):
        glavnoe.append('**Учредитель: сведения недостоверны.**')
    if str(v.get('invalid', '0')).startswith('1') and not glavnoe:
        glavnoe.append('**В ЕГРЮЛ есть отметка о недостоверности сведений.**')
    glavnoe.append('Статус: %s.' % (v.get('sulst_name_ex') or ('ликвидирована' if d.get('liquidated') else '—')))
    kat = MSP.get(str(v.get('rsmpcategory', '')).split('.')[0])
    if kat:
        glavnoe.append('Реестр МСП: %s, в реестре с %s (%s).' % (kat, str(v.get('rsmpdate', '—'))[:10],
                                                                 v.get('rsmppdf') or 'https://rmsp.nalog.ru'))
    else:
        glavnoe.append('Реестр МСП: не найдена.')
    rezh = [n for k, n in REZHIMY.items() if str(v.get(k, '0')).startswith('1')]
    glavnoe.append('Налоговый режим: %s.' % (', '.join(rezh) if rezh else
                                             'специальных режимов в данных ФНС нет — значит, общий режим, '
                                             'плательщик НДС (вывод из отсутствия спецрежима)'))
    if 'sschr' in v:
        glavnoe.append('Среднесписочная численность за %s: %s.' % (str(v.get('sschr_yearcode', '—')).split('.')[0],
                                                                 str(v.get('sschr')).split('.')[0]))
    if all(str(f.get('empty', '')).startswith('1') for f in d.get('form1') or [{}]):
        glavnoe.append('Бухотчётности в данных ФНС нет.')
    sosedi = d.get('masaddress') or []
    if sosedi:
        glavnoe.append('По этому адресу в ЕГРЮЛ ещё %d организаций (%s%s) — признак адреса массовой регистрации.'
                       % (len(sosedi), '; '.join(x.get('massnamec') or x.get('massnamep') or '' for x in sosedi[:3]),
                          ' и др.' if len(sosedi) > 3 else ''))
    s += ['## Главное', ''] + ['- ' + g for g in glavnoe] + ['', '## Реквизиты', '']
    for k, n in (('НаимЮЛПолн', 'Полное наименование'), ('ИНН', 'ИНН'), ('КПП', 'КПП'), ('ОГРН', 'ОГРН'),
                 ('ДатаОГРН', 'Дата регистрации'), ('АдресРФ', 'Адрес'), ('КодОКВЭД', 'ОКВЭД основной'),
                 ('НаимОКВЭД', 'Вид деятельности'), ('СумКап', 'Уставный капитал, ₽'), ('НаимРО', 'Регистрирующий орган'),
                 ('ДатаВып', 'Сведения на дату')):
        if v.get(k) not in (None, ''):
            s.append('- %s: %s' % (n, v[k]))
    for r in v.get('masruk') or []:
        s.append('- Руководитель: %s — %s' % (r.get('name', '—'), (r.get('position') or '').lower()))
    for u in v.get('masuchr') or []:
        s.append('- Учредитель: %s' % u.get('name', '—'))
    s += ['', 'Проверить самому: %s; выписка PDF — https://egrul.nalog.ru (поиск по ИНН).' % adres]
    return s, glavnoe


# ---------- ГИР БО ----------

BO = 'https://bo.nalog.gov.ru'


def girbo_dannye(s, inn):
    """Бухотчётность ГИР БО по ИНН: (краткое имя, адрес карточки, [годы], {код строки: {год: рубли}}) или None —
    компании в ГИР БО нет. Строки — все, что отдаёт ГИР БО (баланс и отчёт о финансовых результатах)."""
    adres = BO + '/advanced-search/organizations/search?' + urllib.parse.urlencode({'query': inn, 'page': 0})
    d = s.json(adres, headers={'Accept': 'application/json'})
    chisto = lambda x: re.sub('<[^>]+>', '', str(x or ''))  # noqa: E731
    org = [c for c in d.get('content') or [] if chisto(c.get('inn')) == inn]
    if not org:
        return None
    ident = org[0].get('id')
    kart = BO + '/organizations-card/%s' % ident
    komplekty = s.json(BO + '/nbo/organizations/%s/bfo/' % ident, headers={'Accept': 'application/json'})
    gody, ryady = [], {}
    for k in komplekty or []:
        god = k.get('period')
        if not re.fullmatch(r'\d{4}', str(god or '')):
            continue
        gody.append(god)
        for pr in k.get('typeCorrections') or []:
            c = pr.get('correction') or {}
            for forma in ('balance', 'financialResult'):
                for kl, zn in (c.get(forma) or {}).items():
                    m = re.fullmatch(r'current(\d{4})', kl)
                    if m and zn is not None:
                        ryady.setdefault(m.group(1), {})[god] = zn * 1000.0
    return chisto(org[0].get('shortName')), kart, sorted(set(gody)), ryady


def girbo_v_md(s, inn):
    dannye = girbo_dannye(s, inn)
    if not dannye:
        st = _shapka('Бухотчётность ГИР БО — ИНН %s' % inn, 'ФНС, ГИР БО', BO + '/search?query=' + inn)
        return st + ['Отчётности в ГИР БО нет: компания её ещё не сдавала (первый отчётный год сдаётся до 31 марта '
                     'следующего года) или освобождена.'], 'отчётности в ГИР БО нет'
    imya, kart, gody, ryady = dannye
    st = _shapka('Бухотчётность ГИР БО — %s (ИНН %s)' % (imya, inn), 'ФНС, ГИР БО', kart)
    if not gody:
        return st + ['Карточка есть, сданных годовых комплектов нет.'], 'годовой отчётности в ГИР БО нет'
    st += ['| Строка | ' + ' | '.join(gody) + ' |', '|---|' + '---|' * len(gody)]
    for kod, imya in STROKI_BO:
        if kod in ryady:
            st.append('| %s (%s) | %s |' % (imya, kod, ' | '.join(_rub(ryady[kod][g]) if g in ryady[kod] else '—'
                                                               for g in gody)))
    st += ['', 'Единицы: ГИР БО отдаёт тысячи рублей, здесь — рубли.']
    return st, 'отчётность в ГИР БО за %s' % ', '.join(gody)


# ---------- Федресурс ----------

FED = 'https://fedresurs.ru/backend'
FED_H = {'Accept': 'application/json, text/plain, */*', 'Referer': 'https://fedresurs.ru/'}


def fedresurs_v_md(s, inn):
    d = s.json(FED + '/companies?limit=15&offset=0&searchString=' + inn, headers=FED_H)
    kart = [x for x in d.get('pageData') or [] if str(x.get('inn')) == inn]
    adres = 'https://fedresurs.ru/search/entity?code=' + inn
    st = _shapka('Федресурс — ИНН %s' % inn, 'Единый федеральный реестр сведений о фактах деятельности (Федресурс)',
                 adres)
    if not kart:
        return st + ['Компании в Федресурсе нет.'], 'в Федресурсе не найдена'
    soobshcheniya = []
    for k in kart:
        time.sleep(PAUZA)
        l = s.json(FED + '/companies/%s/publications?limit=50&offset=0&searchSfactsMessage=true' % k['guid'],
                   headers=FED_H)
        soobshcheniya += l.get('pageData') or []
    if not soobshcheniya:
        return st + ['Сообщений о компании нет: лизинга, залогов, банкротства и других фактов не публиковалось.'], \
            'в Федресурсе сообщений нет'
    st += ['| Дата | Сообщение | Кто опубликовал | Номер |', '|---|---|---|---|']
    for m in soobshcheniya:
        st.append('| %s | %s%s | %s | %s |' % ((m.get('datePublish') or '')[:10], m.get('type') or m.get('typeName') or '—',
                                              ' (аннулировано)' if m.get('isAnnulled') else '',
                                              (m.get('publisher') or {}).get('name', '—'), m.get('number', '—')))
    tipy = sorted({m.get('type') or m.get('typeName') or '—' for m in soobshcheniya})
    return st, 'в Федресурсе %d сообщ.: %s' % (len(soobshcheniya), '; '.join(tipy))


def kompaniya(inn):
    inn = re.sub(r'\D', '', str(inn))
    if len(inn) not in (10, 12):
        raise Oshibka(10, 'INPUT', 'ИНН — 10 цифр у организации или 12 у предпринимателя: %r' % inn)
    s = Set()
    try:
        d, adres = pb_kartochka(s, inn)
    except (urllib.error.URLError, OSError, ValueError) as e:
        raise Oshibka(12, 'NETWORK', 'ФНС «Прозрачный бизнес» не ответил: %s. Сеть до госсайтов закрыта (корпоративная '
                                 'сеть?) или сайт недоступен — повторите позже.' % e)
    if not d:
        raise Oshibka(10, 'NOTFOUND', 'В ЕГРЮЛ по ИНН %s ничего не найдено — проверьте цифры.' % inn)
    md, glavnoe = pb_v_md(d, adres)
    imya = (d.get('vyp') or {}).get('НаимЮЛСокр') or inn
    papka = _papka('%s %s' % (inn, imya))
    fayly = [_zapisat(os.path.join(papka, 'выписка ЕГРЮЛ — %s.md' % inn), md)]
    stop = stop_spisok_iz_vypiski(d.get('vyp') or {}, inn)
    itog = ['**%s, ИНН %s** — что видно в открытых госреестрах на %s:' % (imya, inn, _seychas()), '']
    itog += ['- ' + g for g in glavnoe]
    for zag, fn, fayl in (('ГИР БО', girbo_v_md, 'бухотчётность ГИР БО — %s.md'),
                          ('Федресурс', fedresurs_v_md, 'Федресурс — %s.md')):
        time.sleep(PAUZA)
        try:
            st, kratko = fn(s, inn)
            fayly.append(_zapisat(os.path.join(papka, fayl % inn), st))
            itog.append('- %s: %s.' % (zag, kratko))
        except (urllib.error.URLError, OSError, ValueError) as e:
            itog.append('- %s: не ответил (%s) — повторите позже.' % (zag, type(e).__name__))
    v = d.get('vyp') or {}
    imena = [x for x in (v.get('НаимЮЛСокр'), v.get('НаимЮЛПолн'), v.get('ФИО')) if x]
    if imena:
        try:
            st, kratko = fsa_kompanii_v_md(s, inn, imena)
            fayly.append(_zapisat(os.path.join(papka, 'декларации ФСА — %s.md' % inn), st))
            itog.append('- ФСА: %s.' % kratko)
        except (urllib.error.URLError, OSError, ValueError) as e:
            itog.append('- ФСА: не ответила (%s) — повторите позже.' % type(e).__name__)
    itog += ['', 'Файлы (у каждого — адрес источника и время):'] + ['- ' + f.replace(os.sep, '/') for f in fayly]
    if stop:
        itog += ['', 'Стоп-список поиска `.fin-bro/nelzya.txt` пополнен из выписки: %s. Контрагентов из своих файлов '
                     'допишите туда сами, по строке.' % '; '.join(stop)]
    return '\n'.join(itog + _primechanie())


STOP_FAYL = os.path.join('.fin-bro', 'nelzya.txt')


def stop_spisok_iz_vypiski(v, inn):
    """Стоп-список поиска Fin-Bro (`.fin-bro/nelzya.txt`) — из выписки: название, ИНН, ОГРН, руководители и
    учредители. Код, а не модель (П9): раньше список собирала модель, и «сразу» без привязки к шагу она пропускала.
    Дописывает только новые строки. → что добавлено."""
    kandidaty = [yadro_imeni(v.get('НаимЮЛСокр') or ''), v.get('НаимЮЛСокр'), v.get('НаимЮЛПолн'), inn, v.get('ОГРН')]
    kandidaty += [r.get('name') for r in v.get('masruk') or []] + [u.get('name') for u in v.get('masuchr') or []]
    est = set()
    if os.path.isfile(STOP_FAYL):
        with open(STOP_FAYL, encoding='utf-8-sig') as f:
            est = {s.strip().lower() for s in f}
    novye = []
    for k in kandidaty:
        k = re.sub(r'\s+', ' ', str(k or '')).strip()
        if len(k) >= 3 and k.lower() not in est and k.lower() not in {x.lower() for x in novye}:
            novye.append(k)
    if novye:
        os.makedirs(os.path.dirname(STOP_FAYL), exist_ok=True)
        with open(STOP_FAYL, 'a', encoding='utf-8', newline='\n') as f:
            if not est:
                f.write('# стоп-список поиска: этих слов в запросе к поисковику быть не должно; по строке\n')
            f.write('# из выписки ЕГРЮЛ, ИНН %s, %s\n' % (inn, _seychas()))
            f.write(''.join(k + '\n' for k in novye))
    return novye


def _primechanie():
    if not NEPROVERENO:
        return []
    return ['', 'Сертификат госсайта (%s) проверить не удалось — данные прочитаны без проверки сертификата, только '
                'чтение.' % ', '.join(sorted(NEPROVERENO))]


# ---------- ЕИС ----------

EIS = 'https://zakupki.gov.ru'
# ссылка на файл закупки: в атрибутах есть подсказка с «>» внутри кавычек — атрибуты пропускаются целиком
RX_FAYL_EIS = re.compile(r'href="(https://zakupki\.gov\.ru/223/filestore/public/1\.0/download/fz223/file\.html\?uid=\w+)"'
                         r'''(?:'[^']*'|"[^"]*"|[^'">])*>\s*([^<]+?)\s*</a>''')


def _eis(s, put):
    time.sleep(PAUZA)
    _, _, b = s(put if put.startswith('http') else EIS + put, headers={'Accept': 'text/html'}, timeout=90)
    return b.decode('utf-8', 'replace')


def _oshibka_eis(b):
    """Текст ошибки, если ЕИС вместо файла отдала короткий JSON {"message": …, "status": "ERROR"}, иначе ''.
    Пример: «Файл … не проверялся на вирусы» — 151 байт, сохранялся как «Проект договора.doc»."""
    if len(b) > 4096 or not b.lstrip()[:1] == b'{':
        return ''
    try:
        d = json.loads(b.decode('utf-8', 'replace'))
    except ValueError:
        return ''
    if isinstance(d, dict) and (str(d.get('status', '')).upper() == 'ERROR' or 'message' in d and len(d) <= 3):
        return str(d.get('message') or 'ошибка')[:160]
    return ''


def _ochistit(x):
    t = re.sub(r'\s+', ' ', _html.unescape(re.sub(r'<[^>]+>', ' ', x or ''))).strip()
    # «" ГРИНБИОФАРМ""» → «"ГРИНБИОФАРМ"»: пробел после открывающей кавычки и двойная закрывающая
    return re.sub(r'"{2,}', '"', re.sub(r'(?:(?<=\s)|^)"\s+(?=\w)', '"', t))


def razobrat_poisk(t):
    out = []
    for blk in re.split(r'search-registry-entry-block', t)[1:]:
        nomer = re.search(r'№\s*(\d{11,19})', blk)
        if not nomer:
            continue
        pole = lambda rx: (lambda m: _ochistit(m.group(1)) if m else '')(re.search(rx, blk, re.S))  # noqa: E731
        zakaz = re.search(r'Заказчик</div>\s*<div class="registry-entry__body-href">\s*<a[^>]*inn=(\d+)[^>]*>(.*?)</a>',
                          blk, re.S)
        ssylka = re.search(r'href="(https://zakupki\.gov\.ru/[^"]*(?:regNumber|purchaseNumber)=\d+[^"]*)"', blk)
        out.append({
            'nomer': nomer.group(1),
            'sposob': pole(r'registry-entry__header-top__title[^>]*>(.*?)</div>'),
            'status': pole(r'registry-entry__header-mid__title[^>]*>(.*?)</div>'),
            'obekt': pole(r'Объект закупки</div>\s*<div class="registry-entry__body-value">(.*?)</div>'),
            'zakazchik': _ochistit(zakaz.group(2)) if zakaz else '',
            'inn_zakazchika': zakaz.group(1) if zakaz else '',
            'cena': pole(r'price-block__value[^>]*>(.*?)</div>'),
            'razmeshcheno': pole(r'Размещено</div>\s*<div class="data-block__value">(.*?)</div>'),
            'okonchanie': pole(r'Окончание подачи заявок</div>\s*<div class="data-block__value">(.*?)</div>'),
            'ssylka': _html.unescape(ssylka.group(1)) if ssylka else EIS + '/epz/order/extendedsearch/results.html'})
    return out


def zakupki(slova):
    zapros = ' '.join(slova).strip()
    q = {'searchString': zapros, 'morphology': 'on', 'fz44': 'on', 'fz223': 'on', 'sortBy': 'UPDATE_DATE',
         'sortDirection': 'false', 'pageNumber': '1', 'recordsPerPage': '_50', 'af': 'on', 'ca': 'on', 'pc': 'on',
         'pa': 'on'}
    adres = EIS + '/epz/order/extendedsearch/results.html?' + urllib.parse.urlencode(q)
    s = Set()
    try:
        spisok = razobrat_poisk(_eis(s, adres))
    except (urllib.error.URLError, OSError) as e:
        raise Oshibka(12, 'NETWORK', 'ЕИС не ответила: %s — сеть до госсайтов закрыта или сайт недоступен.' % e)
    st = _shapka('ЕИС — закупки по словам «%s»' % zapros, 'Единая информационная система в сфере закупок', adres)
    if not spisok:
        st.append('Закупок по этим словам нет.')
    else:
        st += ['| № | Способ | Заказчик (ИНН) | Объект | Начальная цена | Размещено | Окончание заявок | Статус |',
               '|---|---|---|---|---|---|---|---|']
        for z in spisok:
            st.append('| [%s](%s) | %s | %s (%s) | %s | %s | %s | %s | %s |' % (
                z['nomer'], z['ssylka'], z['sposob'], z['zakazchik'], z['inn_zakazchika'], z['obekt'][:120], z['cena'],
                z['razmeshcheno'], z['okonchanie'], z['status']))
        st += ['', 'Закупку 223-ФЗ целиком (документы, протоколы, тексты) — командой `tender <номер>`.']
    fayl = _zapisat(os.path.join(_papka('ЕИС'), 'поиск — %s — %s.md' % (_imya(zapros, 40), _seychas()[:10])), st)
    korotko = ['ЕИС, «%s»: %d закупок.' % (zapros, len(spisok))] + [
        '- %s · %s · %s · %s · %s' % (z['nomer'], z['zakazchik'], z['cena'], z['razmeshcheno'], z['status'])
        for z in spisok[:15]]
    return '\n'.join(korotko + ['', 'Файл: ' + fayl.replace(os.sep, '/')] + _primechanie())


def zakupka(nomer):
    nomer = re.sub(r'\D', '', str(nomer))
    if len(nomer) != 11:
        raise Oshibka(10, 'INPUT', 'Номер закупки 223-ФЗ — 11 цифр (у 44-ФЗ — 19: их документы — по ссылке из поиска '
                                  '`tenders`): %r' % nomer)
    s = Set()
    papka = _papka('ЕИС', 'закупка %s' % nomer)
    try:
        obshch = _eis(s, '/epz/order/extendedsearch/results.html?' + urllib.parse.urlencode(
            {'searchString': nomer, 'fz223': 'on', 'af': 'on', 'ca': 'on', 'pc': 'on', 'pa': 'on'}))
    except (urllib.error.URLError, OSError) as e:
        raise Oshibka(12, 'NETWORK', 'ЕИС не ответила: %s' % e)
    guid = re.search(r'noticeGuid=([0-9a-f-]{36})', obshch) or re.search(r'purchaseNoticeGuid=([0-9a-f-]{36})', obshch)
    if not guid:
        raise Oshibka(10, 'NOTFOUND', 'Закупки %s в ЕИС нет (или страница изменилась).' % nomer)
    guid = guid.group(1)
    try:
        return _zakupka_celikom(s, nomer, guid, papka)
    except (urllib.error.URLError, TimeoutError, ConnectionError, ValueError) as e:
        raise Oshibka(12, 'NETWORK', 'ЕИС оборвала ответ посреди закупки %s (%s) — повторите; скачанное лежит в папке.'
                      % (nomer, type(e).__name__))
    except OSError as e:  # не сеть, а папка: путь, права, место
        raise Oshibka(12, 'ENV', 'Закупка %s не записалась в рабочую папку (%s: %s) — путь к папке длинный или нет '
                                 'прав; скачанное лежит в папке.' % (nomer, type(e).__name__, e))


def _zakupka_celikom(s, nomer, guid, papka):
    fayly, tekst = [], []
    pech = EIS + '/epz/order/notice/notice223/printForm/view.html?purchaseNoticeGuid=%s&purchaseNoticeNumber=%s' % (
        guid, nomer)
    izv = html_v_tekst(_eis(s, pech))
    # номер в имени: в базе знаний извещения разных закупок ложатся в один раздел и не должны затирать друг друга
    fayly.append(_zapisat(os.path.join(papka, 'извещение %s — текст.md' % nomer),
                          _shapka('Извещение о закупке %s — печатная форма ЕИС' % nomer, 'ЕИС', pech) + [izv]))
    tekst.append(izv)
    dok_adres = EIS + '/epz/order/notice/notice223/documents.html?purchaseNoticeNumber=%s&noticeGuid=%s' % (nomer, guid)
    doki = _eis(s, dok_adres)
    vidennye, ne_otdala = set(), []
    for uid, imya in RX_FAYL_EIS.findall(doki):
        imya = _html.unescape(imya).strip()
        if imya in vidennye:
            continue
        vidennye.add(imya)
        time.sleep(PAUZA)
        try:
            _, _, b = s(uid, timeout=120)
        except (urllib.error.URLError, OSError):
            ne_otdala.append('%s (сеть)' % imya)
            continue
        oshibka_eis = _oshibka_eis(b)
        if oshibka_eis:  # ЕИС вместо файла отдала ошибку JSON-ом — это не документ закупки
            ne_otdala.append('%s («%s»)' % (imya, oshibka_eis))
            continue
        osn, ras = os.path.splitext(imya)
        put = os.path.join(papka, _imya(osn, IMYA_DOKUMENTA) + ras.lower())
        try:  # один файл не записался — остальные документы закупки идут
            with open(_dlya_zapisi(put), 'wb') as f:
                f.write(b)
            fayly.append(put)
            t = tekst_fayla(imya, b)
            if t:
                fayly.append(_zapisat(os.path.join(papka, _imya(osn, IMYA_DOKUMENTA) + ' — текст.md'),
                                      _shapka('%s — текст' % imya, 'ЕИС, документы закупки %s' % nomer, uid) + [t]))
                tekst.append(t)
        except OSError as e:
            ne_otdala.append('%s (не записался в папку: %s)' % (imya, type(e).__name__))
    prot = _eis(s, '/epz/order/notice/notice223/protocols.html?purchaseNoticeNumber=' + nomer)
    protokoly = []
    pguidy = list(dict.fromkeys(re.findall(r'protocol223/printForm/view\.html\?protocolGuid=([0-9a-f-]{36})', prot)))
    for pguid in pguidy:
        adres = EIS + '/epz/order/notice/protocol223/printForm/view.html?protocolGuid=%s&purchaseNoticeNumber=%s' % (
            pguid, nomer)
        t = html_v_tekst(_eis(s, adres))
        zag = next((x.strip() for x in t.split('\n') if 'протокол' in x.lower()), 'Протокол')
        fayly.append(_zapisat(os.path.join(papka, 'протокол — %s — текст.md' % _imya(zag, 35)),
                              _shapka('%s — закупка %s' % (zag, nomer), 'ЕИС, протоколы', adres) + [t]))
        protokoly.append(t)
    primety = []
    # итог заявок — только из протоколов: в документации те же слова стоят условиями («если подана одна заявка…»)
    for rx, chto, gde in ((r'не\s+(?:было\s+)?подано\s+ни\s+одной\s+заявки|заявки\s+отсутствуют',
                           'по протоколу заявок не подано — закупка не состоялась', protokoly),
                          (r'подана\s+только\s+одна\s+заявка', 'по протоколу подана одна заявка', protokoly),
                          (r'в\s+том\s+числе\s+НДС', 'в документах цена — «в том числе НДС»', tekst),
                          (r'ЕГРЮЛ[^.]{0,120}достоверн|недостоверн\w*\s+сведени\w*[^.]{0,80}ЕГРЮЛ',
                           'в документах — требование о достоверных сведениях в ЕГРЮЛ', tekst),
                          (r'субъект\w*\s+малого\s+и\s+среднего', 'только для малого и среднего бизнеса', tekst + protokoly)):
        if re.search(rx, '\n'.join(gde), re.I):
            primety.append(chto)
    if any(f.lower().endswith('.doc') for f in fayly):
        primety.append('файлы .doc (старый Word) — текст не извлечён, откройте сами')
    if ne_otdala:
        primety.append('ЕИС не отдала: %s — этих документов в папке нет, их условий (сроки оплаты, требования) расчёт '
                       'не видит; откройте на странице закупки' % '; '.join(ne_otdala))
    itog = ['ЕИС, закупка %s: извещение; документов: %d; протоколов: %d — тексты рядом с файлами.'
            % (nomer, len(vidennye) - len(ne_otdala), len(pguidy))]
    if primety:
        itog.append('Что видно сразу (по тексту, проверьте в файлах): ' + '; '.join(primety) + '.')
    put_z, vzyato, sprosit = zagotovka_tendera(nomer, fayly[0], izv, [(f, t) for f, t in zip(
        [x for x in fayly if x.endswith('— текст.md')], tekst)])
    itog += ['', 'Заготовка расчёта: %s — из документов и выписки вписано: %s. Спросить человека: %s. Впишите ответы '
             'вместо null и посчитайте: `calc %s`.' % (put_z.replace(os.sep, '/'), ', '.join(vzyato) or 'ничего',
                                                     '; '.join(sprosit.values()), put_z.replace(os.sep, '/'))]
    itog += ['', 'Файлы:'] + ['- ' + f.replace(os.sep, '/') for f in fayly]
    return '\n'.join(itog + _primechanie())


# ---------- заготовка расчёта тендера (правило П9: что есть в документах, вписывает код) ----------

RX_NMC = re.compile(r'Начальная \(максимальная\) цена договора:\s*(\d[\d\s]*(?:[.,]\d+)?)\s*Российский рубль')
# строка товара в печатной форме: ОКВЭД2 «10.89 Название» → единица → количество
RX_OBEM = re.compile(r'\n\d{2}(?:\.\d{1,3}){0,3} [^\n]+\n([^\n\d][^\n]{0,40})\n(\d[\d\s]*(?:\.\d+)?)\n')
RX_STAVKA_NDS = re.compile(r'НДС\s*(?:\(\s*)?(?:по ставке\s*)?(\d{1,2})\s*%|(\d{1,2})\s*%\s*\)?\s*НДС')
STAVKI_NDS = (0, 5, 7, 10, 20, 22)
RX_EGRUL_V_DOKAH = r'ЕГРЮЛ[^.\n]{0,160}достоверн|достоверн[^.\n]{0,160}ЕГРЮЛ'


def _chislo_eis(s):
    """Число печатной формы ЕИС («11 508 000,00») по общему правилу; спорное — ValueError с причиной."""
    v = Z.chislo(s)
    if v is None:
        raise Z.Otkaz('пустое число в печатной форме')
    return v


def _vypiska_kompanii():
    """Выписка ЕГРЮЛ компании в «Открытых источниках» (её кладёт `company`/`collect`): путь или None, если нет
    или их несколько (чья — не угадываем)."""
    nashli = []
    for koren, _, fl in os.walk(PAPKA):
        nashli += [os.path.join(koren, f) for f in fl if f.startswith('выписка ЕГРЮЛ — ') and f.endswith('.md')]
    return nashli[0] if len(nashli) == 1 else None


def _stroka(tekst, rx):
    for s in tekst.split('\n'):
        if re.search(rx, s, re.I):
            return s.strip(' -')[:160]
    return ''


def _sohranit_otvety(put, r):
    """Заготовка уже есть (повторный `tender` или `collect`) — ответы человека из неё переходят в новую: поля, которые
    в новой null, и статьи с вписанной ценой. Факты документов — из свежего извещения. → перенесено ли что-то."""
    try:
        with open(put, encoding='utf-8') as f:
            staraya = (json.load(f).get('raschety') or [{}])[0]
    except (OSError, ValueError, AttributeError, IndexError):
        return False
    if not isinstance(staraya, dict):
        return False
    pereneseno = False
    for pole in r.get('sprosit', {}):
        if pole in ('statyi', 'trebovaniya'):
            continue
        if r.get(pole) is None and staraya.get(pole) is not None:
            r[pole] = staraya[pole]
            r['istochniki'][pole] = (staraya.get('istochniki') or {}).get(pole, 'слова человека')
            pereneseno = True
    st = staraya.get('statyi')
    if isinstance(st, list) and any(isinstance(s, dict) and (s.get('za_edinicu') is not None or s.get('summa') is not None)
                                    for s in st):
        r['statyi'] = st
        pereneseno = True
    return pereneseno


def zagotovka_tendera(nomer, fayl_izv, izv, teksty):
    """Файл расчёта `tender` с тем, что код нашёл сам (с источником — файл и строка), и null там, где знает только
    человек; у каждого null — вопрос в «sprosit». → (путь, что вписано, {поле: вопрос})."""
    f_izv = fayl_izv.replace(os.sep, '/')
    r = {'id': 'tender-%s' % nomer, 'vid': 'tender', 'chto': 'закупка %s' % nomer, 'istochniki': {}}
    ist, sprosit, vzyato = r['istochniki'], {}, []

    iz_dok = []

    def iz(pole, znach, fayl, stroka, chto, citata=None):
        r[pole], ist[pole] = znach, citata or '%s, «%s»' % (fayl, stroka)
        vzyato.append(chto)
        iz_dok.append(pole)

    m = RX_NMC.findall(izv)
    if len(m) == 1:
        # цитаты — дословные строки файла: заголовок поля и строка значения (в печатной форме они на разных строках)
        iz('nmc', _chislo_eis(m[0]), f_izv, None, 'начальная цена', '%s, «Начальная (максимальная) цена договора:» — '
           '«%s Российский рубль»' % (f_izv, re.sub(r'\s+', ' ', m[0]).strip()))
    else:
        r['nmc'] = None
        sprosit['nmc'] = 'начальная цена договора — «итого» в обосновании цены (в извещении не одна цена или не в рублях)'
    m = RX_OBEM.findall(izv)
    if len(m) == 1:
        ed = m[0][0].strip()
        iz('obem', _chislo_eis(m[0][1]), f_izv, None, 'объём', '%s, «%s» — «%s»' % (f_izv, ed, m[0][1].strip()))
        r['edinica'] = ed
    else:
        r['obem'], ed = None, 'единицу'
        sprosit['obem'] = 'объём закупки в единицах товара — из технического задания (в извещении не одна позиция)'
    for pole, dni, rx, chto in (('obesp_zayavki_proc', 'dni_zayavki', r'Обеспечение заявки не требуется', 'заявки'),
                                ('obesp_ispolneniya_proc', 'dni_ispolneniya',
                                 r'Обеспечение исполнения договора не требуется', 'исполнения')):
        if re.search(rx, izv):
            iz(pole, 0, f_izv, rx, 'обеспечение %s — не требуется' % chto)
            r[dni], ist[dni] = 0, ist[pole]
            iz_dok.append(dni)
        else:
            r[pole] = r[dni] = None
            sprosit[pole] = 'обеспечение %s — процент от начальной цены (информационная карта)' % chto
            sprosit[dni] = 'сколько дней заморожено обеспечение %s (информационная карта, проект договора)' % chto
    stavki, vtch = set(), ''
    for f, t in teksty:
        for a, b in RX_STAVKA_NDS.findall(t):
            if int(a or b) in STAVKI_NDS:
                stavki.add((int(a or b), f))
        vtch = vtch or (f if re.search(r'в\s+том\s+числе\s+НДС', t, re.I) else '')
    if len({s for s, _ in stavki}) == 1:
        s, f = stavki.pop()
        iz('nds_v_nmc_proc', s, f.replace(os.sep, '/'), 'НДС %s %%' % s, 'НДС в цене')
    else:
        r['nds_v_nmc_proc'] = None
        sprosit['nds_v_nmc_proc'] = ('какая ставка НДС на товар: 22 — общая (в закупках до 2026 года — 20), 10 — часть '
                                     'продуктов питания, 0 — без НДС%s'
                                     % (' (в документах цена «в том числе НДС», ставка не названа)' if vtch else ''))
    r['platit_nds'] = None
    ist['platit_nds'] = 'слова человека'
    sprosit['platit_nds'] = 'платит ли компания НДС: да — true, нет — false'
    for pole, vopros in (('dni_razryva', 'сколько дней от оплаты поставщику до оплаты заказчиком (с хранением на складе)'),
                         ('stavka_god', 'сколько стоят деньги компании, % в год'),
                         ('marzha_cel_proc', 'какую маржу хочет в цене, % (не нужно — оставьте null)')):
        r[pole], ist[pole], sprosit[pole] = None, 'слова человека', vopros
    za = 'за %s' % (ed.lower() if ed != 'единицу' else ed)
    r['statyi'] = [{'chto': 'закупка и ввоз, %s' % za, 'za_edinicu': None, 'istochnik': 'слова человека'},
                   {'chto': 'доставка до заказчика, %s' % za, 'za_edinicu': None, 'istochnik': 'слова человека'}]
    sprosit['statyi'] = ('закупка с ввозом и доставка до заказчика — %s, в рублях (компания платит НДС — без НДС, нет — '
                         'с НДС); статьи затрат сверх них — так же, отдельной строкой' % za)
    tr = []
    vyp = _vypiska_kompanii()
    if vyp:
        with open(vyp, encoding='utf-8') as g:
            tv = g.read()
        fv = vyp.replace(os.sep, '/')
        s = _stroka(tv, r'недостоверн')
        # опора в документации — цитатой, если она там есть; нет — так и сказано: выписку читаем всегда
        opora = next(('%s, «%s»' % (f.replace(os.sep, '/'), _stroka(t, RX_EGRUL_V_DOKAH)) for f, t in teksty
                      if _stroka(t, RX_EGRUL_V_DOKAH)), '')
        tr.append({'chto': 'сведения в ЕГРЮЛ достоверны', 'prohodit': 'нет' if s else 'да',
                   'istochnik': '%s, «%s»; %s' % (fv, s or 'Главное: отметок о недостоверности нет',
                                                 'документация: ' + opora if opora else
                                                 'в документах закупки этого требования нет — по выписке')})
    else:
        tr.append({'chto': 'сведения в ЕГРЮЛ достоверны', 'prohodit': 'не знаю', 'istochnik': f_izv})
        sprosit['trebovaniya'] = 'выписки компании в папке нет — `company <ИНН>`, затем `tender %s` ещё раз' % nomer
    if re.search(r'только субъект\w*\s+малого\s+и\s+среднего', izv, re.I):
        s = _stroka(tv, r'Реестр МСП') if vyp else ''
        s = re.sub(r'\s*\(https?://[^)]*\)?', '', s)
        tr.append({'chto': 'только малый и средний бизнес', 'prohodit': ('нет' if 'не найдена' in s else 'да') if s else
                   'не знаю', 'istochnik': '%s, «%s»' % (fv, s) if s else f_izv})
    if re.search(r'реестре недобросовестных поставщиков', izv, re.I):
        tr.append({'chto': 'нет в реестре недобросовестных поставщиков', 'prohodit': 'не знаю', 'istochnik': f_izv})
    r['trebovaniya'] = tr
    if vyp:
        vzyato.append('требования к участнику по выписке')
    for pole in sprosit:  # ответ человека — со своим источником: модели остаётся вписать число
        if pole not in ('statyi', 'trebovaniya') and r.get(pole) is None:
            ist[pole] = 'слова человека'
    r['sprosit'] = sprosit
    r['iz_dokumenta'] = iz_dok  # calc не примет у этих полей источник «слова человека»: факт документа не правится
    dano ={'zadacha': 'закупка %s — нижняя цена заявки' % nomer,
            'kak': 'Заготовка от `tender %s`: факты документов и выписки вписаны с источником — не меняйте. Вместо null '
                   '— ответы человека на вопросы из «sprosit»; источник «слова человека» уже стоит. Затем: calc <этот '
                   'файл>.' % nomer,
            'raschety': [r]}
    os.makedirs(os.path.join('.fin-bro', 'vhod'), exist_ok=True)
    put = os.path.join('.fin-bro', 'vhod', 'tender-%s.json' % nomer)
    if _sohranit_otvety(put, r):
        vzyato.append('ответы человека из прежней заготовки сохранены')
    with open(put, 'w', encoding='utf-8', newline='\n') as f:
        json.dump(dano, f, ensure_ascii=False, indent=1)
        f.write('\n')
    return put, vzyato, sprosit


# ---------- ФСА ----------

FSA = 'https://pub.fsa.gov.ru'
FSA_API = FSA + '/api/v1/rds/common/declarations/get'
FSA_STRANIC = 21          # больше — 400 «Достигнуто ограничение по загрузке страниц: 20»: 2 100 строк на запрос
FSA_S_GODA = 2014         # реестр деклараций ЕАЭС — с 2014 года
RX_FORMA_ORG = re.compile(r'^\s*(ОБЩЕСТВО С ОГРАНИЧЕННОЙ ОТВЕТСТВЕННОСТЬЮ|ПУБЛИЧНОЕ АКЦИОНЕРНОЕ ОБЩЕСТВО|'
                          r'АКЦИОНЕРНОЕ ОБЩЕСТВО|ИНДИВИДУАЛЬНЫЙ ПРЕДПРИНИМАТЕЛЬ|ООО|ОАО|ЗАО|ПАО|НАО|АО|ИП|ГУП|МУП|ФГУП)\s+',
                          re.I)


def _fsa_vhod(s):
    _, h, _ = s(FSA + '/login', data=json.dumps(FSA_ANONIM).encode(), method='POST',
                headers={'Content-Type': 'application/json', 'Origin': FSA})
    return {'Content-Type': 'application/json', 'Accept': 'application/json', 'Origin': FSA,
            'Authorization': h.get('Authorization') or h.get('authorization')}


def _fsa_poisk(s, H, filtr):
    """Все страницы запроса → (декларации, упёрлись ли в предел 2 100)."""
    out = []
    for stranica in range(FSA_STRANIC):
        telo = {'size': 100, 'page': stranica, 'filter': filtr, 'columnsSort': [{'column': 'declDate', 'sort': 'DESC'}]}
        try:
            d = s.json(FSA_API, data=json.dumps(telo).encode(), method='POST', headers=H, timeout=120)
        except urllib.error.HTTPError as e:
            if e.code == 400 and stranica:
                return out, True
            raise
        it = d.get('items') or []
        out += it
        if len(it) < 100:
            return out, False
        time.sleep(PAUZA)
    return out, True


def yadro_imeni(imya):
    """«ООО "РОМАШКА"» → «РОМАШКА»: в поиск ФСА по названию — без формы и кавычек."""
    t = re.sub(r'[«»"“”\']', ' ', _ochistit(imya))
    t = RX_FORMA_ORG.sub('', t)
    return re.sub(r'\s+', ' ', t).strip()


def fsa_po_kompanii(s, inn, imena, s_daty=None, po=None, H=None):
    """Декларации, где заявитель — эта компания. ФСА с 26.10.2026 не ищет по ИНН: ищем по каждому названию и
    оставляем только строки с её ИНН; упёрлись в 2 100 строк — режем по годам регистрации, год — по месяцам.
    Контракт тот же, что у общего модуля сборщиков: по_компании(инн, имена, с, по). → (декларации, где упёрлись)."""
    H = H or _fsa_vhod(s)
    segodnya = datetime.date.today()
    vse, upor = {}, []

    def okno(imya, a, b):
        f = {'columnsSearch': [{'name': 'applicantName', 'search': imya, 'type': 0}]}
        if a or b:
            f['regDate'] = {'minDate': a or '%d-01-01' % FSA_S_GODA, 'maxDate': b or segodnya.isoformat()}
        return _fsa_poisk(s, H, f)

    for imya in dict.fromkeys(yadro_imeni(i) for i in imena if i and yadro_imeni(i)):
        items, polno = okno(imya, s_daty, po)
        if polno:
            items = []
            for god in range(int((s_daty or str(FSA_S_GODA))[:4]), int((po or segodnya.isoformat())[:4]) + 1):
                ig, pg = okno(imya, '%d-01-01' % god, '%d-12-31' % god)
                if not pg:
                    items += ig
                    continue
                for mes in range(1, 13):
                    konec = datetime.date(god + mes // 12, mes % 12 + 1, 1) - datetime.timedelta(days=1)
                    im, pm = okno(imya, '%d-%02d-01' % (god, mes), konec.isoformat())
                    items += im
                    if pm:
                        upor.append('%s, %d-%02d' % (imya, god, mes))
        for x in items:
            if str(x.get('applicantInn') or '') == inn:
                vse[x.get('id')] = x
    return sorted(vse.values(), key=lambda x: x.get('declDate') or '', reverse=True), upor


def _svod(items):
    po_zayav, po_izgot, imena = {}, {}, {}
    for x in items:
        z = '%s (ИНН %s)' % (_ochistit(x.get('applicantName')), x.get('applicantInn') or '—')
        po_zayav[z] = po_zayav.get(z, 0) + 1
        izg = re.sub(r'[«»"“”\']', '', _ochistit(x.get('manufacterName'))).strip(' .,')
        klyuch = re.sub(r'[\W_]+', '', izg.lower())  # один изготовитель в разных кавычках и регистре — один
        imena.setdefault(klyuch, '%s — %s' % (izg, x.get('productOrig') or '—'))
        po_izgot[imena[klyuch]] = po_izgot.get(imena[klyuch], 0) + 1
    poryadok = lambda d: sorted(d.items(), key=lambda kv: -kv[1])  # noqa: E731
    return poryadok(po_zayav), poryadok(po_izgot)


def _tablica_deklaraciy(items):
    st = ['| Дата | Номер | Заявитель | Изготовитель | Страна | Товар |', '|---|---|---|---|---|---|']
    for x in items:
        st.append('| %s | [%s](%s/rds/declaration/view/%s/common) | %s | %s | %s | %s |' % (
            x.get('declDate') or '—', x.get('number') or x.get('id'), FSA, x.get('id'),
            _ochistit(x.get('applicantName'))[:60], _ochistit(x.get('manufacterName'))[:50],
            x.get('productOrig') or '—', _ochistit(x.get('productFullName'))[:120].replace('|', '/')))
    return st


def fsa_kompanii_v_md(s, inn, imena):
    items, upor = fsa_po_kompanii(s, inn, imena)
    poisk = ', '.join('«%s»' % y for y in dict.fromkeys(yadro_imeni(i) for i in imena) if y)
    st = _shapka('Декларации ФСА, где заявитель — ИНН %s' % inn, 'Росаккредитация, реестр деклараций',
                 FSA + '/rds/declaration')
    st += ['Как искали: ФСА с 26.10.2026 не ищет по ИНН — поиск по названию из ЕГРЮЛ (%s), из найденного оставлены '
           'только декларации с ИНН %s.' % (poisk, inn), '']
    if not items:
        return st + ['Деклараций, где заявитель — эта компания, в реестре нет. Если компания ввозит или выпускает '
                     'товар, его декларирует кто-то другой: производитель, импортёр или партнёр.'], \
            'деклараций, где заявитель — компания, нет (поиск по названию %s, отбор по ИНН)' % poisk
    _, izgot = _svod(items)
    st += ['## Чьё производство', ''] + ['- %s — %d' % kv for kv in izgot] + ['', '## Декларации', '']
    st += _tablica_deklaraciy(items)
    if upor:
        st += ['', 'Предел реестра (2 100 строк на запрос) не дал снять всё за: %s.' % '; '.join(upor)]
    return st, '%d деклараций (последняя %s); изготовители: %s' % (
        len(items), items[0].get('declDate') or '—', '; '.join('%s — %d' % kv for kv in izgot[:4]))


def deklaracii(slova, let=2):
    zapros = ' '.join(slova).strip()
    s = Set()
    segodnya = datetime.date.today()
    try:
        H = _fsa_vhod(s)
        items, upor = _fsa_poisk(s, H, {
            'columnsSearch': [{'name': 'productFullName', 'search': zapros, 'type': 0}],
            'regDate': {'minDate': (segodnya - datetime.timedelta(days=365 * let)).isoformat(),
                        'maxDate': segodnya.isoformat()}})
    except (urllib.error.URLError, OSError, ValueError) as e:
        raise Oshibka(12, 'NETWORK', 'ФСА не ответила: %s — повторите позже.' % e)
    _DEKLARACII[(zapros, let)] = items  # рынок в том же прогоне берёт их отсюда, не спрашивая ФСА второй раз
    st = _shapka('ФСА — декларации соответствия на «%s» за %d года' % (zapros, let), 'Росаккредитация, реестр деклараций',
                 FSA + '/rds/declaration')
    zayav, izgot = _svod(items)
    if items:
        st += ['## Кто декларирует (заявитель)', ''] + ['- %s — %d' % kv for kv in zayav]
        st += ['', '## Чьё производство (изготовитель — страна)', ''] + ['- %s — %d' % kv for kv in izgot]
        st += ['', '## Декларации', ''] + _tablica_deklaraciy(items)
        if upor:
            st += ['', 'Показаны первые 2 100 — предел реестра на запрос; уточните слова о товаре.']
    else:
        st.append('Деклараций на этот товар за период нет.')
    fayl = _zapisat(os.path.join(_papka('ФСА'), 'декларации — %s — %s.md' % (_imya(zapros, 40), _seychas()[:10])), st)
    korotko = ['ФСА, «%s» за %d года: %d деклараций, %d заявителей, %d изготовителей.' % (
        zapros, let, len(items), len(zayav), len(izgot))]
    if items:
        esche = lambda vse, n: '; и ещё %d — в файле' % (len(vse) - n) if len(vse) > n else ''  # noqa: E731
        korotko += ['Чаще всего декларируют: ' + '; '.join('%s — %d' % kv for kv in zayav[:5]) + esche(zayav, 5),
                    'Изготовители: ' + '; '.join('%s — %d' % kv for kv in izgot[:6]) + esche(izgot, 6)]
    return '\n'.join(korotko + ['', 'Файл: ' + fayl.replace(os.sep, '/')] + _primechanie())


# ---------- рынок: кто ввозит товар и как живёт (ФСА → ГИР БО → Федресурс) ----------

_DEKLARACII = {}
ZAYAVITELEY = 8
# в оценку рынка и в метки модели — компании с выручкой от 10 млн ₽: у почти пустых отчётов дни и доли теряют смысл
# (при выручке 1,1 млн выходило 17 180 дней)
VYRUCHKA_RYNKA = 10e6
RX_POSREDNIK = re.compile(r'СЕРТИФ|ЭКСПЕРТ|СТАНДАРТ|ИСПЫТА|ДЕКЛАРИР|ТЕСТ', re.I)


def _znach(ryady, kod, god):
    v = (ryady.get(kod) or {}).get(god)
    return v if isinstance(v, (int, float)) else None


def metriki_goda(ryady, god):
    """Показатели года по строкам ГИР БО; нет строки — None (у малых в упрощённой отчётности части строк нет).
    Дни — по остатку на конец года: это прокси, а не средний срок."""
    z = lambda kod: _znach(ryady, kod, god)  # noqa: E731
    r, c = z('2110'), z('2120')
    # упрощённая отчётность за 2025: дебиторская задолженность — в «финансовых и других оборотных активах» (1240), строки 1230 нет;
    # у малых компаний 2024 «1230» и 2025 «1240» — одна величина
    dz, dz_1240 = z('1230'), False
    if dz is None and z('1240') is not None:
        dz, dz_1240 = z('1240'), True
    dni = lambda ostatok, baza: round(ostatok / baza * 365) if ostatok is not None and baza else None  # noqa: E731
    zaymy = [x for x in (z('1410'), z('1510')) if x is not None]
    pr = z('2400')
    return {'vyruchka': r, 'marzha': round((r - c) / r * 100, 1) if r and c is not None else None,
            'chistaya': round(pr / r * 100, 1) if r and pr is not None else None,
            'dni_pokupateley': dni(dz, r), 'dz_1240': dz_1240, 'dni_zapasov': dni(z('1210'), c), 'dni_postavshchikov': dni(z('1520'), c),
            'zaymy': sum(zaymy) if zaymy else None, 'kapital': z('1300'), 'pribyl': pr}


def model_i_signaly(m1, m0):
    """Метка модели и сигналы по правилам — гипотеза с цифрами внутри, не факт. m1 — последний год, m0 — прошлый.
    Маржа здесь валовая (выручка − себестоимость); отчёт с выручкой меньше 10 млн ₽ меток не получает."""
    if m1['kapital'] is not None and m1['kapital'] < 0:
        return 'капитал отрицательный (%s млн ₽): держится на займах или собственнике' % _mln(m1['kapital']), []
    if (m1['vyruchka'] or 0) < VYRUCHKA_RYNKA:
        return 'выручка меньше 10 млн ₽ — по такому отчёту модель не оцениваем', []
    mz, zap = m1['marzha'], m1['dni_zapasov']
    if m1['pribyl'] is not None and m1['pribyl'] < 0 and m0 and m0['pribyl'] is not None and m0['pribyl'] < 0:
        model = 'в минус второй год подряд'
    elif mz is not None and mz < 8:
        model = 'тонкая валовая маржа (%s %%, меньше 8)' % _proc(mz)
    elif mz is not None and mz >= 15 and zap is not None and zap >= 45:
        model = 'валовая маржа %s %%, товар лежит %s дн.: держит склад' % (_proc(mz), _dn(zap))
    elif mz is not None and mz >= 15:
        model = 'валовая маржа %s %%, склад небольшой (%s дн.)' % (_proc(mz), _dn(zap))
    else:
        model = 'модель по отчётности не видна'
    sig = []
    if m0:
        rost = lambda a, b: (a / b - 1) * 100 if a is not None and b else None  # noqa: E731
        rv = rost(m1['vyruchka'], m0['vyruchka'])
        if m1['dni_pokupateley'] is not None and m0['dni_pokupateley'] is not None:
            d = m1['dni_pokupateley'] - m0['dni_pokupateley']
            if d >= 7 and rv is not None and rv < 0:
                sig.append('продаёт меньше (%+.0f %%), а платят ему дольше (%d → %d дн.)'
                           % (rv, m0['dni_pokupateley'], m1['dni_pokupateley']))
            elif d >= 7:
                sig.append('покупатели платят дольше (%d → %d дн.)' % (m0['dni_pokupateley'], m1['dni_pokupateley']))
        rz = rost(m1['zaymy'], m0['zaymy'])
        if rz is not None and rv is not None and rz >= 20 and rz - rv >= 20:  # без выручки прошлого года не сравнить
            sig.append('займы растут быстрее выручки (%+.0f %% против %+.0f %%)' % (rz, rv))
        if m1['dni_zapasov'] is not None and m0['dni_zapasov'] is not None and m1['dni_zapasov'] - m0['dni_zapasov'] >= 15:
            sig.append('товар лежит дольше (%d → %d дн.)' % (m0['dni_zapasov'], m1['dni_zapasov']))
        if rv is not None and rv <= -10:
            sig.append('выручка падает (%+.0f %%)' % rv)
    if m1['dni_postavshchikov'] is not None and m1['dni_pokupateley'] is not None \
            and m1['dni_postavshchikov'] > m1['dni_pokupateley']:
        sig.append('живёт на отсрочке поставщиков (поставщикам платит за %s дн., покупатели ему — за %s)'
                   % (_dn(m1['dni_postavshchikov']), _dn(m1['dni_pokupateley'])))
    return model, sig


def rol_po_deklaraciyam(strany, izgotoviteli, imya):
    """Ввозит или выпускает — по декларациям ФСА: страна происхождения не Россия → ввозит; иначе изготовитель — сама
    компания → выпускает в России; иначе продаёт чужой российский товар."""
    chuzhie = sorted(s for s in strany if s and not re.search(r'Росси', s))
    if chuzhie:
        return 'ввозит (%s)' % ', '.join(re.sub(r'^(Китайская Народная Республика)$', 'Китай',
                                                re.sub(r'^Республика\s+', '', s)) for s in chuzhie)
    svoe = yadro_imeni(imya).lower()
    if svoe and any(yadro_imeni(i).lower() == svoe for i in izgotoviteli):
        return 'выпускает в России'
    return 'продаёт российский товар'


def _mln(x):
    return '—' if x is None else ('%.1f' % (x / 1e6)).replace('.', ',')


def _proc(x):
    if x is None:
        return '—'
    return '< −100' if x < -100 else ('%.1f' % x).replace('.', ',')


def _dn(x):
    return '—' if x is None else '> 365' if x > 365 else '%d' % x


def _mediana(x):
    d = sorted(x)
    return d[len(d) // 2] if len(d) % 2 else (d[len(d) // 2 - 1] + d[len(d) // 2]) / 2


# компания против рынка: показатель, как его назвать коротко, что хуже, база денег в днях, куда уходят деньги, ситуация
# из situacii.md
SRAVNENIE = (('marzha', 'Валовая маржа, %', 'валовая маржа', 'ниже', None, '', 'О3'),
             ('chistaya', 'Чистая маржа, %', 'чистая маржа', 'ниже', None, '', None),
             ('dni_pokupateley', 'Срок оплаты покупателями, дней', 'покупатели платят', 'дольше', 'vyruchka',
              'дольше ждут у покупателей', 'Д2'),
             ('dni_zapasov', 'Товар лежит, дней', 'товар лежит', 'дольше', 'sebestoimost', 'дольше лежат в товаре', 'Д5'),
             ('dni_postavshchikov', 'Отсрочка поставщиков, дней', 'отсрочка поставщиков', 'короче', 'sebestoimost',
              'раньше уходят поставщикам', 'Д1'))
RYNKA_MINIMUM = 3  # меньше трёх компаний — медиана ничего не говорит


def kompaniya_protiv_rynka(s, inn, rynok_m):
    """Компания на фоне рынка по последнему сданному году: (строки раздела сводки, строка короткого ответа).
    rynok_m — показатели последнего года компаний рынка (metriki_goda). Вывод считает код; деньги — оценка."""
    st = ['## Компания против рынка', '']
    try:
        time.sleep(PAUZA)
        dannye = girbo_dannye(s, inn)
    except SBOI_SETI:
        return st + ['Сравнения нет: ГИР БО не ответил по компании (ИНН %s) — повторите сбор позже.' % inn], \
            'сравнения нет: ГИР БО не ответил по компании'
    prichina, m = None, None
    if not dannye:
        prichina = 'отчётности компании (ИНН %s) в ГИР БО нет — не сдавала или освобождена' % inn
    elif not dannye[2]:
        prichina = 'карточка компании в ГИР БО есть, а сданных годовых отчётов нет'
    else:
        imya, _, gody, ryady = dannye
        god = gody[-1]
        m = metriki_goda(ryady, god)
        if m['vyruchka'] is None:
            prichina = 'в отчёте компании за %s нет выручки' % god
        elif m['vyruchka'] < VYRUCHKA_RYNKA:
            prichina = 'выручка компании за %s — %s млн ₽, меньше 10 млн: по такому отчёту дни и доли теряют смысл' % (
                god, _mln(m['vyruchka']))
    if prichina:
        return st + ['Сравнения нет: %s.' % prichina], 'сравнения нет: ' + prichina
    rynok_m = [x for x in rynok_m if (x['vyruchka'] or 0) >= VYRUCHKA_RYNKA]
    baza = {'vyruchka': m['vyruchka'], 'sebestoimost': _znach(ryady, '2120', god)}
    st += ['%s (ИНН %s), отчёт за %s, выручка %s млн ₽. Рынок — компании из таблицы выше с выручкой от 10 млн ₽ (%d), '
           'у каждой свой последний сданный год; дни больше 365 в рынок не идут.' % (
               imya or 'Компания', inn, god, _mln(m['vyruchka']), len(rynok_m)), '',
           '| Показатель | Компания | Рынок, медиана | Разброс | Компаний в расчёте | Вывод |', '|---|---|---|---|---|---|']
    huzhe, sravneno = [], 0
    for kl, podp, kratko, hudo_slovo, baza_kl, kuda, sit in SRAVNENIE:
        dni = kl.startswith('dni')
        fmt = _dn if dni else _proc
        ryad = [x[kl] for x in rynok_m if x[kl] is not None and (not dni or x[kl] <= 365)]
        ya = m[kl]
        if len(ryad) < RYNKA_MINIMUM:
            st.append('| %s | %s | мало данных (%d) | — | %d | не сравниваем |' % (podp, fmt(ya), len(ryad), len(ryad)))
            continue
        med = round(_mediana(ryad)) if dni else round(_mediana(ryad), 1)
        if ya is None:
            vyvod = 'в отчёте компании этой строки нет'
        else:
            sravneno += 1
            r = ya - med if dni else round(ya - med, 1)
            if not r:
                vyvod = 'как рынок'
            elif dni:
                vyvod = '%s рынка на %d дн.' % ('дольше' if r > 0 else 'короче', abs(r))
            else:
                vyvod = '%s рынка на %s п.п.' % ('выше' if r > 0 else 'ниже', _proc(abs(r)))
            if r and vyvod.startswith(hudo_slovo):
                kak = vyvod
                vyvod += ' — хуже рынка'
                if dni and baza[baza_kl]:
                    dengi = baza[baza_kl] / 365 * abs(r)
                    vyvod += '; оценка: %s млн ₽ %s (%s за год ÷ 365 × %d дн.)' % (
                        _mln(dengi), kuda, 'выручка' if baza_kl == 'vyruchka' else 'себестоимость', abs(r))
                    kak += ', оценка %s млн ₽' % _mln(dengi)
                if sit and not dni:  # маржа ниже рынка — ещё не О3: О3 — рост доли себестоимости, его видно по годам
                    vyvod += '; сверьте с ситуацией %s: растёт ли доля себестоимости' % sit
                    kak += ' — сверьте с %s' % sit
                elif sit:
                    vyvod += '; ситуация %s' % sit
                    kak += ' — ситуация %s' % sit
                huzhe.append('%s: %s' % (kratko, kak))
        st.append('| %s | %s | %s | %s–%s | %d | %s |' % (podp, fmt(ya), fmt(med), fmt(min(ryad)), fmt(max(ryad)),
                                                          len(ryad), vyvod))
    st += ['', 'Вывод считает программа: последний сданный год компании против медианы рынка. Дни — по остаткам на конец года, '
               'деньги — оценка: выручка за год (для товара и поставщиков — себестоимость) ÷ 365 × разница дней. '
               'Ситуация — строка из `situacii.md`: признак сверьте с файлами компании.']
    if huzhe:
        korotko = 'хуже рынка — ' + '; '.join(huzhe)
    elif sravneno:
        korotko = 'хуже рынка нет ни по одному показателю, где рынок посчитан'
    else:
        korotko = 'сравнения нет: у рынка мало компаний с отчётностью (нужно от %d)' % RYNKA_MINIMUM
    return st, korotko


def rynok(slova, let=2, svoy_inn=None, n=ZAYAVITELEY):
    """Кто ввозит товар (заявители деклараций ФСА) и как они живут: бухотчётность ГИР БО за два последних года —
    маржа, за сколько дней платят покупатели, сколько лежит товар, займы — и сообщения Федресурса. Метки модели и
    сигналы считает код по правилам; это прокси: компании возят не только этот товар, данные — годовые."""
    zapros = ' '.join(slova).strip()
    s = Set()
    items = _DEKLARACII.get((zapros, let))
    if items is None:
        segodnya = datetime.date.today()
        try:
            H = _fsa_vhod(s)
            items, _ = _fsa_poisk(s, H, {
                'columnsSearch': [{'name': 'productFullName', 'search': zapros, 'type': 0}],
                'regDate': {'minDate': (segodnya - datetime.timedelta(days=365 * let)).isoformat(),
                            'maxDate': segodnya.isoformat()}})
        except (urllib.error.URLError, OSError, ValueError) as e:
            raise Oshibka(12, 'NETWORK', 'ФСА не ответила: %s — повторите позже.' % e)
    zayaviteli = {}
    for x in items:
        inn = re.sub(r'\D', '', str(x.get('applicantInn') or ''))
        if not inn or inn == svoy_inn:
            continue
        z = zayaviteli.setdefault(inn, {'imya': _ochistit(x.get('applicantName')), 'n': 0, 'posl': '', 'izg': set(),
                                        'strany': set(), 'tovar': ''})
        z['n'] += 1
        z['posl'] = max(z['posl'], str(x.get('declDate') or '')[:10])
        z['izg'].add(_ochistit(x.get('manufacterName')))
        z['strany'].add(str(x.get('productOrig') or '').strip())
        z['tovar'] = z['tovar'] or _ochistit(x.get('productFullName'))
    for z in zayaviteli.values():
        z['rol'] = rol_po_deklaraciyam(z['strany'], z['izg'], z['imya'])
        z['izg'] = {yadro_imeni(i)[:40] or i[:40] for i in z['izg']}  # «ООО "ВОЛФУДС"» → «ВОЛФУДС», не обрубок формы
    posredniki = [(i, z) for i, z in zayaviteli.items() if RX_POSREDNIK.search(z['imya'])]
    ip = [(i, z) for i, z in zayaviteli.items() if len(i) == 12 and not RX_POSREDNIK.search(z['imya'])]
    kompanii = sorted(((i, z) for i, z in zayaviteli.items() if len(i) == 10 and not RX_POSREDNIK.search(z['imya'])),
                      key=lambda iz: (iz[1]['n'], iz[1]['posl']), reverse=True)[:n]
    papka = _papka('Рынок — %s' % _imya(zapros, 30))
    stroki, fayly, dni_rynka = [], [], []
    for inn, z in kompanii:
        time.sleep(PAUZA)
        try:
            dannye = girbo_dannye(s, inn)
        except SBOI_SETI:
            dannye = 'сеть'
        fed = ''
        try:
            time.sleep(PAUZA)
            _, fed = fedresurs_v_md(s, inn)
        except SBOI_SETI:
            fed = 'Федресурс не ответил'
        if not isinstance(dannye, tuple):
            stroki.append((z, inn, None, None, 'ГИР БО не ответил' if dannye == 'сеть' else 'отчётности в ГИР БО нет', [],
                           fed, None))
            continue
        imya, kart, gody, ryady = dannye
        z['imya'] = imya or z['imya']  # краткое имя ГИР БО («ООО "…"»), а не полная форма из декларации
        g1 = gody[-1] if gody else None
        g0 = gody[-2] if len(gody) > 1 else None
        m1 = metriki_goda(ryady, g1) if g1 else None
        m0 = metriki_goda(ryady, g0) if g0 else None
        model, sig = model_i_signaly(m1, m0) if m1 else ('годовой отчётности нет', [])
        if m1 and m1['dni_pokupateley'] is not None and (m1['vyruchka'] or 0) >= VYRUCHKA_RYNKA                 and m1['dni_pokupateley'] <= 365:
            dni_rynka.append(m1['dni_pokupateley'])
        st = _shapka('%s (ИНН %s) — бухотчётность и Федресурс' % (imya or z['imya'], inn), 'ФНС, ГИР БО', kart)
        st += ['По декларациям: **%s**. Деклараций на «%s» за %d года: %d, последняя %s; изготовители: %s; товар в '
               'декларации: «%s».' % (z['rol'], zapros, let, z['n'], z['posl'], '; '.join(sorted(z['izg'])),
                                      z['tovar'][:120]), '',
               '**Модель (по правилам программы, гипотеза):** %s.' % model]
        st += ['**Сигналы (гипотеза):** %s.' % '; '.join(sig) if sig else '**Сигналы:** нет.', '',
               '| Показатель | ' + ' | '.join(g for g in (g0, g1) if g) + ' |', '|---|' + '---|' * len([g for g in (g0, g1) if g])]
        for kl, podp, fmt in (('vyruchka', 'Выручка, млн ₽', _mln), ('marzha', 'Валовая маржа, %', _proc),
                              ('chistaya', 'Чистая маржа, %', _proc), ('dni_pokupateley', 'Срок оплаты покупателями, дней', _dn),
                              ('dni_zapasov', 'Товар лежит, дней', _dn), ('dni_postavshchikov', 'Отсрочка поставщиков, дней', _dn),
                              ('zaymy', 'Займы, млн ₽', _mln), ('kapital', 'Капитал, млн ₽', _mln), ('pribyl', 'Чистая прибыль, млн ₽', _mln)):
            st.append('| %s | %s |' % (podp, ' | '.join(fmt(m[kl]) for m in (m0, m1) if m)))
        st += ['', 'Строки отчёта, рубли:', '', '| Строка | ' + ' | '.join(gody[-2:]) + ' |', '|---|' + '---|' * len(gody[-2:])]
        for kod, nazv in STROKI_BO:
            if kod in ryady:
                st.append('| %s (%s) | %s |' % (nazv, kod, ' | '.join(_rub(ryady[kod][g]) if g in ryady[kod] else '—'
                                                                   for g in gody[-2:])))
        if any(m and m['dz_1240'] for m in (m0, m1)):
            st += ['', 'Дебиторская задолженность за год без строки 1230 взята из строки 1240 «финансовые и другие оборотные активы» — '
                       'так её показывает упрощённая отчётность.']
        st += ['', 'Дни — по остаткам на конец года к выручке или себестоимости года: оценка, а не средний срок. '
               'Компания продаёт не только этот товар. Федресурс: %s — https://fedresurs.ru/search/entity?code=%s' % (fed, inn)]
        fayly.append(_zapisat(os.path.join(papka, '%s %s.md' % (inn, _imya(imya or z['imya'], 35))), st))
        stroki.append((z, inn, m0, m1, model, sig, fed, kart))
    sv = _shapka('Рынок «%s» — кто ввозит и выпускает и как живёт' % zapros, 'Росаккредитация (декларации), ФНС ГИР БО '
                 '(бухотчётность), Федресурс', FSA + '/rds/declaration; ' + BO + '; https://fedresurs.ru')
    sv += ['| Компания (ИНН) | По декларациям | Товар в декларации | Деклараций | Выручка, млн ₽ | Валовая маржа, % | '
           'Чистая маржа, % | Оплата покупателями, дн. | Товар лежит, дн. | Займы, млн ₽ | Модель (гипотеза) | Сигналы (гипотеза) | '
           'Федресурс |', '|---|---|---|---|---|---|---|---|---|---|---|---|---|']
    for z, inn, m0, m1, model, sig, fed, kart in stroki:
        v = '%s → %s' % (_mln(m0['vyruchka']), _mln(m1['vyruchka'])) if m0 and m1 else _mln(m1['vyruchka']) if m1 else '—'
        sv.append('| %s (%s) | %s | %s | %d | %s | %s | %s | %s | %s | %s | %s | %s | %s |' % (
            z['imya'][:45], inn, z['rol'], z['tovar'][:50].replace('|', '/'), z['n'], v, _proc(m1 and m1['marzha']),
            _proc(m1 and m1['chistaya']),
            '%s → %s' % (_dn(m0['dni_pokupateley']), _dn(m1['dni_pokupateley'])) if m0 and m1 else _dn(m1 and m1['dni_pokupateley']),
            _dn(m1 and m1['dni_zapasov']), _mln(m1 and m1['zaymy']), model, '; '.join(sig) or '—', fed or '—'))
    if posredniki or ip:
        sv += ['', 'Не в таблице: посредники по сертификации — %s; предприниматели (бухотчётность не сдают) — %s.' % (
            '; '.join('%s (%s)' % (yadro_imeni(z['imya'])[:40], i) for i, z in posredniki) or '—',
            '; '.join('%s (%s)' % (z['imya'][:40], i) for i, z in ip) or '—')]
    protiv = None
    if svoy_inn:
        razdel, protiv = kompaniya_protiv_rynka(s, svoy_inn, [x[3] for x in stroki if x[3]])
        sv += [''] + razdel
    if dni_rynka:
        d = sorted(dni_rynka)
        med = round(_mediana(d))
        sv += ['', '## Что это значит для компании', '',
               '- Покупатели платят этим компаниям (с выручкой от 10 млн ₽, %d из таблицы) за %d–%d дней, в середине — '
               '%d. Чтобы продавать тем же покупателям, придётся давать похожую отсрочку: деньги в отсрочке = выручка в '
               'день × дни. Дни — по остаткам на конец года: оценка, не договорный срок.' % (len(d), d[0], d[-1], med),
               '- Сравните со сроком оплаты в своих договорах и в документах закупок: короче рыночного — это канал, где '
               'деньги возвращаются быстрее.']
    sv += ['', 'Факты — строки бухотчётности и декларации. Модель и сигналы — гипотезы по правилам программы, числа — внутри '
               'них. Маржа валовая — выручка минус себестоимость; чистая — прибыль к выручке. «Ввозит» или «выпускает» — '
               'по стране происхождения в декларациях. Компании продают не только этот товар, данные годовые, дни — по '
               'остаткам на конец года.']
    fayl = _zapisat(os.path.join(papka, 'сводка рынка — %s.md' % _seychas()[:10]), sv)
    korotko = ['Рынок «%s»: с бухотчётностью — %d, заявителей деклараций — %d. Метки ниже — гипотезы по правилам программы, '
               'не факты: человеку — со словом «гипотеза» и числами.' % (
                   zapros, len([x for x in stroki if x[3]]), len(zayaviteli))]
    # «гипотеза» — только у метки по правилам; «отчёта нет», «выручка меньше 10 млн» — не метка, а факт об отчёте
    metka = lambda m1, model: m1 is not None and not model.startswith('выручка меньше')  # noqa: E731
    korotko += ['- %s (%s), %s: %s%s%s' % (z['imya'][:40], inn, z['rol'], 'гипотеза — ' if metka(m1, model) else '',
                                            model, ('; ' + '; '.join(sig)) if sig else '')
                for z, inn, m0, m1, model, sig, fed, kart in stroki]
    if dni_rynka:
        korotko.append('Покупатели платят им (компаниям с выручкой от 10 млн ₽) за %d–%d дней.' % (min(dni_rynka),
                                                                                                    max(dni_rynka)))
    if protiv:
        korotko.append('Компания против рынка (раздел в сводке): %s.' % protiv)
    return '\n'.join(korotko + ['', 'Сводка: ' + fayl.replace(os.sep, '/'), 'Карточки компаний: ' +
                                papka.replace(os.sep, '/')] + _primechanie())


# ---------- всё разом (правило П9: цепочку собирает код, а не модель) ----------

SBOI_SETI = (urllib.error.URLError, OSError, ValueError)


def sobrat(inn, slova, zakupok=2):
    """Компания и её рынок одним вызовом: реестры по ИНН (с декларациями компании) → закупки по словам о товаре →
    свежие закупки 223-ФЗ целиком (документы, протоколы) → декларации ФСА по товару. Упал один источник — остальные
    идут, в сводке сказано, что не ответило. Капча ФНС останавливает всё: дальше — человек."""
    chasti, nomera = [], []
    for zag, fn in (('Компания', lambda: kompaniya(inn)),
                    ('Закупки по товару', lambda: _zakupki_i_nomera(slova, nomera))):
        try:
            chasti.append((zag, fn()))
        except Oshibka as o:
            if o.slovo == 'CAPTCHA' or o.kod == 10 and zag == 'Компания':
                raise
            chasti.append((zag, 'не получилось: %s' % o.tekst))
        except SBOI_SETI as e:
            chasti.append((zag, 'не получилось: источник не ответил (%s)' % type(e).__name__))
    for n in nomera[:zakupok]:
        try:
            chasti.append(('Закупка %s' % n, zakupka(n)))
        except Oshibka as o:
            chasti.append(('Закупка %s' % n, 'не получилось: %s' % o.tekst))
        except SBOI_SETI as e:
            chasti.append(('Закупка %s' % n, 'не получилось: ЕИС не ответила (%s)' % type(e).__name__))
    try:
        chasti.append(('Рынок товара (ФСА)', deklaracii(slova)))
    except Oshibka as o:
        chasti.append(('Рынок товара (ФСА)', 'не получилось: %s' % o.tekst))
    except SBOI_SETI as e:
        chasti.append(('Рынок товара (ФСА)', 'не получилось: ФСА не ответила (%s)' % type(e).__name__))
    zag = 'Кто ввозит и выпускает товар и как живёт (ГИР БО, Федресурс)'
    try:
        chasti.append((zag, rynok(slova, svoy_inn=re.sub(r'\D', '', str(inn)))))
    except Oshibka as o:
        chasti.append((zag, 'не получилось: %s' % o.tekst))
    except SBOI_SETI as e:
        chasti.append((zag, 'не получилось: источник не ответил (%s)' % type(e).__name__))
    st = ['# Сводка из открытых источников — ИНН %s, товар «%s»' % (inn, ' '.join(slova)), '',
          'Собрано: %s. Всё ниже — из открытых госреестров (ФНС, ГИР БО, Федресурс, ЕИС, ФСА); у каждого файла — адрес '
          'и время. Своих данных у навыка нет.' % _seychas(), '']
    for zag, tekst in chasti:
        st += ['## %s' % zag, '', tekst, '']
    fayl = _zapisat(os.path.join(_papka(), 'сводка — %s — %s.md' % (re.sub(r'\D', '', str(inn)), _seychas()[:10])), st)
    return '\n'.join(st[2:] + ['Сводка: ' + fayl.replace(os.sep, '/')])


def _zakupki_i_nomera(slova, nomera):
    tekst = zakupki(slova)
    # свежие закупки 223-ФЗ, кроме отменённых — в порядке выдачи (свежие сверху)
    for m in re.finditer(r'^- (\d{11}) · .*· ([^·\n]+)$', tekst, re.M):
        if 'отмен' not in m.group(2).lower():
            nomera.append(m.group(1))
    return tekst
