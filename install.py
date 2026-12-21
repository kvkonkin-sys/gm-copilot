# -*- coding: utf-8 -*-
"""Установка GM Copilot для тех, кто запускает её через Python.
    Мак:      python3 install.py --da [--v-papku]
    Windows:  py install.py --da [--v-papku]

Набор ставит install.cjs: только он вписывает в навыки запуск программ через Node. Этот файл сам ничего не ставит.
Он ищет Node 18 или новее — сначала в PATH, затем в обычных местах (те же, что у install.cjs) — и запускает install.cjs
из этой же папки с теми же ключами; код выхода — код install.cjs. Node нет — говорит, как его поставить и чем запустить
установку, и выходит с кодом 1, ничего не меняя.
Работает на Python 3.9 и новее, без пакетов.
"""
import os
import re
import shutil
import subprocess
import sys

NABOR = 'GM Copilot'  # имя набора; сборка набора GM меняет его на своё
NODE_NUZHEN = 18  # Node не старше этого: на нём идут install.cjs и программы навыков
KOD_NET_NODE = 1
TUT = os.path.dirname(os.path.abspath(__file__))  # папка архива: install.cjs лежит рядом
INSTALL_CJS = os.path.join(TUT, 'install.cjs')
WIN = sys.platform == 'win32'
# где Node бывает на машине, кроме PATH, — те же места, что у install.cjs (MESTA_NODE)
if WIN:
    MESTA_NODE = [os.path.join(os.environ.get('ProgramFiles') or 'C:\\Program Files', 'nodejs', 'node.exe'),
                  os.path.join(os.environ.get('LOCALAPPDATA') or '', 'Programs', 'nodejs', 'node.exe')]
else:
    MESTA_NODE = ['/usr/local/bin/node', '/opt/homebrew/bin/node', '/usr/bin/node']


def skazat(t):
    print(t, flush=True)


def versiya_node(node):
    """Главный номер версии Node (v20.11.0 → 20) или None: не запускается или ответил не версией."""
    try:
        r = subprocess.run([node, '--version'], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                           stderr=subprocess.DEVNULL, timeout=60)
    except (OSError, subprocess.SubprocessError):
        return None
    m = re.match(r'v(\d+)\.', r.stdout.decode('ascii', 'replace').strip())
    return int(m.group(1)) if r.returncode == 0 and m else None


def kandidaty():
    """Node из PATH, затем обычные места — те, что есть на диске, без повторов."""
    v_path = shutil.which('node')
    out = []
    for p in ([os.path.abspath(v_path)] if v_path else []) + MESTA_NODE:
        if os.path.isabs(p) and os.path.isfile(p) and os.path.normcase(p) not in [os.path.normcase(x) for x in out]:
            out.append(p)
    return out


def naiti_node():
    """→ (путь к Node 18 или новее или None, [(путь, версия или None)] — найденные, но не годные)."""
    negodnye = []
    for p in kandidaty():
        v = versiya_node(p)
        if v is not None and v >= NODE_NUZHEN:
            return p, negodnye
        negodnye.append((p, v))
    return None, negodnye


def _v_kavychkah(p):
    return '"%s"' % p if re.search(r'[\s"\'$&;()]', p) else p


def kak_postavit(argv, negodnye):
    """Что сказать человеку, когда Node нет: как поставить Node и чем запустить установку."""
    klyuchi = ' '.join(_v_kavychkah(a) for a in argv) or '--da'
    papka = _v_kavychkah(TUT)
    if negodnye:
        naydeno = 'Нашёл Node, но он не подходит:\n' + ''.join(
            '   — %s: %s\n' % (p, 'версия %d' % v if v is not None else 'не отвечает') for p, v in negodnye)
    else:
        naydeno = 'На этой машине Node не нашёл.\n'
    iskal = ['PATH'] + [p for p in MESTA_NODE if os.path.isabs(p)]
    if WIN:
        terminal = 'cd %s; node install.cjs %s' % (papka, klyuchi)
    else:
        terminal = 'cd %s && node install.cjs %s' % (papka, klyuchi)
    return ('%s ставит программа install.cjs. Ей нужен Node.js %d или новее.\n' % (NABOR, NODE_NUZHEN) + naydeno +
            'Где искал: %s.\n\n' % ', '.join(iskal) +
            'Что сделать:\n'
            '1. Поставьте Node.js %d или новее (сайт nodejs.org, версия LTS). Проверка: node --version.\n' % NODE_NUZHEN +
            '2. Откройте Терминал заново и запустите установку из этой папки:\n'
            '   - Терминал или ГигаКод: %s\n' % terminal +
            '   - GigaCowork: ELECTRON_RUN_AS_NODE=1 "$GIGATOOL_NODE" install.cjs %s\n' % klyuchi +
            '     В GigaCowork Node встроен, ставить его не нужно.\n\n'
            'Сейчас ничего не изменено.')


def main(argv):
    sys.dont_write_bytecode = True  # ничего не пишем: и кэш модулей тоже
    if not os.path.isfile(INSTALL_CJS):
        skazat('Рядом с install.py нет файла install.cjs — он и ставит %s. Распакуйте архив целиком заново и '
               'запустите установку из его папки: node install.cjs --da. Сейчас ничего не изменено.' % NABOR)
        return KOD_NET_NODE
    node, negodnye = naiti_node()
    if not node:
        skazat(kak_postavit(argv, negodnye))
        return KOD_NET_NODE
    try:
        return subprocess.call([node, INSTALL_CJS] + list(argv))
    except KeyboardInterrupt:
        return 130


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
