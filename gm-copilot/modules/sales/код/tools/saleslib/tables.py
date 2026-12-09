# -*- coding: utf-8 -*-
"""Входы калькуляции: техпроцесс, факт закрытых заказов, нормы расхода, цены материалов и услуг, загрузка цеха,
контрагенты. CSV (UTF-8 или Windows-1251; «;», «,» или табуляция; десятичная запятая) и XLSX (первый лист) — по
общему разбору набора (razbor.py).
Что за файл — по шапке, а не по имени. Пока общий слой «Данные компании» не несёт техпроцессов и факта, модуль
читает свои выгрузки; когда понесёт — эти таблицы будут браться из его набора, форма строк та же."""
import os
import re

from saleslib import razbor as Z

# вид таблицы: столбцы, которые обязаны быть в шапке
KINDS = [
    ('actuals', ('заказ', 'деталь', 'оп', 'кол_во', 'дата_закрытия')),
    ('norms', ('деталь', 'материал', 'норма')),
    ('routing', ('деталь', 'оп', 'рц')),
    ('prices', ('материал', 'документ', 'дата', 'цена_без_ндс', 'ед')),
    ('load', ('рц', 'мощность_ч_в_день', 'занято_ч_в_день')),
    ('parties', ('наименование', 'роль')),
]
TITLES = {'routing': 'техпроцесс', 'actuals': 'факт закрытых заказов', 'norms': 'нормы расхода',
          'prices': 'цены материалов и услуг', 'load': 'загрузка цеха', 'parties': 'контрагенты'}


ReadError = Z.Otkaz   # файл не читается: текст — для человека


def head(name):
    """Шапка столбца → ключ: регистр, ё, пробелы. «Рабочий центр», «Раб. центр», «РЦ» → «рц»."""
    s = str(name or '').strip().lower().replace('ё', 'е')
    s = re.sub(r'[\s.]+', '_', s).strip('_')
    return 'рц' if re.match(r'^раб(?:очий)?\W?.?центр$', s) else s


def read_csv(path):
    """CSV по общему разбору набора (razbor.py): UTF-8 или Windows-1251, «;», табуляция или «,»."""
    return Z.chitat_csv(path).stroki


def read_xlsx(path):
    """Первый лист XLSX по общему разбору (с защитой от «бомб»); число Excel — с точкой, его читает num()."""
    return Z.chitat_xlsx(path).stroki


# столбцы с кодами и словами: «1.250» в номере документа — не число, по ним знак дроби не решается
NOT_NUMBERS = ('заказ', 'деталь', 'оп', 'номер', 'изм', 'рц', 'документ', 'материал', 'наименование', 'поставщик',
               'роль', 'ед', 'класс', 'дата', 'дата_закрытия', 'инн')


def _numeric(h):
    return bool(h) and not any(h == n or h.startswith(n + '_') for n in NOT_NUMBERS)


def resolve_numbers(path, header, rows, sep):
    """Числа по столбцу (проверка Fable 07.12): «181,200» и «100,000» из 1С — спорные сами по себе — читаются по знаку
    дроби столбца, а столбец без видимой дроби — по знаку файла (razbor.znaki_stolbcov). Прочитанная так ячейка
    переписывается однозначно («181,200» → «181.2»; как было — в _as_in_file), чтобы её одинаково читали все места
    модуля. → (спорные: [(строка, столбец, ячейка, причина)] — такую выгрузку не берём молча; {строка: {столбец: как
    было в файле}})."""
    signs = Z.znaki_stolbcov(rows, sep)
    disputed, was = [], {}
    for i, r in enumerate(rows[1:], start=2):
        for j, h in enumerate(header):
            cell = str(r[j]).strip() if j < len(r) else ''
            if not _numeric(h) or not cell or len(Z.chteniya(cell)) != 2:
                continue   # однозначное, пустое, дата или слово — не этот случай: спорное читается двумя числами
            why = Z.chislo_ili_net(cell)[1]
            if signs.get(j):
                try:
                    r[j] = Z._excel_chislo(repr(Z.chislo(cell, signs[j])))
                    was.setdefault(i, {})[h] = cell
                    continue
                except Z.Otkaz as e:
                    why = e.prichina
            disputed.append((i, h, cell, why))
    return disputed, was


def disputed_text(fname, disputed):
    """Спорные ячейки выгрузки — вопрос человеку: файл, строка, столбец и какое из двух чисел."""
    first = disputed[:5]
    return ('В выгрузке «%s» число не прочитать однозначно: %s%s. Запятой и точкой пишут и дробь, и разряды — '
            'например, «1,250» — это одна целая двадцать пять сотых или тысяча двести пятьдесят? Скажите, как читать, '
            'или исправьте ячейку в файле.' % (
                fname, '; '.join('строка %d, столбец «%s» — «%s»' % (i, h, c) for i, h, c, _ in first),
                ' и ещё %d' % (len(disputed) - 5) if len(disputed) > 5 else ''))


def read_rows(path, disputed=None):
    """Файл → (вид, список словарей по шапке с полем _row — номер строки файла, считая шапку). Спорные числа —
    в список disputed (resolve_numbers)."""
    ext = os.path.splitext(path)[1].lower()
    if ext in ('.xlsx', '.xlsm'):
        rows, sep = read_xlsx(path), None
    else:
        t = Z.chitat_csv(path)
        rows, sep = t.stroki, t.razdelitel
    rows = [list(r) for r in rows if any(str(x).strip() for x in r)]
    if not rows:
        raise ReadError('файл пуст')
    header = [head(x) for x in rows[0]]
    kind = None
    for k, need in KINDS:
        if all(any(h == n or h.startswith(n + '_') for h in header) for n in need):
            kind = k
            break
    found, was = resolve_numbers(path, header, rows, sep)
    if disputed is not None:
        disputed.extend(found)
    out = []
    for i, r in enumerate(rows[1:], start=2):
        d = {'_row': i}
        for j, h in enumerate(header):
            if h:
                d[h] = str(r[j]).strip() if j < len(r) else ''
        if i in was:
            d['_as_in_file'] = was[i]
        out.append(d)
    return kind, header, out


def scan(folder):
    """Папка входов → {вид: {'file', 'header', 'rows'}} и список нераспознанных."""
    found, unknown = {}, []
    for n in sorted(os.listdir(folder)):
        p = os.path.join(folder, n)
        if not os.path.isfile(p) or not n.lower().endswith(('.csv', '.xlsx', '.xlsm')) or n.startswith(('~$', '.')):
            continue
        disputed = []
        try:
            kind, header, rows = read_rows(p, disputed)
        except (ReadError, OSError, UnicodeDecodeError) as e:
            unknown.append('%s — %s' % (n, e))
            continue
        if not kind:
            unknown.append('%s — шапка не узнана' % n)
            continue
        if kind in found:
            unknown.append('%s — второй файл вида «%s», взят %s' % (n, TITLES[kind], found[kind]['file']))
            continue
        found[kind] = {'file': n, 'header': header, 'rows': rows, 'disputed': disputed}
    return found, unknown


def check_disputed(found):
    """Выгрузка со спорным числом не идёт в расчёт молча: фраза для отказа или ''."""
    for k, v in found.items():
        if isinstance(v, dict) and v.get('disputed'):
            return disputed_text(v['file'], v['disputed'])
    return ''


def unit_col(header, base):
    """Столбец времени и его единица: «тпз_ч» → ('тпз_ч', 'ч'); «тшт» без единицы → ('тшт', None)."""
    for h in header:
        if h == base:
            return h, None
        if h.startswith(base + '_'):
            rest = h[len(base) + 1:]
            if rest in ('ч', 'час'):
                return h, 'ч'
            if rest in ('мин',):
                return h, 'мин'
            if rest.startswith('ч_'):
                return h, 'ч'
    return None, None
