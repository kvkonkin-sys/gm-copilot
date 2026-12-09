# -*- coding: utf-8 -*-
"""«Предприятие сегодня» — модель страницы из записей модулей производства (договор factory-today).

Модель только читает записи программ, каждую по её договору: сутки цеха, поломки, реестр качества и деньги брака,
запросы, КП и эффекты КП, выбор поставщика и предложения, деньги производства у финансов, профиль предприятия.
Файлы, которые пишет модель (входы акта, zapros.json, карточки, извлечения), не читаются никогда. Связи — только по
ссылкам в самих записях: номер акта, файл записи, станок и сутки, номер запроса. Вид страницы — в zavod_vid.py.
"""
import datetime
import glob
import json
import os
import re

from . import common
from . import razbor as Z
from .common import KB, today, zony_ploshchadok

CONTRACT = 'factory-today'
VERSION = '3'  # 3 — отметка об уведомлении и «окно неизвестно» у актов, отказ заказчика у КП, учёт ответов
#   поставщиков, поломки раньше недели; 2 — составляющие OEE и «стоят к концу суток» у суток цеха, срок уведомления
SROK = {'shop_days': 3, 'finance': 7}      # дней; остальным источникам — SROK_OBYCHNO
SROK_OBYCHNO = 30
NOW = None                                 # тесты ставят своё «сейчас» (datetime с поясом)
ZONY = {}                                  # площадка → пояс (tzinfo) из профиля предприятия; заполняет collect()

# ключ → (имя словами, модуль, части пути, где искали словами)
ISTOCHNIKI = (
    ('profile', 'профиль предприятия', 'enterprise', ('profile.json',), 'профиль предприятия'),
    ('shop_days', 'записи суток цеха', 'shop-floor', ('цех', 'дни', '*.json'),
     'записи суток в папке данных утреннего отчёта цеха'),
    ('breakdowns', 'записи поломок', 'shop-floor', ('цех', 'поломки', '*.json'),
     'записи разбора поломок в папке данных утреннего отчёта цеха'),
    ('acts', 'акты о несоответствии', 'quality', ('реестр', '*.json'), 'реестр актов в папке данных качества'),
    ('scrap_money', 'деньги брака по актам', 'quality', ('effekt', 'akt-*.json'),
     'записи денег брака в папке данных качества'),
    ('inquiries', 'запросы заказчиков', 'sales', ('запросы', '*', 'форма.json'), 'формы запросов в папке продаж'),
    ('quotes', 'КП', 'sales', ('запросы', '*', 'кп.json'), 'записи КП в папке продаж'),
    ('quote_money', 'ожидаемая выручка по КП', 'sales', ('запросы', '*', 'эффект.json'),
     'записи ожидаемой выручки в папке продаж'),
    ('supply', 'выбор поставщика', 'supply', ('*', 'выбор.json'), 'записи выбора в папке запросов поставщикам'),
    ('bids', 'предложения поставщиков', 'supply', ('*', 'предложение-*.json'),
     'разобранные предложения в папке запросов поставщикам'),
    ('requests', 'учёт ответов поставщиков', 'supply', ('*', 'учёт.json'),
     'записи учёта ответов в папке запросов поставщикам'),
    ('finance', 'деньги производства у финансов', 'co-cfo', ('расчёты', 'производство-*.json'),
     'отчёты «деньги производства» в папке финансов компании'),
)
IMYA = {k: n for k, n, _m, _p, _w in ISTOCHNIKI}
RX_PREDLOZHENIE = re.compile(r'^предложение-\d{10}(?:\d{2})?\.json$')   # прежние версии «-<n>» — история, не берутся


# ---------------------------------------------------------------- время

def now():
    return NOW or datetime.datetime.now().astimezone()


def parse_ts(v):
    """Время с поясом → datetime; дата → date; иначе None."""
    if not isinstance(v, str):
        return None
    s = v.strip()
    if re.match(r'^\d{4}-\d{2}-\d{2}$', s):
        try:
            return datetime.date.fromisoformat(s)
        except ValueError:
            return None
    if not re.match(r'^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}', s):
        return None
    try:
        t = datetime.datetime.fromisoformat(s.replace('Z', '+00:00'))
    except ValueError:
        return None
    return t if t.tzinfo else None


def day_of(v):
    t = parse_ts(v)
    if isinstance(t, datetime.datetime):
        return t.date()
    return t


def zona(site):
    """Пояс площадки записи (tzinfo) по профилю предприятия; площадка или её пояс неизвестны — None."""
    return ZONY.get(site) if isinstance(site, str) else None


def from_future(v, site=None):
    """Из будущего — по правилу набора (razbor.iz_budushchego): время с поясом — позже «сейчас» с запасом 5 минут;
    дата без часов — позже сегодняшней даты по поясу площадки записи, а площадка или её пояс неизвестны — позже
    сегодняшней даты в UTC+14. Машина по Москве (+03), площадка по Самаре (+04): с 23:00 до 24:00 по машине запись
    площадки на её «сегодня» — не из будущего (учебное предприятие 07.12 краснело)."""
    t = parse_ts(v)
    if t is None:
        return False
    return Z.iz_budushchego(t, zona(site), NOW or common.NOW or common.TODAY)


# ---------------------------------------------------------------- поиск и чтение записей

def module_dirs(module):
    out = []
    for p in (os.path.join(KB, '_Моды', module), '.' + module):
        if os.path.isdir(p) and os.path.normcase(os.path.abspath(p)) not in [os.path.normcase(os.path.abspath(x))
                                                                              for x in out]:
            out.append(p)
    return out


def files(module, parts):
    out, seen = [], set()
    for d in module_dirs(module):
        for f in sorted(glob.glob(os.path.join(d, *parts))):
            if parts[-1].startswith('предложение-') and not RX_PREDLOZHENIE.match(os.path.basename(f)):
                continue
            n = os.path.normcase(os.path.abspath(f))
            if n not in seen and os.path.isfile(f):
                seen.add(n)
                out.append(f)
    return out


def rel(p):
    try:
        r = os.path.relpath(p)
        if not r.startswith('..'):
            p = r
    except ValueError:
        pass
    return p.replace(os.sep, '/')


def same_file(a, b):
    return os.path.normcase(os.path.abspath(a)) == os.path.normcase(os.path.abspath(b))


def read(f):
    """→ (запись, None) или (None, почему не взята)."""
    try:
        with open(f, encoding='utf-8-sig') as fh:
            z = json.load(fh)
    except ValueError:
        return None, 'файл испорчен: не читается как запись'
    except OSError as e:
        return None, 'файл не открывается: %s' % type(e).__name__
    if not isinstance(z, dict):
        return None, 'файл — не запись по форме набора'
    return z, None


def major(v):
    return str(v).split('+')[0]


def need(z, fields):
    """Нет обязательных полей договора → строка «нет полей: …», иначе None."""
    net = [p for p in fields if z.get(p) in (None, '')]
    return ('нет обязательных полей формы записи: %s' % ', '.join(net)) if net else None


# ---------------------------------------------------------------- разбор по договорам

def chk_profile(z):
    if major(z.get('contract_version')) != '1':
        return 'версия профиля %s — читаю 1' % z.get('contract_version')
    return None


def chk_day(z):
    if z.get('contract') not in (None, 'pulse-day-record'):
        return 'запись другой формы: «%s»' % z.get('contract')
    if major(z.get('contract_version')) != '1':
        return 'версия записи суток %s — читаю 1' % z.get('contract_version')
    bad = need(z, ('record_key', 'site', 'production_day', 'run_timestamp'))
    if bad:
        return bad
    if day_of(z.get('production_day')) is None:
        return 'сутки «%s» — не дата' % z.get('production_day')
    if not isinstance(z.get('loss_rub'), dict) or 'data_complete' not in z:
        return 'нет обязательных полей формы записи: loss_rub, data_complete'
    for k in ('production_day', 'run_timestamp', 'data_as_of'):
        if from_future(z.get(k), z.get('site')):
            return '%s %s — из будущего: записи не доверяю' % (k, z.get(k))
    return None


def chk_breakdown(z):
    if major(z.get('contract_version')) != '3':
        return 'версия записи поломки %s — читаю 3' % z.get('contract_version')
    bad = need(z, ('site', 'asset_id', 'started_at', 'production_day', 'diagnosis_state', 'technician_step'))
    if bad:
        return bad
    if not isinstance(parse_ts(z.get('started_at')), datetime.datetime):
        return 'начало остановки «%s» без пояса или не читается' % z.get('started_at')
    for k in ('started_at', 'ended_at', 'production_day'):
        if from_future(z.get(k), z.get('site')):
            return '%s %s — из будущего: записи не доверяю' % (k, z.get(k))
    return None


def chk_act(z):
    if major(z.get('contract_version')) not in ('1', '2'):
        return 'версия строки реестра %s — читаю 1 и 2' % z.get('contract_version')
    bad = need(z, ('record_key', 'ncr_ref', 'site', 'found_at', 'status'))
    if bad:
        return bad
    for k in ('found_at', 'last_written_at', 'first_recorded_at', 'notified_at'):
        if from_future(z.get(k), z.get('site')):
            return '%s %s — из будущего: записи не доверяю' % (k, z.get(k))
    return None


def chk_scrap(z):
    if z.get('contract') not in (None, 'ncr-effect'):
        return 'запись другой формы: «%s»' % z.get('contract')
    if major(z.get('contract_version')) != '1':
        return 'версия денег брака %s — читаю 1' % z.get('contract_version')
    bad = need(z, ('istochnik', 'site', 'data', 'sostoyanie', 'currency'))
    if bad:
        return bad
    if not str(z['istochnik']).startswith('akt:'):
        return 'источник «%s» — не акт' % z['istochnik']
    if z.get('summa') is not None and not isinstance(z.get('summa'), (int, float)):
        return 'сумма — не число'
    if from_future(z.get('data'), z.get('site')):
        return 'дата находки %s — из будущего: записи не доверяю' % z.get('data')
    return None


def chk_inquiry(z):
    if str(z.get('contract_version')) != '7+ru.1':
        return 'версия формы запроса %s — читаю 7+ru.1' % z.get('contract_version')
    bad = need(z, ('ref', 'site', 'received_at'))
    if bad:
        return bad
    if from_future(z.get('received_at'), z.get('site')):
        return 'запрос получен %s — из будущего: записи не доверяю' % z.get('received_at')
    return None


def chk_quote(z):
    if z.get('contract') not in (None, 'quote') or major(z.get('contract_version')) != '1':
        return 'запись КП другой формы или версии: %s %s' % (z.get('contract'), z.get('contract_version'))
    if not z.get('ref') or not isinstance(z.get('revisions'), list):
        return 'нет обязательных полей формы записи: ref, revisions'
    for r in z['revisions']:
        if isinstance(r, dict) and from_future(r.get('at'), z.get('site')):
            return 'редакция %s от %s — из будущего: записи не доверяю' % (r.get('rev'), r.get('at'))
        for k, slovo in (('released', 'выпущена'), ('ordered', 'заказ по ней получен'), ('refused', 'заказчик отказался')):
            sob = r.get(k) if isinstance(r, dict) else None
            if isinstance(sob, dict) and from_future(sob.get('at'), z.get('site')):
                return 'редакция %s %s %s — из будущего: записи не доверяю' % (r.get('rev'), slovo, sob.get('at'))
    return None


def chk_effect(z):
    if z.get('contract') not in (None, 'quote-effect') or major(z.get('contract_version')) != '1':
        return 'эффект КП другой формы или версии: %s %s' % (z.get('contract'), z.get('contract_version'))
    bad = need(z, ('istochnik', 'vid', 'sostoyanie', 'currency'))
    if bad:
        return bad
    if not isinstance(z.get('varianty'), list):
        return 'нет вариантов по количеству'
    for k in ('as_of', 'written_at'):
        if from_future(z.get(k), z.get('site')):
            return '%s %s — из будущего: записи не доверяю' % (k, z.get(k))
    return None


def chk_choice(z):
    if major(z.get('contract_version')) != '1':
        return 'версия записи выбора %s — читаю 1' % z.get('contract_version')
    bad = need(z, ('event_ref', 'decision', 'decided_by', 'decided_at'))
    if bad:
        return bad
    if from_future(z.get('decided_at'), z.get('site')):
        return 'решение %s — из будущего: записи не доверяю' % z.get('decided_at')
    return None


def chk_bid(z):
    if major(z.get('contract_version')) != '1':
        return 'версия предложения %s — читаю 1' % z.get('contract_version')
    return need(z, ('event_ref', 'bid_ref', 'supplier_inn'))


def chk_tracking(z):
    if z.get('contract') not in (None, 'supplier-bid') or major(z.get('contract_version')) != '1':
        return 'учёт ответов другой формы или версии: %s %s' % (z.get('contract'), z.get('contract_version'))
    bad = need(z, ('event_ref', 'written_at'))
    if bad:
        return bad
    if not isinstance(z.get('suppliers'), list):
        return 'нет списка поставщиков (suppliers)'
    for k in ('written_at', 'rfq_issued_at'):
        if from_future(z.get(k), z.get('site')):
            return '%s %s — из будущего: записи не доверяю' % (k, z.get(k))
    return None


def bid_future(z):
    """Дата получения предложения из будущего: по договору supplier-bid предложение остаётся, не используется дата."""
    return z.get('received_at_from_future') is True or from_future(z.get('received_at'), z.get('site'))


def chk_finance(z):
    if z.get('id') != 'производство' or z.get('вид') != 'proizv':
        return 'не отчёт «деньги производства»'
    if day_of(z.get('дата')) is None or not isinstance(z.get('итоги'), dict) or not isinstance(z.get('записи'), list):
        return 'нет полей отчёта: дата, итоги, записи'
    if from_future(z.get('дата')):
        return 'отчёт от %s — из будущего: не доверяю' % z.get('дата')
    return None


PROVERKA = {'profile': chk_profile, 'shop_days': chk_day, 'breakdowns': chk_breakdown, 'acts': chk_act,
            'scrap_money': chk_scrap, 'inquiries': chk_inquiry, 'quotes': chk_quote, 'quote_money': chk_effect,
            'supply': chk_choice, 'bids': chk_bid, 'requests': chk_tracking, 'finance': chk_finance}


def as_of(key, z):
    """Дата, на которую верна запись: по ней — свежесть источника."""
    if key == 'shop_days':
        return day_of(z.get('production_day'))
    if key == 'breakdowns':
        return day_of(z.get('ended_at')) or day_of(z.get('started_at'))
    if key == 'acts':
        return day_of(z.get('last_written_at')) or day_of(z.get('found_at'))
    if key == 'scrap_money':
        return day_of(z.get('data'))
    if key == 'inquiries':
        return day_of(z.get('received_at'))
    if key == 'quotes':
        dd = [d for d in (day_of(r.get('at')) for r in z.get('revisions') or [] if isinstance(r, dict)) if d]
        return max(dd) if dd else None
    if key == 'quote_money':
        return day_of(z.get('as_of')) or day_of(z.get('written_at'))
    if key == 'supply':
        return day_of(z.get('decided_at'))
    if key == 'bids':
        return None if bid_future(z) else day_of(z.get('received_at'))
    if key == 'requests':
        return day_of(z.get('written_at'))
    if key == 'finance':
        return day_of(z.get('дата'))
    return None


def collect():
    """Все источники → ({ключ: [(файл, запись)]}, строки sources[], not_taken[])."""
    vzyato, sources, ne = {}, [], []
    ZONY.clear()
    for key, name, module, parts, where in ISTOCHNIKI:
        took, bad, notes = [], 0, []
        for f in files(module, parts):
            z, why = read(f)
            why = why or PROVERKA[key](z)
            if why:
                bad += 1
                ne.append({'source': name, 'file': rel(f), 'why': why})
                continue
            took.append((f, z))
            if key == 'bids' and bid_future(z):
                notes.append('предложение %s: дата получения %s позже сегодняшней — дата не принята, '
                             'предложение учтено' % (z['bid_ref'], fmt_ts(z.get('received_at'))))
        if key == 'profile' and took:      # профиль — первый источник: по его поясам судят даты остальных
            ZONY.update(zony_ploshchadok(took[0][1]))
        if key == 'shop_days':
            took, bad = _one_per_key(took, ne, name, bad)
        vzyato[key] = took
        dd = [d for d in (as_of(key, z) for _f, z in took) if d]
        last = max(dd) if dd else None
        srok = SROK.get(key, SROK_OBYCHNO)
        state = 'empty' if not took else (
            'stale' if key != 'profile' and last and (today() - last).days > srok else 'ok')
        sources.append({'key': key, 'name': name, 'state': state, 'records': len(took),
                        'as_of': last.isoformat() if last else None, 'where': where, 'not_taken': bad,
                        'notes': notes, 'srok_days': None if key == 'profile' else srok})
    return vzyato, sources, ne


def _one_per_key(took, ne, name, bad):
    """Две записи суток с одним ключом (файл скопировали руками) — назвать обе, не брать ни одну (договор)."""
    by = {}
    for f, z in took:
        by.setdefault(z['record_key'], []).append((f, z))
    out = []
    for k, zz in by.items():
        if len(zz) > 1:
            for f, _z in zz:
                bad += 1
                ne.append({'source': name, 'file': rel(f), 'why': 'две записи «%s» — не беру ни одну' % k})
        else:
            out.append(zz[0])
    return out, bad


# ---------------------------------------------------------------- сборка модели

def build():
    """Модель страницы по договору factory-today."""
    V, sources, not_taken = collect()
    prof = V['profile'][0][1] if V['profile'] else {}
    sites = list((prof.get('sites') or {}).keys()) if isinstance(prof.get('sites'), dict) else []
    days = sorted((z for _f, z in V['shop_days']), key=lambda z: (z['production_day'], z['site']), reverse=True)
    last_day = day_of(days[0]['production_day']) if days else None
    period = None
    if last_day:
        period = {'day_from': (last_day - datetime.timedelta(days=6)).isoformat(), 'day_to': last_day.isoformat()}
    for z in days:
        if z['site'] not in sites:
            sites.append(z['site'])
    fin = _finance(V['finance'])
    in_fin = fin['files'] if fin else None
    breakdowns, safety, replaced, earlier = _breakdowns(V['breakdowns'], period)
    not_taken += replaced
    shop = [_day(z) for z in days if period and z['production_day'] >= period['day_from']]
    money_by_act = _scrap_money(V['scrap_money'], in_fin)
    acts = _acts(V['acts'], money_by_act)
    sales = _sales(V['inquiries'], V['quotes'], V['quote_money'], in_fin)
    supply = _supply(V['supply'], V['bids'], V['requests'])
    m = {'contract': CONTRACT, 'contract_version': VERSION, 'day': today().isoformat(),
         'built_at': now().replace(microsecond=0).isoformat(), 'company': prof.get('company') or None,
         'sites': sites, 'period': period, 'sources': sources, 'safety': safety, 'breakdowns': breakdowns,
         'breakdowns_earlier': earlier, 'shop': shop, 'acts': acts, 'sales': sales, 'supply': supply}
    m['money'] = _money(fin, V, money_by_act, sales)
    m['links'] = _links(V, days, breakdowns, acts, sales, supply, fin)
    m['not_taken'] = not_taken
    return m


def _finance(took):
    """Самый свежий отчёт «деньги производства» → {день, устарел ли, итоги, записи, файлы записей} или None."""
    if not took:
        return None
    f, z = max(took, key=lambda fz: (fz[1]['дата'], fz[0]))
    d = day_of(z['дата'])
    files_ = {}
    for r in z['записи']:
        if isinstance(r, dict) and r.get('файл'):
            files_[os.path.normcase(os.path.abspath(r['файл']))] = r
    return {'day': d.isoformat(), 'stale': (today() - d).days > SROK['finance'], 'itogi': z['итоги'],
            'records': z['записи'], 'files': files_}


def _seen(in_fin, f):
    """Запись в отчёте финансов: True / False; отчёта нет — None."""
    if in_fin is None:
        return None
    return os.path.normcase(os.path.abspath(f)) in in_fin


def _breakdowns(took, period):
    """Живые записи поломок: открытые все; закрытые — за неделю цеха (нет записей суток — за семь дней до сегодня) и
    раньше недели, если причину наладчик ещё не подтвердил (дело не кончено). Остальные закрытые раньше недели —
    числом в breakdowns_earlier: их не видно в списке, но видно, что они есть."""
    safety, out, replaced, earlier = [], [], [], 0
    nachalo = period['day_from'] if period else (today() - datetime.timedelta(days=6)).isoformat()
    for f, z in took:
        if z.get('diagnosis_state') == 'superseded':
            replaced.append({'source': IMYA['breakdowns'], 'file': rel(f),
                             'why': 'заменена новым разбором той же остановки (%s)' % (z.get('superseded_by') or
                                                                                    'чем — не записано')})
            continue
        sf = z.get('safety_flagged')
        safe = 'threat' if sf is True else 'none' if sf is False else 'unknown'
        is_open = not z.get('ended_at')
        recent = z['production_day'] >= nachalo
        if not (is_open or recent or safe != 'none' or z['technician_step'] == 'pending'):
            earlier += 1
            continue
        d = z.get('duration_minutes')
        end = day_of(z.get('ended_at'))
        row = {'asset': z['asset_id'], 'site': z['site'], 'started_at': z['started_at'],
               'production_day': z['production_day'], 'open': is_open,
               'end_day': end.isoformat() if isinstance(end, datetime.date) else None,
               'duration_minutes': d if isinstance(d, (int, float)) and not isinstance(d, bool) else None,
               'cause': z.get('leading_cause') or None, 'cause_state': z['diagnosis_state'],
               'technician_step': z['technician_step'], 'safety': safe, 'file': rel(f)}
        out.append(row)
        if safe != 'none':
            safety.append({'asset': z['asset_id'], 'site': z['site'], 'state': safe, 'started_at': z['started_at'],
                           'reason': z.get('safety_reason') or None})
    out.sort(key=lambda r: (r['safety'] == 'none', not r['open'], r['started_at']), reverse=False)
    safety.sort(key=lambda r: (r['state'] != 'threat', r['started_at']))
    return out, safety, replaced, earlier


def _num(v):
    return v if isinstance(v, (int, float)) and not isinstance(v, bool) else None


def _day(z):
    loss = z.get('loss_rub') or {}
    un = []
    for x in z.get('unpriced') or []:
        un.append('%s: %s' % (x.get('item') or '?', x.get('why') or 'причина не названа') if isinstance(x, dict)
                  else str(x))
    ex = [{'ref': x.get('ref'), 'kind': x.get('kind'), 'impact': x.get('commitment_impact'),
           'mes_end': x.get('mes_end') if isinstance(x.get('mes_end'), str) else None}
          for x in z.get('exceptions') or [] if isinstance(x, dict)]
    return {'site': z['site'], 'day': z['production_day'], 'complete': z.get('data_complete') is True,
            'gaps': [str(g) for g in z.get('gaps') or []],
            'planned': z.get('planned_qty') if isinstance(z.get('planned_qty'), dict) else None,
            'actual': z.get('actual_qty') if isinstance(z.get('actual_qty'), dict) else None,
            'oee': _num(z.get('oee')), 'availability': _num(z.get('availability')),
            'performance': _num(z.get('performance')), 'quality': _num(z.get('quality')),
            'open_outages': _num(z.get('open_outages')), 'downtime_minutes': _num(z.get('downtime_minutes_total')),
            'loss_scrap_rub': _num(loss.get('scrap')), 'loss_downtime_rub': _num(loss.get('downtime')),
            'unpriced': un, 'exceptions': ex, 'data_as_of': z.get('data_as_of')}


def _scrap_money(took, in_fin):
    """Деньги брака по номеру акта (из записи качества) — с пометкой, видел ли их отчёт финансов."""
    out = {}
    for f, z in took:
        akt = str(z['istochnik'])[4:]
        out[(z['site'], akt)] = {'summa': _num(z.get('summa')), 'ne_menee': z.get('summa_ne_menee') is True,
                                 'state': 'confirmed' if z['sostoyanie'] == 'podtverzhdeno' else 'estimate',
                                 'in_finance': _seen(in_fin, f), 'file': rel(f), 'osnova': z.get('osnova')}
    return out


def _acts(took, money):
    out = []
    for f, z in took:
        mo = money.get((z['site'], z['ncr_ref']))
        out.append({'ncr_ref': z['ncr_ref'], 'site': z['site'],
                    'part': z.get('part_number_verbatim') or z.get('part_number') or 'нет данных',
                    'found_at': z['found_at'], 'summary': z.get('summary') or 'нет данных', 'status': z['status'],
                    'eight_d_step': z.get('eight_d_step') or None, 'leading_cause': z.get('leading_cause') or None,
                    'due_date': z.get('due_date') or None, 'owner': z.get('owner') or None,
                    'customers': [str(c) for c in z.get('customers') or []],
                    'escape_clock': z.get('escape_clock') or None,
                    'escape_clock_unknown': z.get('escape_clock_unknown') is True,
                    'notified': {'at': z['notified_at'], 'by': z.get('notified_by') or None}
                    if z.get('notified_at') else None,
                    'effekt_ref': z.get('effekt_ref') or None,
                    'money': dict(mo) if mo else None})
    out.sort(key=lambda a: a['found_at'], reverse=True)
    out.sort(key=lambda a: a['status'] == 'closed')      # открытые первыми, внутри — новые первыми
    return out


def _sales(forms, quotes, effects, in_fin):
    by = {}
    for f, z in forms:
        by.setdefault(z['ref'], {})['form'] = z
    for f, z in quotes:
        by.setdefault(z['ref'], {})['kp'] = z
    for f, z in effects:
        m = re.match(r'^kp:(.+)-(\d+)$', str(z['istochnik']))
        if m:
            by.setdefault(m.group(1), {})['eff'] = (f, z)
    out = []
    for ref, d in by.items():
        form, kp, eff = d.get('form') or {}, d.get('kp') or {}, d.get('eff')
        released = [r for r in kp.get('revisions') or [] if isinstance(r, dict) and r.get('released')]
        q = None
        if released:
            r = released[-1]
            q = {'rev': r.get('rev'), 'released_at': r['released'].get('at'), 'released_by': r['released'].get('by')}
        refused = None
        rf = released[-1].get('refused') if released else None
        if isinstance(rf, dict):
            refused = {'at': rf.get('at'), 'by': rf.get('by'), 'reason': rf.get('reason') or None}
        order = None
        od = (eff[1].get('order') if eff else None) or next(
            (r.get('ordered') for r in reversed(released) if r.get('ordered')), None)
        if isinstance(od, dict):
            order = {k: od.get(k) for k in ('line', 'qty', 'uom', 'by', 'at')}
        variants = []
        if eff:
            for v in eff[1].get('varianty') or []:
                if isinstance(v, dict):
                    variants.append({'line': v.get('line'), 'qty': _num(v.get('qty')), 'uom': v.get('uom') or '',
                                     'summa': _num(v.get('summa'))})
        out.append({'ref': ref, 'customer': form.get('customer') or kp.get('customer') or None,
                    'site': form.get('site') or (eff[1].get('site') if eff else None),
                    'received_at': form.get('received_at'), 'deadline': form.get('response_deadline'),
                    'step': form.get('step') if isinstance(form.get('step'), int) else None,
                    'decision': form.get('bid_decision_state') or None, 'state': form.get('inquiry_state'),
                    'waiting_on': form.get('waiting_on') or None, 'quote': q, 'order': order, 'refused': refused,
                    'variants': variants, 'in_finance': _seen(in_fin, eff[0]) if eff else None,
                    'effect_state': (eff[1]['sostoyanie'] if eff else None),
                    'effect_file': rel(eff[0]) if eff else None})
    out.sort(key=lambda s: str(s.get('received_at') or ''), reverse=True)
    return out


def _supply(choices, bids, requests=()):
    by = {}
    for f, z in bids:
        d = by.setdefault(z['event_ref'], {'bids': 0, 'site': z.get('site')})
        d['bids'] += 1
        d.setdefault('answered', set()).add(str(z.get('supplier_inn')))
    for f, z in choices:
        by.setdefault(z['event_ref'], {'bids': 0, 'site': z.get('site')})['choice'] = z
    for f, z in requests:
        by.setdefault(z['event_ref'], {'bids': 0, 'site': z.get('site')})['uchet'] = z
    out = []
    for ev, d in sorted(by.items()):
        c = d.get('choice') or {}
        tr = c.get('triggered_by') if isinstance(c.get('triggered_by'), dict) else {}
        out.append({'event_ref': ev, 'site': d.get('site'), 'decision': c.get('decision') or None,
                    'suppliers': [str(a.get('supplier_name') or a.get('supplier_inn')) for a in c.get('awarded') or []
                                  if isinstance(a, dict)],
                    'bids': d['bids'], 'trigger': tr.get('kind') or None,
                    'trigger_ref': tr.get('inquiry_ref') or tr.get('ref') or None,
                    'decided_by': c.get('decided_by'), 'decided_at': c.get('decided_at'),
                    'payment_terms': c.get('payment_terms')})
        out[-1].update(_otvety(d.get('uchet'), d.get('answered') or set()))
    return out


def _otvety(u, answered):
    """Учёт ответов поставщиков (запись supply track): кому запрос ушёл и кто к сроку не ответил. Молчание — не
    отказ: письменный отказ — не «не ответил»; срок — продлённый у этого поставщика, иначе общий."""
    if not u:
        return {'requested': None, 'response_due': None, 'no_answer': []}
    sent = [s for s in u['suppliers'] if isinstance(s, dict) and s.get('sent_at')]
    molchat = []
    for s in sent:
        srok = day_of(s.get('due') or u.get('response_due'))
        if str(s.get('inn')) in answered or s.get('declined') or not srok or srok >= today():
            continue
        molchat.append(str(s.get('name') or s.get('inn')))
    return {'requested': len(sent), 'response_due': u.get('response_due') or None, 'no_answer': molchat}


def _money(fin, V, money_by_act, sales):
    m = {'report_day': fin['day'] if fin else None, 'report_stale': bool(fin and fin['stale']), 'shop': [],
         'acts': None, 'checks': [], 'outside': []}
    if fin:
        for site, it in sorted((fin['itogi'].get('цех') or {}).items()):
            if isinstance(it, dict):
                m['shop'].append({'site': site, 'confirmed': _num(it.get('подтверждено')),
                                  'days_confirmed': it.get('суток_подтверждено'), 'estimate': _num(it.get('оценка')),
                                  'days_estimate': it.get('суток_оценка'), 'days_unpriced': it.get('суток_не_оценено')})
        a = fin['itogi'].get('акты')
        if isinstance(a, dict):
            m['acts'] = {'confirmed': _num(a.get('подтверждено')), 'confirmed_min': a.get('подтверждено_не_менее') is True,
                         'estimate': _num(a.get('оценка')), 'estimate_min': a.get('оценка_не_менее') is True,
                         'unpriced': a.get('не_оценено')}
        m['checks'] = _checks(fin, V, money_by_act)
    for (site, akt), mo in sorted(money_by_act.items()):
        if mo['in_finance'] is False:
            m['outside'].append('брак по акту %s' % akt)
    for s in sales:
        if s['in_finance'] is False:
            m['outside'].append('ожидаемая выручка по КП %s' % s['ref'])
    for f, z in V['shop_days']:
        if fin and not _seen(fin['files'], f):
            m['outside'].append('сутки цеха «%s» %s' % (z['site'], z['production_day']))
    return m


def _close(a, b):
    return a is not None and b is not None and abs(float(a) - float(b)) < 0.005


def _checks(fin, V, money_by_act):
    """Суммы из записей модулей, которые отчёт финансов взял, — против его итогов. Состояние каждой записи — как его
    назвал отчёт (подтверждено или оценка): правило подтверждения живёт у финансов, здесь не повторяется."""
    out = []
    state_of = {k: str(r.get('состояние') or '') for k, r in fin['files'].items()}
    a = fin['itogi'].get('акты')
    if isinstance(a, dict):
        sums = {'подтверждено': None, 'оценка': None}
        for (_s, _akt), mo in money_by_act.items():
            k = os.path.normcase(os.path.abspath(mo['file']))
            if k in state_of and mo['summa'] is not None:
                kk = 'подтверждено' if state_of[k] == 'подтверждено' else 'оценка'
                sums[kk] = round((sums[kk] or 0) + mo['summa'], 2)
        for kk, what in (('подтверждено', 'брак по актам, подтверждено'), ('оценка', 'брак по актам, оценка')):
            if sums[kk] is not None or a.get(kk) is not None:
                out.append({'what': what, 'modules': sums[kk], 'finance': _num(a.get(kk)),
                            'state': 'match' if _close(sums[kk], a.get(kk)) else 'mismatch'})
    cex = fin['itogi'].get('цех') or {}
    for site, it in sorted(cex.items()):
        if not isinstance(it, dict):
            continue
        sums = {'подтверждено': None, 'оценка': None}
        for f, z in V['shop_days']:
            k = os.path.normcase(os.path.abspath(f))
            if z['site'] != site or k not in state_of or state_of[k] == 'не оценено':
                continue
            loss = z.get('loss_rub') or {}
            s = sum(float(loss[x]) for x in ('scrap', 'downtime') if _num(loss.get(x)) is not None)
            kk = 'подтверждено' if state_of[k] == 'подтверждено' else 'оценка'
            sums[kk] = round((sums[kk] or 0) + s, 2)
        for kk, what in (('подтверждено', 'потери цеха «%s», подтверждено' % site),
                         ('оценка', 'потери цеха «%s», оценка' % site)):
            if sums[kk] is not None or it.get(kk) is not None:
                out.append({'what': what, 'modules': sums[kk], 'finance': _num(it.get(kk)),
                            'state': 'match' if _close(sums[kk], it.get(kk)) else 'mismatch'})
    return out


def _dd(v):
    d = day_of(v)
    return d.strftime('%d.%m.%Y') if d else 'нет данных'


def _ts(v):
    """Момент для сравнения: время с поясом — секунды эпохи; без пояса или не время — 0."""
    t = parse_ts(v)
    return t.timestamp() if isinstance(t, datetime.datetime) and t.tzinfo else 0


def _links(V, days, breakdowns, acts, sales, supply, fin):
    L = []
    when = ('в деньгах производства у финансов (отчёт от %s)' % _dd(fin['day'])) if fin else None
    # акт → деньги брака → деньги производства у финансов
    for a in acts:
        mo = a['money']
        if not mo:
            L.append({'kind': 'scrap_in_money', 'state': 'no', 'source': 'акт %s' % a['ncr_ref'],
                      'by': 'effekt_ref строки реестра',
                      'text': 'Акт %s: записи денег брака нет — брак по акту в рублях не оценён.' % a['ncr_ref']})
            continue
        summa = 'нет данных' if mo['summa'] is None else '%s%s руб' % ('не менее ' if mo['ne_menee'] else '',
                                                                       rub(mo['summa']))
        sost = 'подтверждено' if mo['state'] == 'confirmed' else 'оценка'
        if mo['in_finance'] is True:
            t, st = 'Брак по акту %s — %s (%s) — уже %s.' % (a['ncr_ref'], summa, sost, when), 'yes'
        elif mo['in_finance'] is False:
            t, st = ('Брак по акту %s — %s (%s) — ещё не в деньгах производства: отчёт финансов от %s его не видел.'
                     % (a['ncr_ref'], summa, sost, _dd(fin['day']))), 'no'
        else:
            t, st = ('Брак по акту %s — %s (%s) — в деньгах производства его нет: финансы деньги производства ещё '
                     'не собирали.' % (a['ncr_ref'], summa, sost)), 'no'
        L.append({'kind': 'scrap_in_money', 'state': st, 'source': 'акт %s' % a['ncr_ref'],
                  'by': 'effekt_ref строки реестра и файл записи в отчёте финансов', 'text': t})
    # поломка → сутки цеха: исключение «станок стоит» с тем же станком в записи суток той же площадки. Сутки — одной
    # поломке: последней начатой к этим суткам и не закончившейся до них (проверка Fable 07.12: закрытая поломка
    # 01.12 забирала себе простой 04.12)
    def chya(z, asset):
        cand = [x for x in breakdowns if x['site'] == z['site'] and x['asset'] == asset and
                x['production_day'] <= z['production_day'] and
                (x['open'] or (x.get('end_day') or x['production_day']) >= z['production_day'])]
        return max(cand, key=lambda x: _ts(x['started_at'])) if cand else None

    for b in breakdowns:
        hit = [z for z in days if z['site'] == b['site'] and z['production_day'] >= b['production_day'] and any(
            isinstance(x, dict) and x.get('kind') == 'machine_down' and x.get('ref') == b['asset']
            for x in z.get('exceptions') or []) and chya(z, b['asset']) is b]
        same = [z for z in days if z['site'] == b['site'] and z['production_day'] == b['production_day']]
        src = 'станок %s, поломка с %s' % (b['asset'], fmt_ts(b['started_at']))
        if hit:
            dd = ', '.join(_dd(z['production_day']) for z in sorted(hit, key=lambda z: z['production_day']))
            L.append({'kind': 'breakdown_in_day', 'state': 'yes', 'source': src,
                      'by': 'exceptions[].ref записи суток = asset_id записи поломки',
                      'text': 'Простой станка %s в сутках %s — из поломки %s: в записи суток он стоит.' % (
                          b['asset'], dd, fmt_ts(b['started_at']))})
        elif same:
            L.append({'kind': 'breakdown_in_day', 'state': 'no', 'source': src,
                      'by': 'exceptions[].ref записи суток',
                      'text': 'Поломка станка %s от %s: в записи суток %s этот станок не назван — связь по записям '
                              'не прослеживается.' % (b['asset'], fmt_ts(b['started_at']), _dd(b['production_day']))})
        else:
            L.append({'kind': 'breakdown_in_day', 'state': 'no', 'source': src, 'by': 'production_day и site',
                      'text': 'Поломка станка %s от %s: записи суток %s нет — утренний отчёт за эти сутки не '
                              'записан.' % (b['asset'], fmt_ts(b['started_at']), _dd(b['production_day']))})
    # акт → удержание по качеству в записи суток
    for a in acts:
        hit = [z for z in days if z['site'] == a['site'] and any(
            isinstance(x, dict) and x.get('kind') == 'quality_hold' and x.get('ref') == a['ncr_ref']
            for x in z.get('exceptions') or [])]
        if hit:
            z = max(hit, key=lambda z: z['production_day'])
            x = next(x for x in z['exceptions'] if x.get('ref') == a['ncr_ref'] and x.get('kind') == 'quality_hold')
            L.append({'kind': 'act_holds_order', 'state': 'yes', 'source': 'акт %s' % a['ncr_ref'],
                      'by': 'exceptions[].ref записи суток = ncr_ref',
                      'text': 'Акт %s держит отгрузку: в записи суток %s — удержание по качеству (%s).' % (
                          a['ncr_ref'], _dd(z['production_day']), x.get('commitment_impact') or 'кого касается — '
                                                                                                 'не записано')})
    # КП → ожидаемая выручка у финансов
    for s in sales:
        if not s['effect_file']:            # КП не выпущено — ожидаемой выручки нет, связывать нечего
            continue
        kp = 'КП %s%s' % (s['ref'], (', ред. %s' % s['quote']['rev']) if s['quote'] else '')
        if s['in_finance'] is True:
            t = '%s — %s как ожидаемая выручка (%s).' % (kp, when, 'заказ получен' if s['order'] else
                                                        'оценка: заказа нет')
        else:
            t = '%s — ещё не в деньгах производства: отчёт финансов от %s его не видел.' % (kp, _dd(fin['day'])) \
                if fin else '%s — в деньгах производства нет: финансы деньги производства ещё не собирали.' % kp
        L.append({'kind': 'quote_in_money', 'state': 'yes' if s['in_finance'] is True else 'no', 'source': kp,
                  'by': 'файл эффекта КП в отчёте финансов', 'text': t})
    # сутки цеха → деньги производства
    if days:
        for site in sorted({z['site'] for z in days}):
            zz = [(f, z) for f, z in V['shop_days'] if z['site'] == site]
            if fin:
                n = sum(1 for f, _z in zz if _seen(fin['files'], f))
                L.append({'kind': 'days_in_money', 'state': 'yes' if n == len(zz) else 'no',
                          'source': 'цех «%s»' % site, 'by': 'файлы записей суток в отчёте финансов',
                          'text': 'Сутки цеха «%s»: в деньгах производства %d из %d записанных.' % (site, n, len(zz))})
            else:
                L.append({'kind': 'days_in_money', 'state': 'no', 'source': 'цех «%s»' % site,
                          'by': 'отчёт финансов', 'text': 'Сутки цеха «%s» записаны, а деньги производства финансы ещё '
                                                         'не собирали.' % site})
    # закупка → КП или акт
    refs = {s['ref'] for s in sales}
    for p in supply:
        if p['trigger'] == 'quote':
            est = p['trigger_ref'] in refs
            L.append({'kind': 'purchase_for', 'state': 'yes' if est else 'no', 'source': 'закупка %s' % p['event_ref'],
                      'by': 'triggered_by.inquiry_ref записи выбора',
                      'text': 'Закупка %s — для КП по запросу %s%s.' % (
                          p['event_ref'], p['trigger_ref'], '' if est else ' (записи этого запроса нет)')})
        elif p['trigger'] == 'supplier_caused_flag':
            L.append({'kind': 'purchase_for', 'state': 'yes', 'source': 'закупка %s' % p['event_ref'],
                      'by': 'triggered_by.ref записи выбора',
                      'text': 'Закупка %s — по отметке «вина поставщика» (%s).' % (p['event_ref'], p['trigger_ref'])})
    return L


# ---------------------------------------------------------------- числа и время словами (общие для модели и вида)

def rub(x):
    if x is None:
        return 'нет данных'
    x = round(float(x), 2)
    cel = '{:,}'.format(int(abs(x))).replace(',', ' ')
    drob = int(round((abs(x) - int(abs(x))) * 100))
    return ('-' if x < 0 else '') + cel + (',%02d' % drob if drob else '')


def fmt_ts(v):
    t = parse_ts(v)
    if isinstance(t, datetime.datetime):
        return t.strftime('%d.%m.%Y %H:%M')
    if isinstance(t, datetime.date):
        return t.strftime('%d.%m.%Y')
    return 'нет данных'
