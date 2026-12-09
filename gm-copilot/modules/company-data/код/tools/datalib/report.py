# -*- coding: utf-8 -*-
"""Отчёт «что сведено и что нет» (Markdown), набор по договору (JSON) и проверка документа: строка свежести
первой, каждое число — из расчёта, ноль — только с источником."""
import json
import math
import re

from . import keys as K
from . import roles as RL
from .consolidate import fmt

CONTRACT_VERSION = '6+ru.1'
CLASS_NAME = {1: 'Нет пары', 2: 'Другое написание', 3: 'Потерянные ведущие нули', 4: 'Суффикс ревизии',
              5: 'Регистр и пробелы', 6: 'Записи без пары — так и бывает', 7: 'Вне окна', 8: 'Дубль ключа'}
CLASS_FIX = {
    1: 'без автоисправления: это вопрос — работа без заказа, удалённая запись или выгрузки за разные дни',
    2: 'привести написание — только после «да»',
    3: 'восстановить нули до ширины справочника — только после «да»',
    4: 'снять ревизию в свою колонку — только после «да»',
    5: 'убрать лишние пробелы и привести буквы к одному регистру — только после «да»',
    6: 'исправлять нечего',
    7: 'два пути на выбор человека: сузить окно или дождаться выгрузки',
    8: 'без автоисправления, никогда: какая строка настоящая — скажет человек; не складываю и не выбираю большую',
}
CLASS_MEANS = {
    1: 'запись ссылается на ключ, которого нет там, где он заводится',
    2: 'одно и то же записано по-разному — для дела ничего не значит',
    3: 'нули съела таблица при открытии CSV — ошибка инструмента, не ввода',
    4: 'одна система ведёт ревизию в номере, другая нет',
    5: 'ручная выгрузка с лишними пробелами или другим регистром',
    6: 'обычно всё в порядке: позиция в справочнике не обязана выпускаться',
    7: 'вопрос покрытия выгрузок, а не данных',
    8: 'настоящий дубль, исправление, дописанное вместо замены, или один номер у двух разных вещей',
}
KIND_TITLE = {'activity': 'события, считаем в окне', 'commitment': 'заказы, по статусу', 'history': 'история, вне итогов окна',
              'master': 'справочник'}
SYSTEM_WORD = {'1c_export': '1С', 'odata_1c': '1С (OData)', 'mes_export': 'MES', 'cmms_export': 'ТОиР',
               'historian_export': 'история датчиков', 'qms_export': 'система качества',
               'planning_export': 'планирование', 'bank_export': 'банк', 'manual': 'ручная таблица'}
STATUS_WORD = {'full': 'периоды выгрузок совпадают', 'narrowed': 'сужено по решению человека',
               'single': 'одна выгрузка действий — окно по ней', 'absent': 'выгрузок действий нет — итогов по периоду нет'}


def freshness_line(res):
    """«Свежесть: …» — первой строкой. Недоверенные, устаревшие и без даты — по файлу; остальные одного возраста —
    одной фразой, а не десятью одинаковыми."""
    vse = res['freshness']
    norm = [f for f in vse if f['trusted'] and f['age_days'] is not None and not f['stale']]
    vozrast = {f['age_days'] for f in norm}
    if len(norm) > 1 and len(vozrast) == 1:
        prob = [f for f in vse if f not in norm]
        if not prob:
            dni = {str(f.get('formed') or '')[:10] for f in norm}
            if len(dni) == 1 and '' not in dni:
                return 'Свежесть: все выгрузки сформированы %s — %d дн. назад.' % (dmy(dni.pop()), norm[0]['age_days'])
            return 'Свежесть: все выгрузки — %d дн.' % norm[0]['age_days']
        head = freshness_line(dict(res, freshness=prob))[:-1]
        return '%s; остальные выгрузки — %d дн.' % (head, norm[0]['age_days'])
    parts = []
    for f in vse:
        if not f['trusted']:
            parts.append('%s — источник не доверен: дата из будущего %s, возраст не называю' % (
                f['file'], f['future_latest'] or ''))
        elif f['age_days'] is None:
            parts.append('%s — когда сформирован, неизвестно' % f['file'])
        elif f['stale']:
            parts.append('%s — %d дн., устарел' % (f['file'], f['age_days']))
        else:
            parts.append('%s — %d дн.' % (f['file'], f['age_days']))
    stale = [p for p in parts if 'не доверен' in p or 'устарел' in p]
    rest = [p for p in parts if p not in stale]
    line = 'Свежесть: ' + '; '.join(stale + rest)
    return line if line.endswith('.') else line + '.'


def qty_text(q):
    t = ', '.join('%s %s' % (fmt(v), u) for u, v in sorted(q.items()))
    return (', количество: ' + t) if t else ''


def cap(s):
    return s[:1].upper() + s[1:]


def proposal_text(p):
    """Блок решения по одному приведению: пара написаний, почему и границы, сколько строк и количеств, что даст
    «да» и «нет»."""
    if p['kind'] == 'units':
        return ('Пересчёт единиц позиции %s: в выпуске %s, в справочнике %s; коэффициент %s из `%s`. '
                'Строк: %d%s. Примеры: %s. «Да» — строки пересчитываются в %s, '
                'исходные количество и единица остаются рядом, коэффициент и ваше имя запоминаются. «Нет» — единицы '
                'остаются разными, итога по позиции нет, пересчёт больше не предлагается.' % (
                    p['part'], p['from'], p['to'], fmt(p['factor']), p['factor_ref'], p['rows'], qty_text(p['qty']),
                    '; '.join('`%s` %s → %s' % (e['ref'], e['was'], e['becomes']) for e in p['examples']), p['to']))
    pairs = '; '.join('`%s` → `%s`' % (a, b) for a, b in p['pairs'][:6])
    more = ' и ещё %d' % p['pairs_more'] if p['pairs_more'] else ''
    rev = (' Ревизия уйдёт в свою колонку: %s.' % ', '.join(p['revisions'])) if p.get('revisions') else ''
    return ('%s: %s (класс %d). Пары: %s%s. Строк: %d%s. Примеры: %s.%s «Да» — строки сводятся, '
            'написание источника остаётся рядом, правило запоминается и в следующий раз применяется само. «Нет» — '
            'строки остаются несведёнными, это приведение больше не предлагается.' % (
                cap(RL.KEY_TITLE[p['key_type']]), K.RULE_TITLE[p['rule']], p['cls'], pairs, more, p['rows'],
                qty_text(p['qty']), '; '.join('`%s`' % e['ref'] for e in p['examples']), rev))


def render(res, comp_path, set_path):
    L = ['# Данные компании: что сведено и что нет', '', freshness_line(res), '']
    L.append('Собрано: `company-data 0.1`, %s. Площадка: %s%s. Расчёт: `%s`. Набор: `%s`.' % (
        res['built_at'].replace('T', ' '), res['site'], '' if res['site_set'] else ' (название не задано)',
        comp_path, set_path))
    L.append('')
    # решения
    L.append('## Нужно решение: принять или отклонить')
    L.append('')
    if res['proposals']:
        for p in res['proposals']:
            L.append('- **НУЖНО РЕШЕНИЕ: ПРИНЯТЬ ИЛИ ОТКЛОНИТЬ** `%s` — %s' % (p['id'], proposal_text(p)))
    else:
        L.append('Решений не ждёт ничего.')
    L.append('')
    # вопросы без автоисправления
    q = res['questions']
    L.append('## Вопросы без автоисправления')
    L.append('')
    L.append('Их не закрывает никакое «да» приведению: на каждый отвечает человек.')
    L.append('')
    n0 = len(L)
    for d in q['duplicates']:
        L.append('- Дубль (класс 8), %s `%s`, по «%s»: строк с этим ключом %d, совпали %d — %s.' % (
            d['tab'], d['key'], d['grain'], d['rows_at_key'], d['collided'],
            '; '.join('`%s` %s' % (r['ref'], brief(r)) for r in d['rows'])))
    for c in q['contradicted']:
        L.append('- Запись опровергнута другой выгрузкой (класс 6): `%s` %s — опровергает `%s`.' % (
            c['ref'], c['record'] or '', c['by']))
    for o in q['orphans']:
        L.append('- Нет пары (класс 1), %s: `%s` в `%s`%s.' % (o['key'], o['value'], o['ref'],
                                                            ' — ' + o['note'] if o['note'] else ''))
    for a in q['ambiguous']:
        L.append('- Неоднозначно (класс 1), %s: `%s` в `%s` — подходят: %s.' % (
            a['key'], a['value'], a['ref'], ', '.join(a['candidates'])))
    for u in q['units_no_factor']:
        L.append('- Разные единицы без коэффициента: позиция %s, `%s` — %s против %s в справочнике; не складываю и '
                 'не пересчитываю.' % (u['part'], u['ref'], u['from'], u['to']))
    for c in res['clock_checks']:
        if c['state'] == 'skew':
            L.append('- Часы: `%s` и `%s` расходятся ровно на %d ч по %d парам событий — похоже, пояс одной системы '
                     'указан неверно; события этих выгрузок по времени не сопоставляю.' % (
                         c['sources'][0], c['sources'][1], c['offset_hours'], c['pairs_count']))
    if len(L) == n0:
        L.append('Вопросов нет.')
    L.append('')
    # окно
    w = res['window']
    L.append('## Окно')
    L.append('')
    if w.get('from'):
        L.append('%s — %s: %s%s. Все итоги ниже — в этом окне.' % (
            dmy(w['from']), dmy(w['to']), STATUS_WORD.get(w['state'], w['state']),
            (', решил %s %s' % (w['by'], dmy(w['at'][:10]))) if w.get('by') else ''))
        for s in w['sources']:
            L.append('- `%s`: %s — %s' % (s['file'], dmy(s['first']), dmy(s['last'])))
    else:
        L.append(STATUS_WORD['absent'] + '.')
    L.append('')
    # источники
    L.append('## Источники')
    L.append('')
    L.append('| Файл | Что это | Система | Пояс | Кодировка и разделитель | Строк | Период | Сформирован |')
    L.append('|---|---|---|---|---|---|---|---|')
    for f in res['freshness']:
        L.append('| `%s` | %s (%s) | %s%s | %s | %s, %s%s | %d | %s | %s |' % (
            f['file'], f['title'], KIND_TITLE[f['kind']], SYSTEM_WORD.get(f['system'], f['system']),
            ' (по виду файла)' if f['system_inferred'] else '', f['zone_label'], f['encoding'], {';': '«;»', ',': '«,»', '\t': 'табуляция', None: 'лист XLSX'}
            [f['delimiter']], ', десятичная запятая' if f['comma_decimal'] else '', f['rows'],
            ('%s — %s' % (dmy(f['first']), dmy(f['last']))) if f['first'] else '—',
            ('%s (%s)' % (dmy(f['formed'][:10]) + f['formed'][10:16].replace('T', ' '), f['formed_how']))
            if f['formed'] else 'неизвестно'))
    for e in res['errors']:
        L.append('')
        L.append('Не использован `%s`: %s.' % (e['file'], e['why']))
    L.append('')
    # строки по вкладкам
    L.append('## Строки по вкладкам')
    L.append('')
    L.append('| Вкладка | Файл | Строк | Сведено точно | После приведения | Ждут «да» | Не сведено |')
    L.append('|---|---|---|---|---|---|---|')
    for tab in RL.TAB_ORDER:
        f = res['figures'].get(tab)
        if not f:
            continue
        L.append('| `%s` | `%s` | %d | %d | %d | %d | %d |' % (tab, f['file'], f['rows'], f['matched'], f['normalized'],
                                                          f['proposed_normalization'], f['not_joined']))
    L.append('')
    # классы
    L.append('## Несведённое по классам')
    L.append('')
    cs = res['class_summary']
    if not cs:
        L.append('Несведённого нет.')
    for key in sorted(cs, key=lambda x: (x != '7', int(x))):
        c, s = int(key), cs[key]
        L.append('### %s (класс %d)' % (CLASS_NAME[c], c))
        L.append('')
        L.append('Строк: %d%s. Что делать: %s. Что это значит: %s.' % (
            s['rows'], ('; из них ждут «да»: %d' % s['pending']) if s['pending'] else '', CLASS_FIX[c], CLASS_MEANS[c]))
        for e in s['examples']:
            L.append('- `%s` — %s' % (e['ref'], '; '.join(e['join_notes'] or ['—'])))
        L.append('')
    # применённые
    L.append('## Применённые приведения')
    L.append('')
    if res['applied']:
        for a in res['applied']:
            e = a['example']
            L.append('- %s, %s (класс %d): строк %d, одобрил %s %s; пример `%s`: `%s` → `%s`.' % (
                RL.KEY_TITLE[a['key_type']], K.RULE_TITLE[a['rule']], a['cls'], a['rows'], a['by'], dmy(a['at'][:10]),
                e['ref'], e['was'], e['becomes']))
        L.append('')
        L.append('Написание из выгрузки сохранено рядом с приведённым: строку `%s` найдёт и поиск по «%s».' % (
            res['applied'][0]['example']['ref'], res['applied'][0]['example']['was']))
    else:
        L.append('Не применено ни одного: одобренных приведений нет.')
    L.append('')
    # проверки строк
    L.append('## Проверки строк')
    L.append('')
    if res['integrity']:
        for flag, s in sorted(res['integrity'].items()):
            L.append('- `%s`: строк %d; %s.' % (flag, s['count'], '; '.join(
                '`%s` %s' % (e['ref'], e['note']) for e in s['examples'])))
    else:
        L.append('Замечаний к строкам нет.')
    L.append('')
    # выпуск
    L.append('## Выпуск в окне по позициям')
    L.append('')
    if res['totals']:
        L.append('| Позиция | Источник | Строк | Годные | Брак | Ед. | Почему итога нет | Предварительно, с ждущими «да» |')
        L.append('|---|---|---|---|---|---|---|---|')
        src = res['figures'].get('production_output', {}).get('file')
        for t in res['totals']:
            L.append('| `%s` | `%s` | %d | %s | %s | %s | %s | %s |' % (
                t['part'], src, t['rows'], fmt(t['good']) if t['good'] is not None else 'не посчитано',
                fmt(t['scrap']) if t['scrap'] is not None else (
                    'не записан в строках: %d (пусто — не ноль)' % t['scrap_blank_rows'] if t.get('scrap_blank_rows')
                    else 'не посчитано'), t['uom'] or '—',
                ', '.join(t['refused']) or '—',
                ('%s (строк ждут «да»: %d)' % (fmt(t['provisional_good']), t['provisional_rows']))
                if t['provisional_rows'] else '—'))
    else:
        L.append('Выгрузки выпуска нет — итогов выпуска нет.')
    L.append('')
    # часы
    L.append('## Сверка часов')
    L.append('')
    if not res['clock_checks']:
        L.append('Нет двух систем с одним событием (простой и заявка на ремонт) — часы не сверялись.')
    for c in res['clock_checks']:
        word = {'ok': 'часы сходятся', 'skew': 'сдвиг ровно на целые часы — пояс, похоже, указан неверно',
                'confirmed': 'сдвиг подтверждён человеком', 'not_checked': 'не сверялись'}[c['state']]
        L.append('`%s` и `%s`: %s%s%s.' % (c['sources'][0], c['sources'][1], word,
                                          (' (сверено по %d %s)' % (c['pairs_count'], 'паре событий'
                                                                    if c['pairs_count'] == 1 else 'парам событий'))
                                          if c['state'] == 'ok' and c['offset_hours'] == 0 and c['pairs_count'] else
                                          (', сдвиг %d ч, пар %d' % (c['offset_hours'], c['pairs_count']))
                                          if c['offset_hours'] is not None else '',
                                          (' — ' + c['why']) if c.get('why') else ''))
    L.append('')
    # чего нет
    L.append('## Чего нет')
    L.append('')
    ne_sobiraet = dict(RL.NOT_BUILT)
    for a in res['absent_tabs']:
        if a['tab'] in RL.ROLES:
            L.append('- %s — выгрузки нет.' % cap(RL.ROLES[a['tab']]['title']))
        elif a['tab'] in ne_sobiraet:
            L.append('- %s — свод их пока не собирает.' % cap(ne_sobiraet[a['tab']]))
        else:
            L.append('- `%s` — %s.' % (a['tab'], a['why']))
    L.append('')
    return '\n'.join(L)


def brief(r):
    keys = [k for k in ('wo', 'part', 'shift', 'day', 'good', 'scrap', 'uom', 'number', 'date', 'qty') if k in r]
    return ', '.join('%s' % r[k] for k in keys)


def dmy(s):
    if not s:
        return '—'
    m = re.match(r'^(\d{4})-(\d{2})-(\d{2})', s)
    return '%s.%s.%s' % (m.group(3), m.group(2), m.group(1)) if m else s


def dataset(res):
    w = res['window']
    return {
        'contract': 'consolidated-dataset', 'contract_version': CONTRACT_VERSION, 'built_at': res['built_at'],
        'site': res['site'],
        'window': {'from': w.get('from'), 'to': w.get('to'), 'state': w['state'], 'by': w.get('by'),
                   'at': w.get('at')},
        'freshness': [{k: f[k] for k in ('file', 'role', 'system', 'zone_label', 'formed', 'age_days', 'trusted',
                                         'stale', 'first', 'last')} for f in res['freshness']],
        'absent_tabs': res['absent_tabs'], 'clock_checks': res['clock_checks'], 'tabs': res['tabs'],
    }


# ---------------------------------------------------------------- проверка документа

TEXT_KEYS = ('note', 'why', 'join_notes', 'uom_conversion', 'grain', 'revisions', 'was', 'becomes')
RX_NUM = re.compile(r'(?<![\d,.])(\d{1,3}(?:[  ]\d{3})+|\d+)(?:,(\d+))?(?![\d])')
RX_SKIP = [
    re.compile(r'`[^`]*`'),
    re.compile(r'\d{1,2}\.\d{1,2}\.\d{4}(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?'),
    re.compile(r'\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?(?:[+-]\d{2}:\d{2}|Z)?)?'),
    re.compile(r'\b\d{1,2}:\d{2}(?::\d{2})?\b'),
    re.compile(r'UTC[+-]\d{1,2}(?::\d{2})?'),
    re.compile(r'[\w-]*[A-Za-zА-Яа-яЁё][\w-]*?\d[\w./-]*|\d[\w-]*[A-Za-zА-Яа-яЁё][\w-]*'),
    re.compile(r'класс[а-я]*\s+\d', re.I),
    re.compile(r'\b[1-6]\.\s'),
]
RX_SOURCE = re.compile(r'\.(?:csv|xlsx|xlsm)\b|\(источник:', re.I)


def numbers_of(obj, out, key=None):
    if isinstance(obj, bool) or obj is None:
        return
    if isinstance(obj, (int, float)):
        if math.isfinite(obj):
            out.add(float(obj))
    elif isinstance(obj, str):
        if key in TEXT_KEYS:
            for m in RX_NUM.finditer(obj):
                out.add(float('%s.%s' % (re.sub(r'[  ]', '', m.group(1)), m.group(2) or '0')))
    elif isinstance(obj, dict):
        for k, v in obj.items():
            numbers_of(v, out, k)
    elif isinstance(obj, (list, tuple)):
        for v in obj:
            numbers_of(v, out, key)


def check_text(text, comp):
    """Замечания к документу: [] — готов. comp — расчёт (сведение.json) или None."""
    errs = []
    lines = text.splitlines()
    body = [s for s in lines if s.strip() and not s.startswith('# ')]
    if not body or not body[0].startswith('Свежесть:'):
        errs.append('первой строкой после заголовка нет строки «Свежесть: …» — без неё документ не показывают')
    known = set()
    if comp is not None:
        numbers_of(comp, known)
    else:
        errs.append('расчёт не найден: числа не с чем сверить')
    for n, s in enumerate(lines, 1):
        if s.startswith('#'):
            continue
        t = s
        for rx in RX_SKIP:
            t = rx.sub(' ', t)
        for m in RX_NUM.finditer(t):
            whole = re.sub(r'[  ]', '', m.group(1))
            frac = m.group(2) or ''
            x = float('%s.%s' % (whole, frac or '0'))
            if x == 0 and not (RX_SOURCE.search(s) or re.search(r'`[a-z_]+`', s)):
                errs.append('строка %d: ноль без источника — назовите файл или вкладку, откуда он, или напишите, '
                            'чего нет: пустое — не ноль' % n)
                continue
            if comp is not None:
                tol = 0.5 * 10 ** (-len(frac))
                if not any(abs(x - abs(c)) <= max(tol, 1e-9) for c in known):
                    errs.append('строка %d: числа «%s» нет в расчёте — числа берутся только из расчёта' % (
                        n, m.group(0).strip()))
    return errs[:30]


def dump(obj):
    return json.dumps(obj, ensure_ascii=False, indent=1)
