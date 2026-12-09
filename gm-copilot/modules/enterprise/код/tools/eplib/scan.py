# -*- coding: utf-8 -*-
"""Онбординг от документов: значения профиля, выведенные из файлов человека, — предложениями «выведено из файла —
подтвердите». В профиль предложение попадает только после «да» человека, по одному.

Что выводится и из чего:
- смены — из колонки смены выгрузки выпуска (начала смен, ЧЧ:ММ);
- пояс часов системы — из отметок времени с поясом («2026-12-01T10:15:00+05:00»), если у всех один пояс;
- что такая система есть — по шапке выгрузки (выпуск и простои, ремонты, номенклатура и заказы, датчики); имя
  системы не выводится: его называет человек;
- место ревизии чертежа — колонка «Ревизия» в выгрузке техпроцесса;
- основа оценки брака — колонка себестоимости в справочнике номенклатуры, если она одна;
- слово предприятия (участок, партия, оборудование, рабочий центр) — если оно стоит в шапке двух файлов и больше;
- настройки, которые модули вели до общего профиля (отчёт цеха, поломка, продажи), — тоже предложениями.
Начало суток и правило ночной смены из выгрузок не выводятся никогда: только прямым ответом. Перенос из настроек
модуля — тоже предложение: там их когда-то назвал человек.
"""
import datetime
import os
import re
from collections import OrderedDict

from eplib import razbor as Z
from eplib.common import BY_OFFSET, data_dir, hm_minutes, mod_dir, norm_hm, read_json, show, valid_hm, write_json
from eplib.model import NIGHT_TEXT, RATES, SCRAP, SYSTEMS, VOCAB, site_name

EXT = ('.csv', '.txt', '.tsv')


def norm(h):
    t = (h or '').strip().lower().replace('ё', 'е')
    t = re.sub(r'[^\w%]+', ' ', t)
    return re.sub(r'\s+', ' ', t).strip()


def read_rows(p, limit=400):
    """Строки CSV по общему разбору набора (razbor.py): кодировка UTF-8 или Windows-1251, разделитель «;», «,» или
    табуляция. Не таблица (одна колонка) или не читается — None."""
    try:
        t = Z.chitat_csv(p)
    except Z.Otkaz:
        return None
    if not t.stroki or len(t.stroki[0]) < 2:
        return None
    return t.stroki[:limit]


# вид выгрузки по шапке: (вид, слова — все должны быть, хотя бы одно из, категория системы, что это словами)
KINDS = [
    ('output', ['shift|смена', 'good|годные|годных|выпуск'], 'mes', 'выпуск по сменам'),
    ('downtime', ['start|начало|начало простоя', 'end|окончание|конец|конец простоя',
                  'asset|инв номер|оборудование'], 'mes', 'простои оборудования'),
    ('maintenance', ['заявка|номер заявки|maintenance wo', 'открыта|opened'], 'cmms', 'заявки на ремонт'),
    ('sensors', ['время|time', 'вибрац|температур|давлен'], 'historian', 'показания датчиков'),
    ('routings', ['операция|op seq', 'рабочий центр|work center|штучное мин'], 'erp', 'техпроцесс'),
    ('items', ['код|code', 'наименование', 'ед изм|единица|uom'], 'erp', 'номенклатура'),
    ('work_orders', ['номер|work order', 'номенклатура', 'количество', 'статус'], 'erp', 'заказы на производство'),
    ('plan', ['дата', 'номенклатура', 'количество', 'плановых часов|участок'], 'erp', 'план смены'),
    ('sales_orders', ['покупатель', 'номенклатура|количество'], 'erp', 'заказы покупателей'),
    ('ncrs', ['номер', 'заказчик|customer', 'партия|статус'], None, 'акты о несоответствии'),
    ('assets', ['инв номер|инвентарный номер', 'наименование'], None, 'справочник оборудования'),
    ('manifest', ['файл|file', 'сформирован|выгружен|дата выгрузки'], None, 'опись выгрузок'),
]
SHIFT_COLS = ('shift', 'смена')
STAMP = re.compile(r'^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2})?(Z|[+-]\d{2}:?\d{2})$')
VOCAB_HEADERS = OrderedDict([('area', ['участок', 'цех', 'передел', 'линия']), ('batch', ['партия', 'лот']),
                             ('asset', ['оборудование', 'станок', 'агрегат']),
                             ('work_center', ['рабочий центр', 'пост'])])
COST_COLS = OrderedDict([('plan_cost', ['плановая себестоимость', 'нормативная себестоимость']),
                         ('actual_cost', ['фактическая себестоимость'])])


def _has(headers, alt):
    words = alt.split('|')
    return any(any(h == w or h.startswith(w + ' ') or (len(w) > 6 and w in h) for w in words) for h in headers)


def kind_of(headers):
    for kind, need, cat, title in KINDS:
        if all(_has(headers, a) for a in need):
            return kind, cat, title
    return None, None, None


def scan_folder(folder):
    """→ (файлы: [{name, kind, cat, title, headers, rows}], не прочитаны: [(имя, почему)])."""
    files, skipped = [], []
    names = sorted(n for n in os.listdir(folder) if not n.startswith(('.', '~$')))
    for n in names:
        p = os.path.join(folder, n)
        if not os.path.isfile(p):
            continue
        ext = os.path.splitext(n)[1].lower()
        if ext in ('.xlsx', '.xlsm', '.xls'):
            skipped.append((n, 'таблица Excel: сохраните её как CSV, чтобы программа прочитала шапку'))
            continue
        if ext not in EXT:
            continue
        rows = read_rows(p)
        if not rows:
            skipped.append((n, 'не похоже на таблицу'))
            continue
        hi = next((i for i, r in enumerate(rows[:10]) if sum(1 for c in r if c.strip()) >= 2), None)
        if hi is None:
            skipped.append((n, 'нет шапки'))
            continue
        raw = [c.strip() for c in rows[hi]]
        headers = [norm(c) for c in raw]
        kind, cat, title = kind_of(headers)
        if not kind:
            skipped.append((n, 'шапка не похожа ни на одну известную выгрузку'))
            continue
        files.append({'name': n, 'kind': kind, 'cat': cat, 'title': title, 'headers': headers, 'raw': raw,
                      'rows': rows[hi + 1:]})
    return files, skipped


SEEN_FILE = 'выгрузки.json'


def remember(folders, files):
    """Папки выгрузок, прочитанные scan, и что в них узнано — для карты пробелов (не для навыков: те читают свои)."""
    write_json(os.path.join(data_dir(), SEEN_FILE), OrderedDict([
        ('at', datetime.datetime.now().replace(microsecond=0).isoformat()),
        ('folders', [os.path.abspath(d) for d in folders]),
        ('files', [OrderedDict([('name', f['name']), ('title', f['title'])]) for f in files])]))


def seen_folders():
    """Папки прошлых scan, где ещё есть файлы выгрузок."""
    try:
        d = read_json(os.path.join(data_dir(), SEEN_FILE))
    except (OSError, ValueError):
        return []
    names = {f.get('name') for f in d.get('files') or []}
    return [p for p in d.get('folders') or [] if os.path.isdir(p) and names & set(os.listdir(p))]


def _col(f, names):
    for i, h in enumerate(f['headers']):
        if h in names:
            return i
    return None


def derive(files):
    """Предложения из файлов: [{key, value, files, why, ask?}] — ещё без номеров и состояния."""
    out = []
    # смены — из выгрузки выпуска
    for f in files:
        if f['kind'] != 'output':
            continue
        i = _col(f, SHIFT_COLS)
        if i is None:
            continue
        vals = sorted({norm_hm(r[i]) for r in f['rows'] if i < len(r) and valid_hm(r[i])}, key=hm_minutes)
        if vals:
            out.append({'key': 'shifts', 'value': vals, 'files': [f['name']],
                        'why': 'смены начинаются в %s — по колонке «%s» выгрузки %s' % (
                            ' и '.join(vals), f['raw'][i], f['name'])})
    # пояс часов системы — из отметок времени с поясом
    zones = OrderedDict()
    for f in files:
        if not f['cat']:
            continue
        offs = set()
        for r in f['rows']:
            for c in r:
                m = STAMP.match(c.strip())
                if m:
                    z = m.group(1)
                    offs.add(0 if z == 'Z' else (1 if z[0] == '+' else -1) * (int(z[1:3]) * 60 + int(z[-2:])))
        if len(offs) == 1:
            zones.setdefault(f['cat'], []).append((f['name'], offs.pop()))
    for cat, got in zones.items():
        if len({o for _, o in got}) != 1 or got[0][1] % 60 or (got[0][1] // 60) not in BY_OFFSET:
            continue
        name = BY_OFFSET[got[0][1] // 60]
        out.append({'key': 'system.%s.zone' % cat, 'value': name, 'files': [n for n, _ in got],
                    'why': 'система «%s» пишет время с поясом UTC%+d — по отметкам времени в %s' % (
                        SYSTEMS[cat], got[0][1] // 60, ', '.join(n for n, _ in got))})
    # что такая система есть — по шапке; имя спросит человек
    cats = OrderedDict()
    for f in files:
        if f['cat']:
            cats.setdefault(f['cat'], []).append(f)
    for cat, ff in cats.items():
        out.append({'key': 'system.%s' % cat, 'value': None, 'files': [f['name'] for f in ff], 'ask': True,
                    'why': 'есть выгрузка «%s» (%s)' % (SYSTEMS[cat], ', '.join(
                        '%s — %s' % (f['name'], f['title']) for f in ff))})
    # ревизия чертежа — колонка «Ревизия» техпроцесса
    for f in files:
        if f['kind'] == 'routings':
            i = _col(f, ('ревизия', 'изменение', 'revision'))
            if i is not None:
                v = 'колонка «%s» выгрузки %s' % (f['raw'][i], f['name'])
                out.append({'key': 'revision_in_1c', 'value': v, 'files': [f['name']],
                            'why': 'ревизия чертежа есть в выгрузке техпроцесса: %s' % v})
                break
    # основа оценки брака — одна колонка себестоимости в номенклатуре
    for f in files:
        if f['kind'] != 'items':
            continue
        found = [(b, f['raw'][i]) for b, cols in COST_COLS.items() for i, h in enumerate(f['headers']) if h in cols]
        if len({b for b, _ in found}) == 1:
            out.append({'key': 'scrap', 'value': found[0][0], 'files': [f['name']],
                        'why': 'в справочнике %s есть колонка «%s» — брак в рублях оценивать по ней (%s)' % (
                            f['name'], found[0][1], SCRAP[found[0][0]])})
            break
    # слова предприятия — в шапке двух файлов и больше
    for key, words in VOCAB_HEADERS.items():
        for w in words:
            where = [f for f in files if w in f['headers']]
            if len(where) >= 2:
                raw = next(f['raw'][f['headers'].index(w)] for f in where)
                out.append({'key': 'vocab.%s' % key, 'value': raw.lower(), 'files': [f['name'] for f in where],
                            'why': 'в шапке %s стоит «%s» — так у вас называют то, что в общих словах — «%s»' % (
                                ', '.join(f['name'] for f in where), raw, VOCAB[key])})
                break
    return out


# ---------------------------------------------------------------- настройки модулей до общего профиля

def _read(p):
    try:
        return read_json(p) if os.path.isfile(p) else None
    except (OSError, ValueError):
        return None


def from_modules(pr):
    """Настройки, которые модули вели сами (отчёт цеха, поломка, продажи) → предложения перенести их в профиль."""
    out = []
    for mod, title in (('shop-floor', 'настроек отчёта цеха'), ('breakdown', 'настроек поломки')):
        p = os.path.join(mod_dir(mod), 'profile.json')
        m = _read(p)
        if not m:
            continue
        src = '%s (%s)' % (title, show(p))
        if m.get('company'):
            out.append({'key': 'company', 'value': m['company'], 'files': [show(p)],
                        'why': 'предприятие — «%s», взято из %s' % (m['company'], src)})
        for site, s in (m.get('sites') or {}).items():
            for k, f, words in (('tz', 'time_zone', 'пояс'), ('day_start', 'day_start', 'сутки с'),
                                ('shifts', 'shifts', 'смены с'), ('night_shift', 'night_shift', '')):
                v = s.get(f)
                if not v:
                    continue
                shown = NIGHT_TEXT.get(v, v) if k == 'night_shift' else ', '.join(v) if isinstance(v, list) else v
                out.append({'key': k, 'value': ', '.join(v) if isinstance(v, list) else v, 'site': site,
                            'files': [show(p)], 'module': True,
                            'why': 'площадка «%s»: %s — взято из %s' % (site, ('%s %s' % (words, shown)).strip(),
                                                                       src)})
        r = m.get('downtime_rate') or {}
        if r.get('rub_per_hour'):
            out.append({'key': 'rate.downtime', 'value': r['rub_per_hour'], 'files': [show(p)], 'module': True,
                        'rate': {'date': r.get('date'), 'source': r.get('source'), 'by': r.get('confirmed_by')},
                        'why': 'стоимость часа простоя %s ₽/ч на %s (%s) — взято из %s' % (
                            r['rub_per_hour'], r.get('date') or 'дата не указана', r.get('source') or 'источник не '
                            'указан', src)})
    p = os.path.join(mod_dir('sales'), 'rates.json')
    rates = _read(p) or {}
    for kind in ('labor', 'overhead', 'vat'):
        r = rates.get(kind)
        if r and r.get('value') is not None:
            extra = {'base': r.get('base'), 'with_contributions': r.get('with_contributions'), 'usn': r.get('usn')}
            out.append({'key': 'rate.%s' % kind, 'value': r['value'], 'files': [show(p)], 'module': True,
                        'rate': dict({'date': r.get('date'), 'source': r.get('source'), 'by': r.get('by'),
                                      'valid_until': r.get('valid_until'), 'unit': r.get('unit')},
                                     **{k: v for k, v in extra.items() if v is not None}),
                        'why': '%s %s %s на %s — взято из настроек продаж (%s)' % (
                            RATES[kind], r['value'], r.get('unit') or '', r.get('date') or '—', show(p))})
    mg = rates.get('margin')
    if mg and mg.get('kind') in ('markup', 'share'):
        out.append({'key': 'margin.kind', 'value': mg['kind'], 'files': [show(p)], 'module': True,
                    'why': 'прибыль в цене — %s, взято из настроек продаж (%s)' % (
                        'наценкой' if mg['kind'] == 'markup' else 'долей в цене', show(p))})
    if mg and mg.get('default') is not None:
        out.append({'key': 'margin.value', 'value': mg['default'], 'files': [show(p)], 'module': True,
                    'rate': {'date': mg.get('date'), 'source': mg.get('source'), 'by': mg.get('by'),
                             'valid_until': mg.get('valid_until')},
                    'why': 'прибыль по умолчанию %s %% — взято из настроек продаж (%s)' % (mg['default'], show(p))})
    return out


def already(pr, prop):
    """Поле уже задано в профиле (слово человека главнее файла) или помечено «не знаю»."""
    key, site = prop['key'], prop.get('site') or site_name(pr)
    paths = {'shifts': 'sites.%s.shifts' % site, 'tz': 'sites.%s.time_zone' % site,
             'day_start': 'sites.%s.day_start' % site, 'night_shift': 'sites.%s.night_shift' % site,
             'scrap': 'scrap_valuation', 'company': 'company', 'revision_in_1c': 'revision_in_1c',
             'margin.kind': 'margin.kind', 'margin.value': 'margin.value'}
    if key.startswith('system.'):
        parts = key.split('.')
        path = 'systems.%s.%s' % (parts[1], 'zone' if len(parts) == 3 else 'name')
    elif key.startswith('vocab.'):
        path = 'vocabulary.%s' % key[6:]
    elif key.startswith('rate.'):
        path = 'rates.%s.value' % key[5:]
    else:
        path = paths.get(key, key)
    cur = pr
    for k in path.split('.'):
        cur = cur.get(k) if isinstance(cur, dict) else None
    known = pr.get('not_known') or {}
    return cur not in (None, '', [], {}) or path in known or path.rsplit('.', 1)[0] in known
