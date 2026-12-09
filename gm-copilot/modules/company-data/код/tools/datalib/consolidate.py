# -*- coding: utf-8 -*-
"""Сведение выгрузок в один набор: свежесть и окно первыми, лестница ключей, восемь классов расхождений, проверки
строк, единицы, сверка часов, таблица чисел. Ничего не применяется без «да»: приведения — предложения, пока человек
их не одобрил (решения — в decisions, их ведёт data.py)."""
import datetime
import hashlib
import os
import re

from . import keys as K
from . import reader as R
from . import roles as RL

FIELD_TITLE = {'date': 'дата', 'day': 'сутки', 'start': 'начало', 'end': 'окончание', 'opened': 'открыта',
               'closed': 'закрыта', 'due': 'срок', 'promised': 'срок отгрузки', 'qty': 'количество', 'good': 'годные',
               'scrap': 'брак', 'minutes': 'минуты', 'cost': 'себестоимость', 'price': 'цена', 'amount': 'сумма',
               'hours': 'плановых часов', 'factor': 'коэффициент'}
STALE_DAYS = 7          # ставка: выгрузка старше недели — «устарела», громко в строке свежести
CLOCK_TOLERANCE = 15    # минут: сдвиг «ровно N часов» — в пределах четверти часа от целого
CLOCK_PAIR_HOURS = 12   # простой и заявка одного станка дальше 12 часов — не одно событие
CLOSED = re.compile(r'закрыт|выполнен|завершен|закончен|closed|done|complete', re.I)


class Refuse(Exception):
    """Сводить нельзя: текст — для человека; kind — что за отказ."""

    def __init__(self, kind, text, data=None):
        Exception.__init__(self, text)
        self.kind, self.text, self.data = kind, text, data or {}


def tz(offset_min):
    return datetime.timezone(datetime.timedelta(minutes=offset_min))


def aware(stamp, zone):
    """Stamp → время с поясом (из ячейки, иначе пояс источника) или None, если пояса нет."""
    if stamp is None:
        return None
    off = stamp.offset_min if stamp.offset_min is not None else zone
    if off is None:
        return None
    return stamp.dt.replace(tzinfo=tz(off))


def _formed_iso(stamp, zone):
    """Когда сформирована выгрузка — с поясом, если он известен (договор: время через границу — только с поясом);
    пояса нет — без пояса, как прочитано, и это не догадка."""
    if stamp is None:
        return None
    a = aware(stamp, zone)
    return a.isoformat(timespec='minutes') if a is not None else stamp.dt.strftime('%Y-%m-%dT%H:%M')


def is_future(stamp, zone, now):
    if stamp is None:
        return False
    a = aware(stamp, zone)
    if a is not None:
        if stamp.has_time:
            return a > now
        return a.date() > now.astimezone(a.tzinfo).date()
    # пояса нет: «будущее» только если позже, чем где-либо на Земле сейчас (UTC+14)
    latest = (now.astimezone(datetime.timezone.utc) + datetime.timedelta(hours=14)).replace(tzinfo=None)
    return stamp.dt > latest if stamp.has_time else stamp.date > latest.date()


def iso_date(d):
    return d.isoformat() if d else None


def ru_date(d):
    return d.strftime('%d.%m.%Y') if d else '—'


def short_hash(*parts):
    return hashlib.sha1('|'.join(str(p) for p in parts).encode('utf-8')).hexdigest()[:6]


# ---------------------------------------------------------------- чтение источников

class Item(object):
    """Строка выгрузки по ходу сведения."""

    def __init__(self, src, line, raw):
        self.src, self.line, self.raw = src, line, raw
        self.ref = '%s:%d' % (src['name'], line)
        self.flags, self.notes, self.out, self.flag_notes = [], [], {}, {}
        self.stamps, self.nums = {}, {}
        self.date = None
        self.status, self.cls, self.contradicted = None, None, None
        self.extra = {}

    def flag(self, f, note=None):
        if f not in self.flags:
            self.flags.append(f)
            self.flag_notes[f] = note or ''
        if note and note not in self.notes:
            self.notes.append(note)


def load_source(src, manifest, now):
    """Источник → (Items, свежесть). Ошибка чтения — исключение R.ReadError."""
    table = R.read_table(src['path'])
    hr = src['header_row']
    fields = src['fields']
    role = src['role']
    spec = RL.ROLES[role]
    items = []
    num_fields = {'qty', 'good', 'scrap', 'minutes', 'cost', 'price', 'amount', 'hours', 'factor'}
    stamp_fields = {'date', 'due', 'day', 'start', 'end', 'opened', 'closed', 'promised'}
    for k, row in enumerate(table.rows[hr + 1:], start=hr + 2):
        if not any((c or '').strip() for c in row):
            continue
        raw = {f: (row[i] if i < len(row) and row[i] is not None else '') for f, i in fields.items()}
        it = Item(src, k, raw)
        for f in fields:
            if f in num_fields:
                try:
                    it.nums[f] = R.clean_number(R.parse_number(raw[f], src['comma_decimal']))
                except ValueError as e:
                    it.nums[f] = None
                    it.flag('unreadable_value', '%s: %s — пусто, не ноль' % (
                        FIELD_TITLE.get(f, f), getattr(e, 'prichina', '«%s» не читается как число' % raw[f])))
            elif f in stamp_fields:
                try:
                    it.stamps[f] = R.parse_stamp(raw[f])
                except ValueError as e:
                    it.stamps[f] = None
                    it.flag('unreadable_value', '%s: %s — пусто' % (
                        FIELD_TITLE.get(f, f), getattr(e, 'prichina', '«%s» не читается как дата' % raw[f])))
        if spec['date'] and it.stamps.get(spec['date']):
            it.date = it.stamps[spec['date']].date
        for f in spec['stamps']:
            if is_future(it.stamps.get(f), src['zone'], now):
                it.flag('future_timestamp', '%s: %s — позже времени сведения' % (FIELD_TITLE.get(f, f), raw[f]))
        items.append(it)
    # свежесть
    m = manifest.get(src['name'])
    formed, formed_how, formed_zone = None, None, src['zone']
    if m and m.get('formed'):
        # время в описи — по часам того, кто её составил, а не по часам выгрузки
        formed, formed_how, formed_zone = m['formed'], 'опись выгрузок', m.get('zone')
    else:
        try:
            ts = os.path.getmtime(src['path'])
            formed = R.Stamp(datetime.datetime.fromtimestamp(ts, datetime.timezone.utc).replace(tzinfo=None), True, 0)
            formed_zone = 0
            formed_how = 'время файла'
        except OSError:
            pass
    dates = sorted(it.date for it in items if it.date and 'future_timestamp' not in it.flags)
    future = [it for it in items if 'future_timestamp' in it.flags]
    formed_future = is_future(formed, formed_zone, now)
    trusted = not future and not formed_future
    src['_formed'] = formed
    fr = {
        'file': src['name'], 'role': role, 'title': spec['title'], 'kind': spec['kind'], 'rows': len(items),
        'system': src['system'], 'system_inferred': not src.get('system_set'), 'zone': src['zone'],
        'zone_label': RL.zone_label(src['zone']), 'encoding': src['encoding'], 'delimiter': src['delimiter'],
        'comma_decimal': src['comma_decimal'],
        'first': iso_date(dates[0]) if dates else None, 'last': iso_date(dates[-1]) if dates else None,
        'formed': _formed_iso(formed, formed_zone), 'formed_how': formed_how,
        'trusted': trusted, 'age_days': None, 'stale': False,
        'future_latest': None,
    }
    if not trusted:
        cand = [it.raw[f] for it in future for f in spec['stamps'] if is_future(it.stamps.get(f), src['zone'], now)]
        if formed_future:
            cand.append(formed.dt.strftime('%d.%m.%Y %H:%M'))
        fr['future_latest'] = cand[0] if cand else None
    elif formed:
        local_now = now.astimezone(tz(formed_zone)) if formed_zone is not None else now
        fr['age_days'] = (local_now.date() - formed.date).days
        fr['stale'] = fr['age_days'] > STALE_DAYS
    return items, fr


def read_manifest(sources):
    out = {}
    for src in sources:
        if src['role'] != 'manifest':
            continue
        table = R.read_table(src['path'])
        f = src['fields']
        for row in table.rows[src['header_row'] + 1:]:
            def cell(name):
                i = f.get(name)
                return row[i].strip() if i is not None and i < len(row) else ''
            name = cell('file')
            if not name:
                continue
            try:
                st = R.parse_stamp(cell('formed'))
            except ValueError:
                st = None
            out[name] = {'formed': st, 'zone': src['zone'], 'from': cell('period_from'), 'to': cell('period_to')}
    return out


# ---------------------------------------------------------------- сведение

def consolidate(registry, decisions, now):
    sources = registry.get('sources', [])
    site = registry.get('site') or 'Основная'
    manifest = read_manifest(sources)
    tabs, fresh, errors = {}, [], []
    for src in sources:
        if src['role'] == 'manifest':
            continue
        src = dict(src)
        if not os.path.isfile(src['path']):
            errors.append({'file': src['name'], 'why': 'файла нет на месте'})
            continue
        try:
            items, fr = load_source(src, manifest, now)
        except (R.ReadError, OSError, IndexError) as e:
            errors.append({'file': src['name'], 'why': str(e) or type(e).__name__})
            continue
        if src['role'] in tabs:
            errors.append({'file': src['name'], 'why': 'вторая выгрузка того же вида (%s) — не сливаю: какая '
                           'главная, скажет человек' % RL.ROLES[src['role']]['title']})
            continue
        tabs[src['role']] = items
        fresh.append(fr)

    window = compute_window(fresh, decisions)
    if window['state'] == 'none':
        raise Refuse('window_none', 'периоды выгрузок не пересекаются', window)
    if window['state'] == 'pending':
        raise Refuse('window_pending', 'периоды выгрузок пересекаются частично', window)

    dec_norm = {}
    for d in decisions.get('normalizations', []):
        for v, t in d['pairs']:
            dec_norm[(d['key_type'], v)] = dict(d, target=t)
    matchers, wo_info = build_matchers(tabs, dec_norm)

    lo = datetime.date.fromisoformat(window['from']) if window.get('from') else None
    hi = datetime.date.fromisoformat(window['to']) if window.get('to') else None
    for role, items in tabs.items():
        kind = RL.ROLES[role]['kind']
        for it in items:
            it.scope = kind
            if kind == 'activity' and lo and it.date and not (lo <= it.date <= hi):
                it.status, it.cls = 'unmatched', 7
                it.notes.append('вне окна %s–%s' % (ru_date(lo), ru_date(hi)))
            resolve_keys(role, it, matchers)

    integrity(tabs, wo_info)
    units = check_units(tabs, decisions)
    set_statuses(tabs)
    dups = find_duplicates(tabs)
    one_sided(tabs)
    clock = clock_check(tabs, fresh, decisions)
    proposals = collect_proposals(tabs, decisions) + units['proposals']
    figures = count(tabs)
    reconcile(figures)
    rows = {role: [dataset_row(role, it, site) for it in items] for role, items in tabs.items()}
    absent = [{'tab': t, 'why': 'выгрузки нет (%s)' % RL.ROLES[t]['title']} for t in RL.TAB_ORDER if t not in tabs]
    absent += [{'tab': t, 'why': '%s: эту вкладку программа пока не собирает' % w} for t, w in RL.NOT_BUILT]
    return {
        'built_at': now.isoformat(timespec='seconds'), 'site': site, 'site_set': bool(registry.get('site')),
        'freshness': fresh, 'errors': errors, 'window': window, 'clock_checks': clock,
        'tabs': rows, 'absent_tabs': absent, 'figures': figures, 'proposals': proposals,
        'questions': questions(tabs, dups, units), 'applied': applied(tabs), 'integrity': integrity_summary(tabs),
        'totals': output_totals(tabs), 'units': units['summary'], 'class_summary': class_summary(rows),
    }


def class_summary(rows):
    out = {}
    for role in RL.TAB_ORDER:
        for r in rows.get(role, []):
            c = r['mismatch_class']
            if not c or r['join_status'] not in ('unmatched', 'duplicate', 'proposed_normalization'):
                continue
            s = out.setdefault(str(c), {'rows': 0, 'pending': 0, 'examples': []})
            s['rows'] += 1
            if r['join_status'] == 'proposed_normalization':
                s['pending'] += 1
            if len(s['examples']) < 3:
                s['examples'].append({'ref': r['source_ref'], 'join_notes': r['join_notes']})
    return out


def compute_window(fresh, decisions):
    act = [f for f in fresh if f['kind'] == 'activity' and f['trusted'] and f['first']]
    if not act:
        return {'state': 'absent', 'from': None, 'to': None, 'sources': []}
    lo = max(f['first'] for f in act)
    hi = min(f['last'] for f in act)
    w = {'from': lo, 'to': hi, 'sources': [{'file': f['file'], 'first': f['first'], 'last': f['last']} for f in act]}
    if len(act) == 1:
        w['state'] = 'single'
    elif lo > hi:
        w['state'] = 'none'
    elif all(f['first'] == lo and f['last'] == hi for f in act):
        w['state'] = 'full'
    else:
        d = decisions.get('window') or {}
        if d.get('from') == lo and d.get('to') == hi:
            w.update(state='narrowed', by=d.get('by'), at=d.get('at'))
        else:
            w['state'] = 'pending'
    return w


def build_matchers(tabs, dec_norm):
    """Справочники ключей: номенклатура (код и артикул), заказы (номер и год), оборудование, ИНН, партии из выпуска."""
    def entries(role, *fields):
        out = []
        for it in tabs.get(role, []):
            canon = K.f_trim(it.raw.get(fields[0], ''))
            for f in fields:
                if it.raw.get(f):
                    out.append((it.raw[f], canon))
        return out

    wo_info = {}
    for it in tabs.get('production_work_orders', []):
        d = it.date
        canon = (K.f_trim(it.raw['number']), d.year if d else None)
        wo_info[canon] = {'date': d, 'item': it}

    def doc_entries(role):
        out = []
        for it in tabs.get(role, []):
            out.append((it.raw['number'], (K.f_trim(it.raw['number']), it.date.year if it.date else None)))
        return out

    def pick_year(canons, ctx):
        """Номер 1С повторяется в разных годах: берём заказ, начатый не позже даты строки, если он один."""
        if not ctx:
            return canons
        before = [c for c in canons if c[1] is not None and c[1] <= ctx.year
                  and (wo_info.get(c, {}).get('date') or datetime.date.min) <= ctx]
        return before if len(before) == 1 else canons

    lots = [(it.raw.get('lot', ''), K.f_trim(it.raw.get('lot', ''))) for it in tabs.get('production_output', [])
            if it.raw.get('lot')]
    m = {
        'part': K.Matcher('part', entries('parts', 'code', 'article'), dec_norm),
        'wo': K.Matcher('wo', doc_entries('production_work_orders'), dec_norm, pick_year),
        'asset': K.Matcher('asset', entries('assets', 'asset'), dec_norm),
        'inn': K.Matcher('inn', entries('counterparties', 'inn'), dec_norm),
        'lot': K.Matcher('lot', lots, dec_norm),
    }
    if 'production_work_orders' not in tabs:
        m['wo'] = K.Matcher('wo', [], dec_norm)
    return m, wo_info


def resolve_keys(role, it, matchers):
    for field, key_type in RL.REFS.get(role, []):
        if role == 'production_output' and key_type == 'lot':
            continue  # партия рождается в выпуске: здесь она — сама себе справочник
        if field not in it.raw:
            continue
        o = matchers[key_type].resolve(it.raw[field], it.date)
        if o.status == 'empty' and field in RL.ROLES[role]['required']:
            o = K.Outcome('unmatched', 1, note='ключ пуст')
        it.out[field] = (key_type, o)
        if o.revision:
            it.extra['part_revision'] = o.revision
    # ИНН — длина
    for f in ('inn',):
        v = it.raw.get(f)
        if v and len(re.sub(r'\D', '', v)) not in (10, 12):
            it.flag('inn_length', 'ИНН «%s» — не 10 и не 12 цифр' % v)


def canon_of(it, field):
    """Канон ключа строки, если он известен (точно, одобрено или предложено), иначе None."""
    if field not in it.out:
        return None
    o = it.out[field][1]
    return o.canon if o.status in ('exact', 'approved', 'proposed') else None


def firm_canon(it, field):
    """Канон ключа, только если строка сведена по нему без ожидания «да»."""
    if field not in it.out:
        return None
    o = it.out[field][1]
    return o.canon if o.status in ('exact', 'approved') else None


# ---------------------------------------------------------------- проверки строк

def span_minutes(s, e, zone):
    """Минуты от начала до окончания с поясами ячеек (у каждой ячейки свой пояс, иначе — пояс источника). Пояса нет ни
    у одной — одни и те же часы, разница по стенным часам верна; пояс есть только у одной — сравнивать нельзя: None."""
    sa, ea = aware(s, zone), aware(e, zone)
    if sa is not None and ea is not None:
        return (ea - sa).total_seconds() / 60.0
    if sa is None and ea is None:
        return (e.dt - s.dt).total_seconds() / 60.0
    return None


def integrity(tabs, wo_info):
    for it in tabs.get('downtime_events', []):
        s, e = it.stamps.get('start'), it.stamps.get('end')
        stated = it.nums.get('minutes')
        if stated is not None and stated < 0:   # минуты меньше нуля — не длительность (флаг договора: минуты вне сумм)
            it.flag('duration_mismatch', 'минуты %s — меньше нуля: минуты вне сумм, событие считается' % fmt(stated))
        comp = span_minutes(s, e, it.src.get('zone')) if s and e else None
        if comp is not None:
            it.extra['minutes_computed'] = R.clean_number(round(comp, 2))
            if comp < 0:
                it.flag('end_before_start', 'окончание раньше начала: минуты вне сумм, событие считается')
            elif stated is not None and stated >= 0 and abs(stated - comp) > 1:
                it.flag('duration_mismatch', 'минуты %s, а по началу и окончанию %s: минуты вне сумм' % (
                    fmt(stated), fmt(comp)))
    for it in tabs.get('production_output', []):
        neg = ['%s %s' % (FIELD_TITLE[f], fmt(it.nums[f])) for f in ('good', 'scrap')
               if it.nums.get(f) is not None and it.nums[f] < 0]
        if neg:     # сторно в 1С бывает законным, но что значит минус — скажет предприятие; молча не вычитается
            it.flag('mixed_sign', '%s — меньше нуля, похоже на сторно: итога по позиции нет, пока предприятие не '
                                  'скажет, что значит минус' % ', '.join(neg))
    for it in tabs.get('ncrs', []):
        wo = firm_canon(it, 'wo')
        part = firm_canon(it, 'part')
        if wo and part and wo in wo_info:
            wo_part = firm_canon(wo_info[wo]['item'], 'part')
            if wo_part and wo_part != part:
                it.flag('ncr_part_differs', 'в акте %s, а у заказа %s — %s' % (part, wo[0], wo_part))
    so = tabs.get('sales_orders', [])
    signs = [it.nums.get('qty') for it in so if it.nums.get('qty')]
    if signs and all(q < 0 for q in signs):
        for it in so:
            if it.nums.get('qty') is not None:
                it.extra['qty_verbatim'] = it.nums['qty']
                it.nums['qty'] = abs(it.nums['qty'])
                it.flag('sign_convention', 'количество в выгрузке со знаком минус — взято по модулю')
    elif signs and any(q < 0 for q in signs) and any(q > 0 for q in signs):
        for it in so:
            it.flag('mixed_sign', 'знаки количеств вперемешку — итога нет, пока предприятие не скажет, что значит минус')


def check_units(tabs, decisions):
    """Единица строки против единицы справочника. Разные — флаг и никакого итога; коэффициент из выгрузки упаковок —
    предложение пересчёта, применяется только после «да» на пару единиц позиции."""
    master = {}
    for it in tabs.get('parts', []):
        master[K.f_trim(it.raw['code'])] = RL.norm_uom(it.raw.get('uom'))
    factors = {}
    for it in tabs.get('uom_conversions', []):
        part = firm_canon(it, 'part')
        f = it.nums.get('factor')
        if part and f:
            a, b = RL.norm_uom(it.raw.get('unit_from')), RL.norm_uom(it.raw.get('base')) or master.get(part)
            if a and b:
                factors[(part, a, b)] = (f, it.ref)
                factors[(part, b, a)] = (1.0 / f, it.ref)
    approved = {(d['part'], d['from'], d['to']): d for d in decisions.get('units', []) if d['decision'] == 'yes'}
    rejected = {(d['part'], d['from'], d['to']) for d in decisions.get('units', []) if d['decision'] == 'no'}
    props, summary = {}, []
    rows = tabs.get('production_output', [])
    by_part = {}
    for it in rows:
        part = canon_of(it, 'part')
        u = RL.norm_uom(it.raw.get('uom'))
        if part and u:
            by_part.setdefault(part, []).append((it, u))
    for part, lst in sorted(by_part.items()):
        target = master.get(part)
        units_seen = sorted({u for _, u in lst})
        if target is None and len(units_seen) < 2:
            continue  # в справочнике единицы нет, в выпуске одна — сравнивать не с чем
        for it, u in lst:
            if target is not None and u == target:
                continue
            if target is None:
                it.flag('units_conflict', 'у позиции %s в выпуске единицы %s, в справочнике единицы нет' % (
                    part, ', '.join(units_seen)))
                continue
            key = (part, u, target)
            if key in approved and key in factors:
                f, ref = factors[key]
                d = approved[key]
                for q in ('good', 'scrap'):
                    if it.nums.get(q) is not None:
                        it.extra['qty_%s_verbatim' % q] = it.nums[q]
                        it.nums[q] = R.clean_number(round(it.nums[q] * f, 6))
                it.extra['uom_verbatim'] = it.raw.get('uom')
                it.extra['uom'] = target
                it.extra['uom_conversion'] = '%s → %s %s по %s; одобрил %s %s' % (
                    u, target, ('÷' + fmt(1 / f)) if f < 1 else ('×' + fmt(f)), ref, d['by'],
                    ru_date(datetime.date.fromisoformat(d['at'][:10])))
                continue
            it.flag('units_conflict', 'у позиции %s единица %s, в справочнике %s: не складываю и не пересчитываю' % (
                part, u, target))
            if key in factors and key not in rejected and it.status != 'unmatched':
                f, ref = factors[key]
                pid = 'units.' + short_hash(part, u, target)
                p = props.setdefault(pid, {'id': pid, 'kind': 'units', 'key_type': 'part', 'part': part,
                                           'from': u, 'to': target, 'factor': f, 'factor_ref': ref,
                                           'rows': 0, 'qty': {}, 'examples': [], 'pairs': [[part, u, target]],
                                           'cls': None, 'rule': 'units', 'pairs_count': 1, 'pairs_more': 0})
                p['rows'] += 1
                q = it.nums.get('good') or 0
                p['qty'][u] = R.clean_number(p['qty'].get(u, 0) + q)
                if len(p['examples']) < 3:
                    p['examples'].append({'ref': it.ref, 'was': '%s %s' % (fmt(q), u),
                                          'becomes': '%s %s' % (fmt(q * f), target)})
            elif key not in factors:
                summary.append({'part': part, 'from': u, 'to': target, 'ref': it.ref, 'why': 'коэффициента нет'})
    return {'proposals': sorted(props.values(), key=lambda p: p['id']), 'summary': summary}


def set_statuses(tabs):
    for role, items in tabs.items():
        for it in items:
            if it.status == 'unmatched' and it.cls == 7:
                continue
            outs = [o for _, o in it.out.values()]
            bad = [o for o in outs if o.status in ('unmatched', 'ambiguous', 'rejected')]
            prop = [o for o in outs if o.status == 'proposed']
            appr = [o for o in outs if o.status == 'approved']
            if bad:
                it.status, it.cls = 'unmatched', bad[0].cls
            elif prop:
                it.status, it.cls = 'proposed_normalization', prop[0].cls
            elif appr:
                it.status, it.cls = 'normalized', appr[0].cls
            else:
                it.status, it.cls = 'matched', None
            for field, (kt, o) in it.out.items():
                note = join_note(kt, it.raw.get(field), o)
                if note:
                    it.notes.append(note)


def join_note(kt, v, o):
    t = RL.KEY_TITLE[kt]
    if o.status == 'approved':
        return '%s: %s → %s (%s), одобрено %s %s' % (t, v, o.target, K.RULE_TITLE[o.rule], o.by,
                                                     ru_date(datetime.date.fromisoformat(o.at[:10])))
    if o.status == 'proposed':
        return '%s: %s → %s (%s) — ждёт «да»' % (t, v, o.target, K.RULE_TITLE[o.rule])
    if o.status == 'rejected':
        return '%s: %s — %s %s' % (t, v, o.note, o.by)
    if o.status == 'ambiguous':
        return '%s: %s — %s: %s' % (t, v, o.note, ', '.join(cand_label(c) for c in o.candidates))
    if o.status == 'unmatched':
        return '%s: %s — пары нет%s' % (t, v, ('; ' + o.note) if o.note else '')
    if o.status == 'no_master':
        return '%s: %s — не с чем сверить, справочника нет' % (t, v)
    return None


def cand_label(c):
    if isinstance(c, tuple):
        return '%s от %s года' % (c[0], c[1]) if c[1] else c[0]
    return str(c)


GRAIN = {
    'parts': (lambda it: K.f_trim(it.raw['code']), 'код'),
    'production_work_orders': (lambda it: (K.f_trim(it.raw['number']), it.date.year if it.date else None),
                               'номер и год'),
    'sales_orders': (lambda it: (K.f_trim(it.raw['number']), it.date.year if it.date else None,
                                 K.f_punct(it.raw['part'])), 'номер, год и позиция'),
    'assets': (lambda it: K.f_trim(it.raw['asset']), 'инвентарный номер'),
    'counterparties': (lambda it: (K.f_trim(it.raw['inn']), K.f_trim(it.raw.get('kpp', ''))), 'ИНН и КПП'),
    'production_output': (lambda it: (canon_of(it, 'wo') or K.f_trim(it.raw['wo']), K.f_trim(it.raw['shift']),
                                      it.date), 'заказ, смена и сутки'),
    'downtime_events': (lambda it: (canon_of(it, 'asset') or K.f_trim(it.raw['asset']), it.raw['start']),
                        'оборудование и начало'),
    'plan': (lambda it: (it.date, canon_of(it, 'part') or K.f_punct(it.raw['part']),
                         canon_of(it, 'asset') or K.f_trim(it.raw.get('asset', ''))), 'дата, позиция и оборудование'),
    'maintenance_work_orders': (lambda it: K.f_trim(it.raw['ticket']), 'номер заявки'),
    'ncrs': (lambda it: (K.f_trim(it.raw['number']), it.date.year if it.date else None), 'номер и год'),
    'uom_conversions': (lambda it: (K.f_punct(it.raw['part']), RL.norm_uom(it.raw['unit_from'])), 'позиция и единица'),
}
PRIMARY = {'production_output': lambda it: canon_of(it, 'wo') or K.f_trim(it.raw['wo'])}


def find_duplicates(tabs):
    found = []
    for role, items in tabs.items():
        if role not in GRAIN:
            continue
        fn, grain = GRAIN[role]
        groups = {}
        for it in items:
            if it.cls == 7:
                continue
            groups.setdefault(fn(it), []).append(it)
        for g, lst in groups.items():
            if len(lst) < 2:
                continue
            prim = PRIMARY.get(role)
            at_key = len([x for x in items if x.cls != 7 and prim(x) == prim(lst[0])]) if prim else len(lst)
            for it in lst:
                it.status, it.cls = 'duplicate', 8
                it.notes.append('дубль по «%s»: строк с этим ключом %d, совпали %d' % (grain, at_key, len(lst)))
            found.append({'tab': role, 'grain': grain, 'key': key_label(g), 'rows_at_key': at_key,
                          'collided': len(lst), 'rows': [row_brief(role, x) for x in lst]})
    # партия на двух номенклатурах — тоже дубль
    lots = {}
    for it in tabs.get('production_output', []):
        if it.cls == 7 or not it.raw.get('lot'):
            continue
        lots.setdefault(K.f_trim(it.raw['lot']), []).append(it)
    for lot, lst in lots.items():
        parts = {canon_of(x, 'part') or K.f_punct(x.raw['part']) for x in lst}
        if len(parts) > 1:
            for it in lst:
                it.status, it.cls = 'duplicate', 8
                it.notes.append('партия %s на %d позициях' % (lot, len(parts)))
            found.append({'tab': 'production_output', 'grain': 'партия на двух позициях', 'key': lot,
                          'rows_at_key': len(lst), 'collided': len(lst),
                          'rows': [row_brief('production_output', x) for x in lst]})
    return found


def key_label(g):
    if isinstance(g, tuple):
        out = []
        for x in g:
            if x in (None, ''):
                continue
            if isinstance(x, datetime.date):
                out.append(ru_date(x))
            elif isinstance(x, tuple):
                out.append(cand_label(x))
            else:
                out.append(str(x))
        return ' · '.join(out)
    return str(g)


def row_brief(role, it):
    b = {'ref': it.ref}
    for f in ('wo', 'part', 'shift', 'day', 'good', 'scrap', 'uom', 'qty', 'number', 'date', 'asset', 'start'):
        if f in it.raw:
            b[f] = it.nums[f] if f in it.nums and it.nums[f] is not None else it.raw[f]
    return b


def one_sided(tabs):
    """Класс 6: справочник и заказы без действия. Заказ, закрытый без выпуска, на который ссылается акт, —
    исключение «опровергнута записью», а не «всё в порядке»."""
    used = {'part': set(), 'wo': set(), 'asset': set(), 'inn': set()}
    for role, items in tabs.items():
        for it in items:
            for field, (kt, o) in it.out.items():
                if kt in used and o.status in ('exact', 'approved', 'proposed') and o.canon is not None:
                    if kt == 'wo' and role != 'production_output':
                        continue
                    used[kt].add(o.canon)
    ncr_by_wo = {}
    for it in tabs.get('ncrs', []):
        c = canon_of(it, 'wo')
        if c:
            ncr_by_wo.setdefault(c, []).append(it)

    def mark(it, note):
        if it.status == 'matched':
            it.status, it.cls = 'unmatched', 6
            it.notes.append(note)

    for it in tabs.get('parts', []):
        if K.f_trim(it.raw['code']) not in used['part']:
            mark(it, 'позиция нигде не встречается: не планировалась и не выпускалась')
    for it in tabs.get('assets', []):
        if K.f_trim(it.raw['asset']) not in used['asset']:
            mark(it, 'оборудование ни в выпуске, ни в простоях, ни в плане, ни в ремонтах')
    for it in tabs.get('counterparties', []):
        if K.f_trim(it.raw['inn']) not in used['inn']:
            mark(it, 'контрагент ни в заказах, ни в выписке')
    for it in tabs.get('production_work_orders', []):
        canon = (K.f_trim(it.raw['number']), it.date.year if it.date else None)
        if canon in used['wo']:
            continue
        if CLOSED.search(it.raw.get('status', '')):
            mark(it, 'заказ закрыт, выпуска по нему нет')
            if it.status == 'unmatched' and it.cls == 6 and canon in ncr_by_wo:
                n = ncr_by_wo[canon][0]
                it.contradicted = '%s %s' % (n.src['name'], n.raw['number'])
        else:
            it.notes.append('открытый заказ, выпуска пока нет — держится по статусу')


def clock_check(tabs, fresh, decisions):
    """Часы двух систем по событию, видному в обеих: простой станка и заявка на его ремонт. Сдвиг ровно на целые
    часы у всех пар — похоже, пояс одной из систем объявлен неверно."""
    a_items, b_items = tabs.get('downtime_events', []), tabs.get('maintenance_work_orders', [])
    if not a_items or not b_items:
        return []
    fa = next(f for f in fresh if f['role'] == 'downtime_events')
    fb = next(f for f in fresh if f['role'] == 'maintenance_work_orders')
    res = {'sources': [fa['file'], fb['file']], 'offset_hours': None, 'pairs': [], 'pairs_count': 0,
           'state': 'not_checked'}
    if fa['zone'] is None or fb['zone'] is None:
        res['why'] = 'пояс не задан: %s' % ', '.join(f['file'] for f in (fa, fb) if f['zone'] is None)
        return [res]
    if not fa['trusted'] or not fb['trusted']:
        res['why'] = 'в источнике даты из будущего — его часам не доверяю'
        return [res]
    opened = {}
    for it in b_items:
        a = aware(it.stamps.get('opened'), fb['zone'])
        c = canon_of(it, 'asset') or K.f_trim(it.raw['asset'])
        if a is not None and it.stamps['opened'].has_time:
            opened.setdefault(c, []).append((a, it))
    offs = []
    for it in a_items:
        s = aware(it.stamps.get('start'), fa['zone'])
        c = canon_of(it, 'asset') or K.f_trim(it.raw['asset'])
        if s is None or c not in opened:
            continue
        best = min(opened[c], key=lambda x: abs((x[0] - s).total_seconds()))
        diff = (best[0] - s).total_seconds() / 60.0
        if abs(diff) <= CLOCK_PAIR_HOURS * 60:
            offs.append(diff)
            res['pairs'].append({'event': it.ref, 'other': best[1].ref, 'offset_min': R.clean_number(round(diff))})
    res['pairs_count'] = len(offs)
    if not offs:
        res['why'] = 'нет событий, видных в обеих системах'
        return [res]
    offs.sort()
    med = offs[len(offs) // 2]
    h = int(round(med / 60.0))
    res['offset_hours'] = h
    if h != 0 and all(abs(o - h * 60) <= CLOCK_TOLERANCE for o in offs):
        res['state'] = 'skew'
        for d in decisions.get('clock', []):
            if sorted(d['sources']) == sorted(res['sources']) and d.get('offset_hours') == h:
                res.update(state='confirmed', by=d['by'], at=d['at'])
    else:
        res['state'] = 'ok'
    return [res]


def collect_proposals(tabs, decisions):
    props = {}
    order = list(RL.KEY_TITLE)
    for role in RL.TAB_ORDER:
        for it in tabs.get(role, []):
            if it.cls in (7, 8):
                continue
            for field, (kt, o) in it.out.items():
                if o.status != 'proposed':
                    continue
                pid = '%s.%s' % (kt, o.rule)
                p = props.setdefault(pid, {'id': pid, 'kind': 'normalization', 'key_type': kt, 'rule': o.rule,
                                           'cls': o.cls, 'pairs': [], 'rows': 0, 'qty': {}, 'examples': [],
                                           'revisions': []})
                pair = [it.raw[field], o.target]
                if pair not in p['pairs']:
                    p['pairs'].append(pair)
                if o.revision and o.revision not in p['revisions']:
                    p['revisions'].append(o.revision)
                p['rows'] += 1
                q = it.nums.get('good', it.nums.get('qty'))
                u = RL.norm_uom(it.raw.get('uom')) or 'ед. не указана'
                if q is not None:
                    p['qty'][u] = R.clean_number(p['qty'].get(u, 0) + q)
                if len(p['examples']) < 3:
                    p['examples'].append({'ref': it.ref, 'was': it.raw[field], 'becomes': o.target})
    for p in props.values():
        p['pairs_count'] = len(p['pairs'])
        p['pairs_more'] = max(0, len(p['pairs']) - 6)
    return sorted(props.values(), key=lambda p: (order.index(p['key_type']), K.LADDERS['part'].index(p['rule'])
                                                 if p['rule'] in K.LADDERS['part'] else 9))


# ---------------------------------------------------------------- счёт

STATUSES = ['matched', 'normalized', 'proposed_normalization', 'unmatched', 'duplicate']


def count(tabs):
    fig = {}
    for role in RL.TAB_ORDER:
        if role not in tabs:
            continue
        items = tabs[role]
        f = {'file': items[0].src['name'] if items else None, 'rows': len(items)}
        for s in STATUSES:
            f[s] = sum(1 for it in items if it.status == s)
        f['by_class'] = {}
        for it in items:
            if it.status in ('unmatched', 'duplicate'):
                k = str(it.cls)
                f['by_class'][k] = f['by_class'].get(k, 0) + 1
        f['normalized_by_class'] = {}
        f['proposed_by_class'] = {}
        for it in items:
            if it.status == 'normalized':
                f['normalized_by_class'][str(it.cls)] = f['normalized_by_class'].get(str(it.cls), 0) + 1
            if it.status == 'proposed_normalization':
                f['proposed_by_class'][str(it.cls)] = f['proposed_by_class'].get(str(it.cls), 0) + 1
        f['joined'] = f['matched'] + f['normalized']
        f['not_joined'] = f['unmatched'] + f['duplicate']
        f['contradicted'] = sum(1 for it in items if it.contradicted)
        fig[role] = f
    return fig


def reconcile(fig):
    """Таблица чисел сходится сама с собой — иначе отчёта нет."""
    for role, f in fig.items():
        if sum(f[s] for s in STATUSES) != f['rows']:
            raise Refuse('reconcile', '%s: строк %d, а по состояниям %d' % (role, f['rows'], sum(f[s] for s in STATUSES)))
        if f['joined'] != f['matched'] + f['normalized']:
            raise Refuse('reconcile', '%s: сведено не равно «точно» плюс «после приведения»' % role)
        if sum(f['by_class'].values()) != f['not_joined']:
            raise Refuse('reconcile', '%s: сумма классов не равна числу несведённых' % role)
        if sum(f['normalized_by_class'].values()) != f['normalized']:
            raise Refuse('reconcile', '%s: приведённые не равны сумме классов 2–5' % role)
        if any(k not in ('2', '3', '4', '5') for k in f['normalized_by_class']):
            raise Refuse('reconcile', '%s: приведение вне классов 2–5' % role)
        if sum(f['proposed_by_class'].values()) != f['proposed_normalization']:
            raise Refuse('reconcile', '%s: предложенные не равны сумме своих классов' % role)


def output_totals(tabs):
    """Выпуск в окне по позициям: итог только по сведённым строкам; дубль, разные единицы — итога нет;
    строки, ждущие «да», — отдельно, «предварительно»."""
    rows = [it for it in tabs.get('production_output', []) if it.cls != 7]
    parts = {}
    for it in rows:
        p = canon_of(it, 'part')
        if p is None:
            continue
        parts.setdefault(p, []).append(it)
    out = []
    for p, lst in sorted(parts.items()):
        t = {'part': p, 'rows': len(lst), 'good': None, 'scrap': None, 'uom': None, 'provisional_good': None,
             'provisional_rows': 0, 'refused': []}
        if any(it.status == 'duplicate' for it in lst):
            t['refused'].append('дубль ключа')
        if any('units_conflict' in it.flags for it in lst):
            t['refused'].append('разные единицы')
        if any('mixed_sign' in it.flags for it in lst):
            t['refused'].append('количество меньше нуля (сторно?)' if any(
                (it.nums.get(f) or 0) < 0 for it in lst for f in ('good', 'scrap')) else 'знаки вперемешку')
        firm = [it for it in lst if it.status in ('matched', 'normalized')]
        prov = [it for it in lst if it.status == 'proposed_normalization']
        uoms = {it.extra.get('uom') or RL.norm_uom(it.raw.get('uom')) for it in firm + prov}
        if len(uoms) == 1:
            t['uom'] = uoms.pop()
        if not firm and not t['refused']:
            t['refused'].append('сведённых строк нет')
        if any(it.nums.get('good') is None for it in firm + prov):
            t['refused'].append('не читается количество')
        if firm and not t['refused']:
            t['good'] = R.clean_number(sum(it.nums['good'] for it in firm))
            blank = [it for it in firm if it.nums.get('scrap') is None]
            t['scrap_blank_rows'] = len(blank)          # брак не записан — пусто, а не ноль: итога брака нет
            t['scrap'] = None if blank else R.clean_number(sum(it.nums['scrap'] for it in firm))
        hard = [r for r in t['refused'] if r != 'сведённых строк нет']
        if prov and not hard:
            t['provisional_rows'] = len(prov)
            t['provisional_good'] = R.clean_number(sum(it.nums['good'] for it in firm + prov))
        t['firm_rows'] = len(firm)
        out.append(t)
    return out


def questions(tabs, dups, units):
    q = {'orphans': [], 'ambiguous': [], 'duplicates': dups, 'contradicted': [], 'units_no_factor': units['summary']}
    for role in RL.TAB_ORDER:
        for it in tabs.get(role, []):
            for field, (kt, o) in it.out.items():
                if it.cls == 7:
                    continue
                if o.status == 'unmatched':
                    q['orphans'].append({'tab': role, 'ref': it.ref, 'key': RL.KEY_TITLE[kt], 'value': it.raw[field],
                                         'note': o.note})
                elif o.status == 'ambiguous':
                    q['ambiguous'].append({'tab': role, 'ref': it.ref, 'key': RL.KEY_TITLE[kt],
                                           'value': it.raw[field],
                                           'candidates': [cand_label(c) for c in o.candidates]})
            if it.contradicted:
                q['contradicted'].append({'tab': role, 'ref': it.ref, 'record': it.raw.get('number'),
                                          'by': it.contradicted})
    return q


def applied(tabs):
    out = {}
    for role in RL.TAB_ORDER:
        for it in tabs.get(role, []):
            for field, (kt, o) in it.out.items():
                if o.status != 'approved':
                    continue
                k = '%s.%s' % (kt, o.rule)
                a = out.setdefault(k, {'id': k, 'key_type': kt, 'rule': o.rule, 'cls': o.cls, 'rows': 0,
                                       'example': None, 'by': o.by, 'at': o.at})
                a['rows'] += 1
                if a['example'] is None:
                    a['example'] = {'ref': it.ref, 'was': it.raw[field], 'becomes': o.target}
    return list(out.values())


def integrity_summary(tabs):
    out = {}
    for role in RL.TAB_ORDER:
        for it in tabs.get(role, []):
            for f in it.flags:
                s = out.setdefault(f, {'count': 0, 'examples': []})
                s['count'] += 1
                if len(s['examples']) < 3:
                    s['examples'].append({'tab': role, 'ref': it.ref, 'note': it.flag_notes.get(f, '')})
    return out


def fmt(x):
    """Число по-русски: 1 260,5 — без 1e+06."""
    if x is None:
        return '—'
    v = R.clean_number(round(float(x), 4))
    t = '{:,.4f}'.format(v).rstrip('0').rstrip('.') if not isinstance(v, int) else '{:,}'.format(v)
    return t.replace(',', ' ').replace('.', ',')


# ---------------------------------------------------------------- строка набора по договору

def as_of(it):
    """Когда источник записал строку: время действия у действий и истории, время выгрузки у справочников и заказов."""
    src = it.src
    st = None
    for f in {'production_output': ['day'], 'downtime_events': ['start'], 'maintenance_work_orders': ['opened'],
              'ncrs': ['date'], 'bank_payments': ['date'], 'plan': ['date']}.get(src['role'], []):
        st = it.stamps.get(f)
    if src['role'] == 'production_output' and st is not None:
        m = re.match(r'^(\d{1,2}):(\d{2})', it.raw.get('shift', ''))
        if m:
            st = R.Stamp(st.dt.replace(hour=int(m.group(1)), minute=int(m.group(2))), True, st.offset_min)
    if st is None:
        st = it.src.get('_formed')
    if 'future_timestamp' in it.flags:
        flag = 'untrusted'
    else:
        flag = None
    if st is None:
        return None, flag or 'no_zone'
    a = aware(st, src['zone'])
    if a is not None:
        return (a.isoformat(timespec='seconds') if st.has_time else a.date().isoformat()), flag
    return (st.dt.isoformat(timespec='seconds') if st.has_time else st.date.isoformat()), flag or 'no_zone'


def key_pair(it, field):
    """(приведённое, как в выгрузке) для ключа строки."""
    v = it.raw.get(field) or None
    if field not in it.out:
        return (K.f_trim(v) if v else None), v
    o = it.out[field][1]
    c = o.canon if o.status in ('exact', 'approved') else None
    if isinstance(c, tuple):
        c = c[0]
    return c, v


def wo_year(it, field):
    if field not in it.out:
        return None
    o = it.out[field][1]
    return o.canon[1] if o.status in ('exact', 'approved') and isinstance(o.canon, tuple) else None


def dataset_row(role, it, site):
    src = it.src
    a, flag = as_of(it)
    r = {
        'site': site, 'source_system': src['system'], 'source_ref': it.ref, 'as_of': a, 'as_of_flag': flag,
        'window_scope': RL.ROLES[role]['kind'], 'join_status': it.status, 'mismatch_class': it.cls,
        'contradicted_by': it.contradicted, 'integrity_flags': list(it.flags) or None,
        'join_notes': list(it.notes) or None,
    }
    n, raw, st = it.nums, it.raw, it.stamps

    def d(f):
        s = st.get(f)
        return s.date.isoformat() if s else None

    def t(f):
        s = st.get(f)
        if s is None:
            return None
        x = aware(s, src['zone'])
        if x is not None:
            return x.isoformat(timespec='seconds')
        return s.dt.isoformat(timespec='seconds')

    rev = it.extra.get('part_revision')
    if role == 'parts':
        r.update(part_number=K.f_trim(raw['code']), part_number_verbatim=raw['code'],
                 part_article=raw.get('article') or None, description=raw.get('name') or None,
                 uom=RL.norm_uom(raw.get('uom')), amount=n.get('cost'),
                 currency='RUB' if n.get('cost') is not None else None, vat='неизвестно')
    elif role == 'production_work_orders':
        pn, pv = key_pair(it, 'part')
        so = raw.get('so') or None
        r.update(production_wo=K.f_trim(raw['number']), production_wo_verbatim=raw['number'],
                 production_wo_year=it.date.year if it.date else None, doc_date=d('date'),
                 part_number=pn, part_number_verbatim=pv, part_revision=rev, qty=n.get('qty'), uom=None,
                 due_date=d('due'), status=raw.get('status') or None,
                 sales_order=K.f_trim(so) if so else None, sales_order_verbatim=so,
                 sales_order_year=None)
    elif role == 'sales_orders':
        pn, pv = key_pair(it, 'part')
        inn, innv = key_pair(it, 'inn')
        r.update(sales_order=K.f_trim(raw['number']), sales_order_verbatim=raw['number'],
                 sales_order_year=it.date.year if it.date else None, doc_date=d('date'),
                 customer=raw.get('customer') or None, inn=inn, inn_verbatim=innv, part_number=pn,
                 part_number_verbatim=pv, part_revision=rev, qty=n.get('qty'),
                 qty_verbatim=it.extra.get('qty_verbatim'), uom=None, amount=n.get('price'),
                 currency='RUB' if n.get('price') is not None else None, vat='неизвестно',
                 promised_date=d('promised'))
    elif role == 'assets':
        r.update(asset_id=K.f_trim(raw['asset']), asset_id_verbatim=raw['asset'], description=raw.get('name') or None,
                 area=raw.get('area') or None, model=raw.get('model') or None)
    elif role == 'counterparties':
        r.update(name=raw.get('cp_name') or None, inn=K.f_trim(raw['inn']), inn_verbatim=raw['inn'],
                 kpp=raw.get('kpp') or None)
    elif role == 'uom_conversions':
        pn, pv = key_pair(it, 'part')
        r.update(part_number=pn, part_number_verbatim=pv, uom_from=RL.norm_uom(raw.get('unit_from')),
                 uom_to=RL.norm_uom(raw.get('base')), factor=n.get('factor'))
    elif role == 'production_output':
        wn, wv = key_pair(it, 'wo')
        pn, pv = key_pair(it, 'part')
        an, av = key_pair(it, 'asset')
        lot = raw.get('lot') or None
        r.update(production_wo=wn, production_wo_verbatim=wv, production_wo_year=wo_year(it, 'wo'),
                 part_number=pn, part_number_verbatim=pv, part_revision=rev, shift=raw.get('shift'),
                 production_day=d('day'), qty_good=n.get('good'), qty_scrap=n.get('scrap'),
                 qty_good_verbatim=it.extra.get('qty_good_verbatim'),
                 qty_scrap_verbatim=it.extra.get('qty_scrap_verbatim'),
                 uom=it.extra.get('uom') or RL.norm_uom(raw.get('uom')), uom_verbatim=it.extra.get('uom_verbatim'),
                 uom_conversion=it.extra.get('uom_conversion'), lot_number=K.f_trim(lot) if lot else None,
                 lot_number_verbatim=lot, asset_id=an, asset_id_verbatim=av)
    elif role == 'downtime_events':
        an, av = key_pair(it, 'asset')
        r.update(asset_id=an, asset_id_verbatim=av, started_at=t('start'), ended_at=t('end'),
                 minutes=n.get('minutes'), minutes_computed=it.extra.get('minutes_computed'),
                 reason_code=raw.get('reason') or None, comment=raw.get('comment') or None)
    elif role == 'plan':
        pn, pv = key_pair(it, 'part')
        an, av = key_pair(it, 'asset')
        r.update(plan_date=d('date'), part_number=pn, part_number_verbatim=pv, part_revision=rev, qty=n.get('qty'),
                 uom=None, asset_id=an, asset_id_verbatim=av, area=raw.get('area') or None,
                 planned_hours=n.get('hours'))
    elif role == 'maintenance_work_orders':
        an, av = key_pair(it, 'asset')
        r.update(maintenance_wo=K.f_trim(raw['ticket']), asset_id=an, asset_id_verbatim=av,
                 kind=raw.get('kind') or None, opened_at=t('opened'), closed_at=t('closed'),
                 reason=raw.get('reason') or None, closeout_notes=raw.get('done') or None)
    elif role == 'ncrs':
        wn, wv = key_pair(it, 'wo')
        pn, pv = key_pair(it, 'part')
        ln, lv = key_pair(it, 'lot')
        r.update(ncr_id=K.f_trim(raw['number']), ncr_date=d('date'), production_wo=wn, production_wo_verbatim=wv,
                 production_wo_year=wo_year(it, 'wo'), part_number=pn, part_number_verbatim=pv, part_revision=rev,
                 lot_number=ln, lot_number_verbatim=lv, customer=raw.get('customer') or None,
                 status=raw.get('status') or None)
    elif role == 'bank_payments':
        inn, innv = key_pair(it, 'inn')
        r.update(pay_date=d('date'), inn=inn, inn_verbatim=innv, amount=n.get('amount'), currency='RUB',
                 vat='неизвестно', purpose=raw.get('purpose') or None)
    return r
