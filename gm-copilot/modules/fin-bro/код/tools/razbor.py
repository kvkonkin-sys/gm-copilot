# -*- coding: utf-8 -*-
"""Разбор входа: одно правило набора для чисел, дат и таблиц. Источник правды — gm-copilot/razbor/razbor.py; в модулях
лежат его копии, тест сверяет их побайтно. Случаи — backlog/tests/razbor_sluchai.json: каждый модуль, который читает
числа, даты или таблицы, проходит их своим разбором. Только стандартная библиотека.

Отказ — исключение Otkaz (наследник ValueError) с фразой для человека в .prichina: не сбой и не молчаливая догадка.

Числа
    chislo(s, desyatichnaya=None)        «1 234,56» → 1234.56; пусто и прочерк → None; не число → Otkaz
    chislo_i_edinica(s, desyatichnaya)   «12,5 %» → (12.5, '%'); «9 000 ₽ в час» → (9000.0, '₽ в час')
    procent(s)                           «12,5 %» и «12,5» → 12.5 (в процентах, не в долях)
    desyatichnaya_znak(znacheniya)       знак дроби по столбцу: ',' или '.'; не видно или спорно — None
    znak_fayla(stroki, razdelitel)       знак дроби всего файла: виден в его ячейках; не виден — CSV с «;» пишет
                                         дробь запятой (русская локаль, 1С); иначе None
    znaki_stolbcov(stroki, razdelitel)   {номер столбца: знак}: свой знак столбца, а столбец без видимой дроби — знак
                                         файла; столбец пишет по-разному — None
    najti_chisla(tekst, desyatichnaya=None)   числа в словах: [Nahodka(nachalo, konec, tekst, znachenie, otkaz)]
    pervoe_chislo(tekst, desyatichnaya=None)  ответ человека или ячейка с единицей: весь — число с единицей, иначе
                                              первое число в словах
    pohozhe_na_chislo(s)                 строка из цифр, знаков и разделителей (её отказ — не «слово», а спорное число)
    chteniya(s)                          все прочтения: «1.234» → [1234, 1.234] — для сверки со словами, не для выбора

    Правило числа:
    - Разряды — пробелом (обычным, неразрывным, узким), точкой или запятой, ровно по три цифры: «1 234 567»,
      «1.234.567», «1,234,567». Пробел, который делит не по три («12 34»), — отказ.
    - Дробь — запятой или точкой. Есть оба знака — дробь у последнего: «1.234,56» и «1,234.56» → 1234,56.
    - Один знак и ровно три цифры за ним при целой части из 1–3 цифр («1.234», «1,234») — двусмысленно: тысяча
      двести тридцать четыре или одна целая двести тридцать четыре тысячных. Отказ, если знак дроби не назван:
      desyatichnaya=',' или '.' — его знает вызывающий (столбец, где дробь видна в других строках:
      desyatichnaya_znak). Целая часть «0» («0,234») или длиннее трёх цифр («1234,567») — дробь.
    - Таблица решает по столбцу (znaki_stolbcov): дробь видна в столбце («181,20» рядом с «181,200») — знак столбца;
      столбец весь из спорных («100,000», «480,000») — знак файла: дробь, видная в других столбцах, а нет и её —
      разделитель CSV «;» (так пишут Excel и 1С в русской локали: столбцы делит «;», потому что запятая — дробь).
      Столбец или файл пишут дробь и так и так, книга xlsx без видимой дроби, слова человека — подсказки нет: отказ.
      Отказ в модуле — не «пусто»: строку и столбец называют человеку, итог без неё не считают.
    - Минус — «-», типографский «−» (U+2212), короткое тире «–» (из Word и Excel), «‒», «﹣», «－». Длинное тире «—»
      перед числом — отказ: это минус или прочерк, не угадываю. Одно тире или дефис без числа — прочерк, None.
    - Скобки «(5)» — минус 5: так 1С и бухгалтерские отчёты пишут отрицательное. Скобки и знак сразу — отказ.
    - Единица — отдельно: chislo() отказывает числу с хвостом («5 %», «12 шт») — единицу читает chislo_i_edinica().
      Минус после числа («5-») — отказ.
    - В словах человека (najti_chisla) скобки — не минус, а минус — только вплотную к цифре: «цена — 5 руб.» — это 5;
      код «СР-2026» — не число; «10-15» — два числа, 10 и 15.

Даты и время
    data(s)                  «05.12.2026», «5.12.2026», «2026-12-05», число дней Excel → date; пусто → None
    moment(s, poyas=None)    → Moment(dt, s_vremenem, s_poyasom); пояс в строке («Z», «+05:00», «+0500», «UTC»)
                             главнее; без пояса — местное время площадки: poyas (tzinfo), а без него — время без пояса,
                             и решает вызывающий (отказать или спросить)
    vremya(s, poyas=None)    то же, только время
    poyas(s)                 «+05:00», «UTC+5», «МСК», «МСК+2», «Z» → timezone; непонятно — None
    iz_budushchego(v, poyas_=None, seychas=None)
                             из будущего ли дата или время: время с поясом — позже «сейчас» (запас 5 минут), дата
                             без часов — позже сегодняшней даты по поясу площадки, а пояс неизвестен — позже
                             сегодняшней даты в UTC+14 (там её ещё нет нигде на Земле)
    Год двумя цифрами («05.12.26») и дата через косую черту («05/12/2026» — день первым или месяц?) — отказ.

Таблицы
    chitat_tablicu(put, list_=None)  .xlsx/.xlsm → первый (или названный) лист; .xls — отказ; иначе CSV → Tablica
    chitat_csv(put_ili_bayty)        UTF-8 (с меткой и без), UTF-16 с меткой, Windows-1251; разделитель «;»,
                                     табуляция или «,» — по первым строкам
    chitat_xlsx(put_ili_bayty, list_=None)  лист по имени или номеру (с 1) → Tablica
    chitat_knigu(put_ili_bayty)      все листы: [(имя листа, строки)]
    xml_iz_arhiva(z, imya)           часть книги или документа как дерево XML — с пределом размера и без DTD
    dekodirovat(bayty), razdelitel(tekst)
    Ячейка — строка. В листе не больше PREDEL_STOLBCOV столбцов (как в Excel: XFD) и PREDEL_YACHEEK ячеек: книга
    в килобайт с ячейкой «ZZZZ1» иначе развернулась бы в сотни тысяч ячеек. Число из ячейки Excel — как Excel его хранит: точка, без разрядов; если за точкой ровно три
    цифры, дописывается ноль («1.2340»): иначе правило числа приняло бы точку за разряды. Даты в Excel — числа дней,
    их читает data() и moment(). Защита от «бомб»: распакованная часть книги — не больше PREDEL_XML, все вместе —
    не больше PREDEL_KNIGI, файл CSV — не больше PREDEL_FAYLA; объявлений DTD и сущностей в настоящей книге не бывает
    — отказ.
"""
import collections
import csv
import datetime
import io
import math
import os
import re
import zipfile
import xml.etree.ElementTree as ET

PREDEL_XML = 64 * 1024 * 1024
PREDEL_KNIGI = 256 * 1024 * 1024
PREDEL_FAYLA = 64 * 1024 * 1024
PREDEL_STOLBCOV = 16384          # столбцов в листе Excel: A…XFD
PREDEL_YACHEEK = 10 * 1000 * 1000  # ячеек в книге, считая пустые внутри строк

PROBELY = '\u00a0\u202f\u2009\u2007\u2002\u2003\u2004\u2005\u2006\u2008\u200a'  # неразрывный, узкий, тонкий…
MINUSY = '-\u2212\u2013\u2012\ufe63\uff0d'  # дефис-минус, минус, короткое тире, цифровое тире, малый и широкий минус
TIRE = '\u2014'  # длинное тире
PROCHERKI = ('', '-', '\u2212', '\u2013', TIRE, '\u2012')
_PROBEL_RX = re.compile('[%s\t]' % PROBELY)
_TELO = re.compile(r'^\d[\d., ]*$')
_EXP = re.compile(r'^\d+(?:\.\d+)?[eE][+-]?\d+$')
_RAZRYADY_PROBEL = re.compile(r'^\d{1,3}(?: \d{3})+(?:[.,]\d+)?$')
_CHISLO_V_NACHALE = re.compile(r'^(\(?[%s%s+]?\s?\d(?:[\d., ]*\d)?\)?)(.*)$' % (re.escape(MINUSY), TIRE), re.S)


class Otkaz(ValueError):
    """Вход не разобран: .prichina — фраза для человека, .stroka — что пришло."""

    def __init__(self, prichina, stroka=None):
        ValueError.__init__(self, prichina)
        self.prichina = prichina
        self.stroka = stroka


# ---------------------------------------------------------------- числа

def _probely(s):
    return _PROBEL_RX.sub(' ', s)


def _ne_chislo(isk):
    if re.match(r'^\d{1,2}[./]\d{1,2}[./]\d{2,4}$', isk):
        return '«%s» — дата, а не число' % isk
    return '«%s» — не число' % isk


def _razryady(s, razd):
    """Целая часть с разделителем разрядов razd: первая группа 1–3 цифры, остальные ровно по три."""
    chasti = s.split(razd)
    return (1 <= len(chasti[0]) <= 3 and chasti[0].isdigit() and not (len(chasti[0]) > 1 and chasti[0][0] == '0')
            and all(len(c) == 3 and c.isdigit() for c in chasti[1:]))


def _protivorechie(isk, d):
    return Otkaz('«%s»: в этом столбце дробь пишут %s, а здесь знаки стоят иначе — какое число, не угадываю; '
                 'уточните у человека' % (isk, 'запятой' if d == ',' else 'точкой'), isk)


def _dvusmyslenno(isk, cel, drob):
    tys = '%s%s' % (cel, drob)
    dr = '%s,%s' % (cel, drob)
    return Otkaz('«%s» — двусмысленно: %s или %s? Точкой и запятой пишут и дробь, и разряды — не угадываю. Уточните у '
                 'человека или запишите без разделителя разрядов' % (isk, tys, dr), isk)


def _bez_znaka(t, isk, d):
    """Число без знака: цифры, пробелы разрядов, точки и запятые → float или Otkaz."""
    if ' ' in t:
        if not _RAZRYADY_PROBEL.match(t):
            raise Otkaz('«%s»: пробел внутри числа делит только разряды по три цифры («1 234 567») — какое здесь '
                        'число, не угадываю' % isk, isk)
        znak = ',' if ',' in t else ('.' if '.' in t else None)
        if d and znak and znak != d:
            raise _protivorechie(isk, d)
        return float(t.replace(' ', '').replace(',', '.'))
    zap, toch = t.count(','), t.count('.')
    if not zap and not toch:
        return float(t)
    if zap and toch:
        dr = ',' if t.rfind(',') > t.rfind('.') else '.'
        tys = '.' if dr == ',' else ','
        if t.count(dr) != 1:
            raise Otkaz(_ne_chislo(isk), isk)
        cel, drob = t.split(dr)
        if not drob or not _razryady(cel, tys):
            raise Otkaz(_ne_chislo(isk), isk)
        if d and d != dr:
            raise _protivorechie(isk, d)
        return float(cel.replace(tys, '') + '.' + drob)
    znak = ',' if zap else '.'
    if (zap or toch) > 1:
        if not _razryady(t, znak):
            raise Otkaz(_ne_chislo(isk), isk)
        if d == znak:
            raise _protivorechie(isk, d)
        return float(t.replace(znak, ''))
    cel, drob = t.split(znak)
    if not cel or not drob:
        raise Otkaz(_ne_chislo(isk), isk)
    if d:
        if znak == d:
            return float(cel + '.' + drob)
        if _razryady(t, znak):
            return float(cel + drob)
        raise _protivorechie(isk, d)
    if len(drob) != 3 or len(cel) > 3 or cel.startswith('0'):
        return float(cel + '.' + drob)
    raise _dvusmyslenno(isk, cel, drob)


def chislo(s, desyatichnaya=None):
    """Число из ячейки или ответа человека → float; пусто и прочерк → None; иначе Otkaz с фразой."""
    if s is None:
        return None
    if isinstance(s, bool):
        raise Otkaz('«%s» — да или нет, а не число' % s, s)
    if isinstance(s, (int, float)):
        if isinstance(s, float) and not math.isfinite(s):
            raise Otkaz('«%s» — не число' % s, s)
        return float(s)
    if desyatichnaya not in (None, ',', '.'):
        raise ValueError('desyatichnaya: «,», «.» или None')
    isk = re.sub(' +', ' ', _probely(str(s))).strip()
    if isk in PROCHERKI:
        return None
    t, minus = isk, False
    if t.startswith('(') and t.endswith(')'):
        t = t[1:-1].strip()
        if t[:1] and t[0] in MINUSY + TIRE + '+':
            raise Otkaz('«%s» — минус и скобки сразу: какое число имелось в виду, не угадываю' % isk, isk)
        minus = True
    elif t[0] == TIRE and len(t) > 1:
        raise Otkaz('«%s»: длинное тире перед числом — это минус или прочерк? Не угадываю: запишите минус знаком «-»'
                    % isk, isk)
    elif t[0] in MINUSY or t[0] == '+':
        minus, t = t[0] != '+', t[1:].lstrip()
    if not t:
        raise Otkaz(_ne_chislo(isk), isk)
    if _EXP.match(t):
        v = float(t)
    elif _TELO.match(t) and t[-1].isdigit():
        v = _bez_znaka(t, isk, desyatichnaya)
    else:
        hvost = re.match(r'^[\d., ]*\d\s*(\D.*)$', t)
        if hvost and not re.search(r'\d', hvost.group(1)) and re.search(r'[^\W\d_]|[%‰°₽$€¥]', hvost.group(1)):
            raise Otkaz('«%s» — число с единицей «%s»; здесь нужно число без единицы' % (isk, hvost.group(1).strip()), isk)
        raise Otkaz(_ne_chislo(isk), isk)
    if not math.isfinite(v):
        raise Otkaz(_ne_chislo(isk), isk)
    return -v if minus else v


def chislo_ili_net(s, desyatichnaya=None):
    """(число или None, причина отказа или '') — для мест, где отказ — пометка, а не остановка."""
    try:
        return chislo(s, desyatichnaya), ''
    except Otkaz as e:
        return None, e.prichina


def chislo_i_edinica(s, desyatichnaya=None):
    """Число и единица после него: «12,5 %» → (12.5, '%'); пусто → (None, ''). Второе число в хвосте — отказ."""
    if s is None or isinstance(s, (int, float)):
        return chislo(s), ''
    isk = re.sub(' +', ' ', _probely(str(s))).strip()
    if isk in PROCHERKI:
        return None, ''
    if _EXP.match(isk):
        return float(isk), ''
    m = _CHISLO_V_NACHALE.match(isk)
    if not m:
        raise Otkaz(_ne_chislo(isk), isk)
    edinica = m.group(2).strip()
    if edinica[:1] and edinica[0] in MINUSY + TIRE:
        raise Otkaz('«%s»: минус после числа — так пишут отрицательное в некоторых учётных системах; не угадываю, '
                    'запишите минус перед числом' % isk, isk)
    if re.search(r'\d', edinica):
        raise Otkaz('в «%s» больше одного числа — какое из них значение, не угадываю' % isk, isk)
    return chislo(m.group(1), desyatichnaya), edinica


def procent(s, desyatichnaya=None):
    """Процент как написан: «12,5 %», «12,5» → 12.5. Другая единица — отказ."""
    v, ed = chislo_i_edinica(s, desyatichnaya)
    if ed not in ('', '%', '％') and not re.match(r'^проц', ed.lower()):
        raise Otkaz('«%s» — не процент: единица «%s»' % (str(s).strip(), ed), s)
    return v


def chteniya(s):
    """Все прочтения числа: однозначное — одно, двусмысленное «1.234» — оба (1234 и 1,234), не число — ни одного.
    Для сверки «назвал ли человек это число», а не для выбора значения."""
    try:
        v = chislo(s)
        return [] if v is None else [v]
    except Otkaz:
        out = []
        for d in (',', '.'):
            try:
                x = chislo(s, d)
            except Otkaz:
                continue
            if x is not None and x not in out:
                out.append(x)
        return out


def pohozhe_na_chislo(s):
    """Строка из цифр, знаков, скобок и разделителей: её отказ — спорное число, а не слово."""
    t = re.sub(' +', ' ', _probely(str(s or ''))).strip()
    znaki = re.escape(MINUSY) + TIRE
    return bool(re.search(r'\d', t)) and bool(re.match(r'^[(%s+]?\s?[\d., ]+\)?\s*[%%%s]?$' % (znaki, znaki), t))


def _golos(v):
    """Знак дроби, который показывает одна ячейка: ',' или '.'; не показывает (целое, спорное, не число) — None."""
    if not isinstance(v, str):
        return None
    t = re.sub(' +', ' ', _probely(v)).strip().strip('()').lstrip(MINUSY + '+').strip()
    if not t or not _TELO.match(t) or not t[-1].isdigit():
        return None
    zap, toch = t.count(','), t.count('.')
    if ' ' in t:
        return (',' if zap else '.') if (zap + toch) == 1 and _RAZRYADY_PROBEL.match(t) else None
    if zap and toch:
        dr = ',' if t.rfind(',') > t.rfind('.') else '.'
        cel = t.rsplit(dr, 1)[0]
        return dr if t.count(dr) == 1 and _razryady(cel, '.' if dr == ',' else ',') else None
    if zap > 1 or toch > 1:   # «1.234.567» — точки делят разряды, дробь — запятая; «05.12.2026» — не число
        return ('.' if zap else ',') if _razryady(t, ',' if zap else '.') else None
    if zap or toch:
        cel, drob = t.split(',' if zap else '.')
        if cel and drob and (len(drob) != 3 or len(cel) > 3 or cel.startswith('0')):
            return ',' if zap else '.'
    return None


def desyatichnaya_znak(znacheniya):
    """Знак дроби, который видно по столбцу: ',' или '.'; не видно или столбец пишет по-разному — None."""
    golosa = set(g for g in (_golos(v) for v in znacheniya) if g)
    return golosa.pop() if len(golosa) == 1 else None


def znak_fayla(stroki, razdelitel_=None):
    """Знак дроби всего файла (строки — списки ячеек): виден в ячейках и везде один — он; не виден нигде, а столбцы
    делит «;» — запятая (Excel и 1С в русской локали делят столбцы «;», потому что запятая у них — дробь); иначе None."""
    golosa = set(g for ryad in stroki for g in (_golos(v) for v in ryad) if g)
    if len(golosa) == 1:
        return golosa.pop()
    if not golosa and razdelitel_ == ';':
        return ','
    return None


def znaki_stolbcov(stroki, razdelitel_=None):
    """Знак дроби каждого столбца: {номер: ',' | '.' | None}. Столбец показал дробь одним знаком — его знак; не
    показал (весь из целых и спорных: «100,000», «480,000») — знак файла (znak_fayla); показал двумя — None."""
    fayl = znak_fayla(stroki, razdelitel_)
    shirina = max((len(r) for r in stroki), default=0)
    out = {}
    for j in range(shirina):
        golosa = set(g for g in (_golos(r[j]) for r in stroki if j < len(r)) if g)
        out[j] = golosa.pop() if len(golosa) == 1 else (fayl if not golosa else None)
    return out


Nahodka = collections.namedtuple('Nahodka', 'nachalo konec tekst znachenie otkaz')

RX_DATY_V_TEKSTE = re.compile(r'(?<![\d.,])(?:\d{1,2}\.\d{1,2}\.(?:\d{4}|\d{2})(?![\d]|[.,]\d)'
                              r'|\d{4}-\d{2}-\d{2}(?:[T ]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?'
                              r'|\d{1,2}:\d{2}(?::\d{2})?(?!\d))')
RX_CHISLO_V_TEKSTE = re.compile(
    r'(?<![\w.,/])(?<![^\W\d_][-\u2013])'
    r'(?P<znak>[%s+](?=\d))?' % re.escape(MINUSY) +
    r'(?P<ch>\d{1,3}(?:[ %s]\d{3}(?!\d))+(?:[.,]\d+)?|\d+(?:[.,]\d+)*)(?!\d)' % PROBELY)


def bez_dat(tekst):
    """Даты и время в тексте — пробелами той же длины: из «от 01.10.2026» не выйдет число 1,1."""
    return RX_DATY_V_TEKSTE.sub(lambda m: ' ' * len(m.group(0)), tekst)


def najti_chisla(tekst, s_datami=False, desyatichnaya=None):
    """Числа в словах человека по правилу числа. Спорное число — находка с отказом, а не догадка. Даты и время по
    умолчанию не числа; код вида «СР-2026» — не число; минус — только вплотную к цифре. desyatichnaya — знак дроби,
    если его знает вызывающий (ячейка столбца с видимой дробью)."""
    t = str(tekst or '')
    if not s_datami:
        t = bez_dat(t)
    out = []
    for m in RX_CHISLO_V_TEKSTE.finditer(t):
        tok = m.group(0)
        try:
            out.append(Nahodka(m.start(), m.end(), tok, chislo(tok, desyatichnaya), ''))
        except Otkaz as e:
            out.append(Nahodka(m.start(), m.end(), tok, None, e.prichina))
    return out


def pervoe_chislo(tekst, desyatichnaya=None):
    """Число из ответа человека: весь ответ — число с единицей («(5)», «12,5 %», «9 000 ₽ в час») — оно; иначе первое
    число в словах («около 9 000 ₽») — по тому же правилу. Чисел нет — None; первое число спорное — Otkaz.
    desyatichnaya — знак дроби, если его знает вызывающий (ячейка столбца: znaki_stolbcov)."""
    if tekst is None or isinstance(tekst, (int, float)):
        return chislo(tekst)
    try:
        return chislo_i_edinica(tekst, desyatichnaya)[0]
    except Otkaz:
        if pohozhe_na_chislo(tekst):
            raise
    n = najti_chisla(tekst, desyatichnaya=desyatichnaya)
    if not n:
        return None
    if n[0].otkaz:
        raise Otkaz(n[0].otkaz, tekst)
    return n[0].znachenie


# ---------------------------------------------------------------- даты и время

EXCEL_NOL = datetime.datetime(1899, 12, 30)
Moment = collections.namedtuple('Moment', 'dt s_vremenem s_poyasom')
_DATA = r'(?:(?P<d>\d{1,2})\.(?P<m>\d{1,2})\.(?P<g>\d{4})|(?P<G>\d{4})-(?P<M>\d{1,2})-(?P<D>\d{1,2}))'
_VREMYA = (r'(?:(?:[T ]|\s+)(?P<h>\d{1,2}):(?P<mi>\d{2})(?::(?P<s>\d{2})(?:[.,](?P<f>\d+))?)?'
           r'\s*(?P<tz>Z|UTC|GMT|[+-]\d{2}(?::?\d{2})?)?)?')
RX_MOMENT = re.compile(r'^%s%s$' % (_DATA, _VREMYA))
RX_SERIYNOE = re.compile(r'^\d{5}(?:[.,]\d+)?$')


def poyas(s):
    """«+05:00», «+5», «UTC+5», «GMT+3», «МСК», «МСК+2», «Z», «UTC» → timezone; пусто или непонятно — None."""
    if isinstance(s, datetime.tzinfo):
        return s
    t = re.sub(r'\s+', '', str(s or '')).upper()
    if not t:
        return None
    msk = 0
    if t.startswith('МСК') or t.startswith('MSK'):
        t, msk = t[3:], 3
    else:
        t = re.sub(r'^(UTC|GMT)', '', t)
    if t in ('', 'Z'):
        return datetime.timezone(datetime.timedelta(hours=msk)) if msk else datetime.timezone.utc
    m = re.fullmatch(r'([+-])(\d{1,2})(?::?(\d{2}))?', t)
    if not m or int(m.group(2)) > 14 or int(m.group(3) or 0) > 59:
        return None
    zn = 1 if m.group(1) == '+' else -1
    sdvig = datetime.timedelta(hours=msk) + zn * datetime.timedelta(hours=int(m.group(2)), minutes=int(m.group(3) or 0))
    return datetime.timezone(sdvig)


def moment(s, poyas_=None, excel=True):
    """Дата или дата-время → Moment(dt, s_vremenem, s_poyasom); пусто → None; не дата → Otkaz.
    Пояс в строке главнее; без пояса — poyas_ (местное время площадки), а без него — время без пояса."""
    if s is None:
        return None
    if isinstance(s, datetime.datetime):
        est = s.tzinfo is not None
        return Moment(s if est or poyas_ is None else s.replace(tzinfo=poyas_), True, est)
    if isinstance(s, datetime.date):
        return Moment(datetime.datetime(s.year, s.month, s.day), False, False)
    isk = re.sub(r'\s+', ' ', _probely(str(s))).strip()
    if isk in PROCHERKI:
        return None
    m = RX_MOMENT.match(isk)
    if m:
        g = m.group('d')
        god, mes, den = (int(m.group('g')), int(m.group('m')), int(g)) if g else (
            int(m.group('G')), int(m.group('M')), int(m.group('D')))
        f = (m.group('f') or '')[:6].ljust(6, '0')
        try:
            dt = datetime.datetime(god, mes, den, int(m.group('h') or 0), int(m.group('mi') or 0),
                                   int(m.group('s') or 0), int(f))
        except ValueError:
            raise Otkaz('«%s» — такой даты или времени нет' % isk, isk)
        tz = m.group('tz')
        if tz:
            p = poyas(tz)
            if p is None:   # пояс в строке есть, но такого не бывает: время без пояса под видом поясного — нет
                raise Otkaz('«%s»: часовой пояс «%s» непонятный — сдвиг бывает от −14:00 до +14:00, минуты до 59' % (
                    isk, tz), isk)
            dt = dt.replace(tzinfo=p)
        elif poyas_ is not None:
            dt = dt.replace(tzinfo=poyas_)
        return Moment(dt, m.group('h') is not None, bool(tz))
    if excel and RX_SERIYNOE.match(isk):
        dni = float(isk.replace(',', '.'))
        if 20000 <= dni <= 80000:  # число дней Excel: 1954–2119 годы
            dt = EXCEL_NOL + datetime.timedelta(seconds=round(dni * 86400))
            if poyas_ is not None:
                dt = dt.replace(tzinfo=poyas_)
            return Moment(dt, not dni.is_integer(), False)
    if re.match(r'^\d{1,2}\.\d{1,2}\.\d{2}(?:\s|$)', isk):
        raise Otkaz('«%s»: год двумя цифрами — какой век, не угадываю; нужен год целиком: %s' % (
            isk, re.sub(r'^(\d{1,2}\.\d{1,2}\.)(\d{2})', r'\g<1>20\2', isk)), isk)
    if re.match(r'^\d{1,2}/\d{1,2}/\d{2,4}', isk):
        raise Otkaz('«%s»: дата через косую черту — день первым или месяц, не угадываю; нужно ДД.ММ.ГГГГ или '
                    'ГГГГ-ММ-ДД' % isk, isk)
    raise Otkaz('«%s» — не дата. Ждал ДД.ММ.ГГГГ, ГГГГ-ММ-ДД или с временем: 05.12.2026 10:30, '
                '2026-12-05T10:30+05:00' % isk, isk)


def vremya(s, poyas_=None, excel=True):
    """Дата-время → datetime (с поясом, если он в строке или задан poyas_); пусто → None; не время → Otkaz."""
    m = moment(s, poyas_, excel)
    return m.dt if m else None


def data(s, excel=True):
    """Дата → datetime.date; пусто → None; не дата → Otkaz. Дата с временем — день в поясе самой записи."""
    if isinstance(s, datetime.date) and not isinstance(s, datetime.datetime):
        return s
    m = moment(s, None, excel)
    return m.dt.date() if m else None


def excel_den(d):
    """Дата → число дней Excel (для учебных книг и тестов)."""
    return (datetime.datetime(d.year, d.month, d.day) - EXCEL_NOL).days


ZAPAS_CHASOV = datetime.timedelta(minutes=5)                        # часы машины и площадки расходятся на минуты
RANNIY_POYAS = datetime.timezone(datetime.timedelta(hours=14))      # UTC+14: новый день на Земле наступает здесь первым


def iz_budushchego(v, poyas_=None, seychas=None):
    """Дата или время из будущего — одно правило набора для записей площадок и дат из слов человека.

    Время с поясом — из будущего, если позже «сейчас» больше чем на ZAPAS_CHASOV. Дата без часов — если позже
    сегодняшней даты по поясу площадки poyas_ (tzinfo). Пояс неизвестен — если позже сегодняшней даты в UTC+14, где
    новый день наступает раньше всего: такой даты ещё нет нигде на Земле. Машина и площадка живут по своим поясам:
    в 23:30 по Москве (+03) на площадке +04 уже завтра, и её запись на завтрашнюю дату — не из будущего. Время без
    пояса судится как дата без часов.
    seychas — «сейчас»: datetime с поясом, по умолчанию часы машины; date — «сегодня» уже названо (день счёта):
    дата сравнивается с ним прямо, время с поясом — своей датой по поясу площадки."""
    if v is None:
        return False
    s_poyasom = isinstance(v, datetime.datetime) and v.tzinfo is not None
    d = v.date() if isinstance(v, datetime.datetime) else v
    if isinstance(seychas, datetime.date) and not isinstance(seychas, datetime.datetime):
        if s_poyasom and poyas_ is not None:
            d = v.astimezone(poyas_).date()
        return d > seychas
    s = seychas if seychas is not None else datetime.datetime.now().astimezone()
    if s_poyasom:
        return v > s + ZAPAS_CHASOV
    return d > s.astimezone(poyas_ or RANNIY_POYAS).date()


# ---------------------------------------------------------------- таблицы

NS = {'m': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main',
      'r': 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'}
_RID = '{%s}id' % NS['r']


class Tablica(object):
    def __init__(self, stroki, kodirovka, razdelitel_, vid, list_=None):
        self.stroki = stroki            # список строк, строка — список ячеек-строк
        self.kodirovka = kodirovka      # 'utf-8', 'utf-8-sig', 'utf-16', 'cp1251' или 'xlsx'
        self.razdelitel = razdelitel_   # ';', ',', '\t' или None у XLSX
        self.vid = vid                  # 'csv' или 'xlsx'
        self.list = list_               # имя листа XLSX


def _imya(istochnik):
    return os.path.basename(istochnik) if isinstance(istochnik, str) else 'файл'


def _bayty(istochnik):
    if isinstance(istochnik, (bytes, bytearray)):
        return bytes(istochnik)
    try:
        if os.path.getsize(istochnik) > PREDEL_FAYLA:
            raise Otkaz('«%s» больше %d МБ — такой файл не читаю; выгрузите период короче' % (
                _imya(istochnik), PREDEL_FAYLA // (1024 * 1024)), istochnik)
        with open(istochnik, 'rb') as f:
            return f.read()
    except OSError as e:
        raise Otkaz('файл «%s» не открывается: %s' % (istochnik, e.strerror or e), istochnik)


def dekodirovat(b):
    """Байты → (текст, кодировка): UTF-8 с меткой и без, UTF-16 с меткой, Windows-1251. UTF-8 — раньше 1251:
    Windows-1251 читает почти любые байты, а UTF-8 строгий."""
    if b.startswith(b'\xef\xbb\xbf'):
        try:
            return b[3:].decode('utf-8'), 'utf-8-sig'
        except UnicodeDecodeError:
            raise Otkaz('файл помечен как UTF-8, но байты не UTF-8 — пересохраните его')
    if b.startswith((b'\xff\xfe', b'\xfe\xff')):
        try:
            return b.decode('utf-16'), 'utf-16'
        except UnicodeDecodeError:
            raise Otkaz('файл помечен как UTF-16, но байты не UTF-16 — пересохраните его')
    try:
        return b.decode('utf-8'), 'utf-8'
    except UnicodeDecodeError:
        pass
    try:
        return b.decode('cp1251'), 'cp1251'
    except UnicodeDecodeError:
        raise Otkaz('кодировка файла не UTF-8 и не Windows-1251 — сохраните его как «CSV UTF-8»')


def razdelitel(tekst):
    """Разделитель по первым непустым строкам: «;» и табуляция раньше запятой — запятая бывает десятичным знаком,
    а над таблицей бывает название с запятой («Платёжный календарь, тыс. руб.»)."""
    stroki = [s for s in tekst.splitlines() if s.strip()][:10]
    if not stroki:
        return ','
    kandidaty = [d for d in (';', '\t') if sum(d in s for s in stroki) * 2 >= len(stroki)]
    if not kandidaty:
        return ','
    return max(kandidaty, key=lambda d: sum(s.count(d) for s in stroki))


def chitat_csv(istochnik):
    """CSV → Tablica: все строки файла, ячейки — строки как есть."""
    tekst, kod = dekodirovat(_bayty(istochnik))
    razd = razdelitel(tekst)
    try:
        stroki = [r for r in csv.reader(io.StringIO(tekst, newline=''), delimiter=razd)]
    except csv.Error as e:
        raise Otkaz('«%s» не читается как CSV: %s' % (_imya(istochnik), e), istochnik)
    return Tablica(stroki, kod, razd, 'csv')


def xml_iz_arhiva(z, imya, predel=None):
    """Часть архива (xlsx, docx) → корень XML. Больше предела, с DTD или сущностями, битая — Otkaz."""
    predel = predel or PREDEL_XML
    try:
        info = z.getinfo(imya)
    except KeyError:
        raise Otkaz('в файле нет части %s — он не из Excel или Word, или испорчен' % imya)
    if info.file_size > predel:
        raise Otkaz('часть %s распаковывается в %d МБ — больше предела %d МБ; файл не читаю' % (
            imya, info.file_size // (1024 * 1024), predel // (1024 * 1024)))
    try:
        with z.open(info) as f:
            b = f.read(predel + 1)
    except (zipfile.BadZipFile, OSError, RuntimeError, NotImplementedError) as e:
        raise Otkaz('часть %s не распаковывается: %s' % (imya, e))
    if len(b) > predel:
        raise Otkaz('часть %s распаковывается больше чем в %d МБ — файл не читаю' % (imya, predel // (1024 * 1024)))
    if b'<!DOCTYPE' in b or b'<!ENTITY' in b:
        raise Otkaz('в части %s объявления DTD (служебная разметка) — в настоящей книге Excel их не бывает; файл не читаю' % imya)
    try:
        return ET.fromstring(b)
    except ET.ParseError as e:
        raise Otkaz('часть %s испорчена: %s' % (imya, e))


def _otkryt_zip(istochnik):
    if isinstance(istochnik, str) and not os.path.isfile(istochnik):
        raise Otkaz('файла «%s» нет' % istochnik, istochnik)
    try:
        return zipfile.ZipFile(io.BytesIO(istochnik) if isinstance(istochnik, (bytes, bytearray)) else istochnik)
    except (zipfile.BadZipFile, OSError):
        raise Otkaz('«%s» не открывается как .xlsx: старый .xls или книгу под паролем сохраните как .xlsx без '
                    'пароля или как CSV' % _imya(istochnik), istochnik)


def _excel_chislo(t):
    """Число ячейки, как хранит Excel → строка, которую правило числа читает однозначно."""
    try:
        v = float(t)
    except (TypeError, ValueError):
        return t or ''
    if not math.isfinite(v):
        return t
    if v == int(v) and abs(v) < 1e15:
        return str(int(v))
    if re.fullmatch(r'-?\d+', t.strip()):
        return t.strip()                 # длинное целое из ячейки — как записано: float округлил бы его
    s = repr(v)
    if 'e' in s or 'E' in s:
        f = ('%.15f' % v).rstrip('0').rstrip('.')
        # без показателя — только если не теряет число («1e-20» → «0» — неправда); иначе показатель, его читает chislo
        s = f if float(f) == v else s
    cel, _, drob = s.lstrip('-').partition('.')
    if len(drob) == 3 and len(cel) <= 3 and not cel.startswith('0'):
        s += '0'
    return s


def _stolbec(ref):
    m = re.match(r'[A-Z]+', ref or '')
    if not m:
        return None
    n = 0
    for c in m.group(0):
        n = n * 26 + ord(c) - 64
    return n - 1


def _imya_tega(el):
    """Имя тега без пространства имён: книги простых программ пишут XML и без него."""
    return el.tag.rsplit('}', 1)[-1] if isinstance(el.tag, str) else ''


def _deti(el, imya):
    return [x for x in el if _imya_tega(x) == imya]


def _rebenok(el, imya):
    for x in el:
        if _imya_tega(x) == imya:
            return x
    return None


def _tekst_si(si):
    """Текст строки из общих строк или ячейки inlineStr: <t> и <r><t>, без фонетики <rPh>."""
    out = []
    for x in si:
        if _imya_tega(x) == 't':
            out.append(x.text or '')
        elif _imya_tega(x) == 'r':
            out.extend(t.text or '' for t in x.iter() if _imya_tega(t) == 't')
    return ''.join(out)


class _Kniga(object):
    def __init__(self, z):
        self.z = z
        self.ostatok = PREDEL_KNIGI
        self.yacheek = PREDEL_YACHEEK
        self.obshchie = []
        if 'xl/sharedStrings.xml' in z.namelist():
            self.obshchie = [_tekst_si(si) for si in _deti(self.xml('xl/sharedStrings.xml'), 'si')]
        self.listy = []
        if 'xl/workbook.xml' in z.namelist():
            kniga = self.xml('xl/workbook.xml')
            svyazi = {}
            if 'xl/_rels/workbook.xml.rels' in z.namelist():
                svyazi = {r.get('Id'): r.get('Target') for r in self.xml('xl/_rels/workbook.xml.rels')}
            listy = _rebenok(kniga, 'sheets')
            for sh in (_deti(listy, 'sheet') if listy is not None else []):
                rid = sh.get(_RID) or next((v for k, v in sh.attrib.items() if k.rsplit('}', 1)[-1] == 'id'), None)
                cel = svyazi.get(rid) or ''
                cel = cel.lstrip('/') if cel.startswith('/') else 'xl/' + cel
                self.listy.append((sh.get('name') or '', cel))
        else:  # книга без описания (её пишут простые программы): листы по номерам файлов
            nomera = sorted(int(m.group(1)) for m in (re.match(r'xl/worksheets/sheet(\d+)\.xml$', n)
                                                     for n in z.namelist()) if m)
            self.listy = [('Лист%d' % n, 'xl/worksheets/sheet%d.xml' % n) for n in nomera]
        if not self.listy:
            raise Otkaz('в книге нет листов')

    def xml(self, imya):
        info = self.z.getinfo(imya) if imya in self.z.namelist() else None
        if info is not None:
            self.ostatok -= info.file_size
            if self.ostatok < 0:
                raise Otkaz('книга распаковывается больше чем в %d МБ — не читаю' % (PREDEL_KNIGI // (1024 * 1024)))
        return xml_iz_arhiva(self.z, imya)

    def stroki(self, cel):
        out = []
        for row in self.xml(cel).iter():
            if _imya_tega(row) != 'row':
                continue
            yach, sled = {}, 0
            for c in _deti(row, 'c'):
                j = _stolbec(c.get('r'))
                j = sled if j is None else j
                if j >= PREDEL_STOLBCOV:
                    raise Otkaz('в листе ячейка %s — дальше последнего столбца Excel (XFD, %d-й); такую книгу не '
                                'читаю: пересохраните её в Excel или выгрузите в CSV' % (
                                    c.get('r') or 'без адреса', PREDEL_STOLBCOV))
                sled = j + 1
                t, v = c.get('t'), _rebenok(c, 'v')
                if t == 'inlineStr':
                    is_ = _rebenok(c, 'is')
                    znach = _tekst_si(is_) if is_ is not None else ''
                elif v is None:
                    znach = ''
                elif t == 's':
                    i = int(v.text) if (v.text or '').isdigit() else -1
                    znach = self.obshchie[i] if 0 <= i < len(self.obshchie) else ''
                elif t in (None, 'n'):
                    znach = _excel_chislo(v.text)
                else:  # str — текст формулы, b — 1/0, e — ошибка вида #ДЕЛ/0!, d — дата ISO
                    znach = v.text or ''
                yach[j] = znach
            if yach:
                self.yacheek -= max(yach) + 1
                if self.yacheek < 0:
                    raise Otkaz('в книге больше %d млн ячеек — такую не читаю: выгрузите период короче или нужные '
                                'столбцы' % (PREDEL_YACHEEK // 1000000))
                out.append([yach.get(i, '') for i in range(max(yach) + 1)])
        return out


def _norm_lista(s):
    return re.sub(r'\s+', ' ', str(s or '').strip().lower().replace('ё', 'е'))


def chitat_xlsx(istochnik, list_=None):
    """Лист XLSX → Tablica. list_ — имя листа или номер с 1; None — первый лист."""
    with _otkryt_zip(istochnik) as z:
        k = _Kniga(z)
        if list_ is None or list_ == '':
            imya, cel = k.listy[0]
        elif isinstance(list_, int) or str(list_).isdigit():
            n = int(list_)
            if not 1 <= n <= len(k.listy):
                raise Otkaz('в книге «%s» листов %d, а нужен %d-й' % (_imya(istochnik), len(k.listy), n), istochnik)
            imya, cel = k.listy[n - 1]
        else:
            nayden = [l for l in k.listy if _norm_lista(l[0]) == _norm_lista(list_)]
            if not nayden:
                raise Otkaz('в книге «%s» нет листа «%s»; есть: %s' % (
                    _imya(istochnik), list_, ', '.join(l[0] for l in k.listy)), istochnik)
            imya, cel = nayden[0]
        return Tablica(k.stroki(cel), 'xlsx', None, 'xlsx', imya)


def chitat_knigu(istochnik):
    """Все листы XLSX по порядку книги: [(имя листа, строки)]."""
    with _otkryt_zip(istochnik) as z:
        k = _Kniga(z)
        return [(imya, k.stroki(cel)) for imya, cel in k.listy]


def chitat_tablicu(put, list_=None):
    """Файл таблицы → Tablica: .xlsx и .xlsm — лист книги, .xls — отказ, остальное — CSV."""
    if not put or not os.path.isfile(put):
        raise Otkaz('файла «%s» нет' % put, put)
    nizh = put.lower()
    if nizh.endswith(('.xlsx', '.xlsm')):
        return chitat_xlsx(put, list_)
    if nizh.endswith('.xls'):
        raise Otkaz('«%s» — старый формат .xls: сохраните как .xlsx или CSV' % os.path.basename(put), put)
    return chitat_csv(put)
