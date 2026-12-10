# -*- coding: utf-8 -*-
"""Запуск программы модуля набора — после сверки пакета с отпечатками.

    run.py <модуль> <путь от код/ модуля> [аргументы…]
    run.py co-cfo tools/fincalc.py cash13 расчёт.json

Модуль — папка modules/<модуль>/ установленного пакета со своим кодом в код/ (Co-CFO, Fin-Bro, «Линия»…): его
программы сами пакет не сверяют. Эта программа сверяет пакет (integrity.verify — те же отпечатки, что у программ
ядра; код модулей входит в сверку) и только потом передаёт управление программе модуля — с её аргументами, в той же
рабочей папке; ответ и код выхода — её. Путь — только внутри код/ модуля и только к файлу из отпечатков пакета.
"""
import os
import runpy
import sys

ZDES = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ZDES)
try:  # установленный пакет: сверка кода с отпечатками (python.txt, CHECKSUMS)
    import integrity
    import launch
except ImportError:  # pragma: no cover — исходники без пакета
    integrity = launch = None

KOREN = os.path.dirname(os.path.dirname(ZDES))  # tools → backlog → пакет
MODULI = os.path.join(KOREN, 'modules')


def otvet(kod, slovo, tekst):
    papka = '.backlog'
    os.makedirs(papka, exist_ok=True)
    put = os.path.join(papka, 'otvet.md')
    with open(put, 'w', encoding='utf-8', newline='\n') as f:
        f.write(tekst.rstrip() + '\n')
    print('BL %d %s %s' % (kod, slovo, put.replace(os.sep, '/')))
    return kod


def programma(modul, rel):
    """Полный путь к программе модуля или текст, почему её нет."""
    if not modul or modul.startswith('.') or '/' in modul or '\\' in modul:
        return None, 'модуль «%s» — имя папки в modules/, без путей' % modul
    kod = os.path.join(MODULI, modul, 'код')
    if not os.path.isdir(kod):
        est = sorted(m for m in os.listdir(MODULI)) if os.path.isdir(MODULI) else []
        return None, 'модуля «%s» нет; есть: %s' % (modul, ', '.join(est) or 'ни одного')
    put = os.path.normpath(os.path.join(kod, *rel.replace('\\', '/').split('/')))
    if not put.startswith(os.path.normpath(kod) + os.sep) or not put.endswith('.py'):
        return None, 'путь «%s» — не программа внутри код/ модуля %s' % (rel, modul)
    if not os.path.isfile(put):
        return None, 'в модуле %s нет программы %s' % (modul, rel)
    return put, ''


def vyvod_bez_padeniy():
    """Знак, которого нет в кодировке вывода (труба Windows — cp1251, «→», «≈»), заменяется, а не роняет программу
    модуля: экзамен финансов 6.1 07.12 — `fincalc.py vidy | head` падал с UnicodeEncodeError. Кодировка та же."""
    for vyvod in (sys.stdout, sys.stderr):
        try:
            vyvod.reconfigure(errors='replace')
        except (AttributeError, ValueError):  # подменённый поток без reconfigure
            pass


def main(argv):
    vyvod_bez_padeniy()
    if len(argv) < 2:
        return otvet(10, 'vhod', 'КОМАНДА НЕ ПРОШЛА: нужно «run.py <модуль> <путь от код/> [аргументы]», например '
                                 '«run.py co-cfo tools/fincalc.py cash13 расчёт.json».')
    if integrity:
        integrity.verify()  # пакет изменён — ответ с кодом 12 и выход
    put, pochemu = programma(argv[0], argv[1])
    if not put:
        return otvet(10, 'vhod', 'КОМАНДА НЕ ПРОШЛА: %s.' % pochemu)
    if integrity:
        otp = integrity.otpechatki(KOREN)
        rel = os.path.relpath(put, KOREN).replace(os.sep, '/')
        if otp is not None and rel not in otp:
            return otvet(12, 'integrity', 'Программы %s нет в отпечатках набора — запускать её нельзя. Поставьте набор '
                                          'заново из архива.' % rel)
    sys.argv = [put] + argv[2:]
    sys.path.insert(0, os.path.dirname(put))  # как при прямом запуске: соседние модули программы импортируются
    runpy.run_path(put, run_name='__main__')
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
