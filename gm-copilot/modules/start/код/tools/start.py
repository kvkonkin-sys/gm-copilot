# -*- coding: utf-8 -*-
"""Вход GM Copilot: куда вести человека по его словам и что дальше по записям предприятия.
Только стандартная библиотека, в сеть не ходит, записей предприятия не пишет.

    python start.py route words=@slova    слова человека → навык, вопрос с вариантами или вход с онбордингом
    python start.py menu                  вопрос «С чего начнём?»
    python start.py pick answer=@otvet    ответ человека на последний вопрос программы (номер или слова)
    python start.py next [from=<модуль>]  что дальше: шаги по записям предприятия со сроком из записей;
                                          from — модуль, чей шаг только что прошёл (его цепочка — выше)

Запуск в GM Copilot: {{python}} "{{tools}}/run.py" start tools/start.py <команда> …
Ответ — строка `GO <код> <слово> <файл>`, подробности — в файле .start/otvet.md. Коды: 0 — готово или вопрос
человеку; 10 — нужен файл со словами человека; 11 — неверный вызов; 12 — файл или модуль недоступны; 14 — сбой.
Слова человека передаются файлом: ключ=@ключ — текст из .backlog/vvod/<ключ>.txt.

Карта входа (меню, маршруты, словарь) — golib/karta.py, одна на всё. «Что дальше» читает модель «Предприятия сегодня»
модуля «Профиль предприятия» через её функцию build() — тот же договор factory-today, что у страницы.
"""
import os
import sys
import traceback

sys.dont_write_bytecode = True
ZDES = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ZDES)

from golib import dalshe as D  # noqa: E402
from golib import karta as K  # noqa: E402
from golib import marshrut as M  # noqa: E402
from golib.common import (Refusal, answer, ask, clear_question, load_question, parse_kv, save_question,
                          say, work)  # noqa: E402

VERSION = '0.1'
# модуль «Профиль предприятия» — соседняя папка модулей: в исходниках postavka/, в пакете modules/
ENTERPRISE = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(ZDES))), 'enterprise', 'код', 'tools')
MODULI = ('quality', 'sales', 'supply', 'shop-floor', 'breakdown', 'enterprise', 'company-data', 'trade-study',
          'co-cfo')
PICK = 'Ответ человека запиши как есть в .backlog/vvod/otvet.txt и выполни start.py pick answer=@otvet.\n'


def zavod():
    """Модель «Предприятия сегодня» модуля «Профиль предприятия»: берётся только её функция build() — модель по
    договору factory-today; день и «сейчас» — из самой модели (day, built_at)."""
    if not os.path.isfile(os.path.join(ENTERPRISE, 'eplib', 'zavod.py')):
        raise Refusal(12, 'ENV', say('Модуля «Профиль предприятия» в наборе нет — по записям предприятия подсказать '
                                     'нечего. Поставьте набор заново из архива.'))
    if ENTERPRISE not in sys.path:
        sys.path.insert(0, ENTERPRISE)
    from eplib import zavod as Z  # noqa: E402
    return Z


# ---------------------------------------------------------------- переход в навык

def v_navyk(delo, slova):
    """Ответ «перейди в навык»: человеку — название словами карты, модели — имя навыка и его слова."""
    navyk, nazv, _v, _m = K.DELA[delo]
    clear_question()       # прежний вопрос отвечен: номер в следующем сообщении к нему не относится
    peredat = ('слова человека как есть: «%s»' % slova) if slova else 'слова человека как есть'
    return answer(0, 'GO', say('Это навык «%s» — запускаю.' % nazv, work(
        'Перейди в навык %s и передай ему %s. Недостающее навык спросит сам. Больше ничего не делай.' % (
            navyk, peredat))))


def vopros_dela(dela, slova):
    """Один вопрос с вариантами: дела, между которыми словарь не выбрал."""
    opts = [{'n': i + 1, 'target': d, 'words': slova} for i, d in enumerate(dela)]
    save_question('dela', opts, slova)
    t = 'Уточните, что нужно: ' + ' · '.join('%d — %s' % (o['n'], K.DELA[o['target']][2]) for o in opts) + '.'
    return answer(0, 'ASK', ask(t, PICK))


def menu_tekst(nachalo='С чего начнём?'):
    opts = [{'n': n, 'target': t} for n, _s, t in K.MENU]
    save_question('menu', opts)
    return '%s %s.' % (nachalo, ' · '.join('%d — %s' % (n, s) for n, s, _t in K.MENU))


def proizv_tekst():
    opts = [{'n': n, 'target': list(t)} for n, _s, t in K.MENU_PROIZV]
    save_question('proizv', opts)
    return 'Что именно? %s.' % ' · '.join('%d — %s' % (n, s) for n, s, _t in K.MENU_PROIZV)


# ---------------------------------------------------------------- команды

def cmd_route(args):
    kv = parse_kv(args, ('words',))
    slova = (kv.get('words') or '').strip()
    if not slova:
        raise Refusal(11, 'USAGE', work('route — с words=@slova: слова человека как есть в .backlog/vvod/slova.txt.'))
    return marshrut(slova)


def marshrut(slova):
    vid, d = M.reshit(slova)
    if vid == 'go':
        if d == 'menu':
            return vhod()
        if d == 'next':
            return cmd_next([])
        return v_navyk(d, slova)
    if vid == 'ask':
        return vopros_dela(d, slova)
    # дела в словах нет: просьба не про производство и компанию — модель делает её сама; иначе — один вопрос
    slabye = [x for x in d if x in K.DELA]
    if slabye:
        opts = [{'n': i + 1, 'target': x, 'words': slova} for i, x in enumerate(slabye)]
        opts.append({'n': len(opts) + 1, 'target': 'menu'})
        save_question('dela', opts, slova)
        vopr = 'Уточните, что нужно: %s · %d — другое: покажите, что вы умеете.' % (
            ' · '.join('%d — %s' % (o['n'], K.DELA[o['target']][2]) for o in opts[:-1]), len(opts))
    else:
        vopr = menu_tekst('В наборе нет такого дела — или я не понял, о чём речь. С чего начнём?')
    # дело производства или компании без навыка (зарплата, кадры, бухгалтерия) модель не делает сама: экзамен 6.1 07.12 —
    # «посчитать зарплату по табелю» уходило в «сделай её сам», и модель бралась считать
    return answer(0, 'NONE', work(
        'В словах человека нет дела, которое ведёт навык набора. Просьба обычная — письмо, перевод, объяснение, '
        'текст, вопрос не о производстве и не о компании — сделай её сам, без навыков набора, и больше ничего не делай. '
        'Человек говорит о деле производства или компании (зарплата, кадры, бухгалтерия…) — этого набор не делает: сам не '
        'делай и не предлагай, задай вопрос ниже.') + '\n' + ask(vopr, PICK))


def vhod():
    return answer(0, 'START', work(
        'Это вход. По порядку: шаг «Знакомство» навыка (если знакомства ещё нет в этом чате), шаг «Профиль '
        'предприятия», затем выполни start.py menu.'))


def cmd_menu(args):
    if args:
        raise Refusal(11, 'USAGE', work('menu — без аргументов.'))
    return answer(0, 'ASK', ask(menu_tekst(), PICK))


def cmd_pick(args):
    kv = parse_kv(args, ('answer',))
    otvet = (kv.get('answer') or '').strip()
    if not otvet:
        raise Refusal(11, 'USAGE', work('pick — с answer=@otvet: ответ человека как есть в .backlog/vvod/otvet.txt.'))
    q = load_question()
    nomer = otvet.strip(' .)').split()[0] if otvet.strip(' .)') else ''
    if not q or not nomer.isdigit():
        return marshrut(otvet)   # не номер: слова человека — маршрут заново
    o = next((x for x in q['options'] if str(x['n']) == nomer), None)
    if o is None:
        return answer(10, 'PICK', ask('Такого номера в вопросе нет. Назовите номер из списка или скажите словами, '
                                      'что нужно.', PICK))
    t = o['target']
    if q['kind'] == 'next':
        return v_navyk(t, o.get('words') or '')
    if isinstance(t, list):      # меню «Производство»: одно дело — сразу, два — вопрос
        if t == ['next']:
            return cmd_next([])
        return v_navyk(t[0], '') if len(t) == 1 else vopros_dela(t, '')
    if t == 'proizv':
        return answer(0, 'ASK', ask(proizv_tekst(), PICK))
    if t == 'free':
        return answer(0, 'ASK', ask('Опишите задачу своими словами.', 'Слова человека запиши как есть в '
                                    '.backlog/vvod/slova.txt и выполни start.py route words=@slova.\n'))
    if t == 'menu':
        return answer(0, 'ASK', ask(menu_tekst(), PICK))
    if t == 'next':
        return cmd_next([])
    return v_navyk(t, o.get('words') or '')


def cmd_next(args):
    kv = parse_kv(args, ('from',))
    iz = kv.get('from')
    if iz and iz not in MODULI:
        raise Refusal(11, 'USAGE', work('from — модуль: %s.' % ', '.join(MODULI)))
    m = zavod().build()
    now, today = D.segodnya(m)
    if D.pusto(m):
        return answer(0, 'EMPTY', say(
            'Записей предприятия пока нет: ни суток цеха, ни поломок, ни актов, ни запросов заказчиков, ни закупок. '
            'Подсказать следующий шаг не из чего.', 'Захочет человек начать — выполни start.py menu. Больше ничего '
                                                     'не делай.\n'))
    sh = D.poryadok(D.shagi(m, now, today), iz)
    svezh = D.svezhest(m)
    ne_vzyato = len(m.get('not_taken') or [])
    hvost = ('\nНе учтено записей: %d — какие и почему, видно на странице «Предприятие сегодня».' % ne_vzyato) if ne_vzyato \
        else ''
    if not sh:
        return answer(0, 'OK', say('По записям на %s ничего не висит.\n%s%s' % (
            today.strftime('%d.%m.%Y'), svezh, hvost)))
    pokaz = sh[:D.POKAZAT]
    stroki = []
    for i, s in enumerate(pokaz):
        metka = 'Угроза людям: ' if s['safety'] else 'Срочно: ' if s['overdue'] else ''
        stroki.append('%d. %s%s' % (i + 1, metka, s['text']))
    if len(sh) > len(pokaz):
        stroki.append('И ещё %d — на странице «Предприятие сегодня».' % (len(sh) - len(pokaz)))
    save_question('next', [{'n': i + 1, 'target': s['delo'], 'words': s['words']} for i, s in enumerate(pokaz)])
    tekst = 'Что дальше — по записям на %s:\n%s\n%s%s\nС чего продолжим? Назовите номер.' % (
        today.strftime('%d.%m.%Y'), '\n'.join(stroki), svezh, hvost)
    return answer(0, 'NEXT', say(tekst, PICK))


COMMANDS = {'route': cmd_route, 'menu': cmd_menu, 'pick': cmd_pick, 'next': cmd_next}


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    cmd = argv[0] if argv else ''
    try:
        if cmd not in COMMANDS:
            raise Refusal(11, 'USAGE', work('Команды: %s.' % ', '.join(sorted(COMMANDS))))
        return COMMANDS[cmd](argv[1:])
    except Refusal as e:
        return answer(e.code, e.word, e.text)
    except OSError as e:
        return answer(12, 'ENV', say('Файл или папка недоступны: %s. Ничего не записано.' % e))
    except Exception:  # noqa: BLE001 — сбой программы: человеку как есть
        return answer(14, 'CRASH', say('Сбой программы входа:\n%s' % traceback.format_exc(limit=3)))


if __name__ == '__main__':
    sys.exit(main())
