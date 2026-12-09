# -*- coding: utf-8 -*-
"""Общее для модуля: отказ программы, числа и даты по-русски, рабочие дни, запись JSON."""
import datetime
import decimal
import hashlib
import json
import re

from saleslib import razbor as Z

NOW = None  # тесты ставят время (datetime с поясом)


class Stop(Exception):
    """Отказ команды: код протокола, слово, текст файла ответа."""

    def __init__(self, code, word, text):
        Exception.__init__(self, text)
        self.code, self.word, self.text = code, word, text


def refuse(text):
    return Stop(10, 'INPUT', 'КОМАНДА НЕ ПРОШЛА: ' + text)


def now():
    return NOW or datetime.datetime.now().astimezone()


def today():
    return now().date()


RX_DATE_RU = re.compile(r'(\d{1,2})\.(\d{1,2})\.(\d{4})')
RX_DATE_ISO = re.compile(r'(\d{4})-(\d{2})-(\d{2})')


def num(text):
    """Число по общему правилу набора (razbor.py; случаи — backlog/tests/razbor_sluchai.json): весь ответ — число
    с единицей («1 234,5 кг», «(5)»), иначе первое число в словах («около 1 234,5 кг»). Пусто, чисел нет и спорное
    («1.234» — тысяча или дробь?) → None, не ноль; почему спорное — num_prichina."""
    try:
        return Z.pervoe_chislo(text)
    except Z.Otkaz:
        return None


def num_prichina(text):
    """Почему в тексте нет числа, которое можно взять: фраза общего разбора или ''."""
    try:
        Z.pervoe_chislo(text)
        return ''
    except Z.Otkaz as e:
        return e.prichina


def date(text):
    """Первая дата в тексте («до 15.03.2027», «2027-03-15») → datetime.date или None (дата — по общему разбору)."""
    if isinstance(text, datetime.date):
        return text
    s = str(text or '')
    m = RX_DATE_ISO.search(s) or RX_DATE_RU.search(s)
    if not m:
        return None
    try:
        return Z.data(m.group(0))
    except Z.Otkaz:
        return None


def moment(text, zone):
    """Время с поясом из «2026-12-01T09:20+05:00»; без пояса — пояс площадки (второй элемент — сказано ли)."""
    s = str(text or '').strip()
    if not s:
        return None, False
    try:
        m = Z.moment(s, zone, excel=False)
    except Z.Otkaz as e:
        if 'пояс' in (e.prichina or ''):   # пояс назван, но такого не бывает: не полночь по площадке, а отказ
            raise refuse(e.prichina)
        m = None
    if m is None:
        d = date(s)
        if not d:
            return None, False
        return datetime.datetime(d.year, d.month, d.day, tzinfo=zone).isoformat(), True
    return m.dt.isoformat(), not m.s_poyasom


def moment_ne_pozzhe(text, zone, chto='время'):
    """Время из слов человека (выпуск КП, заказ): позже «сейчас» — отказ; дата из будущего не записывается."""
    at = moment(text, zone)[0]
    if at and datetime.datetime.fromisoformat(at) > now() + datetime.timedelta(minutes=5):
        raise refuse('%s «%s» позже, чем сейчас: дату из будущего не записываю. Переспроси человека, когда это было.'
                     % (chto, str(text).strip()))
    return at


def zone_of(text):
    """«+05:00» → timezone; иначе None."""
    m = re.match(r'^([+-])(\d{2}):?(\d{2})$', str(text or '').strip())
    if not m:
        return None
    sign = 1 if m.group(1) == '+' else -1
    return datetime.timezone(sign * datetime.timedelta(hours=int(m.group(2)), minutes=int(m.group(3))))


def is_workday(d, holidays):
    return d.weekday() < 5 and d.isoformat() not in holidays


def add_workdays(d, n, holidays):
    while n > 0:
        d += datetime.timedelta(days=1)
        if is_workday(d, holidays):
            n -= 1
    return d


def workdays_between(a, b, holidays):
    n, d = 0, a
    while d < b:
        d += datetime.timedelta(days=1)
        if is_workday(d, holidays):
            n += 1
    return n


def rub(x):
    """Рубли для показа: «12 345,60»."""
    if x is None:
        return '—'
    s = '{:,.2f}'.format(x).replace(',', ' ').replace('.', ',')
    return s


def fmt(x, digits=2):
    """Число для показа с десятичной запятой; лишние нули снимаются."""
    if x is None:
        return '—'
    s = ('{:.%df}' % digits).format(x).rstrip('0').rstrip('.')
    return s.replace('.', ',')


def dump(obj):
    return json.dumps(obj, ensure_ascii=False, indent=1, sort_keys=False) + '\n'


def digest(text):
    return hashlib.sha256(text.encode('utf-8')).hexdigest()[:16]


def kop(x):
    """Рубли до копеек, половина — вверх (как в документах): 469,405 → 469,41. None — None."""
    if x is None:
        return None
    return float(decimal.Decimal(repr(float(x))).quantize(decimal.Decimal('0.01'), rounding=decimal.ROUND_HALF_UP))


# ---------------------------------------------------------------- согласие и имя
# Одно правило для всех модулей набора (случаи — backlog/tests/soglasie_sluchai.json): согласие — только голое «да»
# или прямой синоним, знаки препинания можно; хвост («да, но…»), сомнение («наверное да», «да?»), отказ — не согласие.
# Имя — фамилия и имя (или инициалы) человека; должность, слово согласия, местоимение, отказ назваться — не имя.

SOGLASIE = ('да', 'согласен', 'согласна', 'подтверждаю', 'утверждаю')
OTKAZ = ('нет', 'не согласен', 'не согласна', 'не подтверждаю', 'не утверждаю')
NE_IMYA = {'да', 'нет', 'ок', 'окей', 'ok', 'продолжай', 'давай', 'дальше', 'го', 'я', 'мы', 'вы', 'ты', 'он', 'она',
           'они', 'не', 'скажу', 'знаю', 'согласен', 'согласна', 'подтверждаю', 'утверждаю', 'верно', 'менеджер',
           'начальник', 'директор', 'инженер', 'технолог', 'мастер', 'главный', 'заместитель', 'зам', 'руководитель',
           'специалист', 'оператор', 'бригадир', 'кладовщик', 'бухгалтер', 'экономист', 'снабженец', 'закупщик',
           'конструктор', 'контролер', 'контролёр', 'отк', 'цеха', 'отдела', 'генеральный', 'коммерческий',
           'производства', 'качеству', 'по', 'человек', 'клиент', 'заказчик', 'администратор', 'пользователь'}
RX_SLOVO = re.compile(r'^(?:[А-ЯЁ][а-яё]+|[A-Z][a-z]+)(?:-(?:[А-ЯЁ][а-яё]+|[A-Z][a-z]+))?$')
RX_INICIAL = re.compile(r'^(?:[А-ЯЁ]|[A-Z])\.$')
SPROSI_IMYA = ('Спроси человека: «Как вас зовут — фамилия и имя?» Его ответ — как есть в .backlog/vvod/kto.txt; имя '
               'из учётной записи или памяти не бери.')


def bare(text):
    """Слова человека без краёв: регистр, ё, кавычки, точки и восклицания в конце."""
    t = str(text or '').strip().lower().replace('ё', 'е')
    t = re.sub(r'[.!…]+$', '', t.strip(' \t\r\n«»"\'“”')).strip()
    return re.sub(r'\s+', ' ', t)


def soglasie(text, yes=(), no=()):
    """→ 'yes' — голое слово согласия (или синоним из yes); 'no' — голое слово отказа; иначе None (спросить снова)."""
    t = bare(text)
    if t in [bare(w) for w in SOGLASIE + tuple(yes)]:
        return 'yes'
    if t in [bare(w) for w in OTKAZ + tuple(no)]:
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


def norm_key(s):
    """Сравнение значений: регистр, ё, пробелы, кавычки."""
    s = str(s or '').lower().replace('ё', 'е')
    s = re.sub(r'[«»"\'“”]', '', s)
    return re.sub(r'\s+', ' ', s).strip()
