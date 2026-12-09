# -*- coding: utf-8 -*-
"""Чтение выгрузок — по общему разбору набора (razbor.py, одна копия на все модули; случаи —
backlog/tests/razbor_sluchai.json): CSV (UTF-8 с меткой и без, Windows-1251; разделитель «;», «,» или табуляция) и
XLSX (первый лист). Числа с десятичной запятой и пробелами между тысячами, даты ДД.ММ.ГГГГ, ISO и серийные числа Excel.
Нечитаемое и спорное число («1.234» без знака дроби в столбце) — None с пометкой и причиной, а не ноль и не догадка.

Своё у модуля поверх общего: знак дроби источника хранится в источники.json полем comma_decimal (True — запятая,
False — точка, None — не видно) и подсказывает разбору спорные «1.234»; отметка времени — Stamp со смещением пояса
в минутах (его сводит consolidate по поясу источника)."""
import re

from . import razbor as Z

ReadError = Z.Otkaz   # файл не читается: текст — для человека


class Table(object):
    def __init__(self, rows, encoding, delimiter, kind):
        self.rows = rows            # список строк, строка — список ячеек-строк
        self.encoding = encoding    # 'utf-8', 'utf-8-sig', 'utf-16', 'cp1251', 'xlsx'
        self.delimiter = delimiter  # ';', ',', '\t' или None у XLSX
        self.kind = kind            # 'csv' или 'xlsx'


def _table(t):
    return Table(t.stroki, t.kodirovka, t.razdelitel, t.vid)


def read_csv(path):
    return _table(Z.chitat_csv(path))


def read_xlsx(path):
    return _table(Z.chitat_xlsx(path))


def read_table(path):
    return _table(Z.chitat_tablicu(path))


# ---------------------------------------------------------------- шапка

def norm_header(h):
    """«Ед. изм.» → «ед_изм»: регистр, «ё», всё кроме букв и цифр — «_»."""
    t = (h or '').strip().lower().replace('ё', 'е')
    return re.sub(r'[^0-9a-zа-я]+', '_', t).strip('_')


# ---------------------------------------------------------------- числа

def has_comma_decimal(values, delimiter=None):
    """Знак дроби числовых столбцов источника: True — запятая (412,50), False — точка (412.50), None — не видно или
    пишут по-разному. Не видно, а столбцы делит «;» — запятая: так пишут Excel и 1С в русской локали (проверка Fable
    07.12: столбец 12,000; 480,000; 250,000 из 1С весь «не читался»). Подсказка разбору спорных «1.234» и «1,234»."""
    d = Z.znak_fayla([[v] for v in values if isinstance(v, str)], delimiter)
    return None if d is None else d == ','


def parse_number(s, comma_decimal=None):
    """'1 260,00' → 1260.0; '(100)' → −100; пусто → None; не число или спорное → ValueError (Otkaz с причиной;
    вызывающий ставит пометку). comma_decimal: True — дробь запятой, False — точкой (запятая тогда — разряды,
    «1,234» → 1234), None — источник знак дроби не показал."""
    return Z.chislo(s, None if comma_decimal is None else (',' if comma_decimal else '.'))


def clean_number(v):
    """1260.0 → 1260 (целое — целым), иначе как есть."""
    if v is None:
        return None
    return int(v) if float(v).is_integer() else round(v, 6)


# ---------------------------------------------------------------- даты

class Stamp(object):
    """Отметка времени из ячейки: местные дата и время, есть ли время, смещение пояса в минутах (если в ячейке)."""

    def __init__(self, dt, has_time, offset_min=None):
        self.dt, self.has_time, self.offset_min = dt, has_time, offset_min

    @property
    def date(self):
        return self.dt.date()


def parse_stamp(s):
    """Ячейка → Stamp или None (пусто). Не дата → ValueError (Otkaz с причиной)."""
    m = Z.moment(s)
    if m is None:
        return None
    dt, off = m.dt, None
    if dt.tzinfo is not None:
        off = int(dt.utcoffset().total_seconds() // 60)
        dt = dt.replace(tzinfo=None)
    return Stamp(dt.replace(microsecond=0), m.s_vremenem, off)


def excel_serial(d):
    """Дата → серийное число Excel (для учебных книг и тестов)."""
    return Z.excel_den(d)
