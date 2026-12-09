# -*- coding: utf-8 -*-
"""Чтение выгрузок CSV и XLSX из 1С, MES, журналов ОТК — по общему разбору набора (razbor.py; случаи —
backlog/tests/razbor_sluchai.json): cp1251 или UTF-8, разделитель «;», «,» или табуляция, десятичная запятая или
точка, xlsx с защитой от «бомб». Только стандартная библиотека.

Слой «данные компании» (общий для модулей) пока строится: до него модуль читает выгрузки сам. Когда слой появится,
эта программа будет брать из него приведённые ключи (деталь, заказ, партия, оборудование, контрагент) — вход команд
не поменяется, сменится только источник строк (см. README модуля).
"""
import os
import re

from qualitylib import razbor as Z
from qualitylib.obshchee import vhod

# логическое имя → как столбец называют в выгрузках (после приведения: строчные, «ё» → «е», «_» → пробел)
SINONIMY = {
    'nomer': ('№', 'n', 'номер', 'номер строки', 'п/п'),
    'vremya': ('время', 'дата время', 'дата и время', 'момент', 'время замера', 'дата'),
    'partiya': ('партия', 'номер партии', 'партия материала', 'лот'),
    'smena': ('смена', 'номер смены'),
    'operator': ('оператор', 'исполнитель', 'станочник', 'рабочий'),
    'stanok': ('станок', 'оборудование', 'рабочий центр', 'раб центр', 'инв номер', 'инвентарный номер'),
    'posle_smeny': ('после смены инстр', 'после смены инструмента', 'деталь после смены инструмента',
                    'деталей после смены инструмента', 'счетчик после смены инструмента'),
    'rezultat': ('результат', 'годен', 'заключение', 'годность'),
    'zakaz': ('заказ', 'заказ на производство', 'производственный заказ', 'номер заказа'),
    'kolichestvo': ('количество', 'кол во', 'кол-во', 'выпуск', 'выпущено'),
    'ed': ('ед', 'ед.', 'ед изм', 'единица', 'единица измерения'),
    'nachalo': ('начало', 'начало выпуска', 'с'),
    'konec': ('конец', 'окончание', 'конец выпуска', 'по'),
    'detal': ('деталь', 'обозначение', 'номенклатура', 'изделие'),
    'akt': ('акт', 'номер акта', 'акт о несоответствии'),
    'harakteristika': ('характеристика', 'код дефекта', 'дефект', 'параметр'),
    'operaciya': ('операция', 'оп'),
    'postavshchik': ('поставщик', 'контрагент поставщик'),
    'vosmd': ('8d', 'номер 8d', '8д'),
    'vosmd_zakryt': ('8d закрыт', '8d закрыт дата', 'дата закрытия 8d', '8д закрыт'),
    'detal_zakaza': ('деталь заказа', 'деталь по заказу'),
    'data_zakaza': ('дата заказа', 'заказ от'),
    'opisanie': ('описание', 'что сделано', 'работы', 'содержание'),
    'vneseno': ('внесено', 'дата внесения', 'время внесения', 'записано'),
}


def norm(s):
    s = (s or '').strip().lower().replace('ё', 'е').replace('_', ' ')
    s = re.sub(r'\s+', ' ', s)
    return s.rstrip(':').strip()


class Tablica:
    def __init__(self, put, zagolovki, stroki, list_=None, znaki=None):
        self.put = put
        self.zagolovki = zagolovki
        self.stroki = stroki  # список словарей {заголовок: значение-строка}
        self.list = list_
        self.znaki = znaki or {}  # заголовок → знак дроби столбца (razbor.znaki_stolbcov): ',', '.' или None

    def chislo(self, s, kolonka, nomer):
        """Число ячейки по знаку дроби её столбца: «450,000» из 1С — по столбцу или файлу. Пусто → None. Не прочитать
        однозначно → отказ с файлом, строкой и столбцом: строку не выбрасываем и другое число не берём (проверка Fable
        07.12: строка выпуска «450,000» молча выпадала из круга подозрения, замеры «31,985» — из выборки)."""
        v = (s.get(kolonka) or '').strip()
        if not v:
            return None
        try:
            return Z.chislo(v, self.znaki.get(kolonka))
        except Z.Otkaz as e:
            raise vhod('«%s», строка %d, столбец «%s»: %s. Ни эту строку, ни другое число вместо неё не беру — спроси '
                       'человека, какое это число, и исправь ячейку в выгрузке по его словам (или пусть исправит '
                       'он).' % (self.put, nomer, kolonka, e.prichina))

    def kolonka(self, logicheskoe):
        """Заголовок столбца по логическому имени или None."""
        varianty = set(norm(v) for v in SINONIMY.get(logicheskoe, (logicheskoe,)))
        for z in self.zagolovki:
            if norm(z) in varianty:
                return z
        return None

    def kolonka_po_imeni(self, imya):
        for z in self.zagolovki:
            if norm(z) == norm(imya):
                return z
        return None


def _dekodirovat(b):
    """Текст документа (договор для сверки цитаты): кодировка — по общему разбору; не узнана — UTF-8 с заменой."""
    try:
        return Z.dekodirovat(b)[0]
    except Z.Otkaz:
        return b.decode('utf-8', errors='replace')


def _tablica(put, ryady, list_=None, gde='файле', razdelitel=None):
    """Строки (первая непустая — шапка) → Tablica: значения — строки без пробелов по краям; знак дроби — по столбцу,
    а столбец без видимой дроби — по файлу (CSV с «;» — запятая)."""
    ryady = [r for r in ryady if any(str(c).strip() for c in r)]
    if not ryady:
        raise vhod('в %s «%s» нет строк.' % (gde, put))
    shirina = max(len(r) for r in ryady)
    zag = [str(ryady[0][i]).strip() if i < len(ryady[0]) else '' for i in range(shirina)]
    stroki = [{z: (str(r[i]).strip() if i < len(r) else '') for i, z in enumerate(zag)} for r in ryady[1:]]
    znaki = Z.znaki_stolbcov([[str(c).strip() for c in r] for r in ryady[1:]], razdelitel)
    return Tablica(put, zag, stroki, list_, {z: znaki.get(i) for i, z in enumerate(zag)})


def _csv(put):
    try:
        t = Z.chitat_csv(put)
    except Z.Otkaz as e:
        raise vhod('«%s»: %s.' % (put, e.prichina))
    return _tablica(put, t.stroki, razdelitel=t.razdelitel)


def _xlsx(put, list_=None):
    try:
        t = Z.chitat_xlsx(put, list_ or None)
    except Z.Otkaz as e:
        raise vhod('«%s»: %s.' % (put, e.prichina))
    if not any(any(str(c).strip() for c in r) for r in t.stroki):
        raise vhod('лист «%s» книги «%s» пуст.' % (t.list, put))
    return _tablica(put, t.stroki, t.list, 'книге')


def chitat(put, list_=None):
    if not put or not os.path.isfile(put):
        raise vhod('файла выгрузки «%s» нет. Путь — от рабочей папки.' % put)
    if put.lower().endswith(('.xlsx', '.xlsm')):
        return _xlsx(put, list_)
    if put.lower().endswith('.xls'):
        raise vhod('«%s» — старый формат .xls: сохрани как .xlsx или выгрузи в CSV.' % put)
    return _csv(put)


def vremya_yacheyki(s, poyas=None):
    """Время из ячейки: ISO, «дд.мм.гггг чч:мм», число дней Excel. Без пояса в ячейке — пояс источника (poyas), иначе
    время без пояса: вызывающий решает, отказывать ли."""
    s = (s or '').strip()
    if not s:
        return None
    try:
        return Z.vremya(s, poyas)
    except Z.Otkaz as e:
        raise vhod('%s. Ждал 2026-12-02T09:40:00+05:00 или 02.12.2026 09:40.' % e.prichina)


def poyas_iz_stroki(s):
    """«+05:00», «UTC», «UTC+5», «МСК», «МСК+2» → timezone. Пусто или непонятно — None."""
    return Z.poyas(s)
