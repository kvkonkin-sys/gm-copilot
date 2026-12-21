# -*- coding: utf-8 -*-
"""Общее для программы поломки: отказ, папки, ответ по протоколу, слова человека файлом, числа и время по-русски,
часовые пояса, таблица чисел.

Только стандартная библиотека. Пояса — из zoneinfo; на машине без базы поясов — по таблице постоянных смещений
российских поясов (перехода на летнее время в России нет с 2014 года).
"""
import csv
import datetime
import json
import os
import re
import sys
from collections import OrderedDict

from bdlib import razbor as Z

MODULE = 'breakdown'
SHOP = 'shop-floor'
DATA = 'company-data'
KB = 'База-знаний-продукта'
FALLBACK_DIR = '.breakdown'          # и ответ программы, и запасная папка данных
ANSWER_FILE = 'otvet.md'
PROTOCOL = 'BD'
USE_ZONEINFO = True                  # тесты выключают, чтобы проверить таблицу смещений


class Refusal(Exception):
    """Команда не выполнена: код протокола, слово и текст ответа (с маркером для модели)."""

    def __init__(self, code, word, text):
        Exception.__init__(self, text)
        self.code, self.word, self.text = code, word, text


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


def shop_dir():
    return mod_dir(SHOP)


def records_dir():
    """Куда класть записи простоя: туда, откуда их берёт утренний отчёт цеха (договор downtime-record)."""
    return os.path.join(shop_dir(), 'цех', 'поломки')


def ensure(p):
    try:
        os.makedirs(p, exist_ok=True)
    except OSError as e:
        raise Refusal(12, 'ENV', say('В папку данных нельзя писать: %s.' % e))
    return p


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
    """Ответ по протоколу: файл ответа и строка «BD <код> <слово> <файл>»."""
    os.makedirs(FALLBACK_DIR, exist_ok=True)
    p = os.path.join(FALLBACK_DIR, ANSWER_FILE)
    with open(p, 'w', encoding='utf-8', newline='\n') as f:
        f.write(text.rstrip() + '\n')
    print('%s %d %s %s' % (PROTOCOL, code, word, show(p)))
    return code


def say(text, then=''):
    return 'СКАЖИ ЧЕЛОВЕКУ дословно:\n«%s»\n\n%s' % (text, then or 'Больше ничего не делай.\n')


def ask(question, key, command):
    return ('СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением, без своих добавлений:\n«%s»\n\n'
            'Его ответ запиши как есть своим инструментом записи файла в .backlog/vvod/%s.txt (без кавычек) и '
            'повтори команду, добавив %s=@%s:\n%s %s=@%s\n' % (question, key, key, key, command, key, key))


def work(text):
    return 'ТВОЯ РАБОТА, человека не спрашивай.\n%s\n' % text


RX_SAFE_ARG = re.compile(r'^[\w.@/=:+-]+$')


def arg(s):
    """Аргумент в печатной команде: безопасный — как есть, иначе в кавычках (без кавычек и знаков подстановки
    внутри): ответ модели выполняется оболочкой как есть."""
    s = str(s)
    if RX_SAFE_ARG.match(s):
        return s
    return '"%s"' % re.sub(r'["`$\\!%]', '', s)


def safe_name(s, fallback='без-номера'):
    """Часть имени папки и команды из слов человека (инвентарный номер): только буквы, цифры, «-», «_», «.»."""
    t = re.sub(r'[^\w.-]+', '-', str(s or ''), flags=re.U).strip('-.')
    return t[:60] or fallback


def _python():
    """Начало следующей команды: Node-обёртка пакета, если программу запустила она (правило — launch.obertka_zapuska
    ядра, его загрузил run.py), иначе — Python, что её запустил."""
    f = getattr(sys.modules.get('launch'), 'obertka_zapuska', None)
    return (f and f()) or '"%s"' % sys.executable.replace('\\', '/')


def launcher(module, script):
    """Строка запуска программы другого модуля набора, которая выполнится как есть: в установленном наборе — через
    run.py ядра, в исходниках — прямо файлом модуля. Нет ни того, ни другого — None (команды в ответе не будет)."""
    tools = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    modules = os.path.dirname(os.path.dirname(os.path.dirname(tools)))      # tools → код → модуль → модули
    py = _python()
    run = os.path.join(os.path.dirname(modules), 'backlog', 'tools', 'run.py')
    if os.path.isfile(run):
        return '%s "%s" %s tools/%s' % (py, run.replace('\\', '/'), module, script)
    direct = os.path.join(modules, module, 'код', 'tools', script)
    if os.path.isfile(direct):
        return '%s "%s"' % (py, direct.replace('\\', '/'))
    return None


def write_json(p, obj):
    """Атомарная запись: во временный файл рядом, затем замена — повтор перезаписывает целиком."""
    tmp = p + '.tmp'
    with open(tmp, 'w', encoding='utf-8', newline='\n') as f:
        json.dump(obj, f, ensure_ascii=False, indent=1)
        f.write('\n')
    os.replace(tmp, p)


def write_text(p, text):
    tmp = p + '.tmp'
    with open(tmp, 'w', encoding='utf-8', newline='\n') as f:
        f.write(text)
    os.replace(tmp, p)


def read_json(p):
    with open(p, encoding='utf-8-sig') as f:
        return json.load(f)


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
    """Аргументы «ключ=значение» → словарь; значения «@ключ» — из файлов. Без «=» — список позиционных."""
    kv, pos = {}, []
    for a in args:
        k, eq, v = a.partition('=')
        if eq and re.match(r'^[a-z][a-z0-9_.-]*$', k):
            kv[k] = vvod(v)
        else:
            pos.append(a)
    return kv, pos


# ---------------------------------------------------------------- числа и время по-русски

def parse_num(s):
    """Число по общему правилу набора (razbor.py; случаи — backlog/tests/razbor_sluchai.json): «1 234,5», «1234.5»,
    «−5», «(5)» → число; пусто, не число и спорное («1.234» — тысяча или дробь?) → None: пусто — не ноль, спорное
    не угадываем."""
    try:
        return Z.chislo(s)
    except Z.Otkaz:
        return None


def intish(x):
    if isinstance(x, float) and x.is_integer():
        return int(x)
    return x


def fmt_num(x, digits=1):
    """Число для человека: пробел между тысячами, запятая в дробной части."""
    if x is None:
        return '—'
    x = intish(round(x, digits) if isinstance(x, float) else x)
    if isinstance(x, int):
        return '{:,}'.format(x).replace(',', ' ')
    return '{:,.{n}f}'.format(x, n=digits).replace(',', ' ').replace('.', ',')


def parse_dt(s):
    """Дата или время по общему правилу (ДД.ММ.ГГГГ, ISO, число дней Excel); не дата — None."""
    try:
        return Z.vremya(s)
    except Z.Otkaz:
        return None


def parse_ts(s, tz):
    """Время → время с поясом. Без пояса — в поясе источника tz. → (время, был_ли_пояс)."""
    try:
        m = Z.moment(s, tz)
    except Z.Otkaz:
        m = None
    if m is None:
        return None, False
    return m.dt, m.s_poyasom


def parse_date(s):
    d = parse_dt(s)
    return d.date() if d else None


def fmt_ts(ts):
    """Время → «03.12.2026 14:05» в поясе самого значения."""
    if ts is None:
        return '—'
    return ts.strftime('%d.%m.%Y %H:%M')


def fmt_day(d):
    if not d:
        return '—'
    d = str(d)[:10]
    return '%s.%s.%s' % (d[8:10], d[5:7], d[0:4])


def hm(s):
    h, m = str(s).split(':')
    return int(h) * 60 + int(m)


def valid_hm(s):
    m = re.match(r'^(\d{1,2}):(\d{2})$', str(s or '').strip())
    return bool(m) and int(m.group(1)) < 24 and int(m.group(2)) < 60


def norm_hm(s):
    h, m = str(s).strip().split(':')
    return '%02d:%02d' % (int(h), int(m))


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


def resolve_zone(text):
    """Слова человека о поясе → имя пояса или None. Понимает имя пояса, «МСК+2», «UTC+5»."""
    t = (text or '').strip()
    for name in RU_OFFSETS:
        if t.lower() == name.lower():
            return name
    low = t.lower().replace(' ', '')
    m = re.match(r'^(?:мск|msk)([+-])(\d{1,2})$', low)
    if m:
        return BY_OFFSET.get(3 + int(m.group(2)) * (1 if m.group(1) == '+' else -1))
    if low in ('мск', 'msk', 'москва'):
        return 'Europe/Moscow'
    m = re.match(r'^(?:utc|gmt)?([+-])(\d{1,2})(?::?00)?$', low)
    if m:
        return BY_OFFSET.get(int(m.group(2)) * (1 if m.group(1) == '+' else -1))
    return None


def get_tz(name):
    """Пояс по имени: zoneinfo, а без базы поясов — постоянное смещение российского пояса."""
    if USE_ZONEINFO:
        try:
            from zoneinfo import ZoneInfo
            return ZoneInfo(name)
        except Exception:  # noqa: BLE001 — нет базы поясов на машине
            pass
    if name in RU_OFFSETS:
        return datetime.timezone(datetime.timedelta(hours=RU_OFFSETS[name]), name)
    raise Refusal(10, 'TZ', work('Пояс «%s» не найден на этой машине. Попроси человека назвать смещение от Москвы '
                                 '(«МСК+2») и запиши его командой profile set tz=…' % name))


# ---------------------------------------------------------------- таблица чисел

class Figures:
    """Строка на каждое число, которое печатается: значение, источник и фильтр, который его дал."""

    FIELDS = ['id', 'figure', 'value', 'source', 'filter']

    def __init__(self):
        self.rows = OrderedDict()

    def add(self, fid, label, value, source, filt):
        if fid in self.rows:
            raise ValueError('повтор числа %s' % fid)
        if isinstance(value, float):
            value = intish(round(value, 2))
        self.rows[fid] = OrderedDict([('id', fid), ('figure', label), ('value', value), ('source', source),
                                      ('filter', filt)])
        return value

    def values(self):
        return {str(r['value']) for r in self.rows.values() if r['value'] is not None}

    def write(self, path):
        with open(path, 'w', encoding='utf-8-sig', newline='') as f:
            w = csv.DictWriter(f, fieldnames=self.FIELDS, delimiter=';')
            w.writeheader()
            for r in self.rows.values():
                w.writerow(dict(r, value='не вычисляется' if r['value'] is None else r['value']))

    def table(self):
        out = ['| Число | Значение | Источник и фильтр |', '|---|---|---|']
        for r in self.rows.values():
            v = 'не вычисляется' if r['value'] is None else r['value']
            out.append('| %s | %s | %s; %s |' % (r['figure'], v, r['source'], r['filter']))
        return '\n'.join(out)
