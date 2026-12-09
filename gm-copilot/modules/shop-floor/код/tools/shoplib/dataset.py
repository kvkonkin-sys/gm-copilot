# -*- coding: utf-8 -*-
"""Набор данных компании (договор `consolidated-dataset.md`, версия 6+ru.1) как источник утреннего отчёта.

Вкладки набора ложатся в те же поля, что и разобранные выгрузки (`readers.ROLES`), поэтому счёт не знает, откуда
строки. Номенклатура берётся сведённой (`part_number`), если строка сведена или приведена с «да» человека в данных
компании; иначе — написание выгрузки, и его сводит лестница отчёта.

Чего в наборе по договору нет — техпроцесса и рабочего центра станка (без них не считается производительность) —
отчёт берёт из тех же выгрузок, из которых собран набор: папки, которые узнали данные компании (`источники.json`).
Так человек не копирует выгрузки второй раз, а откуда взята каждая выгрузка — сказано на странице.
"""
import json
import os
from collections import OrderedDict

from shoplib.common import KB, Refusal, papka_moda, say, show
from shoplib.readers import Table, load_exports

DATASET_VERSION = '6+ru.1'
DATA_MODULE = 'company-data'
SETTLED = ('matched', 'normalized')

# вкладка набора → (роль отчёта, {поле отчёта: поле набора})
TABS = OrderedDict([
    ('parts', ('items', OrderedDict([('code', 'part_number'), ('article', 'part_article'), ('name', 'description'),
                                     ('uom', 'uom'), ('std_cost', 'amount')]))),
    ('production_work_orders', ('work_orders', OrderedDict([
        ('production_wo', 'production_wo'), ('date', 'doc_date'), ('part_number', '@part'), ('qty_ordered', 'qty'),
        ('due_date', 'due_date'), ('status', 'status'), ('sales_order', 'sales_order')]))),
    ('assets', ('assets', OrderedDict([('asset_id', 'asset_id'), ('name', 'description'), ('area', 'area'),
                                       ('model', 'model')]))),
    ('production_output', ('output', OrderedDict([
        ('production_wo', 'production_wo'), ('part_number', '@part'), ('shift', 'shift'),
        ('production_day', 'production_day'), ('qty_good', 'qty_good'), ('qty_scrap', 'qty_scrap'), ('uom', 'uom'),
        ('lot_number', 'lot_number'), ('asset_id', 'asset_id')]))),
    ('downtime_events', ('downtime', OrderedDict([
        ('asset_id', 'asset_id'), ('started_at', 'started_at'), ('ended_at', 'ended_at'), ('minutes', 'minutes'),
        ('reason_code', 'reason_code'), ('comment', 'comment')]))),
    ('plan', ('plan', OrderedDict([('plan_date', 'plan_date'), ('part_number', '@part'), ('qty', 'qty'),
                                   ('asset_id', 'asset_id'), ('area', 'area'), ('planned_hours', 'planned_hours')]))),
    ('maintenance_work_orders', ('maintenance', OrderedDict([
        ('maintenance_wo', 'maintenance_wo'), ('asset_id', 'asset_id'), ('kind', 'kind'), ('opened', 'opened_at'),
        ('closed', 'closed_at'), ('cause', 'reason'), ('note', 'closeout_notes')]))),
    ('ncrs', ('ncrs', OrderedDict([('ncr_id', 'ncr_id'), ('date', 'ncr_date'), ('production_wo', 'production_wo'),
                                   ('part_number', '@part'), ('lot_number', 'lot_number'), ('customer', 'customer'),
                                   ('status', 'status')]))),
])
NOT_IN_DATASET = ('routings',)     # роли, которых в наборе нет по договору: берутся из папок выгрузок набора


def data_folder():
    return papka_moda(KB, DATA_MODULE)


def dataset_path():
    return os.path.join(data_folder(), 'набор.json')


def _text(v):
    if v is None:
        return ''
    if isinstance(v, float) and v.is_integer():
        return str(int(v))
    return str(v)


def _part(row):
    if row.get('join_status') in SETTLED and row.get('part_number'):
        return row['part_number']
    return row.get('part_number_verbatim') or row.get('part_number') or ''


def _file_line(row):
    ref = str(row.get('source_ref') or '')
    name, _, line = ref.rpartition(':')
    return (name, int(line)) if line.isdigit() else (ref, 0)


def source_folders():
    """Папки, из которых данные компании собрали набор (`источники.json`): там лежат и выгрузки, которых в наборе нет."""
    p = os.path.join(data_folder(), 'источники.json')
    try:
        with open(p, encoding='utf-8') as f:
            reg = json.load(f)
    except (OSError, ValueError):
        return []
    out = []
    for s in reg.get('sources') or []:
        d = os.path.dirname(s.get('path') or '')
        if d and os.path.isdir(d) and d not in out:
            out.append(d)
    return out


def load(path, site):
    """Набор → ({роль: таблица}, [не взятое с причиной], откуда словами). Другая версия или площадка — отказ."""
    try:
        with open(path, encoding='utf-8-sig') as f:
            d = json.load(f)
    except (OSError, ValueError) as e:
        raise Refusal(10, 'DATASET', say('Набор данных компании %s не читается (%s). Пересоберите его в данных '
                                         'компании или положите выгрузки в папку отчёта цеха.' % (show(path), e)))
    if d.get('contract_version') != DATASET_VERSION:
        raise Refusal(10, 'DATASET', say('Набор данных компании %s — версии %s, отчёт цеха читает версию %s. '
                                         'Пересоберите набор в данных компании.' % (
                                             show(path), d.get('contract_version'), DATASET_VERSION)))
    if d.get('site') and d['site'] != site:
        raise Refusal(10, 'DATASET', say('Набор данных компании %s собран для площадки «%s», а отчёт — для «%s». '
                                         'Пересоберите набор для этой площадки или положите выгрузки в папку отчёта '
                                         'цеха.' % (show(path), d['site'], site)))
    tabs = d.get('tabs') or {}
    tables, skipped = OrderedDict(), []
    for tab, (role, fields) in TABS.items():
        rows = [r for r in tabs.get(tab) or [] if isinstance(r, dict) and r.get('site', site) == site]
        if not rows:
            continue
        recs, files = [], []
        for r in rows:
            fn, line = _file_line(r)
            if fn not in files:
                files.append(fn)
            rec = {k: (_part(r) if src == '@part' else _text(r.get(src))).strip() for k, src in fields.items()}
            rec['_line'] = line
            rec['_file'] = fn
            recs.append(rec)
        tables[role] = Table.from_records(', '.join(files), path, role, recs, list(fields), files[0])
    formed = [{'file': f.get('file') or '', 'formed': _text(f.get('formed')), '_line': i + 1, '_file': 'набор'}
              for i, f in enumerate(d.get('freshness') or []) if f.get('file') and f.get('formed')]
    if formed:
        tables['manifest'] = Table.from_records('свежесть из набора данных компании', path, 'manifest', formed, ['file', 'formed'],
                                                'набор.json')
    for a in d.get('absent_tabs') or []:
        if a.get('tab') in TABS:
            skipped.append({'file': 'набор.json', 'why': 'вкладки «%s» нет: %s' % (a['tab'], a.get('why') or '')})
    # чего в наборе нет по договору — из папок, откуда он собран
    wc = {}
    for folder in source_folders():
        more, _ = load_exports(folder)
        for role in NOT_IN_DATASET:
            if role in more and role not in tables:
                tables[role] = more[role]
        a = more.get('assets')
        if a and a.has('work_center'):
            for r in a.rows:
                if r.get('work_center'):
                    wc.setdefault(r['asset_id'], r['work_center'])
    if wc and 'assets' in tables:
        t = tables['assets']
        t.cols['work_center'] = len(t.cols)
        for r in t.rows:
            r['work_center'] = wc.get(r['asset_id'], '')
    built = _text(d.get('built_at'))
    when = '%s.%s.%s %s' % (built[8:10], built[5:7], built[:4], built[11:16]) if len(built) >= 16 else 'когда — не сказано'
    origin = 'набор данных компании (собран %s)%s' % (when, '; техпроцесс — из папки выгрузок, откуда собран набор'
                                                      if 'routings' in tables else '')
    return tables, skipped, origin
