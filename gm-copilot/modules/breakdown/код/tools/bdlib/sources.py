# -*- coding: utf-8 -*-
"""Откуда программа берёт данные: профиль площадки и выгрузки.

Профиль площадки (пояс, начало суток, смены, часы каждой выгрузки, ставка простоя) — один на предприятие: общий
профиль предприятия (`enterprise/profile.json`, договор enterprise-profile). Поля там нет или профиля нет — профиль
утреннего отчёта цеха (`shop-floor/profile.json`), а пока нет и его — свой профиль той же формы.

Выгрузки — по порядку: папка из `exports=`; своя папка `выгрузки/`; набор данных компании (`набор.json`, договор
consolidated-dataset); папка выгрузок утреннего отчёта цеха. Какой файл что — по шапке, а не по имени файла.
"""
import datetime
import os
import re
from collections import OrderedDict

from bdlib import razbor as Z
from bdlib.common import (DATA, Refusal, data_dir, ensure, get_tz, launcher, mod_dir, norm_hm, parse_dt,
                          read_json, resolve_zone, say, shop_dir, show, valid_hm, work, write_json)

NIGHT_TEXT = {'start': 'ночная смена — к суткам начала', 'end': 'ночная смена — к суткам окончания'}
DATASET_VERSION = '6+ru.1'


# ---------------------------------------------------------------- профиль площадки

SITE_FIELDS = ('time_zone', 'day_start', 'shifts', 'night_shift')
ROLE_SYSTEM = {'downtime': 'mes', 'maintenance': 'cmms', 'sensors': 'historian'}
WHOSE_TEXT = {'enterprise': 'общий профиль предприятия; чего в нём нет — из профиля отчёта цеха или своего',
              'shop': 'ведёт утренний отчёт цеха', 'own': 'свой'}


def enterprise_path():
    return os.path.join(mod_dir('enterprise'), 'profile.json')


def base_where():
    """→ (путь, чей): профиль отчёта цеха, если он есть, иначе свой."""
    shop = os.path.join(shop_dir(), 'profile.json')
    if os.path.exists(shop):
        return shop, 'shop'
    return os.path.join(data_dir(), 'profile.json'), 'own'


def profile_where():
    """→ (путь профиля, чей): общий профиль предприятия; нет его — профиль отчёта цеха; нет и его — свой."""
    e = enterprise_path()
    if os.path.exists(e):
        return e, 'enterprise'
    return base_where()


def _read_profile(p, what):
    try:
        pr = read_json(p)
    except (OSError, ValueError) as e:
        raise Refusal(10, 'PROFILE', say('%s %s не читается (%s). Исправьте файл или удалите его.' % (what, show(p), e)))
    return pr if isinstance(pr, dict) else {}


def _rate_from_enterprise(r):
    out = {'rub_per_hour': r['value'], 'source': r.get('source'),
           'kind': 'confirmed' if r.get('state') == 'confirmed' and r.get('by') else 'placeholder'}
    try:
        d = datetime.date.fromisoformat(r.get('date') or '')
    except ValueError:
        return out
    out['date'] = d.isoformat()
    try:
        until = datetime.date.fromisoformat(r.get('valid_until') or '')
        out['valid_days'] = (until - d).days
    except ValueError:
        out['valid_days'] = 90
    if r.get('state') == 'expired' or out['valid_days'] <= 0:  # 0 читался бы как «срок по умолчанию»
        out['valid_days'] = -1
    return out


def merge_enterprise(base, ent):
    """Профиль площадки (цеха или свой) + общий профиль предприятия: общее — из общего, где оно задано."""
    pr = dict(base)
    pr['sites'] = {k: dict(v) for k, v in (base.get('sites') or {}).items()}
    if ent.get('company'):
        pr['company'] = ent['company']
    if ent.get('default_site'):
        pr['default_site'] = ent['default_site']
    for site, es in (ent.get('sites') or {}).items():
        s = pr['sites'].setdefault(site, {})
        for f in SITE_FIELDS:
            if es.get(f):
                s[f] = es[f]
        for role, cat in ROLE_SYSTEM.items():
            z = ((ent.get('systems') or {}).get(cat) or {}).get('zone')
            if z:
                s.setdefault('source_clocks', {})[role] = z
    r = (ent.get('rates') or {}).get('downtime') or {}
    if r.get('value') is not None:
        pr['downtime_rate'] = _rate_from_enterprise(r)
    return pr


def load_profile():
    """→ (профиль, путь, чей). Общий профиль предприятия — поверх профиля цеха или своего."""
    bp, bwhose = base_where()
    base = _read_profile(bp, 'Профиль площадки') if os.path.exists(bp) else {}
    e = enterprise_path()
    if not os.path.exists(e):
        return base, bp, bwhose
    return merge_enterprise(base, _read_profile(e, 'Профиль предприятия')), e, 'enterprise'


def site_name(pr, wanted=None):
    sites = pr.get('sites') or {}
    if wanted:
        if wanted not in sites:
            raise Refusal(10, 'SITE', say('Площадки «%s» нет в профиле. Есть: %s.' % (
                wanted, ', '.join(sites) or 'ни одной')))
        return wanted
    return pr.get('default_site') or (next(iter(sites)) if sites else None)


QUESTIONS = OrderedDict([
    ('site', 'Как называется площадка (цех, производство), где стоит станок?'),
    ('tz', 'В каком часовом поясе работает площадка? Назовите смещение от Москвы, например «МСК+2», или имя пояса.'),
    ('day_start', 'Во сколько начинаются производственные сутки? Например, 08:00.'),
])


def missing(pr, site):
    """Первое, чего нет в профиле для записи простоя → (ключ, вопрос) или None."""
    s = (pr.get('sites') or {}).get(site) or {}
    if not site:
        return 'site', QUESTIONS['site']
    if not s.get('time_zone'):
        return 'tz', QUESTIONS['tz']
    if not valid_hm(s.get('day_start')):
        return 'day_start', QUESTIONS['day_start']
    return None


def apply_set(kv):
    """Записать свой профиль; профиль отчёта цеха не трогаем — его правит сам отчёт."""
    p, whose = profile_where()
    if whose == 'enterprise':
        run = launcher('enterprise', 'profile.py')
        raise Refusal(10, 'ENTERPRISE', work(
            'Площадку, пояс, сутки, смены и часы систем ведёт общий профиль предприятия (%s). %s — те же ключи site, '
            'tz, day_start, shifts, night_shift; часы выгрузки простоев — system.mes.zone, ремонтов — system.cmms.zone, '
            'датчиков — system.historian.zone. Потом повтори прежнюю команду.' % (
                show(p), ('Запиши туда: %s set …' % run) if run else
                'Программы, которая его пишет, в этой папке набора нет: покажи человеку путь к профилю')))
    if whose == 'shop':
        run = launcher('shop-floor', 'shop.py')
        raise Refusal(10, 'SHOPPROFILE', work(
            'Профиль площадки ведёт утренний отчёт цеха (%s). %s' % (show(p), (
                'Правь его командой отчёта: %s profile set …' % run) if run else
                'Программы отчёта в этой папке набора нет: покажи человеку путь к профилю.')))
    pr = read_json(p) if os.path.exists(p) else {'profile_version': 1, 'sites': {}}
    site = kv.get('site') or pr.get('default_site') or next(iter(pr.get('sites') or {}), None)
    if not site:
        raise Refusal(10, 'ASK', 'нужна площадка')
    pr.setdefault('sites', {}).setdefault(site, {})
    pr.setdefault('default_site', site)
    s = pr['sites'][site]
    changed = ['площадка «%s»' % site]
    if 'tz' in kv:
        z = resolve_zone(kv['tz'])
        if not z:
            raise Refusal(10, 'TZ', work('«%s» — не пояс. Спроси человека ещё раз: смещение от Москвы, например '
                                         '«МСК+2».' % kv['tz']))
        get_tz(z)
        s['time_zone'] = z
        changed.append('пояс %s' % z)
    if 'day_start' in kv:
        if not valid_hm(kv['day_start']):
            raise Refusal(10, 'TIME', work('«%s» — не время ЧЧ:ММ. Спроси человека ещё раз.' % kv['day_start']))
        s['day_start'] = norm_hm(kv['day_start'])
        changed.append('сутки с %s' % s['day_start'])
    if 'shifts' in kv:
        sh = [x.strip() for x in re.split(r'[,; ]+', kv['shifts']) if x.strip()]
        if not sh or not all(valid_hm(x) for x in sh):
            raise Refusal(10, 'TIME', work('Смены — начала через запятую, ЧЧ:ММ, например 08:00,20:00.'))
        s['shifts'] = sorted({norm_hm(x) for x in sh})
        changed.append('смены %s' % ', '.join(s['shifts']))
    if 'night_shift' in kv:
        v = {'начала': 'start', 'start': 'start', 'окончания': 'end', 'end': 'end'}.get(kv['night_shift'])
        if not v:
            raise Refusal(10, 'NIGHT', work('night_shift — «начала» или «окончания».'))
        s['night_shift'] = v
        changed.append(NIGHT_TEXT[v])
    for k, v in kv.items():
        if k.startswith('clock.'):
            role = k.split('.', 1)[1]
            if role not in ('downtime', 'maintenance', 'sensors'):
                raise Refusal(11, 'USAGE', work('clock.<выгрузка>: downtime, maintenance или sensors.'))
            z = 'local' if v in ('local', 'местное') else resolve_zone(v)
            if not z:
                raise Refusal(10, 'TZ', work('«%s» — не пояс: local, UTC или «МСК+N».' % v))
            s.setdefault('source_clocks', {})[role] = z
            changed.append('часы выгрузки %s: %s' % (role, z))
    ensure(os.path.dirname(p))
    write_json(p, pr)
    return p, changed


def site_rules(pr, site):
    """Правила площадки для счёта: пояс, сутки, смены, часы выгрузок."""
    s = (pr.get('sites') or {}).get(site) or {}
    return {'site': site, 'tzname': s['time_zone'], 'tz': get_tz(s['time_zone']), 'day_start': s['day_start'],
            'night': s.get('night_shift') or 'start', 'night_given': bool(s.get('night_shift')),
            'shifts': sorted(s.get('shifts') or [], key=lambda x: int(x[:2]) * 60 + int(x[3:])),
            'clocks': s.get('source_clocks') or {}}


def clock(rules, role):
    """Пояс часов выгрузки → (пояс или None, слова). Не объявлен — None: по времени с другими не сопоставлять."""
    z = rules['clocks'].get(role)
    if not z:
        return None, 'не объявлены в профиле'
    if z == 'local':
        return rules['tz'], 'местное время площадки (%s)' % rules['tzname']
    return get_tz(z), z


# ---------------------------------------------------------------- чтение таблиц

def fold(name):
    t = str(name).strip().lower().replace('ё', 'е')
    return re.sub(r'[^0-9a-zа-я]+', ' ', t).strip()


def read_csv(path, sep=None):
    """CSV по общему разбору набора (razbor.py): кодировка и разделитель — по файлу; пустые строки — прочь.
    sep — список, куда положить разделитель (по нему — знак дроби файла: «;» — запятая)."""
    t = Z.chitat_csv(path)
    if sep is not None:
        sep.append(t.razdelitel)
    return [r for r in t.stroki if any(c.strip() for c in r)]


def read_xlsx(path):
    """Каждый лист XLSX — своя таблица, по общему разбору набора (с защитой от «бомб»)."""
    return [('%s:%s' % (os.path.basename(path), imya), rows) for imya, rows in Z.chitat_knigu(path)]


HEADS = {
    'ticket': ('заявка', 'номер заявки', 'maintenance wo', 'заявка на ремонт'),
    'asset': ('инв номер', 'инвентарный номер', 'asset', 'asset id', 'оборудование'),
    'kind': ('вид', 'вид ремонта', 'kind'),
    'opened': ('открыта', 'дата открытия', 'opened', 'opened at'),
    'closed': ('закрыта', 'дата закрытия', 'closed', 'closed at'),
    'reason': ('причина', 'reason', 'reason code', 'код причины'),
    'notes': ('что сделано', 'closeout notes', 'выполненные работы', 'описание работ'),
    'name': ('наименование', 'description', 'name', 'название'),
    'model': ('модель', 'model', 'марка'),
    'area': ('участок', 'area'),
    'start': ('start', 'начало', 'started at', 'время начала'),
    'end': ('end', 'окончание', 'ended at', 'конец', 'время окончания'),
    'minutes': ('minutes', 'минут', 'минуты', 'длительность мин'),
    'comment': ('comment', 'комментарий', 'reason text'),
    'file': ('файл',),
    'formed': ('сформирован', 'сформирована'),
    'time': ('время', 'time', 'timestamp', 'метка времени'),
}


def columns(header):
    cols = {}
    for i, h in enumerate(header):
        f = fold(h)
        for field, names in HEADS.items():
            if f in names and field not in cols:
                cols[field] = i
    return cols


def role_of(cols):
    if 'file' in cols and 'formed' in cols:
        return 'manifest'
    if {'ticket', 'asset', 'opened'} <= set(cols):
        return 'maintenance'
    if {'asset', 'start'} <= set(cols):
        return 'downtime'
    if {'asset', 'name'} <= set(cols):
        return 'assets'
    if 'time' in cols:
        return 'sensors'
    return None


class Sources:
    """Выгрузки одной папки или набора: заявки на ремонт, справочник оборудования, простои, датчики, манифест."""

    def __init__(self):
        self.origin = ''
        self.maintenance, self.downtime, self.sensors = [], [], []
        self.assets = OrderedDict()
        self.has_model = False
        self.files, self.paths, self.formed, self.skew = {}, {}, {}, []

    def formed_at(self, role):
        """Когда сформирована выгрузка → (наивное время, откуда известно) или (None, '')."""
        name = self.files.get(role)
        if not name:
            return None, ''
        if name in self.formed:
            return self.formed[name], 'по описи выгрузок'
        p = self.paths.get(role)
        if p and os.path.exists(p):
            return datetime.datetime.fromtimestamp(os.path.getmtime(p)), 'по времени файла'
        return None, ''

    def skewed(self, *roles):
        """Сверка часов набора нашла сдвиг между этими выгрузками → описание или None."""
        names = {self.files.get(r) for r in roles} - {None}
        for c in self.skew:
            if names & set(c.get('sources') or []) or not names:
                return 'сверка часов набора данных нашла сдвиг %s ч между %s' % (
                    c.get('offset_hours'), ' и '.join(c.get('sources') or []))
        return None


def _cell(row, cols, field):
    i = cols.get(field)
    return row[i].strip() if i is not None and i < len(row) else ''


def load_folder(folder):
    src = Sources()
    src.origin = 'папка выгрузок %s' % show(folder)
    tables = []
    for fn in sorted(os.listdir(folder)):
        p = os.path.join(folder, fn)
        low = fn.lower()
        try:
            if low.endswith('.csv') or low.endswith('.txt'):
                sep = []
                tables.append((fn, read_csv(p, sep), p, sep[0]))
            elif low.endswith('.xlsx'):
                tables += [(n, rows, p, None) for n, rows in read_xlsx(p)]
        except (OSError, ValueError, KeyError):   # Z.Otkaz — ValueError: нечитаемый файл не берём
            continue
    for name, rows, path, razd in tables:
        if not rows:
            continue
        cols = columns(rows[0])
        role = role_of(cols)
        if role is None:
            continue
        signs = Z.znaki_stolbcov(rows[1:], razd) if role == 'sensors' else {}
        if role != 'sensors' and role not in src.files:
            src.files[role], src.paths[role] = name, path
        for n, r in enumerate(rows[1:], 2):
            ref = '%s:%d' % (name, n)
            c = lambda f: _cell(r, cols, f)  # noqa: E731
            if role == 'manifest':
                d = parse_dt(c('formed'))
                if c('file') and d:
                    src.formed[c('file')] = d
            elif role == 'maintenance':
                src.maintenance.append(OrderedDict([
                    ('ticket', c('ticket')), ('asset', c('asset')), ('kind', c('kind')), ('opened', c('opened')),
                    ('closed', c('closed')), ('reason', c('reason')), ('notes', c('notes')), ('ref', ref)]))
            elif role == 'assets':
                src.has_model = src.has_model or 'model' in cols
                src.assets.setdefault(c('asset'), OrderedDict([('name', c('name')), ('model', c('model')),
                                                               ('area', c('area')), ('ref', ref)]))
            elif role == 'downtime':
                src.downtime.append(OrderedDict([
                    ('asset', c('asset')), ('start', c('start')), ('end', c('end')), ('minutes', c('minutes')),
                    ('reason', c('reason')), ('comment', c('comment')), ('ref', ref)]))
            elif role == 'sensors':
                # значение по знаку дроби столбца («1,250» рядом с «0,875» — дробь); спорное без подсказки не
                # выбрасывается молча, а называется в разборе (проверка Fable 07.12)
                vals, spor = OrderedDict(), OrderedDict()
                for i, h in enumerate(rows[0]):
                    if i in cols.values() or i >= len(r) or not r[i].strip():
                        continue
                    try:
                        v = Z.chislo(r[i], signs.get(i))
                    except Z.Otkaz:
                        if len(Z.chteniya(r[i])) == 2:
                            spor[h.strip()] = r[i].strip()
                        continue
                    if v is not None:
                        vals[h.strip()] = v
                src.sensors.append(OrderedDict([('file', name), ('time', c('time')), ('asset', c('asset')),
                                                ('values', vals), ('disputed', spor), ('ref', ref)]))
    return src


def load_dataset(path):
    """Набор данных компании (договор consolidated-dataset) → те же поля, что из папки."""
    d = read_json(path)
    if d.get('contract_version') != DATASET_VERSION:
        raise Refusal(10, 'DATASET', say('Набор данных компании %s — версии %s, программа знает %s. Пересоберите набор '
                                         'командой модуля данных компании.' % (show(path), d.get('contract_version'),
                                                                               DATASET_VERSION)))
    src = Sources()
    src.origin = 'набор данных компании %s' % show(path)
    tabs = d.get('tabs') or {}
    for f in d.get('freshness') or []:
        when = parse_dt(f.get('formed'))
        if f.get('file') and when:
            src.formed[f['file']] = when.replace(tzinfo=None)

    def fname(row):
        return str(row.get('source_ref') or '').rsplit(':', 1)[0]

    for r in tabs.get('maintenance_work_orders') or []:
        src.files.setdefault('maintenance', fname(r))
        src.maintenance.append(OrderedDict([
            ('ticket', r.get('maintenance_wo') or ''), ('asset', r.get('asset_id') or r.get('asset_id_verbatim') or ''),
            ('kind', r.get('kind') or ''), ('opened', r.get('opened_at') or ''), ('closed', r.get('closed_at') or ''),
            ('reason', r.get('reason') or ''), ('notes', r.get('closeout_notes') or ''), ('ref', r.get('source_ref'))]))
    for r in tabs.get('assets') or []:
        src.has_model = True
        src.assets.setdefault(r.get('asset_id'), OrderedDict([
            ('name', r.get('description') or ''), ('model', r.get('model') or ''), ('area', r.get('area') or ''),
            ('ref', r.get('source_ref'))]))
    for r in tabs.get('downtime_events') or []:
        src.files.setdefault('downtime', fname(r))
        src.downtime.append(OrderedDict([
            ('asset', r.get('asset_id') or r.get('asset_id_verbatim') or ''), ('start', r.get('started_at') or ''),
            ('end', r.get('ended_at') or ''), ('minutes', r.get('minutes')), ('reason', r.get('reason_code') or ''),
            ('comment', r.get('comment') or ''), ('ref', r.get('source_ref'))]))
    for c in d.get('clock_checks') or []:
        if c.get('state') == 'skew':
            src.skew.append(c)
    return src


def find_sources(kv):
    """По порядку: exports=, своя папка выгрузок, набор данных компании, выгрузки отчёта цеха."""
    if kv.get('exports'):
        if not os.path.isdir(kv['exports']):
            raise Refusal(12, 'ENV', say('Папки с выгрузками нет: %s.' % show(kv['exports'])))
        return load_folder(kv['exports'])
    own = os.path.join(data_dir(), 'выгрузки')
    if os.path.isdir(own) and os.listdir(own):
        return load_folder(own)
    ds = os.path.join(mod_dir(DATA), 'набор.json')
    if os.path.exists(ds):
        return load_dataset(ds)
    shop = os.path.join(shop_dir(), 'выгрузки')
    if os.path.isdir(shop) and os.listdir(shop):
        return load_folder(shop)
    src = Sources()
    src.origin = 'выгрузок нет'
    return src


def file_age_days(formed, now_naive):
    if formed is None:
        return None
    return (now_naive.date() - formed.date()).days


def now_local(kv, tz):
    if kv.get('now'):
        d = parse_dt(kv['now'])
        if d is None:
            raise Refusal(11, 'USAGE', work('now= — время с поясом, например 2026-12-05T07:30:00+05:00.'))
        return (d if d.tzinfo else d.replace(tzinfo=tz)).astimezone(tz)
    return datetime.datetime.now(tz)
