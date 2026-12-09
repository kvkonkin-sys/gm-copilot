# -*- coding: utf-8 -*-
"""Записи дней цеха по договору `pulse-day-record.md` (версия 1+ru.3): одна запись на площадку и сутки, ключ
`<площадка>_<ГГГГ-ММ-ДД>`, повтор перезаписывает файл целиком. Поля договора записи простоя (`downtime-record.md`,
версия 3+ru.2) — для проверки, что отчёт читает ровно их.
"""
import json
import os
import re

from shoplib.common import write_json

DAY_FIELDS = (
    'contract', 'contract_version', 'record_key', 'site', 'production_day', 'day_boundary', 'time_zone', 'run_timestamp',
    'data_as_of', 'data_complete', 'gaps', 'backfilled', 'planned_qty', 'actual_qty', 'output_provisional', 'oee',
    'availability', 'performance', 'quality', 'quality_convention', 'oee_basis', 'downtime_by_reason',
    'downtime_minutes_total', 'planned_stop_minutes', 'open_outages', 'uncoded_share', 'blocked_safety_unknown',
    'loss_rub', 'loss_basis', 'rate_source', 'unpriced', 'exceptions', 'data_problems_count')
DAY_REQUIRED = ('contract', 'contract_version', 'record_key', 'site', 'production_day', 'day_boundary', 'time_zone',
                'run_timestamp', 'data_complete', 'gaps', 'backfilled', 'output_provisional', 'quality_convention',
                'oee_basis', 'open_outages', 'blocked_safety_unknown', 'loss_rub', 'loss_basis', 'rate_source', 'unpriced',
                'exceptions', 'data_problems_count')
RATE_SOURCES = ('confirmed', 'placeholder', 'expired', 'undated', 'future', 'unset')
SCRAP_BASES = ('accounting', 'unset')
LOSS_KINDS = ('scrap', 'downtime')
EXCEPTION_KINDS = ('late_order', 'machine_down', 'quality_hold')
DOWNTIME_FIELDS = (
    'contract_version', 'site', 'asset_id', 'asset_id_verbatim', 'started_at', 'ended_at', 'duration_minutes',
    'reason_code', 'reason_text', 'production_wo', 'production_wo_verbatim', 'shift', 'production_day',
    'source_system', 'source_ref', 'diagnosis_ref', 'leading_cause', 'leading_cause_confidence', 'cited_work_orders',
    'safety_flagged', 'safety_reason', 'pm_adjustment_proposed', 'maintenance_wo', 'diagnosis_state',
    'technician_step', 'supersedes', 'superseded_by')


def validate_day(rec):
    """Запись дня по договору → список нарушений (пустой — запись годна)."""
    errs = []
    extra = sorted(set(rec) - set(DAY_FIELDS))
    missing = [k for k in DAY_FIELDS if k not in rec]
    if extra:
        errs.append('поля не из формы записи: %s' % ', '.join(extra))
    if missing:
        errs.append('нет полей формы записи: %s' % ', '.join(missing))
    for k in DAY_REQUIRED:
        if k in rec and rec[k] is None:
            errs.append('обязательное поле пусто: %s' % k)
    if rec.get('record_key') != '%s_%s' % (rec.get('site'), rec.get('production_day')):
        errs.append('ключ записи не равен «площадка_сутки»')
    if rec.get('data_complete') is True and rec.get('gaps'):
        errs.append('сутки полные, а пробелы названы')
    if rec.get('data_complete') is False and not rec.get('gaps'):
        errs.append('сутки неполные, а пробелы не названы')
    if rec.get('rate_source') not in RATE_SOURCES:
        errs.append('rate_source не по форме записи: %s' % rec.get('rate_source'))
    if (rec.get('loss_rub') or {}).get('currency') != 'RUB':
        errs.append('валюта потерь — не RUB')
    if rec.get('contract') != 'pulse-day-record':
        errs.append('форма записи не pulse-day-record: %s' % rec.get('contract'))
    basis = rec.get('loss_basis') or {}
    if (basis.get('scrap') or {}).get('state') not in SCRAP_BASES:
        errs.append('основа рублей брака не по форме записи: %s' % (basis.get('scrap') or {}).get('state'))
    if (basis.get('downtime') or {}).get('state') != rec.get('rate_source'):
        errs.append('основа рублей простоя не равна rate_source')
    for x in rec.get('unpriced') or []:
        if not isinstance(x, dict) or x.get('kind') not in LOSS_KINDS or not x.get('item') or not x.get('why'):
            errs.append('пункт «не оценено» не по форме записи: %s' % (x,))
    for k in LOSS_KINDS:
        if (rec.get('loss_rub') or {}).get(k) is None and not any(
                isinstance(x, dict) and x.get('kind') == k for x in rec.get('unpriced') or []):
            errs.append('рубли «%s» пусты, а в «не оценено» причины нет' % k)
    if rec.get('oee') is not None and None in (rec.get('availability'), rec.get('performance'), rec.get('quality')):
        errs.append('OEE без одной из составляющих')
    for x in rec.get('exceptions') or []:
        if x.get('kind') not in EXCEPTION_KINDS:
            errs.append('вид исключения не по форме записи: %s' % x.get('kind'))
    for k in ('planned_qty', 'actual_qty'):
        v = rec.get(k)
        if v is not None and not all(isinstance(q, (int, float)) for q in v.values()):
            errs.append('%s: количество не числом' % k)
    return errs


def file_name(key):
    return re.sub(r'[\\/:*?"<>|]+', '-', key) + '.json'


FULLNESS = ('planned_qty', 'actual_qty', 'oee', 'availability', 'performance', 'quality', 'downtime_minutes_total',
            'downtime_by_reason')


def fullness(rec):
    """Насколько запись полна: (сутки полные, сколько чисел и рублей есть) — для сравнения двух записей одних суток."""
    money = rec.get('loss_rub') if isinstance(rec.get('loss_rub'), dict) else {}
    n = sum(1 for k in FULLNESS if rec.get(k) is not None) + sum(1 for k in LOSS_KINDS if money.get(k) is not None)
    return (rec.get('data_complete') is True, n)


def store(records, folder):
    """Записать записи; повтор перезаписывает — но полную запись неполной не заменяет. Запись не по договору не
    пишется, остальные пишутся. → (записано, [нарушения], [двойные ключи], [оставлены прежние: (ключ, почему)])."""
    os.makedirs(folder, exist_ok=True)
    bad, kept, written = [], [], []
    for rec in records:
        e = validate_day(rec)
        if e:
            bad.append('%s: %s' % (rec.get('record_key'), '; '.join(e)))
            continue
        p = os.path.join(folder, file_name(rec['record_key']))
        old = None
        if os.path.exists(p):
            try:
                with open(p, encoding='utf-8') as f:
                    old = json.load(f)
            except (OSError, ValueError):
                old = None
        if isinstance(old, dict) and not validate_day(old) and fullness(old) > fullness(rec):
            kept.append((rec['record_key'], 'прежняя запись полнее' + (
                ' (прежняя — полные сутки, новая — нет)' if fullness(old)[0] and not fullness(rec)[0] else '')))
            continue
        write_json(p, rec)
        written.append(p)
    return written, bad, doubles(folder), kept


def doubles(folder):
    """Две записи с одним ключом (файл скопирован руками) — назвать обе, не брать ни одну."""
    seen, out = {}, []
    for fn in sorted(os.listdir(folder)):
        if not fn.endswith('.json'):
            continue
        try:
            with open(os.path.join(folder, fn), encoding='utf-8') as f:
                key = json.load(f).get('record_key')
        except (OSError, ValueError, AttributeError):
            continue
        if key in seen:
            out.append((key, seen[key], fn))
        else:
            seen[key] = fn
    return out
