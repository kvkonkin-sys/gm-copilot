# -*- coding: utf-8 -*-
"""Профиль для цеха. Общее — площадки, пояс, начало суток, смены, правило ночной смены, часы систем, ставка простоя,
название предприятия — берётся из общего профиля предприятия (договор enterprise-profile,
`_Моды/enterprise/profile.json`); поля там нет или профиля нет — из своего файла profile.json в папке данных модуля,
как до общего профиля. Своё у цеха — коды плановых остановок, коды «без причины», одобренные приведения
номенклатуры: они всегда в своём файле. Форма своего файла описана в README модуля.

Что держит код: пояс площадки по умолчанию не берётся — его называет человек; правило ночной смены («к суткам
начала» или «к суткам окончания») — тоже; у ставки простоя — дата, источник и срок годности, истёкшая ставка не
оценивает простой.
"""
import datetime
import os

from shoplib import common
from shoplib.soglasie import imya, otkaz, soglasie
from shoplib.common import (KB, Refusal, ask, data_dir, papka_moda, norm_hm, parse_date, parse_num, read_json, resolve_zone, say,
                            show, valid_hm, work, write_json)

PROFILE_FILE = 'profile.json'
PROFILE_VERSION = 1
RATE_DAYS = 90                     # срок годности ставки простоя по умолчанию, как у ставок Co-CFO
NIGHT = {'start': 'start', 'начала': 'start', 'начало': 'start', 'к суткам начала': 'start', 'старта': 'start',
         'end': 'end', 'окончания': 'end', 'окончание': 'end', 'конца': 'end', 'к суткам окончания': 'end'}
NIGHT_TEXT = {'start': 'ночная смена — к суткам начала', 'end': 'ночная смена — к суткам окончания'}
RATE_KINDS = {'confirmed': 'confirmed', 'подтверждена': 'confirmed', 'placeholder': 'placeholder',
              'условная': 'placeholder', 'заглушка': 'placeholder'}
DEFAULT_PPR =['ППР', 'ПЛАНОВЫЙ РЕМОНТ', 'ТО']
DEFAULT_UNCODED = ['прочее', 'прочие', 'другое', 'другое (указать)', 'без причины', 'other', '-', '—']
CLOCK_ROLES = ('downtime', 'output', 'maintenance', 'ncrs')
LOCAL_KEYS = ('ppr_codes', 'uncoded_codes', 'approved')     # своё у цеха: всегда в своём файле
SITE_FIELDS = ('time_zone', 'day_start', 'shifts', 'night_shift')
ROLE_SYSTEM = {'downtime': 'mes', 'output': 'mes', 'maintenance': 'cmms', 'ncrs': 'qms'}
# ключи своего «profile set» → ключи общего профиля предприятия
TO_ENTERPRISE = {'company': 'company', 'site': 'site', 'tz': 'tz', 'day_start': 'day_start', 'shifts': 'shifts',
                 'night_shift': 'night_shift', 'rate': 'rate.downtime', 'rate_date': 'rate.downtime.date',
                 'rate_source': 'rate.downtime.source', 'rate_kind': 'rate.downtime.state', 'rate_by': 'by'}


def profile_path():
    return os.path.join(data_dir(), PROFILE_FILE)


def enterprise_path():
    """Общий профиль предприятия: в базе знаний продукта, иначе запасная папка рабочей папки."""
    return os.path.join(papka_moda(KB, 'enterprise'), 'profile.json')


def uses_enterprise(pr):
    return bool((pr.get('_sources') or {}).get('enterprise'))


def _rate_from_enterprise(r):
    """Ставка простоя общего профиля → запись ставки цеха (руб/ч, дата, срок в днях, источник, условная или нет)."""
    out = {'rub_per_hour': r['value'], 'source': r.get('source'), 'confirmed_by': r.get('by'),
           'kind': 'confirmed' if r.get('state') == 'confirmed' and imya(r.get('by')) else 'placeholder'}
    d = parse_date(r.get('date') or '')
    if d:
        out['date'] = d.isoformat()
        until = parse_date(r.get('valid_until') or '')
        out['valid_days'] = (until - d).days if until else RATE_DAYS
        if r.get('state') == 'expired' or out['valid_days'] <= 0:  # 0 читался бы как «срок по умолчанию»
            out['valid_days'] = -1          # снята человеком — то же, что истекла
    return out


def merge_enterprise(own, ent):
    """Свой профиль цеха + общий профиль предприятия: общее — из общего, где оно задано; иначе — своё."""
    pr = dict(own)
    pr['sites'] = {k: dict(v) for k, v in (own.get('sites') or {}).items()}
    fields = []
    if ent.get('company'):
        pr['company'] = ent['company']
        fields.append('предприятие')
    if ent.get('default_site'):
        pr['default_site'] = ent['default_site']
    for site, es in (ent.get('sites') or {}).items():
        s = pr['sites'].setdefault(site, {})
        for f in SITE_FIELDS:
            if es.get(f):
                s[f] = es[f]
                fields.append('%s площадки «%s»' % ({'time_zone': 'пояс', 'day_start': 'начало суток',
                                                     'shifts': 'смены', 'night_shift': 'ночная смена'}[f], site))
        for role, cat in ROLE_SYSTEM.items():
            z = ((ent.get('systems') or {}).get(cat) or {}).get('zone')
            if z:
                s.setdefault('source_clocks', {})[role] = z
    r = (ent.get('rates') or {}).get('downtime') or {}
    if r.get('value') is not None:
        pr['downtime_rate'] = _rate_from_enterprise(r)
        fields.append('ставка простоя')
    pr['_sources'] = {'enterprise': enterprise_path(), 'own': profile_path(), 'fields': fields}
    return pr


def empty():
    return {'profile_version': PROFILE_VERSION, 'company': None, 'default_site': None, 'sites': {},
            'downtime_rate': None, 'ppr_codes': list(DEFAULT_PPR), 'uncoded_codes': list(DEFAULT_UNCODED),
            'approved': {}}


def load_own():
    p = profile_path()
    if not os.path.exists(p):
        return empty()
    try:
        pr = read_json(p)
    except (OSError, ValueError):
        pr = None
    if not isinstance(pr, dict):     # испорчен или поверх записан чужой файл: понятный отказ, а не сбой
        raise Refusal(10, 'PROFILE', say(
            'Профиль цеха испорчен — его нельзя прочитать. Ничего не посчитано. Если есть копия профиля, верните '
            'её; если нет — настройки цеха (пояс, начало суток, смены, ставку простоя) нужно назвать заново.',
            'Для того, кто ведёт модуль (человеку не пересказывай): файл профиля — %s. Больше ничего не делай: '
            'профиль сам не переписывай и свои файлы в папку цеха не клади.\n' % show(p)))
    base = empty()
    base.update(pr)
    return base


def load():
    """Профиль для счёта: общий профиль предприятия поверх своего файла; общего нет — свой файл, как раньше."""
    own = load_own()
    e = enterprise_path()
    if not os.path.exists(e):
        common.SETTER = 'shop.py profile set'
        return own
    try:
        ent = read_json(e)
    except (OSError, ValueError) as err:
        raise Refusal(10, 'PROFILE', say('Профиль предприятия %s не читается (%s). Ничего не посчитано.' % (
            show(e), type(err).__name__)))
    common.ENTERPRISE_SET = common.enterprise_set()
    common.SETTER = common.ENTERPRISE_SET
    return merge_enterprise(own, ent if isinstance(ent, dict) else {})


def save(pr):
    """Записать свой файл цеха. При общем профиле — только своё у цеха (коды и приведения): общее правит профиль
    предприятия."""
    p = profile_path()
    os.makedirs(os.path.dirname(p), exist_ok=True)
    if uses_enterprise(pr):
        own = load_own()
        for k in LOCAL_KEYS:
            own[k] = pr.get(k)
        write_json(p, own)
    else:
        write_json(p, {k: v for k, v in pr.items() if k != '_sources'})
    return p


def enterprise_redirect(args):
    """«profile set» с общими ключами при общем профиле → команда записи в профиль предприятия (или None)."""
    shared, rest = [], []
    for a in args:
        k = a.split('=', 1)[0]
        if k in TO_ENTERPRISE:
            shared.append('%s=%s' % (TO_ENTERPRISE[k], a.split('=', 1)[1]) if '=' in a else a)
        elif k.startswith('clock.') and ROLE_SYSTEM.get(k[6:]):
            shared.append('system.%s.zone=%s' % (ROLE_SYSTEM[k[6:]], a.split('=', 1)[1]))
        elif k == 'rate_days':
            shared.append('rate.downtime.until=<дата: дата ставки + %s дн.>' % a.split('=', 1)[1])
        else:
            rest.append(a)
    if not shared:
        return None
    cmd = common.ENTERPRISE_SET or common.enterprise_set()
    if cmd:
        t = ('Площадки, пояс, смены, часы систем и ставку простоя ведёт общий профиль предприятия (%s). Запиши туда: '
             '%s %s' % (show(enterprise_path()), cmd, ' '.join(shared)))
    else:
        t = ('Площадки, пояс, смены, часы систем и ставку простоя ведёт общий профиль предприятия (%s), а его '
             'программы в наборе нет — скажи человеку, что это записывается в профиль предприятия, и остановись.' %
             show(enterprise_path()))
    if rest:
        t += '\nОстальное — своё у цеха: shop.py profile set %s' % ' '.join(rest)
    return t + '\nПотом повтори прежнюю команду цеха.'


def site_name(pr, wanted=None):
    if wanted:
        return wanted
    if pr.get('default_site'):
        return pr['default_site']
    if len(pr.get('sites') or {}) == 1:
        return next(iter(pr['sites']))
    return None


def missing_question(pr, site, then, shift_hint=None):
    """Первое, чего не хватает для отчёта, — вопросом человеку (по одному). None — всё есть."""
    if not site:
        return ask('Как называется площадка (цех, производство), по которой строим утренний отчёт? Имя пойдёт в названия '
                   'файлов отчёта.', 'site', then)
    s = (pr.get('sites') or {}).get(site) or {}
    if not s.get('time_zone'):
        return ask('В каком часовом поясе работает площадка «%s»? Можно городом («Екатеринбург»), смещением от '
                   'Москвы («МСК+2») или именем пояса («Asia/Yekaterinburg»). Без пояса сутки и смены не '
                   'посчитать, а угадывать его я не буду.' % site, 'tz', then)
    if not s.get('day_start'):
        hint = (' В выгрузке выпуска смены начинаются в %s.' % ' и '.join(shift_hint)) if shift_hint else ''
        return ask('Во сколько начинаются производственные сутки на площадке «%s» (например, 08:00)?%s' % (
            site, hint), 'day_start', then)
    if not s.get('night_shift'):
        return ask('Смена, которая переходит через полночь, относится к суткам, в которые она началась, или к '
                   'суткам, в которые закончилась? Ответьте одним словом: «начала» или «окончания».',
                   'night_shift', then)
    return None


def apply_set(pr, kv):
    """profile set ключ=значение … → (профиль, что изменено). Неверное значение — отказ с переспросом."""
    changed = []
    site = kv.get('site') or site_name(pr)
    if 'company' in kv:
        pr['company'] = kv['company']
        changed.append('предприятие: %s' % kv['company'])
    if kv.get('site'):
        pr.setdefault('sites', {}).setdefault(site, {})
        if not pr.get('default_site'):
            pr['default_site'] = site
        changed.append('площадка: %s' % site)
    site_keys = [k for k in kv if k in ('tz', 'day_start', 'shifts', 'night_shift') or k.startswith('clock.')]
    if site_keys and not site:
        raise Refusal(10, 'SITE', work('Площадка не задана: добавь в команду site=<имя площадки> (спроси человека, '
                                       'если имени нет).'))
    s = pr.setdefault('sites', {}).setdefault(site, {}) if site_keys else None
    if 'tz' in kv:
        z = resolve_zone(kv['tz'])
        if not z:
            raise Refusal(10, 'TZ', ask('Не понял пояс «%s». Назовите город площадки, смещение от Москвы '
                                        '(«МСК+2») или имя пояса («Asia/Yekaterinburg»).' % kv['tz'], 'tz',
                                        'повтори команду, которая спросила пояс'))
        s['time_zone'] = z
        changed.append('пояс площадки %s: %s' % (site, z))
    if 'day_start' in kv:
        if not valid_hm(kv['day_start']):
            raise Refusal(10, 'DAYSTART', ask('Начало суток нужно временем ЧЧ:ММ, например 08:00. Во сколько '
                                              'начинаются производственные сутки?', 'day_start',
                                              'повтори команду, которая спросила начало суток'))
        s['day_start'] = norm_hm(kv['day_start'])
        changed.append('сутки с %s' % s['day_start'])
    if 'shifts' in kv:
        sh = [x.strip() for x in kv['shifts'].replace(';', ',').split(',') if x.strip()]
        if not sh or not all(valid_hm(x) for x in sh):
            raise Refusal(10, 'SHIFTS', work('Смены — начала через запятую, ЧЧ:ММ: shifts=08:00,20:00.'))
        s['shifts'] = sorted({norm_hm(x) for x in sh})
        changed.append('смены: %s' % ', '.join(s['shifts']))
    if 'night_shift' in kv:
        v = NIGHT.get(kv['night_shift'].strip().lower())
        if not v:
            raise Refusal(10, 'NIGHT', ask('Ответьте одним словом: ночная смена относится к суткам «начала» или '
                                           '«окончания»?', 'night_shift',
                                           'повтори команду, которая спросила про ночную смену'))
        s['night_shift'] = v
        changed.append(NIGHT_TEXT[v])
    for k in kv:
        if k.startswith('clock.'):
            role = k[6:]
            if role not in CLOCK_ROLES:
                raise Refusal(11, 'USAGE', work('clock.<выгрузка>: одна из %s.' % ', '.join(CLOCK_ROLES)))
            v = kv[k].strip()
            z = 'local' if v.lower() in ('local', 'местное', 'местный') else resolve_zone(v)
            if not z:
                raise Refusal(10, 'TZ', work('Пояс часов выгрузки «%s» не понят: local, UTC или имя пояса.' % v))
            s.setdefault('source_clocks', {})[role] = z
            changed.append('часы выгрузки %s: %s' % (role, z))
    if any(k.startswith('rate') for k in kv):
        r = pr.get('downtime_rate') or {}
        if 'rate' in kv:
            v = parse_num(kv['rate'])
            if v is None or v <= 0:
                raise Refusal(10, 'RATE', work('Ставка простоя — число рублей в час, больше нуля: rate=12000.'))
            if v != r.get('rub_per_hour'):
                r.pop('confirmed_by', None)     # новое значение подтверждает тот, кто его назвал, а не прежний
            r['rub_per_hour'] = v
        if 'rate_date' in kv:
            d = parse_date(kv['rate_date'])
            if not d:
                raise Refusal(10, 'RATE', work('Дата ставки — ГГГГ-ММ-ДД или ДД.ММ.ГГГГ.'))
            r['date'] = d.isoformat()
        if 'rate_source' in kv:
            r['source'] = kv['rate_source']
        want = None
        if 'rate_kind' in kv:
            want = RATE_KINDS.get(kv['rate_kind'].strip().lower())
            if not want:
                raise Refusal(10, 'RATE', work('rate_kind — confirmed (подтверждена) или placeholder (условная).'))
        if 'rate_days' in kv:
            v = parse_num(kv['rate_days'])
            if v is None or v <= 0:
                raise Refusal(10, 'RATE', work('Срок годности ставки — число дней: rate_days=90.'))
            r['valid_days'] = int(v)
        if 'rate_by' in kv and imya(kv['rate_by']):
            r['confirmed_by'] = kv['rate_by']
        # подтверждена — только с именем того, кто подтвердил; без имени — условная (вопрос об имени задаёт shop.py)
        if not imya(r.get('confirmed_by')):
            r.pop('confirmed_by', None)
            r['kind'] = 'placeholder'
        elif want:
            r['kind'] = want
        elif 'rate_by' in kv or not r.get('kind'):
            r['kind'] = 'confirmed'
        r.setdefault('valid_days', RATE_DAYS)
        pr['downtime_rate'] = r
        changed.append('ставка простоя: дата %s, источник %s, %s' % (
            r.get('date') or 'не указана', r.get('source') or 'не указан',
            'условная, не подтверждена' if r['kind'] == 'placeholder' else 'подтверждена (%s)' % r['confirmed_by']))
    for k, field in (('ppr_codes', 'ppr_codes'), ('uncoded_codes', 'uncoded_codes')):
        if k in kv:
            pr[field] = [x.strip() for x in kv[k].split(',') if x.strip()]
            changed.append('%s: %s' % (k, ', '.join(pr[field])))
    unknown = [k for k in kv if k not in ('company', 'site', 'tz', 'day_start', 'shifts', 'night_shift', 'rate',
                                           'rate_date', 'rate_source', 'rate_kind', 'rate_days', 'rate_by',
                                           'ppr_codes', 'uncoded_codes') and not k.startswith('clock.')]
    if unknown:
        raise Refusal(11, 'USAGE', work('Неизвестные ключи профиля: %s. Ключи — в README модуля.' % ', '.join(unknown)))
    return pr, changed


def rate_name_question(pr, kv):
    """После «profile set» со ставкой: человек хотел подтвердить ставку, а имени нет или это не имя — вопрос об имени
    (ставка уже записана условной). None — спрашивать нечего."""
    r = pr.get('downtime_rate') or {}
    asked = 'rate_by' in kv or RATE_KINDS.get(str(kv.get('rate_kind') or '').strip().lower()) == 'confirmed'
    if not asked or r.get('kind') == 'confirmed':
        return None
    bad = kv.get('rate_by')
    return ask('Кто подтвердил ставку простоя? Назовите фамилию и имя%s. Пока имени нет, ставка не подтверждена.' % (
        (' — «%s» не имя' % bad) if bad else ''), 'rate_by', NEXT_DAY_TEXT)


NEXT_DAY_TEXT = 'повтори shop.py day'


def approve(pr, kv):
    """Одобренное приведение номенклатуры: from=<как в выгрузке> to=<код справочника> answer=<слова человека>
    by=<кто подтвердил>. Одобрено — только голое «да» и имя; «нет» — ничего не записано; остальное — переспросить.
    → (профиль или None, слово: 'yes' | 'no')."""
    frm, to, by, said = kv.get('from'), kv.get('to'), kv.get('by'), kv.get('answer')
    if not (frm and to):
        raise Refusal(11, 'USAGE', work('profile approve from=<как в выгрузке> to=<код номенклатуры> answer=@otvet '
                                        'by=@by'))
    again = 'shop.py profile approve from=@from to=@to answer=@otvet by=@by'
    if said is None:
        raise Refusal(10, 'ANSWER', work('Нет слов человека: запиши его ответ на вопрос «%s» и «%s» — одна позиция?» '
                                         'дословно своим инструментом записи файла в .backlog/vvod/otvet.txt и '
                                         'повтори: %s' % (frm, to, again)))
    if otkaz(said):
        return None, 'no'
    if not soglasie(said):
        raise Refusal(10, 'ASK', ask('«%s» и «%s» — одна позиция? Ответьте одним словом: «да» или «нет».' % (frm, to),
                                     'otvet', NEXT_DAY_TEXT, command=again))
    if not imya(by):
        raise Refusal(10, 'BY', ask('Кто подтверждает, что «%s» и «%s» — одна позиция? Назовите фамилию и имя.' % (
            frm, to), 'by', NEXT_DAY_TEXT, command=again))
    pr.setdefault('approved', {})[frm] = {'to': to, 'by': by, 'at': datetime.date.today().isoformat()}
    return pr, 'yes'


def resolve_rate(pr, run_day):
    """Ставка простоя на день прогона → (руб/ч или None, источник, пояснение). Значение ставки наружу не идёт."""
    r = pr.get('downtime_rate') or {}
    v = r.get('rub_per_hour')
    if not v:
        return None, 'unset', 'ставки простоя в профиле нет'
    if not r.get('date'):
        return None, 'undated', 'у ставки простоя нет даты — простой не оценён'
    d = parse_date(r['date'])
    if d is None:
        return None, 'undated', 'дата ставки простоя не читается — простой не оценён'
    if d > run_day:
        return None, 'future', 'дата ставки простоя (%s) позже сегодняшней — ставке не доверяю, простой не оценён' % (
            d.strftime('%d.%m.%Y'))
    days = int(r.get('valid_days') or RATE_DAYS)
    until = d + datetime.timedelta(days=days)
    if run_day > until:
        return None, 'expired', 'срок годности ставки простоя истёк (действовала %d дн.)' % days
    src = r.get('source') or 'источник не указан'
    if r.get('kind') == 'placeholder':
        return v, 'placeholder', 'ставка простоя условная, не подтверждена (%s)' % src
    if not imya(r.get('confirmed_by')):
        return v, 'placeholder', 'ставка простоя условная: кто подтвердил, не названо (%s)' % src
    return v, 'confirmed', 'ставка простоя подтверждена (%s%s)' % (
        src, ', ' + r['confirmed_by'] if r.get('confirmed_by') else '')


def summary(pr):
    """Профиль словами: что есть и чего не хватает, и откуда взято."""
    srcs = pr.get('_sources') or {}
    if srcs.get('enterprise'):
        lines = ['Настройки цеха — из общего профиля предприятия (%s): %s; своё у цеха (коды остановок, приведения '
                 'номенклатуры) и то, чего в общем профиле нет, — из своего файла %s' % (
                     show(srcs['enterprise']), ', '.join(srcs.get('fields') or []) or 'пока ничего',
                     show(profile_path()))]
    else:
        lines = ['Профиль цеха: %s (общего профиля предприятия нет — всё из своего файла)' %
                 profile_path().replace(os.sep, '/')]
    lines.append('Предприятие: %s' % (pr.get('company') or 'не задано'))
    if not pr.get('sites'):
        lines.append('Площадок нет.')
    for name, s in (pr.get('sites') or {}).items():
        lines.append('Площадка «%s»%s: пояс %s; сутки с %s; смены %s; %s' % (
            name, ' (по умолчанию)' if name == pr.get('default_site') else '',
            s.get('time_zone') or 'НЕ ЗАДАН', s.get('day_start') or 'НЕ ЗАДАНО',
            ', '.join(s.get('shifts') or []) or 'не заданы (берутся из выгрузки выпуска)',
            NIGHT_TEXT.get(s.get('night_shift'), 'правило ночной смены НЕ ЗАДАНО')))
    r = pr.get('downtime_rate')
    if r:
        lines.append('Ставка простоя: есть; дата %s; срок годности %s дн.; источник %s; %s' % (
            r.get('date') or 'НЕ УКАЗАНА', r.get('valid_days', RATE_DAYS), r.get('source') or 'не указан',
            'условная, не подтверждена' if r.get('kind') == 'placeholder' else 'подтверждена'))
    else:
        lines.append('Ставка простоя: нет — простой в рублях не оценивается.')
    lines.append('Коды плановых остановок (ППР): %s' % ', '.join(pr.get('ppr_codes') or []))
    lines.append('Одобренных приведений номенклатуры: %d' % len(pr.get('approved') or {}))
    return '\n'.join(lines)
