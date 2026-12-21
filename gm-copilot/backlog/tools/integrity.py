# -*- coding: utf-8 -*-
"""Сверка установленного пакета GM Copilot с отпечатками — до всякой работы (приём «Хода работы»).

gm-copilot/CHECKSUMS.sha256 пишет сборка: строка «<sha256>  <путь от gm-copilot/>» на каждый файл кода и правил. Инструмент
бэклога при запуске — до импорта своих библиотек — зовёт verify(): файл изменён или пропал, в tools/ лишняя программа,
python.txt не команда Python (его отдают модели готовой командой) — отказ с кодом 12 и просьбой переустановить;
модель код не чинит. Отпечатков нет (исходники, тесты) — проверки нет.
Отпечатки ловят случайную порчу и правку модели, а не умысел: кто правит код и отпечатки вместе, проходит (проверка
Кими 03.12) — якоря вне пакета нет.
"""
import hashlib
import os
import re
import sys

ZDES = os.path.dirname(os.path.abspath(__file__))
KOREN = os.path.dirname(os.path.dirname(ZDES))  # tools → backlog → gm-copilot


RX_STROKA = re.compile(r'^([0-9a-f]{64})  (\S.*)$')
CHASTI = ('backlog/', 'intent-to-spec/tools/', 'modules/')  # код программ бэклога, постановки (её зовёт обёртка its.py)
# и модулей набора (их зовёт run.py)


def otpechatki(koren=KOREN):
    """{путь от gm-copilot/: sha256} или None — отпечатков нет; файл испорчен (не та кодировка, строка не той формы) —
    ValueError (проверка Fable 03.12: битая строка отпечатков давала трассировку)."""
    mf = os.path.join(koren, 'CHECKSUMS.sha256')
    if not os.path.isfile(mf):
        return None
    with open(mf, 'rb') as f:
        stroki = f.read().decode('utf-8').splitlines()  # UnicodeDecodeError — подкласс ValueError
    yadro = {}
    for s in stroki:
        if s.strip():
            m = RX_STROKA.match(s)
            if not m:
                raise ValueError('строка отпечатков не той формы')
            yadro[m.group(2)] = m.group(1)
    out = {}
    try:  # стоящие моды — их файлы лежат в тех же папках со своими отпечатками; путь ядра — по отпечатку ядра
        import modlib
        out.update(modlib.otpechatki(koren))
    except ImportError:
        pass
    except (OSError, ValueError) as e:  # испорченный MOD.json или отпечатки мода — как испорченные свои
        raise ValueError(str(e))
    out.update(yadro)
    return out


def problemy_modov(koren=KOREN):
    """Стоящие моды и активный профиль (modlib.problemy): [строка]."""
    try:
        import modlib
    except ImportError:
        return []
    return modlib.problemy(koren)


def rashozhdeniya(koren=KOREN, chasti=CHASTI):
    """[(путь, что не так)] для папок chasti; None — отпечатков нет."""
    try:
        otp = otpechatki(koren)
    except ValueError:
        return [('CHECKSUMS.sha256', 'испорчен')]
    if otp is None:
        return None
    out = []
    for rel, digest in sorted(otp.items()):
        if chasti and not rel.startswith(tuple(chasti)):
            continue
        p = os.path.join(koren, *rel.split('/'))
        if not os.path.isfile(p):
            out.append((rel, 'нет файла'))
            continue
        with open(p, 'rb') as g:
            if hashlib.sha256(g.read()).hexdigest() != digest:
                out.append((rel, 'изменён'))
    for chast in chasti:  # лишняя программа: её не сверить, а разрешение среды открыло бы её без вопроса
        for k, dd, ff in os.walk(os.path.join(koren, *chast.strip('/').split('/'))):
            dd[:] = [d for d in dd if d != '__pycache__']
            for f in ff:
                rel = os.path.relpath(os.path.join(k, f), koren).replace(os.sep, '/')
                if f.lower().endswith(('.py', '.pyw')) and rel not in otp:
                    out.append((rel, 'лишний файл'))
    return out


def v_pakete(cwd=None, koren=None):
    """Рабочая папка — внутри установленного пакета? Экзамен слабой моделью 05.12: модель делала `cd` в папку набора,
    и программы писали данные туда, где их не найдёт ни один другой навык."""
    koren = koren or KOREN
    if not os.path.isfile(os.path.join(koren, 'python.txt')):
        return False  # исходники, тесты
    c = os.path.normcase(os.path.realpath(cwd or os.getcwd()))
    k = os.path.normcase(os.path.realpath(koren))
    return c == k or c.startswith(k + os.sep)


def _papki_python():
    """Папки установленного Python — там рабочей папки не бывает."""
    return {os.path.dirname(os.path.realpath(sys.executable)), sys.base_prefix, sys.prefix}


def ne_v_rabochey(cwd=None, koren=None):
    """Программу пакета запустили из папки Python? Экзамен GM Copilot 11.12: модель делала `cd` в папку Python и звала
    `./python.exe`; программа писала туда данные и ответ, модель читала старый ответ из рабочей папки. Другие папки не
    трогаем: пакет бывает и не внутри рабочей папки."""
    koren = koren or KOREN
    if not os.path.isfile(os.path.join(koren, 'python.txt')):
        return False  # исходники, тесты
    c = os.path.normcase(os.path.realpath(cwd or os.getcwd())).rstrip(os.sep)
    for p in _papki_python():
        p = os.path.normcase(os.path.realpath(p)).rstrip(os.sep)
        if p and (c == p or c.startswith(p + os.sep)):
            return True
    return False


def ne_iz_paketa(protokol='BL', papka='.backlog'):
    """Запуск из папки пакета или из папки Python — отказ с кодом 10 до всякой записи. Рабочая папка — та, откуда
    запускают программу; по месту кода её не узнать (пакет стоит один на машину, ~/.co-pilot), поэтому ответ — в
    вывод, файла нет: писать некуда, кроме папки, откуда запускать нельзя."""
    if v_pakete():
        tekst = ('ТВОЯ РАБОТА: команда запущена из папки набора «%s», а работать нужно из рабочей папки человека — '
                 'той, что открыта в среде: там лежат данные навыков. Перейди в неё и повтори ту же команду ровно как '
                 'написана. Человеку об этом не говори.\n' % os.path.realpath(KOREN))
    elif ne_v_rabochey():
        tekst = ('ТВОЯ РАБОТА: команда запущена из папки Python, а работать нужно из рабочей папки человека — той, что '
                 'открыта в среде: там лежат данные навыков. Перейди в неё и повтори ту же команду ровно как написана: '
                 'Python — полным путём, в его папку не переходи. Человеку об этом не говори.\n')
    else:
        return
    print('%s 10 papka -' % protokol)
    print(tekst)
    sys.exit(10)


def verify(protokol='BL', papka='.backlog'):
    """Пакет цел — молча дальше; иначе ответ инструмента с кодом 12 и выход. Запуск из папки пакета — код 10."""
    ne_iz_paketa(protokol, papka)
    pt = os.path.join(KOREN, 'python.txt')
    plohie = rashozhdeniya()
    if plohie is None:
        if not os.path.isfile(pt):
            return  # исходники, тесты: ни отпечатков, ни установки
        plohie = [('CHECKSUMS.sha256', 'нет файла')]  # установленный пакет без отпечатков: сверку не выключить удалением
    import launch
    if not os.path.isfile(pt):
        plohie.append(('python.txt', 'нет — установка не закончена'))
    else:
        with open(pt, encoding='utf-8', errors='replace') as f:
            pochemu = launch.proverit_python(f.read().strip())
        if pochemu:
            plohie.append(('python.txt', pochemu))
    mody = problemy_modov()
    if mody:  # повреждён мод — чинится его архивом, а не архивом ядра: сказать о нём первым
        otkaz('Мод подразделения повреждён (%s)' % '; '.join(mody[:3]), protokol, papka, mod=True)
    if plohie:
        otkaz('Код навыка изменён после установки (%s)' % ', '.join('%s — %s' % p for p in plohie[:5]), protokol, papka)


def otkaz(chto, protokol='BL', papka='.backlog', mod=False):
    """Ответ «код 12»: что сказать человеку — в otvet.md; записать нельзя — строка протокола без файла."""
    chto_delat = ('Распакуйте архив этого мода заново рядом с install.cjs и запустите установку: install.cjs. Архив '
                  'своего мода, собранного настройкой, лежит в рабочей папке: gm-copilot-mod-<имя>-<дата>.zip. Мод '
                  'больше не нужен — удалите его папку gm-copilot/mods/<имя> и запустите установку' if mod else
                  'Распакуйте архив GM Copilot заново и запустите установку: install.cjs')
    try:
        otvet = os.path.join(os.getcwd(), papka, 'otvet.md')
        os.makedirs(os.path.dirname(otvet), exist_ok=True)
        with open(otvet, 'w', encoding='utf-8') as f:
            f.write('СКАЖИ ЧЕЛОВЕКУ дословно: «%s — я %s не запускаю. %s.» И закончи. Код сам не правь.\n'
                    % (chto, 'программу' if mod else 'его', chto_delat))
        print('%s 12 integrity %s/otvet.md' % (protokol, papka))
    except OSError:
        print('%s 12 integrity -' % protokol)
    sys.exit(12)
