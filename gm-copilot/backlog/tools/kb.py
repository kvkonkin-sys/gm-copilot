# -*- coding: utf-8 -*-
"""База знаний о продукте: сбор и обновление ведёт программа, модель раскладывает файлы и выписывает факты.

    python tools/kb.py start [source=<папка с материалами или «нет»>] | answer id=K text=T | next id=K | where id=K

Папки базы (13 разделов) — молча; раскладку материалов предлагает модель, копирует программа после «1» человека;
исследование «про наших» или «про рынок» решает человек; факты — с цитатой, которая дословно есть в файле, числа
факта — в цитате, дату ставит программа; пустые разделы — один вопрос, слова человека пишутся в раздел как есть;
связность — с цитатами обеих сторон; отчёты пишет программа. Обновление разбирает только новые и изменённые файлы.
Ответ — строка `BL <код> <слово> .backlog/otvet.md`; что делать дальше — в файле. Коды: 0 · 10 вход не прошёл ·
12 окружение · 14 сбой.
"""
import argparse
import os
import sys
try:  # установленный пакет: как звать инструмент и сверка кода с отпечатками (gm-copilot/python.txt, CHECKSUMS)
    import launch
    import integrity
    if not all(callable(getattr(m, f, None)) for m, f in ((integrity, 'verify'), (integrity, 'otkaz'),
                                                         (launch, 'command'), (launch, 'proverit_python'))):
        raise ImportError('модуль проверки неполный')  # пустой или обрезанный файл импортируется без ошибки
except Exception as _sboy:  # исходники без ядра рядом — или в пакете модуль проверки пропал или испорчен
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
if integrity and __name__ == '__main__':
    try:
        integrity.verify()  # до импорта своих библиотек: пропавший или правленый модуль — отказ, а не трассировка
    except Exception as _sboy:  # сама сверка упала (испорченный модуль проверки) — тоже отказ
        integrity.otkaz('Сверка кода не прошла (%s)' % type(_sboy).__name__)

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from kblib import base, flow  # noqa: E402

RAB = os.getcwd()
OTVET = os.path.join(RAB, '.backlog', 'otvet.md')


def _komanda():
    """Как модели звать программу дальше: в установленном пакете — Python установки и полный путь (launch.py)."""
    k = launch and launch.command(__file__)
    if k:
        return k
    return '"%s" "%s"' % (sys.executable.replace('\\', '/'), os.path.abspath(__file__).replace('\\', '/'))


flow.KOM = _komanda()


def otvetit(kod, slovo, tekst):
    if launch:  # подсказки ключ="<…>" — файлом (launch.cherez_fayly); прошла — снять прочитанные файлы
        tekst = launch.cherez_fayly(tekst, RAB)
        launch.zakryt(kod, RAB)
    os.makedirs(os.path.dirname(OTVET), exist_ok=True)
    with open(OTVET, 'w', encoding='utf-8') as f:
        f.write(tekst)
    print('BL %d %s .backlog/otvet.md' % (kod, slovo))
    return kod


KLYUCHI = ('id', 'text', 'source')
KOMANDY = ['start', 'answer', 'next', 'where']


class _Razbor(argparse.ArgumentParser):
    def error(self, message):
        raise ValueError(message)


def _iz_par(argv):
    return ['--%s=%s' % (k, v) if est and k in KLYUCHI else x for x in argv for k, est, v in [x.partition('=')]]


def main(argv=None):
    p = _Razbor()
    p.add_argument('komanda', choices=KOMANDY)
    for k in KLYUCHI:
        p.add_argument('--' + k, default='')
    try:
        a = p.parse_args(_iz_par(sys.argv[1:] if argv is None else argv))
    except ValueError as e:
        return otvetit(10, 'vhod', '# Команда не та\n\nВызов не разобран (%s). Команды программы: %s. Возьми команду '
                       'дословно из навыка или из прежнего ответа программы; новую не придумывай.\n'
                       % (e, ', '.join(KOMANDY)))
    if launch:  # слова человека — из файлов .backlog/vvod/ (launch.vvod), не через оболочку
        pary = {k: getattr(a, k) for k in KLYUCHI}
        osh = launch.vvod_vse(pary, RAB)
        if osh:
            return otvetit(10, 'vhod', 'КОМАНДА НЕ ПРОШЛА: %s. Ту же команду повтори, когда файл записан.\n' % osh)
        for k, v in pary.items():
            setattr(a, k, v)
    try:
        if a.komanda == 'start':
            return otvetit(*flow.start(RAB, a.source))
        r = flow.load(RAB, a.id)
        if not r:
            zhivoy = flow.last_open(RAB)
            return otvetit(10, 'vhod', 'КОМАНДА НЕ ПРОШЛА: нет сбора базы с id «%s».\n%s\n' % (a.id, (
                'Незаконченный сбор — %s: выполни %s where id=%s' % (zhivoy, flow.KOM, zhivoy)) if zhivoy else
                'Начни заново: %s start' % flow.KOM))
        if a.komanda == 'where':
            return otvetit(*flow.instruction(RAB, r))
        if a.komanda == 'answer':
            return otvetit(*flow.answer(RAB, r, a.text))
        res = flow.next_step(RAB, r)
        flow.save(RAB, r)
        return otvetit(*(res or flow.instruction(RAB, r)))
    except base.StoreError as e:
        return otvetit(12, 'fakty', 'СКАЖИ ЧЕЛОВЕКУ дословно: «%s. Ничего не записано.»\n\nБольше ничего не делай.\n'
                       % (str(e)[:1].upper() + str(e)[1:]))


def _main():
    try:
        return main()
    except Exception as e:  # noqa: BLE001 — сбой программы: строка протокола и что сказать, а не трассировка
        dalshe = ('Человек скажет «продолжай» — повтори ту же команду start.' if 'start' in sys.argv[1:2] else
                  'Человек скажет «продолжай» — выполни команду where с тем же id.')
        return otvetit(14, 'sboy', 'СКАЖИ ЧЕЛОВЕКУ дословно: «Сбор базы знаний остановился на сбое программы (%s: %s). '
                       'Ничего не потеряно: ход сохранён на прошлом шаге, файлы базы на месте.»\n\nСам не повторяй. %s\n'
                       % (type(e).__name__, str(e)[:200], dalshe))


if __name__ == '__main__':
    sys.exit(_main())
