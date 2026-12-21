# -*- coding: utf-8 -*-
"""Гипотезы о продукте: сигналы, проверка с планом и интент — ход ведёт программа, модель работает внутри шага.

    python tools/hyp.py signals [for=Г<N>] | check [hyp=Г<N>] | intent [hyp=Г<N> | text=<изменение вне гипотез>]
                      | answer id=H text=T | next id=H | where id=H

Журнал гипотез — 07-Гипотезы-и-эксперименты/ГИПОТЕЗЫ.md базы знаний (формат базы GM Copilot). Сигналы и улики —
цитатами из файлов базы (проверяет код); вердикт проверки считает код по чек-листу; статусы ставит код по правам
навыка; в журнал и в _Интенты/ код пишет после «да» человека. Ответ — строка `BL <код> <слово> .backlog/otvet.md`.
Коды: 0 · 10 вход не прошёл · 12 окружение или журнал · 14 сбой.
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
from hyplib import common, signals, check, intent  # noqa: E402
from hyplib.journal import JournalError  # noqa: E402

RAB = os.getcwd()
OTVET = os.path.join(RAB, '.backlog', 'otvet.md')


def _komanda():
    """Как модели звать программу дальше: в установленном пакете — Python установки и полный путь (launch.py)."""
    k = launch and launch.command(__file__)
    if k:
        return k
    return '"%s" "%s"' % (sys.executable.replace('\\', '/'), os.path.abspath(__file__).replace('\\', '/'))


common.KOM = _komanda()


def otvetit(kod, slovo, tekst):
    if launch:  # подсказки ключ="<…>" — файлом (launch.cherez_fayly); прошла — снять прочитанные файлы
        tekst = launch.cherez_fayly(tekst, RAB)
        launch.zakryt(kod, RAB)
    os.makedirs(os.path.dirname(OTVET), exist_ok=True)
    with open(OTVET, 'w', encoding='utf-8') as f:
        f.write(tekst)
    print('BL %d %s .backlog/otvet.md' % (kod, slovo))
    return kod


KLYUCHI = ('id', 'text', 'hyp', 'for')
KOMANDY = ['signals', 'check', 'intent', 'answer', 'next', 'where']
MODULI = {'signals': signals, 'check': check, 'intent': intent}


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
        if a.komanda in MODULI:
            m = MODULI[a.komanda]
            if a.komanda == 'signals':
                dlya = getattr(a, 'for')
                if dlya and not common.hyp_number(dlya):  # «for=гипотеза 1» молча уходил в общий режим (Fable)
                    return otvetit(10, 'vhod', common.error('не понял, для какой гипотезы решения: «%s»' % dlya[:60],
                                                            'Номер — в виде for=Г<N>, например for=Г3.'))
                r, res = m.start(RAB, common.hyp_number(dlya))
            elif a.komanda == 'check':
                r, res = m.start(RAB, common.hyp_number(a.hyp or a.text))
            else:
                r, res = m.start(RAB, common.hyp_number(a.hyp), a.text)
            common.save(RAB, r)
            return otvetit(*(res or m.instruction(RAB, r)))
        r = common.load(RAB, a.id)
        if not r:
            return otvetit(10, 'vhod', 'КОМАНДА НЕ ПРОШЛА: нет хода с id «%s».\nНачни заново командой навыка.\n' % a.id)
        m = MODULI[r['kind']]
        if a.komanda == 'where':
            return otvetit(*m.instruction(RAB, r))
        if a.komanda == 'answer':
            t = (a.text or '').strip()
            if not t:
                return otvetit(10, 'vhod', common.error('ответ пуст', 'Передай слова человека в файле text.'))
            common.record_answer(r, t)
            res = m.answer(RAB, r, t)
        else:
            res = m.next_step(RAB, r)
        common.save(RAB, r)
        return otvetit(*(res or m.instruction(RAB, r)))
    except JournalError as e:
        return otvetit(12, 'zhurnal', 'СКАЖИ ЧЕЛОВЕКУ дословно: «Журнал гипотез не в том виде, чтобы его править: %s. '
                       'Ничего не записано.»\n\nБольше ничего не делай.\n' % e)


def _main():
    try:
        return main()
    except Exception as e:  # noqa: BLE001 — сбой программы: строка протокола и что сказать, а не трассировка
        rid = next((x.split('=', 1)[1] for x in sys.argv[1:] if x.startswith('id=')), '')
        dalshe = ('выполни: %s where id=%s' % (common.KOM, rid) if rid else
                  'повтори ту же команду: %s %s' % (common.KOM, ' '.join(sys.argv[1:2])))
        return otvetit(14, 'sboy', 'СКАЖИ ЧЕЛОВЕКУ дословно: «Работа с гипотезами остановилась на сбое программы (%s: '
                       '%s). Ничего не потеряно: ход сохранён на прошлом шаге, журнал гипотез на месте.»\n\nСам не '
                       'повторяй. Человек скажет «продолжай» — %s\n' % (type(e).__name__, str(e)[:200], dalshe))


if __name__ == '__main__':
    sys.exit(_main())
