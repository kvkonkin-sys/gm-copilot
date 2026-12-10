# -*- coding: utf-8 -*-
"""Общее для программ модуля: папки, время с поясом, числа по-русски, записи JSON, отказ."""
import datetime
import json
import os
import re
import sys

from qualitylib import razbor as Z

CONTRACT_VERSION = 1          # флаг «вина поставщика» (строка реестра — reestr.VERSIYA)
KONTRAKT_NCR = '1+ru.2'       # акт и деньги брака (договор ncr): с 1+ru.2 — имя договора у денег брака
PAPKA_OTVETA = '.quality'
BAZA = 'База-знаний-продукта'
KOM = 'quality.py'  # строку запуска подставляет quality.py при старте

# Согласие — только голое «да» или прямой синоним (одна таблица случаев на весь набор: tests/soglasie_sluchai.json).
# «ок», «да?», «да, но…», «да нет» — не согласие.
DA = re.compile(r'^\s*(?:да|согласен|согласна|подтверждаю|утверждаю)\s*[.!]*\s*$', re.I)
# неуверенный или пустой по смыслу ответ — вопрос повторяется, слова не пишутся замечанием
NEYASNO = re.compile(r'^\s*(?:ок|окей|ok|okay|ага|угу|наверно\w*|вроде\w*|может\w*|не знаю|позже|потом|пока нет|'
                     r'да\s*нет|ну\s+да\b.*|да\s*\?.*|.*\b(?:наверное|наверно|вроде|может быть|не уверен\w*)\b.*)'
                     r'[\s.!?…)]*$', re.I)
# общее «двигайся дальше» — не согласие на показанное (правило точек подтверждения)
DALSHE = re.compile(r'^\s*(?:продолжа\w*|давай\w*|дальше|далее|вперёд|вперед|го|go|делай|настрой\w*|'
                    r'используй что есть|как считаешь|на твоё усмотрение|на твое усмотрение|всё|все|'
                    r'да[,\s]+(?:и\s+)?(?:всё|все|остальное|на всё|на все|везде)\b.*|'
                    r'(?:всё|все|остальное)\s+(?:тоже|так же|также)\b.*)[\s.!)]*$', re.I)
NET_IMENI = re.compile(r'^\s*(?:нет|не скажу|не назову|не надо|без имени|не важно|неважно|-|—)[\s.!)]*$', re.I)
# слова должности: в части «фамилия имя» их быть не должно
DOLZHNOSTI = {'начальник', 'начальница', 'директор', 'инженер', 'технолог', 'мастер', 'менеджер', 'главный', 'главная',
              'заместитель', 'зам', 'руководитель', 'специалист', 'контролёр', 'контролер', 'отк', 'наладчик',
              'оператор', 'кладовщик', 'бухгалтер', 'экономист', 'закупщик', 'снабженец', 'плановик', 'владелец',
              'ведущий', 'старший', 'цеха', 'качества', 'производства', 'по', 'отдела', 'службы'}
_SLOVO_IMENI = r'[А-ЯЁA-Z][а-яёa-z]+(?:-[А-ЯЁA-Z][а-яёa-z]+)?'
_INICIALY = r'[А-ЯЁA-Z]\.\s?(?:[А-ЯЁA-Z]\.)?'
IMYA = re.compile(r'^(?:%(s)s\s+%(s)s(?:\s+%(s)s)?|%(s)s\s+%(i)s|%(i)s\s*%(s)s)$' % {'s': _SLOVO_IMENI, 'i': _INICIALY})


def imya_cheloveka(slova):
    """Слова человека в ответ на «кто подтвердил» → имя как он его назвал (с должностью после запятой) или None.
    Имя — фамилия и имя (или фамилия с инициалами); должность, слово согласия, местоимение, отказ — не имя."""
    s = re.sub(r'\s+', ' ', (slova or '').strip()).rstrip('!')
    s = re.sub(r'(?<=[а-яёa-z])\.$', '', s)   # точка в конце фразы, но не у инициала
    if not s:
        return None
    chast = s.split(',')[0].strip()
    if not IMYA.match(chast):
        return None
    if any(w.lower().strip('.') in DOLZHNOSTI for w in chast.split()):
        return None
    return s[:160]


class Otkaz(Exception):
    """Отказ программы: код, слово, текст для модели."""

    def __init__(self, kod, slovo, tekst):
        Exception.__init__(self, tekst)
        self.kod, self.slovo, self.tekst = kod, slovo, tekst


def vhod(tekst):
    return Otkaz(10, 'INPUT', 'КОМАНДА НЕ ПРОШЛА: ' + tekst)


# ---------------------------------------------------------------- папки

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


def papka_dannyh():
    """Папка записей: там, где записи уже лежат; иначе в базе знаний компании, если она есть (переживает обновление
    набора), иначе .quality/ (papka_moda)."""
    return papka_moda(BAZA, 'quality')


def papka(*chasti):
    p = os.path.join(papka_dannyh(), *chasti)
    try:
        os.makedirs(p, exist_ok=True)
    except OSError as e:
        raise Otkaz(12, 'ENV', 'В папку данных нельзя писать: %s' % e)
    return p


def otn(p):
    return os.path.relpath(p).replace(os.sep, '/')


# ---------------------------------------------------------------- время

def seychas():
    return datetime.datetime.now().astimezone().replace(microsecond=0)


def seychas_v(akt):
    """Сейчас — в поясе площадки (пояс времени находки), а не машины, на которой идёт программа."""
    return seychas().astimezone(datetime.datetime.fromisoformat(akt['found_at']).tzinfo)


def zaglavnaya(s):
    return s[:1].upper() + s[1:] if s else s


def vremya(s, pole, pustoe=False):
    """Время с поясом (общий разбор набора: ISO 8601 или ДД.ММ.ГГГГ ЧЧ:ММ). Без пояса — отказ: часы разных систем
    без пояса не сопоставить."""
    if s in (None, ''):
        if pustoe:
            return None
        raise vhod('нет поля «%s» — время с поясом, например 2026-12-05T10:30:00+05:00.' % pole)
    try:
        dt = Z.vremya(s, excel=False)
    except Z.Otkaz:
        raise vhod('«%s» в поле «%s» — не время. Нужно так: 2026-12-05T10:30:00+05:00.' % (s, pole))
    if dt is None:
        raise vhod('нет поля «%s» — время с поясом, например 2026-12-05T10:30:00+05:00.' % pole)
    if dt.tzinfo is None:
        raise vhod('в поле «%s» время без пояса («%s»). Допиши пояс площадки, например +05:00; какой он — спроси '
                   'человека, не угадывай.' % (pole, s))
    return dt


def data(s, pole, pustoe=False):
    if s in (None, ''):
        if pustoe:
            return None
        raise vhod('нет поля «%s» — дата ГГГГ-ММ-ДД.' % pole)
    try:
        d = Z.data(s, excel=False)
    except Z.Otkaz as e:
        raise vhod('в поле «%s»: %s.' % (pole, e.prichina))
    if d is None:
        raise vhod('нет поля «%s» — дата ГГГГ-ММ-ДД.' % pole)
    return d


def iso(dt):
    return dt.isoformat() if dt else None


def kratko(dt):
    """Время для человека: 05.12.2026 10:30 (+05:00)."""
    if not dt:
        return '—'
    if isinstance(dt, str):
        dt = datetime.datetime.fromisoformat(dt)
    z = dt.strftime('%z')
    return '%s (%s:%s)' % (dt.strftime('%d.%m.%Y %H:%M'), z[:3], z[3:]) if z else dt.strftime('%d.%m.%Y %H:%M')


# ---------------------------------------------------------------- числа

def chislo(x):
    """Число из выгрузки или поля по общему правилу набора (razbor.py; случаи — backlog/tests/razbor_sluchai.json):
    десятичная запятая или точка, пробелы тысяч, «−5», «(5)». Пусто, не число и спорное («1.234») — None; причину
    отказа даёт chislo_prichina."""
    try:
        return Z.chislo(x)
    except Z.Otkaz:
        return None


def chislo_prichina(x):
    """Почему значение не число — фраза для отказа; число или пусто — ''."""
    return Z.chislo_ili_net(x)[1]


def ch(x, znakov=4):
    """Число по-русски: запятая, без хвостовых нулей, пробел тысяч."""
    if x is None:
        return '—'
    if isinstance(x, float) and x.is_integer() and abs(x) < 1e12:
        x = int(x)
    if isinstance(x, int):
        return '{:,}'.format(x).replace(',', ' ')
    t = ('{:,.%df}' % znakov).format(x).rstrip('0').rstrip('.')
    return t.replace(',', ' ').replace('.', ',')


def ch_tochno(x, znakov):
    """Ровно столько знаков после запятой — для пределов карт."""
    return ('{:.%df}' % znakov).format(x).replace('.', ',')


# ---------------------------------------------------------------- записи

# Папки, где программа хранит свои записи: файл модели сюда не кладётся (экзамен 05.12: модель записала свою часть
# 8D поверх записи разбора, программа упала на KeyError).
SVOI_PAPKI = ('8d', 'акты', 'реестр', 'числа', 'документы', 'флаги', 'effekt')


def svoya_zapis(put):
    """Путь ведёт в папку записей программы?"""
    try:
        r = os.path.normcase(os.path.realpath(put))
        for ch in SVOI_PAPKI:
            k = os.path.normcase(os.path.realpath(os.path.join(papka_dannyh(), ch)))
            if r == k or r.startswith(k + os.sep):
                return True
    except (OSError, ValueError):
        return False
    return False


# ---------------------------------------------------------------- стандартный ввод

# Вход модели и слова человека — стандартным вводом (аргумент «-», 6.6.1): служебного файла нет, и пути человеку
# не утекают (экзамен 6.6: «Вход записан в `.backlog/vvod/ncr-….json`»). Как у постановки 0.8 и финансов 6.4.
# Прежний вход файлом программа понимает, но не предлагает.
METKA = 'VHOD'
METKA_OTVETA = 'OTVET'
_VVOD = []


def standartnyy_vvod():
    """Текст стандартного ввода (читается один раз за вызов). Ввода нет или он с клавиатуры — пусто, а не ожидание
    без конца."""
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


def kak_vvod(komanda, metka=METKA, chto='JSON'):
    """Как передать вход: команда с «-» и heredoc оболочки."""
    if "<<'" not in komanda:
        komanda = "%s <<'%s'" % (komanda, metka)
    return '%s, следом %s, последней строкой %s' % (komanda, chto, metka)


def iz_vvoda(chto, komanda, metka=METKA, chem='JSON'):
    t = standartnyy_vvod()
    if t is None:
        raise vhod('%s пришёл не в UTF-8. Передай его стандартным вводом из Bash: %s.' % (
            chto, kak_vvod(komanda, metka, chem)))
    if not t.strip():
        raise vhod('%s не пришёл: после «-» передай его стандартным вводом — %s. Ничего не записано.' % (
            chto, kak_vvod(komanda, metka, chem)))
    return t


def chitat_vhod(put, chto='файл', komanda=None):
    """Вход модели: «-» — JSON стандартным вводом; иначе файл (прежний путь), но не из папок записей программы."""
    if put == '-':
        t = iz_vvoda(chto, komanda or kom('<команда>', '-'))
        try:
            return json.loads(t)
        except ValueError as e:
            raise vhod('%s — не JSON: %s. Проверь запятые и кавычки и передай снова. Ничего не записано.' % (chto, e))
    if svoya_zapis(put):
        raise vhod('%s «%s» лежит в папке записей программы — там её записи. Передай свою часть стандартным вводом: '
                   'вместо пути «-» и %s.' % (chto, put, kak_vvod('', METKA).strip()))
    return chitat_json(put, chto)


def chitat_tekst_vhoda(put, chto='файл', komanda=None):
    """Текстовый вход модели (кандидаты): «-» — стандартный ввод; иначе файл."""
    if put == '-':
        return iz_vvoda(chto, komanda or kom('<команда>', '-'), chem='текст')
    if not os.path.isfile(put):
        return None
    with open(put, encoding='utf-8-sig', errors='replace') as f:
        return f.read()


def chitat_json(put, chto='файл'):
    if not os.path.isfile(put):
        raise vhod('%s «%s» не найден. Путь — от рабочей папки.' % (chto, put))
    try:
        with open(put, encoding='utf-8-sig') as f:
            return json.load(f)
    except ValueError as e:
        raise vhod('%s «%s» — не JSON: %s. Проверь запятые и кавычки.' % (chto, put, e))
    except OSError as e:
        raise vhod('%s «%s» не открывается: %s' % (chto, put, e))


def pisat_json(put, obj):
    os.makedirs(os.path.dirname(put) or '.', exist_ok=True)
    vrem = put + '.tmp'
    with open(vrem, 'w', encoding='utf-8', newline='\n') as f:
        json.dump(obj, f, ensure_ascii=False, indent=1)
    os.replace(vrem, put)


def pisat_tekst(put, tekst):
    os.makedirs(os.path.dirname(put) or '.', exist_ok=True)
    with open(put, 'w', encoding='utf-8', newline='\n') as f:
        f.write(tekst.rstrip() + '\n')


def imya_fayla(ref):
    """Номер акта как часть имени файла: буквы, цифры, «-», «_», «.»."""
    if not ref or not re.fullmatch(r'[\w.-]{1,60}', ref) or ref.startswith('.'):
        raise vhod('номер «%s» не годится для имени файла: только буквы, цифры, «-», «_», «.», до 60 знаков.' % ref)
    return ref


def pusto(x):
    return x is None or (isinstance(x, str) and not x.strip()) or (isinstance(x, (list, dict)) and not x)


# ---------------------------------------------------------------- тексты ответа

def _argument(s):
    """Аргумент команды с пробелом — в кавычках: модель выполняет команду как есть, путь «Файлы предприятия/…» без
    кавычек распался бы на два аргумента."""
    s = str(s)
    if s[:1] == '"' or not re.search(r'\s', s):
        return s
    return '"%s"' % s


def kom(*chasti):
    """Следующая команда — полной строкой запуска. Первая часть — сама команда («capa spc»), остальные — аргументы."""
    if not chasti:
        return KOM
    s = ' '.join((KOM, chasti[0]) + tuple(_argument(x) for x in chasti[1:]))
    # «-» — вход стандартным вводом (6.6.1): heredoc прямо в команде, чтобы модель не заводила файл под вход
    return s + " <<'%s'" % METKA if chasti[-1] == '-' else s


def skazhi(tekst, dalshe=''):
    return 'СКАЖИ ЧЕЛОВЕКУ дословно:\n«%s»\n\n%s' % (tekst.strip(), dalshe or 'Больше ничего не делай.\n')


def sprosi(vopros, ref):
    return ('СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением, без своих добавлений:\n«%s»\n\n%s' % (
        vopros.strip(), kak_otvet(ref)))


def kak_otvet(ref):
    """Как передать ответ человека: дословно стандартным вводом, без файла."""
    return ('Его ответ передай программе дословно, ничего не добавляя, стандартным вводом — без файла:\n%s\n'
            'его слова как есть\n%s\n' % (komanda_otveta(ref) + " <<'%s'" % METKA_OTVETA, METKA_OTVETA))


# ---------------------------------------------------------------- слова человека — стандартным вводом

# Слова человека идут в программу стандартным вводом (6.6.1), а не строкой команды: кавычки, «&», «;», «$(…)» в
# ответе сломали бы команду или выполнились бы в оболочке (проверка Кими 06.12). Прежний ключ файла «@имя»
# (.backlog/vvod/<имя>.txt — так пишут сценарии стенда) программа понимает, но не предлагает.
RX_VVOD = re.compile(r'^otvet=@([A-Za-z][A-Za-z0-9_-]{0,39})$')


def komanda_otveta(ref):
    return kom('answer', ref, 'otvet=-')


def klyuch_otveta(argv, ref):
    """Аргументы answer после номера акта → «-» (стандартный ввод) или ключ прежнего файла. Слова в самой команде
    не принимаются и не повторяются."""
    if argv == ['otvet=-']:
        return '-'
    m = RX_VVOD.match(argv[0]) if len(argv) == 1 else None
    if not m:
        raise Otkaz(11, 'USAGE', ne_proshla('слова человека в команде не принимаю.', kak_otvet(ref)))
    return m.group(1)


def slova_iz_fayla(klyuch, ref):
    """Слова человека: «-» — стандартный ввод; иначе прежний файл .backlog/vvod/<ключ>.txt, который после чтения
    убирается: один ответ — на один вопрос, прежнее «да» не подтвердит следующий пункт, если модель повторит
    команду, не спросив человека."""
    if klyuch == '-':
        t = standartnyy_vvod()
        if t is None or not t.strip():
            raise vhod('ответа человека нет: стандартный ввод %s. Ничего не записано. Задай вопрос, если ещё не '
                       'задал, и передай его ответ дословно — %s' % (
                           'не в UTF-8' if t is None else 'пуст', kak_otvet(ref)))
        return t.strip()
    put = os.path.join('.backlog', 'vvod', klyuch + '.txt')
    try:
        with open(put, 'rb') as f:
            b = f.read()
    except OSError:
        raise vhod('ответа человека нет. Задай вопрос и передай его ответ дословно — %s' % kak_otvet(ref))
    try:
        t = b.decode('utf-16') if b[:2] in (b'\xff\xfe', b'\xfe\xff') else b.decode('utf-8-sig')
    except UnicodeDecodeError:
        raise vhod('ответ человека пришёл не в UTF-8 — передай его стандартным вводом: %s' % kak_otvet(ref))
    try:
        os.remove(put)
    except OSError:
        pass
    return t.replace('\r\n', '\n').strip()


# пути и имена файлов в работе модели — только для неё (экзамен 6.6: «…\\.supply\\otvet.md», «.quality/документы/…»)
PUTI = re.compile(r'\.quality|_Моды|\.(?:md|json|csv|html)\b')
TIHO = ('Пути и имена файлов здесь — для тебя: человеку покажи содержимое, а путь, папку и имя файла не называй.')


def rabota(tekst):
    t = tekst.strip()
    return 'ТВОЯ РАБОТА, человека не спрашивай. ' + t + ('\n\n' + TIHO if PUTI.search(t) else '') + '\n'


def ne_proshla(chto, dalshe):
    return 'КОМАНДА НЕ ПРОШЛА: %s\n%s\n' % (chto.strip(), dalshe.strip())
