# -*- coding: utf-8 -*-
"""Роли выгрузок: что за файл — по шапке (обязательные и запрещённые колонки), а не по имени файла.
Здесь же словари единиц и часовых поясов. Синонимы шапок — русские и английские, в свёрнутом виде (reader.norm_header)."""
import re

# Поле → синонимы шапки (свёрнутые). Порядок важен: первый найденный синоним забирает колонку.
F = {
    'code': ['код', 'код_номенклатуры', 'part_number', 'item_code'],
    'article': ['артикул', 'article', 'sku'],
    'name': ['наименование', 'description', 'name'],
    'uom': ['ед_изм', 'единица_измерения', 'единица', 'ед', 'uom', 'unit'],
    'cost': ['плановая_себестоимость', 'себестоимость', 'standard_cost'],
    'number': ['номер', 'номер_документа', 'number'],
    'date': ['дата', 'дата_документа', 'date'],
    'part': ['номенклатура', 'код_номенклатуры', 'part', 'part_number', 'item', 'изделие'],
    'qty': ['количество', 'кол_во', 'qty', 'quantity'],
    'due': ['срок', 'срок_выполнения', 'due_date'],
    'status': ['статус', 'состояние', 'status'],
    'so': ['заказ_клиента', 'заказ_покупателя', 'sales_order'],
    'customer': ['покупатель', 'заказчик', 'клиент', 'customer'],
    'inn': ['инн', 'инн_покупателя', 'инн_контрагента', 'inn'],
    'price': ['цена', 'price'],
    'promised': ['срок_отгрузки', 'дата_отгрузки', 'promised_date'],
    'wo': ['work_order', 'заказ_на_производство', 'номер_заказа', 'заказ', 'production_wo'],
    'shift': ['shift', 'смена'],
    'day': ['production_day', 'сутки', 'производственные_сутки', 'дата_смены'],
    'good': ['good', 'годные', 'годных', 'qty_good', 'выпуск'],
    'scrap': ['scrap', 'брак', 'qty_scrap'],
    'lot': ['lot', 'партия', 'серия', 'lot_number'],
    'asset': ['asset', 'инв_номер', 'инвентарный_номер', 'оборудование', 'asset_id'],
    'start': ['start', 'начало', 'started_at'],
    'end': ['end', 'окончание', 'конец', 'ended_at'],
    'minutes': ['minutes', 'минуты', 'мин', 'минут'],
    'reason': ['reason', 'причина', 'код_причины', 'reason_code'],
    'comment': ['comment', 'комментарий'],
    'area': ['участок', 'area', 'cell'],
    'hours': ['плановых_часов', 'плановые_часы', 'planned_hours'],
    'ticket': ['заявка', 'номер_заявки', 'maintenance_wo'],
    'kind': ['вид', 'вид_ремонта'],
    'opened': ['открыта', 'дата_открытия', 'opened_at'],
    'closed': ['закрыта', 'дата_закрытия', 'closed_at'],
    'done': ['что_сделано', 'выполненные_работы'],
    'model': ['модель', 'model'],
    'cp_name': ['наименование', 'контрагент', 'name'],
    'kpp': ['кпп', 'kpp'],
    'amount': ['сумма', 'amount'],
    'purpose': ['назначение_платежа', 'назначение', 'purpose'],
    'unit_from': ['единица', 'упаковка', 'ед_изм'],
    'factor': ['коэффициент', 'factor'],
    'base': ['базовая_единица', 'base_unit'],
    'file': ['файл', 'file'],
    'formed': ['сформирован', 'сформирована', 'дата_выгрузки', 'formed'],
    'period_from': ['период_с', 'period_from'],
    'period_to': ['период_по', 'period_to'],
}

# Роль: вкладка набора, вид (master — справочник, commitment — заказы, activity — режется окном, history — справочная
# история, manifest — опись выгрузок), поля, обязательные поля, запрещённые шапки, поле даты для окна и свежести,
# поля времени, которые проверяются на «будущее» (сроки и обещанные даты — не проверяются), что это словами.
ROLES = {
    'parts': dict(kind='master', title='справочник номенклатуры',
                  fields=['code', 'article', 'name', 'uom', 'cost'], required=['code', 'name'],
                  forbidden=['дата', 'количество', 'инн', 'коэффициент', 'номер'], date=None, stamps=[]),
    'production_work_orders': dict(kind='commitment', title='заказы на производство',
                                   fields=['number', 'date', 'part', 'qty', 'due', 'status', 'so'],
                                   required=['number', 'date', 'part', 'qty'],
                                   forbidden=['покупатель', 'заказчик', 'клиент', 'инн', 'партия', 'lot', 'цена'],
                                   date='date', stamps=['date']),
    'sales_orders': dict(kind='commitment', title='заказы покупателей',
                         fields=['number', 'date', 'customer', 'inn', 'part', 'qty', 'price', 'promised'],
                         required=['number', 'date', 'inn', 'part', 'qty'], forbidden=['партия', 'lot'],
                         date='date', stamps=['date']),
    'production_output': dict(kind='activity', title='выпуск по сменам',
                              fields=['wo', 'part', 'shift', 'day', 'good', 'scrap', 'uom', 'lot', 'asset'],
                              required=['wo', 'part', 'shift', 'day', 'good', 'uom'], forbidden=[],
                              date='day', stamps=['day']),
    'downtime_events': dict(kind='activity', title='простои',
                            fields=['asset', 'start', 'end', 'minutes', 'reason', 'comment'],
                            required=['asset', 'start'], forbidden=['заявка', 'закрыта', 'открыта'],
                            date='start', stamps=['start', 'end']),
    'plan': dict(kind='activity', title='план',
                 fields=['date', 'part', 'qty', 'asset', 'area', 'hours'], required=['date', 'part', 'qty'],
                 forbidden=['номер', 'код', 'work_order', 'заказ'], date='date', stamps=[]),
    'maintenance_work_orders': dict(kind='history', title='заявки на ремонт',
                                    fields=['ticket', 'asset', 'kind', 'opened', 'closed', 'reason', 'done'],
                                    required=['ticket', 'asset', 'opened'], forbidden=[],
                                    date='opened', stamps=['opened', 'closed']),
    'assets': dict(kind='master', title='справочник оборудования',
                   fields=['asset', 'name', 'area', 'model'], required=['asset', 'name'],
                   forbidden=['start', 'начало', 'дата', 'открыта', 'номенклатура', 'part'], date=None, stamps=[]),
    'ncrs': dict(kind='history', title='акты о несоответствии',
                 fields=['number', 'date', 'wo', 'part', 'lot', 'customer', 'status'],
                 required=['number', 'date', 'wo', 'part'], forbidden=[], date='date', stamps=['date']),
    'counterparties': dict(kind='master', title='справочник контрагентов',
                           fields=['cp_name', 'inn', 'kpp'], required=['cp_name', 'inn'],
                           forbidden=['дата', 'сумма', 'номер', 'номенклатура'], date=None, stamps=[]),
    'bank_payments': dict(kind='history', title='выписка банка',
                          fields=['date', 'amount', 'inn', 'purpose'], required=['date', 'amount', 'inn'],
                          forbidden=['номенклатура', 'количество'], date='date', stamps=['date']),
    'uom_conversions': dict(kind='master', title='коэффициенты единиц (упаковки)',
                            fields=['part', 'unit_from', 'factor', 'base'], required=['part', 'unit_from', 'factor'],
                            forbidden=['дата'], date=None, stamps=[]),
    'manifest': dict(kind='manifest', title='опись выгрузок',
                     fields=['file', 'formed', 'period_from', 'period_to'], required=['file', 'formed'],
                     forbidden=[], date=None, stamps=[]),
}

# Ключ какого типа в каком поле роли; master — роль-справочник, с которой сводится ключ.
REFS = {
    'production_work_orders': [('part', 'part')],
    'sales_orders': [('part', 'part'), ('inn', 'inn')],
    'production_output': [('wo', 'wo'), ('part', 'part'), ('asset', 'asset'), ('lot', 'lot')],
    'downtime_events': [('asset', 'asset')],
    'plan': [('part', 'part'), ('asset', 'asset')],
    'maintenance_work_orders': [('asset', 'asset')],
    'ncrs': [('wo', 'wo'), ('part', 'part'), ('lot', 'lot')],
    'bank_payments': [('inn', 'inn')],
    'uom_conversions': [('part', 'part')],
}
KEY_TITLE = {'part': 'номенклатура', 'wo': 'заказ на производство', 'so': 'заказ покупателя', 'lot': 'партия',
             'asset': 'оборудование', 'inn': 'ИНН'}
TAB_ORDER = ['parts', 'production_work_orders', 'sales_orders', 'assets', 'counterparties', 'uom_conversions',
             'production_output', 'downtime_events', 'plan', 'maintenance_work_orders', 'ncrs', 'bank_payments']
# Вкладки договора, которых модуль версии 0.1 не собирает: их отсутствие называется в отчёте.
NOT_BUILT = [('inventory', 'остатки по местам хранения'), ('purchase_orders', 'заказы поставщикам'),
             ('inspection_results', 'результаты контроля (замеры)'), ('lots', 'партии отдельной выгрузкой'),
             ('routings', 'техпроцесс'), ('operation_actuals', 'факт операций')]


def map_header(role, headers):
    """Поле → номер колонки для роли; None, если обязательного нет или есть запрещённая шапка."""
    spec = ROLES[role]
    if any(h in spec['forbidden'] for h in headers):
        return None
    used, out = set(), {}
    for field in spec['fields']:
        for syn in F[field]:
            if syn in headers:
                i = headers.index(syn)
                if i not in used:
                    out[field] = i
                    used.add(i)
                    break
    if not all(r in out for r in spec['required']):
        return None
    return out


def detect(rows, norm):
    """По первым строкам таблицы: (роль, номер строки шапки, поля) или (None, None, почему)."""
    best = None
    tie = []
    for hi, row in enumerate(rows[:10]):
        headers = [norm(c) for c in row]
        if sum(1 for h in headers if h) < 2:
            continue
        for role in ROLES:
            m = map_header(role, headers)
            if m is None:
                continue
            score = (len(m), -hi)
            if best is None or score > best[0]:
                best, tie = (score, role, hi, m), []
            elif score == best[0] and role != best[1]:
                tie.append(role)
        if best is not None:
            break
    if best is None:
        return None, None, 'шапка не похожа ни на одну известную выгрузку'
    if tie:
        return None, None, 'шапка подходит к двум видам выгрузок: %s' % ', '.join(
            ROLES[r]['title'] for r in [best[1]] + tie)
    return best[1], best[2], best[3]


# ---------------------------------------------------------------- единицы

UOM = {
    'шт': ['шт', 'штука', 'штук', 'штуки', '796', 'pcs', 'pc', 'ea', 'each'],
    'упак': ['упак', 'уп', 'упаковка', '778'],
    'кг': ['кг', 'килограмм', '166', 'kg'],
    'г': ['г', 'грамм', '163'],
    'т': ['т', 'тонна', '168'],
    'м': ['м', 'метр', '006', 'm'],
    'л': ['л', 'литр', '112'],
    'компл': ['компл', 'комплект', '839'],
}
_UOM = {s: k for k, v in UOM.items() for s in v}


def norm_uom(s):
    """Единица выгрузки → наше написание (словарь синонимов и коды ОКЕИ; не пересчёт). Неизвестная — как есть."""
    t = (s or '').strip().lower().replace('ё', 'е').rstrip('.')
    if not t:
        return None
    return _UOM.get(t, t)


# ---------------------------------------------------------------- часовые пояса

# В России нет перехода на летнее время с 2014 года: пояс — постоянное смещение. Стандартная библиотека Windows не
# знает базу поясов, поэтому — своя таблица российских поясов и запись «UTC+5», «+05:00», «МСК+2».
ZONES = {
    'utc': 0, 'gmt': 0, 'europe/kaliningrad': 120, 'europe/moscow': 180, 'europe/samara': 240,
    'europe/volgograd': 180, 'europe/saratov': 240, 'europe/ulyanovsk': 240, 'europe/astrakhan': 240,
    'asia/yekaterinburg': 300, 'asia/omsk': 360, 'asia/novosibirsk': 420, 'asia/barnaul': 420,
    'asia/tomsk': 420, 'asia/novokuznetsk': 420, 'asia/krasnoyarsk': 420, 'asia/irkutsk': 480, 'asia/chita': 540,
    'asia/yakutsk': 540, 'asia/vladivostok': 600, 'asia/sakhalin': 660, 'asia/magadan': 660,
    'asia/srednekolymsk': 660, 'asia/kamchatka': 720, 'asia/anadyr': 720,
}


def parse_zone(s):
    """Запись пояса → смещение в минутах или None (не понято)."""
    t = (s or '').strip().lower().replace('ё', 'е')
    if t in ZONES:
        return ZONES[t]
    m = re.match(r'^(?:мск|msk)\s*(?:([+-])\s*(\d{1,2}))?$', t)
    if m:
        return 180 + (int(m.group(2)) * 60 * (1 if m.group(1) == '+' else -1) if m.group(1) else 0)
    m = re.match(r'^(?:utc|gmt)?\s*([+-])(\d{1,2})(?::?(\d{2}))?$', t)
    if m:
        v = int(m.group(2)) * 60 + int(m.group(3) or 0)
        return v if m.group(1) == '+' else -v
    return None


def zone_label(offset_min):
    if offset_min is None:
        return 'не задан'
    sign = '+' if offset_min >= 0 else '-'
    a = abs(offset_min)
    return 'UTC%s%d%s' % (sign, a // 60, (':%02d' % (a % 60)) if a % 60 else '')


SYSTEMS = ['1c_export', 'odata_1c', 'mes_export', 'cmms_export', 'historian_export', 'qms_export',
           'planning_export', 'bank_export', 'manual']


def guess_system(role, table, headers):
    """Система по виду файла — догадка, помечается «выведено из файла» до слов человека."""
    if role == 'bank_payments':
        return 'bank_export'
    if table.kind == 'xlsx':
        return 'planning_export' if role == 'plan' else 'manual'
    if table.encoding == 'cp1251' or table.delimiter == ';':
        return '1c_export'
    if all(re.match(r'^[a-z0-9_]*$', h) for h in headers if h):
        return 'mes_export'
    return 'manual'
