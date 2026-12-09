# -*- coding: utf-8 -*-
"""Вклады модулей набора в ход гипотез: данные модулей, которые программа читает сама, когда они есть.

Модуль набора — папка modules/<модуль>/ пакета (её код зовёт run.py). Рядом с собой он кладёт vklad.json — какие
его файлы идут в ход гипотез (пути — шаблоны от корня базы знаний):
    {"сигналы": [{"файлы": "_Моды/<модуль>/…/*.md", "раздел": "11", "что": "<о чём — для модели>",
                  "дата_и_адрес": true, "срок_дней": 30, "срок_из": ["<файл от корня базы>", "<ключ>"]}],
     "эффект": {"файлы": "_Моды/<модуль>/…/эффект-Г{N}-*.md", "назвать": ["<что назвать в основании>", …],
                "слова": ["<основа слова — по одной на «назвать»>", …], "навык": "<кто считает эффект>",
                "правило": "<ещё одно правило фразы — для модели>"},
     "интент": [{"файлы": "_Моды/<модуль>/…/*.md", "что": "<о чём>"}]}
- сигналы: файлы — источник улик контура по разделу «раздел» (11 — рынок: контур «внешний»); «дата_и_адрес» —
  строка с цитатой несёт адрес страницы и дату чтения; дата старше срока — значение устарело (срок — ключ файла
  «срок_из», нет его — «срок_дней»);
- эффект: файл с расчётом эффекта гипотезы Г<N> (берётся самый свежий по имени) — проверка гипотезы называет его
  одной фразой в основании вердикта, числа — только из файла; файла нет — проверка идёт как обычно;
- интент: документ модуля, названный в словах человека («собери интент по решению <файл>»), — источник интента,
  его числа в интенте разрешены.
Ядро модулей по имени не знает: что читать — пишет модуль (в наборе — сборка набора). Файлов нет — ход идёт как
обычно. vklad.json не разобрался — модуль пропускается; целость файлов modules/ сверяет integrity по отпечаткам.
"""
import datetime
import glob
import json
import os
import re

from kblib import base

ZDES = os.path.dirname(os.path.abspath(__file__))
KOREN = os.path.dirname(os.path.dirname(os.path.dirname(ZDES)))  # hyplib → tools → backlog → пакет
MODULI = os.path.join(KOREN, 'modules')
FAYL = 'vklad.json'
RX_DATA = re.compile(r'(?<![\d.-])(?:(20\d\d)-(\d\d)-(\d\d)|(\d\d)\.(\d\d)\.(20\d\d))(?![\d-])')
RX_ADRES = re.compile(r'https?://\S+|www\.\S+|(?<![\w@.])[\w-]+(?:\.[\w-]+)*\.(?:ru|рф|su|com|org|net|io|info)\b',
                      re.I)


def vse(moduli=None):
    """[(модуль, вклад)] стоящих модулей с vklad.json, по имени модуля."""
    papka = moduli or MODULI
    out = []
    try:
        imena = sorted(os.listdir(papka))
    except OSError:
        return out
    for m in imena:
        p = os.path.join(papka, m, FAYL)
        if not os.path.isfile(p):
            continue
        try:
            with open(p, encoding='utf-8') as f:
                d = json.load(f)
        except (OSError, ValueError):
            continue
        if isinstance(d, dict):
            out.append((m, d))
    return out


def _spisok(d, k):
    v = d.get(k)
    return [x for x in (v if isinstance(v, list) else [v]) if isinstance(x, dict) and x.get('файлы')]


def _fayly(rab, shablon):
    """{путь от корня базы: полный путь} по шаблону от корня базы."""
    koren = base.root(rab)
    out = {}
    for p in sorted(glob.glob(os.path.join(koren, *shablon.split('/')))):
        if os.path.isfile(p):
            out[base.nfc(base.rel(koren, p))] = p
    return out


def _srok(rab, v):
    s = v.get('срок_из')
    if isinstance(s, list) and len(s) == 2:
        try:
            with open(os.path.join(base.root(rab), *s[0].split('/')), encoding='utf-8') as f:
                d = json.load(f)
            if isinstance(d.get(s[1]), int) and d[s[1]] > 0:
                return d[s[1]]
        except (OSError, ValueError, AttributeError):
            pass
    return v.get('срок_дней') if isinstance(v.get('срок_дней'), int) else None


def istochniki(rab, moduli=None):
    """Файлы модулей — источники улик сигналов: {путь от корня базы: {путь, раздел, что, модуль, проверка, срок}}."""
    out = {}
    for m, d in vse(moduli):
        for v in _spisok(d, 'сигналы'):
            razdel = str(v.get('раздел') or '')
            if razdel not in base.FOLDERS:
                continue
            for rel, p in _fayly(rab, v['файлы']).items():
                out[rel] = {'put': p, 'razdel': razdel, 'chto': v.get('что') or '', 'modul': m,
                            'data_i_adres': bool(v.get('дата_и_адрес')), 'srok': _srok(rab, v)}
    return out


def _data(m):
    g = m.groups()
    try:
        return datetime.date(int(g[0]), int(g[1]), int(g[2])) if g[0] else datetime.date(int(g[5]), int(g[4]),
                                                                                         int(g[3]))
    except ValueError:
        return None


def stroka(tekst, tsitata):
    """Строка файла, в которой стоит цитата (цитата через строки — весь текст). Цитату сверила улика; здесь — только
    где она: в строке таблицы за числом цитаты может идти ячейка с числом, и границу числа сверка не признаёт."""
    stroki = (tekst or '').split('\n')
    n = base.norm(tsitata)
    for s in [s for s in stroki if base.quote_ok(tsitata, s)] or [s for s in stroki if n and n in base.norm(s)]:
        return s
    return tekst or ''


def proverit_stroku(ist, tekst, tsitata, segodnya=None):
    """(ошибка или '', дата устаревшего значения или '') для улики из файла модуля."""
    if not ist.get('data_i_adres'):
        return '', ''
    s = stroka(tekst, tsitata)
    daty = [d for d in (_data(m) for m in RX_DATA.finditer(s)) if d]
    if not daty or not RX_ADRES.search(RX_DATA.sub(' ', s)):
        return 'в строке нет адреса страницы и даты чтения — такое значение в сигнал не берётся', ''
    data = max(daty)
    srok = ist.get('srok')
    if srok and ((segodnya or datetime.date.today()) - data).days > srok:
        return '', data.isoformat()
    return '', ''


def effekt(rab, n, moduli=None):
    """Самый свежий файл эффекта гипотезы Г<n>: {файл (от корня базы), путь, назвать, слова, навык} или None."""
    for m, d in vse(moduli):
        for v in _spisok(d, 'эффект'):
            if '{N}' not in v['файлы']:
                continue
            fayly = _fayly(rab, v['файлы'].replace('{N}', str(n)))
            if fayly:
                rel = sorted(fayly)[-1]
                nazvat = [x for x in v.get('назвать') or [] if isinstance(x, str)]
                slova = [x for x in v.get('слова') or [] if isinstance(x, str)]
                return {'file': rel, 'put': fayly[rel], 'nazvat': nazvat,
                        'slova': slova if len(slova) == len(nazvat) else [], 'navyk': v.get('навык') or '',
                        'pravilo': v.get('правило') if isinstance(v.get('правило'), str) else ''}
    return None


def navyk_effekta(moduli=None):
    """Навык модуля, который считает эффект гипотезы в деньгах, или ''."""
    for m, d in vse(moduli):
        for v in _spisok(d, 'эффект'):
            if v.get('навык'):
                return v['навык']
    return ''


def dokument_intenta(rab, tekst, moduli=None):
    """Документ модуля, названный в словах человека (путь от рабочей папки, от корня базы или имя файла):
    {файл (от корня базы), путь, что} или None."""
    t = base.nfc(tekst or '').replace('\\', '/')
    for m, d in vse(moduli):
        for v in _spisok(d, 'интент'):
            fayly = _fayly(rab, v['файлы'])
            for rel, p in sorted(fayly.items(), key=lambda x: -len(x[0])):
                imya = os.path.basename(rel)
                odno = sum(1 for x in fayly if os.path.basename(x) == imya) == 1
                if rel in t or (odno and re.search(r'(?<![\w.-])%s(?![\w.-])' % re.escape(imya), t)):
                    return {'file': rel, 'put': p, 'chto': v.get('что') or ''}
    return None
