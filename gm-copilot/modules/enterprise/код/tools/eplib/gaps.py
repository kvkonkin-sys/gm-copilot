# -*- coding: utf-8 -*-
"""Карта пробелов: «чего нет → какие навыки ограничены и чем» — кодом из профиля и данных, что есть в рабочей папке.

Таблица READERS — то же, что столбец «Если пусто» договора enterprise-profile, по навыкам-читателям. Значения ставок
в карту не идут: только есть ли ставка и в каком она состоянии.
"""
import os
from collections import OrderedDict

from eplib.common import mod_dir, plural, read_json, show
from eplib.model import DAY_KIND_TEXT, RATES, SYSTEMS, rate_state, site_name
from eplib.scan import seen_folders

SHOP, BREAK, SALES, QUAL, SUPPLY, DATA = ('Утренний отчёт цеха', 'Поломка оборудования', 'Продажи: запрос и КП',
                                         'Качество: акт и 8D', 'Снабжение: запрос поставщикам', 'Данные компании')
# id пробела → (чего нет словами, [(навык, чем ограничен)])
READERS = OrderedDict([
    ('company', ('название предприятия', [(SHOP, 'отчёт без названия предприятия')])),
    ('site', ('площадка', [(SHOP, 'спросит площадку перед счётом'), (BREAK, 'спросит, где стоит станок'),
                           (DATA, 'спросит площадку выгрузок')])),
    ('tz', ('часовой пояс площадки', [(SHOP, 'спросит пояс — без него сутки и смены не считаются'),
                                      (BREAK, 'спросит пояс до записи простоя'),
                                      (SALES, 'время поступления запроса — по часам компьютера')])),
    ('day_start', ('начало производственных суток', [(SHOP, 'спросит начало суток'),
                                                     (BREAK, 'спросит начало суток')])),
    ('night_shift', ('правило ночной смены', [(SHOP, 'спросит, к каким суткам относится смена через полночь'),
                                              (BREAK, 'относит ночную смену к суткам начала и говорит, что правило '
                                                      'не задано')])),
    ('shifts', ('график смен', [(SHOP, 'берёт смены из выгрузки выпуска')])),
    ('systems', ('названия систем (учётная, цех, ремонты)', [(DATA, 'называет систему по шапке файла с пометкой '
                                                                    '«выведено из файла — подтвердите»')])),
    ('system_zone', ('пояс времени системы', [(DATA, 'спросит пояс; до ответа события разных систем по времени не '
                                                     'сопоставляются'),
                                              (SHOP, 'часы выгрузки считает местными и говорит, что они не заданы')])),
    ('rate.downtime', ('стоимость часа простоя', [(SHOP, 'без денег простоя — только минуты'),
                                                  (BREAK, 'простой только в часах, без рублей')])),
    ('rate.labor', ('ставка труда', [(SALES, 'КП не считается: без ставки труда нет цены')])),
    ('rate.labor.with_contributions', ('с взносами ли ставка труда', [(SALES, 'калькуляция отказывает: одна и та же '
                                                                               'ставка даёт разную себестоимость')])),
    ('rate.labor.contributions', ('процент страховых взносов к ставке труда без взносов',
                                  [(SALES, 'КП без цены: без взносов себестоимость занижена, процент не придумывается')])),
    ('rate.overhead', ('накладные', [(SALES, 'КП не считается: без накладных нет цены')])),
    ('rate.overhead.base', ('база накладных (машино-час или % от зарплаты)', [(SALES, 'калькуляция отказывает')])),
    ('rate.vat', ('ставка НДС', [(SALES, 'КП не считается: без НДС нет цены с налогом')])),
    ('margin.kind', ('вид правила прибыли (наценка или доля в цене)',
                     [(SALES, 'КП не считается: одно число прибыли даёт две разные цены')])),
    ('margin.value', ('процент прибыли', [(SALES, 'КП без цены — только себестоимость')])),
    ('revision_in_1c', ('где в учётной системе ревизия чертежа',
                        [(SUPPLY, 'проверка ревизии назовёт, где искала, и что место не задано; остановка при '
                                  'расхождении ревизий остаётся')])),
    ('complaint_window', ('срок уведомления заказчика о браке',
                          [(QUAL, 'срок уведомления берёт только из договора заказчика, с цитатой; нет цитаты — '
                                  '«окно неизвестно»')])),
    ('scrap_valuation', ('основа оценки брака в рублях', [(SHOP, 'брак — в штуках, без рублей'),
                                                          (QUAL, 'потери от брака в рублях не оцениваются')])),
    ('vocabulary', ('словарь предприятия', [(SHOP, 'говорит общими словами и называет их общими'),
                                            (DATA, 'то же')])),
    ('exports', ('выгрузки из систем', [(SHOP, 'не на чем считать'), (BREAK, 'нет истории ремонтов и простоев'),
                                        (DATA, 'нечего сводить')])),
    ('capabilities', ('возможности цеха для продаж (процессы, габариты, материалы)',
                      [(SALES, '«браться или нет» — без проверки возможностей, так и сказано')])),
])
SHORT = 6                         # строк пробелов в коротком ответе входа; остальное — в полной карте
STATE_WORDS = {'placeholder': 'условная', 'expired': 'истекла', 'undated': 'без даты', 'nosource': 'без источника',
               'future': 'дата позже сегодняшней, ещё не действует'}


def _read(p):
    try:
        return read_json(p) if os.path.isfile(p) else None
    except (OSError, ValueError):
        return None


def _nonempty(d):
    return os.path.isdir(d) and any(not n.startswith('.') for n in os.listdir(d))


def module_files():
    """Что есть в данных модулей: свои настройки (запасные) и выгрузки."""
    shop = _read(os.path.join(mod_dir('shop-floor'), 'profile.json')) or {}
    brk = _read(os.path.join(mod_dir('breakdown'), 'profile.json')) or {}
    rates = _read(os.path.join(mod_dir('sales'), 'rates.json')) or {}
    exports = [p for p in (os.path.join(mod_dir('company-data'), 'набор.json'),) if os.path.isfile(p)] + [
        d for d in (os.path.join(mod_dir('shop-floor'), 'выгрузки'), os.path.join(mod_dir('breakdown'), 'выгрузки'),
                    os.path.join(mod_dir('company-data'), 'выгрузки')) if _nonempty(d)] + seen_folders()
    return {'shop': shop, 'breakdown': brk, 'rates': rates, 'exports': exports,
            'capabilities': os.path.isfile(os.path.join(mod_dir('sales'), 'profile.json'))}


def _module_site(m, field):
    for src, title in ((m['shop'], 'настройки отчёта цеха'), (m['breakdown'], 'настройки поломки')):
        for s in (src.get('sites') or {}).values():
            if s.get(field):
                return title
    return None


def compute(pr, day=None):
    """→ [пробел]: {id, what, readers, state, fallback}. state — «нет» или состояние ставки; fallback — где модуль
    возьмёт значение сам (свой файл), тогда навыки не ограничены, но профиль неполон."""
    m = module_files()
    out = []

    def gap(gid, state='нет', fallback=None, what=None):
        w, readers = READERS[gid]
        out.append({'id': gid, 'what': what or w, 'readers': readers, 'state': state, 'fallback': fallback})

    if not pr.get('company'):
        gap('company', fallback='настройки отчёта цеха' if m['shop'].get('company') else None)
    site = site_name(pr)
    s = (pr.get('sites') or {}).get(site) or {}
    if not site:
        gap('site', fallback=_module_site(m, 'time_zone') and 'настройки отчёта цеха или поломки')
    for gid, field in (('tz', 'time_zone'), ('day_start', 'day_start'), ('night_shift', 'night_shift'),
                       ('shifts', 'shifts')):
        if not s.get(field):
            gap(gid, fallback=_module_site(m, field))
    systems = pr.get('systems') or {}
    if not any((systems.get(c) or {}).get('name') for c in ('erp', 'mes', 'cmms')):
        gap('systems')
    for cat, sy in systems.items():
        if sy.get('name') and not sy.get('zone') and cat in SYSTEMS:
            gap('system_zone', what='пояс времени системы «%s»' % sy['name'])
    rates = pr.get('rates') or {}
    for kind in RATES:
        st = rate_state(rates.get(kind), day, pr)
        if st == 'ok':
            continue
        fb = None
        if kind == 'downtime' and ((m['shop'].get('downtime_rate') or {}).get('rub_per_hour')):
            fb = 'настройки отчёта цеха'
        elif kind != 'downtime' and (m['rates'].get(kind) or {}).get('value') is not None:
            fb = 'настройки продаж'
        if st == 'placeholder':
            out.append({'id': 'rate.%s' % kind, 'what': '%s — условное значение, не подтверждено' % READERS['rate.%s' % kind][0],
                        'readers': [(r, 'считает и помечает число как условное')
                                    for r, _ in READERS['rate.%s' % kind][1]],
                        'state': 'условная', 'fallback': None})
            continue
        gap('rate.%s' % kind, state=STATE_WORDS.get(st, 'нет'), fallback=fb,
            what=READERS['rate.%s' % kind][0] + ('' if st == 'missing' else ' — %s' % STATE_WORDS[st]))
    if rates.get('labor') and not isinstance(rates['labor'].get('with_contributions'), bool):
        gap('rate.labor.with_contributions')
    elif (rates.get('labor') or {}).get('with_contributions') is False and \
            rates['labor'].get('contributions_pct') is None:
        gap('rate.labor.contributions')
    if rates.get('overhead') and rates['overhead'].get('base') not in ('machine_hour', 'labor_percent'):
        gap('rate.overhead.base')
    mg = pr.get('margin') or {}
    if mg.get('kind') not in ('markup', 'share'):
        gap('margin.kind', fallback='настройки продаж' if (m['rates'].get('margin') or {}).get('kind') in (
            'markup', 'share') else None)
    st = rate_state(mg, day, pr)
    if st != 'ok':
        if st == 'placeholder':
            out.append({'id': 'margin.value', 'what': 'процент прибыли — условное значение, не подтверждено',
                        'readers': [(SALES, 'считает и помечает число как условное')], 'state': 'условная',
                        'fallback': None})
        else:
            gap('margin.value', state=STATE_WORDS.get(st, 'нет'),
                fallback='настройки продаж' if (m['rates'].get('margin') or {}).get('default') is not None else None)
    if not pr.get('revision_in_1c'):
        gap('revision_in_1c')
    c = pr.get('complaint_window') or {}
    if not ((c.get('days') and c.get('day_kind') in DAY_KIND_TEXT) or c.get('hours')):
        gap('complaint_window')
    if not (pr.get('scrap_valuation') or {}).get('basis'):
        gap('scrap_valuation')
    if not pr.get('vocabulary'):
        gap('vocabulary')
    if not m['exports']:
        gap('exports')
    if not m['capabilities']:
        gap('capabilities')
    return out


def waiting(pr):
    return [p for p in pr.get('proposed') or [] if p.get('state') in ('pending', 'shown')]


def text_full(pr, gaps, path, exists):
    lines = ['# Карта пробелов профиля предприятия', '',
             'Профиль: %s.' % (show(path) if exists else 'ещё не заведён'),
             'Значения ставок здесь не показаны — только есть ли ставка и в каком она состоянии.', '']
    limiting = [g for g in gaps if not g['fallback']]
    if limiting:
        lines += ['## Чего нет → какие навыки ограничены и чем', '', '| Чего нет | Навык | Чем ограничен |',
                  '|---|---|---|']
        for g in limiting:
            for i, (skill, limit) in enumerate(g['readers']):
                lines.append('| %s | %s | %s |' % (g['what'] if i == 0 else '', skill, limit))
        lines.append('')
    fb = [g for g in gaps if g['fallback']]
    if fb:
        lines += ['## Нет в профиле, но модуль берёт из своего файла', '',
                  'Навыки не ограничены. Перенести их в профиль программа предложит при следующем просмотре выгрузок — вы подтвердите.', '']
        lines += ['- %s — из файла «%s»' % (g['what'], g['fallback']) for g in fb]
        lines.append('')
    w = waiting(pr)
    if w:
        lines += ['## Ждут вашего «да»', '', 'Выведено из файлов: %s — навыки их не используют, пока вы не '
                  'подтвердите.' % plural(len(w), 'значение', 'значения', 'значений'), '']
    if not gaps and not w:
        lines.append('Пробелов нет: всё, что читают навыки производства, задано.')
    return '\n'.join(lines).rstrip() + '\n'


def text_short(pr, gaps, path):
    limiting = [g for g in gaps if not g['fallback']]
    fb = [g for g in gaps if g['fallback']]
    w = waiting(pr)
    if not limiting and not fb and not w:
        return 'Профиль предприятия полон: навыки производства работают без ограничений.'
    lines = ['Профиль предприятия: %s.' % ('не хватает: %s' % plural(len(limiting), 'настройка', 'настройки', 'настроек') if limiting
                                           else 'навыки не ограничены')]
    for g in limiting[:SHORT]:
        lines.append('- %s → ограничены: %s' % (g['what'], ', '.join(OrderedDict.fromkeys(s for s, _ in g['readers']))))
    if len(limiting) > SHORT:
        lines.append('- и ещё %d' % (len(limiting) - SHORT))
    if fb:
        lines.append('- в профиле нет, но модули берут из своих файлов: %s' % ', '.join(g['what'] for g in fb))
    if w:
        lines.append('- ждут вашего «да»: %s из файлов' % plural(len(w), 'значение', 'значения', 'значений'))
    lines.append('Полная карта — %s.' % show(path))
    return '\n'.join(lines)
