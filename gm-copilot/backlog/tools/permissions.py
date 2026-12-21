# -*- coding: utf-8 -*-
"""Разрешить навыкам бэклога запускать свои команды без вопроса — или снять разрешение.

    python3 tools/permissions.py          — разрешить
    python3 tools/permissions.py snyat    — снять

Среда агента (GigaCowork, GigaCode) спрашивает подтверждение на каждую команду, а навык делает их десятки.
Пишет узкие правила только для своих программ, не общий YOLO:
  GigaCowork — ~/.wsc/config/opencode.json, permission.bash["<префикс>"] и ["<префикс> *"] = "allow";
  GigaCode   — ~/.gigacode/settings.json, permissions.allow += "Bash(<префикс>)", "Bash(<префикс> *)".
Префикс — ровно та строка, которой навык зовёт программу. В установленном пакете GM Copilot — команда Python из
gm-copilot/python.txt и полный путь к входной программе, только из отпечатков пакета (launch.VHODY и «Ход работы»):
подложенный в tools/ файл разрешения не получит. Правило без «*» — для вызова без аргументов (проверка готовности).
GigaCowork, который не пускает Python по имени, зовёт те же программы через Node-обёртку py.cjs пакета
(launch.OBERTKA): ему — ещё и правила «<обёртка> "<полный путь к входной программе>"», ровно для тех же программ
и только если py.cjs есть в отпечатках. Пути в правилах — только полные, к пакету этой установки (~/.co-pilot/gm-copilot
или <рабочая папка>/gm-copilot при установке --v-papku): правила лежат в настройках пользователя и действуют во всех папках,
и правило с путём от рабочей папки открыло бы без вопроса подложенный в любую папку gm-copilot/… (ревью 11.12). Общих
правил на обёртку («<обёртка> *») нет: она запустила бы любой файл .py.
Правило набора с путём от рабочей папки (так писали установки до глобальной) уходит всегда — и при разрешении, и при
снятии, и при установке (pochistit). При установке уходит и правило GM Copilot 5.x с путём от рабочей папки; полное правило
5.x к поставке, которая ещё стоит на диске, остаётся.
Правила набора GM Copilot, которых нет в нынешнем наборе, уходят и при разрешении, и при снятии: старые программы этой
установки (после обновления) и правила установок, которых больше нет на диске (папку перенесли или удалили). Снять —
ещё и все правила этой установки. Правила другой живой установки GM Copilot на той же машине не трогаются (проверка Кими
03.12: снятие в одной папке снимало их у всех установок, а обновление оставляло правила первой версии).
Переходный период (часть навыков на Node, их правила пишет permissions.cjs): правило программы на JS («… x.cjs») этой
программе не своё — не разбирается и не снимается ни при разрешении, ни при снятии. permissions.cjs держит то же
правило с другой стороны: правило Python этой установки снимает при разрешении, только если x.py в пакете заменила
x.cjs; правила этой программы для программ без .cjs оставляет.
Вне пакета (исходники) правил не пишет: путь в них был бы от рабочей папки; снятие убирает правила прежней формы
«python3|python|py tools/<программа>.py». Перед правкой кладёт рядом копию
.razreshit-<время>.bak. Чужие правила не трогает. Профиля среды нет — пропускает. После правки среду нужно
перезапустить.
Ответ — строка `BL <код> <слово> .backlog/otvet.md`.
"""
import datetime
import glob
import json
import os
import re
import shutil
import sys
try:  # установленный пакет: как звать инструмент и сверка кода с отпечатками (gm-copilot/python.txt, CHECKSUMS)
    import launch
    import integrity
    if not all(callable(getattr(m, f, None)) for m, f in ((integrity, 'verify'), (integrity, 'otkaz'),
                                                         (launch, 'command'), (launch, 'proverit_python'))):
        raise ImportError('модуль проверки неполный')  # пустой или обрезанный файл импортируется без ошибки
except Exception as _sboy:  # исходники мода без ядра рядом — или в пакете модуль проверки пропал или испорчен
    launch = integrity = None
    if os.path.isfile(os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))),
                                   'CHECKSUMS.sha256')):  # пакет без целого модуля проверки: работать нельзя
        try:
            os.makedirs('.backlog', exist_ok=True)
            with open(os.path.join('.backlog', 'otvet.md'), 'w', encoding='utf-8') as _f:
                _f.write('СКАЖИ ЧЕЛОВЕКУ дословно: «Модуль проверки пакета GM Copilot пропал или испорчен — программу не '
                         'запускаю. Распакуйте архив GM Copilot заново и запустите установку: install.cjs.» И закончи.\n')
            print('BL 12 integrity .backlog/otvet.md')
        except OSError:
            print('BL 12 integrity -')
        sys.exit(12)
    if not isinstance(_sboy, ImportError):  # исходники: поломку не прятать
        raise
if integrity and __name__ == '__main__' and sys.argv[1:2] != ['snyat']:  # снять можно и с повреждённого пакета
    try:
        integrity.verify()  # до импорта своих библиотек: пропавший или правленый модуль — отказ, а не трассировка
    except Exception as _sboy:  # сама сверка упала (испорченный модуль проверки) — тоже отказ
        integrity.otkaz('Сверка кода не прошла (%s)' % type(_sboy).__name__)

ZDES = os.path.dirname(os.path.abspath(__file__))
RAB = os.getcwd()
OTVET = os.path.join(RAB, '.backlog', 'otvet.md')
ZVEZDA = ' ' + chr(42)


def programmy():
    return sorted(os.path.basename(p)[:-3] for p in glob.glob(os.path.join(ZDES, '*.py'))
                  if os.path.basename(p) not in ('permissions.py', 'launch.py', 'integrity.py', 'modlib.py'))


# Правило набора — ровно та форма, что пишет эта программа: «<python.txt> "<…>/gm-copilot/<часть>/tools/<программа>.py"»,
# голое или с « *», у GigaCode — в Bash(…). Чужое правило, где путь пакета лишь встречается (git -C, rg, свой скрипт
# в похожей папке), не наше (проверка Fable 03.12: снятие и разрешение удаляли такие правила человека).
# Через обёртку: «ELECTRON_RUN_AS_NODE=1 "$GIGATOOL_NODE" "[<…>/]gm-copilot/backlog/tools/py.cjs" "<…программа>.py"».
# Пакет — в любой папке, имя его папки — gm-copilot: глобальный (~/.co-pilot/gm-copilot) и в рабочей папке (--v-papku). Путь
# программы и обёртки — полный или от рабочей папки («gm-copilot/…»: так писали установки до глобальной, такое правило
# уходит всегда). Группы: 1 — папка пакета из пути программы, 2 — папка пакета из пути обёртки (если она есть).
RX_PRAVILO = re.compile(r'^(?:ELECTRON_RUN_AS_NODE=1 "\$GIGATOOL_NODE" "((?:[^"]+/)?gm-copilot)/backlog/tools/py\.cjs"|'
                        r'call "[^"]+"|"[^"]+"|[^\s"]+) "((?:[^"]+/)?gm-copilot)/(?:backlog|portfolio|intent-to-spec)/tools/'
                        r'[^"/]+\.py"(?: \*)?$')


def prefiksy(obertka=False):
    """Префиксы правил; obertka — ещё и те же программы через Node-обёртку py.cjs (для GigaCowork)."""
    py = launch and launch.python(__file__)
    if py:  # установленный пакет GM Copilot: навыки зовут программы полным путём той командой Python, что записал установщик
        try:
            otp = integrity.otpechatki(launch.koren(__file__)) or {}
        except ValueError:  # отпечатки испорчены: разрешать нечего, снять — по форме правил
            otp = {}
        celi = [os.path.join(ZDES, t + '.py') for t in launch.vhody(__file__) if 'backlog/tools/%s.py' % t in otp]
        if 'portfolio/tools/portfolio.py' in otp:  # «Ход работы» — соседняя папка пакета со своей сверкой
            celi.append(os.path.join(launch.koren(__file__), 'portfolio', 'tools', 'portfolio.py'))
        pary = [(py, celi)]  # только полные пути: так их пишет в навыки установка (install.podstavit)
        if obertka and 'backlog/tools/py.cjs' in otp and callable(getattr(launch, 'obertka', None)):
            pary.append((launch.obertka(ZDES), celi))  # навыки среды и следующая команда программ — полным путём
        return ['%s "%s"' % (n, c.replace('\\', '/')) for n, cc in pary for c in cc]
    return ['%s tools/%s.py' % (py, t) for t in programmy() for py in ('python3', 'python', 'py')]


def v_pakete():
    return bool(launch and launch.python(__file__))


def _razobrat(stroka):
    if not isinstance(stroka, str):
        return None
    if stroka.startswith('Bash(') and stroka.endswith(')'):
        stroka = stroka[5:-1]
    return RX_PRAVILO.match(stroka.replace('\\', '/'))


def koren_pravila(stroka):
    """Папка gm-copilot/ установки, чью программу открывает правило; не правило набора GM Copilot — ''."""
    m = _razobrat(stroka)
    return m.group(2) if m else ''


def otnositelnoe(stroka):
    """Правило набора, где путь программы или обёртки — от рабочей папки: оно открывает gm-copilot/… любой папки."""
    m = _razobrat(stroka)
    return bool(m) and any(g is not None and not os.path.isabs(g) for g in m.groups())


def _odno(a, b):
    """Одна папка под разными написаниями: регистр, ссылка, подставленный диск, короткое имя."""
    try:
        return os.path.samefile(a, b)
    except OSError:
        return os.path.normcase(os.path.realpath(a)) == os.path.normcase(os.path.realpath(b))


def _ischezla(k):
    """Установки нет на диске; диск или сетевая папка недоступны — не знаем, правило не трогаем."""
    if os.path.isfile(os.path.join(k, 'CHECKSUMS.sha256')):
        return False
    disk = os.path.splitdrive(k)[0]
    return not disk or os.path.isdir(disk + os.sep)


# Правило GM Copilot 5.x — ровно та форма, что писала его программа разрешений: «"<python>" "<путь>" *» или «<python> <путь> *»,
# путь — к bz.py поставки конвейера или к pf.py «Хода работы», полный или от рабочей папки. Прежние версии не храним:
# такое правило уходит, кроме правила живой установки в другой папке — у неё свой хозяин.
# первым — Python (в кавычках, без кавычек, без кавычек с пробелами в пути — 5.x писала и так); «cat …/bz.py» не наше
_PY = r'(?:python[\d.]*|py)(?:\.exe)?'
RX_PRAVILO_5 = re.compile(r'^(?:"(?:[^"]*/)?' + _PY + r'"|(?:[^\s"]*/)?' + _PY + r'|[^"]*/' + _PY + r') '
                          r'"?(?:(.*)/)?(bz-conveyor-[\w.]+)/(?:tools/bz\.py|моды/portfel/код/tools/pf\.py)"?(?: \*)?$',
                          re.I)


def prezhnee_pravilo(stroka):
    """Правило GM Copilot 5.x, которое уходит: его движка нет на диске. От рабочей папки — пока в этой папке нет живого
    движка (GM Copilot или 5.x с модами человека остались здесь — правило их, проверка Fable)."""
    if not isinstance(stroka, str):
        return False
    if stroka.startswith('Bash(') and stroka.endswith(')'):
        stroka = stroka[5:-1]
    m = RX_PRAVILO_5.match(stroka.replace('\\', '/'))
    if not m:
        return False
    papka = m.group(1)
    if not papka or not os.path.isabs(papka):
        return not glob.glob(os.path.join(RAB, 'bz-conveyor-*', 'tools', 'bz.py'))
    if os.path.isfile(os.path.join(papka, m.group(2), 'tools', 'bz.py')):
        return False
    disk = os.path.splitdrive(papka)[0]
    return not disk or os.path.isdir(disk + os.sep)


def snimaetsya(stroka, svoi, snyat):
    """Правило набора GM Copilot, которое уходит: путь в нём от рабочей папки; его установки нет на диске; или это правило
    этой установки — при снятии любое, при разрешении то, чего нет в нынешнем наборе svoi. Правила другой живой
    установки (полные пути) остаются. Правило GM Copilot 5.x уходит, если оно не живой установки в другой папке."""
    if not v_pakete():
        return False
    k = koren_pravila(stroka)
    if not k:
        return prezhnee_pravilo(stroka)
    if otnositelnoe(stroka):  # путь от рабочей папки: открывает подложенный gm-copilot/… любой папки — уходит всегда
        return True
    if _odno(k, launch.koren(__file__)):
        return snyat or stroka not in svoi
    return _ischezla(k)


def _prochitat(put):
    with open(put, encoding='utf-8-sig') as f:  # BOM от Блокнота — не повод отказаться
        d = json.load(f)
    if not isinstance(d, dict):
        raise ValueError('настройки не словарь JSON — не трогаю')
    return d


def _kopiya(put):
    k = '%s.razreshit-%s.bak' % (put, datetime.datetime.now().strftime('%Y%m%d-%H%M%S'))
    shutil.copy(put, k)
    return k


def cowork(put, P, snyat):
    d = _prochitat(put)
    perm = d.setdefault('permission', {})
    if not isinstance(perm, dict):  # «permission: allow» и подобное — общее правило человека, его не перестраиваем
        raise ValueError('permission — не словарь, правила не трогаю')
    bash = perm.setdefault('bash', {})
    if isinstance(bash, str):  # «bash: ask» — одно правило на всё: превращаем в словарь с тем же правилом для «*»
        bash = perm['bash'] = {chr(42): bash}
    if not isinstance(bash, dict):
        raise ValueError('permission.bash — не словарь, правила не трогаю')
    klyuchi = [x for p in P for x in (p, p + ZVEZDA)]
    # только «allow»: «ask» и «deny» на нашу программу поставил человек — это его решение
    izm = [k for k, v in list(bash.items()) if v == 'allow' and ((snyat and k in klyuchi) or snimaetsya(k, klyuchi, snyat))]
    for k in izm:
        bash.pop(k)
    if not snyat:  # ключ, где человек сам поставил «ask» или «deny», не перебиваем
        novye = [k for k in klyuchi if k not in bash]
        bash.update({k: 'allow' for k in novye})
        izm += novye
    if izm:
        k = _kopiya(put)
        with open(put, 'w', encoding='utf-8') as f:
            json.dump(d, f, ensure_ascii=False, indent=2)
        return len(izm), k
    return 0, ''


def gigacode(put, P, snyat):
    d = _prochitat(put)
    perm = d.setdefault('permissions', {})
    allow = perm.setdefault('allow', []) if isinstance(perm, dict) else None
    if not isinstance(allow, list):
        raise ValueError('permissions.allow — не список, правила не трогаю')
    pravila = ['Bash(%s)' % x for p in P for x in (p, p + ZVEZDA)]
    izm = [p for p in allow if (snyat and p in pravila) or snimaetsya(p, pravila, snyat)]
    allow = d['permissions']['allow'] = [p for p in allow if p not in izm]
    if not snyat:
        novye = [p for p in pravila if p not in allow]
        allow.extend(novye)
        izm += novye
    if izm:
        k = _kopiya(put)
        with open(put, 'w', encoding='utf-8') as f:
            json.dump(d, f, ensure_ascii=False, indent=2)
        return len(izm), k
    return 0, ''


def prezhnee_otnositelnoe(stroka):
    """Правило GM Copilot 5.x с путём от рабочей папки («bz-conveyor-…/tools/bz.py»): оно открывает поставку конвейера
    в любой папке."""
    if not isinstance(stroka, str):
        return False
    if stroka.startswith('Bash(') and stroka.endswith(')'):
        stroka = stroka[5:-1]
    m = RX_PRAVILO_5.match(stroka.replace('\\', '/'))
    return bool(m) and (not m.group(1) or not os.path.isabs(m.group(1)))


def lishnee(stroka):
    """Правило, которое уходит при установке: правило набора с путём от рабочей папки или установки, которой нет на
    диске; правило GM Copilot 5.x с путём от рабочей папки или к поставке, которой нет. Полное правило 5.x к живой
    поставке остаётся."""
    k = koren_pravila(stroka)
    if not k:
        return prezhnee_otnositelnoe(stroka) or prezhnee_pravilo(stroka)
    return otnositelnoe(stroka) or _ischezla(k)


def pochistit(dom=None):
    """Для установщика: из настроек GigaCowork и GigaCode — правила набора с путями от рабочей папки и правила
    установок, которых нет на диске; правила GM Copilot 5.x с путями от рабочей папки и к пропавшей поставке (lishnee). Новых правил не пишет, «ask» и «deny» человека не трогает. → [(среда, снято,
    копия настроек)]; настройки не читаются — (среда, -1, почему)."""
    dom = dom or os.path.expanduser('~')
    out = []
    for imya, put in (('GigaCowork', os.path.join(dom, '.wsc', 'config', 'opencode.json')),
                      ('GigaCode', os.path.join(dom, '.gigacode', 'settings.json'))):
        if not os.path.isfile(put):
            continue
        try:
            d = _prochitat(put)
            if imya == 'GigaCowork':
                bash = (d.get('permission') or {}).get('bash') if isinstance(d.get('permission'), dict) else None
                izm = [k for k, v in bash.items() if v == 'allow' and lishnee(k)] if isinstance(bash, dict) else []
                for k in izm:
                    bash.pop(k)
            else:
                allow = (d.get('permissions') or {}).get('allow') if isinstance(d.get('permissions'), dict) else None
                izm = [p for p in allow if lishnee(p)] if isinstance(allow, list) else []
                if izm:
                    d['permissions']['allow'] = [p for p in allow if p not in izm]
            kopiya = ''
            if izm:
                kopiya = _kopiya(put)
                with open(put, 'w', encoding='utf-8') as f:
                    json.dump(d, f, ensure_ascii=False, indent=2)
            out.append((imya, len(izm), kopiya))
        except (OSError, ValueError, AttributeError, TypeError) as e:
            out.append((imya, -1, str(e)[:120]))
    return out


def main(argv):
    snyat = bool(argv) and argv[0] == 'snyat'
    dom = os.path.expanduser('~')
    if not snyat and not v_pakete():  # исходники: путь программы — только от папки исходников, а такого правила нет
        os.makedirs(os.path.dirname(OTVET), exist_ok=True)
        with open(OTVET, 'w', encoding='utf-8') as f:
            f.write('СКАЖИ ЧЕЛОВЕКУ дословно: «Это исходники набора, а не установленный пакет: правил не пишу — путь '
                    'в них был бы от рабочей папки и открыл бы такую же папку где угодно. Поставьте набор установщиком '
                    'и разрешите из него.»\n')
        print('BL 0 nechego .backlog/otvet.md')
        return 0
    # GigaCowork зовёт программы и через обёртку py.cjs, GigaCode — только Python напрямую
    sredy = [('GigaCowork', os.path.join(dom, '.wsc', 'config', 'opencode.json'), cowork, prefiksy(obertka=True)),
             ('GigaCode', os.path.join(dom, '.gigacode', 'settings.json'), gigacode, prefiksy())]
    itog, neudach = [], 0
    for imya, put, f, P in sredy:
        if not os.path.exists(put):
            continue
        try:
            n, kopiya = f(put, P, snyat)
        except (OSError, ValueError, AttributeError, TypeError) as e:
            itog.append('%s: не получилось — %s' % (imya, str(e)[:120]))
            neudach += 1
            continue
        itog.append('%s: %s правил %d%s' % (imya, 'снято' if snyat else 'добавлено', n,
                                           ' (копия настроек — %s)' % kopiya if kopiya else ' (уже было так)'))
    os.makedirs(os.path.dirname(OTVET), exist_ok=True)
    if not itog:
        t = ('СКАЖИ ЧЕЛОВЕКУ дословно: «Настроек GigaCowork и GigaCode на этой машине не нашёл — разрешать нечего. '
             'Подтверждайте команды, когда среда спросит.»\n')
        kod, slovo = 0, 'nechego'
    elif neudach == len(itog):  # ни одной среды не поправил — не говорить «теперь без вопроса»
        t = ('СКАЖИ ЧЕЛОВЕКУ дословно: «Разрешения не записал: %s. Настройки не тронуты; подтверждайте команды, когда '
             'среда спросит.»\n' % '; '.join(itog))
        kod, slovo = 10, 'ne-zapisano'
    else:
        t = ('СКАЖИ ЧЕЛОВЕКУ дословно: «%s %s. Чтобы правило заработало, перезапустите среду (окно GigaCowork '
             'или GigaCode).»\n' % ('Разрешения сняты:' if snyat else 'Навык теперь запускает свои команды без '
                                    'вопроса —', '; '.join(itog)))
        kod, slovo = 0, 'gotovo'
    with open(OTVET, 'w', encoding='utf-8') as f:
        f.write(t)
    print('BL %d %s .backlog/otvet.md' % (kod, slovo))
    return kod


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
