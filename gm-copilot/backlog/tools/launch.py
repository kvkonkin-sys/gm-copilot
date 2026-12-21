# -*- coding: utf-8 -*-
"""Как модели звать инструмент в установленном пакете GM Copilot.

Пакет: <корень>/gm-copilot/backlog/tools/<инструмент>.py (корень — ~/.co-pilot или рабочая папка при установке
--v-papku), в gm-copilot/ — python.txt, его пишет установщик
(install.py): та команда Python, что запустила установку, в виде, который понимает оболочка среды — из простых знаков
как есть, иначе на Windows короткое имя или «call "…"» (cmd /c срезает кавычки в начале строки), не на Windows — в
кавычках (python_dlya_obolochki).
python.txt решает, что модель запустит следующим, поэтому принимается только такая форма и только с интерпретатором,
который есть на диске: иначе — None, и integrity.verify() отказывает (проверка Кими 03.12: подмена python.txt
проходила сверку кода и уходила модели готовой командой).
Вне пакета (исходники, тесты) — None: инструмент зовёт себя по-старому.
"""
import os
import re
import shutil
import time

# программы, которые навыки и ответы инструментов зовут сами; служебные модули (launch, integrity) и permissions —
# не входы: разрешение не открывает их без вопроса
VHODY = ('backlog', 'slicing', 'readiness', 'its', 'spec', 'kb', 'hyp', 'setup', 'run')


def vhody(put=None):
    """Входы ядра и программы стоящих модов (их объявляет мод в MOD.json)."""
    try:
        import modlib
        return VHODY + tuple(x for x in modlib.vhody(koren(put or __file__)) if x not in VHODY)
    except ImportError:
        return VHODY
# в кавычках — без знаков, которые оболочки разбирают и там (cmd: & | < > ^ % !; bash: $ `); без кавычек — ещё и без
# разделителей cmd ( ) = , ; и кавычки ' (проверка Fable 03.12: путь с «(», «=» или «,» ставился и ломался в cmd)
RX_PYTHON = re.compile(r'^(?:call "([^"&|<>^%!$`]+)"|"([^"&|<>^%!$`]+)"|([^\s"&|<>^%!$`()=,;\']+))$')
BEZ_KAVYCHEK = re.compile(r'^[A-Za-z0-9_./:~+-]+$')  # такой путь одинаково понимают cmd, PowerShell и bash
# Среда, которая не даёт звать Python по имени, пропускает его полным путём из .cjs под встроенным Node: обёртка py.cjs
# рядом с программами находит Python сама. %s — папка программ. Та же строка — OBERTKA в py.cjs.
OBERTKA = 'ELECTRON_RUN_AS_NODE=1 "$GIGATOOL_NODE" "%s/py.cjs"'


def obertka(tools):
    """Команда, которой навык зовёт программу через Node-обёртку: «<обёртка> "<программа>" <аргументы>». Путь к
    обёртке — всегда полный: путь от рабочей папки в навыке и в правиле разрешения открыл бы без вопроса подложенную
    в любую папку копию (ревью 11.12)."""
    return OBERTKA % os.path.abspath(tools).replace('\\', '/')


# py.cjs кладёт в среду программы полный путь к себе: программа, запущенная через обёртку, и следующую команду
# называет через неё — в среде, которая не пускает Python по имени, команда с Python не пройдёт. Та же строка — в py.cjs.
SREDA_OBERTKI = 'OBERTKA_PY_CJS'


def cherez_obertku(put):
    """Папка программ пакета, если программу запустила обёртка py.cjs этого же пакета; иначе ''."""
    p = os.environ.get(SREDA_OBERTKI, '')
    tools = os.path.join(koren(put), 'backlog', 'tools')
    svoya = os.path.join(tools, 'py.cjs')
    if not p or not os.path.isfile(p) or not os.path.isfile(svoya):
        return ''
    try:
        return tools if os.path.samefile(p, svoya) else ''
    except OSError:
        return ''


def obertka_zapuska(put=None):
    """Команда обёртки пакета (полным путём), если программу запустила обёртка py.cjs этого пакета; иначе ''. put —
    файл программы в пакете (по умолчанию этот модуль). Одно правило для всех, кто называет следующую команду: ядро
    (nachalo) и программы модулей под run.py, «Ход работы» — у них свой Python, а обёртка та же."""
    tools = cherez_obertku(put or __file__)
    return obertka(tools) if tools else ''


def nachalo(put):
    """Начало команды, которой модель зовёт программу пакета дальше: обёртка, если программа запущена через неё, иначе
    Python из python.txt; None — не пакет (или python.txt не годится)."""
    py = python(put)
    if not py:
        return None
    return obertka_zapuska(put) or py


# Слова человека — файлом, а не в командной строке: одинаково на Windows, Маке и Linux. Кавычки не спасают ни в одной
# оболочке: PowerShell раскрывает $, cmd — % и &, bash и zsh — $ и `.
# Значение «@имя» программа берёт из <рабочая папка>/.backlog/vvod/<имя>.txt. Файлы, прочитанные командой, и всё, что
# лежало в папке дольше 15 минут до её начала, удаляются только когда команда прошла (zakryt, код 0): отказ оставляет
# их для повтора, устаревшее не доживает до следующей удачной команды, а заготовленное на следующие команды (quote-2,
# quote-3) — доживает (проверка Fable 04.12).
NACHALO = time.time()
ZASTOY = 15 * 60  # непрочитанный файл старше — остался от прошлых команд, а не заготовлен моделью на следующие
PROCHITANO = []
NAPISANO = set()  # файлы повтора, записанные этой командой: их прочтёт следующая
RX_VVOD = re.compile(r'^@([A-Za-z][A-Za-z0-9_-]{0,39})$')
RX_ZNACHENIE = re.compile(r'(?<![\w@])([a-z][a-z0-9_]*)="<([^"<>]*)>"')  # подсказка в ответе: ключ="<что вписать>"
RX_PROSTOE = re.compile(r'^[\w.:/-]*$')  # значение, которое любая оболочка передаёт как есть
RX_UPRAVLYAYUSHCHIE = re.compile(r'[\x00-\x08\x0b\x0c\x0e-\x1f]')
PRAVILO_VVODA = ('\nКак передать значения с @ — так слова доходят целыми в любой оболочке (Windows, Мак, Linux):\n'
                 '- Каждое значение запиши своим инструментом записи файла, не командой оболочки: папка %s, файл '
                 '<ключ>.txt, текст как есть, без кавычек. Вписать нечего — пустой файл.\n'
                 '- В команде оставь ключ=@ключ ровно как выше. Несколько таких команд подряд — у каждой свои файлы с '
                 'номером: <ключ>-1.txt и <ключ>=@<ключ>-1, <ключ>-2.txt и <ключ>=@<ключ>-2.\n'
                 '- Что в каком файле: %s.\n')


class NetVvoda(ValueError):
    """Файла со значением нет или он не читается: сказать модели, какой файл записать."""


def papka_vvoda(rab=None):
    return os.path.join(rab or os.getcwd(), '.backlog', 'vvod')


def vvod(znachenie, rab=None):
    """Значение аргумента: «@имя» — текст файла .backlog/vvod/<имя>.txt; иначе — как есть. Файл не удаляется здесь:
    его снимет zakryt, когда команда пройдёт. Файла нет или он не читается — NetVvoda с тем, что сделать."""
    m = RX_VVOD.match(znachenie or '')
    if not m:
        return znachenie
    p = os.path.join(papka_vvoda(rab), m.group(1) + '.txt')
    pp = p.replace('\\', '/')
    try:
        with open(p, 'rb') as f:
            b = f.read()
    except FileNotFoundError:
        raise NetVvoda('нет файла %s — запиши в него значение своим инструментом записи файла и повтори команду' % pp)
    except OSError as e:
        raise NetVvoda('файл %s не читается (%s)' % (pp, type(e).__name__))
    try:
        t = b.decode('utf-16') if b[:2] in (b'\xff\xfe', b'\xfe\xff') else b.decode('utf-8-sig')
    except UnicodeDecodeError:
        t = None
    if t is None or RX_UPRAVLYAYUSHCHIE.search(t):  # UTF-16 без метки читается как UTF-8 с нулевыми байтами
        raise NetVvoda('файл %s не в UTF-8 — запиши его заново своим инструментом записи файла' % pp)
    PROCHITANO.append(p)
    return t.replace('\r\n', '\n').rstrip('\n')


def vvod_vse(a, rab=None):
    """Словарь аргументов: значения «@имя» — из файлов. Сначала все прочитать, потом подставить: один не прочитался —
    словарь не тронут. → '' или что не так."""
    try:
        novoe = {k: vvod(v, rab) for k, v in a.items() if isinstance(v, str)}
    except NetVvoda as e:
        return str(e)
    a.update(novoe)
    return ''


def zakryt(kod, rab=None):
    """Команда ответила: прошла (0) — удалить прочитанные ею файлы и всё, что лежало в папке до её начала."""
    if kod != 0:
        return
    papka = papka_vvoda(rab)
    lishnie = set(PROCHITANO)
    try:
        for f in os.listdir(papka):
            p = os.path.join(papka, f)
            if f.endswith('.txt') and os.path.getmtime(p) < NACHALO - ZASTOY and p not in NAPISANO:
                lishnie.add(p)
    except OSError:
        pass
    for p in lishnie - NAPISANO:
        try:
            os.remove(p)
        except OSError:
            pass
    del PROCHITANO[:]


def v_fayl(klyuch, znachenie, rab=None):
    """Значение для команды, которую программа даёт модели сама (повтор с тем, что человек уже сказал): простое — как
    есть, иначе — в файл .backlog/vvod/povtor-<ключ>.txt и «@povtor-<ключ>». Файл новее начала команды: zakryt его
    не снимет, его прочтёт следующая."""
    if RX_PROSTOE.match(znachenie):
        return znachenie
    imya = 'povtor-' + klyuch
    os.makedirs(papka_vvoda(rab), exist_ok=True)
    p = os.path.join(papka_vvoda(rab), imya + '.txt')
    with open(p, 'w', encoding='utf-8', newline='') as f:
        f.write(znachenie)
    NAPISANO.add(p)
    return '@' + imya


def cherez_fayly(tekst, rab=None):
    """Ответ программы модели: подсказки ключ="<что вписать>" → ключ=@ключ и правило, как передать значение файлом.
    Текст человека, вставленный в ответ между <<< и >>>, не трогаем."""
    chto = {}

    def zamena(m):
        chto.setdefault(m.group(1), m.group(2))
        return '%s=@%s' % (m.group(1), m.group(1))
    out, v_tekste = [], False
    for s in tekst.split('\n'):
        if s.strip() == '<<<':
            v_tekste = True
        elif s.strip() == '>>>':
            v_tekste = False
        out.append(s if v_tekste else RX_ZNACHENIE.sub(zamena, s))
    if not chto:
        return tekst
    try:  # инструмент записи файла модели папку может и не создать
        os.makedirs(papka_vvoda(rab), exist_ok=True)
    except OSError:
        pass
    return '\n'.join(out).rstrip('\n') + '\n' + PRAVILO_VVODA % (papka_vvoda(rab).replace('\\', '/'),
                                                                 '; '.join('%s.txt — %s' % kv for kv in chto.items()))


def koren(put):
    """Папка gm-copilot/ установленного пакета для файла инструмента: tools → backlog → gm-copilot."""
    return os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(put))))


def proverit_python(stroka):
    """'' — строка годится как команда Python; иначе — почему нет."""
    m = RX_PYTHON.match(stroka or '')
    if not m:
        return 'не одна команда Python'
    exe = next(g for g in m.groups() if g)
    if not (os.path.isfile(exe) or shutil.which(exe)):
        return 'такого интерпретатора нет: %s' % exe
    if not re.match(r'^(?:python[\d.]*|py)(?:\.exe)?$', os.path.basename(exe).lower()):
        return 'не интерпретатор Python: %s' % exe
    return ''


def python(put):
    p = os.path.join(koren(put), 'python.txt')
    if not os.path.isfile(p):
        return None
    with open(p, encoding='utf-8') as f:
        s = f.read().strip()
    return s if s and not proverit_python(s) else None


def command(put):
    """«<python> "<полный путь к инструменту>"» в пакете — или «<обёртка> "<…>"», если программа запущена через
    обёртку (nachalo); None — не пакет (или python.txt не годится)."""
    py = nachalo(put)
    if not py:
        return None
    return '%s "%s"' % (py, os.path.abspath(put).replace('\\', '/'))


def _korotkiy_put(put):
    """Короткое имя Windows (C:/PROGRA~1/…): без пробелов и кириллицы, его понимает любая оболочка; нет — ''."""
    if os.name != 'nt':
        return ''
    try:
        import ctypes
        buf = ctypes.create_unicode_buffer(1024)
        n = ctypes.windll.kernel32.GetShortPathNameW(put, buf, 1024)
        return buf.value.replace('\\', '/') if 0 < n < 1024 else ''
    except Exception:  # noqa: BLE001 — нет ctypes или короткие имена выключены на диске: тогда кавычки
        return ''


def python_dlya_obolochki(exe, windows=None):
    """Строка команды Python для оболочки среды: путь из простых знаков — как есть; иначе на Windows короткое имя
    (C:/PROGRA~1/…, понимают cmd, PowerShell и bash), нет его — «call "…"» (cmd /c срезает кавычки в начале строки);
    не на Windows — в кавычках."""
    windows = os.name == 'nt' if windows is None else windows
    exe = exe.replace('\\', '/')
    if BEZ_KAVYCHEK.match(exe):
        return exe
    if windows:
        k = _korotkiy_put(exe)
        if k and BEZ_KAVYCHEK.match(k):
            return k
        return 'call "%s"' % exe
    return '"%s"' % exe
