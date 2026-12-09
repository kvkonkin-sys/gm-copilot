# -*- coding: utf-8 -*-
"""Установка GM Copilot одной командой — для ГигаКода и GigaCowork.
    Мак:      cd ~/gm-copilot && python3 install.py
    Windows:  cd $HOME\\gm-copilot; py install.py

Лежит в корне архива рядом с папкой gm-copilot/ (навыки, программы, правила, словарь); рабочая папка — та, где лежит этот
файл. Конвейера нет: навыки зовут свои программы сами.
1. Вопрос «да» — до первой записи: на «нет» ничего не меняется.
2. Сверка кода пакета с отпечатками (gm-copilot/CHECKSUMS.sha256): архив повреждён или правлен — не ставит.
3. Команда Python — та, что запустила установку, в виде для оболочки среды (gm-copilot/python.txt): навыки и программы
   зовут её дословно, модель интерпретатор не подбирает.
4. Навыки — в .gigacode/skills с путями этой машины. Прежние версии не хранятся: навыки
   набора с именами до 6.0, навыки и агенты основы конвейера, код прежней версии пакета
   и поставка GM Copilot 5.x в этой папке удаляются. Откат — поставить прежний архив.
5. Есть GigaCowork (~/.wsc/config) — те же навыки в ~/.wsc/config/skills/. Папка навыков там общая на машину: прежний
   навык удаляется, если он этой папки, ничей или его установки уже нет; навык живой установки в другой папке
   (GM Copilot до 5.9.0.32 звал движок теми же именами) остаётся — у него свой хозяин.
Повторный запуск (новая версия) делает то же самое; накопленное в .backlog, .portfel и .bz не трогает.
"""
import glob
import json
import hashlib
import os
import re
import shutil
import sys

RAB = os.path.dirname(os.path.abspath(__file__))
PAKET = os.path.join(RAB, 'gm-copilot')
COWORK = os.path.expanduser(os.path.join('~', '.wsc', 'config'))
VHOD = 'co-pilot-start'
# прежние навыки набора: основа конвейера 5.9.0, её примеры модов, имена GM Copilot до 6.0 (их место заняли новые)
PREZHNIE_NAVYKI = ('co-pilot-conveyor', 'co-pilot-conveyor-mods', 'co-pilot-kb-start', 'co-pilot-kb-context', 'co-pilot-signals-hypotheses', 'co-pilot-research-method', 'co-pilot-base-search', 'co-pilot-interview-review')
PREZHNIE_AGENTY = ('bz-basis-check', 'bz-doctor', 'bz-graph', 'bz-hyp-dedup', 'bz-layout-scan', 'bz-map-keeper',
                   'bz-mod-analyst', 'bz-mod-builder', 'bz-neighbours', 'bz-review', 'bz-section-reader', 'bz-step',
                   'bz-web-scout', 'bz-worker')
# путь к поставке конвейера, вписанный в установленный навык: «…/<рабочая папка>/bz-conveyor-5.9.0/…»
RX_POSTAVKA = re.compile(r'(?:(?<=["`\'(\s])|^)((?:[A-Za-z]:)?/[^"`\'\n]*?)/(bz-conveyor-[\w.]+)/', re.M)
PREDEL_PUTI = 150  # Windows: путь файла — до 260 знаков; внутри пакета пути длиннее рабочей папки на сотню


def skazat(t):
    print(t, flush=True)


def dlinnye_puti_vklyucheny():
    try:
        import winreg
        with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, r'SYSTEM\CurrentControlSet\Control\FileSystem') as k:
            return winreg.QueryValueEx(k, 'LongPathsEnabled')[0] == 1
    except (ImportError, OSError):
        return False


def put_slishkom_dlinnyy(rab=RAB, windows=None):
    """Текст отказа, если на Windows путь рабочей папки не даст записать вложенные файлы; иначе ''."""
    windows = os.name == 'nt' if windows is None else windows
    if not windows or len(rab) <= PREDEL_PUTI or dlinnye_puti_vklyucheny():
        return ''
    return ('Путь рабочей папки — %d знаков, а Windows записывает файлы с путём не длиннее 260 знаков: внутри установки\n'
            '   пути на сотню знаков длиннее, и установка оборвётся на середине. Перенесите папку ближе к диску —\n'
            '   например, C:\\gm-copilot — и запустите установку оттуда. Сейчас ничего не изменено.' % len(rab))


def rashozhdeniya(paket=PAKET):
    """Файлы пакета, не совпавшие с отпечатками: [(путь, что не так)]; отпечатков нет — [('CHECKSUMS.sha256', …)]."""
    mf = os.path.join(paket, 'CHECKSUMS.sha256')
    if not os.path.isfile(mf):
        return [('CHECKSUMS.sha256', 'нет файла')]
    out = []
    try:
        with open(mf, 'rb') as f:
            stroki = f.read().decode('utf-8').splitlines()
    except (OSError, UnicodeDecodeError):
        return [('CHECKSUMS.sha256', 'не читается')]
    for stroka in stroki:
        if not stroka.strip():
            continue
        if not re.match(r'^[0-9a-f]{64}  \S', stroka):
            return [('CHECKSUMS.sha256', 'испорчен')]
        digest, rel = stroka.split('  ', 1)
        p = os.path.join(paket, *rel.split('/'))
        if not os.path.isfile(p):
            out.append((rel, 'нет файла'))
        else:
            with open(p, 'rb') as g:
                if hashlib.sha256(g.read()).hexdigest() != digest:
                    out.append((rel, 'изменён'))
    return out


KOD_PAKETA = ('backlog', 'intent-to-spec/tools', 'portfolio/tools')  # где программы ищут лишний код


def lishniy_kod(paket=PAKET):
    """Файлы .py в папках кода пакета, которых нет в отпечатках: остались от прежней версии после распаковки поверх.
    Программы такой файл не запускают (лишний — отказ), поэтому установщик его удаляет (проверка Fable 03.12:
    установка проходила, а потом каждая программа отказывала и звала переустановить — по кругу)."""
    with open(os.path.join(paket, 'CHECKSUMS.sha256'), encoding='utf-8') as f:
        izvestnye = {s.split('  ', 1)[1] for s in f.read().splitlines() if s.strip()}
    izvestnye |= set(_modlib().otpechatki(paket))  # код стоящих модов — их; не читаются — ModError, ничего не удаляем
    out = []
    for chast in KOD_PAKETA:
        for k, dd, ff in os.walk(os.path.join(paket, *chast.split('/'))):
            dd[:] = [d for d in dd if d != '__pycache__']
            for f in ff:
                rel = os.path.relpath(os.path.join(k, f), paket).replace(os.sep, '/')
                if f.lower().endswith(('.py', '.pyw')) and rel not in izvestnye:
                    out.append(rel)
    # свод и папки программ прежней версии (мода, который был в ядре до 6.0.0.5): rules/<x>.json без отпечатка
    # и папка в tools/, где нет ни одного известного файла (проверка Fable: ядро поверх 6.0.0.4 оставляло свод и
    # программы мода)
    rules = os.path.join(paket, 'backlog', 'rules')
    for f in sorted(os.listdir(rules)) if os.path.isdir(rules) else []:
        rel = 'backlog/rules/' + f
        if f.lower().endswith('.json') and os.path.isfile(os.path.join(rules, f)) and rel not in izvestnye:
            out.append(rel)
    tools = os.path.join(paket, 'backlog', 'tools')
    for d in sorted(os.listdir(tools)) if os.path.isdir(tools) else []:
        pref = 'backlog/tools/%s/' % d
        if d == '__pycache__' or not os.path.isdir(os.path.join(tools, d)) or any(x.startswith(pref) for x in izvestnye):
            continue
        for k, dd, ff in os.walk(os.path.join(tools, d)):
            for f in ff:
                rel = os.path.relpath(os.path.join(k, f), paket).replace(os.sep, '/')
                if rel not in out:
                    out.append(rel)
    return sorted(out)


def _launch():
    """launch.py пакета — тот же разбор команды Python, что у программ: что запишем, то они и примут."""
    import importlib.util
    spec = importlib.util.spec_from_file_location('co_cpo_launch', os.path.join(PAKET, 'backlog', 'tools', 'launch.py'))
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


def komanda_python(exe=None):
    """(строка для python.txt, '' или почему не годится). Запущено из pythonw — берём python рядом: у pythonw нет
    вывода, программы навыков молчали бы. Проверка — та же, что у программ при каждом запуске (проверка Кими 03.12:
    путь с & % ! ^ ставился, а потом каждая программа отказывала и звала переустановить — по кругу)."""
    exe = exe or sys.executable
    papka, imya = os.path.split(exe)
    if imya.lower().startswith('pythonw'):
        ryadom = os.path.join(papka, imya[:6] + imya[7:])
        if os.path.isfile(ryadom):
            exe = ryadom
    launch = _launch()
    stroka = launch.python_dlya_obolochki(exe)
    return stroka, launch.proverit_python(stroka)


def podstavit(tekst, python, papka_navyka):
    zam = {'{{python}}': python, '{{tools}}': os.path.join(PAKET, 'backlog', 'tools'),
           '{{portfolio}}': os.path.join(PAKET, 'portfolio', 'tools'), '{{glossary}}': os.path.join(PAKET, 'glossary'),
           '{{its}}': os.path.join(PAKET, 'intent-to-spec'), '{{modules}}': os.path.join(PAKET, 'modules'),
           '{{skill}}': papka_navyka,
           # рабочая папка — та, где лежит установщик: модель запускает программы отсюда, а не из пакета (экзамен 6.1
           # 07.12: «из рабочей папки» без пути модель читала как папку программы и заходила в пакет)
           '{{rab}}': RAB}
    for k, v in zam.items():
        tekst = tekst.replace(k, v.replace('\\', '/') if k != '{{python}}' else v)
    return tekst


def ubrat(p):
    """Удалить папку, файл или ссылку; ссылку — саму, не то, куда она ведёт."""
    if os.path.islink(p) or os.path.isfile(p):
        os.remove(p)
    elif os.path.isdir(p):
        shutil.rmtree(p)


def _odna(a, b):
    try:
        return os.path.samefile(a, b)
    except OSError:
        return os.path.normcase(os.path.realpath(a)) == os.path.normcase(os.path.realpath(b))


def hozyain(papka_navyka):
    """Рабочая папка живой установки, чью поставку конвейера зовёт установленный навык; ничей или установки нет — ''."""
    tekst = ''
    for k, dd, ff in os.walk(papka_navyka):
        for f in ff:
            if f.lower().endswith('.md'):
                try:
                    with open(os.path.join(k, f), encoding='utf-8', errors='replace') as g:
                        tekst += g.read().replace('\\', '/') + '\n'
                except OSError:
                    pass
    polnye = list(RX_POSTAVKA.finditer(tekst))
    for m in polnye:
        if os.path.isfile(os.path.join(m.group(1), m.group(2), 'tools', 'bz.py')):
            return m.group(1)
    if not polnye and RX_POSTAVKA_OTN.search(tekst):  # путь только от рабочей папки: навык конвейера, чей — не видно
        return NE_VIDNO
    return ''  # полные пути есть, но их установки нет — или путей нет совсем


def nash_sled(papka_navyka):
    """В навыке есть след конвейера (bz-conveyor-…, bz.py): прежний навык набора, а не свой навык человека с тем же
    именем — тот не трогаем (проверка Fable: свой interview-review человека удалялся молча)."""
    for k, dd, ff in os.walk(papka_navyka):
        for f in ff:
            try:
                with open(os.path.join(k, f), encoding='utf-8', errors='replace') as g:
                    if re.search(r'bz-conveyor-|bz\.py', g.read()):
                        return True
            except OSError:
                pass
    return False


def nash_6(papka_navyka):
    """Навык GM Copilot 6.x (прежняя установка набора): зовёт программы пакета gm-copilot/backlog/tools."""
    for k, dd, ff in os.walk(papka_navyka):
        for f in ff:
            try:
                with open(os.path.join(k, f), encoding='utf-8', errors='replace') as g:
                    if re.search(r'/gm-copilot/(?:backlog|portfolio|intent-to-spec)/', g.read().replace('\\', '/')):
                        return True
            except OSError:
                pass
    return False


NE_VIDNO = '?'
RX_POSTAVKA_OTN = re.compile(r'bz-conveyor-[\w.]+/tools/bz\.py')


def ostavit(papka_navyka, byla_staraya, rab=RAB, dvizhok_zdes=False):
    """Почему прежний навык в общей папке остаётся ('' — удаляем): он живой установки в другой папке; или он конвейера,
    а чей — не видно (путь от рабочей папки), и в этой папке не стояло GM Copilot 5.x — может, его зовёт GM Copilot до .32."""
    h = hozyain(papka_navyka)
    if h == NE_VIDNO:
        return '' if byla_staraya and not dvizhok_zdes else 'он конвейера, чей — не видно: его может звать другая установка'
    if h and not _odna(h, rab):
        return 'он установки в другой папке (%s), она жива' % os.path.normpath(h)
    if h and dvizhok_zdes:  # его зовёт движок, который остаётся в этой папке (проверка Кими, круг 4)
        return 'его зовёт движок конвейера, который остаётся в этой папке'
    return ''


def _modlib():
    """modlib.py пакета — устройство модов: посылки, отпечатки, куски входа (тот же модуль, что у программ)."""
    import importlib.util
    spec = importlib.util.spec_from_file_location('co_cpo_modlib', os.path.join(PAKET, 'backlog', 'tools', 'modlib.py'))
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


def versiya_yadra():
    try:
        with open(os.path.join(PAKET, 'VERSION'), encoding='utf-8') as f:
            return f.read().strip()
    except OSError:
        return ''


def navyki_yadra(paket=None):
    """Имена навыков ядра — из его отпечатков (skills/<навык>/…), а не из папки: распакованное поверх прежней версии
    оставляет в ней навыки, которых в этой версии нет."""
    paket = paket or PAKET
    mf = os.path.join(paket, 'CHECKSUMS.sha256')
    if not os.path.isfile(mf):  # исходники и тесты: отпечатков нет — навыки по папке
        papka = os.path.join(paket, 'skills')
        return sorted(x for x in os.listdir(papka) if os.path.isdir(os.path.join(papka, x)))
    with open(mf, encoding='utf-8') as f:
        return sorted({s.split('  ', 1)[1].split('/')[1] for s in f.read().splitlines()
                       if s.strip() and s.split('  ', 1)[1].startswith('skills/')})


def ubrat_starye_navyki_yadra(paket=None):
    """Папки gm-copilot/skills/<навык> прежней версии, которых нет в отпечатках этой: удалить. → [имена]."""
    paket = paket or PAKET
    yadra = set(navyki_yadra(paket))
    papka = os.path.join(paket, 'skills')
    out = []
    for imya in sorted(os.listdir(papka)) if os.path.isdir(papka) else []:
        if imya not in yadra and os.path.isdir(os.path.join(papka, imya)):
            shutil.rmtree(os.path.join(papka, imya))
            out.append(imya)
    return out


def istochniki_navykov():
    """[(навык, папка-источник, куски входа)]: навыки ядра — с кусками активного мода, затем навыки стоящих модов
    (только объявленные в их MOD.json)."""
    ml = _modlib()
    out = [(imya, os.path.join(PAKET, 'skills', imya), ml.kuski(PAKET, imya)) for imya in navyki_yadra()]
    yadra = {x[0] for x in out}
    for m in ml.mody(PAKET):
        for imya in m.get('навыки', []):
            papka = os.path.join(m['papka'], 'skills', imya)
            if imya not in yadra and os.path.isdir(papka):
                out.append((imya, papka, {}))
    return out


def mertvyy_nash(papka_navyka):
    """Навык этой установки, который зовёт программу gm-copilot/backlog/tools/<x>.py этой рабочей папки, а её нет: навык
    мода, которого больше нет (проверка Кими, круг 7: после удаления мода его навыки оставались и вели в никуда)."""
    def vid(s):  # пути сравниваются, как их сравнивает система: на Windows без учёта регистра
        s = s.replace('\\', '/')
        return s.lower() if os.name == 'nt' else s
    kuda = vid(os.path.abspath(PAKET)) + '/backlog/tools/'  # путь с пробелами тоже: ищем его целиком
    for k, dd, ff in os.walk(papka_navyka):
        for f in ff:
            try:
                with open(os.path.join(k, f), encoding='utf-8', errors='replace') as g:
                    t = vid(g.read())
            except OSError:
                continue
            for m in re.finditer(re.escape(kuda) + r'(\w+)\.py', t):
                if not os.path.isfile(os.path.join(PAKET, 'backlog', 'tools', m.group(1) + '.py')):
                    return True
    return False


def postavit_navyki(kuda, python, obshchaya=False, byla_staraya=False, dvizhok_zdes=False, istochniki=None,
                    snyat=()):
    """Навыки пакета — в папку навыков среды с путями этой машины; прежние того же набора удаляются. Остаются: навык без
    следа конвейера (свой навык человека), в общей папке (GigaCowork) — навык чужой установки (ostavit), в папке этой
    рабочей папки — навыки живого движка здесь (dvizhok_zdes: GM Copilot или 5.x с модами человека).
    → (навыки, [(оставленный, почему)])."""
    os.makedirs(kuda, exist_ok=True)
    istochniki = istochniki if istochniki is not None else istochniki_navykov()
    navyki = [x[0] for x in istochniki]
    ostavleny = []
    for imya in snyat:  # навыки мода, которых в его новой версии нет
        if imya not in navyki and os.path.isdir(os.path.join(kuda, imya)):
            ubrat(os.path.join(kuda, imya))
    for imya in sorted(os.listdir(kuda)):  # навыки снятого мода: зовут программы этой папки, которых уже нет
        p = os.path.join(kuda, imya)
        if imya not in navyki and os.path.isdir(p) and not os.path.islink(p) and mertvyy_nash(p):
            ubrat(p)
    for imya in PREZHNIE_NAVYKI:
        p = os.path.join(kuda, imya)
        if not os.path.lexists(p):
            continue
        papka = os.path.isdir(p) and not os.path.islink(p)
        if imya in navyki:  # имя прежней основы, которое теперь носит наш навык (hypothesis-check, product-intent)
            chuzhoy = papka and nash_sled(p) and ((not obshchaya and dvizhok_zdes) or
                                                  (obshchaya and ostavit(p, byla_staraya, dvizhok_zdes=dvizhok_zdes)))
            if chuzhoy:  # навык живого GM Copilot до 5.9.0.32: одно имя — ставим свой и говорим об этом
                ostavleny.append((imya, 'ЗАМЕНЁН навыком GM Copilot с тем же именем — GM Copilot обновите до 5.9.0.32: '
                                        'у него свои имена навыков'))
            elif papka and not nash_sled(p) and not nash_6(p):  # свой навык человека с тем же именем (проверка Fable)
                ostavleny.append((imya, 'ЗАМЕНЁН навыком GM Copilot с тем же именем — похоже, это был ваш навык: если он '
                                        'нужен, восстановите его под другим именем'))
            continue  # его место займёт наш — ниже
        if papka and not nash_sled(p):
            ostavleny.append((imya, 'в нём нет следа нашего набора — похоже, это ваш навык с тем же именем'))
            continue
        if not obshchaya and dvizhok_zdes:
            ostavleny.append((imya, 'его зовёт движок конвейера, который остаётся в этой папке'))
            continue
        pochemu = obshchaya and papka and ostavit(p, byla_staraya, dvizhok_zdes=dvizhok_zdes)
        if pochemu:
            ostavleny.append((imya, pochemu))
        else:
            ubrat(p)
    ml = _modlib()
    uzhe = {x[0] for x in ostavleny}
    for imya, iz, kuski in istochniki:  # папка, файл или ссылка с именем нашего навыка — на её место наш
        p = os.path.join(kuda, imya)
        if imya not in uzhe and os.path.isdir(p) and not os.path.islink(p) and not nash_sled(p) and not nash_6(p):
            ostavleny.append((imya, 'ЗАМЕНЁН навыком GM Copilot с тем же именем — похоже, это был ваш навык: если он '
                                    'нужен, восстановите его под другим именем'))
        ubrat(os.path.join(kuda, imya))
        v = os.path.join(kuda, imya)
        os.makedirs(v)
        for f in sorted(os.listdir(iz)):
            if not f.endswith('.md'):
                continue
            with open(os.path.join(iz, f), encoding='utf-8') as g:
                t = podstavit(ml.otrisovat(g.read(), kuski), python, v)  # куски мода — тоже с путями машины
            with open(os.path.join(v, f), 'w', encoding='utf-8', newline='\n') as g:
                g.write(t)
    return navyki, ostavleny


# моды, которые ставил сам GM Copilot 5.x: поставка 5.9 с примерами и «Ходом работы», бэклог, постановка, словарь
MODY_5 = {'co-cfo', 'co-cfo-2', 'co-pilot', 'fin-bro', 'intent-to-spec', 'liniya', 'portfel', 'regular-management', 'slovar', 'пример-mcp-база', 'пример-разбор-интервью', 'пример-шаблон-интента'}


def mody_cheloveka(postavka):
    """Моды поставки конвейера, которых GM Copilot 5.x не ставил (свои моды человека, моды коллег), — и снятые."""
    mody = os.path.join(postavka, 'моды')
    chuzhie = [m for m in os.listdir(mody) if os.path.isdir(os.path.join(mody, m)) and m not in MODY_5
               and m != '_снятые'] if os.path.isdir(mody) else []
    snyatye = os.path.join(mody, '_снятые')
    if os.path.isdir(snyatye):
        chuzhie += ['_снятые/' + m for m in os.listdir(snyatye) if not any(m.startswith(z) for z in MODY_5)]
    return sorted(chuzhie)


def staraya_postavka(rab=RAB):
    """(удалить, оставлено) — поставка GM Copilot 5.x в этой папке: bz-conveyor-* с модом бэклога или «Хода работы», без мода
    GM Copilot и без модов человека, её установщик и отложенный вход основы. Поставку GM Copilot (мод co-pilot) не
    трогаем — у неё свой хозяин; поставку с модами человека — тоже: удалить её — потерять его моды (проверка Fable)."""
    out, ostavleno = [], []
    for p in sorted(os.listdir(rab)):
        d = os.path.join(rab, p)
        if p.startswith('bz-conveyor-') and os.path.isdir(d) and not os.path.islink(d):
            mody = os.path.join(d, 'моды')
            if os.path.isdir(os.path.join(mody, 'co-pilot')):  # поставка GM Copilot 5.9
                svoi = mody_cheloveka(d)
                if svoi:
                    ostavleno.append((p, svoi))
                else:
                    out.append(d)
    if out and not ostavleno:
        u = os.path.join(rab, 'ustanovit.py')
        if os.path.isfile(u):
            with open(u, encoding='utf-8', errors='replace') as f:
                if 'GM Co' in f.read():  # установщик GM Copilot 5.9
                    out.append(u)
        v = os.path.join(rab, '.gigacode', 'vhod-co-cpo')
        if os.path.isdir(v):
            out.append(v)
    return out, ostavleno


METKA_5 = os.path.join('.gigacode', '.gm-copilot-5-ubiraetsya')  # 5.x была здесь: помнит и после оборванной установки


def main(argv):
    if sys.version_info < (3, 10):
        skazat('Нужен Python 3.10 или новее, а установку запустил %s. Запустите её другим Python.' % sys.version.split()[0])
        return 1
    if not os.path.isdir(os.path.join(PAKET, 'skills')):
        skazat('Рядом с этим файлом нет папки gm-copilot: распакуйте архив целиком в рабочую папку и запустите снова.')
        return 1
    dlinnyy = put_slishkom_dlinnyy()
    if dlinnyy:
        skazat(dlinnyy)
        return 1
    skazat('Поставить навыки GM Copilot в эту папку? Они встанут в .gigacode/skills (и в GigaCowork, если он есть), в них\n'
           '   впишутся пути этой машины. Прежние версии набора в этой папке удалятся: навыки, код, поставка GM Copilot 5.x.\n'
           '   Ваши данные (.backlog, .portfel, .bz, база знаний) остаются. Вернуть прежнюю — поставить её архив.')
    try:
        otvet = 'да' if '--da' in argv else input('   Ответьте «да» или «нет»: ').strip().lower()
    except EOFError:  # запущен без ввода (из агента, из файла) — спросить некого
        skazat('   Ответить на вопрос здесь нельзя: запустите установку в Терминале сами — команда в «Первых шагах».')
        return 1
    if otvet not in ('да', 'yes', 'y', 'д'):
        skazat('   Не ставлю и ничего не меняю. Запустите установку снова, когда решите.')
        return 1
    plohie = rashozhdeniya()
    if plohie:
        skazat('Сверка кода не прошла — архив повреждён или правлен (%s). Распакуйте архив заново.'
               % ', '.join('%s — %s' % p for p in plohie[:5]))
        return 1
    skazat('1. Код пакета сверен с отпечатками')
    python, ne_tak = komanda_python()
    if ne_tak:
        skazat('Этим Python навыки звать не смогут (%s): в пути к нему знаки & %% ! ^ $ или это не python. Поставьте Python\n'
               '   в папку без этих знаков или запустите установку другим Python. Сейчас ничего не изменено.' % ne_tak)
        return 1
    with open(os.path.join(PAKET, 'python.txt'), 'w', encoding='utf-8', newline='\n') as f:
        f.write(python + '\n')
    skazat('2. Команда Python для навыков: %s' % python)

    ml = _modlib()
    try:
        snyat = ubrat_starye_navyki_yadra()  # навыки, которые прежняя версия ставила в ядре (навыки мода до 6.0.0.5)
    except OSError as e:
        skazat('Прежние навыки набора убрать не получилось (%s): закройте ГигаКод и GigaCowork и запустите установку '
               'снова.' % e)
        return 1
    postavleny = []
    bylo = ml.aktivnyy(PAKET)
    posylki, ne_posylki = ml.posylki(RAB)
    try:
        stoyat = [m['имя'] for m in ml.mody(PAKET)]
    except ml.ModError:
        stoyat = []
    for x in ne_posylki:
        if x.lower().endswith('.zip'):
            if any(x.lower().startswith((ml.POSYLKA + s).lower()) for s in stoyat):
                continue  # архив стоящего мода (свой мод — архив для коллег), распаковывать незачем
            skazat('   Рядом лежит архив мода %s, но он не распакован — распакуйте его в эту папку и запустите '
                   'установку снова.' % x)
        else:
            skazat('   Папка %s похожа на мод, но в ней нет MOD.json — распакуйте архив мода прямо в эту папку, рядом '
                   'с install.py.' % x)
    for posylka in posylki:
        imya_p = os.path.basename(posylka)
        try:
            reg = os.path.join(ml.mods_dir(PAKET), imya_p[len(ml.POSYLKA):], 'MOD.json')
            try:
                with open(reg, encoding='utf-8') as f:
                    prezhniy = json.load(f)
            except (OSError, ValueError):
                prezhniy = None
            m, udaleny = ml.postavit_posylku(posylka, PAKET, versiya_yadra())
        except (ml.ModError, OSError, ValueError) as e:
            dlinno = len(os.path.abspath(posylka)) > 140  # «Извлечь всё» вкладывает посылку ещё на уровень
            skazat('Мод из папки %s не поставлен: %s. Остальное ставлю дальше; прежняя версия этого мода, если '
                   'стояла, остаётся.%s' % (imya_p, e, ' Путь к посылке длинный — Windows мог распаковать её не '
                                                       'целиком: распакуйте архив мода прямо в эту папку, без '
                                                       'вложенной папки.' if dlinno else ''))
            continue
        if isinstance(prezhniy, dict) and isinstance(prezhniy.get('навыки'), list):
            snyat += [x for x in prezhniy['навыки'] if x not in m.get('навыки', [])]
        postavleny.append(m)
    novyy = next((m['профиль'] for m in reversed(postavleny) if m.get('профиль')), None)
    bitye = ml.problemy(PAKET, profil=False)  # до включения профиля: битый мод не включается (проверка Кими, круг 7)
    if bitye:
        skazat('Мод подразделения повреждён (%s). Распакуйте архив этого мода заново рядом с install.py и запустите '
               'установку снова (архив своего мода лежит в рабочей папке: gm-copilot-mod-<имя>-<дата>.zip); мод больше не '
               'нужен — удалите его папку в gm-copilot/mods и запустите установку. Сейчас навыки и настройка не менялись.'
               % '; '.join(bitye[:3]))
        return 1
    try:
        profil = ml.vybrat_profil(PAKET, novyy)  # поставленный сейчас мод и включается (проверка Fable)
    except (ml.ModError, OSError) as e:
        skazat('Мод в пакете не читается (%s). Распакуйте архив этого мода заново рядом с install.py и запустите '
               'установку снова; мод больше не нужен — удалите его папку в gm-copilot/mods и запустите установку.' % e)
        return 1
    bitye = ml.problemy(PAKET)
    if bitye:
        skazat('Мод подразделения повреждён (%s). Распакуйте архив этого мода заново рядом с install.py и запустите '
               'установку снова (архив своего мода лежит в рабочей папке: gm-copilot-mod-<имя>-<дата>.zip); мод больше не '
               'нужен — удалите его папку в gm-copilot/mods и запустите установку. Сейчас навыки не менялись.'
               % '; '.join(bitye[:3]))
        return 1
    for m in postavleny:
        skazat('   Мод %s %s поставлен: навыки — %s' % (m.get('название') or m['имя'], m.get('версия', ''),
                                                       ', '.join(m.get('навыки', [])) or 'нет'))
    if profil:
        skazat('   Настройка подразделения: %s%s' % ((ml.mod_profilya(PAKET, profil) or {}).get('название', profil),
                                                    ' (была — %s)' % bylo if bylo and bylo.casefold() !=
                                                    profil.casefold() else ''))
    else:
        pass  # GM: настройки под подразделение нет

    g = os.path.join(RAB, '.gigacode')
    try:
        lishnie = lishniy_kod()
        for rel in lishnie:  # код прежней версии, которого нет в этой: программы его не примут
            os.remove(os.path.join(PAKET, *rel.split('/')))
        tools = os.path.join(PAKET, 'backlog', 'tools')
        for k, dd, ff in sorted(os.walk(tools), key=lambda x: -len(x[0])):  # опустевшие папки прежней версии
            if k != tools and not os.listdir(k):
                os.rmdir(k)
        for papka in sorted(glob.glob(os.path.join(PAKET, 'modules', '*', 'тесты'))):  # тесты прежней версии
            lishnie += [os.path.relpath(os.path.join(k, f), PAKET).replace(os.sep, '/')
                        for k, _, ff in os.walk(papka) for f in ff]
            shutil.rmtree(papka)
        staroe, ostavlena = staraya_postavka()
        metka = os.path.join(RAB, METKA_5)
        byla_staraya = bool(staroe) or os.path.isfile(metka)  # оборвалась прежде — поставки уже нет, метка помнит
        if staroe:
            os.makedirs(g, exist_ok=True)
            open(metka, 'w').close()
        for p in staroe:
            ubrat(p)
        # движок конвейера остаётся в этой папке (GM Copilot или 5.x с модами человека) — его навыки и агенты не наши
        dvizhok_zdes = bool(glob.glob(os.path.join(RAB, 'bz-conveyor-*', 'tools', 'bz.py')))
        navyki, ostavleny_zdes = postavit_navyki(os.path.join(g, 'skills'), python, dvizhok_zdes=dvizhok_zdes,
                                                 snyat=snyat)
        for a in PREZHNIE_AGENTY if not dvizhok_zdes else ():  # агенты основы: им больше некого обслуживать
            p = os.path.join(g, 'agents', a + '.md')
            if os.path.isfile(p):
                os.remove(p)
    except OSError as e:
        skazat('Навыки поставить не получилось (%s): папку держит другая программа или нет прав. Закройте ГигаКод\n'
               '   и GigaCowork и запустите установку снова.' % e)
        return 1
    if lishnie:
        skazat('   Код прежней версии, которого нет в этой, удалён: %d файлов' % len(lishnie))
    if staroe:
        skazat('   Прежняя версия GM Copilot в этой папке удалена: %s' % ', '.join(os.path.basename(p) for p in staroe))
    for papka, svoi in ostavlena:
        skazat('   Прежнюю версию GM Copilot (%s) не удаляю: в ней ваши моды — %s. Перенесите их и удалите папку сами.'
               % (papka, ', '.join(svoi)))
    for imya, pochemu in ostavleny_zdes:
        skazat('   Навык %s в .gigacode %s.' % (imya, pochemu if pochemu.startswith('ЗАМЕНЁН') else 'оставлен: ' + pochemu))
    ostalos = [n for n in navyki for f in os.listdir(os.path.join(g, 'skills', n))  # все файлы навыка, не только SKILL.md
               if re.search(r'\{\{\w+\}\}', open(os.path.join(g, 'skills', n, f), encoding='utf-8').read())]
    if ostalos:
        skazat('   В навыках остались неподставленные пути: %s' % ', '.join(ostalos))
        return 1
    skazat('3. Навыки — в %s: %d — %s' % (os.path.join('.gigacode', 'skills'), len(navyki), ', '.join(navyki)))
    if os.path.isdir(COWORK):
        try:
            _, ostavleny = postavit_navyki(os.path.join(COWORK, 'skills'), python, obshchaya=True,
                                           byla_staraya=byla_staraya, dvizhok_zdes=dvizhok_zdes, snyat=snyat)
        except OSError as e:
            skazat('Навыки GigaCowork поставить не получилось (%s): закройте GigaCowork и запустите установку снова.' % e)
            return 1
        skazat('4. GigaCowork: навыки в %s. Перезапустите GigaCowork и откройте в нём эту папку: %s'
               % (os.path.join(COWORK, 'skills'), RAB))
        for imya, pochemu in ostavleny:
            skazat('   Навык %s %s.' % (imya, pochemu if pochemu.startswith('ЗАМЕНЁН') else 'оставлен: ' + pochemu))
    else:
        skazat('4. GigaCowork на этой машине не найден — ставим только для ГигаКода.')
    try:  # установка дошла до конца — помнить, что здесь был 5.x, больше незачем
        os.remove(os.path.join(RAB, METKA_5))
    except OSError:
        pass
    skazat('\nДальше: откройте эту папку в ГигаКоде или GigaCowork и напишите в чате «старт».')
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
