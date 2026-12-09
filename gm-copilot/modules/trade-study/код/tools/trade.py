# -*- coding: utf-8 -*-
"""Сравнение вариантов — инструмент навыка: матрица «варианты × критерии», ранг, чувствительность, проверка записки,
запись выбора человека. Только стандартная библиотека, в сеть не ходит.

    python trade.py new <номер>        папка сравнения и заготовки матрицы и таблицы вариантов
    python trade.py score <номер>      проверка входа, ранг, полоса шума, чувствительность, сетка «ни при каких весах»
    python trade.py check <номер>      записка готова к показу? каждое число — из расчёта, разделы на месте
    python trade.py choose <номер>     вопрос человеку о выборе — вместе с рангом
    python trade.py choose <номер> variant=<код> text=@slova name=@kto [otvet=@otvet]   запись выбора на «да»

Ответ — строка `TS <код> <слово> <файл>`, подробности — в файле `.trade-study/otvet.md`. Коды: 0 — готово; 10 — вход
не принят, ничего не записано; 11 — неверный вызов; 12 — файл или папка недоступны; 14 — сбой.

Папка данных — `База-знаний-продукта/_Моды/trade-study/`, если база знаний есть, иначе `.trade-study/`; в ней
папка сравнения `<номер>/`: matrica.json (критерии, веса, требования), варианты.csv или варианты.json (договор
gm-copilot/contracts/variant-manifest.md), расчёт.json и таблица.md (пишет код), записка.md (пишет модель),
вопрос.json, выбор.json, выборы.jsonl (пишет код).

Что держит код, а не модель: сумма весов ровно 100 — иначе вопрос человеку; направление и единица у каждого
критерия; источник у каждого значения; пустое — не ноль; обязательное требование — до баллов, нарушение —
дисквалификация; нормировка по допущенным; ничья и «в пределах шума» — законный ответ; чувствительность всегда;
каждое число записки — из расчёта; выбор записывается только после вопроса с рангом, со словами человека,
где назван вариант, с его именем и после его голого «да» на вопрос, который повторяет выбор.

Логика сравнения — по образцу открытого набора навыков для производства (Apache 2.0).
"""
import datetime
import hashlib
import itertools
import json
import math
import os
import re
import sys

ZDES = os.path.dirname(os.path.abspath(__file__))
if ZDES not in sys.path:
    sys.path.insert(0, ZDES)

import razbor as RZ  # noqa: E402  числа и таблицы — общий разбор набора
import vid_sravneniya as VS  # noqa: E402  документы для людей — «Документы/Сравнения»

VERSIYA = '0.1'
KONTRAKT = '4+ru.1'
BAZA = 'База-знаний-продукта'
PAPKA_BAZY = os.path.join(BAZA, '_Моды', 'trade-study')
ZAPASNAYA = '.trade-study'
MATRICA, RASCHET, TABLICA, ZAPISKA = 'matrica.json', 'расчёт.json', 'таблица.md', 'записка.md'
VOPROS, VYBOR, ISTORIYA = 'вопрос.json', 'выбор.json', 'выборы.jsonl'
EPS = 1e-9
HRUPKO = 10.0          # п. п.: перелом ближе — решение хрупкое (правдоподобный диапазон весов)
PREDEL_SETKI = 200000  # точек сетки весов; шаг растёт, пока сетка не уложится
SHAGI_SETKI = (5, 10, 20, 25, 50)
BOLSHE, MENSHE = 'больше лучше', 'меньше лучше'
MERA, SHKALA = 'мера', 'шкала'
OTNOSHENIE, MINMAX = 'отношение', 'мин-макс'
STATUSY = ('оценён', 'не оценён', 'пропущен')
PUSTO = ('', '—', '–', '-', '?', 'н/д', 'нет данных')
ZNAKI = ('<=', '<', '>=', '>', '=', '!=')
ZNAK_TEKST = {'<=': '≤', '<': '<', '>=': '≥', '>': '>', '=': '=', '!=': '≠'}
NE_ISTOCHNIK = ('условно', 'обычно', 'примерно', 'по памяти', 'из головы', 'догадка', 'предположительно',
                'оценка модели', 'на глаз')
DOLZHNOSTI = ('директор', 'руководитель', 'начальник', 'главный', 'заместитель', 'технолог', 'инженер', 'менеджер',
              'я', 'мы', 'пользователь')
# фразы записки, которые требует код: модель пишет их дословно
F_NET_POBEDITELYA = 'победителя по расчёту нет'
F_NE_PERVYY = 'не первый по расчёту'
F_LYUDI = 'на оценках людей'
F_USTOYCHIVO = 'не меняется'
F_HRUPKO = 'хрупк'


class Otkaz(Exception):
    def __init__(self, kod, slovo, tekst):
        Exception.__init__(self, tekst)
        self.kod, self.slovo, self.tekst = kod, slovo, tekst


# ---------------------------------------------------------------- вывод и места

def _otvet(kod, slovo, tekst):
    try:
        os.makedirs(ZAPASNAYA, exist_ok=True)
    except OSError as e:
        print('TS 12 ENV — в рабочую папку нельзя писать: %s' % e)
        return 12
    p = os.path.join(ZAPASNAYA, 'otvet.md')
    with open(p, 'w', encoding='utf-8', newline='\n') as f:
        f.write(tekst.rstrip() + '\n')
    print('TS %d %s %s' % (kod, slovo, p.replace(os.sep, '/')))
    return kod


def papka_moda(kb, imya):
    """Папка данных мода imya. Данные уже лежат в базе знаний — там; нет, а лежат в запасной «.<мод>» рабочей
    папки — там: база знаний появилась позже, и записанное раньше не пропадает (проверка Fable 07.12: цех отвечал
    «Выгрузок нет», когда «Старт» уже завёл папку базы); данных нет нигде — в базе знаний, если она есть, иначе
    запасная. Одно правило у всех модулей производства: каждый находит папку другого так же."""
    v_baze, zapas = os.path.join(kb, '_Моды', imya), '.' + imya
    if os.path.isdir(v_baze):
        return v_baze
    if os.path.isdir(zapas) and any(n != 'otvet.md' and not n.endswith('.tmp') for n in os.listdir(zapas)):
        return zapas
    return v_baze if os.path.isdir(kb) else zapas


def koren():
    return papka_moda(BAZA, os.path.basename(PAPKA_BAZY))


def papka(ref, sozdat=False):
    r = str(ref or '').strip()
    if not r or re.search(r'[\\/:*?"<>|]|^\.|\.\.', r) or len(r) > 60:
        raise Otkaz(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: номер сравнения «%s» — короткое имя без / \\ : * ? " < > | и без '
                                 'точки в начале, например СР-2026-07.' % r)
    p = os.path.join(koren(), r)
    if sozdat:
        try:
            os.makedirs(p, exist_ok=True)
        except OSError as e:
            raise Otkaz(12, 'ENV', 'СКАЖИ ЧЕЛОВЕКУ дословно:\n«Папку сравнения нельзя создать: в рабочую папку '
                                   'нельзя писать.»\n\nБольше ничего не делай. (Для разработчика: %s.)' % e)
    elif not os.path.isdir(p):
        raise Otkaz(10, 'NOSTUDY', 'ТВОЯ РАБОТА: сравнения «%s» нет (%s). Начни с команды `new %s`.'
                    % (r, _put(p), r))
    return p


def _put(p):
    return p.replace(os.sep, '/')


def _seychas():
    return datetime.datetime.now().astimezone().isoformat(timespec='seconds')


def _zapisat(p, tekst):
    tmp = p + '.tmp'
    with open(tmp, 'w', encoding='utf-8', newline='\n') as f:
        f.write(tekst)
    os.replace(tmp, p)


def _json(p):
    try:
        with open(p, encoding='utf-8-sig') as f:
            return json.load(f)
    except OSError as e:
        raise Otkaz(12, 'NOFILE', 'ТВОЯ РАБОТА: файл %s не открывается: %s.' % (_put(p), e.strerror))
    except ValueError as e:
        raise Otkaz(10, 'BADJSON', 'ТВОЯ РАБОТА: файл %s — не JSON (%s). Исправь запятые и кавычки и повтори команду.'
                    % (_put(p), e))


# Записи, которые пишет и читает сама программа. Файл модели сюда не кладётся: экзамен 05.12 в модуле качества —
# модель записала свой файл поверх записи программы, и программа упала на KeyError.
SVOI_ZAPISI = (RASCHET, VOPROS, VYBOR, ISTORIYA, TABLICA)


def svoya_zapis(p):
    """Путь ведёт в запись программы — в папке сравнения под папкой данных модуля?"""
    try:
        r = os.path.normcase(os.path.realpath(p))
        for k in (PAPKA_BAZY, ZAPASNAYA):
            k = os.path.normcase(os.path.realpath(k))
            if r.startswith(k + os.sep) and os.path.basename(r) in [os.path.normcase(x) for x in SVOI_ZAPISI]:
                return True
    except (OSError, ValueError):
        return False
    return False


def _zapis_programmy(p, celaya, isporchena):
    """Запись программы. Не JSON или не того вида — понятный отказ (isporchena — его текст), а не сбой и не «исправь
    запятые»: свою запись модель руками не чинит."""
    try:
        with open(p, encoding='utf-8-sig') as f:
            d = json.load(f)
    except OSError as e:
        raise Otkaz(12, 'NOFILE', 'ТВОЯ РАБОТА: файл %s не открывается: %s.' % (_put(p), e.strerror))
    except ValueError:
        d = None
    try:
        ok = isinstance(d, dict) and celaya(d)
    except (KeyError, TypeError, AttributeError, IndexError, ValueError):
        ok = False
    if not ok:
        raise Otkaz(12, 'STATE', isporchena)
    return d


# ---------------------------------------------------------------- числа

def ch(x, d=2):
    """Число так, как его пишет человек: 1 250 000, 0,8333."""
    t = '{:,.{d}f}'.format(x, d=d).replace(',', ' ').replace('.', ',')
    return t.replace('-', '−') if x < 0 else t


def ch_vhod(x):
    """Значение входа — без лишних нулей: 4 850 000, 0,35."""
    if float(x).is_integer():
        return ch(x, 0)
    t = ch(x, 6).rstrip('0').rstrip(',')
    return t


def chislo(v):
    """Число из клетки по общему правилу набора (razbor.py; случаи — backlog/tests/razbor_sluchai.json): float,
    None (пусто) или строка (слово). Спорное число («1.234» — тысяча или дробь?) остаётся строкой: его называет
    sporno() — в ошибку с причиной, а не в слово."""
    if v is None:
        return None
    if isinstance(v, bool):
        return 'да' if v else 'нет'
    if isinstance(v, (int, float)):
        return float(v)
    s = str(v).strip()
    if s.lower() in PUSTO:
        return None
    try:
        x = RZ.chislo(s)
    except RZ.Otkaz:
        return s
    return s if x is None else x


def sporno(z):
    """Строка из chislo — спорное число, а не слово? → причина словами или ''."""
    if isinstance(z, str) and RZ.pohozhe_na_chislo(z):
        return RZ.chislo_ili_net(z)[1]
    return ''


def napravlenie(s):
    t = re.sub(r'[\s_-]+', ' ', str(s or '').strip().lower())
    return t if t in (BOLSHE, MENSHE) else None


def edinica(s):
    return re.sub(r'\s+', ' ', str(s or '').strip()).lower()


def osnova(src):
    """Основа значения по источнику: документ, расчёт, суждение — или текст, почему это не источник."""
    s = str(src or '').strip()
    if not s:
        return None, 'источника нет'
    nizh = s.lower()
    for slovo in NE_ISTOCHNIK:
        if slovo in nizh:
            return None, '«%s» — не источник' % s
    if re.match(r'^оценка человека\s*(:|$)', nizh):
        imya = s.split(':', 1)[1].strip() if ':' in s else ''
        if not re.search(r'[А-ЯЁA-Z]', imya):
            return None, '«%s» — у оценки человека нет имени («оценка человека: Петров И. С.»)' % s
        return 'суждение', ''
    if re.match(r'^расч[её]т\s*(:|$)', nizh):  # «Расчёт себестоимости.xlsx, лист 1» — документ, а не расчёт
        if ':' not in s or len(s.split(':', 1)[1].strip()) < 5:
            return None, '«%s» — у расчёта нет формулы и входов («расчёт: <формула>; <входы>»)' % s
        return 'расчёт', ''
    if ',' not in s:
        return None, '«%s» — у документа нет места («<файл>, <место>»)' % s
    return 'документ', ''


# ---------------------------------------------------------------- вход: таблица вариантов

def _csv(p):
    if not os.path.isfile(p):
        raise Otkaz(12, 'NOFILE', 'ТВОЯ РАБОТА: таблица вариантов %s не открывается: файла нет.' % _put(p))
    try:
        tab = RZ.chitat_csv(p)
    except RZ.Otkaz as e:
        raise Otkaz(10, 'ENCODING', 'СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением:\n«Таблица вариантов не читается '
                                    '(%s). Сохраните её в Excel как «CSV UTF-8 (разделитель — запятая)» и скажите, '
                                    'когда готово.»\n\nФайл таблицы — %s.' % (e.prichina, _put(p)))
    stroki = [r for r in tab.stroki if any(c.strip() for c in r)]
    if not stroki:
        raise Otkaz(10, 'EMPTY', 'ТВОЯ РАБОТА: таблица вариантов %s пуста. Заполни её по таблице человека.' % _put(p))
    shapka = [c.strip() for c in stroki[0]]
    oshibki, svoystva, istochniki = [], {}, {}
    for i, c in enumerate(shapka):
        if c in ('variant_id', 'name', 'status', 'status_detail', 'source_ref'):
            continue
        m = re.match(r'^source_ref\s*:\s*(.+)$', c)
        if m:
            istochniki[i] = m.group(1).strip()
            continue
        m = re.match(r'^(.+?)\s*\[(.+)\]$', c)
        if m:
            svoystva[i] = (m.group(1).strip(), m.group(2).strip())
        elif c:
            oshibki.append('столбец «%s»: у свойства нет единицы в квадратных скобках («цена [₽ без НДС]»), а если это '
                           'не свойство — такого поля в договоре нет' % c)
    for nuzhno in ('variant_id', 'status'):
        if nuzhno not in shapka:
            oshibki.append('нет столбца %s' % nuzhno)
    imena_sv = set(v[0] for v in svoystva.values())
    for i, imya in istochniki.items():
        if imya not in imena_sv:
            oshibki.append('столбец «%s»: свойства «%s» в таблице нет' % (shapka[i], imya))
    if oshibki:
        return None, oshibki
    varianty = []
    for n, s in enumerate(stroki[1:], start=2):
        s = s + [''] * (len(shapka) - len(s))
        pole = lambda imya: s[shapka.index(imya)].strip() if imya in shapka else ''
        v = {'variant_id': pole('variant_id'), 'name': pole('name'), 'status': pole('status'),
             'status_detail': pole('status_detail'), 'source_ref': pole('source_ref'), 'properties': {},
             'mesto': 'строка %d' % n}
        for i, (imya, ed) in svoystva.items():
            pr = {'value': s[i], 'uom': ed}
            for j, k in istochniki.items():
                if k == imya and s[j].strip():
                    pr['source_ref'] = s[j].strip()
            v['properties'][imya] = pr
        varianty.append(v)
    return varianty, []


def zagruzit_varianty(p, M):
    """Таблица вариантов → (варианты, ошибки). Варианты: поля договора, properties: {свойство: {value, uom, source}}."""
    if p.lower().endswith('.json'):
        d = _json(p)
        oshibki = []
        if not isinstance(d, dict) or d.get('contract') != 'variant-manifest':
            return None, ['%s: поле contract должно быть «variant-manifest»' % _put(p)]
        if d.get('contract_version') != KONTRAKT:
            return None, ['%s: версия формы записи «%s», программа читает «%s» — перепиши файл по форме'
                          % (_put(p), d.get('contract_version'), KONTRAKT)]
        for pole in ('site', 'study_ref'):
            if d.get(pole) not in (None, '') and M.get(pole) not in (None, '') and str(d[pole]) != str(M[pole]):
                oshibki.append('%s в таблице вариантов («%s») и в матрице («%s») расходятся' % (pole, d[pole], M[pole]))
        varianty = d.get('variants')
        if not isinstance(varianty, list) or not varianty:
            return None, ['%s: нет списка variants' % _put(p)]
        out = []
        for n, v in enumerate(varianty, start=1):
            if not isinstance(v, dict):
                oshibki.append('variants[%d] — не объект' % n)
                continue
            pr = v.get('properties') or {}
            if not isinstance(pr, dict):
                oshibki.append('variants[%d].properties — не объект' % n)
                pr = {}
            svoystva = {}
            for k, z in pr.items():
                if not isinstance(z, dict) or not str(z.get('uom') or '').strip():
                    oshibki.append('вариант %s, свойство «%s»: нужен объект с value и uom (единица обязательна)'
                                   % (v.get('variant_id'), k))
                    continue
                svoystva[k] = {'value': z.get('value'), 'uom': str(z['uom']).strip()}
                if z.get('source_ref'):
                    svoystva[k]['source_ref'] = str(z['source_ref']).strip()
            out.append({'variant_id': str(v.get('variant_id') or '').strip(), 'name': str(v.get('name') or '').strip(),
                        'status': str(v.get('status') or '').strip(),
                        'status_detail': str(v.get('status_detail') or '').strip(),
                        'source_ref': str(v.get('source_ref') or '').strip(), 'properties': svoystva,
                        'mesto': 'variants[%d]' % n})
        return (out if not oshibki else None), oshibki
    return _csv(p)


# ---------------------------------------------------------------- вход: матрица и проверка

def zagruzit(ref):
    """Матрица и таблица вариантов, проверенные. Вопросы человеку и ошибки для модели — отказом."""
    P = papka(ref)
    pm = os.path.join(P, MATRICA)
    if not os.path.isfile(pm):
        raise Otkaz(10, 'NOMATRIX', 'ТВОЯ РАБОТА: матрицы нет (%s). Команда `new %s` положит заготовку; заполни её по '
                                    'словам и таблице человека.' % (_put(pm), ref))
    M = _json(pm)
    if not isinstance(M, dict):
        raise Otkaz(10, 'BADJSON', 'ТВОЯ РАБОТА: %s — должен быть объект JSON.' % _put(pm))
    voprosy, oshibki = [], []
    if not str(M.get('study_ref') or '').strip():
        oshibki.append('в матрице нет study_ref — номер сравнения')
    norm = str(M.get('normalization') or OTNOSHENIE).strip().lower()
    if norm not in (OTNOSHENIE, MINMAX):
        oshibki.append('normalization — «%s» или «%s», а не «%s»' % (OTNOSHENIE, MINMAX, norm))
    K = M.get('criteria')
    if not isinstance(K, list) or not K:
        raise Otkaz(10, 'NOCRITERIA', 'ТВОЯ РАБОТА: в матрице %s нет списка criteria. Спроси человека, по каким '
                                      'критериям сравниваем, с весом и направлением.' % _put(pm))
    kriterii, summa, est_vesa = [], 0.0, True
    for n, k in enumerate(K, start=1):
        if not isinstance(k, dict):
            oshibki.append('criteria[%d] — не объект' % n)
            continue
        sv = str(k.get('property') or '').strip()
        imya = str(k.get('name') or sv).strip()
        if not sv:
            oshibki.append('criteria[%d]: нет property — имени свойства из таблицы вариантов' % n)
            continue
        w = k.get('weight')
        if isinstance(w, str):
            w = chislo(w)
        if isinstance(w, bool) or not isinstance(w, (int, float)) or not math.isfinite(w):
            voprosy.append('Какой вес у критерия «%s»? Веса вместе — 100.' % imya)
            est_vesa = False
            w = None
        elif w < 0:
            voprosy.append('У критерия «%s» вес %s — меньше нуля. Какой вес правильный?' % (imya, ch_vhod(w)))
            est_vesa = False
        else:
            summa += w
        napr = napravlenie(k.get('direction'))
        if not napr:
            voprosy.append('Критерий «%s»: что лучше — больше или меньше?' % imya)
        ed = str(k.get('unit') or '').strip()
        if not ed:
            voprosy.append('Критерий «%s»: в чём он измеряется (единица)?' % imya)
        vid = str(k.get('kind') or MERA).strip().lower()
        shk = None
        if vid == SHKALA:
            s = k.get('scale')
            if (not isinstance(s, list) or len(s) != 2 or not all(isinstance(x, (int, float)) and not isinstance(x, bool)
                                                                   for x in s) or not 0 <= s[0] < s[1]):
                oshibki.append('критерий «%s»: у шкалы нужен scale [a, b], 0 ≤ a < b, например [1, 5]' % imya)
            else:
                shk = [float(s[0]), float(s[1])]
        elif vid != MERA:
            oshibki.append('критерий «%s»: kind — «%s» или «%s»' % (imya, MERA, SHKALA))
        toch = k.get('precision')
        if toch is not None and (isinstance(toch, bool) or not isinstance(toch, (int, float)) or toch < 0):
            oshibki.append('критерий «%s»: precision — неотрицательное число в единицах критерия или нет поля' % imya)
            toch = None
        kriterii.append({'property': sv, 'name': imya, 'weight': None if w is None else float(w), 'direction': napr,
                         'unit': ed, 'kind': vid, 'scale': shk,
                         'precision': None if toch is None else float(toch)})
    if len(set(k['property'] for k in kriterii)) != len(kriterii):
        oshibki.append('у двух критериев одно свойство — каждое свойство считается один раз')
    if est_vesa and abs(summa - 100) > 1e-6:
        voprosy.insert(0, 'Сумма весов — %s, а не 100. Какой вес поправить? Сам я веса не меняю и не пересчитываю.'
                       % ch_vhod(round(summa, 6)))
    T = M.get('requirements') or []
    trebovaniya = []
    if not isinstance(T, list):
        oshibki.append('requirements — список')
        T = []
    for n, t in enumerate(T, start=1):
        if not isinstance(t, dict):
            oshibki.append('requirements[%d] — не объект' % n)
            continue
        sv, znak = str(t.get('property') or '').strip(), str(t.get('op') or '').strip()
        porog = chislo(t.get('threshold'))
        imya = str(t.get('name') or '').strip() or '%s %s %s %s' % (sv, znak, t.get('threshold'), t.get('unit') or '')
        if sporno(porog):
            oshibki.append('требование «%s»: порог %s' % (imya, sporno(porog)))
            continue
        if not sv or znak not in ZNAKI or porog is None:
            oshibki.append('requirements[%d]: нужны property, op (%s) и threshold' % (n, ' '.join(ZNAKI)))
            continue
        if isinstance(porog, str) and znak not in ('=', '!='):
            oshibki.append('требование «%s»: порог-слово сравнивается только знаком = или !=' % imya)
            continue
        if not str(t.get('unit') or '').strip():
            oshibki.append('требование «%s»: нет unit — единицы порога' % imya)
            continue
        trebovaniya.append({'property': sv, 'op': znak, 'threshold': porog, 'unit': str(t['unit']).strip(),
                            'name': imya})
    pv = str(M.get('variants_file') or '').strip()
    if pv:
        pv = pv if os.path.isabs(pv) or os.path.isfile(pv) else os.path.join(P, pv)
    else:
        pv = next((os.path.join(P, f) for f in ('варианты.csv', 'варианты.json') if os.path.isfile(os.path.join(P, f))),
                  os.path.join(P, 'варианты.csv'))
    if svoya_zapis(pv):
        raise Otkaz(10, 'OWNFILE', 'ТВОЯ РАБОТА: таблица вариантов указана как %s — это запись программы, а не '
                                   'таблица человека; её не трогай. Таблицу вариантов положи в варианты.csv папки '
                                   'сравнения (или другой файл — в variants_file матрицы) и снова `score %s`.'
                    % (_put(pv), ref))
    if not os.path.isfile(pv):
        raise Otkaz(10, 'NOVARIANTS', 'ТВОЯ РАБОТА: таблицы вариантов нет (%s). Заполни её по таблице человека — '
                                      'форма — в навыке (полная — variant-manifest набора).' % _put(pv))
    V, osh = zagruzit_varianty(pv, M)
    oshibki += osh
    if V is not None:
        proverit_varianty(V, kriterii, trebovaniya, voprosy, oshibki)
    if voprosy:
        raise Otkaz(10, 'ASK', 'СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением, без своих добавлений:\n«%s»\n\nЕго ответ '
                               'впиши в матрицу или таблицу вариантов его словами и числами, ничего не подбирай сам. '
                               'Затем снова `score %s`.' % ('\n'.join(voprosy), ref))
    if oshibki:
        raise Otkaz(10, 'INPUT', 'ТВОЯ РАБОТА, человека не спрашивай: исправь вход и снова `score %s`. Что не так:\n\n%s'
                    '\n\nЗначения и веса не придумывай: чего нет у человека — спроси его.'
                    % (ref, '\n'.join('- ' + o for o in oshibki)))
    M2 = {'study_ref': str(M.get('study_ref')).strip(), 'site': str(M.get('site') or '').strip(),
          'topic': str(M.get('topic') or '').strip(), 'normalization': norm}
    return P, M2, kriterii, trebovaniya, V, _put(pv)


def proverit_varianty(V, kriterii, trebovaniya, voprosy, oshibki):
    vstrechen = set()
    for v in V:
        kto = v['variant_id'] or v['mesto']
        if not v['variant_id']:
            oshibki.append('%s: нет variant_id' % v['mesto'])
        elif v['variant_id'] in vstrechen:
            oshibki.append('variant_id «%s» повторяется' % v['variant_id'])
        vstrechen.add(v['variant_id'])
        if v['status'] not in STATUSY:
            oshibki.append('вариант %s: status — %s, а не «%s»' % (kto, ' / '.join(STATUSY), v['status']))
        elif v['status'] != 'оценён' and not v['status_detail']:
            voprosy.append('Вариант %s %s — почему?' % (kto, v['status']))
    nuzhnye = {}
    for k in kriterii:
        nuzhnye[k['property']] = ('критерий', k['name'], k['unit'])
    for t in trebovaniya:
        nuzhnye.setdefault(t['property'], ('требование', t['name'], t['unit']))
    for sv, (chto, imya, ed) in nuzhnye.items():
        edinicy = set(edinica(v['properties'][sv]['uom']) for v in V if sv in v['properties'])
        if not edinicy:
            oshibki.append('%s «%s»: свойства «%s» нет в таблице вариантов' % (chto, imya, sv))
        elif len(edinicy) > 1:
            voprosy.append('Свойство «%s» записано в разных единицах (%s). В какой единице сравниваем? Пересчёт '
                           'сделайте сами или назовите коэффициент с источником.' % (sv, ', '.join(sorted(edinicy))))
        elif ed and edinica(ed) not in edinicy:
            voprosy.append('%s «%s» задан в «%s», а в таблице вариантов — «%s». Какая единица верная?'
                           % (chto.capitalize(), imya, ed, edinicy.pop()))
    for v in V:
        if v['status'] != 'оценён':
            continue
        for sv, pr in v['properties'].items():
            z = chislo(pr.get('value'))
            if sporno(z):
                oshibki.append('вариант %s, «%s»: %s' % (v['variant_id'], sv, sporno(z)))
                z = None
            pr['z'] = z
            if z is None:
                continue
            src = pr.get('source_ref') or v['source_ref']
            osn, pochemu = osnova(src)
            if not osn:
                voprosy.append('Вариант %s, «%s» = %s: откуда это значение — файл и место или ваша оценка с именем? '
                               '(%s)' % (v['variant_id'], sv, pr.get('value'), pochemu))
            pr['source'], pr['basis'] = src, osn
        for k in kriterii:
            pr = v['properties'].get(k['property'])
            z = pr.get('z') if pr else None
            if isinstance(z, str):
                oshibki.append('вариант %s, «%s»: «%s» — не число, а критерий считается числом'
                               % (v['variant_id'], k['property'], z))
            elif isinstance(z, float) and k['scale'] and not k['scale'][0] <= z <= k['scale'][1]:
                oshibki.append('вариант %s, «%s» = %s — вне шкалы %s…%s' % (
                    v['variant_id'], k['property'], ch_vhod(z), ch_vhod(k['scale'][0]), ch_vhod(k['scale'][1])))
            elif isinstance(z, float) and k['kind'] == MERA and z < 0:
                voprosy.append('Вариант %s, «%s» = %s — меньше нуля. Отношение к лучшему так не считается: верно ли '
                               'значение, или это шкала (с какими границами)?' % (v['variant_id'], k['name'], ch_vhod(z)))
        for t in trebovaniya:
            pr = v['properties'].get(t['property'])
            z = pr.get('z') if pr else None
            if isinstance(z, str) and t['op'] not in ('=', '!='):
                oshibki.append('вариант %s, «%s»: «%s» — не число, а требование «%s» сравнивает числа'
                               % (v['variant_id'], t['property'], z, t['name']))


# ---------------------------------------------------------------- расчёт

def _vypolneno(z, op, porog):
    if isinstance(porog, str) or isinstance(z, str):
        a, b = str(z).strip().lower(), str(porog).strip().lower()
        return (a == b) if op == '=' else (a != b)
    return {'<=': z <= porog + EPS, '<': z < porog - EPS, '>=': z >= porog - EPS, '>': z > porog + EPS,
            '=': abs(z - porog) <= EPS, '!=': abs(z - porog) > EPS}[op]


def poschitat(M, kriterii, trebovaniya, V):
    """Весь счёт: допуск, нормировка, итоги, ранг, шум, чувствительность, сетка. Без файлов — для тестов."""
    neocenen, diskv, ne_ustan, nepolnye, rang_v = [], [], [], [], []
    for v in V:
        if v['status'] != 'оценён':
            neocenen.append({'id': v['variant_id'], 'status': v['status'], 'why': v['status_detail']})
            continue
        narush, net = [], []
        for t in trebovaniya:
            pr = v['properties'].get(t['property'])
            z = pr.get('z') if pr else None
            if z is None:
                net.append(t['name'])
            elif not _vypolneno(z, t['op'], t['threshold']):
                narush.append({'name': t['name'], 'value': z, 'unit': t['unit']})
        probely = [k['name'] for k in kriterii
                   if (v['properties'].get(k['property']) or {}).get('z') is None]
        if narush:
            diskv.append({'id': v['variant_id'], 'violated': narush, 'gaps': probely})
        elif net:
            ne_ustan.append({'id': v['variant_id'], 'requirements': net, 'gaps': probely})
        elif probely:
            nepolnye.append({'id': v['variant_id'], 'gaps': probely})
        else:
            rang_v.append(v)
    R = {'neocenen': neocenen, 'diskv': diskv, 'ne_ustan': ne_ustan, 'nepolnye': nepolnye,
         'normalization': M['normalization'], 'criteria': kriterii}
    ids = [v['variant_id'] for v in rang_v]
    R['ids'] = ids
    if M['normalization'] == MINMAX and 0 < len(rang_v) < 4:
        raise Otkaz(10, 'MINMAX', 'СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением:\n«В ранге %d варианта, а нормировка '
                                  '«мин-макс» при меньше чем четырёх вариантах превращает любую разницу в 0 против 1 и '
                                  'может перевернуть ранг. Считаем отношением к лучшему?»\n\nОтвет «да» — поставь в '
                                  'матрице normalization «%s» и снова score.' % (len(rang_v), OTNOSHENIE))
    # нормировка — только по допущенным
    N, deltas, bez_tochnosti = {i: {} for i in ids}, {}, []
    for k in kriterii:
        sv = k['property']
        zn = {v['variant_id']: v['properties'][sv]['z'] for v in rang_v}
        if not zn:
            continue
        luchshee = max(zn.values()) if k['direction'] == BOLSHE else min(zn.values())
        hudshee = min(zn.values()) if k['direction'] == BOLSHE else max(zn.values())
        k['best'] = luchshee
        if k['kind'] == SHKALA:
            a, b = k['scale']
            k['method'] = 's / %s' % ch_vhod(b) if k['direction'] == BOLSHE else '(%s + %s − s) / %s' % (
                ch_vhod(a), ch_vhod(b), ch_vhod(b))
            for i, z in zn.items():
                N[i][sv] = z / b if k['direction'] == BOLSHE else (a + b - z) / b
            p = k['precision'] if k['precision'] is not None else 1.0
            deltas[sv] = p / b
        elif M['normalization'] == MINMAX:
            k['method'] = '(значение − худшее) / (лучшее − худшее)'
            razm = abs(luchshee - hudshee)
            for i, z in zn.items():
                N[i][sv] = 1.0 if razm <= EPS else abs(z - hudshee) / razm
            if k['precision'] is None:
                bez_tochnosti.append(k['name'])
            else:
                deltas[sv] = 0.0 if razm <= EPS else k['precision'] / razm
        else:
            if k['direction'] == BOLSHE:
                k['method'] = 'значение / лучшее'
                if luchshee <= 0:
                    raise Otkaz(10, 'ZERO', 'СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением:\n«По критерию «%s» у всех '
                                            'вариантов ноль — отношение к лучшему не считается. Верны ли значения?»'
                                % k['name'])
                for i, z in zn.items():
                    N[i][sv] = z / luchshee
            else:
                k['method'] = 'лучшее / значение'
                nuli = [i for i, z in zn.items() if z <= 0]
                if nuli:
                    raise Otkaz(10, 'ZERO', 'СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением:\n«По критерию «%s» '
                                            '(меньше лучше) у варианта %s значение 0 — отношение «лучшее / значение» '
                                            'так не считается. Значение верно? Если да — задайте этот критерий '
                                            'шкалой с границами.»' % (k['name'], ', '.join(nuli)))
                for i, z in zn.items():
                    N[i][sv] = luchshee / z
            if k['precision'] is None:
                bez_tochnosti.append(k['name'])
            else:
                deltas[sv] = k['precision'] / abs(luchshee)
    W = {k['property']: k['weight'] for k in kriterii}
    itog = {i: sum(W[sv] * N[i][sv] for sv in W) for i in ids}
    R['N'], R['itog'] = N, itog
    poryadok = sorted(ids, key=lambda i: (-itog[i], ids.index(i)))
    rang, mesto = {}, 0
    for n, i in enumerate(poryadok):
        if n == 0 or itog[poryadok[n - 1]] - itog[i] > EPS:
            mesto = n + 1
        rang[i] = mesto
    R['poryadok'], R['rang'] = poryadok, rang
    R['polosa'] = sum(W[sv] * d for sv, d in deltas.items())
    R['bez_tochnosti'] = bez_tochnosti
    if not ids:
        R['verdikt'], R['pervye'] = 'пусто', []
    elif len(ids) == 1:
        R['verdikt'], R['pervye'] = 'один', ids[:]
    else:
        R['otryv'] = itog[poryadok[0]] - itog[poryadok[1]]
        if R['otryv'] <= EPS:
            R['verdikt'] = 'ничья'
            R['pervye'] = [i for i in poryadok if rang[i] == 1]
        elif R['otryv'] < R['polosa']:
            R['verdikt'] = 'шум'
            R['pervye'] = [i for i in poryadok if itog[poryadok[0]] - itog[i] < R['polosa']]
        else:
            R['verdikt'], R['pervye'] = 'победитель', [poryadok[0]]
    # основа оценок — по клеткам ранга
    bazy = {'документ': 0, 'расчёт': 0, 'суждение': 0}
    for v in rang_v:
        for k in kriterii:
            bazy[v['properties'][k['property']]['basis']] += 1
    R['bazy'] = bazy
    R['vse_suzhdenie'] = bool(ids) and bazy['суждение'] == sum(bazy.values())
    R['chuvstv'] = chuvstvitelnost(kriterii, N, ids) if len(ids) >= 2 and len(kriterii) >= 2 else []
    resh = [c for c in R['chuvstv'] if c['distance'] is not None]
    R['reshayushchiy'] = min(resh, key=lambda c: c['distance']) if resh else None
    R['hrupko'] = bool(R['reshayushchiy']) and R['reshayushchiy']['distance'] <= HRUPKO
    R['setka'] = setka(kriterii, N, ids) if len(ids) >= 2 else None
    return R


def _linii(k, kriterii, N, ids):
    """Итог варианта как функция веса t критерия k: T(t) = t·a + (100 − t)·b; остальные веса — пропорционально."""
    sv = k['property']
    drugie = [c for c in kriterii if c['property'] != sv]
    S = sum(c['weight'] for c in drugie)
    L = {}
    for i in ids:
        a = N[i][sv]
        if S > EPS:
            b = sum(c['weight'] * N[i][c['property']] for c in drugie) / S
        else:  # остальные веса нулевые — делим поровну
            b = sum(N[i][c['property']] for c in drugie) / len(drugie)
        L[i] = (a, b)
    return L


def perelom(La, Lb):
    """Вес t*, при котором итоги двух вариантов равны: t* = 100·(b_B − b_A) / ((a_A − b_A) − (a_B − b_B))."""
    (aA, bA), (aB, bB) = La, Lb
    znam = (aA - bA) - (aB - bB)
    if abs(znam) <= EPS:
        return None
    return 100.0 * (bB - bA) / znam


def _pobediteli(L, t):
    T = {i: t * a + (100 - t) * b for i, (a, b) in L.items()}
    m = max(T.values())
    return frozenset(i for i, x in T.items() if m - x <= 1e-7)


def chuvstvitelnost(kriterii, N, ids):
    out = []
    for k in kriterii:
        L = _linii(k, kriterii, N, ids)
        w = k['weight']
        tochki = set()
        for i, j in itertools.combinations(ids, 2):
            t = perelom(L[i], L[j])
            if t is not None and EPS < t < 100 - EPS:
                tochki.add(round(t, 9))
        tochki = sorted(tochki)
        seychas = _pobediteli(L, w)

        def pervyy_perelom(vverh):
            kray = 100.0 if vverh else 0.0
            dalshe = [p for p in tochki if p > w + EPS] if vverh else [p for p in reversed(tochki) if p < w - EPS]
            granicy = [w] + dalshe + [kray]
            for x, y in zip(granicy, granicy[1:]):
                if abs(x - y) <= EPS:
                    continue
                kto = _pobediteli(L, (x + y) / 2)
                if kto != seychas:
                    return {'t': x, 'kto': sorted(kto, key=ids.index)}
            return None

        vverh, vniz = pervyy_perelom(True), pervyy_perelom(False)
        rezhimy, granicy = [], [0.0] + tochki + [100.0]
        for x, y in zip(granicy, granicy[1:]):
            kto = sorted(_pobediteli(L, (x + y) / 2), key=ids.index)
            if rezhimy and rezhimy[-1]['kto'] == kto:
                rezhimy[-1]['do'] = y
            else:
                rezhimy.append({'ot': x, 'do': y, 'kto': kto})
        rasst = [abs(p['t'] - w) for p in (vverh, vniz) if p]
        out.append({'property': k['property'], 'name': k['name'], 'weight': w, 'up': vverh, 'down': vniz,
                    'regimes': rezhimy, 'distance': min(rasst) if rasst else None,
                    'now': sorted(seychas, key=ids.index)})
    return out


def _shag_setki(m):
    for s in SHAGI_SETKI:
        n = 100 // s
        if math.comb(n + m - 1, m - 1) <= PREDEL_SETKI:
            return s
    return 100


def _kompozicii(n, m):
    """Все разбиения n на m неотрицательных слагаемых."""
    if m == 1:
        yield (n,)
        return
    for x in range(n + 1):
        for ost in _kompozicii(n - x, m - 1):
            yield (x,) + ost


def setka(kriterii, N, ids):
    """Сетка весов по симплексу: кто выигрывает (или делит первое) хоть в одной точке; кто — ни в одной. Текущие веса
    — тоже точка сетки, даже когда не лежат на её шаге: первый при текущих весах не может быть «ни при каких»."""
    m = len(kriterii)
    shag = _shag_setki(m)
    svs = [k['property'] for k in kriterii]
    vektory = {i: [N[i][sv] for sv in svs] for i in ids}
    pobedy = {i: 0 for i in ids}
    vsego = 0
    tochki = [(komp, 1e-9) for komp in _kompozicii(100 // shag, m)]
    tekushchie = tuple(k['weight'] for k in kriterii)
    vne_shaga = any(abs(w / shag - round(w / shag)) > 1e-9 for w in tekushchie)
    if vne_shaga:
        tochki.append((tekushchie, 1e-7))
    for komp, dopusk in tochki:
        vsego += 1
        T = {i: sum(c * x for c, x in zip(komp, vek)) for i, vek in vektory.items()}
        mx = max(T.values())
        for i, x in T.items():
            if mx - x <= dopusk:
                pobedy[i] += 1
    return {'shag': shag, 'tochek': vsego, 'pobedy': pobedy, 'tekushchie_vne_shaga': vne_shaga,
            'nikogda': [i for i in ids if pobedy[i] == 0]}


# ---------------------------------------------------------------- таблица сравнения

class Chisla:
    """Каждое число таблицы проходит здесь и попадает в список чисел расчёта — его сверяет check."""

    def __init__(self):
        self.vse = []

    def __call__(self, x, d=2):
        self.vse.append(round(float(x), 6))
        return ch(x, d)

    def vhod(self, x):
        self.vse.append(round(float(x), 6))
        return ch_vhod(x)


def _imya(V, i):
    v = next(x for x in V if x['variant_id'] == i)
    return '%s (%s)' % (v['name'], i) if v['name'] and v['name'] != i else i


def tablica(M, kriterii, trebovaniya, V, R, f):
    vi = lambda i: _imya(V, i)
    s = ['# Сравнение вариантов: %s (%s)' % (M['topic'] or 'без темы', M['study_ref']), '',
         'Черновик для человека: решает и подписывает он. Таблицу собрала программа, числа — из расчёта.', '',
         'Площадка: %s.' % (M['site'] or 'не указана'),
         'Нормировка: %s; шкала a…b: больше лучше — s / b, меньше лучше — (a + b − s) / b. Лучшее — среди вариантов '
         'в ранге.' % ('отношение к лучшему (больше лучше — значение / лучшее, меньше лучше — лучшее / значение)'
                      if M['normalization'] == OTNOSHENIE else 'мин-макс: (значение − худшее) / (лучшее − худшее)'),
         'Откуда оценки в ранге: %s.' % (', '.join('%s — %s' % (slovo, f(R['bazy'][k], 0)) for k, slovo in (
             ('документ', 'из документов'), ('расчёт', 'расчётом'), ('суждение', 'оценки людей'))
             if R['bazy'][k]) or 'оценок нет')]
    if R['vse_suzhdenie']:
        s.append('Все оценки — оценки людей: сравнение %s, а не на измерениях.' % F_LYUDI)
    s += ['', '## Критерии', '', '| Критерий | Вес, % | Что лучше | Единица | Нормировка | Точность |', '|---|---|---|---|---|---|']
    for k in kriterii:
        s.append('| %s | %s | %s | %s | %s | %s |' % (
            k['name'], f.vhod(k['weight']), k['direction'], k['unit'] + (' (шкала %s…%s)' % (
                f.vhod(k['scale'][0]), f.vhod(k['scale'][1])) if k['scale'] else ''),
            k.get('method', '—'), f.vhod(k['precision']) if k['precision'] is not None else
            ('1 балл' if k['scale'] else 'не указана')))
    if trebovaniya:
        s += ['', '## Обязательные требования', '']
        for t in trebovaniya:
            s.append('- %s: %s %s %s %s' % (t['name'], t['property'], ZNAK_TEKST[t['op']], f.vhod(t['threshold'])
                                             if isinstance(t['threshold'], float) else t['threshold'], t['unit']))
    s += ['', '## Ранг', '']
    if R['ids']:
        s.append('В клетке: значение → нормированное → вклад (нормированное × вес). Итог — сумма вкладов, из 100.')
        s.append('')
        s.append('| Ранг | Вариант | ' + ' | '.join(k['name'] for k in kriterii) + ' | Итог |')
        s.append('|---|---|' + '---|' * len(kriterii) + '---|')
        for i in R['poryadok']:
            v = next(x for x in V if x['variant_id'] == i)
            kl = []
            for k in kriterii:
                z, n = v['properties'][k['property']]['z'], R['N'][i][k['property']]
                kl.append('%s → %s → %s' % (f.vhod(z), f(n, 4), f(n * k['weight'], 2)))
            s.append('| %s | %s | %s | %s |' % (f(R['rang'][i], 0), vi(i), ' | '.join(kl), f(R['itog'][i], 2)))
    else:
        s.append('Ранга нет: ни один вариант не прошёл в него (причины ниже).')
    s += ['', '## Итог расчёта', '']
    vd = R['verdikt']
    if vd == 'победитель':
        p, d = R['poryadok'][0], R['poryadok'][1]
        s.append('Первый по расчёту: %s, итог %s. Второй: %s, итог %s. Отрыв %s больше полосы шума %s.' % (
            vi(p), f(R['itog'][p]), vi(d), f(R['itog'][d]), f(R['otryv']), f(R['polosa'])))
    elif vd == 'шум':
        s.append('%s: варианты %s расходятся меньше полосы шума %s (отрыв первого от второго %s) — это неразличимый '
                 'результат.' % (F_NET_POBEDITELYA.capitalize(), ', '.join(vi(i) for i in R['pervye']),
                                 f(R['polosa']), f(R['otryv'])))
    elif vd == 'ничья':
        s.append('%s: ничья — у %s одинаковый итог %s.' % (F_NET_POBEDITELYA.capitalize(),
                                                          ', '.join(vi(i) for i in R['pervye']),
                                                          f(R['itog'][R['pervye'][0]])))
    elif vd == 'один':
        s.append('В ранге один вариант — %s, сравнивать его не с чем.' % vi(R['ids'][0]))
    if R['bez_tochnosti'] and R['ids']:
        s.append('Точность не указана у критериев: %s — полоса шума %s посчитана без них и может быть шире.'
                 % (', '.join(R['bez_tochnosti']), f(R['polosa'])))
    s += ['', '## Не в ранге', '']
    pusto = True
    for d in R['diskv']:
        pusto = False
        s.append('- %s — дисквалифицирован, не проходит обязательное требование: %s.' % (
            vi(d['id']), '; '.join('%s — у него %s %s' % (n['name'], f.vhod(n['value']) if isinstance(
                n['value'], float) else n['value'], n['unit']) for n in d['violated'])))
    for d in R['ne_ustan']:
        pusto = False
        s.append('- %s — соответствие не установлено: нет значения для требований %s.' % (
            vi(d['id']), ', '.join('«%s»' % t for t in d['requirements'])))
    for d in R['nepolnye']:
        pusto = False
        s.append('- %s — нет значения: %s. Пустое не считаем нулём, поэтому вариант вне ранга.' % (
            vi(d['id']), ', '.join('«%s»' % g for g in d['gaps'])))
    for d in R['neocenen']:
        pusto = False
        s.append('- %s — %s: %s.' % (vi(d['id']), d['status'], d['why']))
    if pusto:
        s.append('Все варианты в ранге.')
    s += ['', '## Чувствительность', '']
    if not R['chuvstv']:
        s.append('Не считается: %s.' % ('в ранге меньше двух вариантов — сравнивать не с чем' if len(R['ids']) < 2
                                       else 'критерий один — менять нечего'))
    else:
        s.append('Вес одного критерия меняется от 0 до 100, остальные делят остаток в прежних пропорциях. Перелом — '
                 'вес, при котором меняется первый.')
        s.append('')
        s.append('| Критерий | Вес сейчас | Сейчас первый | Перелом вниз → первый | Перелом вверх → первый | '
                 'До перелома, п. п. |')
        s.append('|---|---|---|---|---|---|')
        for c in R['chuvstv']:
            pf = lambda p: ('%s → %s' % (f(p['t'], 1), ', '.join(c_ for c_ in p['kto']))) if p else 'нет'
            s.append('| %s | %s | %s | %s | %s | %s |' % (
                c['name'], f.vhod(c['weight']), ', '.join(c['now']), pf(c['down']), pf(c['up']),
                f(c['distance'], 1) if c['distance'] is not None else 'перелома нет'))
        s.append('')
        s.append('Кто первый при каком весе:')
        for c in R['chuvstv']:
            s.append('- %s: %s.' % (c['name'], '; '.join('%s–%s — %s' % (f(r['ot'], 1), f(r['do'], 1),
                                                                         ', '.join(r['kto'])) for r in c['regimes'])))
        s.append('')
        r = R['reshayushchiy']
        if r is None:
            s.append('Первый %s ни при каком весе одного критерия от 0 до 100: решение устойчиво.' % F_USTOYCHIVO)
        else:
            s.append('Решение держится на критерии «%s»: перелом в %s п. п. от текущего веса %s.' % (
                r['name'], f(r['distance'], 1), f.vhod(r['weight'])))
            if R['hrupko']:
                s.append('Решение хрупкое: перелом ближе %s п. п. — веса в этих пределах спорны.' % f.vhod(HRUPKO))
            else:
                s.append('Перелом дальше %s п. п. от текущих весов: в правдоподобных пределах первый не меняется.'
                         % f.vhod(HRUPKO))
    s += ['', '## Ни при каких весах', '']
    st = R['setka']
    if not st:
        s.append('Не считается: в ранге меньше двух вариантов.')
    else:
        s.append('Сетка весов: шаг %s п. п., точек — %s (все сочетания весов с суммой 100%s).' % (
            f(st['shag'], 0), f(st['tochek'], 0), ' и текущие веса' if st.get('tekushchie_vne_shaga') else ''))
        s.append('Доля точек, где вариант первый или делит первое: %s.' % ', '.join(
            '%s — %s %%' % (i, f(100.0 * st['pobedy'][i] / st['tochek'], 1)) for i in R['ids']))
        if st['nikogda']:
            s.append('Не выигрывает ни при каких весах сетки: %s — это не близкая альтернатива, его можно не '
                     'рассматривать дальше.' % ', '.join(vi(i) for i in st['nikogda']))
        else:
            s.append('Каждый вариант ранга первый хотя бы при каких-то весах.')
    s += ['', '## Источники оценок', '']
    for v in V:
        if v['variant_id'] not in R['ids']:
            continue
        for k in kriterii:
            pr = v['properties'][k['property']]
            s.append('- %s, %s: %s (%s)' % (v['variant_id'], k['name'], pr['source'], pr['basis']))
    return '\n'.join(s) + '\n'


# ---------------------------------------------------------------- отпечаток входа

def otpechatok(M, kriterii, trebovaniya, V):
    d = {'m': M, 'k': [{x: k[x] for x in ('property', 'name', 'weight', 'direction', 'unit', 'kind', 'scale',
                                           'precision')} for k in kriterii],
         't': trebovaniya,
         'v': [{'id': v['variant_id'], 'name': v['name'], 'status': v['status'], 'detail': v['status_detail'],
                'p': {sv: [pr.get('z'), pr['uom'], pr.get('source')] for sv, pr in sorted(v['properties'].items())}}
               for v in V], 'ver': VERSIYA}
    return hashlib.sha256(json.dumps(d, ensure_ascii=False, sort_keys=True, default=str).encode('utf-8')).hexdigest()


def _svezhiy_raschet(ref):
    """Вход сейчас и расчёт, сделанный по этому же входу; иначе отказ."""
    P, M, K, T, V, pv = zagruzit(ref)
    pr = os.path.join(P, RASCHET)
    if not os.path.isfile(pr):
        raise Otkaz(10, 'NOSCORE', 'ТВОЯ РАБОТА: расчёта ещё нет — сначала `score %s`.' % ref)
    R = _zapis_programmy(pr, lambda d: all(k in d for k in (
        'fingerprint', 'verdict', 'first', 'ranked', 'order', 'rank', 'totals', 'band', 'disqualified',
        'not_established', 'incomplete', 'not_evaluated', 'sensitivity', 'decisive', 'fragile', 'grid', 'figures',
        'variants', 'criteria', 'names', 'input_texts')), 'ТВОЯ РАБОТА: запись расчёта сравнения %s испорчена — похоже, поверх неё '
        'записан другой файл. Сам её не правь: выполни `score %s` — программа посчитает заново, затем записка по новой '
        'таблице.' % (ref, ref))
    if R.get('fingerprint') != otpechatok(M, K, T, V):
        raise Otkaz(10, 'STALE', 'ТВОЯ РАБОТА: матрица или таблица вариантов изменились после расчёта — сначала '
                                 '`score %s`, потом записка заново.' % ref)
    return P, M, K, T, V, R


# ---------------------------------------------------------------- команды

ZAGOTOVKA = {
    'study_ref': '<номер сравнения>',
    'site': '<площадка или подразделение>',
    'topic': '<что выбираем>',
    'variants_file': 'варианты.csv',
    'normalization': OTNOSHENIE,
    'criteria': [
        {'property': '<свойство из таблицы вариантов>', 'name': '<как называет человек>', 'weight': None,
         'direction': '<больше лучше | меньше лучше>', 'unit': '<единица>', 'kind': MERA, 'precision': None},
        {'property': '<свойство-балл>', 'name': '<как называет человек>', 'weight': None,
         'direction': BOLSHE, 'unit': 'балл', 'kind': SHKALA, 'scale': [1, 5]},
    ],
    'requirements': [
        {'property': '<свойство>', 'op': '<=', 'threshold': None, 'unit': '<единица>',
         'name': '<требование словами человека>'},
    ],
}
ZAGOTOVKA_CSV = ('variant_id;name;status;status_detail;source_ref;<свойство> [<единица>];'
                 'source_ref:<свойство>\n')


def k_new(args):
    if len(args) != 1:
        raise Otkaz(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: `new <номер сравнения>`.')
    P = papka(args[0], sozdat=True)
    sdelano = []
    pm = os.path.join(P, MATRICA)
    if not os.path.exists(pm):
        z = dict(ZAGOTOVKA, study_ref=args[0])
        _zapisat(pm, json.dumps(z, ensure_ascii=False, indent=2) + '\n')
        sdelano.append(_put(pm))
    pv = os.path.join(P, 'варианты.csv')
    if not os.path.exists(pv) and not os.path.exists(os.path.join(P, 'варианты.json')):
        _zapisat(pv, ZAGOTOVKA_CSV)
        sdelano.append(_put(pv))
    return ('ТВОЯ РАБОТА, человека не спрашивай: заполни %s по словам и таблице человека — критерии с весом, '
            'направлением и единицей, обязательные требования; варианты — по одной строке, у каждого значения '
            'источник. Заготовки: %s. Чего у человека нет — спроси его, не подставляй. Затем `score %s`.'
            % (_put(P), ', '.join(sdelano) or 'файлы уже были, их не трогал', args[0]))


def k_score(args):
    if len(args) != 1:
        raise Otkaz(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: `score <номер сравнения>`.')
    ref = args[0]
    P, M, K, T, V, pv = zagruzit(ref)
    R = poschitat(M, K, T, V)
    if R['verdikt'] == 'пусто':
        prichiny = ['%s — %s' % (d['id'], 'дисквалифицирован' if 'violated' in d else 'нет значений: ' + ', '.join(
            d.get('gaps') or d.get('requirements') or [])) for d in R['diskv'] + R['ne_ustan'] + R['nepolnye']]
        prichiny += ['%s — %s' % (d['id'], d['status']) for d in R['neocenen']]
        raise Otkaz(10, 'NORANK', 'СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением:\n«Ни один вариант не попал в ранг:\n%s\n'
                                  'Назовите недостающие значения с источником — без них сравнивать нечего.»\n\n'
                                  'Ответ впиши в таблицу вариантов его словами, затем снова `score %s`.'
                    % ('\n'.join(prichiny), ref))
    f = Chisla()
    tekst = tablica(M, K, T, V, R, f)
    fp = otpechatok(M, K, T, V)
    snyat = ''
    pv_ = os.path.join(P, VYBOR)
    if os.path.isfile(pv_):
        staryy = _zapis_programmy(
            pv_, lambda d: all(isinstance(d.get(k), str) for k in ('fingerprint', 'variant_id', 'name')),
            'СКАЖИ ЧЕЛОВЕКУ дословно:\n«Запись выбора по сравнению %s испорчена — похоже, поверх неё записан другой '
            'файл. Выбор нужно записать заново.»\n\nЗатем: файл %s не правь и не удаляй — переименуй его в '
            'выбор-испорчен.json и снова `score %s`.' % (ref, _put(pv_), ref))
        if staryy.get('fingerprint') != fp:
            staryy['snyat'] = 'расчёт изменился: %s' % _seychas()
            with open(os.path.join(P, ISTORIYA), 'a', encoding='utf-8', newline='\n') as h:
                h.write(json.dumps(staryy, ensure_ascii=False) + '\n')
            os.remove(pv_)
            # проверка Кими 06.12, находка 17: только три метки навыка и без имён файлов в тексте человеку
            snyat = ('СКАЖИ ЧЕЛОВЕКУ дословно:\n«Прежний выбор (%s, вариант %s) относился к другому расчёту и снят; '
                     'он сохранён в истории выборов этого сравнения.»\n\nЗатем — по заданию ниже.\n\n'
                     % (staryy['name'], staryy['variant_id']))
    try:
        os.remove(os.path.join(P, VOPROS))
    except OSError:
        pass
    _zapisat(os.path.join(P, TABLICA), tekst)
    VS.vypustit(VS.tablica_doc(M, R, lambda i: _imya(V, i), tekst, datetime.date.today()),
                'Сравнение-вариантов-%s' % ref, ('html', 'pdf'))
    imena = [v['variant_id'] for v in V] + [v['name'] for v in V if v['name']]
    vhodnye = [M['study_ref'], M['site'], M['topic'], pv] + [k['name'] for k in K] + [k['property'] for k in K] + \
              [k['unit'] for k in K] + [t['name'] for t in T] + [t['unit'] for t in T] + \
              [pr.get('source') or '' for v in V for pr in v['properties'].values()] + \
              [v['status_detail'] for v in V]
    zapis = {'version': VERSIYA, 'fingerprint': fp, 'made_at': _seychas(), 'study_ref': M['study_ref'],
             'verdict': R['verdikt'], 'first': R['pervye'], 'ranked': R['ids'], 'order': R['poryadok'], 'rank': R['rang'],
             'totals': R['itog'], 'band': R['polosa'], 'gap': R.get('otryv'),
             'disqualified': R['diskv'], 'not_established': R['ne_ustan'], 'incomplete': R['nepolnye'],
             'not_evaluated': R['neocenen'], 'bases': R['bazy'], 'all_judgment': R['vse_suzhdenie'],
             'sensitivity': R['chuvstv'], 'decisive': R['reshayushchiy'], 'fragile': R['hrupko'],
             'grid': R['setka'], 'figures': sorted(set(f.vse)),
             'variants': [{'id': v['variant_id'], 'name': v['name']} for v in V],
             'criteria': [{'property': k['property'], 'name': k['name']} for k in K],
             'names': imena, 'input_texts': [x for x in vhodnye if x]}
    _zapisat(os.path.join(P, RASCHET), json.dumps(zapis, ensure_ascii=False, indent=1, default=list) + '\n')
    probely = ['%s — нет «%s»' % (_imya(V, d['id']), '», «'.join(d['gaps'])) for d in R['nepolnye']]
    probely += ['%s — нет значения для требования «%s»' % (_imya(V, d['id']), '», «'.join(d['requirements']))
                for d in R['ne_ustan']]
    if probely:
        return snyat + ('СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением, без своих добавлений:\n«В ранг не попали из-за '
                        'пробелов:\n%s\nПустое я не считаю нулём. Назовёте эти значения с источником (файл и место '
                        'или ваша оценка) — пересчитаю. Или сравниваем без них?»\n\nНазвал значения — впиши их в '
                        'таблицу вариантов его числами и с источником, затем снова `score %s`. Ответил «без них» — '
                        'дальше по заданию ниже.\n\n' % ('\n'.join(probely), ref)) + zadanie_zapiski(ref, P, R, V)
    return snyat + zadanie_zapiski(ref, P, R, V)


def zadanie_zapiski(ref, P, R, V):
    vi = lambda i: _imya(V, i)
    s = ['ТВОЯ РАБОТА, человека не спрашивай. Прочитай таблицу сравнения %s и напиши записку %s — её прочтёт и '
         'подпишет человек. Числа бери только из таблицы, своих не считай. Разделы по порядку:' % (
             _put(os.path.join(P, TABLICA)), _put(os.path.join(P, ZAPISKA))), '']
    vd = R['verdikt']
    if vd == 'победитель':
        s.append('1. Первая строка: «Рекомендация: %s» и одна фраза почему. Рекомендуешь не первого по расчёту — '
                 'напиши в этой строке «%s» и причину.' % (vi(R['pervye'][0]), F_NE_PERVYY))
    elif vd in ('шум', 'ничья'):
        s.append('1. Первая строка: «Рекомендация: %s» — и чем выбирать между %s, если не числом (цена ошибки, '
                 'проверка, которую стоит сделать). Победителя не называй.' % (
                     F_NET_POBEDITELYA, ', '.join(vi(i) for i in R['pervye'])))
    else:
        s.append('1. Первая строка: «Рекомендация: %s — единственный вариант в ранге, сравнивать его не с чем».'
                 % vi(R['ids'][0]))
    s.append('2. «## Обоснование» — почему, по таблице: какие критерии дали отрыв.')
    if R['chuvstv']:
        r = R['reshayushchiy']
        s.append('3. «## Чувствительность» — словами таблицы: %s%s.' % (
            ('на каком критерии держится решение («%s») и при каком весе меняется первый' % r['name']) if r else
            ('первый %s ни при каком весе одного критерия' % F_USTOYCHIVO),
            '; скажи, что решение хрупкое' if R['hrupko'] else ''))
    else:
        s.append('3. «## Чувствительность» — одной строкой: не считается, в ранге меньше двух вариантов.')
    s.append('4. «## Отброшено и почему» — каждый вариант, кроме рекомендованного, с причиной: дисквалифицирован '
             '(какое требование), нет значений (каких), ни разу не первый на сетке весов, или при каких весах он '
             'был бы первым.')
    s.append('5. «## Остаточные риски» — что остаётся у рекомендованного варианта: непроверенное, оценки людей '
             'вместо измерений, близкий перелом. Рисков «нет» не бывает.')
    if R['vse_suzhdenie']:
        s.append('Все оценки — оценки людей: напиши в записке, что сравнение «%s».' % F_LYUDI)
    s += ['', 'Затем `check %s`; ответ не 0 — исправь записку по отказу, не больше трёх раз, дальше — ответ '
              'человеку как есть.' % ref]
    return '\n'.join(s)


# ---------------------------------------------------------------- проверка записки

RX_DATA = re.compile(r'\b\d{1,2}\.\d{1,2}\.\d{2,4}\b|\b\d{4}-\d{2}-\d{2}(?:T[\d:+-]+)?\b|\b\d{1,2}:\d{2}\b')
RX_CHISLO = re.compile(r'(?<![\w.,])-?\d+(?:[   ]\d{3}(?!\d))*(?:[.,]\d+)?')


def _chisla_teksta(t):
    """Числа текста: (значение, знаков после запятой, как написано)."""
    t = RX_DATA.sub(' ', t)
    t = re.sub(r'(?m)^\s*(?:#+\s*)?\d+[.)]\s', ' ', t)
    out = []
    for m in RX_CHISLO.finditer(t):
        nach = m.start()
        if nach >= 1 and t[nach - 1] == '-' and nach >= 2 and t[nach - 2].isalnum():
            continue  # часть кода: СР-2026
        s = m.group(0).lstrip('-')
        chasti = [s] if not re.search(r'[   ]', s) else [s] + re.split(r'[   ]', s)
        out.append([(float(re.sub(r'[   ]', '', c).replace(',', '.')),
                     len(c.split(',')[-1]) if ',' in c else (len(c.split('.')[-1]) if '.' in c else 0), c)
                    for c in chasti])
    return out


def _est(x, d, dopustimye):
    tol = 0.5 * 10 ** (-d) + 1e-9
    return any(abs(abs(x) - abs(y)) <= tol for y in dopustimye)


def _upominaet(tekst, v):
    """Назван ли вариант: код — с учётом регистра (код «А» — не союз «а»), имя — без учёта."""
    for s, flagi in ((v['id'], 0), (v['name'], re.I)):
        if s and re.search(r'(?<![\w-])%s(?![\w-])' % re.escape(s), tekst, flags=flagi):
            return True
    return False


def _razdely(tekst):
    out, tek = {}, None
    for s in tekst.splitlines():
        if s.startswith('#'):
            z = s.lstrip('#').strip().lower()
            tek = next((k for k, slovo in (('obosn', 'обоснован'), ('chuv', 'чувствительн'), ('otbr', 'отброшен'),
                                           ('risk', 'риск')) if slovo in z), None)
            if tek:
                out[tek] = []
            continue
        if tek:
            out[tek].append(s)
    return {k: '\n'.join(v).strip() for k, v in out.items()}


def proverit_zapisku(tekst, R):
    """Список отказов записки; пусто — записка готова к показу."""
    oshibki = []
    V = R['variants']
    vi = {v['id']: v for v in V}
    stroki = [s for s in tekst.splitlines() if s.strip() and not s.lstrip().startswith('#')]
    pervaya = stroki[0].strip().strip('*_ ').replace('**', '') if stroki else ''
    if not pervaya.lower().startswith('рекомендация:'):
        oshibki.append('первая строка записки (после заголовка) — «Рекомендация: …», а сейчас «%s»' % pervaya[:80])
    else:
        nazvany = [i for i in vi if _upominaet(pervaya, vi[i])]
        plohie = [i for i in nazvany if i not in R['ranked']]
        if plohie:
            oshibki.append('в рекомендации вариант вне ранга: %s — дисквалифицированный, неполный или не оценённый '
                           'вариант рекомендовать нельзя' % ', '.join(plohie))
        vd = R['verdict']
        if vd in ('шум', 'ничья') and F_NET_POBEDITELYA not in pervaya.lower():
            oshibki.append('по расчёту победителя нет (%s) — в строке рекомендации нужно «%s»'
                           % ('в пределах шума' if vd == 'шум' else 'ничья', F_NET_POBEDITELYA))
        if vd in ('победитель', 'один'):
            pobeditel = R['first'][0]
            if pobeditel not in nazvany:
                if not nazvany:
                    oshibki.append('в строке рекомендации не назван вариант (код или имя)')
                elif F_NE_PERVYY not in pervaya.lower():
                    oshibki.append('рекомендован не первый по расчёту (первый — %s): в этой строке нужно «%s» и '
                                   'причина' % (pobeditel, F_NE_PERVYY))
    razd = _razdely(tekst)
    for k, imya in (('obosn', '## Обоснование'), ('chuv', '## Чувствительность'), ('otbr', '## Отброшено и почему'),
                    ('risk', '## Остаточные риски')):
        if not razd.get(k):
            oshibki.append('нет раздела «%s» или он пустой' % imya)
    chuv = razd.get('chuv', '')
    if chuv and R['sensitivity']:
        r = R['decisive']
        if r and not (r['name'].lower() in chuv.lower() or r['property'].lower() in chuv.lower()):
            oshibki.append('в «Чувствительности» не назван критерий, на котором держится решение: «%s»' % r['name'])
        if not r and F_USTOYCHIVO not in chuv.lower():
            oshibki.append('в «Чувствительности» нужно сказать, что первый %s ни при каком весе' % F_USTOYCHIVO)
        if R['fragile'] and F_HRUPKO not in chuv.lower():
            oshibki.append('перелом ближе %s п. п. — в «Чувствительности» нужно сказать, что решение хрупкое'
                           % ch_vhod(HRUPKO))
    otbr = razd.get('otbr', '')
    if otbr is not None and razd.get('otbr'):
        rek = [i for i in vi if _upominaet(pervaya, vi[i])] if pervaya else []
        for i in vi:
            if i in rek and i in R['ranked']:
                continue
            if not _upominaet(otbr, vi[i]):
                oshibki.append('в «Отброшено и почему» не назван вариант %s и его причина' % i)
    risk = razd.get('risk', '')
    if risk and re.match(r'^[\s*_-]*(нет|рисков нет|не выявлено|отсутствуют)\b', risk.lower()):
        oshibki.append('«Остаточные риски»: рисков «нет» не бывает — назови, что остаётся у рекомендованного '
                       'варианта')
    if R['all_judgment'] and F_LYUDI not in tekst.lower():
        oshibki.append('все оценки — оценки людей: в записке нужно «%s»' % F_LYUDI)
    dopustimye = list(R['figures'])
    for x in R['input_texts'] + R['names']:
        for gr in _chisla_teksta(x):
            dopustimye += [c[0] for c in gr]
    chuzhie = []
    for gr in _chisla_teksta(tekst):
        x, d, kak = gr[0]
        if _est(x, d, dopustimye):
            continue
        if len(gr) > 1 and all(_est(c[0], c[1], dopustimye) for c in gr[1:]):
            continue
        chuzhie.append(kak)
    if chuzhie:
        oshibki.append('числа не из расчёта: %s — бери числа только из таблицы сравнения' % ', '.join(
            '«%s»' % c for c in sorted(set(chuzhie), key=chuzhie.index)))
    return oshibki


def k_check(args):
    if len(args) != 1:
        raise Otkaz(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: `check <номер сравнения>`.')
    ref = args[0]
    P, M, K, T, V, R = _svezhiy_raschet(ref)
    pz = os.path.join(P, ZAPISKA)
    try:
        with open(pz, encoding='utf-8-sig') as f:
            tekst = f.read()
    except OSError:
        raise Otkaz(10, 'NOMEMO', 'ТВОЯ РАБОТА: записки %s нет — напиши её по заданию команды score, затем `check %s`.'
                    % (_put(pz), ref))
    oshibki = proverit_zapisku(tekst, R)
    if oshibki:
        raise Otkaz(10, 'MEMO', 'ТВОЯ РАБОТА: записка не готова — исправь и снова `check %s`:\n\n%s'
                    % (ref, '\n'.join('- ' + o for o in oshibki)))
    # проверка Кими 06.12, находка 11: путей в тексте человеку нет — папку называем словами, пути — только модели
    R2 = poschitat(M, K, T, V)
    imya = lambda i: _imya(V, i)  # noqa: E731
    segodnya = datetime.date.today()
    vyp_z = VS.vypustit(VS.zapiska_doc(M, R2, imya, tekst, segodnya), 'Записка-%s' % ref, ('html', 'pdf', 'docx'))
    with open(os.path.join(P, TABLICA), encoding='utf-8') as f:
        vyp_t = VS.vypustit(VS.tablica_doc(M, R2, imya, f.read(), segodnya), 'Сравнение-вариантов-%s' % ref,
                            ('html', 'pdf'))
    return ('СКАЖИ ЧЕЛОВЕКУ дословно:\n«Записка готова как черновик; она и таблица сравнения с расчётом — в папке '
            '«Документы», раздел «Сравнения»: записка — %s, таблица — %s.%s Решаете и подписываете вы; я только '
            'сравнил.»\n\nДля тебя, не для человека: записка — %s, таблица — %s. Затем `choose %s` — программа '
            'задаст вопрос о выборе.' % (vyp_z[0], vyp_t[0], (' %s.' % (vyp_z[1] or vyp_t[1])) if vyp_z[1] or vyp_t[1] else '',
                                    _put(pz), _put(os.path.join(P, TABLICA)), ref))


# ---------------------------------------------------------------- выбор человека

RX_VVOD = re.compile(r'^@([A-Za-z][A-Za-z0-9_-]{0,39})$')


def _vvod(value):
    """«@ключ» — текст файла .backlog/vvod/<ключ>.txt рабочей папки: слова человека не идут через оболочку."""
    m = RX_VVOD.match(value or '')
    if not m:
        return value
    p = os.path.join('.backlog', 'vvod', m.group(1) + '.txt')
    try:
        with open(p, 'rb') as f:
            b = f.read()
    except OSError:
        raise Otkaz(10, 'VVOD', 'ТВОЯ РАБОТА: нет файла %s — запиши в него слова человека как есть своим инструментом '
                                'записи файла и повтори команду.' % _put(p))
    try:
        t = b.decode('utf-16') if b[:2] in (b'\xff\xfe', b'\xfe\xff') else b.decode('utf-8-sig')
    except UnicodeDecodeError:
        raise Otkaz(10, 'VVOD', 'ТВОЯ РАБОТА: файл %s не в UTF-8 — запиши его заново инструментом записи файла.'
                    % _put(p))
    return t.replace('\r\n', '\n').strip()


def _kv(args):
    out = {}
    for a in args:
        if '=' not in a:
            raise Otkaz(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: «%s» — нужно ключ=значение: variant=<код> text=@slova '
                                     'name=@kto.' % a)
        k, v = a.split('=', 1)
        v = v.strip()
        out[k.strip()] = _vvod(v) if RX_VVOD.match(v) else v.strip('"«»').strip()
    return out


# ---------------------------------------------------------------- согласие и имя (одно правило набора)

DA_SLOVA = ('да', 'согласен', 'согласна', 'подтверждаю', 'утверждаю')
NET_RX = re.compile(r'^(?:нет|пока\s+нет|позже|отказ\w*)(?:[^а-яё]|$)|^не\s+(?:выбира|годит|соглас|бер|будем|'
                    r'надо|нужн)', re.I)
OTRICANIE_RX = re.compile(r'(?:^|[^а-яё])(?:не|нет|ни)(?:[^а-яё]|$)|отказ|против')
NE_IMYA = DOLZHNOSTI + ('закупщик', 'снабженец', 'мастер', 'бригадир', 'оператор', 'наладчик', 'кладовщик',
                        'бухгалтер', 'экономист', 'продолжай', 'давай', 'да', 'нет', 'ок', 'окей', 'не', 'скажу',
                        'знаю', 'отк')
SLOVO_IMENI = r'[А-ЯЁA-Z][а-яёa-z]+(?:-[А-ЯЁA-Z][а-яёa-z]+)?'
INICIAL = r'[А-ЯЁA-Z]\.'


def _norm(s):
    return re.sub(r'\s+', ' ', str(s or '').lower().replace('ё', 'е')).strip()


def soglasie(t):
    """'да' — голое «да» или прямой синоним, знаки препинания можно; 'нет' — отказ словами; None — всё остальное:
    не согласие, вопрос повторяется («да, но …», «наверное да», «продолжай», «да?»)."""
    s = re.sub(r'[\s.!,;:…]+', ' ', _norm(t)).strip()
    if s in DA_SLOVA:
        return 'да'
    if NET_RX.search(s):
        return 'нет'
    return None


def imya_cheloveka(t):
    """Фамилия и имя (или фамилия с инициалами), после запятой можно должность. Должность, слово согласия,
    местоимение, отказ назваться — не имя."""
    golova = str(t or '').split(',')[0].strip()
    slova = re.sub(r'\.\s*(?=[А-ЯЁA-Z]\.)', '. ', golova).split()
    if not 2 <= len(slova) <= 3 or not re.fullmatch(SLOVO_IMENI, slova[0]):
        return False
    if any(_norm(x).strip('.') in NE_IMYA for x in slova):
        return False
    return all(re.fullmatch(SLOVO_IMENI, x) or re.fullmatch(INICIAL, x) for x in slova[1:])


def k_choose(args):
    if not args:
        raise Otkaz(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: `choose <номер сравнения>` — вопрос; запись — `choose <номер> '
                                 'variant=<код> text=@slova name=@kto`.')
    ref = args[0]
    P, M, K, T, V, R = _svezhiy_raschet(ref)
    fp = R['fingerprint']
    vsego = {v['variant_id']: v for v in V}
    if len(args) == 1:
        s = ['Ранг по расчёту (итог из 100):']
        for i in R['order']:
            s.append('%s. %s — %s' % (R['rank'][i], _imya(V, i), ch(R['totals'][i])))
        vne = [d['id'] for d in R['disqualified'] + R['not_established'] + R['incomplete'] + R['not_evaluated']]
        if vne:
            s.append('Вне ранга: %s — причины в таблице.' % ', '.join(_imya(V, i) for i in vne))
        if R['verdict'] in ('шум', 'ничья'):
            s.append('%s.' % F_NET_POBEDITELYA.capitalize())
        s.append('Таблица целиком — в папке сравнения %s.' % ref)
        s.append('Какой вариант выбираете? Назовите вариант и себя — фамилию и имя: запишу выбор под ним.')
        _zapisat(os.path.join(P, VOPROS), json.dumps({'fingerprint': fp, 'asked_at': _seychas()},
                                                     ensure_ascii=False) + '\n')
        return ('СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением, без своих добавлений:\n«%s»\n\nЕго слова целиком запиши как '
                'есть, своим инструментом записи файла, в .backlog/vvod/slova.txt, имя, как он назвался, — в '
                '.backlog/vvod/kto.txt и выполни `choose %s variant=<код варианта> text=@slova name=@kto`. Имя не бери '
                'из учётной записи и не подставляй должность. «Да», «давай», «продолжай» — не выбор: спроси снова.'
                % ('\n'.join(s), ref))
    kv = _kv(args[1:])
    pq = os.path.join(P, VOPROS)
    Q = _zapis_programmy(pq, lambda d: isinstance(d.get('fingerprint'), str),
                         'ТВОЯ РАБОТА: запись вопроса о выборе по сравнению %s испорчена — похоже, поверх неё записан '
                         'другой файл. Сам её не правь: выполни `choose %s` и задай человеку вопрос заново.'
                         % (ref, ref)) if os.path.isfile(pq) else {}
    if Q.get('fingerprint') != fp:
        raise Otkaz(10, 'NOTSHOWN', 'ТВОЯ РАБОТА: выбор записывается только после вопроса с рангом по этому расчёту. '
                                    'Выполни `choose %s` и задай человеку его вопрос.' % ref)
    var, imya, slova = kv.get('variant', ''), kv.get('name', ''), kv.get('text', '')
    if var not in vsego:
        raise Otkaz(10, 'VARIANT', 'ТВОЯ РАБОТА: варианта «%s» нет; коды: %s.' % (var, ', '.join(vsego)))
    if var not in R['ranked']:
        prich = next((d for d in R['disqualified'] if d['id'] == var), None)
        raise Otkaz(10, 'OUTOFRANK', 'СКАЖИ ЧЕЛОВЕКУ дословно:\n«Вариант %s вне ранга: %s. Записать его выбранным '
                                     'нельзя — сначала измените матрицу или дополните значения, и я пересчитаю.»\n\n'
                                     'Больше ничего не делай.' % (_imya(V, var), (
                                         'не выполняет требование ' + ', '.join('«%s»' % n['name'] for n in
                                                                               prich['violated'])) if prich else
                                     'у него нет значений или он не оценён'))
    if not slova or not _upominaet(slova, {'id': var, 'name': vsego[var]['name']}):
        raise Otkaz(10, 'NOCHOICE', 'ТВОЯ РАБОТА: в словах человека («%s») вариант %s не назван — это не выбор. '
                                    'Спроси снова, какой вариант он выбирает.' % (slova, var))
    if OTRICANIE_RX.search(_norm(slova)):
        raise Otkaz(10, 'NOCHOICE', 'ТВОЯ РАБОТА: в словах человека («%s») отказ или оговорка — это не выбор %s. '
                                    'Спроси снова, какой вариант он выбирает.' % (slova, var))
    komanda = 'choose %s variant=%s text=@slova name=@kto' % (ref, var)
    if not imya_cheloveka(imya):
        raise Otkaz(10, 'NONAME', 'СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением:\n«Как вас записать под этим выбором — '
                                  'фамилия и имя?»\n\nЕго ответ запиши как есть, своим инструментом записи файла, в '
                                  '.backlog/vvod/kto.txt и выполни `%s`. Должность — не имя; имя из учётной записи не '
                                  'бери.' % komanda)
    mesto = ('первый по расчёту' if var in R['first'] and R['verdict'] == 'победитель' else
             'место по расчёту — %s' % R['rank'][var])
    vopros = 'Записываю выбор: %s — %s; выбор — %s. Записать? Ответьте «да» или «нет».' % (_imya(V, var), mesto, imya)
    klyuch = hashlib.sha256(json.dumps([fp, var, imya, slova], ensure_ascii=False).encode('utf-8')).hexdigest()[:16]
    dalshe = ('Его ответ запиши как есть, своим инструментом записи файла, в .backlog/vvod/otvet.txt и выполни `%s '
              'otvet=@otvet`.' % komanda)
    if 'otvet' not in kv or Q.get('podtverdit') != klyuch:
        Q['podtverdit'] = klyuch
        _zapisat(pq, json.dumps(Q, ensure_ascii=False) + '\n')
        return 'СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением:\n«%s»\n\n%s' % (vopros, dalshe)
    s = soglasie(kv['otvet'])
    if s == 'нет':
        Q.pop('podtverdit', None)
        _zapisat(pq, json.dumps(Q, ensure_ascii=False) + '\n')
        raise Otkaz(10, 'DECLINED', 'СКАЖИ ЧЕЛОВЕКУ дословно:\n«Выбор не записан. Скажите, какой вариант выбираете, — '
                                    'запишу.»\n\nБольше ничего не делай.')
    if s != 'да':
        raise Otkaz(10, 'NOCHOICE', 'СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением:\n«Записываю только «да» или «нет». '
                                    '%s»\n\n%s' % (vopros, dalshe))
    zapis = {'study_ref': ref, 'variant_id': var, 'name': imya, 'words': slova, 'at': _seychas(),
             'fingerprint': fp, 'rank_by_computation': R['rank'][var], 'verdict': R['verdict'],
             'first_by_computation': R['first']}
    _zapisat(os.path.join(P, VYBOR), json.dumps(zapis, ensure_ascii=False, indent=1) + '\n')
    with open(os.path.join(P, ISTORIYA), 'a', encoding='utf-8', newline='\n') as h:
        h.write(json.dumps(zapis, ensure_ascii=False) + '\n')
    os.remove(pq)
    return ('СКАЖИ ЧЕЛОВЕКУ дословно:\n«Записал: выбран %s — %s; выбор — %s, %s.»\n\nБольше ничего не делай.'
            % (_imya(V, var), mesto, imya, _kogda(zapis['at'])))


def _kogda(ts):
    """2026-12-07T16:33:… → «07.12.2026 16:33» для человека."""
    d, _, t = str(ts or '').partition('T')
    try:
        return ('%s %s' % (datetime.date.fromisoformat(d).strftime('%d.%m.%Y'), t[:5])).strip()
    except ValueError:
        return str(ts or '')


KOMANDY = {'new': k_new, 'score': k_score, 'check': k_check, 'choose': k_choose}


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    if not argv or argv[0] not in KOMANDY:
        print(__doc__)
        print('TS 11 USAGE —')
        return 11
    try:
        return _otvet(0, 'OK', KOMANDY[argv[0]](argv[1:]))
    except Otkaz as o:
        return _otvet(o.kod, o.slovo, o.tekst)
    except Exception as e:  # сбой — строкой, а не трассой в чат
        return _otvet(14, 'FAILURE', 'СКАЖИ ЧЕЛОВЕКУ дословно:\n«Сравнение остановилось на сбое программы (%s: %s).»\n\nБольше ничего не делай.' % (type(e).__name__, e))


if __name__ == '__main__':
    sys.exit(main())
