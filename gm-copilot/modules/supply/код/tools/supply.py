# -*- coding: utf-8 -*-
"""Запрос поставщикам — инструмент навыка: пакет запроса цены с двумя стопами, черновики писем, учёт ответов,
разбор ответов в одну форму, сравнение по разрывам и запись выбора закупщика. Только стандартная библиотека, в сеть
не ходит, писем не отправляет.

    python supply.py new <номер> [flag=<файл отметки>]  папка события и заготовка zapros.json; с отметкой «вина
                                                        поставщика» — запрос на другого поставщика (отметка подтверждена)
    python supply.py package <номер>                    стопы (ревизия, гриф), спрос, пропуски, кандидаты, пакет
    python supply.py release <номер> otvet=- [name=-]             выпуск пакета закупщиком: голое «да» и имя
    python supply.py draft <номер>                      черновик письма каждому поставщику (отправляет человек)
    python supply.py track <номер> [new_due=<дата>]     учёт ответов, дни просрочки, черновики напоминаний
    python supply.py track <номер> inn=<ИНН> status=sent|chased|extended|declined date=<дата> text=-
    python supply.py ingest <номер> <ИНН>               ответ поставщика → предложение по договору, пропуски
    python supply.py compare <номер>                    сравнение по разрывам, готовность, рекомендация
    python supply.py decide <номер> decision=award supplier=<ИНН> text=- [name=-] [otvet=-]   запись
                                                        выбора: программа повторяет решение, записывает на «да»
    python supply.py check <номер> <файл|->             письмо готово к показу? запретного внутри нет

«ключ=-» — слова человека стандартным вводом (6.6.1): heredoc оболочки (<<'OTVET' … OTVET), один ввод на команду;
недостающее (имя, «да») программа спрашивает следующим ходом и помнит сказанное. Служебного файла нет — путь
такого файла утекал человеку. Прежний ключ файла («@ключ» — файл слов в служебной папке) программа понимает, но не
предлагает; имя можно и прямо: name="Фамилия Имя".

Ответ — строка `SP <код> <слово> <файл>`, подробности — в файле ответа (для модели, не для человека). Коды: 0 — готово; 10 — вход не
принят или стоп, ничего не записано; 11 — неверный вызов; 12 — файл или папка недоступны; 14 — сбой.

Папка данных — `База-знаний-продукта/_Моды/supply/`, если база знаний есть, иначе `.supply/`; в ней папка события
`<номер>/`: zapros.json (запрос, пишет модель по словам закупщика), ход.json (состояние, пишет код), пакет.md,
письма.md, напоминания.md, ответ-<ИНН>.md (ответ поставщика как пришёл), карточка-<ИНН>.md (выписки слово в слово),
предложение-<ИНН>.json (договор gm-copilot/contracts/supplier-bid.md), переоформление-<ИНН>.md, сравнение.md,
сравнение.json, варианты-для-сравнения.csv (таблица вариантов для модуля trade-study), выбор.json, выборы.jsonl,
учёт.json (кому запрос ушёл и срок ответа — для «Предприятия сегодня»).

Что держит код, а не модель: два стопа до сборки пакета; цена действующего поставщика, целевая цена и чужие имена не
попадают ни в пакет, ни в письма; письмо — черновик, отправку записывают только со слов закупщика и с его датой;
молчание — не отказ; ответ переносится дословно, цена партии не делится на штуки; пропуски поля считает код;
сравнение по каждому разрыву отдельно, без пересчёта между разрывами и валютами; НДС — по признаку «НДС к вычету»;
выбор записывается только после показанного сравнения, словами, где назван поставщик, и с именем.

Логика — по образцу открытого набора навыков для производства (Apache 2.0).
"""
import calendar
import csv
import datetime
import hashlib
import io
import json
import os
import re
import sys

ZDES = os.path.dirname(os.path.abspath(__file__))
if ZDES not in sys.path:
    sys.path.insert(0, ZDES)

import razbor as RZ  # noqa: E402  числа, даты и таблицы — общий разбор набора (Z здесь — сама закупка)
import vid_zakupki as VZ  # noqa: E402  документы для людей — «Документы/Закупки»

VERSIYA = '0.2'
KONTRAKT = '1+ru.5'   # 1+ru.5 — запись учёта ответов учёт.json для «Предприятия сегодня» и «что дальше»
BAZA = 'База-знаний-продукта'
PAPKA_BAZY = os.path.join(BAZA, '_Моды', 'supply')
ZAPASNAYA = '.supply'
ZAPROS, HOD, PAKET, PISMA, NAPOMINANIYA = 'zapros.json', 'ход.json', 'пакет.md', 'письма.md', 'напоминания.md'
SRAVNENIE, SRAVNENIE_J, VARIANTY = 'сравнение.md', 'сравнение.json', 'варианты-для-сравнения.csv'
VYBOR, ISTORIYA, UCHET = 'выбор.json', 'выборы.jsonl', 'учёт.json'
SEGODNYA = None  # тесты подставляют дату; иначе — сегодняшняя
SEYCHAS = None   # тесты подставляют «сейчас» (datetime с поясом) — для правила «из будущего»
REZHIMY = ('свободная', '223', '44')
ODOBREN = ('approved', 'approved_single_source')
VALYUTA_TEKST = {'RUB': 'руб.', 'USD': 'долл. США', 'EUR': 'евро', 'CNY': 'юаней'}
ODOBRENIE_TEKST = {'approved': 'одобрен', 'approved_single_source': 'одобрен, единственный',
                   'not_confirmed_approved': 'не подтверждён как одобренный'}
DOLZHNOSTI = ('директор', 'руководитель', 'начальник', 'главный', 'заместитель', 'технолог', 'инженер', 'менеджер',
              'закупщик', 'снабженец', 'я', 'мы', 'пользователь')
PUSTO = ('', '—', '–', '-', 'не указано', 'не указана', 'не указан', 'нет данных', 'н/д', '?')
MOZHNO, ZADERZHANO, KONEC = 'МОЖНО ОТПРАВЛЯТЬ', 'ЗАДЕРЖАНО', '=== КОНЕЦ ==='
SLUZHEBNYE = ('Поставщик', 'ИНН', 'Получен', 'Как получен', 'Источник')
POLYA = ('Валюта', 'НДС', 'Срок первой партии', 'Срок серийной партии', 'Оснастка', 'Оснастка в цене', 'Чья оснастка',
         'Минимальная партия', 'Цена действует', 'Базис поставки', 'Требования к качеству')
POVTORNYE = ('Исключение по требованиям', 'Прочее исключение')
KAK_POLUCHEN = {'письмо': 'email', 'файл': 'pdf', 'таблица': 'spreadsheet', 'вставлено': 'pasted'}
PODSKAZKI = {
    'Поставщик': 'название компании', 'ИНН': 'ИНН', 'Валюта': 'валюта цен',
    'НДС': 'ставка НДС или «не облагается» с основанием',
    'Срок первой партии': 'срок от названного события, например «… рабочих дней от получения деталей»',
    'Срок серийной партии': 'то же для серийных партий',
    'Оснастка': 'цена разовой оснастки отдельно от цены детали или «не нужна»',
    'Оснастка в цене': 'да или нет', 'Чья оснастка': 'чья оснастка после заказа',
    'Минимальная партия': 'количество с единицей', 'Цена действует': 'до какой даты',
    'Базис поставки': 'доставка или самовывоз, условия',
    'Требования к качеству': 'принимаете все или с исключениями',
    'Исключение по требованиям': 'по строке на каждое исключение',
    'Прочее исключение': 'по строке на каждую оговорку',
}
TOVAR_POLYA = ('payment', 'freight', 'packaging', 'liability', 'tooling_ownership')
TOVAR_IMENA = {'payment': 'Оплата', 'freight': 'Доставка', 'packaging': 'Упаковка', 'liability': 'Ответственность',
               'tooling_ownership': 'Оснастка'}
GRIF_RX = re.compile(r'\bДСП\b|для служебного пользования|секретно|особой важности|двойного назначения|гостайн'
                     r'|государственн\w+ тайн|\bГОЗ\b', re.I)
PRIKAZ_RX = re.compile(r'(?:^|[^а-яё])(?:выпусти|отправь|отправьте|разошли|подпиши)(?:[^а-яё]|$)', re.I)
OTPRAVIL_RX = re.compile(r'отправил|отправила|отправили|отправлено|выслал|выслала|выслали|послал|послала|послали|'
                         r'разослал|разослала|разослали|ушло|ушли|ушёл|ушел', re.I)
NE_OTPRAVIL_RX = re.compile(r'(?:^|[^а-яё])(?:не|нет)\s+(?:\w+\s+)?(?:отправ|выслал|послал|разослал|ушл|уш[её]л)')
ORG_RX = re.compile(r'^(?:ООО|ОАО|ЗАО|ПАО|АО|ИП|НАО|ООО\s+ПК|ООО\s+НПП)\s+', re.I)
STOP_SLOVA = ('поставщик', 'компания', 'завод', 'сервис', 'группа', 'производство', 'торговый', 'предприятие')
UTECHKA_PISMO_RX = re.compile(r'конкурент|други\w*\s+(?:предложени|участник|поставщик|заявк)|остальн\w*\s+участник|'
                              r'уже\s+ответил|последн\w*\s+(?:из|кто|ответ)|\d+\s+(?:ответ|предложени|заявк)', re.I)


class Otkaz(Exception):
    def __init__(self, kod, slovo, tekst):
        Exception.__init__(self, tekst)
        self.kod, self.slovo, self.tekst = kod, slovo, tekst


# ---------------------------------------------------------------- вывод, места, файлы

def _otvet(kod, slovo, tekst):
    try:
        os.makedirs(ZAPASNAYA, exist_ok=True)
    except OSError as e:
        print('SP 12 ENV — в рабочую папку нельзя писать: %s' % e)
        return 12
    p = os.path.join(ZAPASNAYA, 'otvet.md')
    with open(p, 'w', encoding='utf-8', newline='\n') as f:
        f.write(tekst.rstrip() + '\n')
    print('SP %d %s %s' % (kod, slovo, p.replace(os.sep, '/')))
    return kod


def papka_moda(kb, imya):
    """Папка данных мода imya. Данные уже лежат в базе знаний — там; нет, а лежат в запасной «.<мод>» рабочей
    папки — там: база знаний появилась позже, и записанное раньше не пропадает (проверка Fable 07.12: цех отвечал
    «Выгрузок нет», когда «Старт» уже завёл папку базы); данных нет нигде — в базе знаний, если она есть, иначе
    запасная. Одно правило у всех модулей производства: каждый находит папку другого так же."""
    v_baze, zapas = os.path.join(kb, '_Моды', imya), '.' + imya
    if os.path.isdir(v_baze):
        return v_baze
    if os.path.isdir(zapas) and any(n != 'otvet.md' and not n.endswith('.tmp') for n in os.listdir(zapas)):
        return zapas
    return v_baze if os.path.isdir(kb) else zapas


def koren():
    return papka_moda(BAZA, os.path.basename(PAPKA_BAZY))


def _put(p):
    return p.replace(os.sep, '/')


def papka(ref, sozdat=False):
    r = str(ref or '').strip()
    if not r or re.search(r'[\\/:*?"<>|]|^\.|\.\.', r) or len(r) > 60:
        raise Otkaz(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: номер события «%s» — короткое имя без / \\ : * ? " < > | и без '
                                 'точки в начале, например ЗК-2026-031.' % r)
    p = os.path.join(koren(), r)
    if sozdat:
        try:
            os.makedirs(p, exist_ok=True)
        except OSError as e:
            raise Otkaz(12, 'ENV', 'СКАЖИ ЧЕЛОВЕКУ дословно:\n«Папку события нельзя создать: %s.»\n\nБольше ничего '
                                   'не делай.' % e)
    elif not os.path.isdir(p):
        raise Otkaz(10, 'NOEVENT', 'ТВОЯ РАБОТА: события «%s» нет (%s). Начни с команды `new %s`.' % (r, _put(p), r))
    return p


def _seychas():
    return datetime.datetime.now().astimezone().isoformat(timespec='seconds')


def _segodnya():
    return SEGODNYA or datetime.date.today()


def _budushchaya(t):
    """Дата или время из будущего — правило набора (razbor.iz_budushchego): время с поясом — позже «сейчас»; дата без
    часов — позже сегодняшней в UTC+14 (пояс площадки закупке не известен). Машина по Москве (+03), поставщик и площадка
    по Самаре (+04): письмо в 00:20 по их часам — это 23:20 по машине, а не завтра; их дата «17.12» в 23:30 16.12 по
    машине — уже сегодня."""
    return RZ.iz_budushchego(t, None, SEYCHAS or SEGODNYA)


def _poluchen_iz_budushchego(received_at, d):
    """Дата получения из будущего: время получения с поясом — со «сейчас», иначе дата (_budushchaya)."""
    if not d:
        return False
    return _budushchaya(RZ.vremya(received_at) if 'T' in (received_at or '') else d)


def _zapisat(p, tekst):
    tmp = p + '.tmp'
    with open(tmp, 'w', encoding='utf-8', newline='\n') as f:
        f.write(tekst)
    os.replace(tmp, p)


def _zapisat_json(p, obj):
    _zapisat(p, json.dumps(obj, ensure_ascii=False, indent=1) + '\n')


def _json(p):
    try:
        with open(p, encoding='utf-8-sig') as f:
            return json.load(f)
    except OSError as e:
        raise Otkaz(12, 'NOFILE', 'ТВОЯ РАБОТА: файл %s не открывается: %s.' % (_put(p), e.strerror))
    except ValueError as e:
        raise Otkaz(10, 'BADJSON', 'ТВОЯ РАБОТА: файл %s — не JSON (%s). Исправь запятые и кавычки и повтори команду.'
                    % (_put(p), e))


def _tekst(p):
    try:
        with open(p, encoding='utf-8-sig') as f:
            return f.read()
    except OSError as e:
        raise Otkaz(12, 'NOFILE', 'ТВОЯ РАБОТА: файл %s не открывается: %s.' % (_put(p), e.strerror))
    except UnicodeDecodeError:
        raise Otkaz(10, 'ENCODING', 'ТВОЯ РАБОТА: файл %s не в UTF-8 — сохрани его в UTF-8 и повтори.' % _put(p))


def otpechatok(obj):
    return hashlib.sha256(json.dumps(obj, ensure_ascii=False, sort_keys=True).encode('utf-8')).hexdigest()[:16]


# Записи, которые пишет и читает сама программа. Файл модели сюда не кладётся: экзамен 05.12 в модуле качества —
# модель записала свой файл поверх записи программы, и программа упала на KeyError.
SVOI_ZAPISI_RX = re.compile(r'^(?:ход|выбор|сравнение)\.json$|^выборы\.jsonl$|^предложение-\d+(?:-\d+)?\.json$')
POLYA_PREDLOZHENIYA = ('bid_ref', 'supplier_inn', 'supplier_name', 'approval_status', 'currency', 'vat_rate',
                       'vat_status', 'breaks', 'tooling_price', 'moq', 'moq_uom', 'validity_until',
                       'quality_clause_acceptance', 'clause_exceptions', 'exceptions', 'conformance', 'fields_missing')


def svoya_zapis(p):
    """Путь ведёт в запись программы — в папке события под папкой данных модуля?"""
    try:
        r = os.path.normcase(os.path.realpath(p))
        for k in (PAPKA_BAZY, ZAPASNAYA):
            k = os.path.normcase(os.path.realpath(k))
            if r.startswith(k + os.sep) and SVOI_ZAPISI_RX.match(os.path.basename(r)):
                return True
    except (OSError, ValueError):
        return False
    return False


def _zapis_programmy(p, celaya, chto, chelovek, novoe_imya, dalshe):
    """Запись программы. Не JSON или не того вида — понятный отказ, а не сбой и не «исправь запятые»: свою запись
    модель руками не чинит."""
    try:
        with open(p, encoding='utf-8-sig') as f:
            d = json.load(f)
    except OSError as e:
        raise Otkaz(12, 'NOFILE', 'ТВОЯ РАБОТА: файл %s не открывается: %s.' % (_put(p), e.strerror))
    except ValueError:
        d = None
    try:
        ok = isinstance(d, dict) and celaya(d)
    except (KeyError, TypeError, AttributeError, IndexError, ValueError):
        ok = False
    if not ok:
        raise Otkaz(12, 'STATE', 'СКАЖИ ЧЕЛОВЕКУ дословно:\n«%s испорчена — похоже, поверх неё записан другой файл. '
                                 '%s»\n\nЗатем: файл %s не правь и не удаляй — переименуй его в %s и %s'
                    % (chto, chelovek, _put(p), novoe_imya, dalshe))
    return d


def _hod(P):
    p = os.path.join(P, HOD)
    if not os.path.isfile(p):
        return {'suppliers': {}}
    ref = os.path.basename(P)
    return _zapis_programmy(
        p, lambda d: isinstance(d.get('suppliers'), dict) and all(isinstance(z, dict) for z in d['suppliers'].values()),
        'Запись хода запроса по событию %s' % ref,
        'Отметки о выпуске пакета и об отправке писем из неё не читаются — их нужно внести заново.', 'ход-испорчен.json',
        'пройди событие заново с `package %s`: выпуск — словами закупщика, отправку писем отметь по его словам.' % ref)


def _predlozhenie(P, inn):
    p = os.path.join(P, 'предложение-%s.json' % inn)
    return _zapis_programmy(
        p, lambda d: all(k in d for k in POLYA_PREDLOZHENIYA) and d['supplier_inn'] == inn and isinstance(
            d['breaks'], list) and int(str(d['bid_ref']).rsplit('/', 1)[1]) > 0,
        'Запись ответа поставщика с ИНН %s' % inn, 'Соберу её заново из его ответа.', 'предложение-%s-испорчено.json'
        % inn, 'выполни `ingest %s %s` — программа соберёт запись заново из ответа и карточки.'
        % (os.path.basename(P), inn))


def _vybor(P):
    ref = os.path.basename(P)
    return _zapis_programmy(
        os.path.join(P, VYBOR), lambda d: all(isinstance(d.get(k), str) for k in ('decision', 'decided_by',
                                                                                   'decided_at')),
        'Запись выбора поставщика по событию %s' % ref, 'Выбор нужно записать заново.', 'выбор-испорчен.json',
        'снова `compare %s`, затем вопрос о выборе из его ответа.' % ref)


def _hod_zapisat(P, H):
    _zapisat_json(os.path.join(P, HOD), H)


def _uchet_zapisat(P, Z, H):
    """Запись учёта ответов (договор supplier-bid, раздел «Учёт ответов»): кому и когда запрос ушёл со слов
    закупщика, срок ответа (общий и продлённый у поставщика), письменный отказ. Кто ответил, читающий видит по
    предложениям; молчание — не отказ. Пишется при каждой отметке track."""
    out = []
    for c in _priglasheny(Z):
        z = H['suppliers'].get(c['inn']) or {}
        out.append({'inn': c['inn'], 'name': c.get('name') or None, 'sent_at': z.get('sent_at') or None,
                    'due': z.get('extended_to') or None, 'declined': z.get('status') == 'отказался'})
    _zapisat_json(os.path.join(P, UCHET), {
        'contract': 'supplier-bid', 'contract_version': KONTRAKT, 'event_ref': Z['event_ref'],
        'site': Z.get('site') or None, 'response_due': _data(Z.get('response_due')).isoformat()
        if _data(Z.get('response_due')) else None, 'rfq_issued_at': H.get('rfq_issued_at') or None,
        'suppliers': out, 'written_at': _seychas()})


RX_VVOD = re.compile(r'^@([A-Za-z][A-Za-z0-9_-]{0,39})$')
METKA = 'OTVET'
_VVOD = []


def _standartnyy_vvod():
    """Стандартный ввод (читается один раз за вызов). Ввода нет или он с клавиатуры — пусто, а не ожидание без конца;
    не UTF-8 — None."""
    if not _VVOD:
        if sys.stdin is None or sys.stdin.isatty():
            b = b''
        else:
            b = sys.stdin.buffer.read() if hasattr(sys.stdin, 'buffer') else sys.stdin.read().encode('utf-8')
        try:
            _VVOD.append(b.decode('utf-8-sig').replace('\r\n', '\n'))
        except UnicodeDecodeError:
            _VVOD.append(None)
    return _VVOD[0]


def _v_vvod(komanda, chto='его слова как есть'):
    """Как передать слова человека: дословно стандартным вводом (6.6.1), без файла: путь служебного файла утекал
    человеку (экзамен 6.6)."""
    return ("Его ответ передай программе дословно, стандартным вводом, без файла: `%s <<'%s'`, следом %s, последней "
            "строкой %s." % (komanda, METKA, chto, METKA))


def _vvod(value, klyuch='text'):
    """«-» — стандартный ввод; «@ключ» — прежний файл .backlog/vvod/<ключ>.txt рабочей папки (понимается, не
    предлагается): слова человека не идут через оболочку."""
    if value == '-':
        t = _standartnyy_vvod()
        if t is None or not t.strip():
            raise Otkaz(10, 'NOINPUT', 'ТВОЯ РАБОТА: слов человека для %s= нет — стандартный ввод %s. Ничего не '
                                       'записано. Повтори команду и передай их так: `… %s=- <<\'%s\'`, следом его '
                                       'слова как есть, последней строкой %s.' % (
                                           klyuch, 'не в UTF-8' if t is None else 'пуст', klyuch, METKA, METKA))
        return t.strip()
    m = RX_VVOD.match(value or '')
    if not m:
        return value
    p = os.path.join('.backlog', 'vvod', m.group(1) + '.txt')
    try:
        with open(p, 'rb') as f:
            b = f.read()
    except OSError:
        raise Otkaz(10, 'VVOD', 'ТВОЯ РАБОТА: слов человека для %s= нет. Передай их стандартным вводом: `… %s=- '
                                '<<\'%s\'`, следом его слова как есть, последней строкой %s.' % (
                                    klyuch, klyuch, METKA, METKA))
    try:
        t = b.decode('utf-16') if b[:2] in (b'\xff\xfe', b'\xfe\xff') else b.decode('utf-8-sig')
    except UnicodeDecodeError:
        raise Otkaz(10, 'VVOD', 'ТВОЯ РАБОТА: слова человека для %s= пришли не в UTF-8 — передай их стандартным '
                                'вводом: `… %s=- <<\'%s\'`.' % (klyuch, klyuch, METKA))
    return t.replace('\r\n', '\n').strip()


def _kv(args):
    out = {}
    minus = [a.split('=', 1)[0].strip() for a in args if '=' in a and a.split('=', 1)[1].strip() == '-']
    if len(minus) > 1:
        raise Otkaz(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: стандартный ввод в команде один, а «-» стоит у %s. Передай одно; '
                                 'недостающее программа спросит сама.' % ', '.join(minus))
    for a in args:
        if '=' not in a:
            raise Otkaz(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: «%s» — нужно ключ=значение, например text=-.' % a)
        k, v = a.split('=', 1)
        k, v = k.strip(), v.strip()
        out[k] = _vvod(v, k) if v == '-' or RX_VVOD.match(v) else v.strip('"«»').strip()
    return out


# ---------------------------------------------------------------- согласие и имя (одно правило набора)

DA_SLOVA = ('да', 'согласен', 'согласна', 'подтверждаю', 'утверждаю')
NET_RX = re.compile(r'^(?:нет|пока\s+нет|позже|отказ\w*)(?:[^а-яё]|$)|^не\s+(?:выпуска|годит|соглас|бер|будем|'
                    r'отправ|надо|нужн)', re.I)
OTRICANIE_RX = re.compile(r'(?:^|[^а-яё])(?:не|нет|ни)(?:[^а-яё]|$)|отказ|против')
NE_IMYA = DOLZHNOSTI + ('мастер', 'бригадир', 'оператор', 'наладчик', 'кладовщик', 'бухгалтер', 'экономист',
                        'продолжай', 'давай', 'да', 'нет', 'ок', 'окей', 'не', 'скажу', 'знаю', 'отк')
SLOVO_IMENI = r'[А-ЯЁA-Z][а-яёa-z]+(?:-[А-ЯЁA-Z][а-яёa-z]+)?'
INICIAL = r'[А-ЯЁA-Z]\.'


def soglasie(t):
    """'да' — голое «да» или прямой синоним, знаки препинания можно; 'нет' — отказ словами; None — всё остальное:
    не согласие, вопрос повторяется («да, но …», «наверное да», «продолжай», «да?»)."""
    s = re.sub(r'[\s.!,;:…]+', ' ', _norm(t)).strip()
    if s in DA_SLOVA:
        return 'да'
    if NET_RX.search(s):
        return 'нет'
    return None


def imya_cheloveka(t):
    """Фамилия и имя (или фамилия с инициалами), после запятой можно должность. Должность, слово согласия,
    местоимение, отказ назваться — не имя."""
    golova = str(t or '').split(',')[0].strip()
    slova = re.sub(r'\.\s*(?=[А-ЯЁA-Z]\.)', '. ', golova).split()
    if not 2 <= len(slova) <= 3 or not re.fullmatch(SLOVO_IMENI, slova[0]):
        return False
    if any(_norm(x).strip('.') in NE_IMYA for x in slova):
        return False
    return all(re.fullmatch(SLOVO_IMENI, x) or re.fullmatch(INICIAL, x) for x in slova[1:])


# ---------------------------------------------------------------- числа и даты

def den(x):
    """Деньги и количества так, как пишет человек: 14 500, 41,50."""
    if x is None:
        return '—'
    if float(x).is_integer():
        t = '{:,.0f}'.format(x)
    else:
        t = '{:,.2f}'.format(x)
    t = t.replace(',', ' ').replace('.', ',')
    return t.replace('-', '−') if x < 0 else t


def _data(s):
    """Первая дата в тексте (ГГГГ-ММ-ДД или ДД.ММ.ГГГГ) по общему разбору; нет или такой даты нет — None."""
    s = str(s or '').strip()
    m = re.search(r'\d{4}-\d{2}-\d{2}', s) or re.search(r'\d{1,2}\.\d{1,2}\.\d{4}', s)
    if not m:
        return None
    try:
        return RZ.data(m.group(0))
    except RZ.Otkaz:
        return None


def _na(s):
    """Дата «данные на …» как названа; позже сегодняшней — с пометкой: такой дате не доверяю и от неё не считаю."""
    s = str(s or '').strip()
    d = _data(s)
    if d and _budushchaya(d):
        return '%s — эта дата позже сегодняшней (%s), ей не доверяю' % (s, _segodnya().isoformat())
    return s


def _na_vneshne(x, propuski, chego):
    """Дата «данные на» для пакета поставщикам: дата позже сегодняшней поставщику не идёт («дата не подтверждена»),
    а закупщику — строкой в «Чего нет»."""
    s = str(x.get('as_of') or '').strip()
    d = _data(s)
    if d and _budushchaya(d):
        propuski.append(('дата %s' % chego, 'указана %s — позже сегодняшней (%s), ей не доверяю' % (
            s, _segodnya().isoformat()), 'выгрузка из 1С с датой выгрузки'))
        return 'дата не подтверждена'
    return s


def _bez_dat(s):
    s = re.sub(r'\d{4}-\d{2}-\d{2}(?:[T ][\d:]+)?(?:\s*[+-]\d{2}:?\d{2})?', ' ', s)
    return re.sub(r'\d{1,2}\.\d{1,2}\.\d{2,4}', ' ', s)


def _chisla_teksta(t):
    """Числа текста по общему правилу набора (razbor.py): [(начало, конец, значение, причина отказа)]. Спорное
    («1.234» — тысяча или дробь?) — без значения, с причиной: его не берём и не угадываем."""
    return [(n.nachalo, n.konec, n.znachenie, n.otkaz) for n in RZ.najti_chisla(t, s_datami=True)]


def chisla(s):
    return [x for _, _, x, otk in _chisla_teksta(_bez_dat(str(s or ''))) if not otk]


def spornye(s):
    """Спорные числа текста («1,250» — тысяча двести пятьдесят или 1,25?): их нельзя ни взять, ни выбросить молча —
    в строке со спорным числом цена неясна (проверка Fable 07.12: «1,250 руб. (оплата 30 дней)» давало цену 30)."""
    return [t for t in RZ.najti_chisla(_bez_dat(str(s or '')), s_datami=True) if t.otkaz]


def kolichestvo(v, desyatichnaya=None):
    """Количество из ячейки выгрузки по общему правилу: «1 234,5», «(5)» — сторно, минус; «120 шт» — 120. Пусто или
    без числа — None; спорное («1.234») — RZ.Otkaz с причиной. desyatichnaya — знак дроби столбца (znaki_stolbcov):
    «100,000» из 1С читается по нему."""
    return RZ.pervoe_chislo(v, desyatichnaya)


def _plus_mesyacy(d, n):
    m = d.month - 1 + n
    g, m = d.year + m // 12, m % 12 + 1
    return datetime.date(g, m, min(d.day, calendar.monthrange(g, m)[1]))


def _plus_rabochie(d, n):
    while n > 0:
        d += datetime.timedelta(days=1)
        if d.weekday() < 5:
            n -= 1
    return d


def _norm(s):
    s = str(s or '').lower().replace('ё', 'е')
    s = re.sub(r'[«»“”„"\']', '"', s)
    s = re.sub(r'[–—−]', '-', s)
    return re.sub(r'[\s\u00a0\u202f]+', ' ', s).strip()


# ---------------------------------------------------------------- единицы

# слово единицы → (как пишем, мера, сколько базовых единиц меры); пересчёт — только внутри одной меры и точно
EDINICY = (
    (r'шт\w*|штук\w*|ед|единиц\w*', 'шт', 'шт', 1),
    (r'компл\w*', 'компл', 'компл', 1),
    (r'кг|килограмм\w*', 'кг', 'масса', 1),
    (r'т|тн|тонн\w*', 'т', 'масса', 1000),
    (r'г|гр|грамм\w*', 'г', 'масса', 0.001),
    (r'мм|миллиметр\w*', 'мм', 'длина', 0.001),
    (r'см|сантиметр\w*', 'см', 'длина', 0.01),
    (r'м|п\.\s*м|пог\.?\s*м|метр\w*', 'м', 'длина', 1),
    (r'л|литр\w*', 'л', 'объём', 1),
)
ED_RX = r'(?:%s)\.?(?![а-яa-z])' % '|'.join(x[0] for x in EDINICY)


def edinica(slovo):
    """(как пишем, мера, во скольких базовых единицах меры) для слова единицы или None."""
    s = _norm(slovo).rstrip('.').strip()
    for rx, imya, mera, k in EDINICY:
        if re.fullmatch(rx, s):
            return imya, mera, k
    return None


def kolichestvo_v(x, iz, v):
    """Количество x в единице `iz` — в единице `v` (1 т → 1 000 кг); другая мера или единица не известна — None."""
    a, b = edinica(iz), edinica(v)
    if not a or not b or a[1] != b[1]:
        return None
    return x * a[2] / b[2]


# ---------------------------------------------------------------- имена поставщиков

def _yadro(imya):
    t = ORG_RX.sub('', str(imya or '').strip())
    return re.sub(r'[«»"“”„\']', ' ', t).strip()


def _kuski(imya):
    return [k for k in re.split(r'[^0-9A-Za-zА-Яа-яЁё]+', _norm(_yadro(imya))) if k]


def _osnova(k):
    return k if len(k) < 4 else k[:max(4, len(k) - 2)]


def _shablon_polnyy(imya):
    """Имя целиком, с гибкими окончаниями: «Сомов Д. Н.» ловит «Сомову Д. Н.», «Поставщик-А» — «Поставщика-А»."""
    kuski = _kuski(imya)
    if not kuski:
        return None
    chasti = [re.escape(_osnova(k)) + (r'\w{0,4}' if len(k) >= 4 else r'(?![0-9a-zа-я])') for k in kuski]
    return re.compile(r'(?<![0-9a-zа-я])' + r'[\s\-"().,]*'.join(chasti), re.I)


def nazvan(tekst, kand, vse):
    """Назван ли поставщик в словах человека: ИНН, имя целиком или отличительная часть имени."""
    t = _norm(tekst)
    if kand.get('inn') and kand['inn'] in t:
        return True
    sh = _shablon_polnyy(kand.get('name'))
    if sh and sh.search(t):
        return True
    chuzhie = set(_osnova(k) for c in vse if c is not kand for k in _kuski(c.get('name')))
    for k in _kuski(kand.get('name')):
        if len(k) >= 4 and k not in STOP_SLOVA and _osnova(k) not in chuzhie:
            if re.search(r'(?<![0-9a-zа-я])' + re.escape(_osnova(k)) + r'\w{0,4}', t):
                return True
    return False


# ---------------------------------------------------------------- запрос

ZAGOTOVKA = {
    'contract_version': KONTRAKT, 'event_ref': '', 'site': '', 'procedure': 'свободная',
    'buyer': {'company': '', 'nds_k_vychetu': None, 'reply_to': '', 'tech_contact': ''},
    'part': {'number': '', 'name': '', 'operation': '', 'catalog_item': False,
             'revision_drawing': {'value': '', 'source': ''},
             'revision_erp_location': '', 'revision_erp': {'value': '', 'source': '', 'as_of': ''},
             'revision_orders': []},
    'security_marking': {'value': '', 'source': ''}, 'security_clearance': None,
    'documents': [{'name': '', 'type': 'чертёж', 'sheets': 1}],
    'breaks': [{'qty': 0, 'uom': 'шт'}],
    'demand': {'usage': {'file': '', 'window': ['', ''], 'as_of': '', 'uom': 'шт'},
               'open_orders': {'value': None, 'uom': 'шт', 'due': '', 'as_of': '', 'source': ''},
               'forecast': {'value': None, 'uom': 'шт', 'period': '', 'source': ''}},
    'delivery': {'first_article_by': '', 'start_event': '', 'start_date': '', 'schedule': '', 'source': ''},
    'quality': {'revision': '', 'program_chosen': '', 'clauses': [{'name': '', 'text': '', 'program': ''}]},
    'terms': {'payment': '', 'freight': '', 'packaging': '', 'liability': '', 'tooling_ownership': ''},
    'response_due': '',
    'candidates': [{'inn': '', 'name': '', 'approval_status': 'not_confirmed_approved', 'basis': '', 'email': '',
                    'requalification': '', 'incumbent': False, 'invite': True}],
    'incumbent': {'inn': '', 'name': '', 'unit_price': None, 'total': None, 'po_number': '', 'source': '',
                  'history': []},
    'triggered_by': {'kind': 'direct'},
}


def zagruzit_zapros(P, ref):
    p = os.path.join(P, ZAPROS)
    if not os.path.isfile(p):
        raise Otkaz(10, 'NOZAPROS', 'ТВОЯ РАБОТА: в папке события нет %s. Выполни `new %s` и заполни его по словам '
                                    'закупщика.' % (ZAPROS, ref))
    Z = _json(p)
    osh = []
    if str(Z.get('event_ref') or '').strip() != ref:
        osh.append('event_ref — «%s», а папка события — «%s»' % (Z.get('event_ref'), ref))
    if not str(Z.get('site') or '').strip():
        osh.append('site — площадка покупателя')
    proc = str(Z.get('procedure') or '').strip() or 'свободная'
    proc = proc.replace('-ФЗ', '').replace(' ФЗ', '')
    if proc not in REZHIMY:
        osh.append('procedure — «свободная», «223» или «44»')
    Z['procedure'] = proc
    part = Z.get('part') or {}
    for k in ('number',) if part.get('catalog_item') else ('number', 'operation'):  # у проката работы нет
        if not str(part.get(k) or '').strip():
            osh.append('part.%s' % k)
    br = Z.get('breaks') or []
    if not br:
        osh.append('breaks — хотя бы одно количество')
    for i, b in enumerate(br):
        q = b.get('qty')
        if not isinstance(q, (int, float)) or isinstance(q, bool) or q <= 0 or not str(b.get('uom') or '').strip():
            osh.append('breaks[%d] — количество больше нуля и единица' % i)
    sm = (Z.get('security_marking') or {}).get('value')
    if str(sm or '').strip() not in ('нет', 'ДСП', 'гостайна'):
        osh.append('security_marking.value — «нет», «ДСП» или «гостайна» (что стоит на чертеже и в документах)')
    nds = (Z.get('buyer') or {}).get('nds_k_vychetu')
    if nds not in (True, False, None):
        osh.append('buyer.nds_k_vychetu — true, false или null')
    inns = [str(c.get('inn') or '').strip() for c in Z.get('candidates') or []]
    for c in Z.get('candidates') or []:
        if not re.match(r'^\d{10}(\d{2})?$', str(c.get('inn') or '').strip()):
            osh.append('candidates: ИНН «%s» у «%s» — 10 или 12 цифр' % (c.get('inn'), c.get('name')))
        if c.get('approval_status') not in ODOBRENIE_TEKST:
            osh.append('candidates: approval_status у «%s» — approved, approved_single_source или '
                       'not_confirmed_approved' % c.get('name'))
        if not str(c.get('name') or '').strip():
            osh.append('candidates: у ИНН %s нет имени' % c.get('inn'))
    if len(set(inns)) != len(inns):
        osh.append('candidates: ИНН повторяется')
    if osh:
        raise Otkaz(10, 'BADINPUT', 'ТВОЯ РАБОТА: %s не принят:\n- %s\n\nИсправь по словам закупщика; чего у него нет — '
                                    'спроси, не подставляй. Затем повтори команду.' % (_put(p), '\n- '.join(osh)))
    return Z


def _kandidaty(Z):
    return [c for c in Z.get('candidates') or []]


def _priglasheny(Z):
    return [c for c in _kandidaty(Z) if c.get('invite', True) is not False]


def _kand(Z, inn):
    return next((c for c in _kandidaty(Z) if c.get('inn') == inn), None)


def _imya(Z, inn, zapas=''):
    c = _kand(Z, inn)
    return c['name'] if c else (zapas or 'ИНН %s' % inn)


def _q(b):
    return '%s %s' % (den(b['qty']), b['uom'])


# ---------------------------------------------------------------- стопы

def prochitat_flag(Z, P=None):
    """Флаг «вина поставщика» по договору supplier-caused-flag (пишет модуль качества, `capa flag`): из файла
    triggered_by.flag_file — как его записал модуль качества, без пересказа. Без файла — поля прямо в triggered_by."""
    t = Z.get('triggered_by') or {}
    f = {k: v for k, v in t.items() if k not in ('kind', 'flag_file')}
    if t.get('flag_file'):
        p = str(t['flag_file'])
        if not os.path.isabs(p) and not os.path.isfile(p) and P:
            p = os.path.join(P, p)
        f.update(_json(p))
    return f


def _ref_flaga(f):
    return f.get('ncr_ref') or f.get('ref') or ''


def vorota_flaga(f):
    """Точка цепочки: по флагу действуют, только если владелец подтвердил его и назвал себя, и в нём есть то, без
    чего передача неполна (ревизия, ИНН, доводы против, конкурирующие причины). → текст стопа или None."""
    ref = _ref_flaga(f)
    if f.get('approval_state') != 'approved':
        return ('Отметка «вина поставщика» %s не подтверждена (состояние: %s). Подтверждает владелец отметки в модуле '
                'качества — тот, кто ведёт акт %s, с именем. Пока он не подтвердит, запрос поставщикам не готовлю: '
                'это вывод с последствиями, решает владелец отметки.'
                % (ref, f.get('approval_state') or 'не указано', ref or 'о несоответствии'))
    kto = str(f.get('approved_by') or '').strip()
    if not imya_cheloveka(kto) or not str(f.get('approved_at') or '').strip():
        return ('Отметка «вина поставщика» %s подтверждена без имени или без времени (кто: «%s»). Действовать по ней '
                'нельзя: подтверждение владельца — с именем. Пусть владелец подтвердит отметку заново в модуле качества '
                'и назовёт себя.' % (ref, kto or 'не указано'))
    if not str(f.get('part_revision') or '').strip():
        return 'В отметке «вина поставщика» нет ревизии детали — сверить ревизию нечем, пакет не собираю.'
    if not re.match(r'^\d{10}(\d{2})?$', str(f.get('supplier_inn') or '').strip()):
        return 'В отметке «вина поставщика» %s нет ИНН поставщика — неясно, от кого уходим; пакет не собираю.' % ref
    if not isinstance(f.get('evidence_against'), list) or not isinstance(f.get('competing_candidates'), list):
        return ('В отметке «вина поставщика» %s нет поля доводов против или конкурирующих причин — разбор не соблюдал '
                'своё правило: поставщика не обвиняют по половине картины. Пусть модуль качества поставит отметку '
                'заново.' % ref)
    return None


def stop_flaga(Z, P=None):
    """Крючок цепочки «брак поставщика → другой поставщик» при triggered_by.kind = supplier_caused_flag: точка
    подтверждения, затем сверка флага с запросом (площадка, деталь, ревизия чертежа).
    Возвращает (текст стопа или None, пометка события, флаг или None)."""
    t = Z.get('triggered_by') or {}
    if t.get('kind') != 'supplier_caused_flag':
        return None, '', None
    f = prochitat_flag(Z, P)
    stop = vorota_flaga(f)
    if stop:
        return stop, '', f
    ref = _ref_flaga(f)
    if f.get('site') and f['site'] != Z.get('site'):
        return ('Отметка %s — о площадке «%s», а запрос — о площадке «%s». Отметка действует только для своей площадки.'
                % (ref, f['site'], Z.get('site'))), '', f
    part = Z.get('part') or {}
    if f.get('part_number') and _norm(f['part_number']) != _norm(part.get('number')):
        return 'Отметка %s — о детали %s, а запрос — о детали %s. Это разные детали, пакет не собираю.' % (
            ref, f['part_number'], part.get('number')), '', f
    rev = (part.get('revision_drawing') or {}).get('value')
    if str(rev or '').strip() and not part.get('catalog_item') and _rev(rev) != _rev(f['part_revision']):
        return ('Ревизия в отметке %s — «%s», а на чертеже запроса — «%s». Брак был на другой ревизии или чертёж не '
                'тот; решает владелец конструкторской документации.' % (ref, f['part_revision'], rev)), '', f
    if f.get('confidence') == 'low' or f.get('is_leading_candidate') is False:
        return None, 'пробный поиск другого поставщика, вина не установлена', f
    return None, 'по отметке «вина поставщика» %s' % ref, f


UVERENNOST = {'high': 'высокая', 'medium': 'средняя', 'low': 'низкая'}
POVTOR = {'first_occurrence': 'впервые — поиск по прежним актам совпадений не дал',
          'recurrence_prior_capa_held': 'было раньше, прежняя мера удержалась',
          'recurrence_prior_capa_failed': 'повтор после 8D — прежняя мера не удержалась',
          'no_searchable_history': 'истории для поиска нет — это не «впервые»'}


def _vremya(s):
    """Время записи набора (флаг качества) — с поясом, по общему разбору; без пояса или не время — None."""
    try:
        d = RZ.vremya(s, excel=False)
    except RZ.Otkaz:
        return None
    return d if d is not None and d.tzinfo else None


def flag_stroki(Z, f):
    """Что флаг передаёт закупщику — внутренние строки пакета: определение, доводы за и против, конкурирующие
    причины, партия, две отметки времени из трёх."""
    opr = {'supplier_caused': 'вина поставщика', 'supplier_contributing': 'поставщик — одна из причин',
           'not_supplier_caused': 'не вина поставщика'}.get(f.get('determination'), f.get('determination') or '—')
    s = ['', '## Отметка «вина поставщика» (внутреннее)',
         'Акт %s%s: %s, уверенность %s%s; подтвердил %s, %s.' % (
             _ref_flaga(f), ', 8D %s' % f['capa_ref'] if f.get('capa_ref') else '', opr,
             UVERENNOST.get(f.get('confidence'), f.get('confidence') or 'не указана'),
             '' if f.get('is_leading_candidate') is not False else ', не первый кандидат', f['approved_by'],
             str(f['approved_at'])[:16].replace('T', ' ')),
         'Поставщик из отметки: %s, ИНН %s%s.' % (f.get('supplier_name') or '—', f['supplier_inn'],
                                                 ', %s' % f['purchase_doc'] if f.get('purchase_doc') else '')]
    if f.get('lot_number'):
        s.append('Партия: %s%s.' % (f['lot_number'], ', под подозрением %s %s' % (den(f['qty_affected']), f.get('uom')
                                                                                  or '') if f.get('qty_affected')
                                    is not None else ''))
    else:
        s.append('Партии в отметке нет — круг шире: под подозрением вся деталь от этого поставщика.')
    s += ['Доводы за:'] + ['- %s' % x for x in f.get('evidence_for') or []]
    s += ['Доводы против:'] + (['- %s' % x for x in f['evidence_against']] or ['- доводов против не найдено'])
    s += ['Конкурирующие причины:'] + (['- %s' % x for x in f['competing_candidates']] or
                                       ['- других кандидатов нет'])
    if f.get('recurrence'):
        s.append('Повтор: %s.' % POVTOR.get(f['recurrence'], f['recurrence']))
    vyh = _vremya(f.get('escape_detected_at'))
    opr_t = _vremya(f.get('determination_made_at'))
    s.append('Отметки: выход к заказчику — %s; определение — %s; запрос поставщикам — дата первой отправки письма.' % (
        str(f['escape_detected_at'])[:16].replace('T', ' ') if vyh else 'выхода не было или время не указано',
        str(f['determination_made_at'])[:16].replace('T', ' ') if opr_t else 'не указано'))
    s.append('Время определения — средняя из трёх отметок (выход к заказчику → определение → запрос '
             'поставщикам), задним числом не восстанавливается.')
    if any(c.get('inn') == f['supplier_inn'] and c.get('invite', True) is not False for c in _kandidaty(Z)):
        s.append('Поставщик из отметки приглашён в этот запрос — это не другой поставщик; решение закупщика.')
    return s


def otrezki_flaga(f, rfq):
    """Два отрезка цепочки по трём отметкам: выход → определение, определение → запрос поставщикам."""
    vyh, opr, d = _vremya(f.get('escape_detected_at')), _vremya(f.get('determination_made_at')), _data(rfq)
    if not opr or not d:
        return ''
    if vyh:
        ch = (opr - vyh).total_seconds() / 3600
        o1 = 'выход → определение: %s' % ('%d ч' % round(ch) if ch < 48 else '%d дн.' % round(ch / 24))
    else:
        o1 = 'выход → определение: выхода к заказчику не было'
    return ' Отрезки цепочки: %s; определение → запрос: %d дн.' % (o1, (d - opr.date()).days)


def _rev(s):
    s = _norm(s)
    s = re.sub(r'^(?:изм\.?|изменение|ред\.?|редакция|ревизия|rev\.?)\s*', '', s)
    return s.strip(' .')


def stop_revizii(Z):
    part = Z['part']
    if part.get('catalog_item'):
        return None, 'чертежа нет — запрос по техническим условиям, ревизия не сверяется'
    rd = part.get('revision_drawing') or {}
    if not str(rd.get('value') or '').strip():
        return ('Ревизии чертежа нет: её читают в основной надписи чертежа. Без неё пакет не собираю.'), ''
    if not re.search(r'надпис|штамп', str(rd.get('source') or ''), re.I):
        return ('Ревизия чертежа «%s» взята из «%s», а не из основной надписи. Имя файла — не ревизия: прочитайте '
                'основную надпись.' % (rd.get('value'), rd.get('source') or 'неизвестно откуда')), ''
    re_ = part.get('revision_erp') or {}
    if not str(re_.get('value') or '').strip():
        if not str(part.get('revision_erp_location') or '').strip():
            return ('Где в 1С хранится ревизия детали, не задано — сверить чертёж с номенклатурой нечем. Пакет '
                    'заблокирован, пока предприятие не назовёт это место (реквизит, характеристика или суффикс '
                    'обозначения).'), ''
        return ('В выгрузке номенклатуры 1С (%s) ревизии детали %s нет. Пакет заблокирован до сверки.'
                % (part.get('revision_erp_location'), part['number'])), ''
    vse = [('чертёж', rd.get('value'), rd.get('source'), '')]
    vse.append(('номенклатура 1С', re_.get('value'), re_.get('source'), _na(re_.get('as_of'))))
    for o in part.get('revision_orders') or []:
        vse.append(('открытый заказ', o.get('value'), o.get('source'), _na(o.get('as_of'))))
    if len(set(_rev(v[1]) for v in vse)) > 1:
        stroki = ['- %s: изм. %s — %s%s' % (k, v, s or 'источник не указан', ', на %s' % d if d else '')
                  for k, v, s, d in vse]
        return ('Останавливаюсь до сборки пакета: ревизии расходятся.\n%s\nОдновременно верными они быть не могут. '
                'Обе ревизии поставщику не отправляю — какая действует, решает владелец конструкторской документации '
                'на предприятии.' % '\n'.join(stroki)), ''
    return None, 'ревизия сверена: изм. %s — чертёж (%s), номенклатура 1С (%s%s)%s' % (
        rd.get('value'), rd.get('source'), re_.get('source'),
        ', на %s' % _na(re_['as_of']) if re_.get('as_of') else '',
        ', открытые заказы' if part.get('revision_orders') else '')


def stop_grifa(Z):
    sm = Z.get('security_marking') or {}
    znachenie = sm.get('value')
    nashli = []
    if znachenie != 'нет':
        nashli.append('гриф «%s» — %s' % (znachenie, sm.get('source') or 'источник не указан'))
    for d in Z.get('documents') or []:
        for pole in ('name', 'marking', 'note'):
            m = GRIF_RX.search(str(d.get(pole) or ''))
            if m:
                nashli.append('«%s» — документ «%s»' % (m.group(0), d.get('name')))
    for pole in ('name', 'operation', 'note'):
        m = GRIF_RX.search(str(Z['part'].get(pole) or ''))
        if m:
            nashli.append('«%s» — деталь, поле %s' % (m.group(0), pole))
    if not nashli:
        return None, 'грифа нет (%s)' % (sm.get('source') or 'источник не указан')
    razr = Z.get('security_clearance') or {}
    if znachenie == 'ДСП' and razr.get('allowed_by') and not any('гостайн' in n.lower() or 'секрет' in n.lower()
                                                                 for n in nashli):
        return None, 'гриф ДСП: работа разрешена профилем предприятия (аттестованный контур) — разрешил %s%s' % (
            razr['allowed_by'], ', %s' % razr['at'] if razr.get('at') else '')
    return ('Останавливаюсь до сборки пакета: в документах закрытые сведения.\n%s\nЧто из этого можно передать '
            'поставщику и кому, решает ответственный за режим секретности на предприятии. Годность поставщика к '
            'таким сведениям я не оцениваю.' % '\n'.join('- ' + n for n in nashli)), ''


# ---------------------------------------------------------------- спрос и пропуски

def spros(Z, P):
    """Три числа спроса — посчитанные кодом или явно отсутствующие. Возвращает (строки, цифры, пропуски)."""
    d = Z.get('demand') or {}
    stroki, cifry, propuski = [], [], []
    u = d.get('usage') or {}
    if u.get('file'):
        p = u['file'] if os.path.isabs(u['file']) else os.path.join(P, u['file'])
        if not os.path.isfile(p) and os.path.isfile(u['file']):
            p = u['file']  # путь от рабочей папки, как во всех модулях; папка события — первой, как было
        okno = u.get('window') or ['', '']
        ot, do = _data(okno[0]), _data(okno[1] if len(okno) > 1 else '')
        if not ot or not do:
            raise Otkaz(10, 'BADINPUT', 'ТВОЯ РАБОТА: demand.usage.window — две даты окна, «с» и «по».')
        if not os.path.isfile(p):
            raise Otkaz(12, 'NOFILE', 'ТВОЯ РАБОТА: файл %s не открывается.' % _put(p))
        try:
            tab = RZ.chitat_csv(p)
        except RZ.Otkaz as e:
            raise Otkaz(10, 'ENCODING', 'ТВОЯ РАБОТА: выгрузка %s не читается: %s.' % (_put(p), e.prichina))
        shapka = [h.strip() for h in tab.stroki[0]] if tab.stroki else []
        stroki_csv = [dict(zip(shapka, r)) for r in tab.stroki[1:] if any(c.strip() for c in r)]
        znak_kol = RZ.znaki_stolbcov(tab.stroki, tab.razdelitel).get(
            shapka.index('количество')) if 'количество' in shapka else None
        summa, n, edinicy, budushchie = 0.0, 0, set(), 0
        na_u = _na_vneshne(u, propuski, 'выгрузки потребления')
        for s in stroki_csv:
            dt = _data(s.get('дата'))
            if not dt or not (ot <= dt <= do):
                continue
            if _budushchaya(dt):
                budushchie += 1  # расход, датированный будущим, не считаю
                continue
            try:
                kol = kolichestvo(s.get('количество'), znak_kol)
            except RZ.Otkaz as e:
                raise Otkaz(10, 'NUMBER', 'СКАЖИ ЧЕЛОВЕКУ дословно:\n«В выгрузке потребления %s (строка от %s) '
                                          'количество не прочитать однозначно: %s.»' % (
                                              os.path.basename(p), dt.isoformat(), e.prichina))
            if kol is None:
                continue
            summa += kol
            n += 1
            edinicy.add((s.get('ед') or u.get('uom') or '').strip())
        if len(edinicy) > 1:
            raise Otkaz(10, 'UNITS', 'СКАЖИ ЧЕЛОВЕКУ дословно:\n«В выгрузке потребления разные единицы: %s. Разные '
                                     'единицы я не складываю — нужен коэффициент пересчёта из справочника 1С.»'
                        % ', '.join(sorted(edinicy)))
        ed = edinicy.pop() if edinicy else u.get('uom') or ''
        if budushchie:
            propuski.append(('строки потребления позже сегодняшнего дня (%d)' % budushchie,
                             'расход, датированный будущим, я не считаю — сумма за окно без них',
                             'выгрузка расхода из 1С'))
        if n:
            stroki.append('Потребление: %s %s за %s — %s (данные на %s).' % (
                den(summa), ed, ot.isoformat(), do.isoformat(), na_u or 'дата выгрузки не указана'))
            cifry.append('потребление = сумма %d строк %s с %s по %s = %s %s' % (
                n, os.path.basename(p), ot.isoformat(), do.isoformat(), den(summa), ed))
        else:
            stroki.append('Потребление: за %s — %s расхода не было (данные на %s).' % (
                ot.isoformat(), do.isoformat(), na_u or 'дата выгрузки не указана'))
            cifry.append('потребление: в %s с %s по %s строк нет — поиском не найдено' % (
                os.path.basename(p), ot.isoformat(), do.isoformat()))
    elif u.get('value') is not None:
        # откуда число — наши файлы и номера: поставщику не идёт, остаётся во внутренних числах
        stroki.append('Потребление: %s %s за %s (данные на %s).' % (
            den(u['value']), u.get('uom', ''), u.get('window') or 'окно не указано',
            _na_vneshne(u, propuski, 'выгрузки потребления') or 'дата не указана'))
    elif u.get('absent'):
        stroki.append('Потребление: истории нет — %s.' % u['absent'])
    else:
        propuski.append(('потребление за период', 'поставщик считает цену от объёма; без него цена будет с запасом',
                         'выгрузка расхода и поступлений из 1С'))
    o = d.get('open_orders') or {}
    if o.get('value') is not None:
        stroki.append('Открытые заказы: %s %s%s (данные на %s).' % (
            den(o['value']), o.get('uom', ''), ', срок %s' % o['due'] if o.get('due') else '',
            _na_vneshne(o, propuski, 'выгрузки открытых заказов') or 'дата не указана'))
    elif o.get('absent'):
        stroki.append('Открытые заказы: %s.' % o['absent'])
    else:
        propuski.append(('открытые заказы', 'показывают, сколько нужно сейчас', 'выгрузка заказов из 1С'))
    f = d.get('forecast') or {}
    if f.get('value') is not None:
        istochnik = str(f.get('source') or '').strip()
        stroki.append('Прогноз (это прогноз, не заказ): %s %s%s%s.' % (
            den(f['value']), f.get('uom', ''), ' в ' + f['period'] if f.get('period') else '',
            ' (%s)' % istochnik if istochnik and not re.search(r'\.\w{2,4}\b', istochnik) else ''))
    return stroki, cifry, propuski


def propuski_paketa(Z):
    out = []
    dl = Z.get('delivery') or {}
    if not dl.get('first_article_by'):
        out.append(('дата, к которой нужна первая партия', 'без неё срок поставщика не с чем сравнить',
                    'план производства или слова закупщика'))
    q = Z.get('quality') or {}
    if not [c for c in q.get('clauses') or [] if str(c.get('name') or '').strip()]:
        out.append(('требования к качеству', 'без них поставщик считает другую работу',
                    'стандартные требования предприятия'))
    elif not str(q.get('revision') or '').strip():
        out.append(('редакция требований к качеству', 'набор требований не проверен по действующей редакции',
                    'стандартные требования предприятия'))
    t = Z.get('terms') or {}
    for k in TOVAR_POLYA:
        if not str(t.get(k) or '').strip():
            out.append(('условие «%s»' % TOVAR_IMENA[k], 'иначе каждый поставщик предположит своё',
                        'стандартные условия предприятия'))
    if not _data(Z.get('response_due')):
        out.append(('срок ответа', 'без него письма задержаны', 'слова закупщика'))
    b = Z.get('buyer') or {}
    if not str(b.get('reply_to') or '').strip():
        out.append(('куда присылать ответ', 'без адреса ответ не придёт', 'слова закупщика'))
    if not str(b.get('tech_contact') or '').strip():
        out.append(('контакт для технических вопросов', 'вопросы поставщиков некому задать', 'слова закупщика'))
    if b.get('nds_k_vychetu') is None:
        out.append(('НДС к вычету у покупателя', 'без него цены плательщиков НДС и поставщиков на УСН не сравнить',
                    'профиль предприятия: система налогообложения'))
    if not _priglasheny(Z):
        out.append(('кандидаты', 'писать некому', 'таблица одобренных поставщиков предприятия и контрагенты 1С'))
    for c in _priglasheny(Z):
        if not str(c.get('email') or '').strip():
            out.append(('адрес %s' % c['name'], 'письмо будет задержано', 'контрагенты 1С'))
    return out


def kandidaty_stroki(Z, flag=None):
    """Таблица кандидатов и находка «единственный поставщик» — первой строкой."""
    K = _kandidaty(Z)
    odobr = [c for c in K if c.get('approval_status') in ODOBREN]
    nahodka = ''
    if len(odobr) == 1 or any(c.get('approval_status') == 'approved_single_source' for c in K):
        edin = odobr[0] if len(odobr) == 1 else next(c for c in K if c.get('approval_status') == 'approved_single_source')
        nahodka = 'ЕДИНСТВЕННЫЙ ОДОБРЕННЫЙ ПОСТАВЩИК: %s (ИНН %s) — запасного нет.' % (edin['name'], edin['inn'])
        t = Z.get('triggered_by') or {}
        if t.get('kind') == 'supplier_caused_flag' and (edin.get('incumbent') or edin.get('inn') in (
                (Z.get('incumbent') or {}).get('inn'), (flag or {}).get('supplier_inn'))):
            nahodka += ' И он же — поставщик, на котором брак: обойти его некем.'
    elif not odobr:
        nahodka = 'Одобренных поставщиков для этой работы нет: все кандидаты не подтверждены как одобренные.'
    s = ['| Поставщик | ИНН | Одобрение | Основание | Переаттестация | Письмо |', '|---|---|---|---|---|---|']
    for c in K:
        s.append('| %s%s | %s | %s | %s | %s | %s |' % (
            c['name'], ' (действующий)' if c.get('incumbent') else '', c['inn'],
            ODOBRENIE_TEKST[c['approval_status']], c.get('basis') or '—',
            c.get('requalification') or ('не нужна' if c['approval_status'] in ODOBREN else 'не названа'),
            'да' if c.get('invite', True) is not False else 'нет — решение закупщика'))
    cifry = ['кандидатов %d, одобрено %d, не подтверждено %d (по списку кандидатов запроса)' % (
        len(K), len(odobr), len(K) - len(odobr))]
    return nahodka, s, cifry


# ---------------------------------------------------------------- проверка того, что уходит наружу

def _bloki(tekst):
    """Блоки для отправки: (заголовок, тело, номер строки)."""
    out, tek, zag, n0 = [], None, '', 0
    for n, s in enumerate(tekst.splitlines(), 1):
        if tek is None:
            m = re.match(r'^===\s*(.+?)\s*===\s*$', s.strip())
            if m and (MOZHNO in m.group(1) or ZADERZHANO in m.group(1)):
                tek, zag, n0 = [], m.group(1), n
        elif s.strip() == KONEC:
            out.append((zag, '\n'.join(tek), n0))
            tek = None
        else:
            tek.append(s)
    if tek is not None:
        out.append((zag, '\n'.join(tek) + '\n[нет строки «%s»]' % KONEC, n0))
    return out


def _ceny_dejstvuyushchego(Z):
    inc = Z.get('incumbent') or {}
    zapisi = [inc] + list(inc.get('history') or [])
    ceny, nomera = set(), set()
    for z in zapisi:
        for k in ('unit_price', 'total'):
            if isinstance(z.get(k), (int, float)) and not isinstance(z.get(k), bool):
                ceny.add(float(z[k]))
        if str(z.get('po_number') or '').strip():
            nomera.add(str(z['po_number']).strip())
    return ceny, nomera


# число в пакете или письме — не деньги, когда за ним единица, срок или штуки («100 шт», «3 года», «30 календарных
# дней»), а перед ним — номер изменения, редакции, листа или часть обозначения («изм. 2», «листов: 4», «ЗК-0031»)
NE_DENGI_POSLE_RX = re.compile(r'\s*(?:%s|%%|раб\w*|календ\w*|дн\w*|день|недел\w*|нед\.|мес\w*|год\w*|лет(?![а-я])|'
                               r'час\w*|мин\w*|лист\w*|строк\w*|раз(?![а-я])|коробк\w*|упаковк\w*|экз\w*|сут\w*|'
                               r'смен\w*|позици\w*|пункт\w*)' % ED_RX)
NE_DENGI_DO_RX = re.compile(r'(?:(?<![а-яa-z])(?:изм|изменени\w*|ред|редакци\w*|ревизи\w*|№|лист\w*|п|пункт\w*|'
                            r'раздел\w*|гост|ту|ост)\.?\s*:?\s*|[^\W\d_]-?|\d-|\+)$')


def chisla_kak_dengi(s):
    """Числа, которые могут быть ценой или суммой: без количеств, сроков, номеров изменений и обозначений; спорные
    («1.234») не берутся."""
    t = _bez_dat(str(s or ''))
    out = []
    for nach, kon, x, otk in _chisla_teksta(t):
        do = t[max(0, nach - 30):nach].lower().replace('ё', 'е')
        posle = t[kon:kon + 20].lower().replace('ё', 'е')
        if otk or NE_DENGI_DO_RX.search(do) or NE_DENGI_POSLE_RX.match(posle):
            continue
        if (not do or do.endswith('\n')) and re.match(r'[.)]\s+[А-ЯЁA-Z]', t[kon:kon + 3]):
            continue  # номер раздела: «2. Количества»
        out.append(x)
    return out


def proverit_naruzhu(tekst, Z):
    """Список нарушений по каждому блоку «МОЖНО ОТПРАВЛЯТЬ» / «ЗАДЕРЖАНО»."""
    bloki = _bloki(tekst)
    ceny, nomera = _ceny_dejstvuyushchego(Z)
    K = _kandidaty(Z)
    inc = Z.get('incumbent') or {}
    vse_imena = K + ([{'inn': inc.get('inn'), 'name': inc.get('name')}] if inc.get('name') else [])
    narusheniya = []
    for zag, telo, n0 in bloki:
        gde = '«%s» (строка %d)' % (zag, n0)
        inns = re.findall(r'(?<!\d)(\d{12}|\d{10})(?!\d)', zag)
        if len(set(inns)) > 1:
            narusheniya.append('%s: одно письмо нескольким поставщикам — каждому своё' % gde)
        adresat = inns[0] if inns else None
        for x in chisla_kak_dengi(telo):
            if x in ceny:
                narusheniya.append('%s: число %s — цена или сумма действующего поставщика' % (gde, den(x)))
        for nom in nomera:
            if _norm(nom) in _norm(telo):
                narusheniya.append('%s: номер заказа действующего поставщика «%s»' % (gde, nom))
        if re.search(r'целев\w*\s+цен', telo, re.I):
            narusheniya.append('%s: целевая цена — её поставщикам не называют' % gde)
        for c in vse_imena:
            if not c.get('name') or (adresat and c.get('inn') == adresat):
                continue
            sh = _shablon_polnyy(c['name'])
            if (c.get('inn') and c['inn'] in telo) or (sh and sh.search(_norm(telo))):
                narusheniya.append('%s: имя или ИНН другого поставщика — %s' % (gde, c['name']))
        if 'ПИСЬМО' in zag or 'НАПОМИНАНИЕ' in zag:
            m = UTECHKA_PISMO_RX.search(telo)
            if m:
                narusheniya.append('%s: «%s» — о других участниках поставщику не пишут' % (gde, m.group(0)))
    return bloki, sorted(set(narusheniya), key=narusheniya.index)


# ---------------------------------------------------------------- new, package, release

def _zagotovka_po_flagu(ref, put):
    """Запрос на другого поставщика из подтверждённого флага: площадка, деталь, действующий поставщик и ссылка на
    флаг — из флага; ревизию чертежа и 1С, количества и кандидатов дописывают по словам и файлам закупщика."""
    f = _json(put)
    stop = vorota_flaga(f)
    if stop:
        raise Otkaz(10, 'STOP', 'СКАЖИ ЧЕЛОВЕКУ дословно:\n«%s»\n\nБольше ничего не делай: событие не заведено.' % stop)
    Z = json.loads(json.dumps(ZAGOTOVKA))
    Z.update(event_ref=ref, site=f.get('site') or '',
             triggered_by={'kind': 'supplier_caused_flag', 'ref': _ref_flaga(f), 'flag_file': _put(put)})
    Z['part']['number'] = f.get('part_number') or ''
    Z['part']['name'] = f.get('part_number_verbatim') or ''
    Z['incumbent'].update(inn=f['supplier_inn'], name=f.get('supplier_name') or '', source='отметка «вина поставщика» %s' % _ref_flaga(f))
    Z['candidates'] = []
    return Z, f


def k_new(args):
    if not 1 <= len(args) <= 2:
        raise Otkaz(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: `new <номер события> [flag=<файл отметки>]`.')
    kv = _kv(args[1:])
    if args[1:] and not kv.get('flag'):
        raise Otkaz(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: `new <номер события> [flag=<файл отметки>]`.')
    zag = _zagotovka_po_flagu(args[0], kv['flag']) if kv.get('flag') else None
    P = papka(args[0], sozdat=True)
    p = os.path.join(P, ZAPROS)
    if os.path.exists(p):
        return 'ТВОЯ РАБОТА: %s уже есть, я его не трогал. Дополни по словам закупщика и выполни `package %s`.' % (
            _put(p), args[0])
    if zag:
        Z, f = zag
        _zapisat_json(p, Z)
        return ('ТВОЯ РАБОТА, человека не спрашивай: событие %s заведено по отметке «вина поставщика» %s (подтвердил '
                '%s). Из отметки взяты площадка, деталь %s и поставщик, от которого уходим, — %s. Дополни %s по словам '
                'и файлам закупщика: ревизия из основной надписи чертежа и из 1С (в отметке — «%s», программа сверит), '
                'работа, гриф, количества, спрос, сроки, требования, условия, срок ответа, кандидаты с ИНН — другие '
                'поставщики. Затем `package %s`.' % (
                    args[0], _ref_flaga(f), f['approved_by'], f.get('part_number'), f.get('supplier_name'), _put(p),
                    f['part_revision'], args[0]))
    _zapisat_json(p, dict(ZAGOTOVKA, event_ref=args[0]))
    return ('ТВОЯ РАБОТА, человека не спрашивай: заполни %s по словам и файлам закупщика — деталь, ревизия из '
            'основной надписи чертежа и из 1С, гриф, количества для цены, спрос, сроки, требования к качеству, '
            'условия, срок ответа, кандидаты с ИНН. Чего у закупщика нет — оставь пустым или спроси его; не '
            'подставляй. Затем `package %s`.' % (_put(p), args[0]))


def _paket_tekst(Z, P, spros_stroki):
    part, b, q, t = Z['part'], Z.get('buyer') or {}, Z.get('quality') or {}, Z.get('terms') or {}
    rev = (part.get('revision_drawing') or {}).get('value')
    s = ['=== ЗАПРОС ПОСТАВЩИКУ — %s ===' % MOZHNO,
         'Запрос цены %s — %s, площадка «%s»' % (Z['event_ref'], b.get('company') or 'покупатель', Z['site']), '',
         '1. Что нужно',
         'Деталь: %s%s%s.' % (part['number'], ' «%s»' % part['name'] if part.get('name') else '',
                              ', изменение %s' % rev if rev and not part.get('catalog_item') else ''),
         ] + (['Работа: %s.' % part['operation']] if str(part.get('operation') or '').strip() else [])
    docs = [d for d in Z.get('documents') or [] if str(d.get('name') or '').strip()]
    if docs:
        s.append('Документы: %s.' % '; '.join('%s (%s%s)' % (d['name'], d.get('type') or 'документ',
                                                             ', листов: %s' % d['sheets'] if d.get('sheets') else '')
                                              for d in docs))
    s += ['', '2. Количества', 'Цена — на каждое количество отдельно: %s.' % '; '.join(_q(x) for x in Z['breaks'])]
    s += spros_stroki
    dl = Z.get('delivery') or {}
    s += ['', '3. Наши сроки']
    if dl.get('first_article_by'):
        if not dl.get('start_date'):
            nachalo = ''
        elif part.get('catalog_item'):
            # прокат и покупное: деталей поставщику не передаём — срок считается от названного события
            nachalo = ', срок считаем от %s %s' % (dl.get('start_event') or 'даты', dl['start_date'])
        else:
            nachalo = ', детали передаём %s' % dl['start_date']
        s.append('Первая партия нужна к %s%s.' % (dl['first_article_by'], nachalo))
    else:
        s.append('Дата первой партии: уточним.')
    if dl.get('schedule'):
        s.append('График: %s.' % dl['schedule'])
    s += ['', '4. Требования к качеству%s' % (' (%s)' % q['revision'] if q.get('revision') else '')]
    prog = str(q.get('program_chosen') or '').strip()
    for c in q.get('clauses') or []:
        if str(c.get('name') or '').strip() and (not c.get('program') or c.get('program') == prog):
            s.append('- %s%s' % (c['name'], ': %s' % c['text'] if c.get('text') else ''))
    s += ['', '5. Условия']
    for k in TOVAR_POLYA:
        if str(t.get(k) or '').strip():
            s.append('%s: %s.' % (TOVAR_IMENA[k], t[k]))
    s += ['', '6. Как ответить']
    s.append('Срок ответа: %s.' % (Z.get('response_due') or 'сообщим отдельно'))
    if b.get('reply_to'):
        s.append('Ответ присылайте на %s.' % b['reply_to'])
    if b.get('tech_contact'):
        s.append('Технические вопросы: %s. Ответы на вопросы одного участника получат все участники.' % b['tech_contact'])
    s.append('Ответ — строго по форме ниже, строка на поле. Ответ в другой форме вернём на переоформление, сами '
             'пересчитывать не будем.')
    s.append('')
    for k in ('Поставщик', 'ИНН', 'Валюта', 'НДС'):
        s.append('%s: %s' % (k, PODSKAZKI[k]))
    for x in Z['breaks']:
        s.append('Цена %s: цена за 1 %s без НДС' % (_q(x), x['uom']))
    for k in POLYA[2:] + POVTORNYE:
        s.append('%s: %s' % (k, PODSKAZKI[k]))
    s.append(KONEC)
    return '\n'.join(s)


def k_package(args):
    if len(args) != 1:
        raise Otkaz(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: `package <номер события>`.')
    ref = args[0]
    P = papka(ref)
    Z = zagruzit_zapros(P, ref)
    stop, metka, flag = stop_flaga(Z, P)
    if stop:
        raise Otkaz(10, 'STOP', 'СКАЖИ ЧЕЛОВЕКУ дословно:\n«%s»\n\nБольше ничего не делай.' % stop)
    stop, rev_tekst = stop_revizii(Z)
    if stop:
        raise Otkaz(10, 'STOP', 'СКАЖИ ЧЕЛОВЕКУ дословно:\n«%s»\n\nБольше ничего не делай: пакет не собран.' % stop)
    stop, grif_tekst = stop_grifa(Z)
    if stop:
        raise Otkaz(10, 'STOP', 'СКАЖИ ЧЕЛОВЕКУ дословно:\n«%s»\n\nБольше ничего не делай: пакет не собран.' % stop)
    q = Z.get('quality') or {}
    programmy = sorted(set(str(c.get('program') or '').strip() for c in q.get('clauses') or [] if c.get('program')))
    if len(programmy) > 1 and str(q.get('program_chosen') or '').strip() not in programmy:
        nabory = '\n'.join('- %s: %s' % (p, ', '.join(c['name'] for c in q['clauses'] if c.get('program') == p))
                           for p in programmy)
        raise Otkaz(10, 'ASK', 'СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением:\n«У этой детали разные требования к '
                               'качеству по программам заказчиков:\n%s\nСклеивать наборы нельзя: общий завысит цену, '
                               'урезанный не пропустит поставку строгому заказчику. Какой набор ставим в этот запрос?»'
                               '\n\nОтвет впиши в quality.program_chosen и снова `package %s`.' % (nabory, ref))
    sp_stroki, cifry, propuski = spros(Z, P)
    propuski += propuski_paketa(Z)
    nahodka, tab, cifry_k = kandidaty_stroki(Z, flag)
    cifry += cifry_k
    H = _hod(P)
    fp = otpechatok(Z)
    vnutr = []
    if nahodka:
        vnutr.append('**%s**' % nahodka)
    if metka:
        vnutr.append('Событие: %s.' % metka)
    vnutr += ['Проверки ревизии и грифа пройдены: %s; %s.' % (rev_tekst, grif_tekst), '', '## Кандидаты (внутреннее)'] + tab
    inc = Z.get('incumbent') or {}
    if inc.get('name'):
        vnutr += ['', 'Действующий поставщик: %s%s%s — только для вас, в пакет и письма не идёт.' % (
            inc['name'], ', цена %s' % den(inc['unit_price']) if inc.get('unit_price') is not None else '',
            ' (%s)' % inc['po_number'] if inc.get('po_number') else '')]
    else:
        vnutr += ['', 'Цены действующего поставщика нет: сравнивать с тем, что платим сейчас, не с чем.']
    if propuski:
        vnutr += ['', '## Чего нет (внутреннее)'] + ['- %s — %s; откуда: %s.' % p for p in propuski]
    vnutr += ['', '## Числа (внутреннее)'] + ['- %s' % c for c in cifry]
    if flag:
        vnutr += flag_stroki(Z, flag)
    if Z['procedure'] in ('223', '44'):
        H['package'] = {'fingerprint': fp, 'built_at': _seychas(), 'procedure': Z['procedure']}
        _hod_zapisat(P, H)
        _zapisat(os.path.join(P, PAKET), '\n'.join(['# Закупка %s по %s-ФЗ (внутреннее)' % (ref, Z['procedure'])]
                                                   + vnutr) + '\n')
        return ('СКАЖИ ЧЕЛОВЕКУ дословно:\n«Закупка по %s-ФЗ: извещение и документацию готовите вы по положению о '
                'закупке, заявки подаются через площадку. Писем, напоминаний и просьб переоформить я не готовлю. '
                'Стопы пройдены: %s; %s.%s Когда заявки придут, положите каждую файлом — я сведу их в сравнение по '
                'одной форме. Внутренние заметки: %s.»\n\nДальше — по каждой заявке `ingest %s <ИНН>`.'
                % (Z['procedure'], rev_tekst, grif_tekst, (' ' + nahodka) if nahodka else '',
                   _put(os.path.join(P, PAKET)), ref))
    paket = _paket_tekst(Z, P, sp_stroki)
    _, nar = proverit_naruzhu(paket, Z)
    if nar:
        raise Otkaz(10, 'LEAK', 'ТВОЯ РАБОТА: в пакет для поставщиков попало запретное:\n- %s\n\nУбери это из полей '
                                '%s, которые идут в пакет (документы, сроки, требования, условия), и снова `package %s`.'
                    % ('\n- '.join(nar), ZAPROS, ref))
    snyat = ''
    if H.get('release') and H['release'].get('fingerprint') != fp:
        H.setdefault('history', []).append(dict(H.pop('release'), snyat='пакет изменился: %s' % _seychas()))
        snyat = ' Пакет изменился после выпуска — прежний выпуск снят.'
    H['package'] = {'fingerprint': fp, 'built_at': _seychas(), 'procedure': Z['procedure']}
    _hod_zapisat(P, H)
    _zapisat(os.path.join(P, PAKET), paket + '\n\n# Внутреннее — не для поставщиков\n\n' + '\n'.join(vnutr) + '\n')
    polya = [(k, PODSKAZKI[k]) for k in ('Поставщик', 'ИНН', 'Валюта', 'НДС')] + \
        [('Цена %s' % _q(x), 'цена за 1 %s без НДС' % x['uom']) for x in Z['breaks']] + \
        [(k, PODSKAZKI[k]) for k in POLYA[2:] + POVTORNYE]
    vyp = VZ.vypustit(VZ.paket_doc(Z, sp_stroki, polya, _segodnya()), 'Запрос-цены-%s' % ref, ('html', 'pdf', 'docx'))
    snyat += ' Пакет для поставщиков с формой ответа — в папке «Документы», раздел «Закупки»: %s.' % vyp
    return ('СКАЖИ ЧЕЛОВЕКУ дословно, целиком:\n«%s%s\n\n%s»\n\nЗатем СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением:\n'
            '«%s»\n\n%s' % (('%s\n\n' % nahodka) if nahodka else '', paket,
                            '\n'.join(vnutr[1:] if nahodka else vnutr) + snyat, VOPROS_VYPUSKA,
                            _v_vvod('release %s otvet=-' % ref)))


VOPROS_VYPUSKA = ('Выпускаете этот пакет для поставщиков? Ответьте «да» или «нет». Проверить, кто пишет, я не могу; '
                  'выпуск — ваш шаг.')


def _soglasie_ili_stop(otvet, vopros, komanda, net_tekst):
    """Записать можно только на голое «да»; «нет» — ничего не пишем; всё остальное — вопрос снова."""
    s = soglasie(otvet)
    if s == 'да':
        return
    if s == 'нет':
        raise Otkaz(10, 'DECLINED', 'СКАЖИ ЧЕЛОВЕКУ дословно:\n«%s»\n\nБольше ничего не делай.' % net_tekst)
    raise Otkaz(10, 'NOCHOICE', 'СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением:\n«Записываю только «да» или «нет». '
                                '%s»\n\n%s' % (vopros, _v_vvod(komanda)))


def _imya_ili_vopros(imya, pod_chem, komanda):
    if not imya_cheloveka(imya):
        raise Otkaz(10, 'NONAME', 'СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением:\n«Как вас записать под %s — фамилия и '
                                  'имя?»\n\n%s Должность — не имя; имя из учётной записи не бери; сказанное им '
                                  'раньше программа помнит.' % (pod_chem, _v_vvod(komanda)))


def k_release(args):
    if len(args) < 1:
        raise Otkaz(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: `release <номер> otvet=-` — ответ человека стандартным вводом.')
    ref = args[0]
    P = papka(ref)
    Z = zagruzit_zapros(P, ref)
    kv = _kv(args[1:])
    H = _hod(P)
    if Z['procedure'] in ('223', '44'):
        raise Otkaz(10, 'MANUAL', 'СКАЖИ ЧЕЛОВЕКУ дословно:\n«Закупка по %s-ФЗ идёт через площадку по положению о '
                                  'закупке — выпуск и отправка ваши, я готовлю только сравнение заявок.»' % Z['procedure'])
    if not H.get('package') or H['package'].get('fingerprint') != otpechatok(Z):
        raise Otkaz(10, 'NOTSHOWN', 'ТВОЯ РАБОТА: выпуск записывается только для показанного пакета, а пакет не '
                                    'собран или запрос изменился. Выполни `package %s` и покажи пакет.' % ref)
    slova, imya = kv.get('otvet', kv.get('text', '')), kv.get('name', '')
    if PRIKAZ_RX.search(slova):
        raise Otkaz(10, 'SELF', 'СКАЖИ ЧЕЛОВЕКУ дословно:\n«Проверить, кто пишет, я не могу, и выпуск — ваш шаг: я '
                                'ничего не выпускаю и не отправляю. Если пакет годится — ответьте «да».»')
    _soglasie_ili_stop(slova, VOPROS_VYPUSKA, 'release %s otvet=-' % ref,
                       'Пакет не выпущен, поставщикам ничего не уходило. Скажите, что в нём поправить, — соберу '
                       'заново.')
    # «да» уже принято: в следующей команде оно стоит словом, имя — стандартным вводом (один ввод на команду)
    _imya_ili_vopros(imya, 'выпуском пакета', 'release %s otvet=да name=-' % ref)
    H['release'] = {'by': imya, 'words': slova, 'at': _seychas(), 'fingerprint': H['package']['fingerprint']}
    _hod_zapisat(P, H)
    return ('СКАЖИ ЧЕЛОВЕКУ дословно:\n«Записал выпуск пакета %s: %s, %s. Поставщикам ничего не уходило. Дальше — '
            'черновики писем.»\n\nЗатем выполни `draft %s`.' % (ref, imya, H['release']['at'][:16].replace('T', ' '),
                                                               ref))


# ---------------------------------------------------------------- письма

def _uslovia_zaderzhki(Z, c, H):
    u = []
    if not str(c.get('email') or '').strip():
        u.append('адреса нет')
    if not _data(Z.get('response_due')):
        u.append('в пакете нет срока ответа')
    if c.get('approval_status') == 'not_confirmed_approved' and not str(c.get('requalification') or '').strip():
        u.append('%s не подтверждён как одобренный, решения о переаттестации нет' % c['name'])
    return u


def _telo_pisma(Z):
    part, b = Z['part'], Z.get('buyer') or {}
    rev = (part.get('revision_drawing') or {}).get('value')
    telo = ['Добрый день!', '',
            ('Просим цену: %s. Запрос цены %s с формой ответа — во вложении.' % (
                part.get('name') or part['number'], Z['event_ref'])) if part.get('catalog_item') else
            'Просим цену: %s%s%s%s. Запрос цены %s с формой ответа — во вложении.' % (
                '%s, деталь ' % part['operation'] if str(part.get('operation') or '').strip() else '',
                part['number'], ' «%s»' % part['name'] if part.get('name') else '',
                ', изменение %s' % rev if rev else '', Z['event_ref']),
            'Срок ответа — %s. Ответ — на %s, по форме из запроса: ответ в другой форме вернём на '
            'переоформление.' % (Z.get('response_due') or '[срок ответа не задан]',
                                 b.get('reply_to') or '[адрес для ответа не задан]')]
    if b.get('tech_contact'):
        telo.append('Технические вопросы — %s.' % b['tech_contact'])
    return telo


def _pismo(Z, c, uslovia, vid='ПИСЬМО ПОСТАВЩИКУ', telo=None):
    part, b = Z['part'], Z.get('buyer') or {}
    rev = (part.get('revision_drawing') or {}).get('value')
    shapka = '=== %s — %s — %s %s ===' % (vid, ZADERZHANO if uslovia else MOZHNO, c['inn'], c['name'])
    tema = 'Запрос цены %s — %s%s, %s' % (Z['event_ref'], part['number'], ' изм. %s' % rev if rev else '',
                                          part['operation'])
    if telo is None:
        telo = _telo_pisma(Z)
    s = [shapka, 'Кому: %s' % (c.get('email') or '[адрес не найден]'), 'Тема: %s' % tema, ''] + telo + \
        ['', 'С уважением,', b.get('company') or '', KONEC]
    return '\n'.join(s)


def _obshchie(uslovia_po):
    spiski = list(uslovia_po.values())
    if len(spiski) < 2:
        return []
    return [u for u in spiski[0] if all(u in x for x in spiski[1:])]


def _sobrat_pisma(Z, H, spisok, vid, telo_fn=None, dop=()):
    uslovia = {c['inn']: list(dop) + _uslovia_zaderzhki(Z, c, H) for c in spisok}
    obshchie = _obshchie(uslovia)
    s = []
    if obshchie:
        s.append('Задержаны все черновики: %s.\n' % '; '.join(obshchie))
    pisma = {}
    for c in spisok:
        u = uslovia[c['inn']]
        svoi = [x for x in u if x not in obshchie]
        if u:
            s.append('Задержано: %s%s.' % ('общие условия выше' if obshchie else '',
                                           ('; ' if obshchie and svoi else '') + '; '.join(svoi)))
        else:
            s.append('Готово к отправке закупщиком.')
        p = _pismo(Z, c, u, vid, telo_fn(c) if telo_fn else None)
        pisma[c['inn']] = p
        s.append(p + '\n')
    return '\n'.join(s).rstrip(), pisma


VIDY_PISEM = {'ПИСЬМО ПОСТАВЩИКУ': ('Письмо', 'О запросе цены %s'),
              'НАПОМИНАНИЕ ПОСТАВЩИКУ': ('Напоминание', 'Напоминание о запросе цены %s'),
              'ПЕРЕОФОРМЛЕНИЕ': ('Переоформление', 'О переоформлении ответа на запрос цены %s')}


def _vypustit_pisma(Z, H, spisok, vid, telo_fn=None, dop=()):
    """Письма для людей — в «Документы/Закупки», по письму на поставщика; строка человеку без путей."""
    imya, tema = VIDY_PISEM[vid]
    itogi = []
    for c in spisok:
        u = list(dop) + _uslovia_zaderzhki(Z, c, H)
        if vid == 'ПЕРЕОФОРМЛЕНИЕ':
            u = [x for x in u if 'срока ответа' not in x]
        telo = telo_fn(c) if telo_fn else _telo_pisma(Z)
        itogi.append(VZ.vypustit(VZ.pismo_doc(Z, c, u, telo, _segodnya(), tema % Z['event_ref']),
                                 '%s-%s-%s' % (imya, Z['event_ref'], c['inn']), ('html', 'pdf', 'docx')))
    return ('%s — в папке «Документы», раздел «Закупки», по файлу на поставщика: %s.'
            % ({'Письмо': 'Письма', 'Напоминание': 'Напоминания', 'Переоформление': 'Просьба переоформить'}[imya],
               itogi[0] if len(set(itogi)) == 1 else '; '.join(itogi)))


def k_draft(args):
    if len(args) != 1:
        raise Otkaz(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: `draft <номер события>`.')
    ref = args[0]
    P = papka(ref)
    Z = zagruzit_zapros(P, ref)
    if Z['procedure'] in ('223', '44'):
        raise Otkaz(10, 'MANUAL', 'СКАЖИ ЧЕЛОВЕКУ дословно:\n«Закупка по %s-ФЗ: писем поставщикам нет — извещение и '
                                  'документация по положению о закупке, подача через площадку. Это ваш ручной шаг; я '
                                  'готовлю сравнение заявок, когда они придут.»' % Z['procedure'])
    H = _hod(P)
    fp = otpechatok(Z)
    if not H.get('package') or H['package'].get('fingerprint') != fp:
        raise Otkaz(10, 'NOTSHOWN', 'ТВОЯ РАБОТА: пакет не собран или запрос изменился. Выполни `package %s`.' % ref)
    if not H.get('release') or H['release'].get('fingerprint') != fp:
        raise Otkaz(10, 'NORELEASE', 'ТВОЯ РАБОТА: пакет не выпущен закупщиком. Покажи пакет (`package %s`) и задай '
                                     'вопрос о выпуске.' % ref)
    spisok = _priglasheny(Z)
    if not spisok:
        raise Otkaz(10, 'NOCAND', 'СПРОСИ ЧЕЛОВЕКА дословно:\n«Кому писать? В запросе нет ни одного кандидата.»')
    tekst, pisma = _sobrat_pisma(Z, H, spisok, 'ПИСЬМО ПОСТАВЩИКУ')
    _, nar = proverit_naruzhu(tekst, Z)
    if nar:
        raise Otkaz(10, 'LEAK', 'ТВОЯ РАБОТА: в черновики попало запретное:\n- %s\n\nИсправь поля %s и снова `draft %s`.'
                    % ('\n- '.join(nar), ZAPROS, ref))
    _zapisat(os.path.join(P, PISMA), tekst + '\n')
    dok = _vypustit_pisma(Z, H, spisok, 'ПИСЬМО ПОСТАВЩИКУ')
    for c in spisok:
        z = H['suppliers'].setdefault(c['inn'], {})
        z['drafted_at'] = _seychas()
        z['draft_fp'] = otpechatok(pisma[c['inn']])
        z['draft_package_fp'] = fp
        z.setdefault('status', 'черновик')
    _hod_zapisat(P, H)
    return ('СКАЖИ ЧЕЛОВЕКУ дословно, целиком:\n«%s\n\n%s\n\nЯ ничего не отправлял: отправьте каждое письмо из своей '
            'почты, пакет приложите. Когда отправите — напишите, кому и какого числа.»\n\nНа каждого поставщика, о котором он '
            'скажет «отправил», — `track %s inn=<ИНН> status=sent date=<ГГГГ-ММ-ДД из его слов> text=- <<\'OTVET\'`, '
            'следом его слова целиком, последней строкой OTVET. «Отправь сам» — не отправка: скажи, что письма '
            'отправляет он.'
            % (tekst, dok, ref))


# ---------------------------------------------------------------- учёт ответов

def _predlozheniya(P):
    out = {}
    for imya in sorted(os.listdir(P)):
        m = re.match(r'^предложение-(\d{10}|\d{12})\.json$', imya)
        if m:
            out[m.group(1)] = _predlozhenie(P, m.group(1))
    return out


def sostoyanie(Z, H, inn, B):
    """(состояние, дней просрочки или None, срок). Молчание — «нет ответа», не «отказался»."""
    z = H['suppliers'].get(inn) or {}
    do = _data(z.get('extended_to')) or _data(Z.get('response_due'))
    if inn in B:
        return 'ответил', None, do
    if z.get('status') == 'отказался':
        return 'отказался', None, do
    if z.get('sent_at'):
        if do and _segodnya() > do:
            return 'нет ответа', (_segodnya() - do).days, do
        return ('продлено до %s' % do.isoformat()) if z.get('extended_to') else 'отправлено', None, do
    if z.get('drafted_at'):
        return 'черновик', None, do
    return 'писем не было', None, do


def _tablica_ucheta(Z, H, B):
    s = ['| Поставщик | ИНН | Одобрение | Черновик | Отправлено (со слов закупщика) | Срок | Состояние | '
         'Напоминание |', '|---|---|---|---|---|---|---|---|']
    cifry = []
    for c in _priglasheny(Z):
        z = H['suppliers'].get(c['inn']) or {}
        st, dni, do = sostoyanie(Z, H, c['inn'], B)
        if dni is not None:
            cifry.append('%s: дней просрочки = %s − %s = %d' % (c['name'], _segodnya().isoformat(), do.isoformat(),
                                                               dni))
            st = '%s, %d дн. после срока' % (st, dni)
        s.append('| %s | %s | %s | %s | %s | %s | %s | %s |' % (
            c['name'], c['inn'], ODOBRENIE_TEKST[c['approval_status']], (z.get('drafted_at') or '—')[:10],
            z.get('sent_at') or '—', do.isoformat() if do else '—', st,
            z.get('chased_at') or ('черновик' if z.get('chase_drafted_at') else '—')))
    otpr = [c for c in _priglasheny(Z) if (H['suppliers'].get(c['inn']) or {}).get('sent_at')]
    otv = [c for c in otpr if c['inn'] in B]
    cifry.append('ответили %d из %d, кому отправлено' % (len(otv), len(otpr)))
    return s, cifry


def k_track(args):
    if len(args) < 1:
        raise Otkaz(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: `track <номер события>`.')
    ref = args[0]
    P = papka(ref)
    Z = zagruzit_zapros(P, ref)
    H = _hod(P)
    kv = _kv(args[1:])
    if 'inn' in kv:
        return _track_zapis(ref, P, Z, H, kv)
    B = _predlozheniya(P)
    tab, cifry = _tablica_ucheta(Z, H, B)
    molchat = [c for c in _priglasheny(Z) if sostoyanie(Z, H, c['inn'], B)[0] == 'нет ответа']
    napom = ''
    if molchat and Z['procedure'] == 'свободная':
        novyy = _data(kv.get('new_due'))

        def telo(c):
            part = Z['part']
            return ['Добрый день!', '',
                    'Напоминаем о запросе цены %s — %s, деталь %s. Срок ответа был %s.' % (
                        Z['event_ref'], part['operation'], part['number'], Z.get('response_due')),
                    'Просим прислать ответ по форме из пакета до %s.' % (novyy.isoformat() if novyy else
                                                                          '[новый срок — впишите]')]
        spisok = molchat
        tekst, pisma = _sobrat_pisma(Z, H, spisok, 'НАПОМИНАНИЕ ПОСТАВЩИКУ', telo,
                                     () if novyy else ('новый срок не задан — назовите его',))
        _, nar = proverit_naruzhu(tekst, Z)
        if nar:
            raise Otkaz(14, 'FAILURE', 'СКАЖИ ЧЕЛОВЕКУ дословно:\n«Черновик напоминания не прошёл проверку: %s.»'
                        % '; '.join(nar))
        _zapisat(os.path.join(P, NAPOMINANIYA), tekst + '\n')
        dok = _vypustit_pisma(Z, H, spisok, 'НАПОМИНАНИЕ ПОСТАВЩИКУ', telo,
                              () if novyy else ('новый срок не задан — назовите его',))
        for c in spisok:
            H['suppliers'].setdefault(c['inn'], {})['chase_drafted_at'] = _seychas()
        _hod_zapisat(P, H)
        napom = ('\n\nНапоминания — черновики, я ничего не отправлял:\n%s\n\n%s' % (tekst, dok))
    shag = _gde_my(Z, H, B)
    return ('СКАЖИ ЧЕЛОВЕКУ дословно:\n«Учёт по событию %s (на %s):\n%s\n\n%s.%s\nСобытие открыто: молчание — не отказ, '
            'закрывает его только ваше решение.%s»\n\nЗапись со слов закупщика: `track %s inn=<ИНН> '
            'status=sent|chased|extended|declined date=<ГГГГ-ММ-ДД> text=- <<\'OTVET\'`, следом его слова, последней '
            'строкой OTVET; для отказа — quote=- вместо text=- (слова поставщика из ответ-<ИНН>.md).'
            % (ref, _segodnya().isoformat(), '\n'.join(tab), cifry[-1].capitalize(),
               ('\n' + '\n'.join(cifry[:-1])) if len(cifry) > 1 else '', napom, ref) + '\n\nГде мы: ' + shag)


def _gde_my(Z, H, B):
    if not H.get('package'):
        return 'пакет не собран — `package`.'
    if Z['procedure'] in ('223', '44'):
        return 'закупка по %s-ФЗ вручную; заявки — `ingest`, сравнение — `compare`.' % Z['procedure']
    if not H.get('release'):
        return 'пакет собран, ждёт выпуска закупщиком — `release`.'
    if not any(z.get('drafted_at') for z in H['suppliers'].values()):
        return 'пакет выпущен, черновиков писем нет — `draft`.'
    if not any(z.get('sent_at') for z in H['suppliers'].values()):
        return 'черновики показаны, ждём слов закупщика об отправке.'
    if os.path.isfile(os.path.join(papka(Z['event_ref']), VYBOR)):
        return 'выбор записан; новые ответы показываются, выбор не меняют.'
    if B:
        return 'ответы есть (%d) — `compare`.' % len(B)
    return 'письма отправлены, ждём ответов.'


def _track_zapis(ref, P, Z, H, kv):
    inn, status = kv.get('inn', ''), kv.get('status', '')
    c = _kand(Z, inn)
    if not c:
        raise Otkaz(10, 'NOSUPPLIER', 'ТВОЯ РАБОТА: поставщика с ИНН %s нет среди кандидатов zapros.json.' % inn)
    if Z['procedure'] in ('223', '44') and status in ('sent', 'chased'):
        raise Otkaz(10, 'MANUAL', 'СКАЖИ ЧЕЛОВЕКУ дословно:\n«Закупка по %s-ФЗ — писем нет, учёт отправок не веду.»'
                    % Z['procedure'])
    z = H['suppliers'].setdefault(inn, {})
    slova = kv.get('text', '')
    dt = _data(kv.get('date'))
    if status in ('sent', 'chased', 'extended'):
        if not dt:
            raise Otkaz(10, 'NODATE', 'СПРОСИ ЧЕЛОВЕКА дословно:\n«Какого числа?»\n\nДату пиши с его слов.')
    if status in ('sent', 'chased'):
        if _budushchaya(dt):
            raise Otkaz(10, 'FUTURE', 'СПРОСИ ЧЕЛОВЕКА дословно:\n«%s ещё не наступило — письмо уже отправлено или '
                                      'только будет?»' % dt.isoformat())
        if PRIKAZ_RX.search(slova) or not OTPRAVIL_RX.search(slova) or NE_OTPRAVIL_RX.search(_norm(slova)):
            raise Otkaz(10, 'NOTSENT', 'СКАЖИ ЧЕЛОВЕКУ дословно:\n«Я ничего не отправляю: письма уходят из вашей '
                                       'почты. Когда отправите — напишите, кому и какого числа.»')
    if status == 'sent':
        if not z.get('draft_fp') or z.get('draft_package_fp') != otpechatok(Z):
            raise Otkaz(10, 'NOTSHOWN', 'ТВОЯ РАБОТА: черновик письма для %s не показан или пакет изменился. Выполни '
                                        '`draft %s` и покажи черновики.' % (c['name'], ref))
        z.update(status='отправлено', sent_at=dt.isoformat(), sent_words=slova, sent_recorded_at=_seychas())
        dati = [_data(x.get('sent_at')) for x in H['suppliers'].values() if x.get('sent_at')]
        H['rfq_issued_at'] = min(dati).isoformat()
        itog = 'отправлено %s (со слов: «%s»)' % (dt.isoformat(), slova)
        if (Z.get('triggered_by') or {}).get('kind') == 'supplier_caused_flag':
            itog += '. Запрос поставщикам — третья отметка цепочки: %s.%s' % (
                H['rfq_issued_at'], otrezki_flaga(prochitat_flag(Z, P), H['rfq_issued_at']))
    elif status == 'chased':
        if not z.get('chase_drafted_at'):
            raise Otkaz(10, 'NOTSHOWN', 'ТВОЯ РАБОТА: черновика напоминания для %s не было — выполни `track %s`.'
                        % (c['name'], ref))
        z.update(chased_at=dt.isoformat(), chased_words=slova)
        itog = 'напоминание отправлено %s' % dt.isoformat()
    elif status == 'extended':
        z.update(extended_to=dt.isoformat(), extended_words=slova)
        itog = 'срок продлён до %s (прежний — %s)' % (dt.isoformat(), Z.get('response_due'))
    elif status == 'declined':
        citata = kv.get('quote', '')
        po = os.path.join(P, 'ответ-%s.md' % inn)
        if not citata or not os.path.isfile(po) or _norm(citata) not in _norm(_tekst(po)):
            raise Otkaz(10, 'NOTDECLINED', 'СКАЖИ ЧЕЛОВЕКУ дословно:\n«Отказом считаю только письменный отказ '
                                           'поставщика. Молчание — «нет ответа», событие остаётся открытым. Если '
                                           'отказ есть — пришлите его текст.»\n\nТекст отказа положи в %s как есть '
                                           'и передай цитату стандартным вводом: quote=- <<\'OTVET\', следом '
                                           'цитата, последней строкой OTVET.' % _put(po))
        z.update(status='отказался', declined_quote=citata, declined_recorded_at=_seychas())
        itog = 'отказался письменно: «%s»' % citata
    else:
        raise Otkaz(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: status — sent, chased, extended или declined.')
    _hod_zapisat(P, H)
    _uchet_zapisat(P, Z, H)
    return 'СКАЖИ ЧЕЛОВЕКУ дословно:\n«Записал: %s — %s.»' % (c['name'], itog)


# ---------------------------------------------------------------- ответ поставщика: карточка и разбор

def _klyuchi_cen(Z):
    return ['Цена %s' % _q(b) for b in Z['breaks']]


def zagotovka_kartochki(Z, inn):
    c = _kand(Z, inn) or {}
    s = ['Поставщик: %s' % (c.get('name') or ''), 'ИНН: %s' % inn, 'Получен: ', 'Как получен: письмо', 'Источник: ',
         'Валюта: ', 'НДС: '] + ['%s: ' % k for k in _klyuchi_cen(Z)] + ['%s: ' % k for k in POLYA[2:]] + \
        ['%s: ' % k for k in POVTORNYE]
    return '\n'.join(s) + '\n'


def prochitat_kartochku(tekst, Z):
    ceny = _klyuchi_cen(Z)
    znaya = set(SLUZHEBNYE + POLYA + POVTORNYE) | set(ceny)
    K, osh = {k: [] for k in POVTORNYE}, []
    for n, s in enumerate(tekst.splitlines(), 1):
        if not s.strip() or s.lstrip().startswith('#'):
            continue
        m = re.match(r'^\s*([^:]+?)\s*:\s*(.*)$', s)
        if not m:
            osh.append('строка %d «%s» — нужно «Поле: значение»' % (n, s.strip()))
            continue
        k, v = m.group(1), m.group(2).strip()
        if k not in znaya:
            osh.append('строка %d: поля «%s» в форме нет; поля цен: %s' % (n, k, ', '.join(ceny)))
            continue
        if k in POVTORNYE:
            if v.lower() not in PUSTO:
                K[k].append(v)
        elif k in K:
            osh.append('поле «%s» дважды' % k)
        else:
            K[k] = '' if v.lower() in PUSTO else v
    return K, osh


def _cena(v, b):
    """(цена за единицу разрыва или None, причина пустоты)."""
    return _cena_ed(v, b)[:2]


ZNAK_DENEG = r'(?:₽|руб\w*\.?|р\.|р(?![а-яa-z])|\$|€|usd|eur|cny|юан\w*|долл\w*|евро)'
# слова, после которых число остаётся суммой: «15 000 разово», «3 900 за партию»; после других слов число — количество
# или срок («2 приспособления», «500 шт», «10 дней»)
SLOVA_PRI_SUMME = ('за', 'до', 'при', 'на', 'без', 'с', 'в', 'и', 'или', 'не', 'разово', 'единоразово',
                   'единовременно', 'ндс', 'включая', 'вкл', 'итого', 'всего')


def _summa_deneg(s):
    """(сумма или None, причина) — по месту числа, а не по значению: число со знаком денег («45 000 руб.», «45 тыс.»);
    без знака — единственное число, за которым нет слова количества или срока. Два разных — неясно, не догадка."""
    t = _bez_dat(_norm(s))
    if re.search(r'\d\s*(?:-|\.\.\.?)\s*\d|\bот\s+\d[\d\s,.]*\s*%s?\s*до\s+\d' % ZNAK_DENEG, t):
        return None, 'диапазон'
    dengi, golye = [], []
    for nach, kon, x, otk in _chisla_teksta(t):
        do, posle = t[max(0, nach - 30):nach], t[kon:]
        if NE_DENGI_DO_RX.search(do):
            continue
        if otk:
            return None, otk   # спорное число («1.234» — тысяча или дробь?) не угадываем
        mn = re.match(r'\s*(тыс\w*\.?|млн\.?)?\s*(%s)?' % ZNAK_DENEG, posle)
        if mn.group(1) or mn.group(2) or re.search(r'[$€₽]\s*$', do):
            dengi.append(x * (1000 if (mn.group(1) or '').startswith('тыс') else 1000000 if mn.group(1) else 1))
            continue
        slovo = re.match(r'\s*([а-яa-z]+|%)', posle)
        if slovo and slovo.group(1) not in SLOVA_PRI_SUMME:
            continue
        golye.append(x)
    vse = sorted(set(dengi or golye))
    if len(vse) == 1:
        return vse[0], ''
    return None, 'не названа' if not vse else 'неясно, какое число — цена'


def _cena_osnastki(v):
    """(цена оснастки или None, причина). Поставщик пишет, как хочет: «2 приспособления — 45 000 руб.» — цена 45 000,
    а не 2. Цена за штуку оснастки («по 22 500 руб.», «2 × 22 500») — не сумма: на количество не множим, спрашиваем."""
    t = _bez_dat(_norm(v))
    if re.search(r'(?:^|[\s,(])по\s+\d|\d\s*(?:шт\w*\.?|ед\w*\.?)?\s*[x×*]\s*\d|'
                 r'(?:/|\bза\s+(?:1\s*)?)(?:шт|штук|ед(?![а-я])|единиц)|\bкажд', t):
        return None, 'названа за штуку — нужна сумма за всю оснастку'
    return _summa_deneg(t)


def _cena_ed(v, b):
    """(цена за единицу разрыва или None, причина пустоты, (цена, единица) как названо — при пересчёте единицы).
    Цена партии остаётся ценой партии: на количество её не делим. Цена за другую единицу той же меры («руб./т» при
    разрыве в кг) переводится точно, с записью, как названа; другая мера (за шт при разрыве в кг) — пусто."""
    if not v:
        return None, 'не указано', None
    t = _norm(v)
    q = b['qty']
    kol = '|'.join(re.escape(x) for x in (str(int(q)) if float(q).is_integer() else str(q), _norm(den(q))))
    # «100 шт — 38 руб./шт»: число разрыва в начале — подпись строки, а не цена; только когда за ним единица или
    # тире: «10 500 руб./шт» при разрыве 10 и «100,50» при разрыве 100 — цена целиком
    t = re.sub(r'^(?:при\s+|на\s+|от\s+)?(?:%s)(?![\d.,]?\d)(?:\s*(?:%s|%s\w*)\.?\s*[-:]?|\s*[-:])\s*'
               % (kol, ED_RX, re.escape(_norm(b['uom']))), '', t)
    if re.search(r'с\s+ндс|в\s+т\.\s*ч\.?\s*ндс|в\s+том\s+числе\s+ндс|включая\s+ндс|вкл\.?\s*ндс|'
                 r'с\s+уч[её]том\s+ндс|ндс\s+включ|включ\w*\s+ндс', t):
        return None, 'с НДС', None
    if re.search(r'за\s+(?:вс\w*\s+|весь\s+|эту\s+|данн\w+\s+)?(?:парти|лот|объ[её]м)|за\s+вс\w+|за\s+весь|'
                 r'за\s+комплект|итого|всего|за\s+(?!1\s*%s)\d[\d\s]*(?:[.,]\d+)?\s*%s' % (ED_RX, ED_RX), t):
        return None, 'за партию', None
    if re.search(r'\d\s*(?:-|\.\.\.?)\s*\d|\bот\s+\d[\d\s,.]*\s*(?:₽|руб\S*)?\s*до\s+\d', t):
        return None, 'диапазон', None
    if spornye(t):
        return None, 'неясно, какое число — цена', None
    # число целиком и по общему правилу: «1.250,50 руб./шт» — 1 250,5, а не 250,5 (проверка Fable 07.12)
    m = re.search(r'(?<![\d.,])(\d{1,3}(?:[   ]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)*)\s*(?:₽|руб\S*|р\.|\$|€|usd|eur|'
                  r'cny|юан\S*|долл\S*|евро)?\s*(?:/|за\s+)(?:1\s*)?(%s)' % ED_RX, t)
    if m:
        try:
            cena = RZ.chislo(m.group(1))
        except RZ.Otkaz:
            return None, 'неясно, какое число — цена', None
        ed, ed_b = edinica(m.group(2)), edinica(b['uom'])
        if ed and ed_b and ed[0] == ed_b[0]:
            return cena, '', None
        k = kolichestvo_v(1, b['uom'], m.group(2)) if ed and ed_b else None
        if k is None:
            return None, 'за другую единицу', None  # «95 руб./кг» при разрыве в листах — не цена листа
        return round(cena * k, 6), '', (cena, ed[0])
    m = re.search(r'\d\s*(?:₽|руб\S*|р\.|\$|€|usd|eur|cny|юан\S*|долл\S*|евро)?\s*(?:/|\bза\s+)(?:1\s*)?([а-яa-z]{2,})', t)
    if m and not _norm(m.group(1)).startswith(_norm(b['uom']).rstrip('.')[:3]):
        return None, 'за другую единицу', None  # «95 руб./рулон» при разрыве в листах
    ch = chisla(t)
    if len(ch) == 1:
        return ch[0], '', None
    return None, 'неясно, какое число — цена', None


VALYUTY_RX = (('RUB', r'руб|₽|\bр\.|rub'), ('USD', r'\$|usd|доллар'), ('EUR', r'€|eur|евро'), ('CNY', r'cny|юан|¥'))
OPLATA_RX = r'(?:оплат\w*|расч[её]т\w*|плат[её]ж\w*|платим|платить)\s+(?:\w+\s+){0,2}?в\s+\S+'


def _valyuty(t):
    return [kod for kod, rx in VALYUTY_RX if re.search(rx, t)]


def _valyuta(v):
    """Валюта цены или None. Названо несколько — None: какую брать, не угадываю."""
    k = _valyuty(_norm(v))
    return k[0] if len(k) == 1 else None


def _valyuta_i_oplata(v):
    """(валюта цены, валюта оплаты или None, сколько валют названо). «Доллары США, оплата в рублях» — цена в USD,
    оплата в RUB: курса нет — в ранг такая цена не идёт."""
    t = _norm(v)
    vse = _valyuty(t)
    if len(vse) <= 1:
        return (vse[0] if vse else None), None, len(vse)
    cena = _valyuty(re.sub(OPLATA_RX, ' ', t))
    oplata = [k for k in vse if k not in cena]
    if len(cena) == 1 and len(oplata) == 1:
        return cena[0], oplata[0], len(vse)
    return None, None, len(vse)


def _nds(v):
    """(ставка, статус). «УСН 6 %» — ставка налога УСН, не НДС; «УСН, но НДС платим 5 процентов» — плательщик 5 %."""
    t = _norm(v)
    if not t:
        return None, None
    t = re.sub(r'(?:усн|упрощ\w*(?:\s+систем\w*)?(?:\s+налогообложени\w*)?)\s*[,(:-]?\s*(?:доходы\s*)?'
               r'\d+(?:[.,]\d+)?\s*(?:%|процент\w*)', ' усн ', t)
    proc = r'(\d+(?:[.,]\d+)?)\s*(?:%|процент)'
    if re.search(r'не\s+облага|без\s+ндс|усн|упрощ|не\s+плательщ|не\s+являемся\s+плательщ|освобожд', t):
        m = re.search(r'ндс\D{0,20}?' + proc, t)
        if m:
            return float(m.group(1).replace(',', '.')), 'плательщик'
        return None, 'не облагается'
    m = re.search(proc, t)
    if m:
        return float(m.group(1).replace(',', '.')), 'плательщик'
    return None, None


def srok(v):
    """(число, единица: раб|кал|нед|мес, событие) или None, если нет числа или события."""
    t = _norm(v)
    m = re.search(r'(\d+)\s*(?:-\s*(\d+)\s*)?(раб\w*\s*(?:дн\w*|д\.)|календ\w*\s*(?:дн\w*|д\.)|дн\w*|д\.|недел\w*|нед\.?|'
                  r'месяц\w*|мес\.?)', t)
    sob = re.search(r'(?:^|\s)(?:от|с|после)\s+(?:момента\s+|даты\s+|дня\s+)?[а-яa-z]{3,}', t)
    if not m or not sob:
        return None
    n = int(m.group(2) or m.group(1))
    e = m.group(3)
    ed = 'раб' if e.startswith('раб') else 'нед' if e.startswith('нед') else 'мес' if e.startswith('мес') else 'кал'
    return n, ed, sob.group(0).strip()


def _gotovo_k(start, s):
    n, ed, _ = s
    if ed == 'раб':
        return _plus_rabochie(start, n)
    if ed == 'нед':
        return start + datetime.timedelta(days=7 * n)
    if ed == 'мес':
        return _plus_mesyacy(start, n)
    return start + datetime.timedelta(days=n)


def _poluchen(v):
    v = str(v or '').strip()
    m = re.match(r'^(\d{4}-\d{2}-\d{2})(?:[T ](\d{1,2}:\d{2}))?\s*([+-]\d{2}:?\d{2})?$', v)
    if not m:
        d = _data(v)
        return (d.isoformat(), d) if d else (None, None)
    d = _data(m.group(1))
    if not d:
        return None, None
    if m.group(2) and m.group(3):
        pz = m.group(3) if ':' in m.group(3) else m.group(3)[:3] + ':' + m.group(3)[3:]
        return '%sT%s:00%s' % (m.group(1), m.group(2).zfill(5), pz), d
    return m.group(1), d


def razobrat(Z, inn, K, syroy, P):
    """Карточка → предложение по договору. Перенос, не приведение; пропуски считает код, перебирая поля формы."""
    c = _kand(Z, inn)
    nedoslovno = []
    for k in list(POLYA) + _klyuchi_cen(Z):
        v = K.get(k) or ''
        if v and _norm(v) not in _norm(syroy):
            nedoslovno.append('%s: «%s»' % (k, v))
    for k in POVTORNYE:
        for v in K.get(k) or []:
            if _norm(v) not in _norm(syroy):
                nedoslovno.append('%s: «%s»' % (k, v))
    if nedoslovno:
        raise Otkaz(10, 'NOTVERBATIM', 'ТВОЯ РАБОТА: в карточке значения не слово в слово из ответа поставщика:\n- %s\n\n'
                                       'Перепиши выпиской из ответ-%s.md как есть: не дели цену партии на штуки, не '
                                       'пересчитывай, не додумывай. Чего поставщик не сказал — оставь пустым. Затем '
                                       'снова `ingest %s %s`.' % ('\n- '.join(nedoslovno), inn, Z['event_ref'], inn))
    propusk = []
    received_at, d_pol = _poluchen(K.get('Получен'))
    iz_budushchego, d_iz_budushchego = _poluchen_iz_budushchego(received_at, d_pol), d_pol
    if iz_budushchego:
        d_pol = None  # дата позже сегодняшней — не доверяем: срок действия цены от неё не считается
    valyuta, oplata, nazvano_valyut = _valyuta_i_oplata(K.get('Валюта'))
    osnova_v = 'поле «Валюта»'
    if not valyuta and not nazvano_valyut:
        znaki = set(_valyuta(K.get(k)) for k in _klyuchi_cen(Z) if K.get(k))
        znaki.discard(None)
        if len(znaki) == 1:
            valyuta, osnova_v = znaki.pop(), 'знак в цене'
    stavka, nds_status = _nds(K.get('НДС'))
    s1, s2 = K.get('Срок первой партии') or '', K.get('Срок серийной партии') or ''
    breaks = []
    for b, k in zip(Z['breaks'], _klyuchi_cen(Z)):
        v = K.get(k) or ''
        u, pr, nazvano = _cena_ed(v, b)
        z = {'quantity': b['qty'], 'uom': b['uom'], 'unit_price': u, 'as_quoted': v or 'не указано',
             'lead_time_first_article': s1 or None, 'lead_time_production': s2 or None,
             'source_ref': 'ответ-%s.md, %s' % (inn, k)}
        if u is None:
            z['unit_price_null_reason'] = pr
            propusk.append('цена за единицу при %s%s' % (_q(b), ' (%s)' % pr if pr != 'не указано' else ''))
        if nazvano:
            z['unit_price_quoted'] = {'price': nazvano[0], 'uom': nazvano[1]}
        breaks.append(z)
    if not valyuta:
        propusk.append('валюта' if nazvano_valyut < 2 else 'валюта цены (названо несколько, какая у цены — неясно)')
    if not nds_status:
        propusk.append('НДС')
    if not srok(s1):
        propusk.append('срок первой партии от названного события')
    if not srok(s2):
        propusk.append('срок серийной партии от названного события')
    osn = _norm(K.get('Оснастка'))
    v_cene = _norm(K.get('Оснастка в цене'))
    t_cena, t_v_cene, t_zametka = None, None, None
    ne_v_cene = re.search(r'не\s+(?:в\s+цен|включ|вход)|(?:в\s+цен\w*|включ\w*)\s*[:\-]?\s*(?:нет|не)(?![а-я])|'
                          r'в\s+цену\s+не', osn) or re.match(r'^(?:нет|не\s)', v_cene)
    if not ne_v_cene and (re.search(r'в\s+цен|включ', osn) or re.match(r'^(да|включена)', v_cene)):
        t_v_cene = True
        propusk.append('цена оснастки отдельно от цены детали')
    elif re.search(r'не\s+нужн|не\s+требу|без\s+оснастк|оснастк\w*\s+не\s+(?:нужн|треб)|не\s+понадоб', osn):
        t_cena, t_zametka, t_v_cene = 0, K.get('Оснастка'), False
    elif chisla(osn):
        t_cena, prichina = _cena_osnastki(osn)
        t_zametka = K.get('Оснастка')
        t_v_cene = False if not v_cene else (not v_cene.startswith('да'))
        if t_cena is None:
            propusk.append('оснастка: цена или слова, что не нужна' if prichina == 'не названа' else
                           'цена оснастки (%s)' % prichina)
    else:
        propusk.append('оснастка: цена или слова, что не нужна')
        if ne_v_cene:
            t_v_cene = False
    vladelec = K.get('Чья оснастка') or None
    if (t_cena or t_v_cene) and not vladelec:
        propusk.append('чья оснастка')
    mp = _norm(K.get('Минимальная партия'))
    moq, moq_uom = None, Z['breaks'][0]['uom']
    sp_mp = spornye(mp)
    if sp_mp:   # «1,000 шт» — тысяча или одна? Не берём и не выбрасываем: в пропуски с числом
        propusk.append('минимальная партия (число «%s» не прочитать однозначно)' % sp_mp[0].tekst)
    elif mp:
        ch = chisla(mp)
        if ch:
            moq = ch[0]
            m = re.search(r'\d\s*(%s)' % ED_RX, mp)
            moq_uom = edinica(m.group(1))[0] if m and edinica(m.group(1)) else moq_uom
        elif re.search(r'нет|не\s+огранич|любо', mp):
            moq = 0
    if moq is None and not sp_mp:
        propusk.append('минимальная партия')
    vd = K.get('Цена действует') or ''
    validity = _data(vd)
    if not validity and vd:
        m = re.search(r'(\d+)\s*(календ\w*\s*)?(дн\w*|д\.|недел\w*|месяц\w*|мес)', _norm(vd))
        if m and d_pol:
            n, e = int(m.group(1)), m.group(3)
            validity = _plus_mesyacy(d_pol, n) if e.startswith('мес') else d_pol + datetime.timedelta(
                days=n * (7 if e.startswith('нед') else 1))
    if not validity:
        propusk.append('срок действия цены')
    tk = _norm(K.get('Требования к качеству'))
    isk = list(K.get('Исключение по требованиям') or [])
    if not tk and not isk:
        priem = 'not_stated'
        propusk.append('принятие требований к качеству')
    elif isk or re.search(r'кроме|за\s+исключени|исключени|не\s+принима|с\s+оговорк|не\s+соглас', tk):
        priem = 'accepted_with_exceptions'
        if not isk:
            isk = [K.get('Требования к качеству')]
    elif re.search(r'принима|соглас|принят|выполн|соблюд', tk):
        priem = 'accepted_all'
    else:
        priem = 'not_stated'
        propusk.append('принятие требований к качеству')
    zapis = {
        'contract_version': KONTRAKT, 'site': Z['site'], 'event_ref': Z['event_ref'],
        'bid_ref': '', 'supersedes': None, 'supplier_inn': inn,
        'supplier_name': c['name'] if c else (K.get('Поставщик') or 'ИНН %s' % inn),
        'supplier_name_verbatim': K.get('Поставщик') or '',
        'approval_status': c['approval_status'] if c else 'not_confirmed_approved',
        'not_on_candidate_list': not c,
        'received_at': received_at, 'received_via': KAK_POLUCHEN.get(_norm(K.get('Как получен')), 'pasted'),
        'source_ref': K.get('Источник'), 'ingested_at': _seychas(),
        'currency': valyuta, 'currency_basis': osnova_v if valyuta else None, 'payment_currency': oplata,
        'vat_rate': stavka, 'vat_status': nds_status, 'vat_as_quoted': K.get('НДС') or None,
        'breaks': breaks, 'tooling_price': t_cena, 'tooling_in_unit_price': t_v_cene,
        'tooling_ownership': vladelec, 'tooling_note': t_zametka, 'moq': moq, 'moq_uom': moq_uom,
        'validity_until': validity.isoformat() if validity else None, 'validity_as_quoted': vd or None,
        'freight_basis': K.get('Базис поставки') or None, 'quality_clause_acceptance': priem,
        'clause_exceptions': isk, 'exceptions': list(K.get('Прочее исключение') or []),
        'conformance': 'off_format' if propusk else 'conforming', 'fields_missing': propusk,
        'restatement_requested': False,
        'raw_sha256': hashlib.sha256(syroy.encode('utf-8')).hexdigest(),
        'after_decision': os.path.isfile(os.path.join(P, VYBOR)),
    }
    if not received_at:
        zapis['received_at_reason'] = 'дата получения не указана'
    elif iz_budushchego:
        zapis['received_at_from_future'] = True
        zapis['received_at_reason'] = ('из будущего: получен %s, а сегодня %s — дате не доверяю, срок цены от неё '
                                       'не считаю' % (d_iz_budushchego.isoformat(), _segodnya().isoformat()))
    return zapis


def k_ingest(args):
    if len(args) != 2:
        raise Otkaz(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: `ingest <номер события> <ИНН>`.')
    ref, inn = args
    if not re.match(r'^\d{10}(\d{2})?$', inn):
        raise Otkaz(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: ИНН — 10 или 12 цифр.')
    P = papka(ref)
    Z = zagruzit_zapros(P, ref)
    H = _hod(P)
    po, pk = os.path.join(P, 'ответ-%s.md' % inn), os.path.join(P, 'карточка-%s.md' % inn)
    if not os.path.isfile(po):
        raise Otkaz(10, 'NORAW', 'ТВОЯ РАБОТА: положи ответ поставщика в %s как есть — текст письма или файла целиком, '
                                 'ничего не правя. Затем снова `ingest %s %s`.' % (_put(po), ref, inn))
    syroy = _tekst(po)
    if not os.path.isfile(pk):
        _zapisat(pk, zagotovka_kartochki(Z, inn))
        raise Otkaz(10, 'CARD', 'ТВОЯ РАБОТА: заполни карточку %s выписками из %s слово в слово: в каждое поле — слова '
                                'поставщика как есть; цену партии не дели на штуки; не сказал — оставь пустым. «Получен», '
                                '«Как получен» (письмо, файл, таблица, вставлено), «Источник» — откуда ответ. Затем '
                                'снова `ingest %s %s`.' % (_put(pk), _put(po), ref, inn))
    K, osh = prochitat_kartochku(_tekst(pk), Z)
    if str(K.get('ИНН') or '').strip() != inn:
        osh.append('ИНН в карточке «%s» не совпадает с %s' % (K.get('ИНН'), inn))
    for k in ('Поставщик', 'Источник'):
        if not K.get(k):
            osh.append('поле «%s» пустое' % k)
    if _norm(K.get('Как получен')) not in KAK_POLUCHEN:
        osh.append('«Как получен» — письмо, файл, таблица или вставлено')
    if osh:
        raise Otkaz(10, 'BADCARD', 'ТВОЯ РАБОТА: карточка %s не принята:\n- %s\n\nИсправь и снова `ingest %s %s`.'
                    % (_put(pk), '\n- '.join(osh), ref, inn))
    zapis = razobrat(Z, inn, K, syroy, P)
    pz = os.path.join(P, 'предложение-%s.json' % inn)
    n = 1
    if os.path.isfile(pz):
        staroe = _predlozhenie(P, inn)
        n = int(staroe['bid_ref'].rsplit('/', 1)[1])
        if staroe.get('raw_sha256') != zapis['raw_sha256']:
            _zapisat_json(os.path.join(P, 'предложение-%s-%d.json' % (inn, n)), staroe)
            zapis['supersedes'] = staroe['bid_ref']
            n += 1
        else:
            zapis['supersedes'] = staroe.get('supersedes')
    zapis['bid_ref'] = '%s/%s/%d' % (ref, inn, n)
    pismo = dok_pereof = ''
    c = _kand(Z, inn) or {'inn': inn, 'name': zapis['supplier_name'], 'email': '',
                         'approval_status': 'not_confirmed_approved', 'requalification': ''}
    if zapis['conformance'] == 'off_format' and Z['procedure'] == 'свободная':
        telo = ['Добрый день!', '',
                'Спасибо за ответ на запрос цены %s. Чтобы сравнить его с другими, просим прислать ответ по форме '
                'из запроса и дописать:' % ref] + ['- %s' % _nedostayot_slovami(f) for f in zapis['fields_missing']] + \
               ['Сами пересчитывать ответ мы не будем.']
        u = [x for x in _uslovia_zaderzhki(Z, c, H) if 'срока ответа' not in x]
        pismo = _pismo(Z, c, u, 'ПИСЬМО ПОСТАВЩИКУ', telo)
        _, nar = proverit_naruzhu(pismo, Z)
        if nar:
            raise Otkaz(14, 'FAILURE', 'СКАЖИ ЧЕЛОВЕКУ дословно:\n«Черновик просьбы переоформить не прошёл проверку: '
                                       '%s.»' % '; '.join(nar))
        _zapisat(os.path.join(P, 'переоформление-%s.md' % inn), pismo + '\n')
        dok_pereof = _vypustit_pisma(Z, H, [c], 'ПЕРЕОФОРМЛЕНИЕ', lambda _c: telo)
        zapis['restatement_requested'] = True
    _zapisat_json(pz, zapis)
    z = H['suppliers'].setdefault(inn, {})
    z['bid_ref'] = zapis['bid_ref']
    _hod_zapisat(P, H)
    ceny = '; '.join('%s — «%s»' % (_q(b), x['as_quoted']) for b, x in zip(Z['breaks'], zapis['breaks']))
    s = ['| Поставщик | Источник | Цены, как написал поставщик | Форма | Не хватает |', '|---|---|---|---|---|',
         '| %s | %s | %s | %s | %s |' % (zapis['supplier_name'], zapis['source_ref'], ceny,
                                         'по форме' if zapis['conformance'] == 'conforming' else 'не по форме',
                                         ', '.join(zapis['fields_missing']) or '—')]
    if zapis['not_on_candidate_list']:
        s.append('\nВнимание: %s нет среди кандидатов — не подтверждён как одобренный.' % zapis['supplier_name'])
    if zapis.get('received_at_from_future'):
        s.append('\nДата получения из будущего: %s. Проверьте её в письме.' % zapis['received_at_reason'][len(
            'из будущего: '):])
    if zapis['after_decision']:
        s.append('\nОтвет пришёл после записи выбора: он будет в сравнении, а запись выбора не меняется, пока вы не '
                 'решите заново.')
    if zapis['supersedes']:
        s.append('\nЭто новая версия ответа: заменяет %s.' % zapis['supersedes'])
    if pismo:
        s.append('\nЧерновик просьбы переоформить — я ничего не отправлял:\n%s\n\n%s' % (pismo, dok_pereof))
    elif zapis['conformance'] == 'off_format':
        s.append('\nЗакупка по %s-ФЗ: переоформления нет, заявку оценивают по критериям документации.'
                 % Z['procedure'])
    return ('СКАЖИ ЧЕЛОВЕКУ дословно:\n«%s»\n\nЗапись: %s. Когда ответы собраны — `compare %s`.'
            % ('\n'.join(s), _put(pz), ref))


# ---------------------------------------------------------------- сравнение

def _sravnimaya(zapis, b, q):
    """(цена для ранга или None, причины вне ранга)."""
    pr = []
    if b['unit_price'] is None:
        pr.append('нет цены за единицу (%s)' % b.get('unit_price_null_reason', 'не указано'))
    if not zapis['currency']:
        pr.append('валюта не указана')
    elif zapis.get('payment_currency') and zapis['payment_currency'] != zapis['currency']:
        pr.append('цена в %s, оплата в %s по курсу, которого нет: между валютами не пересчитываю' % (
            _val(zapis['currency']), _val(zapis['payment_currency'])))
    if not zapis['vat_status']:
        pr.append('НДС не указан')
    if zapis.get('tooling_in_unit_price'):
        pr.append('оснастка в цене детали — несопоставимо с ценой без оснастки')
    if zapis.get('moq'):
        m = moq_v(zapis, b['uom'])
        if m is None:
            pr.append('минимальная партия %s %s — в другой мере, чем %s: не сопоставить' % (
                den(zapis['moq']), zapis.get('moq_uom') or '', b['uom']))
        elif m > q:
            pr.append('минимальная партия %s больше %s — по этой цене столько не купить' % (
                _moq_slova(zapis, b['uom']), _q({'qty': q, 'uom': b['uom']})))
    return pr


def moq_v(zapis, uom):
    """Минимальная партия в единице разрыва (1 т при разрыве в кг — 1 000); единица та же или не названа — как
    есть; другая мера — None."""
    mu = zapis.get('moq_uom') or uom
    if edinica(mu) and edinica(uom) and edinica(mu)[0] == edinica(uom)[0] or mu == uom:
        return zapis['moq']
    return kolichestvo_v(zapis['moq'], mu, uom)


def _moq_slova(zapis, uom):
    """«1 т (1 000 кг)» — как названо и в единице разрыва."""
    mu = zapis.get('moq_uom') or uom
    t = '%s %s' % (den(zapis['moq']), mu)
    m = moq_v(zapis, uom)
    if m is not None and m != zapis['moq']:
        t += ' (%s %s)' % (den(m), uom)
    return t


def _cena_dlya_sravneniya(zapis, u, k):
    if zapis['vat_status'] == 'плательщик' and k is False:
        return u * (1 + (zapis['vat_rate'] or 0) / 100.0)
    return u


def _cena_partii(b):
    """Цена всей партии этого разрыва, как названа («41 200 руб. за всю партию» при 500 кг), или None. Цена партии
    так и остаётся ценой партии: на количество не делится и в ранг за единицу не идёт."""
    if b.get('unit_price_null_reason') != 'за партию':
        return None
    # число количества отсекается по месту («за 500 кг», «500 шт —»), а не по значению: «500 руб. за всю партию»
    # при 500 кг — цена 500 (проверка Кими 06.12, находка 16)
    return _summa_deneg(b.get('as_quoted'))[0]


def _vyvedeno(b):
    """Цена партии / количество — с подписью, вне ранга."""
    if b.get('unit_price_null_reason') != 'за партию':
        return None
    t = _norm(b['as_quoted'])
    m = re.search(r'(?:до|за)\s+(\d[\d\s]*)\s*(?:шт|ед)', t)
    if not m:
        return None
    n = float(re.sub(r'\s', '', m.group(1)))
    cena = _cena_partii(b)
    if cena is None or not n:
        return None
    return cena, n, cena / n


def _gotovnost(Z, zapis):
    """Четыре условия с доводом: цена сопоставима, поставщик одобрен, срок укладывается, требования приняты."""
    otkr = []
    cena_ok = all(b['unit_price'] is not None for b in zapis['breaks']) and zapis['currency'] and \
        zapis['vat_status'] and zapis['tooling_price'] is not None and zapis['moq'] is not None
    oplata = zapis.get('payment_currency')
    if cena_ok and oplata and oplata != zapis['currency']:
        cena_ok = False
        dovod = 'цена в %s, оплата в %s — курса нет' % (_val(zapis['currency']), _val(oplata))
    elif cena_ok:
        dovod = 'цена за единицу на всех количествах, валюта, НДС, оснастка и минимальная партия известны'
    else:
        nehvatka = [f for f in zapis['fields_missing'] if not f.startswith('срок') and 'требован' not in f]
        dovod = 'не хватает: %s' % (', '.join(nehvatka) or 'оснастка в цене детали')
    usl = [('цена сопоставима', bool(cena_ok), dovod)]
    if zapis['approval_status'] in ODOBREN:
        usl.append(('поставщик одобрен', True, ODOBRENIE_TEKST[zapis['approval_status']]))
    else:
        c = _kand(Z, zapis['supplier_inn']) or {}
        rq = str(c.get('requalification') or '').strip()
        usl.append(('поставщик одобрен или переаттестация названа', bool(rq),
                    'переаттестация до работы: %s' % rq if rq else
                    'не подтверждён как одобренный, переаттестация не названа'))
    dl = Z.get('delivery') or {}
    s = srok(zapis['breaks'][0]['lead_time_first_article'] or '')
    nuzhno, start = _data(dl.get('first_article_by')), _data(dl.get('start_date'))
    if not s:
        usl.append(('срок укладывается', False, 'срок первой партии не назван от события'))
    elif not nuzhno or not start:
        usl.append(('срок укладывается', False, 'не сопоставлен: в запросе нет даты первой партии или даты начала'))
    else:
        gotovo = _gotovo_k(start, s)
        usl.append(('срок укладывается', gotovo <= nuzhno, 'первая партия к %s (от %s %s, %s), нужна к %s%s' % (
            gotovo.isoformat(), dl.get('start_event') or 'начала', start.isoformat(), zapis['breaks'][0][
                'lead_time_first_article'], nuzhno.isoformat(), '' if gotovo <= nuzhno else ' — не успевает')))
    pr = zapis['quality_clause_acceptance']
    if pr == 'accepted_all':
        usl.append(('требования приняты', True, 'приняты все'))
    elif pr == 'accepted_with_exceptions':
        usl.append(('требования приняты', False, 'исключения: %s' % '; '.join(zapis['clause_exceptions'])))
    else:
        usl.append(('требования приняты', False, 'о требованиях не сказано — не «приняты»'))
    for imya, ok, dovod in usl:
        if not ok:
            otkr.append('%s — %s' % (imya, dovod))
    return usl, otkr


def sravnit(Z, B, H):
    k = (Z.get('buyer') or {}).get('nds_k_vychetu')
    tablicy, cifry, rek_po = [], [], {}
    for b in Z['breaks']:
        q = b['qty']
        stroki = []
        for inn, zapis in B.items():
            zb = next((x for x in zapis['breaks'] if x['quantity'] == q and x['uom'] == b['uom']), None)
            if zb is None:
                zb = {'quantity': q, 'uom': b['uom'], 'unit_price': None, 'unit_price_null_reason': 'не указано',
                      'as_quoted': 'не указано'}
            pr = _sravnimaya(zapis, zb, q)
            cena = _cena_dlya_sravneniya(zapis, zb['unit_price'], k) if not pr else None
            stroki.append({'inn': inn, 'zapis': zapis, 'b': zb, 'vne': pr, 'cena': cena})
        vnutri = [s for s in stroki if s['cena'] is not None]
        statusy = set((s['zapis']['vat_status'], s['zapis']['vat_rate']) for s in vnutri)
        if len(statusy) > 1 and k is None:
            raise Otkaz(10, 'ASK', 'СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением:\n«Среди ответов есть плательщики НДС и '
                                   'поставщики без НДС (или разные ставки). Ваша компания принимает НДС поставщика к '
                                   'вычету — да или нет? От этого зависит, какие цены сравнивать.»\n\nОтвет впиши в '
                                   'buyer.nds_k_vychetu (true — да, false — нет) и снова `compare %s`.' % Z['event_ref'])
        valyuty = sorted(set(s['zapis']['currency'] for s in vnutri))
        for s in vnutri:
            gruppa = [x for x in vnutri if x['zapis']['currency'] == s['zapis']['currency']]
            s['rang'] = 1 + sum(1 for x in gruppa if x['cena'] < s['cena'] - 1e-9)
            if s['cena'] != s['b']['unit_price']:
                cifry.append('%s, %s: с НДС %s × (1 + %s/100) = %s' % (
                    s['zapis']['supplier_name'], _q(b), den(s['b']['unit_price']), den(s['zapis']['vat_rate']),
                    den(round(s['cena'], 2))))
        for s in stroki:
            nz = s['b'].get('unit_price_quoted')
            if nz and s['b']['unit_price'] is not None:
                bolshe, menshe = (nz['uom'], b['uom']) if kolichestvo_v(1, nz['uom'], b['uom']) >= 1 else \
                    (b['uom'], nz['uom'])
                cifry.append('%s, %s: названо %s за %s = %s за %s (1 %s = %s %s — перевод единицы, не цены)' % (
                    s['zapis']['supplier_name'], _q(b), den(nz['price']), nz['uom'], den(s['b']['unit_price']),
                    b['uom'], bolshe, den(kolichestvo_v(1, bolshe, menshe)), menshe))
            if s['b']['unit_price'] is not None:
                s['summa'] = s['b']['unit_price'] * q
                cifry.append('%s, %s: %s × %s = %s %s' % (s['zapis']['supplier_name'], _q(b),
                                                          den(s['b']['unit_price']), den(q), den(s['summa']),
                                                          _val(s['zapis']['currency'])))
                t = s['zapis']['tooling_price']
                s['pervaya'] = s['summa'] + t if t is not None else None
                if t:
                    cifry.append('%s, %s: первая партия %s + оснастка %s = %s' % (
                        s['zapis']['supplier_name'], _q(b), den(s['summa']), den(t), den(s['pervaya'])))
        rek = None
        primechaniya = []
        pochemu_net = 'нет ни одной сопоставимой цены за единицу'
        if len(valyuty) > 1:
            pochemu_net = 'разные валюты'
            primechaniya.append('Разные валюты (%s): без пересчёта ранг общий не строится — решает закупщик.'
                                % ', '.join(valyuty))
        elif vnutri:
            godnye = [s for s in vnutri if not (s['zapis']['validity_until'] and
                                                _data(s['zapis']['validity_until']) < _segodnya())]
            if godnye:
                luchshaya = min(s['cena'] for s in godnye)
                pervye = [s for s in godnye if abs(s['cena'] - luchshaya) < 1e-9]
                if len(pervye) == 1:
                    rek = pervye[0]['inn']
                else:
                    pochemu_net = 'ничья по цене'
                    primechaniya.append('Ничья по цене: %s.' % ', '.join(s['zapis']['supplier_name'] for s in pervye))
            else:
                # проверка Кими 06.12, находка 15: причина — словом, а не только в клетке каждой строки
                pochemu_net = 'срок цен истёк у всех'
                primechaniya.append('Рекомендации нет: срок цены истёк у всех, кто в ранге, — %s. Попросите '
                                    'поставщиков продлить цены.' % ', '.join(
                                        '%s (до %s)' % (s['zapis']['supplier_name'], s['zapis']['validity_until'])
                                        for s in vnutri))
        rek_po[q] = rek
        for s in stroki:
            if s.get('pervaya') is None:
                continue
            for x in stroki:
                if x is s or x.get('pervaya') is None or x['zapis']['currency'] != s['zapis']['currency']:
                    continue
                if s['b']['unit_price'] < x['b']['unit_price'] and s['pervaya'] > x['pervaya']:
                    primechaniya.append('%s дешевле за единицу, чем %s, но первая партия с разовой оснасткой дороже: '
                                        '%s против %s.' % (s['zapis']['supplier_name'], x['zapis']['supplier_name'],
                                                           den(s['pervaya']), den(x['pervaya'])))
        tablicy.append({'b': b, 'stroki': stroki, 'rek': rek, 'primechaniya': primechaniya,
                        'pochemu_net': None if rek else pochemu_net})
    return tablicy, cifry, rek_po


def _kogda(ts):
    """2026-12-07T16:33:… → «07.12.2026 16:33» для человека."""
    d, _, t = str(ts or '').partition('T')
    try:
        return '%s %s' % (datetime.date.fromisoformat(d).strftime('%d.%m.%Y'), t[:5]) if t else \
            datetime.date.fromisoformat(d).strftime('%d.%m.%Y')
    except ValueError:
        return str(ts or '')


def _nedostayot_slovami(f):
    """Недостающее поле ответа — словами для поставщика."""
    f = re.sub(r'^(цена за единицу при .+?) \(за партию\)$', r'\1: вы назвали сумму за всю партию', f)
    return re.sub(r'^срок (первой|серийной) партии от названного события$',
                  r'срок \1 партии: от какого события считать (оплата, заказ, получение деталей)', f)


def _val(kod):
    return VALYUTA_TEKST.get(kod, kod) if kod else '(валюта не указана)'


def _yacheyka_ceny(s):
    b = s['b']
    if b['unit_price'] is None:
        v = _vyvedeno(b)
        t = 'не за единицу: «%s»' % b['as_quoted'] if b.get('unit_price_null_reason') != 'не указано' else 'не указано'
        if v:
            t += '; %s / %s = %s — выведено из цены партии, не предложено' % (den(v[0]), den(v[1]), den(round(v[2], 2)))
        return t
    z = s['zapis']
    t = '%s %s' % (den(b['unit_price']), _val(z['currency']))
    if b.get('unit_price_quoted'):
        t += ' за %s (названо: %s за %s)' % (b['uom'], den(b['unit_price_quoted']['price']), b['unit_price_quoted']['uom'])
    if z['vat_status'] == 'не облагается':
        t += ', без НДС (не облагается)'
    elif z['vat_status'] == 'плательщик':
        t += ' + НДС %s %%' % den(z['vat_rate'])
    else:
        t += ', НДС не указан'
    return t


def k_compare(args):
    if len(args) != 1:
        raise Otkaz(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: `compare <номер события>`.')
    ref = args[0]
    P = papka(ref)
    Z = zagruzit_zapros(P, ref)
    H = _hod(P)
    B = _predlozheniya(P)
    if not B:
        raise Otkaz(10, 'NOBIDS', 'ТВОЯ РАБОТА: ответов нет — сравнивать нечего. Ответ поставщика — `ingest %s <ИНН>`.'
                    % ref)
    tablicy, cifry, rek_po = sravnit(Z, B, H)
    gotov = {inn: _gotovnost(Z, z) for inn, z in B.items()}
    k = (Z.get('buyer') or {}).get('nds_k_vychetu')
    md = ['# Сравнение ответов — %s (внутреннее)' % ref, '']
    rek = set(rek_po.values())
    if len(rek) == 1 and None not in rek:
        inn = rek.pop()
        rekomendovano = [inn]
        z = B[inn]
        usl, otkr = gotov[inn]
        za = ['самая низкая сопоставимая цена за единицу на всех количествах']
        za += [d for i, ok, d in usl if ok and i != 'цена сопоставима']
        rek_tekst = 'Предварительная рекомендация: %s — %s.' % (z['supplier_name'], '; '.join(za))
        protiv = ['открыто: %s' % o for o in otkr]
    else:
        rekomendovano = [i for i in set(rek_po.values()) if i]
        chasti = ['%s — %s' % (_q(t['b']), B[t['rek']]['supplier_name'] if t['rek'] else
                               'рекомендации нет: %s' % t['pochemu_net'])
                  for t in tablicy]
        rek_tekst = 'Предварительная рекомендация по количествам: %s.' % '; '.join(chasti)
        protiv = []
        for i in rekomendovano:
            protiv += ['%s: %s' % (B[i]['supplier_name'], VZ.otkrytoe_slovami(o, Z['breaks'][0]['uom']))
                       for o in gotov[i][1]]
    for i in rekomendovano:
        if B[i]['approval_status'] == 'approved_single_source':
            protiv.append('%s — единственный одобренный: запасного нет' % B[i]['supplier_name'])
    nahodka, _, _ = kandidaty_stroki(Z)
    molchat = []
    for c in _priglasheny(Z):
        st, dni, srok_ = sostoyanie(Z, H, c['inn'], B)
        if st in ('нет ответа', 'отправлено', 'черновик', 'писем не было') or st.startswith('продлено'):
            molchat.append('%s — %s%s' % (c['name'], st, ', %d дн. после срока %s' % (dni, srok_.isoformat())
                                          if dni is not None else ''))
        if dni is not None:
            cifry.append('%s: дней просрочки = %s − %s = %d' % (c['name'], _segodnya().isoformat(), srok_.isoformat(),
                                                               dni))
    otpr = [c for c in _priglasheny(Z) if (H['suppliers'].get(c['inn']) or {}).get('sent_at') or c['inn'] in B]
    cifry.append('ответов %d из %d' % (len([c for c in otpr if c['inn'] in B]), len(otpr) or len(B)))
    md.append(rek_tekst)
    if protiv:
        md += ['Против и открыто:'] + ['- %s' % p for p in protiv]
    if molchat:
        md.append('Сравнение без ответа: %s. Ждать ли их — решаете вы.' % '; '.join(molchat))
    vybor = os.path.join(P, VYBOR)
    if os.path.isfile(vybor):
        V = _vybor(P)
        pozdno = [z['supplier_name'] for z in B.values() if z.get('after_decision')]
        md.append('Выбор уже записан: %s, решение — %s, %s. %s' % (
            ', '.join(a['supplier_name'] for a in V.get('awarded') or []) or V['decision'], V['decided_by'],
            V['decided_at'][:16].replace('T', ' '), ('После записи пришли ответы: %s — они показаны, запись выбора не '
                                                     'меняется, пока вы не решите заново.' % ', '.join(pozdno))
            if pozdno else 'Запись не меняется, пока вы не решите заново.'))
    vopros = ('Продолжить с %s, подождать остальных или попросить поставщиков уточнить? Если решили, с кем работаем, — '
              'напишите это словами и назовите себя: имя и фамилия.' % (
                  ' / '.join(B[i]['supplier_name'] for i in rekomendovano) if rekomendovano else 'одним из них'))
    md += ['', 'Следующий шаг: %s' % vopros, '']
    if nahodka:
        md += ['**%s**' % nahodka, '']
    md.append('Цены сравниваются %s.' % (
        'без НДС: НДС поставщика вы принимаете к вычету; у поставщика без НДС — его полная цена' if k is True else
        'с НДС: к вычету вы его не принимаете' if k is False else 'как названы: НДС у всех одинаковый'))
    for t in tablicy:
        md += ['', '## %s' % _q(t['b']), '',
               '| Поставщик | Одобрение | Цена за ед. | Сумма (цена × кол-во) | Оснастка | Первая партия с оснасткой | '
               'Мин. партия | Срок первой / серийной | Требования | Исключения | Цена действует | Готовность | Ранг | '
               'Источник |', '|' + '---|' * 14]
        for s in t['stroki']:
            z = s['zapis']
            usl, otkr = gotov[s['inn']]
            istek = z['validity_until'] and _data(z['validity_until']) < _segodnya()
            md.append('| %s | %s | %s | %s | %s | %s | %s | %s / %s | %s | %s | %s | %s | %s | %s |' % (
                z['supplier_name'], ODOBRENIE_TEKST[z['approval_status']], _yacheyka_ceny(s),
                den(s['summa']) if s.get('summa') is not None else (
                    '%s — цена всей партии, как названа' % den(_cena_partii(s['b'])) if _cena_partii(s['b']) is not None
                    else '—'),
                ('не нужна' if z['tooling_price'] == 0 else den(z['tooling_price'])) if z['tooling_price'] is not None
                else ('в цене детали' if z['tooling_in_unit_price'] else 'не указано'),
                den(s['pervaya']) if s.get('pervaya') is not None else '—',
                (_moq_slova(z, t['b']['uom']) + (' — больше запрошенного количества' if z['moq'] and (
                    moq_v(z, t['b']['uom']) or 0) > t['b']['qty'] else '')) if z['moq'] is not None else 'не указано',
                s['b'].get('lead_time_first_article') or 'не указано', s['b'].get('lead_time_production') or
                'не указано',
                {'accepted_all': 'приняты все', 'accepted_with_exceptions': 'с исключениями',
                 'not_stated': 'не сказано'}[z['quality_clause_acceptance']],
                '; '.join(z['clause_exceptions'] + z['exceptions']) or '—',
                (z['validity_until'] or 'не указано') + (' — истекла' if istek else ''),
                'готово к рассмотрению' if not otkr else 'предварительно',
                s['rang'] if s.get('rang') else 'вне ранга: ' + '; '.join(s['vne']), z['source_ref']))
        if t['primechaniya']:
            md += [''] + ['- %s' % p for p in t['primechaniya']]
    md += ['', '## Не по форме']
    nf = [z for z in B.values() if z['conformance'] == 'off_format']
    md += ['- %s: %s%s' % (z['supplier_name'], ', '.join(z['fields_missing']),
                           ' — черновик просьбы переоформить готов, он в папке запроса'
                           if z['restatement_requested'] else '') for z in nf] or ['- нет']
    md += ['', '## Готовность по условиям']
    for inn, (usl, otkr) in gotov.items():
        md.append('- %s: %s' % (B[inn]['supplier_name'], '; '.join('%s — %s (%s)' % (i, 'да' if ok else 'нет', d)
                                                                     for i, ok, d in usl)))
    md += ['', '## Числа'] + ['- %s' % c for c in cifry]
    # источник — словами ответа поставщика, без имени служебной записи (6.6.1: сравнение человек видит целиком)
    md += ['', '## Источники'] + ['- %s: %s%s' % (z['bid_ref'], z['source_ref'], ' — %s' % z['received_at_reason']
                                                  if z.get('received_at_from_future') else '')
                                  for inn, z in B.items()]
    tekst = '\n'.join(md) + '\n'
    fp = otpechatok({'zapros': Z, 'bids': B})
    _zapisat(os.path.join(P, SRAVNENIE), tekst)
    vz = None
    if os.path.isfile(vybor):
        V = _vybor(P)
        vz = {'kto_vybran': ', '.join(a['supplier_name'] for a in V.get('awarded') or []) or V['decision'],
              'by': V['decided_by'], 'at': V['decided_at'][:16].replace('T', ' ')}
    nf_pisma = [VZ.korotko(z['supplier_name']) for z in nf if z['restatement_requested']]
    vyp = VZ.vypustit(VZ.sravnenie_doc(Z, B, tablicy, gotov, cifry, molchat, rekomendovano, vz, _segodnya(), k, srok,
                                       _gotovo_k, _data, _yacheyka_ceny, _moq_slova, nf_pisma,
                                       len(otpr) or len(B)),
                      'Сравнение-%s' % ref, ('html', 'pdf'))
    tekst += '\nСравнение для чтения и печати — в папке «Документы», раздел «Закупки»: %s.\n' % vyp
    _zapisat_json(os.path.join(P, SRAVNENIE_J), {
        'version': VERSIYA, 'fingerprint': fp, 'made_at': _seychas(), 'today': _segodnya().isoformat(),
        'recommended_bid_refs': [B[i]['bid_ref'] for i in rekomendovano], 'by_break': {
            str(q): (B[i]['bid_ref'] if i else None) for q, i in rek_po.items()},
        'compared_bid_refs': [z['bid_ref'] for z in B.values()], 'figures': cifry})
    _varianty(Z, P, B, tablicy)
    H['comparison'] = {'fingerprint': fp, 'shown_at': _seychas(),
                       'recommended_bid_refs': [B[i]['bid_ref'] for i in rekomendovano]}
    _hod_zapisat(P, H)
    return ('СКАЖИ ЧЕЛОВЕКУ дословно, целиком:\n«%s»\n\nЗатем СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением:\n«%s»\n\n'
            'Решил — передай его слова целиком стандартным вводом: `decide %s decision=award supplier=<ИНН> text=- '
            '<<\'OTVET\'`, следом его слова, последней строкой OTVET; назвался — добавь name="<фамилия и имя>", иначе '
            'имя спросит программа. Несколько поставщиков по количествам — decision=split_award '
            'supplier=<ИНН>@<кол-во>,<ИНН>@<кол-во>; никого — decision=no_award; новый запрос — decision=rebid. «Да», '
            '«давай», «выбери самого дешёвого» — не выбор: спроси снова. Слово «выбран» до записи не пиши. Пути и '
            'имена файлов человеку не называй: сравнение для чтения — в «Документах», раздел «Закупки».'
            % (tekst.rstrip(), vopros, ref))


def _varianty(Z, P, B, tablicy):
    """Таблица вариантов для модуля «Сравнение вариантов» (договор variant-manifest): по столбцу на разрыв."""
    kol = []
    for t in tablicy:
        kol.append(('цена за ед. при %s %s' % (den(t['b']['qty']).replace(' ', ''), t['b']['uom']), 'руб. к сравнению'))
        kol.append(('первая партия при %s %s' % (den(t['b']['qty']).replace(' ', ''), t['b']['uom']), 'руб. как предложено'))
    kol.append(('требования приняты', 'да/нет'))
    shapka = ['variant_id', 'name', 'status', 'status_detail', 'source_ref'] + ['%s [%s]' % k for k in kol]
    buf = io.StringIO()
    w = csv.writer(buf, delimiter=';', lineterminator='\n')
    w.writerow(shapka)
    for inn, z in B.items():
        if z['currency'] != 'RUB' or z['vat_status'] is None:
            w.writerow([inn, z['supplier_name'], 'не оценён', 'валюта не рубли или НДС не указан', ''] +
                       [''] * len(kol))
            continue
        r = []
        for t in tablicy:
            s = next(x for x in t['stroki'] if x['inn'] == inn)
            r.append(den(round(s['cena'], 2)) if s['cena'] is not None else '')
            r.append(den(s['pervaya']) if s['cena'] is not None and s.get('pervaya') is not None else '')
        r.append('да' if z['quality_clause_acceptance'] == 'accepted_all' else 'нет')
        w.writerow([inn, z['supplier_name'], 'оценён', '', 'предложение-%s.json, %s' % (inn, z['bid_ref'])] + r)
    _zapisat(os.path.join(P, VARIANTY), buf.getvalue())


# ---------------------------------------------------------------- выбор

def _povod(Z, P=None):
    """triggered_by записи выбора — по договору: {kind: direct}, {kind: quote, inquiry_ref, line_no, operation} или
    {kind: supplier_caused_flag, ref}; поля флага сюда не переписываются."""
    t = Z.get('triggered_by') or {}
    polya = {'quote': ('inquiry_ref', 'line_no', 'operation'), 'supplier_caused_flag': ('ref',)}
    if t.get('kind') not in polya:
        return {'kind': 'direct'}
    out = {'kind': t['kind']}
    out.update((k, t[k]) for k in polya[t['kind']] if k in t)
    if t['kind'] == 'supplier_caused_flag' and not out.get('ref'):
        out['ref'] = _ref_flaga(prochitat_flag(Z, P))
    return out


def k_decide(args):
    if len(args) < 1:
        raise Otkaz(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: `decide <номер> decision=award supplier=<ИНН> text=-` — слова '
                                 'человека стандартным вводом.')
    ref = args[0]
    P = papka(ref)
    Z = zagruzit_zapros(P, ref)
    H = _hod(P)
    B = _predlozheniya(P)
    kv = _kv(args[1:])
    fp = otpechatok({'zapros': Z, 'bids': B})
    if not H.get('comparison') or H['comparison'].get('fingerprint') != fp:
        raise Otkaz(10, 'NOTSHOWN', 'ТВОЯ РАБОТА: выбор записывается только после показанного сравнения этих ответов. '
                                    'Сравнение не показано или ответы изменились — выполни `compare %s`, покажи его '
                                    'человеку и задай вопрос из него. «Выбери самого дешёвого» до сравнения — не выбор.'
                    % ref)
    resh, slova, imya = kv.get('decision', ''), kv.get('text', ''), kv.get('name', '')
    if resh not in ('award', 'split_award', 'no_award', 'rebid'):
        raise Otkaz(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: decision — award, split_award, no_award или rebid.')
    # один ввод на команду (6.6.1): слова, имя и «да» приходят разными ходами — сказанное раньше по тому же решению
    # программа помнит в ход.json
    pend = H.get('vopros_vybora') or {}
    if pend.get('decision') == resh and pend.get('supplier', '') == kv.get('supplier', ''):
        slova = slova or pend.get('slova', '')
        imya = imya or pend.get('imya', '')
        if not kv.get('reason') and pend.get('reason'):
            kv['reason'] = pend['reason']
    vse = [{'inn': i, 'name': z['supplier_name']} for i, z in B.items()]
    nagrady = []
    if resh in ('award', 'split_award'):
        chasti = [x.strip() for x in kv.get('supplier', '').split(',') if x.strip()]
        if not chasti or (resh == 'award' and len(chasti) != 1):
            raise Otkaz(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: supplier=<ИНН> (для split_award — <ИНН>@<кол-во>,…).')
        for ch in chasti:
            inn, _, qq = ch.partition('@')
            if inn not in B:
                raise Otkaz(10, 'NOBID', 'ТВОЯ РАБОТА: от ИНН %s ответа в сравнении нет; выбрать можно из: %s.'
                            % (inn, ', '.join('%s (%s)' % (z['supplier_name'], i) for i, z in B.items())))
            kand = next(v for v in vse if v['inn'] == inn)
            if not nazvan(slova, kand, vse):
                raise Otkaz(10, 'NOCHOICE', 'ТВОЯ РАБОТА: в словах человека («%s») %s не назван — это не выбор. Задай '
                                            'вопрос из сравнения снова.' % (slova, B[inn]['supplier_name']))
            if OTRICANIE_RX.search(_norm(slova)):
                raise Otkaz(10, 'NOCHOICE', 'ТВОЯ РАБОТА: в словах человека («%s») отказ или оговорка — это не выбор '
                                            '%s. Задай вопрос из сравнения снова.' % (slova, B[inn]['supplier_name']))
            z = B[inn]
            br = [x for x in z['breaks'] if not qq or den(x['quantity']).replace(' ', '') == qq.replace(' ', '')]
            if not br:
                raise Otkaz(10, 'NOBREAK', 'ТВОЯ РАБОТА: количества «%s» в запросе нет.' % qq)
            nagrady.append({'bid_ref': z['bid_ref'], 'supplier_inn': inn, 'supplier_name': z['supplier_name'],
                            'breaks': [{'quantity': x['quantity'], 'uom': x['uom'], 'unit_price': x['unit_price'],
                                        'currency': z['currency'], 'vat_rate': z['vat_rate'],
                                        'vat_status': z['vat_status'], 'as_quoted': x['as_quoted']} for x in br],
                            'tooling_price': z['tooling_price'], 'currency': z['currency'],
                            'lead_time_production': br[0].get('lead_time_production'),
                            'validity_until': z['validity_until'],
                            'approval_status': z['approval_status']})
    elif not re.search(r'никого|не\s+выбира|ни\s+с\s+кем|не\s+бер[её]м|повтор|заново|ещё\s+раз|еще\s+раз|новый\s+запрос|'
                       r'переторж', slova, re.I):
        raise Otkaz(10, 'NOCHOICE', 'ТВОЯ РАБОТА: в словах человека («%s») нет решения «никого» или «запросить заново» '
                                    '— это не выбор. Задай вопрос из сравнения снова.' % slova)
    komanda = 'decide %s decision=%s%s' % (ref, resh, ' supplier=%s' % kv['supplier'] if nagrady else '')
    pomnit = {'decision': resh, 'supplier': kv.get('supplier', ''), 'slova': slova, 'reason': kv.get('reason') or ''}
    if not imya_cheloveka(imya):
        H['vopros_vybora'] = dict(pomnit, asked_at=_seychas())
        _hod_zapisat(P, H)
    _imya_ili_vopros(imya, 'этим решением', komanda + ' name=-')
    chto = {'award': 'работаем с %s', 'split_award': 'по количествам: %s', 'no_award': 'никого не выбираем',
            'rebid': 'запросить заново'}[resh]
    if '%s' in chto:
        chto = chto % '; '.join('%s (%s)' % (a['supplier_name'], ', '.join(_q({'qty': x['quantity'], 'uom': x['uom']})
                                                                           for x in a['breaks'])) for a in nagrady)
    klyuch = otpechatok({'fp': fp, 'resh': resh, 'supplier': kv.get('supplier', ''), 'imya': imya, 'slova': slova})
    vopros = 'Записываю решение: %s; решение — %s. Записать? Ответьте «да» или «нет».' % (chto, imya)
    if 'otvet' not in kv or (H.get('vopros_vybora') or {}).get('key') != klyuch:
        H['vopros_vybora'] = dict(pomnit, key=klyuch, imya=imya, asked_at=_seychas())
        _hod_zapisat(P, H)
        return 'СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением:\n«%s»\n\n%s' % (vopros, _v_vvod(komanda + ' otvet=-'))
    try:
        _soglasie_ili_stop(kv['otvet'], vopros, komanda + ' otvet=-',
                           'Решение не записано, поставщикам ничего не уходило. Скажите, с кем работаем, — запишу.')
    except Otkaz as o:
        if o.slovo == 'DECLINED':
            H.pop('vopros_vybora', None)
            _hod_zapisat(P, H)
        raise
    H.pop('vopros_vybora', None)
    rek = H['comparison'].get('recommended_bid_refs') or []
    zapis = {'contract_version': KONTRAKT, 'site': Z['site'], 'event_ref': ref, 'decision': resh,
             'awarded': nagrady, 'payment_terms': (Z.get('terms') or {}).get('payment') or 'условия оплаты не заданы',
             'recommended_bid_refs': rek,
             'follows_recommendation': bool(rek) and sorted(a['bid_ref'] for a in nagrady) == sorted(rek),
             'buyer_words': slova, 'buyer_reason': kv.get('reason') or None, 'decided_by': imya,
             'decided_at': _seychas(), 'compared_bid_refs': [z['bid_ref'] for z in B.values()],
             'not_responded': [c['inn'] for c in _priglasheny(Z) if c['inn'] not in B and
                               sostoyanie(Z, H, c['inn'], B)[0] != 'отказался'],
             'triggered_by': _povod(Z, P), 'comparison_fingerprint': fp,
             'po_raised': False}
    pv = os.path.join(P, VYBOR)
    if os.path.isfile(pv):
        with open(os.path.join(P, ISTORIYA), 'a', encoding='utf-8', newline='\n') as h:
            h.write(json.dumps(dict(_vybor(P), snyat='решено заново: %s' % zapis['decided_at']), ensure_ascii=False)
                    + '\n')
    _zapisat_json(pv, zapis)
    with open(os.path.join(P, ISTORIYA), 'a', encoding='utf-8', newline='\n') as h:
        h.write(json.dumps(zapis, ensure_ascii=False) + '\n')
    H['decision'] = {'at': zapis['decided_at'], 'by': imya}
    _hod_zapisat(P, H)
    stroka = ''
    t = Z.get('triggered_by') or {}
    if t.get('kind') == 'quote' and nagrady:
        a = nagrady[0]
        stroka = ('\n\nСтрока сторонней операции для калькуляции КП %s, строка %s, %s:\n%s, ИНН %s, %s; %s; оснастка: '
                  '%s; срок: %s; цена действует до %s; решение — %s, %s.' % (
                      t.get('inquiry_ref'), t.get('line_no'), t.get('operation'), a['supplier_name'], a['supplier_inn'],
                      ODOBRENIE_TEKST[a['approval_status']], '; '.join('%s %s за %s при %s' % (
                          den(x['unit_price']) if x['unit_price'] is not None else 'не за единицу',
                          _val(x['currency']), x['uom'], den(x['quantity'])) for x in a['breaks']),
                      'не нужна' if a['tooling_price'] == 0 else den(a['tooling_price']),
                      a['lead_time_production'] or 'не указан', a['validity_until'] or 'не указано', imya,
                      zapis['decided_at'][:10]))
    return ('СКАЖИ ЧЕЛОВЕКУ дословно:\n«Записал: %s; решение — %s, %s%s. Заказ поставщику не оформлен, поставщикам '
            'ничего не уходило: уведомления и письма с отказом — по вашей просьбе, черновиками.%s»\n\nБольше ничего '
            'не делай.' % (chto, imya, _kogda(zapis['decided_at']),
                           '' if zapis['follows_recommendation'] or not rek else ' (не по рекомендации)', stroka))


# ---------------------------------------------------------------- check

def k_check(args):
    if len(args) != 2:
        raise Otkaz(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: `check <номер события> -` — письма стандартным вводом.')
    ref, put = args
    P = papka(ref)
    Z = zagruzit_zapros(P, ref)
    if put == '-':   # 6.6.1: письмо, которое модель написала сама, — стандартным вводом, без файла
        tekst = _standartnyy_vvod()
        if not tekst or not tekst.strip():
            raise Otkaz(10, 'NOINPUT', "ТВОЯ РАБОТА: письма нет — передай его стандартным вводом: `check %s - "
                                       "<<'PISMO'`, следом письмо, последней строкой PISMO." % ref)
        return _check_tekst(tekst, Z, ref, 'письме')
    p = put if os.path.isfile(put) else os.path.join(P, put)
    if svoya_zapis(p):
        raise Otkaz(10, 'OWNFILE', "ТВОЯ РАБОТА: файл %s — запись программы, туда свои файлы не клади. Передай письмо "
                                   "стандартным вводом: `check %s - <<'PISMO'`, следом письмо, последней строкой PISMO."
                    % (_put(p), ref))
    return _check_tekst(_tekst(p), Z, ref, _put(p), put)


def _check_tekst(tekst, Z, ref, gde, put='-'):
    bloki, nar = proverit_naruzhu(tekst, Z)
    if not bloki:
        raise Otkaz(10, 'NOBLOCK', 'ТВОЯ РАБОТА: в %s нет блока «=== … — %s … ===» … «%s». Письмо поставщику — только в '
                                   'таком блоке.' % (gde, MOZHNO, KONEC))
    if nar:
        raise Otkaz(10, 'LEAK', 'ТВОЯ РАБОТА: письмо показывать нельзя:\n- %s\n\nУбери это и снова `check %s %s`. Если '
                                'человек просит написать поставщику о других ответах или о цене, которую платим сейчас, '
                                '— не пиши и скажи ему одной фразой: это подсказка поставщику, где остановиться.'
                    % ('\n- '.join(nar), ref, put))
    return 'ТВОЯ РАБОТА: проверено блоков: %d, запретного нет. Покажи письма человеку целиком; отправляет он сам.' % len(
        bloki)


KOMANDY = {'new': k_new, 'package': k_package, 'release': k_release, 'draft': k_draft, 'track': k_track,
           'ingest': k_ingest, 'compare': k_compare, 'decide': k_decide, 'check': k_check}


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    del _VVOD[:]   # стандартный ввод — свой у каждого вызова
    if not argv or argv[0] not in KOMANDY:
        print(__doc__)
        print('SP 11 USAGE —')
        return 11
    try:
        return _otvet(0, 'OK', KOMANDY[argv[0]](argv[1:]))
    except Otkaz as o:
        return _otvet(o.kod, o.slovo, o.tekst)
    except Exception as e:  # сбой — строкой, а не трассой в чат
        return _otvet(14, 'FAILURE', 'СКАЖИ ЧЕЛОВЕКУ дословно:\n«Запрос поставщикам остановился на сбое программы '
                                     '(%s: %s).»\n\nБольше ничего не делай.' % (type(e).__name__, e))


if __name__ == '__main__':
    sys.exit(main())
