# -*- coding: utf-8 -*-
"""Общее для программы профиля: отказ, папки, ответ по протоколу, слова человека файлом, числа, даты, пояса.

Только стандартная библиотека. Пояса — таблицей постоянных смещений российских поясов (перехода на летнее время
в России нет с 2014 года) и, если на машине есть база поясов, — zoneinfo.
"""
import datetime
import json
import os
import re

from eplib import razbor as Z

MODULE = 'enterprise'
KB = 'База-знаний-продукта'
FALLBACK_DIR = '.enterprise'      # и ответ программы, и запасная папка данных
ANSWER_FILE = 'otvet.md'
PROTOCOL = 'EP'
PROFILE_FILE = 'profile.json'
HISTORY_FILE = 'история.jsonl'
GAPS_FILE = 'пробелы.md'
TODAY = None                      # тесты ставят день счёта (datetime.date)
NOW = None                        # тесты ставят «сейчас» (datetime с поясом) — для правила «из будущего»
CMD = 'profile.py'


class Refusal(Exception):
    """Команда не выполнена: код протокола, слово и текст ответа (с маркером для модели)."""

    def __init__(self, code, word, text):
        Exception.__init__(self, text)
        self.code, self.word, self.text = code, word, text


def today():
    return TODAY or datetime.date.today()


# ---------------------------------------------------------------- папки и ответ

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


def mod_dir(module):
    """Папка данных модуля: там, где его данные уже лежат; иначе в базе знаний продукта, если она есть, иначе
    запасная папка рабочей папки (papka_moda)."""
    return papka_moda(KB, module)


def data_dir():
    return mod_dir(MODULE)


def profile_path():
    return os.path.join(data_dir(), PROFILE_FILE)


def show(p):
    """Путь для человека: от рабочей папки, прямыми косыми."""
    try:
        r = os.path.relpath(p)
        if not r.startswith('..'):
            p = r
    except ValueError:
        pass
    return p.replace(os.sep, '/')


def answer(code, word, text):
    """Ответ по протоколу: файл ответа и строка «EP <код> <слово> <файл>»."""
    os.makedirs(FALLBACK_DIR, exist_ok=True)
    p = os.path.join(FALLBACK_DIR, ANSWER_FILE)
    with open(p, 'w', encoding='utf-8', newline='\n') as f:
        f.write(text.rstrip() + '\n')
    print('%s %d %s %s' % (PROTOCOL, code, word, show(p)))
    return code


def say(text, then=''):
    return 'СКАЖИ ЧЕЛОВЕКУ дословно:\n«%s»\n\n%s' % (text, then or 'Больше ничего не делай.\n')


def ask(question, then):
    return 'СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением, без своих добавлений:\n«%s»\n\n%s' % (question, then)


def work(text):
    return 'ТВОЯ РАБОТА, человека не спрашивай.\n%s\n' % text


def write_json(p, obj):
    """Атомарная запись: во временный файл рядом, затем замена — повтор перезаписывает целиком."""
    os.makedirs(os.path.dirname(p) or '.', exist_ok=True)
    tmp = p + '.tmp'
    with open(tmp, 'w', encoding='utf-8', newline='\n') as f:
        json.dump(obj, f, ensure_ascii=False, indent=1)
        f.write('\n')
    os.replace(tmp, p)


def read_json(p):
    with open(p, encoding='utf-8') as f:
        return json.load(f)


def append_line(p, obj):
    os.makedirs(os.path.dirname(p) or '.', exist_ok=True)
    with open(p, 'a', encoding='utf-8', newline='\n') as f:
        f.write(json.dumps(obj, ensure_ascii=False) + '\n')


# ---------------------------------------------------------------- слова человека файлом

RX_VVOD = re.compile(r'^@([A-Za-z][A-Za-z0-9_-]{0,39})$')


def vvod(value):
    """«@ключ» — текст файла .backlog/vvod/<ключ>.txt (слова человека не идут через оболочку); иначе — как есть."""
    m = RX_VVOD.match(value or '')
    if not m:
        return value
    p = os.path.join('.backlog', 'vvod', m.group(1) + '.txt')
    try:
        with open(p, 'rb') as f:
            b = f.read()
    except OSError:
        raise Refusal(10, 'VVOD', work('Нет файла %s — запиши в него ответ человека своим инструментом записи '
                                       'файла и повтори команду.' % p.replace(os.sep, '/')))
    try:
        t = b.decode('utf-16') if b[:2] in (b'\xff\xfe', b'\xfe\xff') else b.decode('utf-8-sig')
    except UnicodeDecodeError:
        raise Refusal(10, 'VVOD', work('Файл %s не в UTF-8 — запиши его заново инструментом записи файла.' %
                                       p.replace(os.sep, '/')))
    return snyat_kavychki(t.replace('\r\n', '\n'))


def snyat_kavychki(t):
    """Снять кавычки, только если ими обёрнуто всё значение: «ООО «Завод»» → ООО «Завод», а ООО «Завод» — как есть."""
    t = t.strip()
    while len(t) >= 2:
        a, z = t[0], t[-1]
        if a == '«' and z == '»':
            d = 0
            for i, c in enumerate(t):
                d += (c == '«') - (c == '»')
                if d == 0 and i < len(t) - 1:
                    return t
        elif not (a == z and a in '"\'' and a not in t[1:-1]):
            return t
        t = t[1:-1].strip()
    return t


def parse_kv(args):
    """ключ=значение (значение «@ключ» — из файла) и позиционные слова."""
    kv, pos = {}, []
    for a in args:
        m = re.match(r'^([A-Za-z_][A-Za-z0-9_.]*)=(.*)$', a, re.S)
        if m:
            kv[m.group(1)] = vvod(m.group(2))
        else:
            pos.append(a)
    return kv, pos


# ---------------------------------------------------------------- числа, даты, время

NO_WORDS = ('нет', 'не знаю', 'незнаю', 'не знаем', 'неизвестно', 'не помню', 'нету', 'пока нет', 'нет такой',
            'нет такого', 'не ведём', 'не ведем', 'no', '-', '—')


def is_no(text):
    t = (text or '').strip().lower().replace('ё', 'е').strip(' .!')
    return t in NO_WORDS


def parse_num(text):
    """Число в словах человека по общему правилу набора (razbor.py; случаи — backlog/tests/razbor_sluchai.json): весь
    ответ — число с единицей («9 000 ₽ в час», «(5)», «−5»), иначе первое число в словах. Нет числа или оно спорное
    («1.234» — тысяча или дробь?) — None: переспросить, а не угадать."""
    try:
        return Z.pervoe_chislo(text)
    except Z.Otkaz:
        return None


RX_DATA = re.compile(r'\b\d{1,2}\.\d{1,2}\.\d{2,4}\b|\b\d{4}-\d{1,2}-\d{1,2}\b')
RX_NOMER = re.compile(r'(?:№|\bN\b|\bномер)\s*\d[\d/.-]*', re.I)
RX_GOD = re.compile(r'\b(?:19|20)\d{2}\s*(?:год[а-я]*|г\.?)(?![а-я])', re.I)
def _bez_sluzhebnyh(text):
    return RX_GOD.sub(' ', RX_NOMER.sub(' ', RX_DATA.sub(' ', str(text or ''))))


def num_candidates(text):
    """Числа в словах человека, кроме дат («от 01.10.2026»), номеров документов («№ 47») и лет («на 2026 год»).
    Число — по общему правилу набора; спорное («1.234») сюда не входит — его называет num_neyasnye."""
    out = []
    for n in Z.najti_chisla(_bez_sluzhebnyh(text)):
        if not n.otkaz and n.znachenie not in out:
            out.append(n.znachenie)
    return out


def num_neyasnye(text):
    """Спорные числа в словах человека: причины словами («1.234» — тысяча или дробь?, «—5» — минус или прочерк?)."""
    t = _bez_sluzhebnyh(text).strip()
    try:
        Z.chislo_i_edinica(t)
    except Z.Otkaz as e:
        if Z.pohozhe_na_chislo(t):
            return [e.prichina]
    return [n.otkaz for n in Z.najti_chisla(t) if n.otkaz]


def parse_one_num(text):
    """Единственное число в словах человека → float; нет числа — None; число спорное («1.234») — 'unclear';
    чисел больше одного — 'many' (переспросить: первое попавшееся число — не ответ, «от 01.10.2026 — 9000 рублей»
    не должно стать 1,1). Весь ответ — одно число с единицей («(5)», «22,5 %») — оно."""
    if num_neyasnye(text):
        return 'unclear'
    try:
        v = Z.chislo_i_edinica(_bez_sluzhebnyh(text).strip())[0]
        if v is not None:
            return v
    except Z.Otkaz:
        pass
    c = num_candidates(text)
    if not c:
        return None
    return c[0] if len(c) == 1 else 'many'


# ---------------------------------------------------------------- согласие и имя
# Одно правило набора (случаи — backlog/tests/soglasie_sluchai.json): согласие — только голое «да» или прямой синоним,
# знаки препинания можно; хвост, сомнение, вопрос, отказ — не согласие. Имя — фамилия и имя (или инициалы) человека.

SOGLASIE = ('да', 'согласен', 'согласна', 'подтверждаю', 'утверждаю', 'верно', 'так')
OTKAZ = ('нет', 'не согласен', 'не согласна', 'не подтверждаю', 'неверно', 'не так')
NE_IMYA = {'да', 'нет', 'ок', 'окей', 'ok', 'продолжай', 'давай', 'дальше', 'го', 'я', 'мы', 'вы', 'ты', 'он', 'она',
           'они', 'не', 'скажу', 'знаю', 'согласен', 'согласна', 'подтверждаю', 'утверждаю', 'верно', 'менеджер',
           'начальник', 'директор', 'инженер', 'технолог', 'мастер', 'главный', 'заместитель', 'зам', 'руководитель',
           'специалист', 'оператор', 'бригадир', 'кладовщик', 'бухгалтер', 'экономист', 'снабженец', 'закупщик',
           'конструктор', 'контролер', 'контролёр', 'отк', 'цеха', 'отдела', 'генеральный', 'коммерческий',
           'производства', 'качеству', 'по', 'человек', 'клиент', 'заказчик', 'администратор', 'пользователь'}
RX_SLOVO = re.compile(r'^(?:[А-ЯЁ][а-яё]+|[A-Z][a-z]+)(?:-(?:[А-ЯЁ][а-яё]+|[A-Z][a-z]+))?$')
RX_INICIAL = re.compile(r'^(?:[А-ЯЁ]|[A-Z])\.$')


def bare(text):
    t = str(text or '').strip().lower().replace('ё', 'е')
    t = re.sub(r'[.!…]+$', '', t.strip(' \t\r\n«»"\'“”')).strip()
    return re.sub(r'\s+', ' ', t)


def soglasie(text):
    """→ 'yes' — голое слово согласия; 'no' — голое слово отказа; иначе None (спросить снова «да» или «нет»)."""
    t = bare(text)
    if t in [bare(w) for w in SOGLASIE]:
        return 'yes'
    if t in [bare(w) for w in OTKAZ]:
        return 'no'
    return None


def imya(text):
    """Фамилия и имя (или фамилия с инициалами) человека; должность после запятой можно. Не имя — None."""
    s = str(text or '').strip()
    head = re.split(r'[,;(]|\s[—–-]\s', s, maxsplit=1)[0].strip()
    toks = re.sub(r'\.(?=\S)', '. ', head).split()
    if not 2 <= len(toks) <= 4 or any(t.lower().strip('.') in NE_IMYA for t in toks):
        return None
    words = [t for t in toks if RX_SLOVO.match(t)]
    inits = [t for t in toks if RX_INICIAL.match(t)]
    if len(words) + len(inits) != len(toks) or not words:
        return None
    return s


def plural(n, one, few, many):
    """«1 значение», «2 значения», «5 значений»."""
    n = abs(int(n))
    w = one if n % 10 == 1 and n % 100 != 11 else few if 2 <= n % 10 <= 4 and not 12 <= n % 100 <= 14 else many
    return '%d %s' % (n, w)


def num_out(v):
    return int(v) if isinstance(v, float) and v.is_integer() else v


def parse_date(text):
    """Дата ДД.ММ.ГГГГ или ГГГГ-ММ-ДД по общему разбору; не дата — None."""
    try:
        return Z.data(text, excel=False)
    except Z.Otkaz:
        return None


def valid_hm(t):
    return bool(re.match(r'^([01]?\d|2[0-3]):[0-5]\d$', str(t or '').strip()))


def norm_hm(t):
    h, m = str(t).strip().split(':')
    return '%02d:%02d' % (int(h), int(m))


def hm_minutes(t):
    h, m = t.split(':')
    return int(h) * 60 + int(m)


# ---------------------------------------------------------------- часовые пояса

RU_OFFSETS = {
    'UTC': 0, 'Etc/UTC': 0, 'Europe/Kaliningrad': 2, 'Europe/Moscow': 3, 'Europe/Volgograd': 3, 'Europe/Kirov': 3,
    'Europe/Simferopol': 3, 'Europe/Samara': 4, 'Europe/Saratov': 4, 'Europe/Ulyanovsk': 4, 'Europe/Astrakhan': 4,
    'Asia/Yekaterinburg': 5, 'Asia/Omsk': 6, 'Asia/Novosibirsk': 7, 'Asia/Barnaul': 7, 'Asia/Tomsk': 7,
    'Asia/Novokuznetsk': 7, 'Asia/Krasnoyarsk': 7, 'Asia/Irkutsk': 8, 'Asia/Chita': 9, 'Asia/Yakutsk': 9,
    'Asia/Vladivostok': 10, 'Asia/Magadan': 11, 'Asia/Sakhalin': 11, 'Asia/Srednekolymsk': 11, 'Asia/Kamchatka': 12,
    'Asia/Anadyr': 12,
}
BY_OFFSET = {0: 'UTC', 2: 'Europe/Kaliningrad', 3: 'Europe/Moscow', 4: 'Europe/Samara', 5: 'Asia/Yekaterinburg',
             6: 'Asia/Omsk', 7: 'Asia/Novosibirsk', 8: 'Asia/Irkutsk', 9: 'Asia/Yakutsk', 10: 'Asia/Vladivostok',
             11: 'Asia/Magadan', 12: 'Asia/Kamchatka'}
CITIES = {
    'калининград': 'Europe/Kaliningrad', 'москва': 'Europe/Moscow', 'мск': 'Europe/Moscow',
    'по москве': 'Europe/Moscow', 'московское': 'Europe/Moscow', 'московское время': 'Europe/Moscow',
    'санкт-петербург': 'Europe/Moscow', 'петербург': 'Europe/Moscow', 'нижний новгород': 'Europe/Moscow',
    'казань': 'Europe/Moscow', 'воронеж': 'Europe/Moscow', 'ростов-на-дону': 'Europe/Moscow',
    'волгоград': 'Europe/Volgograd', 'самара': 'Europe/Samara', 'тольятти': 'Europe/Samara',
    'саратов': 'Europe/Saratov', 'ульяновск': 'Europe/Ulyanovsk', 'ижевск': 'Europe/Samara',
    'екатеринбург': 'Asia/Yekaterinburg', 'челябинск': 'Asia/Yekaterinburg', 'пермь': 'Asia/Yekaterinburg',
    'уфа': 'Asia/Yekaterinburg', 'тюмень': 'Asia/Yekaterinburg', 'оренбург': 'Asia/Yekaterinburg',
    'курган': 'Asia/Yekaterinburg', 'омск': 'Asia/Omsk', 'новосибирск': 'Asia/Novosibirsk',
    'барнаул': 'Asia/Barnaul', 'томск': 'Asia/Tomsk', 'кемерово': 'Asia/Novokuznetsk',
    'новокузнецк': 'Asia/Novokuznetsk', 'красноярск': 'Asia/Krasnoyarsk', 'иркутск': 'Asia/Irkutsk',
    'чита': 'Asia/Chita', 'якутск': 'Asia/Yakutsk', 'владивосток': 'Asia/Vladivostok',
    'хабаровск': 'Asia/Vladivostok', 'магадан': 'Asia/Magadan', 'южно-сахалинск': 'Asia/Sakhalin',
    'петропавловск-камчатский': 'Asia/Kamchatka', 'анадырь': 'Asia/Anadyr',
}
LOCAL_WORDS = ('local', 'местное', 'местный', 'по местному', 'по местному времени', 'местное время',
               'местное время площадки', 'по местному времени площадки')


def resolve_zone(text):
    """Слова человека о поясе → имя IANA или None. Понимает имя IANA, город, «МСК+2», «UTC+5», «+05:00»."""
    t = (text or '').strip()
    if not t:
        return None
    for name in RU_OFFSETS:
        if t.lower() == name.lower():
            return name
    low = t.lower().replace('ё', 'е')
    low = re.sub(r'^(г\.|город)\s*', '', low).strip(' .')
    if low in CITIES:
        return CITIES[low]
    m = re.match(r'^(?:мск|msk)\s*([+-])\s*(\d{1,2})$', low.replace(' ', ''))
    if m:
        return BY_OFFSET.get(3 + (int(m.group(2)) if m.group(1) == '+' else -int(m.group(2))))
    m = re.match(r'^(?:utc|gmt)?\s*([+-])\s*(\d{1,2})(?::?00)?$', low.replace(' ', ''))
    if m:
        return BY_OFFSET.get(int(m.group(2)) * (1 if m.group(1) == '+' else -1))
    if re.match(r'^[A-Za-z]+/[A-Za-z_]+$', t):
        try:
            from zoneinfo import ZoneInfo
            ZoneInfo(t)
            return t
        except Exception:  # noqa: BLE001 — имя не найдено: человеку переспросить
            return None
    return None


def resolve_clock(text):
    """Пояс часов системы: «local» (местное время площадки) или имя IANA; не понято — None."""
    t = (text or '').strip().lower().replace('ё', 'е').strip(' .')
    if t in LOCAL_WORDS:
        return 'local'
    return resolve_zone(text)


def offset_hours(name):
    """Смещение пояса от UTC в часах (для слов человеку); неизвестно — None."""
    if name in RU_OFFSETS:
        return RU_OFFSETS[name]
    try:
        from zoneinfo import ZoneInfo
        off = datetime.datetime(2026, 1, 15, 12, tzinfo=ZoneInfo(name)).utcoffset()
        return off.total_seconds() / 3600.0
    except Exception:  # noqa: BLE001
        return None


def zony_ploshchadok(pr):
    """{площадка: пояс (tzinfo)} из профиля: «Europe/Samara» → +04:00. Пояс, которого нет ни в таблице, ни в базе
    поясов машины, — пропуск: дату такой площадки судит правило без пояса."""
    out = {}
    sites = (pr or {}).get('sites')
    for site, s in (sites.items() if isinstance(sites, dict) else ()):
        off = offset_hours(s.get('time_zone')) if isinstance(s, dict) and s.get('time_zone') else None
        if off is not None:
            out[site] = datetime.timezone(datetime.timedelta(hours=off))
    return out


def iz_budushchego(d, pr=None, site=None):
    """Дата (или время с поясом) из будущего — правило набора razbor.iz_budushchego. Пояс — площадки site, а без
    неё — общий пояс площадок предприятия, если он у всех один; иначе пояс неизвестен (UTC+14). «Сейчас» — NOW тестов,
    день счёта TODAY или часы машины."""
    zony = zony_ploshchadok(pr)
    zona = zony.get(site) if site else (list(zony.values())[0] if len(set(zony.values())) == 1 else None)
    return Z.iz_budushchego(d, zona, NOW or TODAY)


def zone_words(name):
    if name == 'local':
        return 'местное время площадки'
    off = offset_hours(name)
    if off is None:
        return name
    return '%s (UTC%+d)' % (name, off) if float(off).is_integer() else '%s (UTC%+.1f)' % (name, off)
