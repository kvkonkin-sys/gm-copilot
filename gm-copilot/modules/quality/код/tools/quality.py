# -*- coding: utf-8 -*-
"""Модуль качества: акт о несоответствии, разбор причин и 8D, цепочка «акт → 8D».

Акт (шаги 1–3 цепочки):
    quality.py ncr new -  [--popravka]                 находка: деталь, партия, измерения с прибором, кто и когда
    quality.py ncr requirement <акт> -                 требование: документ и место; не нашлось — где искали
    quality.py ncr scope <акт> -                       сколько под подозрением: основа, рассуждение, выпуск
    quality.py ncr locate <акт> -                      пять мест; «не проверено» — не ноль
    quality.py ncr history <акт> <прежние акты|нет>    поиск повтора: четыре поиска, четыре исхода
    quality.py ncr escape <акт> -                      выход к заказчику, срок только из договора
    quality.py ncr write <акт>                         акт, уведомления, строка реестра; затем точка 1
    quality.py ncr close <акт>                         закрыть в реестре — по слову человека
    quality.py ncr notified <акт> words=- by="<имя>" [at=<время>]   уведомление заказчику отправлено — со слов
                                                       человека (программа сама ничего не отправляет)
Разбор (шаги 4–7):
    quality.py capa timeline <акт> -                   шкала времени, сверка часов по событию в двух системах
    quality.py capa spc <акт> <выгрузка ОТК> [--column "<столбец>"] [--subgroup n] [--zone +05:00]
    quality.py capa cluster <акт> <выгрузка ОТК> [--column "<столбец>"]
    quality.py capa maint <акт> <ремонты|нет> [--window-days 7]
    quality.py capa candidates <акт> -                 форма цепочек причин
    quality.py capa 8d <акт> -                         8D: D1–D5 и D7; D6 и D8 — пустые формы
    quality.py capa flag <акт> -                       отметка «вина поставщика»
    quality.py capa redact <акт> [-]                   пакет для заказчика разницей; затем точка 2
Ход:
    quality.py next <акт>                              что дальше; открывает точку подтверждения
    quality.py status [<акт>]                          где стоит цепочка: шаг и точка
    quality.py answer <акт> otvet=-                    ответ человека на вопрос программы — его словами
    quality.py check <файл> [<акт>]                    документ для заказчика: деньги, чужие заказчики, люди, поставщик
    quality.py example <вид>                           образец входа: new, requirement, requirement-not-found, scope,
                                                       locate, escape, timeline, candidates, 8d, flag, redact
    quality.py register                                собрать РЕЕСТР.md заново

«-» — вход стандартным вводом (6.6.1): JSON входа (кандидаты — текстом по форме) и слова человека идут в программу
heredoc-ом оболочки (<<'VHOD' … VHOD), без служебных файлов: путь такого файла утекал человеку. Прежний вход файлом
(путь вместо «-», otvet=@otvet, words=@slova by=@kto) программа понимает, но не предлагает.
Ответ — строка `QA <код> <слово> <файл>`, подробности — в файле ответа. Коды: 0 — готово; 10 — вход не
прошёл проверку, ничего не записано; 11 — неверный вызов; 12 — папка недоступна; 14 — сбой.
Записи — в `База-знаний-продукта/_Моды/quality/`, если база знаний есть, иначе в папке модуля рабочей папки.
Только стандартная библиотека; сеть не используется; наружу программа ничего не отправляет.
"""
import os
import sys

ZDES = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ZDES)

from qualitylib import akt as A  # noqa: E402
from qualitylib import capa as K  # noqa: E402
from qualitylib import hod, naruzhu, obshchee as o, reestr  # noqa: E402

UCHEBNOE = os.path.join(os.path.dirname(os.path.dirname(ZDES)), 'учебное', 'входы')
# куда идёт заполненный образец: вид → команда (акт — номером из предыдущего ответа программы)
KUDA = {'new': ('ncr new',), 'requirement': ('ncr requirement', '<акт>'),
        'requirement-not-found': ('ncr requirement', '<акт>'), 'scope': ('ncr scope', '<акт>'),
        'locate': ('ncr locate', '<акт>'), 'escape': ('ncr escape', '<акт>'), 'timeline': ('capa timeline', '<акт>'),
        'candidates': ('capa candidates', '<акт>'), '8d': ('capa 8d', '<акт>'), 'flag': ('capa flag', '<акт>'),
        'redact': ('capa redact', '<акт>')}
OBRAZCY = {'new': 'находка.json', 'requirement': 'требование.json', 'requirement-not-found': 'требование-нет.json',
           'scope': 'круг.json', 'locate': 'места.json', 'escape': 'выход.json', 'timeline': 'шкала.json',
           'candidates': 'kandidaty.md', '8d': '8d.json', 'flag': 'флаг.json', 'redact': 'просьбы.json'}


def _python():
    """Начало следующей команды: Node-обёртка пакета, если программу запустила она (правило — launch.obertka_zapuska
    ядра, его загрузил run.py), иначе — Python, что её запустил."""
    f = getattr(sys.modules.get('launch'), 'obertka_zapuska', None)
    return (f and f()) or '"%s"' % sys.executable.replace('\\', '/')


def _komanda():
    """Как звать программу дальше: в установленном наборе — через run.py ядра (сверка отпечатков), иначе прямо."""
    paket = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(ZDES))))  # tools→код→quality→modules
    run = os.path.join(paket, 'backlog', 'tools', 'run.py')
    py = _python()
    if os.path.isfile(run):
        return '%s "%s" quality tools/quality.py' % (py, run.replace('\\', '/'))
    return '%s "%s"' % (py, os.path.abspath(__file__).replace('\\', '/'))


def otvetit(kod, slovo, tekst):
    try:
        os.makedirs(o.PAPKA_OTVETA, exist_ok=True)
        put = os.path.join(o.PAPKA_OTVETA, 'otvet.md')
        with open(put, 'w', encoding='utf-8', newline='\n') as f:
            f.write(tekst.rstrip() + '\n')
    except OSError as e:
        print('QA 12 ENV — в рабочую папку нельзя писать: %s' % e)
        return 12
    print('QA %d %s %s' % (kod, slovo, put.replace(os.sep, '/')))
    return kod


def example(argv):
    if not argv or argv[0] not in OBRAZCY:
        raise o.Otkaz(11, 'USAGE', o.ne_proshla('вид образца — один из: %s.' % ', '.join(OBRAZCY), ''))
    ist = os.path.join(UCHEBNOE, OBRAZCY[argv[0]])
    if not os.path.isfile(ist):
        raise o.Otkaz(14, 'FAILURE', 'Сбой: образца %s нет в наборе — поставьте набор заново.' % OBRAZCY[argv[0]])
    with open(ist, encoding='utf-8') as f:
        tekst = f.read()
    # 6.6.1: образец не копируется в рабочую папку и вход не пишется файлом — модель передаёт его стандартным вводом
    # (экзамен 6.6: «Черновик шкалы записан в `.backlog/vvod/шкала-….json`», а в одном разговоре — стоп после файла)
    komanda = o.kom(*(KUDA[argv[0]] + ('-',)))
    return 0, 'OK', o.rabota(
        'Образец «%s» ниже — учебное вымышленное предприятие. Заполни его данными этого акта: из документов и слов '
        'человека, ничего не придумывая; чего нет — оставь пустым или null. Файл под него не заводи: передай '
        'заполненный %s программе стандартным вводом одной командой:\n%s\n%s\n%s\n'
        'Это не конец работы: сразу выполни команду и продолжай по ответу программы, пока она не запишет шаг (акт, 8D). '
        'Человеку об образце и входе не говори.\n\n```\n%s\n```' % (
            argv[0], 'текст' if argv[0] == 'candidates' else 'JSON', komanda,
            '<заполненный текст по форме>' if argv[0] == 'candidates' else '<заполненный JSON>', o.METKA,
            tekst.strip()))


def check(argv):
    if not argv:
        raise o.Otkaz(11, 'USAGE', o.ne_proshla('нужно: check <файл> [<акт>].', ''))
    if not os.path.isfile(argv[0]):
        raise o.vhod('файла «%s» нет.' % argv[0])
    with open(argv[0], encoding='utf-8-sig', errors='replace') as f:
        tekst = f.read()
    akt = c = None
    ref = argv[1] if len(argv) > 1 else None
    if not ref:
        for a in A.vse_akty():
            if a['ncr_ref'] in tekst:
                ref = a['ncr_ref']
                break
    if ref:
        akt = A.zagruzit(ref)
        c = K.zagruzit(ref)
    kont = A.kontekst_naruzhu(akt, c) if akt else {}
    bloki, nahodki = naruzhu.proverit(tekst, kont)
    if nahodki:
        raise o.vhod('документ «%s» наружу не годится:\n%s' % (argv[0], '\n'.join('- ' + n for n in nahodki)))
    return 0, 'OK', o.skazhi('Документ «%s» прошёл проверку: блоков для отправки — %d%s. Отправляете вы '
                             'сами.' % (argv[0], len(bloki), (', сверено с актом %s' % ref) if ref else
                                        ', акт не найден — проверены только деньги и форма'))


def register(argv):
    put = reestr.sobrat()
    if not put:
        return 0, 'OK', o.skazhi('Реестр пуст: ни один акт ещё не записан.')
    return 0, 'OK', o.rabota('Реестр собран: %s. Он внутренний — в нём имена заказчиков и сроки уведомлений. Покажи '
                             'его человеку целиком.' % o.otn(put))


KOMANDY = {
    ('ncr', 'new'): A.new, ('ncr', 'requirement'): A.requirement, ('ncr', 'scope'): A.scope,
    ('ncr', 'locate'): A.locate, ('ncr', 'history'): A.history, ('ncr', 'escape'): A.escape,
    ('ncr', 'write'): A.write, ('ncr', 'close'): hod.close, ('ncr', 'notified'): hod.notified,
    ('capa', 'timeline'): K.timeline, ('capa', 'spc'): K.spc_cmd, ('capa', 'cluster'): K.cluster,
    ('capa', 'maint'): K.maint, ('capa', 'candidates'): K.candidates, ('capa', '8d'): K.d8,
    ('capa', 'flag'): K.flag, ('capa', 'redact'): K.redact,
    ('next',): hod.next_, ('status',): hod.status, ('answer',): hod.answer, ('check',): check,
    ('example',): example, ('register',): register,
}


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    o.KOM = _komanda()
    del o._VVOD[:]   # стандартный ввод — свой у каждого вызова
    fn = None
    if len(argv) >= 2 and (argv[0], argv[1]) in KOMANDY:
        fn, ost = KOMANDY[(argv[0], argv[1])], argv[2:]
    elif argv and (argv[0],) in KOMANDY:
        fn, ost = KOMANDY[(argv[0],)], argv[1:]
    if fn is None:
        return otvetit(11, 'USAGE', o.ne_proshla('неизвестная команда «%s».' % ' '.join(argv[:2]), __doc__))
    try:
        kod, slovo, tekst = fn(ost)
        return otvetit(kod, slovo, tekst)
    except o.Otkaz as e:
        return otvetit(e.kod, e.slovo, e.tekst)
    except Exception as e:  # сбой — строкой, а не трассой в чат
        return otvetit(14, 'FAILURE', 'Сбой программы: %s: %s. Скажи человеку, что программа сломалась, и передай '
                                      'этот файл тому, кто ставил набор.' % (type(e).__name__, e))


if __name__ == '__main__':
    sys.exit(main())
