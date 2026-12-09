# -*- coding: utf-8 -*-
"""Intent-to-Spec — детерминированные ворота: проверка дерева задач, подтверждение дерева (хэш + срок), линтер секретов.
Только стандартная библиотека, в сеть не ходит, секреты и значения подозрительных строк не печатает.

    python specgate.py spec <change-id> [файлы фреймворка …]          записать спецификацию прогона: без файлов — текст
                                                                       из .backlog/vvod/spec.md в прогоны/<change-id>/
                                                                       просмотр/ (и копия в «Документы»); с файлами —
                                                                       проверить и отметить пакет фреймворка
    python specgate.py tree <decomposition.json>                      дерево Epic → Story → Task: лимиты, покрытие Must,
                                                                       циклы; прошло — дерево человеку, без вопроса
    python specgate.py hash <decomposition.json>                      канонический хэш дерева (без статусов и ключей тикетов)
    python specgate.py approve <decomposition.json> words=@otvet [файлы спеки …]
                                                                       ответ человека на вопрос о дереве: «да», кто и срок —
                                                                       его словами; тогда записать подтверждение
    python specgate.py verify <decomposition.json>                    подтверждение ещё действует?
    python specgate.py lint <файл или папка> [ещё …]                  поиск паролей, токенов и ключей в файлах
    python specgate.py export <decomposition.json>                    постановка из подтверждённого дерева: документ
                                                                       для людей и файл импорта CSV для трекера или CRM

Запуск из навыка: bz.py mod run intent-to-spec tools/specgate.py <команда> <аргументы>
Ответ — строка для модели `SG <код> <слово> <файл ответа>`; что делать дальше — в файле ответа (`otvet.md` в папке
мода), по меткам набора: «СПРОСИ ЧЕЛОВЕКА дословно», «СКАЖИ ЧЕЛОВЕКУ дословно», «ТВОЯ РАБОТА», «КОМАНДА НЕ ПРОШЛА».
Строка, коды и имена команд — для модели; человеку — только слова из меток (0.5, экзамен 6.2: модель показывала
человеку «SG 0 OK» и имя программы). Коды: 0 — готово или вопрос человеку; 10 — проверка не пройдена (ничего
не подтверждено); 11 — неверный вызов; 12 — файл или папка недоступны; 14 — сбой. Код выхода процесса — тот же
код (0.6: до неё всегда 0, и отказ снаружи не было видно).

Подтверждение дерева — только словами человека (0.5). С 0.6 — двумя сообщениями (экзамен 6.2: вопрос шёл вместе
с деревом и списком «Не названо», человек отвечал на всё сразу — «не знаю» про сроки и «да» в одном сообщении, — и
разговор шёл по кругу): `tree` только показывает дерево и ждёт ответа; любой ответ человека, кроме правки дерева,
модель кладёт дословно в .backlog/vvod/otvet.txt, и `approve … words=@otvet` отдельным сообщением задаёт вопрос
о подтверждении. Ответ на этот вопрос — снова дословно в otvet.txt и `approve`: программа сама решает, согласие ли
это (правило набора: «да» или прямой синоним; «продолжай», «делай как знаешь», «да, но…» — нет), и берёт из тех же
слов, кто подтверждает и на сколько часов. Имя и срок, которых нет в его словах, программа не берёт — спрашивает.

Спецификация — программой (0.6, экзамен 6.2: модель писала её куда придётся или шла к дереву без неё): путь
выбирает `spec`, а `tree` без записанной спецификации прогона отказывает (код 10) и называет команду.

Что инструмент не делает: не создаёт тикеты, не вызывает трекеры и Git, не решает за человека, какое дерево
правильное. Он проверяет форму, хранит подтверждение, которое дал человек, и собирает постановку из подтверждённого.
Пишет только в папку мода в базе `_Моды/intent-to-spec/` (проверки/, подтверждения/, прогоны/) — туда, где её привязал
конвейер (`ПРИВЯЗКИ.json` мода: база могла переехать); привязки нет — в `База-знаний-продукта/_Моды/intent-to-spec/`;
базы знаний нет — в `.intent-to-spec/`.
"""
import csv
import datetime
import hashlib
import json
import os
import re
import shutil
import sys
import time

ВЕРСИЯ = '0.6'
ZDES = os.path.dirname(os.path.abspath(__file__))
ВВОД = os.path.join('.backlog', 'vvod')
# видимая папка документов для людей в рабочей папке (так у всех модулей набора): копия постановки и файла импорта
ДОКУМЕНТЫ = os.path.join('Документы', 'Постановка')
БАЗА = 'База-знаний-продукта'
ПАПКА_МОДА = os.path.join(БАЗА, '_Моды', 'intent-to-spec')
ЗАПАСНАЯ_ПАПКА = '.intent-to-spec'

ТИПЫ_УЗЛОВ = ('epic', 'story', 'task')
СТАТУСЫ_УЗЛА = ('pending', 'created', 'failed', 'skipped')
ПРИОРИТЕТЫ = ('Must', 'Should', 'Could')
МАКС_ЛИСТЬЕВ = 20
МАКС_ЛИСТЬЕВ_НА_STORY = 5
МАКС_ЧАСОВ = 720
# поля узла для постановки людям: что сделать, кто, к какому сроку, как поймём, что готово — со слов человека
# 0.3: и по какой метрике видно результат, откуда берутся её значения (они копятся у регулярного менеджмента)
ПОЛЯ_ПОСТАНОВКИ = ('description', 'owner', 'due', 'done_when', 'metric', 'metric_source')
# промежуточный контроль: [{"date": "ГГГГ-ММ-ДД", "what": "что проверяем"}], не позже срока задачи
КОНТРОЛЬНЫЕ_ТОЧКИ = 'checkpoints'
ТИП_ПО_РУССКИ = {'epic': 'Эпик', 'story': 'История', 'task': 'Задача'}
# колонки импорта — те же, что у поручений Co-CFO, плюс то, что нужно дереву (тип, родитель, зависимости, метка);
# 0.3 — в конец: метрика, откуда значения, контрольные точки и код узла (по нему регулярный менеджмент связывает
# договорённость со спекой); прежние колонки на своих местах
КОЛОНКИ_ИМПОРТА = ('Тип', 'Название', 'Родитель', 'Ответственный', 'Срок', 'Описание', 'Критерий готовности',
                   'Связь с решением', 'Зависит от', 'Метка', 'Метрика', 'Откуда значения', 'Контрольные точки',
                   'Код узла')
ДАТА_ISO = re.compile(r'^\d{4}-\d{2}-\d{2}$')
НЕ_НАЗВАН = 'не назван'


class Отказ(Exception):
    def __init__(self, код, слово, текст=''):
        Exception.__init__(self, текст)
        self.код, self.слово, self.текст = код, слово, текст


def ответ(код, слово, текст):
    """Полный ответ — в файл otvet.md папки мода (по меткам набора), модели — одна строка `SG <код> <слово> <файл>`."""
    п = os.path.join(корень_мода(), 'otvet.md')
    os.makedirs(os.path.dirname(п) or '.', exist_ok=True)
    with open(п, 'w', encoding='utf-8', newline='\n') as f:
        f.write(текст.rstrip() + '\n')
    print('SG %s %s %s' % (код, слово, п.replace(os.sep, '/')))
    return код


def команда():
    """Как модели звать эту программу: в установленном наборе — через run.py ядра (сверка отпечатков)."""
    py = sys.executable.replace('\\', '/')
    мод = os.path.dirname(os.path.dirname(ZDES))                      # tools → код → мод
    run = os.path.join(os.path.dirname(os.path.dirname(мод)), 'backlog', 'tools', 'run.py')  # мод → modules → пакет
    if os.path.isfile(run):
        return '"%s" "%s" %s tools/specgate.py' % (py, run.replace('\\', '/'), os.path.basename(мод))
    return '"%s" "%s"' % (py, os.path.abspath(__file__).replace('\\', '/'))


ТИХО = ('Строку SG, коды, имена программ и команд, файлы и номера требований человеку не показывай: ему — только '
        'слова из меток «СПРОСИ ЧЕЛОВЕКА» и «СКАЖИ ЧЕЛОВЕКУ».')


def спроси(вопрос, затем):
    return 'СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением, без своих добавлений:\n«%s»\n\n%s\n\n%s\n' % (вопрос, затем, ТИХО)


def скажи(текст, затем='Больше ничего не делай.'):
    return 'СКАЖИ ЧЕЛОВЕКУ дословно, одним сообщением:\n«%s»\n\n%s\n\n%s\n' % (текст, затем, ТИХО)


def работа(текст):
    return 'ТВОЯ РАБОТА, человека не спрашивай: %s\n\n%s\n' % (текст, ТИХО)


def дата_людям(s):
    """ГГГГ-ММ-ДД → ДД.ММ.ГГГГ; иное — как есть."""
    д_ = дата_или_нет(s)
    return д_.strftime('%d.%m.%Y') if д_ else (s or '')


def срок_людям(expires_at):
    """Срок подтверждения (UTC в записи) — местным временем машины, без «UTC» и букв формата."""
    try:
        т = datetime.datetime.strptime(expires_at, '%Y-%m-%dT%H:%M:%SZ').replace(tzinfo=datetime.timezone.utc)
    except (TypeError, ValueError):
        return str(expires_at)
    return т.astimezone().strftime('%d.%m.%Y, %H:%M')


ПРИВЯЗКИ = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), 'ПРИВЯЗКИ.json')


def папка_из_привязок(файл=ПРИВЯЗКИ):
    """Папка мода в базе, которую конвейер привязал при встройке или `mod sync` (база могла переехать или зваться
    иначе); нет привязки или папки — None."""
    try:
        with open(файл, encoding='utf-8') as f:
            п = (json.load(f).get('пути') or {}).get('база-мода')
    except (OSError, ValueError, AttributeError):
        return None
    return п if п and os.path.isdir(п) else None


def корень_мода():
    return папка_из_привязок() or (ПАПКА_МОДА if os.path.isdir(БАЗА) else ЗАПАСНАЯ_ПАПКА)


def папка(имя):
    п = os.path.join(корень_мода(), имя)
    os.makedirs(п, exist_ok=True)
    return п


def прочитать_json(путь):
    try:
        with open(путь, encoding='utf-8') as f:
            return json.load(f)
    except OSError as e:
        raise Отказ(12, 'NOFILE', 'Файл недоступен: %s (%s)' % (путь, e.strerror))
    except ValueError as e:
        raise Отказ(10, 'BADJSON', 'Файл %s — не JSON: %s' % (путь, e))


def безопасное_имя(s):
    s = re.sub(r'[^0-9A-Za-zА-Яа-яЁё._-]+', '-', str(s or '')).strip('-')
    return s[:60] or 'без-имени'


# ---------------------------------------------------------------- дерево

def дата_или_нет(s):
    """ГГГГ-ММ-ДД → дата; иное («конец квартала», 2026-02-30) → None."""
    if not isinstance(s, str) or not ДАТА_ISO.match(s):
        return None
    try:
        return datetime.date.fromisoformat(s)
    except ValueError:
        return None


def проверить_точки(n):
    """Контрольные точки узла: список {date: ГГГГ-ММ-ДД, what: что проверяем}; дата настоящая и не позже срока."""
    т = n.get(КОНТРОЛЬНЫЕ_ТОЧКИ)
    if т is None:
        return []
    if not isinstance(т, list):
        return ['%s: checkpoints — список {"date": "ГГГГ-ММ-ДД", "what": "что проверяем"}' % n.get('id')]
    ош, срок = [], дата_или_нет(n.get('due'))
    for i, p in enumerate(т, 1):
        if not isinstance(p, dict) or not str(p.get('what') or '').strip():
            ош.append('%s: контрольная точка %d без what — что проверяем' % (n.get('id'), i))
            continue
        д_ = дата_или_нет(p.get('date'))
        if not д_:
            ош.append('%s: контрольная точка %d — дата ГГГГ-ММ-ДД, а не %r' % (n.get('id'), i, p.get('date')))
        elif срок and д_ > срок:
            ош.append('%s: контрольная точка %s позже срока задачи %s' % (n.get('id'), p.get('date'), n.get('due')))
    return ош


def точки_строкой(n):
    return '; '.join('%s — %s' % (p.get('date'), p.get('what')) for p in n.get(КОНТРОЛЬНЫЕ_ТОЧКИ) or []
                     if isinstance(p, dict))


def проверить_дерево(д):
    """Возвращает (ошибки, предупреждения, сводка). Ошибка блокирует подтверждение, предупреждение — нет."""
    ош, пр = [], []
    if not isinstance(д, dict):
        return ['корень файла — не объект'], [], {}
    change = str(д.get('change_id') or '').strip()
    if not change:
        ош.append('нет change_id')
    маркер = д.get('tracker_marker')
    if маркер is not None and change and маркер != 'spec-' + change:
        ош.append('tracker_marker должен быть spec-%s, а не %s' % (change, маркер))
    if маркер is None:
        пр.append('нет tracker_marker: проверка дублей в трекере будет искать по spec-%s' % (change or '<change-id>'))

    треб = д.get('requirements')
    узлы = д.get('nodes')
    if not isinstance(треб, list) or not треб:
        ош.append('requirements пуст или не список')
        треб = []
    if not isinstance(узлы, list) or not узлы:
        ош.append('nodes пуст или не список')
        узлы = []

    ид_треб = {}
    for r in треб:
        if not isinstance(r, dict) or not r.get('id'):
            ош.append('требование без id: %r' % (r,))
            continue
        if r['id'] in ид_треб:
            ош.append('повтор id требования %s' % r['id'])
        ид_треб[r['id']] = r
        if r.get('priority') not in ПРИОРИТЕТЫ:
            ош.append('%s: priority должен быть одним из %s' % (r['id'], '/'.join(ПРИОРИТЕТЫ)))

    по_ид = {}
    for n in узлы:
        if not isinstance(n, dict) or not n.get('id'):
            ош.append('узел без id: %r' % (n,))
            continue
        if n['id'] in по_ид:
            ош.append('повтор id узла %s' % n['id'])
        по_ид[n['id']] = n
        if n.get('type') not in ТИПЫ_УЗЛОВ:
            ош.append('%s: type должен быть одним из %s' % (n['id'], '/'.join(ТИПЫ_УЗЛОВ)))
        if not str(n.get('title') or '').strip():
            ош.append('%s: нет title' % n['id'])
        ст = n.get('status', 'pending')
        if ст not in СТАТУСЫ_УЗЛА:
            ош.append('%s: status должен быть одним из %s' % (n['id'], '/'.join(СТАТУСЫ_УЗЛА)))
        if n.get('key') and ст != 'created':
            ош.append('%s: ключ тикета есть, а status не created' % n['id'])
        for поле in ПОЛЯ_ПОСТАНОВКИ:  # постановка уходит в файл импорта: только строка, иначе в трекер уедет ['Иван']
            if n.get(поле) is not None and not isinstance(n.get(поле), str):
                ош.append('%s: %s — строка (несколько имён — через запятую в одной строке), а не %s'
                          % (n['id'], поле, type(n.get(поле)).__name__))
        ош += проверить_точки(n)

    эпики = [n for n in по_ид.values() if n.get('type') == 'epic']
    if len(эпики) != 1:
        ош.append('нужен ровно один epic, найдено %d' % len(эпики))
    дети = {}
    for n in по_ид.values():
        p = n.get('parent')
        if n.get('type') == 'epic':
            if p:
                ош.append('%s: у epic не должно быть parent' % n['id'])
            continue
        if not p:
            ош.append('%s: нет parent' % n['id'])
            continue
        if p not in по_ид:
            ош.append('%s: parent %s не найден' % (n['id'], p))
            continue
        тп = по_ид[p].get('type')
        if n.get('type') == 'story' and тп != 'epic':
            ош.append('%s: story может быть только под epic' % n['id'])
        if n.get('type') == 'task' and тп not in ('epic', 'story'):
            ош.append('%s: глубина больше двух уровней — task может быть только под story или epic' % n['id'])
        дети.setdefault(p, []).append(n['id'])

    # листья: задачи и истории без детей
    листья_задач = [n for n in по_ид.values() if n.get('type') in ('task', 'story') and not дети.get(n['id'])]
    if len(листья_задач) > МАКС_ЛИСТЬЕВ:
        ош.append('листовых задач %d, предел %d — предложи разбить change' % (len(листья_задач), МАКС_ЛИСТЬЕВ))
    for n in по_ид.values():
        if n.get('type') == 'story':
            к = [c for c in дети.get(n['id'], []) if по_ид[c].get('type') == 'task']
            if len(к) > МАКС_ЛИСТЬЕВ_НА_STORY:
                ош.append('%s: листовых задач %d, предел на story %d' % (n['id'], len(к), МАКС_ЛИСТЬЕВ_НА_STORY))

    # покрытие
    покрыто = {}
    for n in листья_задач:
        for c in n.get('covers') or []:
            if c not in ид_треб:
                ош.append('%s: covers ссылается на неизвестное требование %s' % (n['id'], c))
            покрыто.setdefault(c, []).append(n['id'])
    for n in по_ид.values():
        if n.get('type') == 'story' and дети.get(n['id']):
            for c in n.get('covers') or []:
                if c not in ид_треб:
                    ош.append('%s: covers ссылается на неизвестное требование %s' % (n['id'], c))
    переопр = {}
    for o in д.get('overrides') or []:
        if not isinstance(o, dict) or not o.get('req'):
            ош.append('override без req: %r' % (o,))
            continue
        if not str(o.get('reason') or '').strip() or not str(o.get('by') or '').strip():
            ош.append('override для %s без причины или автора' % o['req'])
            continue
        переопр[o['req']] = o
    непокрытые = []
    for rid, r in ид_треб.items():
        if r.get('priority') == 'Must' and rid not in покрыто:
            if rid in переопр:
                пр.append('%s (Must) не покрыто задачей: покрытие снято решением %s — %s' % (
                    rid, переопр[rid]['by'], переопр[rid]['reason']))
            else:
                непокрытые.append(rid)
                ош.append('%s (Must) не покрыто ни одной задачей: добавь задачу или зафиксируй override с причиной' % rid)
    for rid in переопр:
        if rid in покрыто:
            пр.append('override для %s лишний: требование покрыто' % rid)
        if rid not in ид_треб:
            ош.append('override ссылается на неизвестное требование %s' % rid)

    # зависимости и циклы
    граф = {}
    for n in по_ид.values():
        for d_ in n.get('depends_on') or []:
            if d_ not in по_ид:
                ош.append('%s: depends_on ссылается на неизвестный узел %s' % (n['id'], d_))
            else:
                граф.setdefault(n['id'], []).append(d_)
    цвет = {}

    def обход(v, путь):
        цвет[v] = 1
        for w in граф.get(v, []):
            if цвет.get(w) == 1:
                ош.append('цикл зависимостей: %s' % ' → '.join(путь + [v, w]))
                return
            if w not in цвет:
                обход(w, путь + [v])
        цвет[v] = 2

    for v in list(граф):
        if v not in цвет:
            обход(v, [])

    # механическое «одно требование — одна история»
    истории = [n for n in по_ид.values() if n.get('type') == 'story']
    if len(истории) >= 3 and len(истории) == len(ид_треб):
        одиночные = [n for n in истории if len(n.get('covers') or []) == 1]
        if len(одиночные) == len(истории) and len({n['covers'][0] for n in одиночные}) == len(истории):
            пр.append('каждая история покрывает ровно одно требование — похоже на механическое правило «1 FR = 1 Story»; '
                      'история должна быть срезом ценности для пользователя')
    for n in истории:
        if not дети.get(n['id']) and not n.get('covers'):
            пр.append('%s: история без задач и без covers' % n['id'])

    сводка = {'требований': len(ид_треб), 'must': sum(1 for r in ид_треб.values() if r.get('priority') == 'Must'),
              'узлов': len(по_ид), 'историй': len(истории), 'листовых_задач': len(листья_задач),
              'непокрытых_must': len(непокрытые), 'снятий_покрытия': len(переопр)}
    return ош, пр, сводка


def канон_дерева(д):
    """Только то, что человек подтверждает: структура, названия, покрытие, зависимости. Без статусов и ключей тикетов."""
    треб = sorted(({'id': r.get('id'), 'priority': r.get('priority'), 'title': r.get('title', '')}
                   for r in д.get('requirements') or []), key=lambda x: str(x['id']))
    узлы = sorted((dict({'id': n.get('id'), 'type': n.get('type'), 'title': n.get('title', ''), 'parent': n.get('parent'),
                         'covers': sorted(n.get('covers') or []), 'depends_on': sorted(n.get('depends_on') or [])},
                        # постановка людям — тоже то, что человек подтверждает; поле входит в хэш, только если названо
                        **{k: n[k] for k in ПОЛЯ_ПОСТАНОВКИ + (КОНТРОЛЬНЫЕ_ТОЧКИ,) if n.get(k)})
                   for n in д.get('nodes') or []), key=lambda x: str(x['id']))
    пер = sorted(({'req': o.get('req'), 'reason': o.get('reason'), 'by': o.get('by')} for o in д.get('overrides') or []),
                 key=lambda x: str(x['req']))
    return {'change_id': д.get('change_id'), 'tracker_marker': д.get('tracker_marker'), 'requirements': треб,
            'nodes': узлы, 'overrides': пер}


def хэш_дерева(д):
    s = json.dumps(канон_дерева(д), ensure_ascii=False, sort_keys=True, separators=(',', ':'))
    return hashlib.sha256(s.encode('utf-8')).hexdigest()


def хэш_файлов(пути):
    """Хэш набора файлов спеки: имя + содержимое с одним видом перевода строк."""
    h = hashlib.sha256()
    for п in sorted(пути):
        try:
            with open(п, 'rb') as f:
                данные = f.read().replace(b'\r\n', b'\n')
        except OSError as e:
            raise Отказ(12, 'NOFILE', 'Файл спеки недоступен: %s (%s)' % (п, e.strerror))
        h.update(п.replace('\\', '/').encode('utf-8') + b'\0' + hashlib.sha256(данные).hexdigest().encode('ascii') + b'\n')
    return h.hexdigest()


def путь_подтверждения(change):
    return os.path.join(папка('подтверждения'), безопасное_имя(change) + '.json')


def записать_подтверждение(д, часов, кто, файлы, сейчас=None):
    ош, _, _ = проверить_дерево(д)
    if ош:
        raise Отказ(10, 'TREEFAIL', 'Дерево не прошло проверку, подтверждение не записано:\n- ' + '\n- '.join(ош))
    try:
        ч = float(часов)
    except (TypeError, ValueError):
        raise Отказ(11, 'USAGE', 'Срок подтверждения — число часов')
    if not 0 < ч <= МАКС_ЧАСОВ:
        raise Отказ(10, 'BADTTL', 'Срок подтверждения — от 0 до %d часов, получено %s' % (МАКС_ЧАСОВ, часов))
    if not str(кто or '').strip():
        raise Отказ(10, 'NOAPPROVER', 'Не названо, кто подтвердил дерево')
    сейчас = сейчас or datetime.datetime.now(datetime.timezone.utc)
    запись = {
        'change_id': д['change_id'], 'tree_hash': хэш_дерева(д), 'spec_files': sorted(файлы),
        'spec_hash': хэш_файлов(файлы) if файлы else None, 'approved_by': кто.strip(),
        'approved_at': сейчас.strftime('%Y-%m-%dT%H:%M:%SZ'), 'ttl_hours': ч,
        'expires_at': (сейчас + datetime.timedelta(hours=ч)).strftime('%Y-%m-%dT%H:%M:%SZ'),
    }
    путь = путь_подтверждения(д['change_id'])
    история = []
    if os.path.isfile(путь):
        try:
            старое = прочитать_json(путь)
            история = (старое.get('история') or []) + [{k: старое.get(k) for k in (
                'tree_hash', 'spec_hash', 'approved_by', 'approved_at', 'expires_at')}]
        except Отказ:
            история = []
    запись['история'] = история
    with open(путь, 'w', encoding='utf-8') as f:
        json.dump(запись, f, ensure_ascii=False, indent=2)
        f.write('\n')
    return путь, запись


def проверить_подтверждение(д, сейчас=None):
    """Возвращает (слово, подробность). VALID — можно создавать тикеты; остальное — нужно новое подтверждение."""
    сейчас = сейчас or datetime.datetime.now(datetime.timezone.utc)
    путь = путь_подтверждения(д.get('change_id'))
    if not os.path.isfile(путь):
        return 'NO_APPROVAL', 'подтверждения нет'
    з = прочитать_json(путь)
    if з.get('tree_hash') != хэш_дерева(д):
        return 'TREE_CHANGED', 'дерево изменено после подтверждения'
    файлы = з.get('spec_files') or []
    if файлы and хэш_файлов(файлы) != з.get('spec_hash'):
        return 'SPEC_CHANGED', 'спека изменена после подтверждения'
    истекает = datetime.datetime.strptime(з['expires_at'], '%Y-%m-%dT%H:%M:%SZ').replace(tzinfo=datetime.timezone.utc)
    if сейчас > истекает:
        return 'EXPIRED', 'срок подтверждения истёк %s' % з['expires_at']
    return 'VALID', 'подтвердил %s, действует до %s' % (з.get('approved_by'), з['expires_at'])


# ---------------------------------------------------------------- слова человека: согласие, имя, срок

# Одно правило набора (backlog/tests/soglasie_sluchai.json): согласие — «да» или прямой синоним; «продолжай», «ок»,
# «делай как знаешь», «да, но…», «наверное да» — нет. Ответ на вопрос о дереве — одной фразой, поэтому «да» ищется
# среди её частей, а оговорка в любой части («но», «только», «если», «нет») снимает согласие.
ДА = ('да', 'согласен', 'согласна', 'подтверждаю', 'утверждаю')
РХ_ДА = re.compile(r'^(?:да|подтверждаю|утверждаю|согласен|согласна)(?:\s+(?:дерево|его|все|целиком|полностью))*$')
РХ_ОГОВОРКА = re.compile(r'^(?:но|только|если|кроме|без|сначала|пока|после|нет|не|а|хотя|наверное|вроде|ну|может|'
                         r'потом|давай|ладно|ок|окей|продолжай|делай)(?![\w])')
РХ_ПОТОМ = re.compile(r'(?<![\w])(?:потом|позже|попозже|не сейчас|пока нет|отложим|отложи|в другой раз|завтра)(?![\w])')
РХ_ПРАВКА = re.compile(r'(?<![\w])(?:нет|не так|неверно|поправ\w*|исправ\w*|измени\w*|убер\w*|убра\w*|добав\w*|'
                       r'замени\w*|перенес\w*|раздели\w*|объедини\w*|переименуй\w*)(?![\w])')
# ответ, написанный за человека: слова о нём, а не его собственные (так же ловит Co-CFO)
РХ_НЕ_ЕГО = re.compile(r'(?i)(?<![\w])(?:человек|пользовател|собеседник)\w*\s+(?:уже\s+|не\s+)?(?:сказал|назвал|ответил|'
                       r'подтвердил|согласил|попросил|просил|хочет|разрешил|выбрал|решил|дал)\w*|'
                       r'(?:со\s+слов|по\s+словам|от\s+имени)\s+(?:человек|пользовател)\w*')
НЕ_ИМЯ = {
    'да', 'нет', 'ок', 'окей', 'продолжай', 'давай', 'дальше', 'го', 'не', 'знаю', 'скажу', 'я', 'мы', 'он', 'она',
    'они', 'вы', 'ты', 'кто', 'никто', 'аноним', 'неизвестно', 'менеджер', 'директор', 'начальник', 'главный',
    'инженер', 'технолог', 'мастер', 'руководитель', 'заместитель', 'зам', 'специалист', 'оператор', 'наладчик',
    'бухгалтер', 'экономист', 'контролер', 'кладовщик', 'механик', 'энергетик', 'диспетчер', 'генеральный',
    'коммерческий', 'финансовый', 'технический', 'исполнительный', 'старший', 'ведущий', 'сменный', 'слесарь',
    'токарь', 'фрезеровщик', 'закупщик', 'снабженец', 'логист', 'юрист', 'аналитик', 'администратор', 'владелец',
    'собственник', 'сотрудник', 'коллега', 'клиент', 'заказчик', 'поставщик', 'пользователь', 'человек', 'отдел',
    'цех', 'цеха', 'производства', 'качества', 'качеству', 'согласен', 'согласна', 'подтверждаю', 'утверждаю',
    'срок', 'дерево', 'часа', 'часов', 'потом', 'ладно', 'пока'}
# «Подтверждает Белов Сергей», «Это Белов Сергей» — слово перед именем не часть имени
ПЕРЕД_ИМЕНЕМ = {'подтверждает', 'подтвердил', 'подтвердила', 'подтверждаю', 'утверждает', 'утверждаю', 'это', 'я',
                'кто', 'подтверждающий', 'подпись', 'от'}
СЛОВО_ИМЕНИ = re.compile(r'^[А-ЯЁA-Z][а-яёa-z]+(?:-[А-ЯЁA-Z][а-яёa-z]+)?$')
ИНИЦИАЛ = re.compile(r'^[А-ЯЁA-Z]\.$')


def голо(текст):
    т = str(текст or '').strip().strip('«»"\'').strip().lower().replace('ё', 'е')
    т = re.sub(r'[.!\s]+$', '', т)
    return re.sub(r'\s+', ' ', т)


def согласие(текст):
    """Голое «да» или прямой синоним — правило набора для одного ответа."""
    return голо(текст) in ДА


def имя(текст):
    """Фамилия и имя (или фамилия с инициалами) живого человека; после запятой — что угодно (должность)."""
    т = str(текст or '').strip().strip('«»"\'').strip()
    голова = re.split(r'[,;(]|\s[—–-]\s', т, maxsplit=1)[0].strip()
    голова = re.sub(r'([А-ЯЁA-Z]\.)(?=[А-ЯЁA-Z]\.)', r'\1 ', голова)
    ток = голова.split()
    while ток and ток[0].lower().replace('ё', 'е').strip('.:') in ПЕРЕД_ИМЕНЕМ:
        ток = ток[1:]
    if not 2 <= len(ток) <= 4:
        return None
    if any(w.lower().replace('ё', 'е').strip('.') in НЕ_ИМЯ for w in ток):
        return None
    слова = [w for w in ток if СЛОВО_ИМЕНИ.match(w)]
    иниц = [w for w in ток if ИНИЦИАЛ.match(w)]
    if len(слова) + len(иниц) != len(ток) or not слова or not (len(слова) >= 2 or иниц):
        return None
    return ' '.join(ток)


def часы_из_слов(т):
    """Срок подтверждения в часах из слов человека: «72 часа», «24 ч», «3 суток», «сутки», «неделю»; иначе None.
    Два разных срока в одних словах — None: программа переспросит."""
    т = т.lower().replace('ё', 'е')
    нашлось = [float(x.replace(',', '.')) for x in re.findall(r'(\d+(?:[.,]\d+)?)\s*(?:час|ч\b)', т)]
    нашлось += [float(x) * 24 for x in re.findall(r'(\d+)\s*(?:сут|дн|ден)', т)]
    if not нашлось:
        if re.search(r'(?<![\w])(?:одни\s+)?сутки(?![\w])', т):
            нашлось = [24.0]
        elif re.search(r'(?<![\w])(?:одну\s+)?недел[юяи](?![\w])', т):
            нашлось = [168.0]
    return нашлось[0] if len(set(нашлось)) == 1 else None


def разобрать_ответ(слова):
    """Слова человека на вопрос о дереве → {'исход': да|нет_да|потом|правка, 'часов', 'кто'}."""
    т = str(слова or '').strip()
    части = [x.strip() for x in re.split(r'[.,;!\n]+', т) if x.strip()]
    голые = [голо(x) for x in части]
    да = '?' not in т and any(РХ_ДА.match(x) for x in голые)
    if да and any(РХ_ОГОВОРКА.match(x) for x in голые if not РХ_ДА.match(x)):
        да = False
    # имя ищется и в частях по запятым: «Сидоренко О. П.» с точками инициалов при делении по точкам распалось бы
    кандидаты = [x.strip() for x in re.split(r'[,;!\n]+', т) if x.strip()] + части
    кто = next((и for и in (имя(x) for x in кандидаты) if и), None)
    итог = {'часов': часы_из_слов(т), 'кто': кто}
    if РХ_ПОТОМ.search(голо(т)) and not да:
        итог['исход'] = 'потом'
    elif РХ_ПРАВКА.search(голо(т)):
        итог['исход'] = 'правка'
    else:
        итог['исход'] = 'да' if да else 'нет_да'
    return итог


# ---------------------------------------------------------------- дерево словами и вопрос о подтверждении

def пробелы_узла(n):
    """Что у узла не названо — словами постановки (эпику не нужны ответственный, срок, готовность и точки)."""
    эпик = n.get('type') == 'epic'
    нет = [имя_ for поле, имя_ in (('owner', 'ответственный'), ('due', 'срок'), ('done_when', 'критерий готовности'))
           if not n.get(поле) and not эпик]
    нет += ['метрика'] if not n.get('metric') else []
    нет += ['откуда значения метрики'] if n.get('metric') and not n.get('metric_source') else []
    нет += ['контрольные точки'] if not эпик and not n.get(КОНТРОЛЬНЫЕ_ТОЧКИ) else []
    return нет


def точки_людям(n):
    return '; '.join('%s — %s' % (дата_людям(p.get('date')), p.get('what')) for p in n.get(КОНТРОЛЬНЫЕ_ТОЧКИ) or []
                     if isinstance(p, dict))


ОБЩИЕ_ПОЛЯ = (('done_when', 'готово, когда'), ('metric', 'метрика'), ('metric_source', 'значения метрики'),
              ('точки', 'контрольные точки'))


def поле_людям(n, поле):
    return точки_людям(n) if поле == 'точки' else str(n.get(поле) or '')


def дерево_словами(д):
    """Дерево для человека: без кодов узлов и номеров требований; одинаковое у всех задач — одной строкой."""
    узлы = порядок_узлов(д)
    задачи = [n for _, n in узлы if n.get('type') != 'epic']
    общее = {}
    for поле, _ in ОБЩИЕ_ПОЛЯ:
        зн = {поле_людям(n, поле) for n in задачи}
        if len(задачи) > 1 and len(зн) == 1 and '' not in зн:
            общее[поле] = зн.pop()
    стр = []
    for уровень, n in узлы:
        if n.get('type') == 'epic':
            с = 'Изменение «%s»' % n.get('title', '')
            доп = []
            if n.get('owner'):
                доп.append('отвечает %s' % n['owner'])
            if n.get('metric'):
                доп.append('метрика — %s' % n['metric'] + (' (значения — %s)' % n['metric_source']
                                                             if n.get('metric_source') else ''))
            стр.append(с + (': ' + '; '.join(доп) if доп else ''))
            continue
        с = '%s— %s: отвечает %s; срок %s' % ('   ' * max(уровень - 1, 0), n.get('title', ''),
                                               n.get('owner') or НЕ_НАЗВАН, дата_людям(n.get('due')) or НЕ_НАЗВАН)
        for поле, подпись in ОБЩИЕ_ПОЛЯ:
            if поле not in общее and поле_людям(n, поле):
                с += '; %s %s' % (подпись, поле_людям(n, поле)) if поле == 'done_when' else \
                    '; %s — %s' % (подпись, поле_людям(n, поле))
        стр.append(с)
    if общее:
        стр.append('')
        стр.append('У всех задач: ' + '; '.join(
            ('%s %s' % (подпись, общее[поле])) if поле == 'done_when' else '%s — %s' % (подпись, общее[поле])
            for поле, подпись in ОБЩИЕ_ПОЛЯ if поле in общее) + '.')
    пробелы = {}
    for n in [n for _, n in узлы]:
        for что in пробелы_узла(n):
            пробелы.setdefault(что, []).append(n)
    if пробелы:
        стр += ['', 'Не названо (так и будет написано в постановке, я ничего не подставляю):']
        for что, кого in пробелы.items():
            if len(кого) == len(задачи) and all(n.get('type') != 'epic' for n in кого):
                стр.append('— %s — у всех задач' % что)
            else:
                имена = ['«%s»' % n.get('title', '') for n in кого]
                стр.append('— %s — у %s' % (что, ', '.join(имена[:5]) + (' и ещё %d' % (len(имена) - 5)
                                                                         if len(имена) > 5 else '')))
    return '\n'.join(стр)


def срок_из_настроек():
    """Срок подтверждения дерева из настроек мода (`подтверждение_дерева.ttl_часов`), если его назвал человек."""
    try:
        with open(os.path.join(корень_мода(), 'настройки.json'), encoding='utf-8') as f:
            з = json.load(f)['подтверждение_дерева']['ttl_часов']['значение']
        ч = float(з)
    except (OSError, ValueError, KeyError, TypeError):
        return None
    return ч if 0 < ч <= МАКС_ЧАСОВ else None


def часов_словами(ч):
    return ('%g' % ч).replace('.', ',')


def путь_вопроса(change):
    return os.path.join(папка('проверки'), безопасное_имя(change) + '-вопрос.json')


def прочитать_вопрос(change):
    п = путь_вопроса(change)
    if not os.path.isfile(п):
        return None
    try:
        with open(п, encoding='utf-8') as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def записать_вопрос(change, в):
    в['asked'] = time.time()
    with open(путь_вопроса(change), 'w', encoding='utf-8', newline='\n') as f:
        json.dump(в, f, ensure_ascii=False, indent=2)
        f.write('\n')


def просьба_ответа(файл):
    нужно = [] if срок_из_настроек() else ['на сколько часов действует подтверждение']
    return ('Подтверждаете дерево целиком? Ответьте «да» и назовите, кто подтверждает (фамилия и имя)%s. '
            'Если нужно что-то поправить — скажите что; решить позже — скажите «потом».%s' % (
                ', и ' + нужно[0] if нужно else '',
                ' Подтверждение будет действовать %s ч — так записано в настройках.' % часов_словами(срок_из_настроек())
                if not нужно else ''))


def затем_ответ(файл):
    return ('Жди ответа человека. Его слова дословно — в .backlog/vvod/otvet.txt рабочей папки (своим инструментом '
            'записи файла), затем: %s approve %s words=@otvet [файлы спеки через пробел, если они есть]. Отвечать за '
            'человека и решать за него нельзя: «продолжай», «делай как знаешь» — тоже его ответ, запиши его как есть; '
            'согласие ли это, решит программа.' % (команда(), файл))


def показ_дерева(д, начало='Дерево задач проверено, ошибок нет:'):
    """Первое сообщение: дерево и «Не названо», без вопроса о подтверждении — он придёт следующим (0.6)."""
    return ('%s\n\n%s\n\nПосмотрите его. Если нужно что-то поправить или дописать — скажите что. Если всё так — '
            'напишите «дальше», и следующим сообщением я спрошу, подтверждаете ли вы дерево.' % (начало, дерево_словами(д)))


def затем_показ(файл):
    return ('Вопрос о подтверждении сам не задавай и к тексту ничего не добавляй. Жди ответа человека. Назвал правку '
            '(переименовать, убрать, добавить, назвал срок, ответственного, метрику) — внеси её в %s и снова позови '
            'tree. Любой другой ответ («дальше», «понятно», «не знаю», «потом») — его слова дословно в '
            '.backlog/vvod/otvet.txt рабочей папки (своим инструментом записи файла), затем: %s approve %s words=@otvet '
            '[файлы спеки через пробел, если они есть]: программа сама задаст вопрос о подтверждении.'
            % (файл, команда(), файл))


def показать(д, файл, файлы=(), начало='Дерево задач проверено, ошибок нет:'):
    # подтверждение привязано и к записанной спецификации: её правка после «да» делает его недействительным
    записать_вопрос(д['change_id'], {'tree_hash': хэш_дерева(д), 'спрошено': False, 'согласие': False, 'часов': None,
                                     'кто': None, 'файлы': list(файлы) or файлы_спеки(д['change_id']), 'не_да': 0})
    return ответ(0, 'SHOW', скажи(показ_дерева(д, начало), затем_показ(файл)))


# ---------------------------------------------------------------- линтер секретов

ЗАМЕНИТЕЛИ = (
    re.compile(r'^<'), re.compile(r'^\{\{'), re.compile(r'^no-check$', re.I), re.compile(r'^\$\{?[A-Za-z_][A-Za-z0-9_]*\}?$'), re.compile(r'^\{\{.*\}\}$'),
    re.compile(r'^%[A-Za-z_][A-Za-z0-9_]*%$'), re.compile(r'^[A-Z][A-Z0-9_]{2,}$'), re.compile(r'^[*•x×]{3,}$', re.I),
    re.compile(r'^(null|none|true|false|\.\.\.|…|env|secret-store|из|пример|значение|placeholder)$', re.I),
)
ПРАВИЛА_СЕКРЕТОВ = (
    ('пара «имя = значение»', re.compile(
        r'(?i)\b(?:password|passwd|pwd|pass|token|secret|api[_-]?key|apikey|access[_-]?key|private[_-]?key)\b["\']?\s*[:=]\s*["\']?([^\s"\',;})]+)')),
    ('заголовок Authorization', re.compile(r'(?i)authorization\s*:\s*(?:bearer|basic)\s+([^\s"\']+)')),
    ('учётные данные в адресе', re.compile(r'[A-Za-z][A-Za-z0-9+.-]*://[^/\s:@]+:([^/\s@]+)@')),
    ('закрытый ключ', re.compile(r'(-----BEGIN [A-Z ]*PRIVATE KEY-----)')),
    ('токен известного вида', re.compile(r'\b(ghp_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,}|'
                                         r'eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,})')),
)
РАСШИРЕНИЯ = ('.md', '.json', '.yaml', '.yml', '.txt', '.py', '.sh', '.env', '.ini', '.cfg', '.toml', '.csv')


def похоже_на_замену(v):
    v = v.strip().strip('"\'`')
    if len(v) < 6:
        return True
    return any(р.match(v) for р in ЗАМЕНИТЕЛИ)


def найти_секреты_в_тексте(текст):
    """[(номер строки, вид)] — значения не возвращаются."""
    н = []
    for i, строка in enumerate(текст.splitlines(), 1):
        for вид, р in ПРАВИЛА_СЕКРЕТОВ:
            for m in р.finditer(строка):
                значение = m.group(1)
                if вид in ('закрытый ключ', 'токен известного вида') or not похоже_на_замену(значение):
                    н.append((i, вид))
                    break
    return н


def собрать_файлы(пути):
    итог = []
    for п in пути:
        if os.path.isdir(п):
            for корень, папки, файлы in os.walk(п):
                папки[:] = [d for d in папки if d not in ('.git', '__pycache__', 'node_modules', '.bz')]
                for ф in sorted(файлы):
                    if ф.lower().endswith(РАСШИРЕНИЯ) or ф == '.env':
                        итог.append(os.path.join(корень, ф))
        elif os.path.isfile(п):
            итог.append(п)
        else:
            raise Отказ(12, 'NOFILE', 'Путь недоступен: %s' % п)
    return итог


def проверить_секреты(пути):
    находки = []
    for п in собрать_файлы(пути):
        try:
            if os.path.getsize(п) > 2 * 1024 * 1024:
                continue
            with open(п, encoding='utf-8', errors='replace') as f:
                текст = f.read()
        except OSError:
            continue
        for номер, вид in найти_секреты_в_тексте(текст):
            находки.append((п, номер, вид))
    return находки


# ---------------------------------------------------------------- команды

def дата():
    return datetime.date.today().isoformat()


# ---------------------------------------------------------------- спецификация прогона

ЧЕРНОВИК_СПЕКИ = os.path.join(ВВОД, 'spec.md')
ЗАПИСАНО = 'записано.json'
CHANGE_ID = re.compile(r'^[a-z0-9][a-z0-9-]{1,59}$')
РХ_FR = re.compile(r'\bFR-\d+')


def папка_прогона(change):
    return os.path.join(папка('прогоны'), безопасное_имя(change))


def файлы_спеки(change):
    """Записанная спецификация прогона: файлы из записано.json (их отметил `spec`) или документ в просмотр/ с
    требованиями FR-…; нет — []."""
    к = папка_прогона(change)
    try:
        with open(os.path.join(к, ЗАПИСАНО), encoding='utf-8') as f:
            ф = [x for x in json.load(f).get('файлы') or [] if isinstance(x, str)]
        if ф and all(os.path.isfile(x) for x in ф):
            return ф
    except (OSError, ValueError, AttributeError):
        pass
    п = os.path.join(к, 'просмотр')
    итог = []
    for имя_ in sorted(os.listdir(п)) if os.path.isdir(п) else []:
        x = os.path.join(п, имя_)
        if имя_.endswith('.md') and os.path.isfile(x):
            with open(x, encoding='utf-8', errors='replace') as f:
                if РХ_FR.search(f.read()):
                    итог.append(x)
    return итог


def нет_спеки(change):
    return работа(
        'спецификации прогона «%s» ещё нет — дерево строится только по записанной спецификации. Сначала покажи '
        'человеку, что будет записано, и получи его отдельное «да» на запись. Затем текст спецификации (требования '
        'FR-… со сценариями) — своим инструментом записи файла в .backlog/vvod/spec.md и позови %s spec %s: путь '
        'выберет программа. Есть SDD-фреймворк — запиши файлы по его правилам и позови %s spec %s <файлы>.'
        % (change, команда(), change, команда(), change))


def команда_spec(арг):
    if not арг or not CHANGE_ID.match(арг[0]):
        raise Отказ(11, 'USAGE', 'spec <change-id> [файлы фреймворка …] — change-id латиницей в kebab-case; без '
                    'файлов текст спецификации берётся из %s.' % ЧЕРНОВИК_СПЕКИ.replace(os.sep, '/'))
    change, файлы = арг[0], арг[1:]
    if not файлы:
        if not os.path.isfile(ЧЕРНОВИК_СПЕКИ):
            raise Отказ(12, 'NOFILE', 'нет %s — запиши в него текст спецификации своим инструментом записи файла и '
                        'повтори команду.' % ЧЕРНОВИК_СПЕКИ.replace(os.sep, '/'))
        источники = [ЧЕРНОВИК_СПЕКИ]
    else:
        источники = собрать_файлы(файлы)
    тексты = {}
    for п in источники:
        with open(п, 'rb') as f:
            тексты[п] = f.read().decode('utf-8-sig', errors='replace')
    if not РХ_FR.search('\n'.join(тексты.values())):
        return ответ(10, 'NOFR', работа('в спецификации нет требований с номерами FR-…: допиши их со сценариями '
                                         '(«дано / когда / тогда») и снова позови spec. Ничего не записано.'))
    находки = [(os.path.basename(п), н, вид) for п, т in тексты.items() for н, вид in найти_секреты_в_тексте(т)]
    if находки:
        return ответ(10, 'FOUND', скажи(
            'В спецификации похоже на пароль или ключ: %s. Значение я не показываю. Уберите его — ключи хранятся '
            'только в переменных окружения. Пока он там, спецификацию не записываю.' % '; '.join(
                '«%s», строка %d (%s)' % х for х in находки[:10])))
    к = папка_прогона(change)
    if not файлы:
        os.makedirs(os.path.join(к, 'просмотр'), exist_ok=True)
        путь = os.path.join(к, 'просмотр', 'спецификация.md')
        with open(путь, 'w', encoding='utf-8', newline='\n') as f:
            f.write(тексты[ЧЕРНОВИК_СПЕКИ].rstrip() + '\n')
        os.remove(ЧЕРНОВИК_СПЕКИ)
        заголовок = next((с[2:].strip() for с in тексты[ЧЕРНОВИК_СПЕКИ].splitlines() if с.startswith('# ')), change)
        заголовок = re.sub(r'^[Сс]пецификаци[яи]\W*', '', заголовок) or change    # не «спецификация-Спецификация-…»
        os.makedirs(ДОКУМЕНТЫ, exist_ok=True)
        док = os.path.join(ДОКУМЕНТЫ, 'спецификация-%s.md' % безопасное_имя(заголовок)[:50].rstrip('-'))
        shutil.copyfile(путь, док)
        записано, где = [путь], 'Копия — в папке «Документы», раздел «Постановка», файл «%s».' % os.path.basename(док)
    else:
        записано, где = [os.path.abspath(п) for п in источники], 'Файлы — там, где их держит ваш репозиторий.'
    os.makedirs(к, exist_ok=True)
    with open(os.path.join(к, ЗАПИСАНО), 'w', encoding='utf-8', newline='\n') as f:
        json.dump({'change_id': change, 'файлы': записано, 'дата': дата()}, f, ensure_ascii=False, indent=2)
        f.write('\n')
    return ответ(0, 'OK', работа(
        'спецификация записана. Человеку словами: «Спецификация записана. %s» Если он уже просил задачи — '
        'переходи к дереву задач (%s tree <decomposition.json>); если нет — спроси, раскладывать ли её на задачи.'
        % (где, команда())))


def команда_tree(арг):
    if len(арг) != 1:
        raise Отказ(11, 'USAGE', 'tree <decomposition.json>')
    д = прочитать_json(арг[0])
    if isinstance(д, dict) and isinstance(д.get('change_id'), str) and not файлы_спеки(д['change_id']):
        return ответ(10, 'NOSPEC', нет_спеки(д['change_id']))
    ош, пр, св = проверить_дерево(д)
    стр = ['# Проверка дерева задач · %s' % (д.get('change_id') if isinstance(д, dict) else '?'), '',
           'Дата: %s · файл: %s' % (дата(), арг[0]), '',
           'Сводка: ' + ', '.join('%s — %s' % (k, v) for k, v in св.items()), '']
    стр.append('## Ошибки (блокируют подтверждение)')
    стр += ['- ' + e for e in ош] or ['- нет']
    стр += ['', '## Предупреждения']
    стр += ['- ' + e for e in пр] or ['- нет']
    if not ош:
        стр += ['', 'Хэш дерева: `%s`' % хэш_дерева(д)]
    путь = os.path.join(папка('проверки'), '%s-дерево-%s.md' % (безопасное_имя(д.get('change_id') if isinstance(д, dict) else ''), дата()))
    with open(путь, 'w', encoding='utf-8') as f:
        f.write('\n'.join(стр) + '\n')
    if ош:
        return ответ(10, 'FAIL', работа(
            'дерево не прошло проверку, подтверждать его пока нечего:\n- %s\n\nИсправь %s по списку и снова позови '
            'tree. Обязательное требование без задачи снимает только человек: спроси его словами, какое требование '
            '(его название, без номера) не закрыто ни одной задачей — добавить задачу или оставить без неё и почему.'
            % ('\n- '.join(ош), арг[0])))
    слово, текст = проверить_подтверждение(д)
    if слово == 'VALID':
        з = прочитать_json(путь_подтверждения(д['change_id']))
        return ответ(0, 'APPROVED', работа(
            'дерево уже подтверждено в этом виде (%s, до %s) — второй раз не спрашивай. Дальше — постановка: %s '
            'export %s.' % (з.get('approved_by'), срок_людям(з.get('expires_at')), команда(), арг[0])))
    return показать(д, арг[0])


def команда_hash(арг):
    if len(арг) != 1:
        raise Отказ(11, 'USAGE', 'hash <decomposition.json>')
    д = прочитать_json(арг[0])
    х = хэш_дерева(д)
    print(х)
    return ответ(0, 'OK', работа('хэш дерева: %s' % х))


def слова_человека(значение):
    """words=@otvet → (текст, путь) файла .backlog/vvod/otvet.txt рабочей папки (его пишет модель своим инструментом)."""
    м = re.match(r'^words=@([A-Za-z][A-Za-z0-9_-]{0,39})$', значение or '')
    if not м:
        raise Отказ(11, 'USAGE', 'words=@<имя> — ответ человека дословно в .backlog/vvod/<имя>.txt')
    п = os.path.join(ВВОД, м.group(1) + '.txt')
    try:
        with open(п, 'rb') as f:
            return f.read().decode('utf-8-sig').strip(), п
    except OSError:
        raise Отказ(12, 'NOFILE', 'нет файла %s — запиши в него ответ человека дословно своим инструментом записи '
                    'файла и повтори команду.' % п.replace(os.sep, '/'))


def команда_approve(арг):
    if not арг or not any(a.startswith('words=') for a in арг[1:]):
        raise Отказ(11, 'USAGE', 'approve <decomposition.json> words=@otvet [файлы спеки …]. Подтверждение дерева — '
                    'только словами человека: сначала tree <decomposition.json> — программа даст вопрос, его ответ '
                    'дословно — в .backlog/vvod/otvet.txt.')
    файл = арг[0]
    слова_арг = next(a for a in арг[1:] if a.startswith('words='))
    файлы = [a for a in арг[1:] if not a.startswith('words=')]
    д = прочитать_json(файл)
    ош, _, _ = проверить_дерево(д)
    if ош:
        raise Отказ(10, 'TREEFAIL', 'Дерево не прошло проверку, подтверждение не записано:\n- ' + '\n- '.join(ош))
    в = прочитать_вопрос(д['change_id'])
    if not в:
        raise Отказ(10, 'NOQUESTION', 'человеку ещё не показано это дерево: сначала %s tree %s — программа даст '
                    'вопрос о подтверждении.' % (команда(), файл))
    слова, путь_слов = слова_человека(слова_арг)
    try:
        if os.path.getmtime(путь_слов) < в.get('asked', 0) - 1:
            raise Отказ(10, 'OLD', 'ответ в %s записан раньше вопроса — это не ответ на него. Задай человеку вопрос '
                        'программы и запиши его новый ответ.' % путь_слов.replace(os.sep, '/'))
    finally:
        try:                                    # ответ прочитан — второй раз он не пойдёт
            os.remove(путь_слов)
        except OSError:
            pass
    if РХ_НЕ_ЕГО.search(слова):
        raise Отказ(10, 'NOTHIS', 'в файле ответа — пересказ о человеке («%s»), а не его слова. Запиши его ответ '
                    'дословно, как он его написал.' % слова[:80])
    if в.get('tree_hash') != хэш_дерева(д):            # дерево поменяли после вопроса: «да» было на другое дерево
        return показать(д, файл, файлы, 'Дерево изменилось после того, как я его показал, поэтому показываю его '
                                        'заново:')
    в['файлы'] = файлы or в.get('файлы') or []
    if not в.get('спрошено', True):     # 0.6: дерево показано, вопрос — отдельным сообщением, только теперь
        if РХ_ПОТОМ.search(голо(слова)) and not re.search(r'(?<![\w])не знаю', голо(слова)):
            os.remove(путь_вопроса(д['change_id']))
            return ответ(0, 'LATER', скажи('Хорошо. Дерево пока не подтверждено, и задачи людям не поставлены. Когда '
                                           'решите — скажите, и я покажу дерево снова.'))
        в['спрошено'] = True
        записать_вопрос(д['change_id'], в)
        return ответ(0, 'ASK', спроси(просьба_ответа(файл), затем_ответ(файл)))
    р = разобрать_ответ(слова)
    if р['исход'] == 'потом':
        os.remove(путь_вопроса(д['change_id']))
        return ответ(0, 'LATER', скажи('Хорошо. Дерево пока не подтверждено, и задачи людям не поставлены. Когда '
                                       'решите — скажите, и я покажу дерево снова.'))
    if р['исход'] == 'правка':
        os.remove(путь_вопроса(д['change_id']))
        return ответ(0, 'FIX', работа(
            'человек не подтвердил дерево, его слова: «%s». Если он назвал правку — внеси её в %s и снова позови '
            'tree: программа покажет новое дерево и спросит заново. Если не назвал — спроси его одним вопросом, что '
            'поправить. Подтверждение не записано.' % (слова[:300], файл)))
    if р['исход'] == 'да':
        в['согласие'] = True
    elif not (в.get('согласие') and (р['часов'] or р['кто'])):
        в['не_да'] = в.get('не_да', 0) + 1
        записать_вопрос(д['change_id'], в)
        return ответ(0, 'ASK', спроси(
            'Ваш ответ «%s» — не «да», поэтому дерево не подтверждено. Подтверждаете его вы сами: без вашего «да» '
            'задачи людям не ставятся. %s' % (слова[:80], просьба_ответа(файл)), затем_ответ(файл)))
    в['часов'] = р['часов'] or в.get('часов')
    в['кто'] = р['кто'] or в.get('кто')
    часов = в['часов'] or срок_из_настроек()
    нужно = []
    if not в['кто']:
        нужно.append('кто подтверждает — фамилия и имя')
    if not часов:
        нужно.append('на сколько часов действует подтверждение — числом часов')
    elif not 0 < часов <= МАКС_ЧАСОВ:
        нужно.append('на сколько часов действует подтверждение — не больше %d часов' % МАКС_ЧАСОВ)
        в['часов'] = None
    if нужно:
        записать_вопрос(д['change_id'], в)
        return ответ(0, 'ASK', спроси('Ваше «да» записал. Назовите ещё: %s.' % '; '.join(нужно), затем_ответ(файл)))
    путь, з = записать_подтверждение(д, часов, в['кто'], в['файлы'])
    os.remove(путь_вопроса(д['change_id']))
    return ответ(0, 'OK', работа(
        'подтверждение записано: дерево подтвердил %s, действует %s ч — до %s. Если человек просил поставить задачи '
        'людям — узнай, где ведут задачи (настройки, `трекер.системы`; нет — спроси), и позови %s export %s: '
        'программа соберёт постановку и даст текст человеку. Если не просил — скажи ему словами: «Дерево подтверждено: '
        '%s, до %s».' % (з['approved_by'], часов_словами(часов), срок_людям(з['expires_at']), команда(), файл,
                         з['approved_by'], срок_людям(з['expires_at']))))


ПОЧЕМУ_НЕТ = {'NO_APPROVAL': 'дерево ещё не подтверждено', 'TREE_CHANGED': 'дерево изменилось после подтверждения',
              'SPEC_CHANGED': 'спецификация изменилась после подтверждения дерева',
              'EXPIRED': 'срок подтверждения дерева истёк'}


def команда_verify(арг):
    if len(арг) != 1:
        raise Отказ(11, 'USAGE', 'verify <decomposition.json>')
    д = прочитать_json(арг[0])
    слово, текст = проверить_подтверждение(д)
    if слово == 'VALID':
        з = прочитать_json(путь_подтверждения(д['change_id']))
        return ответ(0, слово, работа('подтверждение действует: %s, до %s.' % (
            з.get('approved_by'), срок_людям(з.get('expires_at')))))
    return ответ(10, слово, работа(
        '%s — нужно новое подтверждение. Позови %s tree %s: программа покажет дерево и даст вопрос человеку. Человеку '
        'словами: «%s, поэтому спрошу о нём заново».' % (ПОЧЕМУ_НЕТ.get(слово, текст), команда(), арг[0],
                                                         ПОЧЕМУ_НЕТ.get(слово, текст).capitalize())))


def команда_lint(арг):
    if not арг:
        raise Отказ(11, 'USAGE', 'lint <файл или папка> [ещё …]')
    находки = проверить_секреты(арг)
    стр = ['# Поиск секретов · %s' % дата(), '', 'Проверено: %s' % ', '.join(арг), '',
           'Значения в отчёт не попадают — только файл, строка и вид находки.', '']
    стр += ['- %s:%d — %s' % н for н in находки] or ['Находок нет.']
    путь = os.path.join(папка('проверки'), 'секреты-%s.md' % дата())
    with open(путь, 'w', encoding='utf-8') as f:
        f.write('\n'.join(стр) + '\n')
    if not находки:
        return ответ(0, 'OK', работа('паролей и ключей в файлах нет — запись можно продолжать. Человеку об этой '
                                     'проверке — разве что словами: «проверил: паролей и ключей в файлах нет».'))
    return ответ(10, 'FOUND', скажи(
        'В файлах спецификации похоже на пароль или ключ: %s. Значение я не показываю. Уберите его из файла — ключи '
        'хранятся только в переменных окружения. Пока он там, спецификацию не записываю.' % '; '.join(
            '«%s», строка %d (%s)' % (os.path.basename(ф), н, вид) for ф, н, вид in находки[:10])))


def порядок_узлов(д):
    """Узлы в порядке дерева: корень, под ним его дети (в порядке файла) — как их читает человек."""
    узлы = [n for n in д.get('nodes') or [] if isinstance(n, dict)]
    дети = {}
    for n in узлы:
        дети.setdefault(n.get('parent'), []).append(n)
    out, видел = [], set()

    def обойти(n, уровень):
        if n.get('id') in видел:
            return
        видел.add(n.get('id'))
        out.append((уровень, n))
        for c in дети.get(n.get('id'), []):
            обойти(c, уровень + 1)
    for n in дети.get(None, []):
        обойти(n, 0)
    for n in узлы:  # узлы с неизвестным родителем — в конец, чтобы ничего не потерять
        обойти(n, 0)
    return out


def собрать_постановку(д, подтверждение):
    """→ (строки Markdown, строки CSV, пробелы). Только из подтверждённого дерева; своих значений не подставляет."""
    треб = {r.get('id'): r.get('title', '') for r in д.get('requirements') or []}
    названия = {n.get('id'): n.get('title', '') for n in д.get('nodes') or []}
    change = д.get('change_id')
    md = ['# Постановка задачи · %s' % change, '',
          '> Собрал: intent-to-spec · %s' % дата(),
          '> Источники: %s' % (д.get('intent') or 'дерево задач %s' % change), '',
          'Дерево подтвердил: %s, действует до %s. Любая правка дерева после этого требует нового подтверждения.' % (
              подтверждение.get('approved_by'), подтверждение.get('expires_at')), '',
          '| № | Тип | Что сделать | Зачем (требования) | Ответственный | Срок | Как поймём, что готово | Зависит от |',
          '|---|---|---|---|---|---|---|---|']
    csv_строки, пробелы, контроль = [list(КОЛОНКИ_ИМПОРТА)], [], []
    for уровень, n in порядок_узлов(д):
        покрывает = ', '.join('%s «%s»' % (r, треб.get(r, '?')) for r in n.get('covers') or []) or '—'
        зависит = ', '.join(названия.get(x, x) for x in n.get('depends_on') or []) or '—'
        эпик = n.get('type') == 'epic'
        # метрика — у каждого узла, у эпика тоже (по ней видно результат изменения); точки — у задач и историй
        нет = пробелы_узла(n)
        контроль.append('| %s | %s | %s | %s |' % (
            n.get('id'), (n.get('metric') or 'не названа').replace('|', '/'),
            (n.get('metric_source') or 'не названо').replace('|', '/'),
            (точки_строкой(n) or ('—' if эпик else 'не названы')).replace('|', '/')))
        if нет:
            пробелы.append('%s «%s»: %s' % (n.get('id'), n.get('title', ''), ', '.join(нет)))
        что = n.get('title', '') + ('. ' + n['description'] if n.get('description') else '')
        md.append('| %s | %s | %s%s | %s | %s | %s | %s | %s |' % (
            n.get('id'), ТИП_ПО_РУССКИ.get(n.get('type'), n.get('type')), '↳ ' * уровень, что.replace('|', '/'),
            покрывает.replace('|', '/'), n.get('owner') or НЕ_НАЗВАН, n.get('due') or НЕ_НАЗВАН,
            (n.get('done_when') or НЕ_НАЗВАН).replace('|', '/'), зависит.replace('|', '/')))
        csv_строки.append([ТИП_ПО_РУССКИ.get(n.get('type'), n.get('type')), n.get('title', ''),
                           названия.get(n.get('parent'), '') if n.get('parent') else '', n.get('owner') or '',
                           n.get('due') or '', n.get('description') or '', n.get('done_when') or '',
                           '%s: %s' % (change, ', '.join(n.get('covers') or []) or '—'),
                           '; '.join(названия.get(x, x) for x in n.get('depends_on') or []),
                           д.get('tracker_marker') or 'spec-%s' % change,
                           n.get('metric') or '', n.get('metric_source') or '', точки_строкой(n), n.get('id') or ''])
    md += ['', '## Как следим за ходом', '',
           'Метрика — по чему видно результат; её значения копятся от проверки к проверке (регулярный менеджмент, '
           '`Метрики.csv` команды). Контрольная точка — дата, к которой видно промежуточный результат.', '',
           '| № | Метрика | Откуда значения | Контрольные точки |', '|---|---|---|---|'] + контроль
    md += ['', '## Не названо', '']
    md += ['- ' + п for п in пробелы] or ['- всё названо']
    md += ['', '## Как загрузить', '',
           'Файл `постановка-импорт.csv` рядом: разделитель «;», кодировка UTF-8. Его загружает человек — в трекер, CRM '
           'или таблицу; навык туда не пишет. Колонки сверяют с импортом своей системы: метка `%s` помогает найти '
           'задачи этого изменения и не завести их дважды.' % (д.get('tracker_marker') or 'spec-%s' % change)]
    return md, csv_строки, пробелы


def постановка_людям(д, з, куда_док):
    """Текст постановки для человека в чат: таблица без кодов узлов и номеров требований, «Не названо», где файл."""
    узлы = [n for _, n in порядок_узлов(д) if n.get('type') != 'epic']
    общий_критерий = {n.get('done_when') or '' for n in узлы}
    один = len(узлы) > 1 and len(общий_критерий) == 1 and '' not in общий_критерий
    стр = ['Постановка готова. Дерево подтвердил %s, подтверждение действует до %s.' % (
        з.get('approved_by'), срок_людям(з.get('expires_at'))), '']
    if один:
        стр += ['| Что сделать | Ответственный | Срок | Контрольные точки |', '|---|---|---|---|']
    else:
        стр += ['| Что сделать | Ответственный | Срок | Как поймём, что готово |', '|---|---|---|---|']
    for n in узлы:
        стр.append('| %s | %s | %s | %s |' % (
            n.get('title', '').replace('|', '/'), (n.get('owner') or НЕ_НАЗВАН).replace('|', '/'),
            дата_людям(n.get('due')) or НЕ_НАЗВАН,
            ((точки_людям(n) or 'не названы') if один else (n.get('done_when') or НЕ_НАЗВАН)).replace('|', '/')))
    if один:
        стр += ['', 'Готово у всех задач, когда %s.' % общий_критерий.pop()]
    пробелы = {}
    for _, n in порядок_узлов(д):
        for что in пробелы_узла(n):
            пробелы.setdefault(что, []).append(n.get('title', ''))
    if пробелы:
        стр += ['', 'Не названо — так и написано в постановке, я ничего не подставлял:']
        стр += ['— %s: %s' % (что, 'у всех задач' if len(кого) >= len(узлы) else ', '.join(
            '«%s»' % x for x in кого[:5]) + (' и ещё %d' % (len(кого) - 5) if len(кого) > 5 else ''))
            for что, кого in пробелы.items()]
    стр += ['', 'Постановка и файл для загрузки в таблицу, трекер или CRM — в папке «Документы», раздел «Постановка»: '
            '«%s» и «%s». Загружаете файл вы: сам я в ваши системы не пишу.' % (
                os.path.basename(куда_док[0]), os.path.basename(куда_док[1]))]
    return '\n'.join(стр)


def команда_export(арг):
    if len(арг) != 1:
        raise Отказ(11, 'USAGE', 'export <decomposition.json>')
    д = прочитать_json(арг[0])
    ош, _, _ = проверить_дерево(д)
    if ош:
        raise Отказ(10, 'TREEFAIL', 'Дерево не прошло проверку — постановку не собираю:\n- ' + '\n- '.join(ош))
    слово, текст = проверить_подтверждение(д)
    if слово != 'VALID':
        return ответ(10, слово, работа(
            'постановку не собираю: %s. Позови %s tree %s: программа покажет дерево и даст вопрос человеку. '
            'Человеку словами: «%s, поэтому спрошу о нём заново».' % (
                ПОЧЕМУ_НЕТ.get(слово, текст), команда(), арг[0], ПОЧЕМУ_НЕТ.get(слово, текст).capitalize())))
    з = прочитать_json(путь_подтверждения(д['change_id']))
    md, csv_строки, пробелы = собрать_постановку(д, з)
    куда = os.path.join(папка('прогоны'), безопасное_имя(д['change_id']))
    os.makedirs(куда, exist_ok=True)
    путь_md = os.path.join(куда, 'постановка.md')
    with open(путь_md, 'w', encoding='utf-8', newline='\n') as f:
        f.write('\n'.join(md) + '\n')
    # utf-8 с меткой: Excel и большинство CRM читают кириллицу из CSV только так
    путь_csv = os.path.join(куда, 'постановка-импорт.csv')
    with open(путь_csv, 'w', encoding='utf-8-sig', newline='') as f:
        csv.writer(f, delimiter=';').writerows(csv_строки)
    # копия для людей — в видимую папку «Документы/Постановка» рабочей папки, как документы других модулей набора
    os.makedirs(ДОКУМЕНТЫ, exist_ok=True)
    # имя — по названию изменения словами человека (эпик), а не по латинскому change-id
    эпик = next((n for n in д.get('nodes') or [] if isinstance(n, dict) and n.get('type') == 'epic'), {})
    имя = безопасное_имя(эпик.get('title') or д['change_id'])[:50].rstrip('-')
    док = (os.path.join(ДОКУМЕНТЫ, 'постановка-%s.md' % имя), os.path.join(ДОКУМЕНТЫ, 'постановка-%s-импорт.csv' % имя))
    shutil.copyfile(путь_md, док[0])
    shutil.copyfile(путь_csv, док[1])
    return ответ(0, 'OK', скажи(постановка_людям(д, з, док)))


def main(арг):
    команды = {'spec': команда_spec, 'tree': команда_tree, 'hash': команда_hash, 'approve': команда_approve, 'verify': команда_verify,
               'lint': команда_lint, 'export': команда_export}
    if not арг or арг[0] not in команды:
        return ответ(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: команда — одна из spec|tree|hash|approve|verify|lint|export.')
    try:
        return команды[арг[0]](арг[1:])
    except Отказ as e:
        return ответ(e.код, e.слово, 'КОМАНДА НЕ ПРОШЛА: %s\n\n%s' % (e.текст or e.слово, ТИХО))
    except Exception as e:  # сбой кода: показываем строку, а не молчим
        print('%s: %s' % (type(e).__name__, e))
        return ответ(14, 'CRASH', 'КОМАНДА НЕ ПРОШЛА: сбой программы (%s: %s).\n\n%s' % (
            type(e).__name__, e, скажи('Программа постановки задач дала сбой, ничего не подтверждено и не записано. '
                                       'Перешлите это сообщение тому, кто ставил набор.')))


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))  # код выхода = код в строке SG: отказ видно и снаружи (0.6)
