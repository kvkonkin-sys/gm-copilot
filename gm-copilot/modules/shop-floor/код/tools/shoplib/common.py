# -*- coding: utf-8 -*-
"""Общее для программ цеха: отказ, папки, ответ по протоколу, числа и даты по-русски, часовые пояса.

Только стандартная библиотека. Пояса — из zoneinfo; на машине без базы поясов (Windows без пакета tzdata) — по
таблице постоянных смещений российских поясов: с 2014 года перехода на летнее время в России нет.
"""
import datetime
import json
import os
import re

from shoplib import razbor as Z

MODULE = 'shop-floor'
KB = 'База-знаний-продукта'
FALLBACK_DIR = '.shop-floor'      # и ответ программы, и запасная папка данных
ANSWER_FILE = 'otvet.md'
PROTOCOL = 'SF'
USE_ZONEINFO = True               # тесты выключают, чтобы проверить таблицу смещений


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


def data_dir():
    """Папка данных модуля: там, где его данные уже лежат; иначе в базе знаний продукта, если она есть, иначе
    запасная папка рабочей папки (papka_moda)."""
    return papka_moda(KB, MODULE)


def path_in(*parts, make=True):
    p = os.path.join(data_dir(), *parts)
    if make:
        try:
            os.makedirs(os.path.dirname(p) if os.path.splitext(p)[1] else p, exist_ok=True)
        except OSError as e:
            raise Refusal(12, 'ENV', say('В папку данных цеха нельзя писать: %s.' % e))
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
    """Ответ по протоколу: файл ответа и строка «SF <код> <слово> <файл>»."""
    os.makedirs(FALLBACK_DIR, exist_ok=True)
    p = os.path.join(FALLBACK_DIR, ANSWER_FILE)
    with open(p, 'w', encoding='utf-8', newline='\n') as f:
        f.write(text.rstrip() + '\n')
    print('%s %d %s %s' % (PROTOCOL, code, word, show(p)))
    return code


def say(text, then=''):
    return 'СКАЖИ ЧЕЛОВЕКУ дословно:\n«%s»\n\n%s' % (text, then or 'Больше ничего не делай.\n')


def _python():
    """Начало следующей команды: Node-обёртка пакета, если программу запустила она (правило — launch.obertka_zapuska
    ядра, его загрузил run.py), иначе — Python, что её запустил."""
    import sys
    f = getattr(sys.modules.get('launch'), 'obertka_zapuska', None)
    return (f and f()) or '"%s"' % sys.executable.replace('\\', '/')


def module_command(module, prog):
    """Готовая команда программы другого модуля набора: в установленном пакете — через run.py ядра (сверка
    отпечатков), в исходниках — прямо; программы нет — None (тогда команды в ответе нет)."""
    py = _python()
    here = os.path.abspath(__file__)          # <модули>/shop-floor/код/tools/shoplib/common.py
    mods = here
    for _ in range(5):
        mods = os.path.dirname(mods)
    run = os.path.join(os.path.dirname(mods), 'backlog', 'tools', 'run.py')
    if os.path.isfile(run) and os.path.isfile(os.path.join(mods, module, 'код', *prog.split('/'))):
        return '%s "%s" %s %s' % (py, run.replace('\\', '/'), module, prog)
    direct = os.path.join(mods, module, 'код', *prog.split('/'))
    if os.path.isfile(direct):
        return '%s "%s"' % (py, direct.replace('\\', '/'))
    return None


# команда записи ответа о площадке: свой профиль цеха или общий профиль предприятия (его ставит profile.load)
SETTER = 'shop.py profile set'
ENTERPRISE_SET = None   # ставит profile.load: готовая команда «… enterprise tools/profile.py set» или None


def enterprise_set():
    """Команда записи в общий профиль предприятия — готовая к запуску; программы нет — None."""
    c = module_command('enterprise', 'tools/profile.py')
    return (c + ' set') if c else None


def ask(question, key, then, command=None):
    """Вопрос человеку; ответ — файлом, потом команда записи (своя command или «profile set ключ=@ключ»)."""
    if command:
        run = 'запусти: %s' % command
    elif SETTER:
        run = 'запусти: %s %s=@%s' % (SETTER, key, key)
    else:   # общий профиль есть, а его программы в наборе нет: команды не выдумываем
        run = ('ответ пишется в общий профиль предприятия, а его программы рядом нет — скажи человеку, что ответ '
               'нужно записать в профиль предприятия, и остановись')
    return ('СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением, без своих добавлений:\n«%s»\n\n'
            'Его ответ запиши как есть своим инструментом записи файла в .backlog/vvod/%s.txt (без кавычек) и '
            '%s\nПотом: %s\n' % (question, key, run, then))


def work(text):
    return 'ТВОЯ РАБОТА, человека не спрашивай.\n%s\n' % text


def write_json(p, obj):
    """Атомарная запись: во временный файл рядом, затем замена — повтор перезаписывает целиком."""
    tmp = p + '.tmp'
    with open(tmp, 'w', encoding='utf-8', newline='\n') as f:
        json.dump(obj, f, ensure_ascii=False, indent=1)
        f.write('\n')
    os.replace(tmp, p)


def read_json(p):
    with open(p, encoding='utf-8') as f:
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
    return t.replace('\r\n', '\n').strip().strip('«»"\'').strip()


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


# ---------------------------------------------------------------- числа по-русски

def parse_num(s):
    """Число по общему правилу набора (razbor.py; случаи — backlog/tests/razbor_sluchai.json): «1 234,5», «1234.5»,
    «1.234,5», «−5», «(5)» → число; пусто, не число и спорное («1.234» — тысяча или дробь?) → None: пусто — не ноль,
    спорное не угадываем (строка уходит из итогов как нечитаемая)."""
    try:
        return Z.chislo(s)
    except Z.Otkaz:
        return None


def intish(x):
    if isinstance(x, float) and x.is_integer():
        return int(x)
    return x


def fmt_num(x, digits=None):
    """Число для человека: пробел между тысячами, запятая в дробной части."""
    if x is None:
        return '—'
    x = intish(x)
    if isinstance(x, int):
        return '{:,}'.format(x).replace(',', ' ')
    if digits is None:
        digits = 0 if abs(x) >= 1000 else (1 if abs(x) >= 10 else 2)
    return '{:,.{n}f}'.format(x, n=digits).replace(',', ' ').replace('.', ',')


def fmt_day(d):
    """2026-12-03 → 03.12.2026."""
    if not d:
        return '—'
    d = str(d)[:10]
    return '%s.%s.%s' % (d[8:10], d[5:7], d[0:4])


def fmt_ts(ts):
    """Время с поясом → «03.12.2026 14:05» в поясе самого значения."""
    if ts is None:
        return '—'
    if isinstance(ts, str):
        try:
            ts = datetime.datetime.fromisoformat(ts)
        except ValueError:
            return ts
    return ts.strftime('%d.%m.%Y %H:%M')


# ---------------------------------------------------------------- даты и время

def _parse_dt(s):
    """Дата или время по общему правилу (ДД.ММ.ГГГГ, ISO, число дней Excel); не дата — None."""
    try:
        return Z.vremya(s)
    except Z.Otkaz:
        return None


def parse_date(s):
    d = _parse_dt(s)
    return d.date() if d else None


def parse_ts(s, tz):
    """Время из выгрузки → время с поясом. Без пояса — читается в поясе источника tz. → (время, был_ли_пояс)."""
    try:
        m = Z.moment(s, tz)
    except Z.Otkaz:
        m = None
    if m is None:
        return None, False
    return m.dt, m.s_poyasom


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
CITIES = {
    'калининград': 'Europe/Kaliningrad', 'москва': 'Europe/Moscow', 'мск': 'Europe/Moscow',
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


# пояс площадки словами, как говорят на производстве: «в 06:00 по Самаре»
PO_VREMENI = {
    'Europe/Kaliningrad': 'по Калининграду', 'Europe/Moscow': 'по Москве', 'Europe/Volgograd': 'по Волгограду',
    'Europe/Kirov': 'по Кирову', 'Europe/Simferopol': 'по Симферополю', 'Europe/Samara': 'по Самаре',
    'Europe/Saratov': 'по Саратову', 'Europe/Ulyanovsk': 'по Ульяновску', 'Europe/Astrakhan': 'по Астрахани',
    'Asia/Yekaterinburg': 'по Екатеринбургу', 'Asia/Omsk': 'по Омску', 'Asia/Novosibirsk': 'по Новосибирску',
    'Asia/Barnaul': 'по Барнаулу', 'Asia/Tomsk': 'по Томску', 'Asia/Novokuznetsk': 'по Новокузнецку',
    'Asia/Krasnoyarsk': 'по Красноярску', 'Asia/Irkutsk': 'по Иркутску', 'Asia/Chita': 'по Чите',
    'Asia/Yakutsk': 'по Якутску', 'Asia/Vladivostok': 'по Владивостоку', 'Asia/Magadan': 'по Магадану',
    'Asia/Sakhalin': 'по Сахалину', 'Asia/Srednekolymsk': 'по Среднеколымску', 'Asia/Kamchatka': 'по Камчатке',
    'Asia/Anadyr': 'по Анадырю', 'UTC': 'по UTC', 'Etc/UTC': 'по UTC',
}


def po_vremeni(tz):
    """Europe/Samara → «по Самаре»; незнакомый пояс — «по поясу <имя>»."""
    return PO_VREMENI.get(tz) or 'по поясу %s' % tz


def kratko(ts, god=None):
    """«04.12.2026 18:40» → «04.12, 18:40», если год тот же, что у суток отчёта; иначе как есть."""
    s = str(ts or '')
    m = re.match(r'^(\d\d\.\d\d)\.(\d{4})(?: (\d\d:\d\d))?$', s)
    if not m or (god and m.group(2) != str(god)):
        return s
    return m.group(1) + (', ' + m.group(3) if m.group(3) else '')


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
        off = 3 + (int(m.group(2)) if m.group(1) == '+' else -int(m.group(2)))
        return BY_OFFSET.get(off)
    m = re.match(r'^(?:utc|gmt)?\s*([+-])\s*(\d{1,2})(?::?00)?$', low.replace(' ', ''))
    if m:
        off = int(m.group(2)) * (1 if m.group(1) == '+' else -1)
        return BY_OFFSET.get(off)
    if re.match(r'^[A-Za-z]+/[A-Za-z_]+$', t) and USE_ZONEINFO:
        try:
            from zoneinfo import ZoneInfo
            ZoneInfo(t)
            return t
        except Exception:  # noqa: BLE001 — имя не найдено: человеку переспросить
            return None
    return None


def get_tz(name):
    """Пояс по имени IANA: zoneinfo, а без базы поясов — постоянное смещение российского пояса."""
    if USE_ZONEINFO:
        try:
            from zoneinfo import ZoneInfo
            return ZoneInfo(name)
        except Exception:  # noqa: BLE001 — нет базы поясов на машине
            pass
    if name in RU_OFFSETS:
        return datetime.timezone(datetime.timedelta(hours=RU_OFFSETS[name]), name)
    raise Refusal(10, 'TZ', work('Пояс «%s» не найден на этой машине: нет базы поясов. Попроси человека назвать '
                                 'город или смещение от Москвы и запиши его командой profile set tz=…' % name))
