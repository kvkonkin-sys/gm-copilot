# -*- coding: utf-8 -*-
"""Логика разбора поломки — по образцу открытого набора навыков для производства (Apache 2.0): навыки разбора
поломки и цепочки «поломка → утренний отчёт». Правила, которые там записаны текстом для модели, здесь — код:

- безопасность первой строкой: строку пишет программа, проверка разбора отказывает, если её нет;
- признаки угрозы — список в коде; неуверенный признак — всё равно «угроза есть»;
- история — два запроса кодом (этот станок; станки той же модели по словам симптома), фильтр назван;
- шаблонные записи ремонтников (одинаковый текст на станках разных моделей) не цитируются;
- «истории нет» — это «по фильтру … записей нет», а не «поломка впервые»;
- у каждой причины — доводы за и против, первая проверка, ожидаемый ремонт; без номера заявки — «догадка»;
- предложение по ППР — черновик для планировщика; интервала не знаем — спросить;
- запись простоя — по договору downtime-record (форма строки выгрузки MES плюс поля разбора), одна на остановку;
- «худшее оборудование» — два рейтинга (минуты и частота), ранг 1, 2, 2, 4; станки без истории — отдельно;
- у каждой выгрузки свои часы; не объявлены или сдвинуты — по времени с другими не сопоставляем.
"""
import datetime
import hashlib
import json
import os
import re
from collections import Counter, OrderedDict

from bdlib.common import (Figures, fmt_day, fmt_num, fmt_ts, hm, parse_date, parse_dt, parse_num, parse_ts,
                          write_json)
from bdlib.sources import clock

CONTRACT = '3+ru.2'
SAFETY_LINE = ('Перед работами на станке — наряд-допуск и бирочная система вашего предприятия. '
               'Это не оценка безопасности.')
END_MARK = '<!-- выше — часть программы, её не правь; твоя часть — ниже -->'
PARTS = ('## Причины', '## Предложение по ППР — черновик для планировщика')
LABELS = ('Доводы за', 'Доводы против', 'Первая проверка', 'Ожидаемый ремонт')
CONFIDENCE = {'высокая': 'high', 'средняя': 'medium', 'низкая': 'low'}
SENSOR_HOURS = 6          # окно датчиков перед поломкой, ч
SENSOR_GAP_MIN = 5        # последняя запись датчиков не раньше чем за столько минут до поломки
RATE_DAYS = 90
PAIR_RULE = 'тот же станок, та же смена тех же производственных суток'

DOWNTIME_FIELDS = (
    'contract_version', 'site', 'asset_id', 'asset_id_verbatim', 'started_at', 'ended_at', 'duration_minutes',
    'reason_code', 'reason_text', 'production_wo', 'production_wo_verbatim', 'shift', 'production_day',
    'source_system', 'source_ref', 'diagnosis_ref', 'leading_cause', 'leading_cause_confidence', 'cited_work_orders',
    'safety_flagged', 'safety_reason', 'pm_adjustment_proposed', 'maintenance_wo', 'diagnosis_state',
    'technician_step', 'supersedes', 'superseded_by')
REQUIRED = ('contract_version', 'site', 'asset_id', 'asset_id_verbatim', 'started_at', 'production_day',
            'source_system', 'source_ref', 'diagnosis_state', 'technician_step')

# признаки угрозы безопасности: (что сработало, основы слов)
TRIGGERS = (
    ('заклинило или удар вращающегося узла (шпиндель, патрон, подача прутка, конвейер)',
     ('заклин', 'заел', 'заело', 'закус', 'прихват', 'не провора', 'застрял', 'авари', 'удар')),
    ('ограждение или блокировка сняты, обойдены или неисправны',
     ('огражден', 'блокировк', 'концевик', 'перемычк', 'обошли', 'в обход')),
    ('запасённая энергия: пружина, противовес, деталь под нагрузкой, поднятая ось',
     ('пружин', 'противовес', 'под нагрузк', 'поднят', 'зависл')),
    ('давление гидравлики или пневматики, которое надо сбросить',
     ('гидравл', 'пневм', 'давлен', 'течь масла', 'утечк', 'шланг')),
    ('электрика: сработала защита, запах гари, повреждённая проводка',
     ('автомат', 'защита', 'гарь', 'гари', 'горел', 'дым', 'искр', 'проводк', 'кабел', 'замыкан', 'током', 'пробой')),
    ('сбой снимали перезапуском, и он повторяется',
     ('перезапуст', 'перезагруз', 'сбросили ошибк', 'сброс ошибк')),
)
RESTART = TRIGGERS[-1]
SEIZE = TRIGGERS[0]
SAID_NO = {'нет', 'не видно', 'ничего', 'ничего нет', 'ничего из этого', 'нету', 'нет признаков', 'признаков нет',
           'ничего такого', 'нет ничего', 'не вижу', 'нет не видно', 'ничего из перечисленного',
           'нет ничего из перечисленного', 'ничего из списка', 'нет ничего из этого', 'ничего из этого нет',
           'ничего из перечисленного нет'}
# Общее «угрозы нет» — оценка, а не ответ на признаки списка: угроза остаётся, но причина — честная.
RX_OBSHCHEE_NET = re.compile(r'\b(нет|не)\b')
UNSURE = ('не знаю', 'неизвест', 'может', 'возможно', 'не уверен', 'непонятно', 'наверное', 'вроде', 'не ясно',
          'неясно', 'не проверял')
SAFETY_QUESTION = ('Есть ли у станка что-то из этого: заклинило вращающееся; снято или обойдено ограждение или '
                   'блокировка; пружина, противовес, поднятая ось или деталь под нагрузкой; давление гидравлики или '
                   'пневматики; сработала защита, запах гари, повреждённая проводка; сбой уже снимали перезапуском? '
                   'Ответьте «нет» или назовите, что есть. Не уверены — так и скажите.')

EMPTY_WORDS = {'отремонтировано', 'отремонтирован', 'отремонтировали', 'исправлено', 'исправлен', 'исправили',
               'сделано', 'сделали', 'устранено', 'устранили', 'заменено', 'заменили', 'норма', 'ок', 'ok',
               'выполнено', 'проверено', 'починено', 'починили', 'работает', 'готово'}
SIGNALS = ('опять', 'снова', 'повторно', 'в очередной раз', 'как в прошлый раз', 'временно', 'до замены',
           'не устранено', 'причину не нашли')
STOP = {'потом', 'затем', 'после', 'станок', 'станка', 'станке', 'был', 'была', 'было', 'были', 'очень', 'сильно',
        'еще', 'ещё', 'уже', 'при', 'для', 'что', 'это', 'как', 'его', 'она', 'они', 'так', 'там', 'тут', 'или',
        'без', 'над', 'под', 'пульте', 'пульт', 'время', 'раз', 'встал', 'стоит', 'остановка', 'остановился',
        'работе', 'работы', 'все', 'всё', 'наладчик', 'смене', 'смена', 'появился', 'появилась', 'началось'}
CORRECTIVE = ('аварийный', 'аварийная', 'внеплановый', 'внеплановая', 'корректирующий', 'corrective')
FORBIDDEN = re.compile(r'впервые|в первый раз|первый раз|раньше не (?:было|ломал)|никогда не (?:было|ломал)', re.I)
RX_CAND = re.compile(r'^###\s*Причина\s+(\d+)\s*:\s*(.+?)\s+[—-]\s+уверенность\s*:\s*(\S+?)\s*$')
RX_LABEL = re.compile(r'^\s*[*_]*\s*(Доводы за|Доводы против|Первая проверка|Ожидаемый ремонт)\s*:?\s*[*_]*\s*:?\s*(.*)$')
RX_COUNT = re.compile(r'(\d+)\s+(?:заяв|запис|ремонт|аварийн|событ)', re.I)


# ---------------------------------------------------------------- слова

def low(t):
    return str(t or '').lower().replace('ё', 'е')


def norm_note(t):
    """Текст записи для группировки: регистр и пробелы не различаются, остальное — точно."""
    return re.sub(r'\s+', ' ', low(t)).strip()


def empty_note(t):
    words = re.findall(r'[а-яa-z]+', low(t))
    return not words or set(words) <= EMPTY_WORDS


def stems(text):
    out = []
    for w in re.findall(r'[а-яa-z0-9]+', low(text)):
        if len(w) < 3 or w in STOP or w.isdigit():
            continue
        s = w[:5]
        if s not in out:
            out.append(s)
    return out


def triggers_in(text):
    t = low(text)
    return [name for name, keys in TRIGGERS if any(k in t for k in keys)]


def safety_from_words(symptom, codes, said):
    """Признаки угрозы из описания и ответа человека → (есть ли угроза, причина). Неуверенно — угроза есть."""
    hits = triggers_in('%s %s' % (symptom, codes))
    reasons = ['в описании поломки: %s' % h for h in hits]
    a = re.sub(r'[^\w\s]', ' ', low(said)).strip()
    a = re.sub(r'\s+', ' ', a)
    if a in SAID_NO:
        pass
    elif any(u in a for u in UNSURE):
        reasons.append('человек не уверен: «%s» — неуверенный признак считается угрозой' % said)
    else:
        named = triggers_in(said)
        if not named and RX_OBSHCHEE_NET.search(a):
            reasons.append('ответ «%s» не говорит про признаки из списка по одному — пока на список не ответили «нет», '
                           'считаю, что угроза может быть' % said)
        else:
            reasons.append('со слов человека: «%s»%s' % (said, ' (%s)' % '; '.join(named) if named else ''))
    if reasons:
        return True, '; '.join(reasons)
    return False, 'признаков угрозы не видно (ответ человека: «%s»)' % said


# ---------------------------------------------------------------- станок и модель

def asset_match(raw, assets):
    """Инвентарный номер к справочнику: точно, без регистра и пробелов, без знаков. → (номер, как сведено)."""
    t = (raw or '').strip()
    if t in assets:
        return t, None
    for a in assets:
        if a.lower().replace(' ', '') == t.lower().replace(' ', ''):
            return a, 'регистр и пробелы'
    key = re.sub(r'[^0-9a-zа-яё]', '', t.lower())
    hits = [a for a in assets if re.sub(r'[^0-9a-zа-яё]', '', a.lower()) == key]
    if len(hits) == 1:
        return hits[0], 'без знаков'
    return t, 'нет в справочнике оборудования' if assets else 'справочника оборудования нет'


def model_of(asset, src):
    """Модель станка → (модель или None, откуда)."""
    a = src.assets.get(asset)
    if not a:
        return None, 'станка нет в справочнике'
    if src.has_model and a.get('model'):
        return a['model'], 'из справочника'
    toks = [w for w in re.findall(r'[0-9A-Za-zА-Яа-яЁё]+', a.get('name') or '')
            if re.search(r'\d', w) and re.search(r'[A-Za-zА-Яа-яЁё]', w)]
    if toks:
        return toks[0], 'из наименования «%s»: столбца модели нет' % a['name']
    return (a.get('name') or None), 'по наименованию целиком: столбца модели нет'


# ---------------------------------------------------------------- время площадки

def prod_day(ts, rules):
    loc = ts.astimezone(rules['tz'])
    d = (loc - datetime.timedelta(minutes=hm(rules['day_start']))).date()
    return d + datetime.timedelta(days=1) if rules['night'] == 'end' else d


def shift_of(ts, rules):
    if not rules['shifts']:
        return None
    loc = ts.astimezone(rules['tz'])
    m = loc.hour * 60 + loc.minute
    prior = [x for x in rules['shifts'] if hm(x) <= m]
    return prior[-1] if prior else rules['shifts'][-1]


def resolve_rate(pr, day):
    r = pr.get('downtime_rate') or {}
    v = r.get('rub_per_hour')
    if not v:
        return None, 'ставки простоя в профиле нет'
    if not r.get('date'):
        return None, 'у ставки простоя нет даты'
    d = parse_date(r['date'])
    if d is None or day > d + datetime.timedelta(days=int(r.get('valid_days') or RATE_DAYS)):
        return None, 'срок годности ставки простоя истёк'
    return v, 'ставка %s (%s)' % ('условная, не подтверждена' if r.get('kind') == 'placeholder' else 'подтверждена',
                                   r.get('source') or 'источник не указан')


# ---------------------------------------------------------------- шаблоны и запросы истории

def classify(src):
    """Каждая запись ремонта → класс: template (один текст на разных моделях), model_repeat (один текст на сёстрах
    одной модели), empty (ничего не сказано), own. → (классы по номеру заявки, группы)."""
    groups = OrderedDict()
    for r in src.maintenance:
        k = norm_note(r['notes'])
        g = groups.setdefault(k, OrderedDict([('text', r['notes'].strip()), ('tickets', []), ('assets', []),
                                              ('models', [])]))
        g['tickets'].append(r['ticket'])
        if r['asset'] not in g['assets']:
            g['assets'].append(r['asset'])
            m, _ = model_of(r['asset'], src)
            m = m or 'нет в справочнике: %s' % r['asset']
            if m not in g['models']:
                g['models'].append(m)
    cls = {}
    for k, g in groups.items():
        if len(g['assets']) >= 2 and len(g['models']) >= 2:
            g['class'] = 'template'
        elif empty_note(g['text']):
            g['class'] = 'empty'
        elif len(g['assets']) >= 2:
            g['class'] = 'model_repeat'
        else:
            g['class'] = 'own'
        for t in g['tickets']:
            cls[t] = g['class']
    return cls, groups


CLASS_WORDS = {'template': 'нет: шаблон', 'empty': 'нет: ничего не сказано', 'model_repeat': 'да: повтор по модели',
               'own': 'да'}


def history(event, src, rules, pr, now):
    """Два запроса кодом, шаблоны, покрытие, сигналы, свежесть, датчики, цена простоя. → (история, таблица чисел)."""
    F = Figures()
    asset = event['asset_id']
    start = parse_dt(event['started_at'])
    ev_day = start.astimezone(rules['tz']).date()
    cls, groups = classify(src)
    model, model_src = model_of(asset, src)
    h = OrderedDict([('asset', asset), ('model', model), ('model_source', model_src), ('origin', src.origin)])

    def row(r):
        d = parse_date(r['opened'])
        return OrderedDict([('ticket', r['ticket']), ('asset', r['asset']), ('opened', fmt_day(d) if d else r['opened']),
                            ('days_before', (ev_day - d).days if d else None), ('kind', r['kind']),
                            ('reason', r['reason']), ('notes', r['notes']), ('class', cls.get(r['ticket'])),
                            ('ref', r['ref'])])

    # запрос 1 — этот станок
    f1 = 'Инв. номер = %s' % asset
    q1 = [row(r) for r in src.maintenance if r['asset'] == asset]
    # запрос 2 — станки той же модели по словам симптома
    keys = stems(event['symptom'])
    sisters = [a for a in src.assets if a != asset and model and model_of(a, src)[0] == model]
    if not model:
        f2 = 'не выполнен: модель станка неизвестна (%s)' % model_src
        q2 = []
    elif not sisters:
        f2 = 'Модель = %s (%s), кроме %s: других станков этой модели в справочнике нет' % (model, model_src, asset)
        q2 = []
    else:
        f2 = 'Модель = %s (%s): %s; «Что сделано» или «Причина» содержит: %s' % (
            model, model_src, ', '.join(sisters), ', '.join(keys) or '— (слов в описании нет)')
        q2 = [row(r) for r in src.maintenance if r['asset'] in sisters and keys and
              any(k in low(r['notes'] + ' ' + r['reason']) for k in keys)]
    for name, q, filt in (('asset', q1, f1), ('sisters', q2, f2)):
        c = Counter(x['class'] for x in q)
        sub = c['own'] + c['model_repeat']
        F.add('q.%s.records' % name, 'Запрос %s: записей' % ('1' if name == 'asset' else '2'), len(q),
              src.origin, filt)
        F.add('q.%s.usable' % name, 'Запрос %s: содержательных' % ('1' if name == 'asset' else '2'), sub,
              'расчёт разбора', 'не шаблон и не пустая запись')
        F.add('q.%s.template' % name, 'Запрос %s: шаблонных' % ('1' if name == 'asset' else '2'), c['template'],
              'расчёт разбора', 'один текст на станках разных моделей')
        F.add('q.%s.empty' % name, 'Запрос %s: пустых по смыслу' % ('1' if name == 'asset' else '2'), c['empty'],
              'расчёт разбора', 'только «отремонтировано», «исправлено» и подобное')
    h['q1'] = OrderedDict([('filter', f1), ('rows', q1)])
    h['q2'] = OrderedDict([('filter', f2), ('rows', q2), ('stems', keys)])
    h['citable'] = sorted({x['ticket'] for x in q1 + q2 if x['class'] in ('own', 'model_repeat')})
    h['known_tickets'] = sorted({r['ticket'] for r in src.maintenance if r['ticket']})
    h['ticket_class'] = cls
    h['templates'] = [OrderedDict([('text', g['text']), ('norm', k), ('tickets', g['tickets']),
                                   ('assets', g['assets']), ('models', g['models'])])
                      for k, g in groups.items() if g['class'] == 'template']
    touched = {x['ticket'] for x in q1 + q2}
    F.add('tpl.groups', 'Шаблонных текстов в выгрузке ремонтов', len(h['templates']), src.origin,
          'одинаковый текст на станках двух и больше моделей')
    h['templates_shown'] = [t for t in h['templates'] if set(t['tickets']) & touched]
    # сигналы — в нешаблонных записях этого станка
    sig = OrderedDict()
    for w in SIGNALS:
        n = sum(1 for x in q1 if x['class'] != 'template' and w in low(x['notes']))
        if n:
            sig[w] = n
            F.add('signal.%s' % w, 'Слово «%s» в записях станка' % w, n, src.origin, f1 + ', без шаблонов')
    h['signals'] = sig
    corr = [x for x in q1 if low(x['kind']) in CORRECTIVE]
    F.add('corrective.asset', 'Аварийных ремонтов станка', len(corr), src.origin, f1 + '; вид — аварийный')
    h['corrective'] = [x['ticket'] for x in corr]
    dates = sorted(parse_date(src_row['opened']) for src_row in src.maintenance
                   if src_row['ticket'] in h['corrective'] and parse_date(src_row['opened']))
    gap = None
    if len(dates) >= 2:
        gap = round(sum((b - a).days for a, b in zip(dates, dates[1:])) / (len(dates) - 1))
        F.add('corrective.gap', 'Между аварийными ремонтами станка в среднем, дн.', gap, 'расчёт разбора',
              'даты открытия заявок: %s' % ', '.join(fmt_day(d) for d in dates))
    h['corrective_gap'] = gap
    # признаки угрозы из истории станка
    extra = []
    restart = [x['ticket'] for x in q1 if any(k in low(x['notes']) for k in RESTART[1])]
    if restart:
        extra.append('%s: в истории станка сбой снимали перезапуском (%s), теперь станок снова встал' % (
            RESTART[0], ', '.join(restart)))
    h['safety_extra'] = extra
    h['seized'] = [x['ticket'] for x in q1 if any(k in low(x['notes']) for k in SEIZE[1])]
    # свежесть выгрузки ремонтов
    formed, how = src.formed_at('maintenance')
    fr = OrderedDict([('file', src.files.get('maintenance')), ('formed', None), ('how', how), ('age_days', None),
                      ('before_event', None), ('untrusted', False)])
    future = [r['ticket'] for r in src.maintenance if parse_date(r['opened']) and parse_date(r['opened']) > now.date()]
    if future:
        fr['untrusted'] = True
        fr['future'] = future
    if formed and not future:
        fr['formed'] = fmt_ts(formed) if (formed.hour or formed.minute) else fmt_day(formed.date())
        fr['age_days'] = (now.date() - formed.date()).days
        fr['before_event'] = formed.date() <= ev_day
        F.add('fresh.maintenance.age', 'Возраст выгрузки ремонтов, дн.', fr['age_days'], how, fr['file'] or '')
    h['freshness'] = fr
    h['sensors'] = sensors(event, src, rules, F)
    # цена простоя — только по ставке
    mins = event.get('duration_minutes')
    rate, rate_why = resolve_rate(pr, ev_day)
    h['rate'] = OrderedDict([('ok', rate is not None), ('why', rate_why)])
    if mins is not None:
        F.add('duration', 'Простой, мин', mins, 'событие', 'конец минус начало')
        if rate is not None:
            h['rate']['cost'] = round(mins / 60.0 * rate, 2)
            F.add('cost', 'Цена простоя, ₽', h['rate']['cost'], rate_why, 'часы × ставка')
    return h, F


def sensors(event, src, rules, F):
    """Окно датчиков: только проверка, что выгрузка покрывает время поломки, и значения в окне перед ней."""
    asset = event['asset_id']
    rows = [r for r in src.sensors if r['asset'] == asset or (not r['asset'] and asset in r['file'])]
    out = OrderedDict([('state', 'none'), ('text', 'выгрузки датчиков этого станка нет — обычный случай: '
                                                   'разбор идёт по истории, фото и руководству.')])
    if not rows:
        return out
    tz, words = clock(rules, 'sensors')
    skew = src.skewed('sensors')
    if tz is None or skew:
        out.update(state='no_clock', text='выгрузка датчиков есть, но её часы %s — с временем поломки её не '
                                          'сопоставляю, выводов по датчикам нет.' % (skew or words))
        return out
    start = parse_dt(event['started_at'])
    pts = sorted((parse_ts(r['time'], tz)[0], r) for r in rows if parse_ts(r['time'], tz)[0])
    if not pts:
        return out
    first, last = pts[0][0], pts[-1][0]
    span = '%s — %s' % (fmt_ts(first.astimezone(rules['tz'])), fmt_ts(last.astimezone(rules['tz'])))
    if first > start or last < start - datetime.timedelta(minutes=SENSOR_GAP_MIN):
        out.update(state='not_covered', span=span, text='окно датчиков не покрывает поломку: данные %s, поломка %s. '
                                                        'Выводов по соседним данным нет.' % (
                                                            span, fmt_ts(start.astimezone(rules['tz']))))
        return out
    lo = start - datetime.timedelta(hours=SENSOR_HOURS)
    win = [(t, r) for t, r in pts if lo <= t <= start]
    cols, spor = OrderedDict(), OrderedDict()
    for _, r in win:
        for k, v in r['values'].items():
            cols.setdefault(k, []).append(v)
        for k, v in (r.get('disputed') or {}).items():
            spor.setdefault(k, '%s, «%s»' % (r['ref'], v))
    lines = []
    for k, where in spor.items():   # без спорной строки первое, последнее и наибольшее были бы неверны
        cols.pop(k, None)
        lines.append('%s: значение не прочитать однозначно (%s — тысяча или дробь?), выводов по этому датчику нет; '
                     'спросите, какое это число' % (k, where))
    for k, vs in cols.items():
        F.add('sensor.%s.first' % k, '%s: первое значение окна' % k, vs[0], win[0][1]['file'], 'за %d ч до поломки'
              % SENSOR_HOURS)
        F.add('sensor.%s.last' % k, '%s: последнее до поломки' % k, vs[-1], win[0][1]['file'], 'до начала поломки')
        F.add('sensor.%s.max' % k, '%s: наибольшее в окне' % k, max(vs), win[0][1]['file'], 'за %d ч до поломки'
              % SENSOR_HOURS)
        lines.append('%s: %s → %s, наибольшее %s' % (k, fmt_num(vs[0], 2), fmt_num(vs[-1], 2), fmt_num(max(vs), 2)))
    out.update(state='covered', span=span, text='окно датчиков покрывает поломку (%s); за %d ч до неё: %s. Часы: %s.' % (
        span, SENSOR_HOURS, '; '.join(lines) or 'числовых столбцов нет', words))
    return out


# ---------------------------------------------------------------- шапка разбора (пишет программа)

def ppr_question(asset):
    return 'Какой сейчас интервал ППР для этого узла на станке %s и что в него входит?' % asset


def header(event, h, F, safety):
    flagged, reason = safety
    L = [SAFETY_LINE]
    if flagged:
        L.append('Безопасность: угроза есть — %s. Работы только по наряду-допуску, после снятия энергии и '
                 'вывешивания бирок.' % reason)
    else:
        L.append('Безопасность: %s.' % reason)
    if h['seized']:
        L.append('Предосторожность: в истории станка было заклинивание (%s).' % ', '.join(h['seized']))
    start = parse_dt(event['started_at'])
    L += ['', '# Поломка: %s, %s' % (event['asset_id'], fmt_ts(start)), '']
    L.append('- Событие словами наладчика: «%s».%s' % (event['symptom'], (' Коды на пульте: %s.' % event['codes'])
                                                       if event.get('codes') else ''))
    if event.get('ended_at'):
        L.append('- Простой: %s мин (с %s по %s).' % (event['duration_minutes'], fmt_ts(start),
                                                     fmt_ts(parse_dt(event['ended_at']))))
    else:
        L.append('- Станок стоит с %s: минуты простоя пока не оценены.' % fmt_ts(start))
    L.append('- Станок: %s; модель — %s (%s).' % (event['asset_id'] + (' (%s)' % event['asset_note']
                                                                       if event.get('asset_note') else ''),
                                                  h['model'] or 'неизвестна', h['model_source']))
    fr = h['freshness']
    if not fr['file']:
        L.append('- Выгрузки ремонтов нет (%s). Подойдёт любое из трёх: свежая выгрузка заявок станка, заявки '
                 'вставкой в разговор или рассказ наладчика о недавних работах.' % h['origin'])
    elif fr['untrusted']:
        L.append('- Свежесть: в выгрузке ремонтов %s даты из будущего (%s) — время источника не доверено, возраст '
                 'не называю.' % (fr['file'], ', '.join(fr['future'])))
    elif fr['formed']:
        L.append('- Свежесть: выгрузка ремонтов %s сформирована %s (%s дн. назад, %s)%s' % (
            fr['file'], fr['formed'], fr['age_days'], fr['how'],
            '; заявок после неё в выгрузке нет — самые близкие к поломке могут отсутствовать.' if fr['before_event']
            else '.'))
    else:
        L.append('- Свежесть: когда сформирована выгрузка ремонтов %s, неизвестно.' % fr['file'])
    L.append('- Датчики: %s' % h['sensors']['text'])
    if event.get('duration_minutes') is not None:
        L.append('- Цена простоя: %s' % (
            '%s ₽ (%s).' % (fmt_num(h['rate']['cost'], 2), h['rate']['why']) if h['rate']['ok'] else
            'не оценена — %s. Только минуты и часы, никаких «типовых» сумм.' % h['rate']['why']))
    L += ['', '## Что нашли запросы', '']
    for n, key, title in ((1, 'q1', 'этот станок'), (2, 'q2', 'станки той же модели')):
        q = h[key]
        nm = 'asset' if n == 1 else 'sisters'
        rows = F.rows
        L.append('Запрос %d — %s. Фильтр: %s. Записей: %s; содержательных: %s из %s (шаблонных %s, пустых по смыслу %s).'
                 % (n, title, q['filter'], rows['q.%s.records' % nm]['value'], rows['q.%s.usable' % nm]['value'],
                    rows['q.%s.records' % nm]['value'], rows['q.%s.template' % nm]['value'],
                    rows['q.%s.empty' % nm]['value']))
        if q['rows']:
            L += ['', '| Заявка | Станок | Открыта | Вид | Что сделано | Цитировать |', '|---|---|---|---|---|---|']
            for x in q['rows']:
                L.append('| %s | %s | %s | %s | %s | %s |' % (x['ticket'], x['asset'], x['opened'], x['kind'] or '—',
                                                            x['notes'] if x['class'] != 'template' else
                                                            '(шаблон, ниже)', CLASS_WORDS[x['class']]))
        else:
            L.append('По этому фильтру записей нет. Это не значит, что так ломается впервые: поиск по %s ничего не '
                     'нашёл.' % h['origin'])
        L.append('')
    if h['signals']:
        L.append('Слова-сигналы в записях станка: %s.' % ', '.join('«%s» — %d' % kv for kv in h['signals'].items()))
    else:
        L.append('Слов-сигналов («опять», «снова», «временно» и подобных) в записях станка нет.')
    L += ['', '## Шаблоны — не цитировать', '']
    if h['templates_shown']:
        for t in h['templates_shown']:
            L.append('- «%s» — одинаковый текст на разных станках (станков: %d, моделей: %d — %s): не про этот '
                     'станок. Заявки: %s.' % (t['text'], len(t['assets']), len(t['models']), ', '.join(t['models']),
                                              ', '.join(t['tickets'])))
    else:
        L.append('В записях запросов шаблонов нет.')
    L += ['', '## Таблица чисел', '', F.table(), '', '## ППР', '']
    if event.get('ppr_interval'):
        L.append('Текущий интервал ППР со слов человека: «%s».' % event['ppr_interval'])
    else:
        L.append('Текущий интервал ППР не назван. В разделе ППР первой строкой напиши вопрос: «%s»' %
                 ppr_question(event['asset_id']))
    gap = 'между ними в среднем %s дн.' % h['corrective_gap'] if h['corrective_gap'] is not None else \
        'среднего промежутка нет (их меньше двух)'
    L.append('Аварийных ремонтов станка в выгрузке: %d; %s' % (len(h['corrective']), gap))
    L += ['', END_MARK, '']
    return '\n'.join(L)


SKELETON = '\n'.join([
    PARTS[0], '',
    '### Причина 1: <название причины> — уверенность: средняя',
    '**Доводы за:** ', '**Доводы против:** ', '**Первая проверка:** ', '**Ожидаемый ремонт:** ', '',
    PARTS[1], '', ''])


def split(text):
    """Разбор → (часть программы с меткой, часть модели) или (None, текст)."""
    i = text.find(END_MARK)
    if i < 0:
        return None, text
    return text[:i + len(END_MARK)], text[i + len(END_MARK):]


def digest(text):
    return hashlib.sha256(text.replace('\r\n', '\n').encode('utf-8')).hexdigest()


# ---------------------------------------------------------------- проверка разбора

def candidates(part):
    """Часть модели → (причины, ошибки)."""
    errs, cands = [], []
    m = re.search(r'^%s\s*$' % re.escape(PARTS[0]), part, re.M)
    if not m:
        return [], ['нет раздела «%s»' % PARTS[0]]
    end = part.find(PARTS[1])
    block = part[m.end():end if end > m.end() else len(part)]
    cur = None
    for line in block.split('\n'):
        if line.startswith('###'):
            mc = RX_CAND.match(line.strip())
            if not mc or mc.group(3).lower() not in CONFIDENCE:
                errs.append('заголовок «%s» не по форме «### Причина N: название — уверенность: высокая, средняя или '
                            'низкая»' % line.strip())
                cur = None
                continue
            cur = OrderedDict([('n', int(mc.group(1))), ('title', mc.group(2).strip()),
                               ('confidence', mc.group(3).lower()), ('labels', []), ('text', OrderedDict())])
            cands.append(cur)
            continue
        if cur is None:
            continue
        ml = RX_LABEL.match(line)
        if ml:
            cur['labels'].append(ml.group(1))
            cur['text'][ml.group(1)] = ml.group(2).strip()
            cur['last'] = ml.group(1)
        elif cur.get('last') and line.strip():
            cur['text'][cur['last']] = (cur['text'][cur['last']] + ' ' + line.strip()).strip()
    if not cands and not errs:
        errs.append('в разделе «%s» нет ни одной причины' % PARTS[0])
    for c in cands:
        if '<' in c['title'] or not c['title']:
            errs.append('причина %d: впиши название вместо заготовки' % c['n'])
        if c['labels'] != list(LABELS):
            errs.append('причина %d: подзаголовки должны идти ровно так: %s — есть: %s' % (
                c['n'], ' / '.join(LABELS), ' / '.join(c['labels']) or 'ни одного'))
        for lb in LABELS:
            if lb in c['text'] and not c['text'][lb]:
                errs.append('причина %d: «%s» пусто' % (c['n'], lb))
    if [c['n'] for c in cands] != list(range(1, len(cands) + 1)):
        errs.append('причины нумеруются подряд с 1')
    return cands, errs


def ticket_regex(known):
    prefixes = sorted({re.match(r'^(\D*?)\d', t).group(1) for t in known if re.match(r'^\D*?\d', t)} - {''})
    if not prefixes:
        return None
    return re.compile(r'(?<![\w-])(?:%s)\d+(?![\w-])' % '|'.join(re.escape(p) for p in prefixes))


def check_part(part, h, event):
    """Часть модели → (причины, ошибки). Каждая ошибка — что поправить."""
    cands, errs = candidates(part)
    known = set(h['known_tickets'])
    citable = set(h['citable'])
    rx = ticket_regex(known)
    for c in cands:
        za = c['text'].get('Доводы за', '')
        whole = ' '.join(c['text'].values())
        cited = sorted(set(rx.findall(whole))) if rx else []
        c['cited'] = []
        for t in cited:
            if t not in known:
                errs.append('причина %d: заявки %s нет в выгрузке ремонтов' % (c['n'], t))
            elif h['ticket_class'].get(t) == 'template':
                errs.append('причина %d: %s — шаблонная запись (одинаковый текст на станках разных моделей), не '
                            'довод; убери её' % (c['n'], t))
            elif h['ticket_class'].get(t) == 'empty':
                errs.append('причина %d: в %s ничего не сказано («%s»), это не довод' % (
                    c['n'], t, next((x['notes'] for x in h['q1']['rows'] + h['q2']['rows'] if x['ticket'] == t), '')))
            elif t not in citable:
                errs.append('причина %d: %s не из выборки запросов (не этот станок и не станок той же модели по '
                            'симптому)' % (c['n'], t))
            elif t in za:
                c['cited'].append(t)
        if not c['cited'] and 'догадка' not in low(za):
            errs.append('причина %d: в «Доводы за» нет номера заявки из выборки — допиши слово «догадка»: это '
                        'рассуждение, а не довод' % c['n'])
    text = norm_note(part)
    for t in h['templates']:
        if len(t['norm']) >= 8 and t['norm'] in text:
            errs.append('цитата шаблона «%s» — одинаковый текст на разных станках (%d), не про этот станок; убери '
                        'её' % (t['text'], len(t['assets'])))
    m = FORBIDDEN.search(part)
    if m:
        errs.append('«%s»: нет записей — это не «впервые». Пиши: «по фильтру … записей нет»' % m.group(0))
    figs = {str(x) for x in h['figure_values']}
    for m in RX_COUNT.finditer(part):
        if m.group(1) not in figs:
            errs.append('число «%s» — не из таблицы чисел; бери числа только оттуда' % m.group(0))
    if not h['rate']['ok'] and re.search(r'₽|руб', part, re.I):
        errs.append('простой в рублях без ставки: %s. Оставь минуты и часы' % h['rate']['why'])
    i = part.find(PARTS[1])
    if i < 0:
        errs.append('нет раздела «%s»' % PARTS[1])
    else:
        ppr = part[i + len(PARTS[1]):].strip()
        if not ppr:
            errs.append('раздел ППР пуст: что поменять в интервале или в работах ППР для этого узла')
        elif not event.get('ppr_interval') and ppr_question(event['asset_id']) not in ppr:
            errs.append('интервал ППР не назван — первой строкой раздела ППР напиши вопрос дословно: «%s»' %
                        ppr_question(event['asset_id']))
    return cands, errs


# ---------------------------------------------------------------- запись простоя (договор downtime-record)

def build_record(case, event, h, cands, kv, rules):
    first = cands[0]
    confirmed = kv.get('technician') == 'confirmed'
    rec = OrderedDict()
    rec['contract_version'] = CONTRACT
    rec['site'] = event['site']
    rec['asset_id'] = event['asset_id']
    rec['asset_id_verbatim'] = event['asset_id_verbatim']
    rec['started_at'] = event['started_at']
    rec['ended_at'] = event.get('ended_at')
    rec['duration_minutes'] = event.get('duration_minutes')
    rec['reason_code'] = event.get('reason_code') or None
    rec['reason_text'] = event['symptom']
    rec['production_wo'] = event.get('production_wo') or None
    rec['production_wo_verbatim'] = event.get('production_wo') or None
    start = parse_dt(event['started_at'])
    rec['shift'] = shift_of(start, rules)
    rec['production_day'] = str(prod_day(start, rules))
    rec['source_system'] = 'breakdown_diagnosis'
    rec['source_ref'] = 'поломки/%s' % case
    rec['diagnosis_ref'] = 'breakdown/%s/разбор.md' % case
    rec['leading_cause'] = kv['cause'] if confirmed else first['title']
    rec['leading_cause_confidence'] = 'high' if confirmed else CONFIDENCE[first['confidence']]
    rec['cited_work_orders'] = first['cited']
    rec['safety_flagged'] = h['safety'][0]
    rec['safety_reason'] = h['safety'][1]
    rec['pm_adjustment_proposed'] = True
    rec['maintenance_wo'] = kv.get('maintenance_wo') or None
    rec['diagnosis_state'] = 'technician_confirmed' if confirmed else 'advisory'
    rec['technician_step'] = kv.get('technician') or 'pending'
    rec['supersedes'] = None
    rec['superseded_by'] = None
    return rec


def validate_record(rec):
    """Запись по договору → список нарушений (пустой — годна)."""
    errs = []
    if tuple(rec) != DOWNTIME_FIELDS:
        errs.append('поля не по форме записи')
    for k in REQUIRED:
        if rec.get(k) in (None, ''):
            errs.append('обязательное поле пусто: %s' % k)
    s = parse_dt(rec.get('started_at'))
    if s is None or s.tzinfo is None:
        errs.append('started_at без пояса')
    if not isinstance(rec.get('safety_flagged'), bool):
        errs.append('safety_flagged не true/false')
    if rec.get('safety_flagged') and not rec.get('safety_reason'):
        errs.append('угроза без причины')
    if (rec.get('ended_at') is None) != (rec.get('duration_minutes') is None):
        errs.append('ended_at и duration_minutes пусты не вместе')
    if rec.get('duration_minutes') == 0 and rec.get('ended_at') is None:
        errs.append('идущий простой с нулём минут')
    if rec.get('diagnosis_state') not in ('advisory', 'technician_confirmed', 'superseded'):
        errs.append('diagnosis_state не по форме записи')
    if rec.get('technician_step') not in ('confirmed', 'pending', 'skipped'):
        errs.append('technician_step не по форме записи')
    if rec.get('leading_cause_confidence') not in (None, 'high', 'medium', 'low'):
        errs.append('leading_cause_confidence не по форме записи')
    if rec.get('diagnosis_state') == 'technician_confirmed' and rec.get('technician_step') != 'confirmed':
        errs.append('подтверждено без шага наладчика')
    if (rec.get('diagnosis_state') == 'superseded') != bool(rec.get('superseded_by')):
        errs.append('заменено без ссылки на заменившую запись или ссылка без пометки «заменено»')
    return errs


def same_stoppage(rec, folder, own_name, rules):
    """Другая запись в папке поломок на ту же остановку (тот же станок, смена и сутки) → имя файла или None."""
    if not os.path.isdir(folder):
        return None
    for fn in sorted(os.listdir(folder)):
        if fn == own_name or not fn.lower().endswith('.json'):
            continue
        try:
            with open(os.path.join(folder, fn), encoding='utf-8-sig') as f:
                d = json.load(f)
        except (OSError, ValueError):
            continue
        for r in d if isinstance(d, list) else [d]:
            if not isinstance(r, dict) or r.get('asset_id') != rec['asset_id'] or \
                    r.get('diagnosis_state') == 'superseded':
                continue
            s = parse_dt(r.get('started_at'))
            if s is None or s.tzinfo is None:
                continue
            if str(prod_day(s, rules)) == rec['production_day'] and shift_of(s, rules) == rec['shift']:
                return fn
    return None


def stoppage_threat(rec, folder, fn, rules):
    """Угроза в прежней записи той же остановки (файл fn) → её причина или None."""
    try:
        with open(os.path.join(folder, fn), encoding='utf-8-sig') as f:
            d = json.load(f)
    except (OSError, ValueError):
        return None
    for r in d if isinstance(d, list) else [d]:
        if not isinstance(r, dict) or r.get('asset_id') != rec['asset_id'] or r.get('diagnosis_state') == 'superseded':
            continue
        s = parse_dt(r.get('started_at'))
        if s is None or s.tzinfo is None:
            continue
        if str(prod_day(s, rules)) == rec['production_day'] and shift_of(s, rules) == rec['shift'] and \
                r.get('safety_flagged') is not False:
            return r.get('safety_reason') or 'угроза отмечена, причина не записана'
    return None


SUPERSEDE_YES = {'та же заменить', 'та же', 'заменить', 'да', 'согласен', 'согласна', 'подтверждаю', 'утверждаю'}
SUPERSEDE_NO = {'разные', 'разные остановки', 'нет', 'не та', 'не та же', 'другая', 'другая остановка'}
THREAT_CLEARED = {'та же угроза снята', 'угроза снята'}
THREAT_STAYS = {'та же угроза остается', 'угроза остается'}


def supersede_answer(words, threat):
    """Ответ человека на «та же остановка?» → 'replace' | 'threat_cleared' | 'threat_stays' | 'different' | None.
    None — не ответ, вопрос задаётся снова. Если прежняя запись несёт угрозу, а новая нет (threat), замена — только
    с прямым словом про эту угрозу: «да» и «та же, заменить» её не снимают (проверка Fable 05.12)."""
    if '?' in (words or ''):
        return None
    a = re.sub(r'\s+', ' ', re.sub(r'[^\w\s]', ' ', low(words))).strip()
    if a in SUPERSEDE_NO:
        return 'different'
    if threat:
        if a in THREAT_CLEARED:
            return 'threat_cleared'
        if a in THREAT_STAYS:
            return 'threat_stays'
        return None
    return 'replace' if a in SUPERSEDE_YES else None


def supersede(rec, folder, fn, rules):
    """Повторный разбор той же остановки: прежняя запись в файле fn получает пометку «заменено» и ссылку на новую,
    новая — ссылку на прежнюю. Прежняя остаётся в папке: по ней видно, что причину пересмотрели. → source_ref
    прежней."""
    p = os.path.join(folder, fn)
    with open(p, encoding='utf-8-sig') as f:
        d = json.load(f)
    was = None
    out = []
    for r in d if isinstance(d, list) else [d]:
        if isinstance(r, dict) and r.get('asset_id') == rec['asset_id'] and r.get('diagnosis_state') != 'superseded':
            s = parse_dt(r.get('started_at'))
            if s is not None and s.tzinfo is not None and str(prod_day(s, rules)) == rec['production_day'] and \
                    shift_of(s, rules) == rec['shift']:
                r = OrderedDict([(k, r.get(k)) for k in DOWNTIME_FIELDS] +
                                [(k, v) for k, v in r.items() if k not in DOWNTIME_FIELDS])
                r['contract_version'] = CONTRACT
                r['diagnosis_state'] = 'superseded'
                r['superseded_by'] = rec['source_ref']
                was = r.get('source_ref') or 'поломки/%s' % os.path.splitext(fn)[0]
        out.append(r)
    rec['supersedes'] = was
    write_json(p, out if isinstance(d, list) else out[0])
    return was


def mes_pair(rec, src, rules, now):
    """Предпросмотр пары в выгрузке простоев по правилу утреннего отчёта. → (строка MES или None, слова)."""
    if not src.downtime:
        return None, 'выгрузки простоев MES нет — запись войдёт в журнал отдельной строкой'
    tz, words = clock(rules, 'downtime')
    skew = src.skewed('downtime', 'maintenance')
    if tz is None or skew:
        return None, ('часы выгрузки простоев %s — ту же остановку в MES по времени не ищу. Утренний отчёт найдёт её сам по правилу «%s»'
                      % (skew or words, PAIR_RULE))
    start = parse_dt(rec['started_at'])
    best = None
    for r in src.downtime:
        if r['asset'] != rec['asset_id']:
            continue
        s, _ = parse_ts(r['start'], tz)
        if s is None or s > now:
            continue
        if str(prod_day(s, rules)) == rec['production_day'] and shift_of(s, rules) == rec['shift']:
            d = abs((s - start).total_seconds())
            if best is None or d < best[0]:
                best = (d, s, r)
    if best is None:
        return None, 'той же остановки в MES нет (%s) — запись войдёт в журнал отдельной строкой' % PAIR_RULE
    s = best[1].astimezone(rules['tz'])
    return best[2], ('В MES это та же остановка — строка %s, %s; в отчёте цеха она учтётся один раз.'
                     % (rec['asset_id'], fmt_ts(s)))


# ---------------------------------------------------------------- худшее оборудование

def comp_rank(items, key):
    """Ранг 1, 2, 2, 4: равные — один ранг, ничья законна."""
    ranks, prev, r = [], object(), 0
    for i, it in enumerate(items):
        k = key(it)
        if k != prev:
            r, prev = i + 1, k
        ranks.append(r)
    return ranks


def theme(notes):
    """Слова, повторяющиеся в содержательных записях станка (в двух и больше) → «слова — в N из M» или None.
    Не больше трёх слов, с наибольшим числом записей; при равенстве — в порядке появления."""
    if len(notes) < 2:
        return None
    c, word, order = Counter(), {}, []
    for n in notes:
        seen = set()
        for w in re.findall(r'[а-яa-z]+', low(n)):
            if len(w) < 4 or w in STOP or w in EMPTY_WORDS:
                continue
            s = w[:5]
            if s not in word:
                word[s] = w
                order.append(s)
            seen.add(s)
        c.update(seen)
    top = max(c.values()) if c else 0
    if top < 2:
        return None
    best = [s for s in order if c[s] == top][:3]
    return '%s — в %d из %d записей' % (', '.join('«%s»' % word[s] for s in best), top, len(notes))


def fleet(src, rules, pr, now, wfrom=None, wto=None):
    """Рейтинг худшего оборудования → (модель рейтинга, таблица чисел)."""
    F = Figures()
    cls, _ = classify(src)
    ppr = {c.upper() for c in pr.get('ppr_codes') or ['ППР', 'ПЛАНОВЫЙ РЕМОНТ', 'ТО']}
    uncoded = {c.lower() for c in pr.get('uncoded_codes') or ['прочее', 'прочие', 'другое', 'без причины', '-']}
    events, untrusted, seen = [], [], set()
    if src.downtime:
        tz, words = clock(rules, 'downtime')
        basis = 'выгрузка простоев %s' % (src.files.get('downtime') or '')
        if tz is None:
            tz, words = rules['tz'], 'не объявлены — прочитаны как местное время площадки'
        for r in src.downtime:
            s, _ = parse_ts(r['start'], tz)
            if s is None:
                continue
            if s > now:
                untrusted.append(r['ref'])
                continue
            key = (r['asset'], s)
            if key in seen:
                continue
            seen.add(key)
            e, _ = parse_ts(r['end'], tz)
            stated = parse_num(r['minutes'])
            mins, ongoing = None, False
            if e is None and stated is None:
                ongoing = True
            elif e is None:
                mins = stated
            elif e >= s:
                span = (e - s).total_seconds() / 60.0
                mins = span if stated is None or abs(stated - span) <= 1 else None
            code = (r['reason'] or '').strip()
            if code.upper() in ppr:
                continue
            events.append(OrderedDict([('asset', r['asset']), ('day', prod_day(s, rules)), ('minutes', mins),
                                       ('ongoing', ongoing), ('code', code or '(пусто)'),
                                       ('uncoded', not code or code.lower() in uncoded), ('ref', r['ref'])]))
    else:
        basis, words = 'аварийные заявки на ремонт (выгрузки простоев нет)', 'даты заявок'
        for r in src.maintenance:
            if low(r['kind']) not in CORRECTIVE:
                continue
            o, c = parse_dt(r['opened']), parse_dt(r['closed'])
            if o is None:
                continue
            o = o.replace(tzinfo=rules['tz']) if o.tzinfo is None else o
            c = (c.replace(tzinfo=rules['tz']) if c and c.tzinfo is None else c)
            mins = (c - o).total_seconds() / 60.0 if c and c >= o else None
            events.append(OrderedDict([('asset', r['asset']), ('day', prod_day(o, rules)), ('minutes', mins),
                                       ('ongoing', c is None), ('code', r['reason'] or '(пусто)'),
                                       ('uncoded', not r['reason']), ('ref', r['ref'])]))
    days = sorted(e['day'] for e in events)
    d_from = parse_date(wfrom) if wfrom else (days[0] if days else None)
    d_to = parse_date(wto) if wto else (days[-1] if days else None)
    win = [e for e in events if d_from and d_from <= e['day'] <= d_to]
    hist = OrderedDict()
    for r in src.maintenance:
        hist.setdefault(r['asset'], []).append(r)
    period = '%s — %s' % (fmt_day(d_from), fmt_day(d_to))
    rows = OrderedDict()
    for e in win:
        a = rows.setdefault(e['asset'], OrderedDict([('asset', e['asset']), ('events', 0), ('minutes', 0.0),
                                                     ('with_minutes', 0), ('ongoing', 0), ('codes', Counter())]))
        a['events'] += 1
        a['codes'][e['code']] += 1
        if e['ongoing']:
            a['ongoing'] += 1
        elif e['minutes'] is not None:
            a['minutes'] += e['minutes']
            a['with_minutes'] += 1
    for a, r in rows.items():
        hs = hist.get(a, [])
        r['name'] = (src.assets.get(a) or {}).get('name') or ''
        r['mttr'] = round(r['minutes'] / r['with_minutes'], 1) if r['with_minutes'] else None
        top = sorted(r['codes'].items(), key=lambda kv: (-kv[1], kv[0]))[0]
        r['top_code'], r['top_share'] = top[0], round(top[1] / float(r['events']), 3)
        good = [x['notes'] for x in hs if cls.get(x['ticket']) in ('own', 'model_repeat')]
        r['notes'] = '%d из %d' % (len(good), len(hs))
        r['theme'] = theme(good)
        r['signals'] = sum(1 for x in hs if cls.get(x['ticket']) != 'template' and any(w in low(x['notes'])
                                                                                     for w in SIGNALS))
        firsts = sorted(parse_date(x['opened']) for x in hs if parse_date(x['opened']))
        if not hs:
            r['coverage'] = 'истории ремонтов нет'
        elif firsts and d_from and firsts[0] > d_from:
            r['coverage'] = 'история с %s' % fmt_day(firsts[0])
        else:
            r['coverage'] = 'весь срок'
        del r['codes']
        F.add('fleet.%s.minutes' % a, '%s: минут простоя' % a, round(r['minutes'], 1), basis, period +
              ', без ППР и идущих')
        F.add('fleet.%s.events' % a, '%s: событий' % a, r['events'], basis, period + ', без ППР')
    # в рейтинг минут — только станки с доверенными минутами; идущая остановка — не ноль, а «вне рейтинга»
    by_min = sorted((r for r in rows.values() if r['with_minutes']), key=lambda r: (-r['minutes'], r['asset']))
    for r, k in zip(by_min, comp_rank(by_min, lambda r: round(r['minutes'], 1))):
        r['rank_minutes'] = k
    by_cnt = sorted(rows.values(), key=lambda r: (-r['events'], r['asset']))
    for r, k in zip(by_cnt, comp_rank(by_cnt, lambda r: r['events'])):
        r['rank_events'] = k
    total = len(win)
    unc = sum(1 for e in win if e['uncoded'])
    F.add('fleet.events', 'Событий в окне', total, basis, period + ', без ППР')
    F.add('fleet.uncoded', 'Событий без причины или «прочее»', unc, basis, period)
    share = round(unc / float(total), 3) if total else None
    F.add('fleet.uncoded_share', 'Доля событий без причины, %', round(share * 100, 1) if share is not None else None,
          'расчёт разбора', 'без причины / все события')
    model = OrderedDict([
        ('period', period), ('from', str(d_from) if d_from else None), ('to', str(d_to) if d_to else None),
        ('basis', basis), ('clock', words), ('origin', src.origin), ('events', total), ('uncoded', unc),
        ('uncoded_share', share), ('untrusted', untrusted),
        ('by_minutes', [r['asset'] for r in by_min]), ('by_events', [r['asset'] for r in by_cnt]), ('rows', rows),
        ('ongoing', [r['asset'] for r in by_cnt if r['ongoing']]),
        ('out_of_minutes', [r['asset'] for r in by_cnt if not r['with_minutes']]),
        ('no_history', sorted(a for a in set(rows) | set(src.assets) if a not in hist)),
        ('no_events', sorted(a for a in src.assets if a not in rows and a in hist))])
    return model, F


def fleet_page(m, F):
    L = ['# Худшее оборудование: %s' % m['period'], '']
    L.append('События: %s; часы: %s. Источник: %s.' % (m['basis'], m['clock'], m['origin']))
    if m['uncoded_share'] is not None and m['uncoded_share'] >= 0.2:
        L.append('Причина не записана или «прочее» у %s %% событий (%d из %d): рейтинг по причинам ненадёжен, '
                 'а запись причин — сама по себе то, что стоит наладить.' % (
                     fmt_num(m['uncoded_share'] * 100, 1), m['uncoded'], m['events']))
    if m['untrusted']:
        L.append('Строки с временем из будущего не учтены: %s.' % ', '.join(m['untrusted']))
    L += ['', 'Два рейтинга, потому что они про разное: много минут при малом числе событий — крупный узел, '
              'ремонт или запчасть на полку; много событий по нескольку минут — хронические мелкие остановки, '
              'чаще их лечит ППР или наладка. Равные значения — один ранг.', '']
    head = ['| Ранг | Станок | Минут | Событий | Среднее восстановление, мин | Частая причина | Записи ремонтов: '
            'содержательных | Повторяется в записях | Слова-сигналы | История |', '|---|---|---|---|---|---|---|---|---|---|']
    for title, order, rk in (('## По минутам простоя', m['by_minutes'], 'rank_minutes'),
                             ('## По частоте', m['by_events'], 'rank_events')):
        L += [title, ''] + head
        for a in order:
            r = m['rows'][a]
            L.append('| %d | %s%s | %s%s | %d | %s | %s (%s %%) | %s | %s | %d | %s |' % (
                r[rk], a, (' (%s)' % r['name']) if r['name'] else '',
                fmt_num(r['minutes'], 1) if r['with_minutes'] else '—',
                ' (+%d идёт)' % r['ongoing'] if r['ongoing'] else '', r['events'],
                fmt_num(r['mttr'], 1) if r['mttr'] is not None else '—', r['top_code'],
                fmt_num(r['top_share'] * 100, 0), r['notes'], r['theme'] or '—', r['signals'], r['coverage']))
        L.append('')
    if m['ongoing']:
        L.append('Станок стоит сейчас — его идущая остановка вне минут, это не ноль: %s.' % ', '.join(m['ongoing']))
    if m['out_of_minutes']:
        L.append('Вне рейтинга по минутам (доверенных минут нет — остановка идёт или минуты не сходятся): %s.' %
                 ', '.join(m['out_of_minutes']))
    if m['no_history']:
        L.append('Без истории ремонтов: %s. Это не значит, что они надёжны: о них нет данных.' %
                 ', '.join(m['no_history']))
    if m['no_events']:
        L.append('В окне простоев нет: %s.' % ', '.join(m['no_events']))
    L += ['', '## Таблица чисел', '', F.table(), '']
    return '\n'.join(L)
