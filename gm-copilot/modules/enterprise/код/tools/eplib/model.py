# -*- coding: utf-8 -*-
"""Профиль предприятия: форма (договор enterprise-profile), чтение и запись, «set» словами человека, состояние
ставок, профиль словами.

Что держит код: пояс, начало суток и правило ночной смены по умолчанию не берутся; имя системы называет человек;
ставка без даты или источника не используется, без имени подтверждающего — условная; каждое изменение — строкой
«было → стало, кто, когда» в истории рядом с профилем.
"""
import datetime
import os
import re
from collections import OrderedDict

from eplib.common import (HISTORY_FILE, Refusal, append_line, ask, data_dir, imya, is_no, iz_budushchego, norm_hm,
                          num_candidates, num_neyasnye, num_out, parse_date, parse_num, parse_one_num, plural,
                          profile_path, read_json, resolve_clock, resolve_zone, say, show, today, valid_hm, work,
                          write_json, zone_words)

CONTRACT = 'enterprise-profile'
CONTRACT_VERSION = '1+ru.3'      # 1+ru.3: взносы к ставке труда без взносов (rates.labor.contributions_pct)
ASK_NAME = ('Как вас зовут — фамилия и имя — и какая у вас должность? Имя пойдёт в записи о том, кто подтвердил '
            'настройки.')


def name_refusal(said):
    """«Менеджер», «да», «продолжай» — не имя: отказ с вопросом, ничего не записано."""
    return Refusal(10, 'BY', ask(ASK_NAME, '«%s» — не имя человека: нужны фамилия и имя (или фамилия с инициалами); '
                                           'должность, «да» или «продолжай» — не имя. Ничего не записано. Ответ запиши '
                                           'как есть в .backlog/vvod/kto.txt своим инструментом записи файла и повтори '
                                           'команду.\n' % said))
RATE_DAYS = 90
SYSTEMS = OrderedDict([
    ('erp', 'учётная система (номенклатура, заказы, склад)'),
    ('mes', 'учёт выпуска и простоев в цеху'),
    ('cmms', 'учёт ремонтов оборудования'),
    ('qms', 'система качества'),
    ('historian', 'история датчиков'),
    ('planning', 'планирование'),
])
VOCAB = OrderedDict([('production_order', 'заказ на производство'), ('area', 'участок'),
                     ('work_center', 'рабочий центр'), ('batch', 'партия'), ('asset', 'оборудование')])
RATES = OrderedDict([('downtime', 'стоимость часа простоя'), ('labor', 'ставка труда'), ('overhead', 'накладные'),
                     ('vat', 'НДС')])
RATE_STATES = {'confirmed': 'confirmed', 'подтверждена': 'confirmed', 'подтверждено': 'confirmed', 'да': 'confirmed',
               'placeholder': 'placeholder', 'условная': 'placeholder', 'условное': 'placeholder',
               'заглушка': 'placeholder', 'expired': 'expired', 'снята': 'expired', 'истекла': 'expired'}
NIGHT = {'start': 'start', 'начала': 'start', 'начало': 'start', 'к суткам начала': 'start', 'старта': 'start',
         'end': 'end', 'окончания': 'end', 'окончание': 'end', 'конца': 'end', 'к суткам окончания': 'end'}
NIGHT_TEXT = {'start': 'ночная смена — к суткам начала', 'end': 'ночная смена — к суткам окончания'}
MARGIN_KIND = {'markup': 'markup', 'наценка': 'markup', 'наценкой': 'markup', 'наценка на себестоимость': 'markup',
               'share': 'share', 'доля': 'share', 'доля в цене': 'share', 'долей в цене': 'share',
               'маржа в цене': 'share'}
MARGIN_TEXT = {'markup': 'наценка: цена = себестоимость × (1 + m)', 'share': 'доля в цене: цена = себестоимость / (1 − m)'}
OVERHEAD_BASE = {'machine_hour': 'machine_hour', 'машино-час': 'machine_hour', 'за машино-час': 'machine_hour',
                 'машино-часы': 'machine_hour', 'рублей в час': 'machine_hour', 'в час': 'machine_hour',
                 'labor_percent': 'labor_percent', 'процент': 'labor_percent', 'процентом': 'labor_percent',
                 'процент от зарплаты': 'labor_percent', 'процентом от зарплаты': 'labor_percent',
                 '% от зарплаты': 'labor_percent'}
SCRAP = OrderedDict([('plan_cost', 'плановая себестоимость'), ('actual_cost', 'фактическая себестоимость'),
                     ('sale_price', 'цена продажи'), ('material_cost', 'стоимость материала')])
SCRAP_WORDS = {'плановая': 'plan_cost', 'плановой': 'plan_cost', 'нормативн': 'plan_cost', 'фактическ': 'actual_cost',
               'цене продажи': 'sale_price', 'цена продажи': 'sale_price', 'продажн': 'sale_price',
               'материал': 'material_cost'}
DAY_KIND = {'calendar': 'calendar', 'календарн': 'calendar', 'working': 'working', 'рабоч': 'working'}
DAY_KIND_TEXT = {'calendar': 'календарных', 'working': 'рабочих'}
YES_WORDS = ('да', 'с взносами', 'со взносами', 'с учетом взносов', 'с учётом взносов', 'true', 'включая взносы')
NOBOOL_WORDS = ('нет', 'без', 'без взносов', 'false')
SITE_KEYS = ('tz', 'day_start', 'shifts', 'night_shift')
SITE_QUESTION = ('Как называется площадка (производство, цех), которую настраиваем? Если площадок несколько — назовите '
                 'основную, остальные добавим потом.')
FIELD_OF = {'tz': 'time_zone', 'day_start': 'day_start', 'shifts': 'shifts', 'night_shift': 'night_shift'}


def empty():
    return OrderedDict([('contract', CONTRACT), ('contract_version', CONTRACT_VERSION), ('company', None),
                        ('default_site', None), ('filled_by', None), ('sites', OrderedDict()),
                        ('systems', OrderedDict()), ('vocabulary', OrderedDict()), ('rates', OrderedDict()),
                        ('margin', None), ('revision_in_1c', None), ('complaint_window', None),
                        ('scrap_valuation', None), ('confirmed', OrderedDict()), ('not_known', OrderedDict()),
                        ('proposed', [])])


def exists():
    return os.path.exists(profile_path())


def load():
    """Профиль или пустая форма. Файл не читается — отказ с путём, ничего не записано."""
    p = profile_path()
    base = empty()
    if not os.path.exists(p):
        return base
    try:
        pr = read_json(p)
    except (OSError, ValueError) as e:
        raise Refusal(10, 'PROFILE', say('Профиль предприятия %s не читается (%s). Исправьте файл или удалите его — '
                                         'ничего не записано.' % (show(p), type(e).__name__)))
    if not isinstance(pr, dict):
        raise Refusal(10, 'PROFILE', say('Профиль предприятия %s — не объект JSON. Ничего не записано.' % show(p)))
    base.update(pr)
    return base


def save(pr):
    p = profile_path()
    pr['contract_version'] = CONTRACT_VERSION    # прибавление полей: прежний профиль читается, пишется новой версией
    write_json(p, pr)
    return p


def history(field, was, now, by, how):
    append_line(os.path.join(data_dir(), HISTORY_FILE), OrderedDict([
        ('at', datetime.datetime.now().replace(microsecond=0).isoformat()), ('field', field), ('was', was),
        ('now', now), ('by', by), ('how', how)]))


def site_name(pr, wanted=None):
    if wanted:
        return wanted
    if pr.get('default_site'):
        return pr['default_site']
    if len(pr.get('sites') or {}) == 1:
        return next(iter(pr['sites']))
    return None


# ---------------------------------------------------------------- ставки

def rate_until(r):
    if r.get('valid_until'):
        return parse_date(r['valid_until'])
    d = parse_date(r.get('date') or '')
    return d + datetime.timedelta(days=RATE_DAYS) if d else None


def rate_state(r, day=None, pr=None):
    """Состояние записи ставки или правила прибыли на день: ok / placeholder / expired / undated / nosource / missing."""
    if not r or r.get('value') is None:
        return 'missing'
    if not r.get('date'):
        return 'undated'
    if not r.get('source'):
        return 'nosource'
    d = parse_date(r.get('date') or '')
    if d and (d > day if day else iz_budushchego(d, pr)):
        return 'future'           # дата позже дня счёта (или «сегодня» площадки): не верим, ставка ещё не действует
    until = rate_until(r)
    if r.get('state') == 'expired' or until is None or until < (day or today()):
        return 'expired'
    if r.get('state') != 'confirmed' or not r.get('by'):
        return 'placeholder'
    return 'ok'


RATE_STATE_TEXT = {'ok': 'подтверждена', 'placeholder': 'условная, не подтверждена', 'expired': 'истекла', 'undated': 'без даты',
                   'nosource': 'без источника', 'missing': 'нет',
                   'future': 'дата позже сегодняшней — ещё не действует, не используется'}


def _ne_budushchaya(d, what, pr=None):
    """Дата позже сегодняшней по поясу площадок (iz_budushchego) — не верим: отказ с вопросом человеку, ничего не
    записано."""
    if d and iz_budushchego(d, pr):
        raise Refusal(10, 'FUTURE', work('%s: дата %s позже сегодняшней — такое число ещё не действует, его не беру. '
                                         'Спроси человека: «Какое значение действует сейчас и с какой даты?»' % (
                                             what, d.strftime('%d.%m.%Y'))))
    return d


def _odno_chislo(v, what, hint):
    """Ровно одно число в словах человека (даты, «№ 47» и «2026 год» не в счёт); иначе отказ — переспросить."""
    n = parse_one_num(v)
    if n == 'unclear':
        raise Refusal(10, 'UNCLEAR', work('В ответе «%s» для «%s» число не прочитать однозначно: %s. Ничего не '
                                          'записано. Спроси человека ещё раз: %s одним числом.' % (
                                              v, what, '; '.join(num_neyasnye(v)), hint)))
    if n == 'many':
        raise Refusal(10, 'MANYNUM', work('В ответе «%s» для «%s» несколько чисел (%s) — какое из них значение, не '
                                          'угадываю, ничего не записано. Спроси человека ещё раз: %s одним числом.' % (
                                              v, what, ', '.join(str(num_out(x)) for x in num_candidates(v)), hint)))
    return n


# ---------------------------------------------------------------- set

def _set_path(pr, path, value):
    """Поле по пути «a.b.c» → (было, стало)."""
    parts = path.split('.')
    cur = pr
    for k in parts[:-1]:
        if not isinstance(cur.get(k), dict):
            cur[k] = OrderedDict()
        cur = cur[k]
    was = cur.get(parts[-1])
    cur[parts[-1]] = value
    return was


def _get_path(pr, path):
    cur = pr
    for k in path.split('.'):
        if not isinstance(cur, dict):
            return None
        cur = cur.get(k)
    return cur


def _bool(text, key):
    t = (text or '').strip().lower().replace('ё', 'е').strip(' .')
    if t in YES_WORDS or t.startswith('с взнос') or t.startswith('со взнос'):
        return True
    if t in NOBOOL_WORDS or t.startswith('без'):
        return False
    raise Refusal(10, 'BOOL', work('«%s» для %s — ответ «с взносами» или «без взносов» (да или нет). Спроси '
                                   'человека ещё раз.' % (text, key)))


def _word_map(text, table, key, hint):
    t = (text or '').strip().lower().replace('ё', 'е').strip(' .')
    if t in table:
        return table[t]
    for w, v in table.items():
        if w in t:
            return v
    raise Refusal(10, 'VALUE', work('«%s» для %s не понял. %s Спроси человека ещё раз.' % (text, key, hint)))


class Setter(object):
    """Применяет «ключ=значение» к профилю; копит изменения для ответа и истории."""

    def __init__(self, pr, by, how='сказал'):
        self.pr, self.by, self.how, self.changed = pr, by, how, []

    def put(self, path, value, words):
        was = _set_path(self.pr, path, value)
        if was != value:
            history(path, was, value, self.by, self.how)
        self.pr.setdefault('confirmed', OrderedDict())[path] = OrderedDict([
            ('by', self.by), ('at', today().isoformat()), ('how', self.how)])
        self.pr.get('not_known', {}).pop(path, None)
        self.changed.append(words)

    def unknown(self, key, words):
        self.pr.setdefault('not_known', OrderedDict())[key] = OrderedDict([('by', self.by),
                                                                          ('at', today().isoformat())])
        history(key, _get_path(self.pr, key), None, self.by, 'не знает')
        self.changed.append('%s: человек не знает — поле пустое, вопрос не повторяется' % words)


def _site_for(pr, kv):
    site = site_name(pr, kv.get('site'))
    if not site:
        raise Refusal(10, 'SITE', ask(SITE_QUESTION, 'Ответ запиши как есть в .backlog/vvod/site.txt своим '
                                                     'инструментом записи файла, выполни profile.py set site=@site и '
                                                     'потом повтори прежнюю команду.\n'))
    return site


def apply_set(pr, kv, by, how='сказал'):
    """profile.py set ключ=значение … → список изменений словами. Неверное значение — отказ, ничего не записано."""
    s = Setter(pr, by, how)
    known = False
    if 'filled_by' in kv:
        known = True
        if not imya(kv['filled_by']):
            raise name_refusal(kv['filled_by'])
        s.put('filled_by', kv['filled_by'], 'заполняет профиль: %s' % kv['filled_by'])
    if 'company' in kv:
        known = True
        if is_no(kv['company']):
            s.unknown('company', 'название предприятия')
        else:
            s.put('company', kv['company'], 'предприятие: %s' % kv['company'])
    if kv.get('site') and is_no(kv['site']):    # «не знаю» — не имя площадки
        known = True
        s.unknown('default_site', 'площадка')
    elif kv.get('site'):
        known = True
        site = kv['site']
        if site not in (pr.get('sites') or {}):
            pr.setdefault('sites', OrderedDict())[site] = OrderedDict()
            history('sites.%s' % site, None, {}, by, how)
        if not pr.get('default_site'):
            s.put('default_site', site, 'площадка по умолчанию: %s' % site)
        else:
            s.changed.append('площадка: %s' % site)
    for key in SITE_KEYS:
        if key not in kv:
            continue
        known = True
        site = _site_for(pr, kv)
        path = 'sites.%s.%s' % (site, FIELD_OF[key])
        v = kv[key]
        if is_no(v):
            s.unknown(path, 'площадка «%s», %s' % (site, {'tz': 'пояс', 'day_start': 'начало суток',
                                                         'shifts': 'смены', 'night_shift': 'ночная смена'}[key]))
            continue
        if key == 'tz':
            z = resolve_zone(v)
            if not z:
                raise Refusal(10, 'TZ', work('Пояс «%s» не понят. Спроси человека ещё раз: город площадки, смещение '
                                             'от Москвы («МСК+2») или имя пояса («Asia/Yekaterinburg»).' % v))
            s.put(path, z, 'пояс площадки «%s»: %s' % (site, zone_words(z)))
        elif key == 'day_start':
            if not valid_hm(v):
                raise Refusal(10, 'TIME', work('Начало суток — время ЧЧ:ММ, например 08:00; «%s» не время. Спроси '
                                               'человека ещё раз.' % v))
            s.put(path, norm_hm(v), 'площадка «%s»: сутки с %s' % (site, norm_hm(v)))
        elif key == 'shifts':
            sh = [x.strip() for x in v.replace(';', ',').replace(' и ', ',').split(',') if x.strip()]
            if not sh or not all(valid_hm(x) for x in sh):
                raise Refusal(10, 'TIME', work('Смены — начала через запятую, ЧЧ:ММ: 08:00, 20:00. «%s» не так. '
                                               'Спроси человека ещё раз.' % v))
            val = sorted({norm_hm(x) for x in sh})
            s.put(path, val, 'площадка «%s»: смены с %s' % (site, ', '.join(val)))
        elif key == 'night_shift':
            n = NIGHT.get(v.strip().lower())
            if not n:
                raise Refusal(10, 'NIGHT', work('Ночная смена — одно слово: «начала» или «окончания». «%s» не так. '
                                                'Спроси человека ещё раз.' % v))
            s.put(path, n, 'площадка «%s»: %s' % (site, NIGHT_TEXT[n]))
    for k in sorted(kv):
        parts = k.split('.')
        if parts[0] == 'system':
            known = True
            _set_system(pr, s, parts, kv[k])
        elif parts[0] == 'vocab':
            known = True
            if len(parts) != 2 or parts[1] not in VOCAB:
                raise Refusal(11, 'USAGE', work('Ключ словаря — vocab.<слово>: %s.' % ', '.join(VOCAB)))
            if is_no(kv[k]):
                s.unknown('vocabulary.%s' % parts[1], 'слово «%s»' % VOCAB[parts[1]])
            else:
                s.put('vocabulary.%s' % parts[1], kv[k], '«%s» у вас — «%s»' % (VOCAB[parts[1]], kv[k]))
        elif parts[0] == 'rate':
            known = True
            _set_rate(pr, s, parts, kv[k], by)
        elif parts[0] == 'margin':
            known = True
            _set_margin(pr, s, parts, kv[k], by)
    if 'revision_in_1c' in kv:
        known = True
        if is_no(kv['revision_in_1c']):
            s.unknown('revision_in_1c', 'место ревизии чертежа')
        else:
            s.put('revision_in_1c', kv['revision_in_1c'], 'ревизия чертежа: %s' % kv['revision_in_1c'])
    if any(k == 'complaint' or k.startswith('complaint.') for k in kv):
        known = True
        _set_complaint(pr, s, kv)
    if 'scrap' in kv:
        known = True
        if is_no(kv['scrap']):
            s.unknown('scrap_valuation', 'основа оценки брака')
        else:
            b = kv['scrap'] if kv['scrap'] in SCRAP else _word_map(
                kv['scrap'], SCRAP_WORDS, 'основы оценки брака',
                'Основа — плановая себестоимость, фактическая себестоимость, цена продажи или стоимость материала.')
            s.put('scrap_valuation', OrderedDict([('basis', b)]), 'брак в рублях — по: %s' % SCRAP[b])
    unknown = [k for k in kv if k not in ('filled_by', 'company', 'site', 'revision_in_1c', 'scrap', 'by')
               + SITE_KEYS and k.split('.')[0] not in ('system', 'vocab', 'rate', 'margin', 'complaint')]
    if unknown or not known:
        raise Refusal(11, 'USAGE', work('Неизвестные ключи: %s. Ключи — в README модуля и в навыке.' % (
            ', '.join(unknown) or 'ни одного ключа')))
    return s.changed


def _set_system(pr, s, parts, v):
    if len(parts) < 2 or parts[1] not in SYSTEMS or (len(parts) == 3 and parts[2] != 'zone') or len(parts) > 3:
        raise Refusal(11, 'USAGE', work('Система — system.<вид>=<имя словами человека> или system.<вид>.zone=<пояс>; '
                                        'вид: %s.' % ', '.join(SYSTEMS)))
    cat = parts[1]
    if len(parts) == 2:
        if is_no(v):
            pr.get('systems', {}).pop(cat, None)
            s.unknown('systems.%s' % cat, SYSTEMS[cat])
            return
        s.put('systems.%s.name' % cat, v, '%s: «%s»' % (SYSTEMS[cat], v))
        return
    if is_no(v):
        s.unknown('systems.%s.zone' % cat, 'пояс системы «%s»' % SYSTEMS[cat])
        return
    z = resolve_clock(v)
    if not z:
        raise Refusal(10, 'TZ', work('Пояс системы «%s» не понят: «местное», город, «МСК+2» или имя пояса. Спроси '
                                     'человека ещё раз.' % v))
    s.put('systems.%s.zone' % cat, z, 'время системы «%s» — %s' % (
        (pr.get('systems', {}).get(cat) or {}).get('name') or SYSTEMS[cat], zone_words(z)))


def _rate_defaults(r, by, said, pr=None):
    """Дата — день слов человека; источник — его слова; срок — 90 дней; подтверждена — если назван подтверждающий."""
    if not r.get('date'):
        # Дата, названная человеком («расчёт ПЭО от 01.10.2026»), а не день записи; будущая — не верим: отказ.
        m = re.search(r'\b(\d{1,2}\.\d{1,2}\.\d{4}|\d{4}-\d{2}-\d{2})\b', said or '')
        d = _ne_budushchaya(parse_date(m.group(1)) if m else None, '«%s»' % said, pr)
        r['date'] = (d or today()).isoformat()
    if not r.get('source'):
        r['source'] = 'со слов %s: «%s»' % (by, said) if by else 'со слов человека: «%s»' % said
    if not r.get('valid_until'):
        d = parse_date(r['date'])
        r['valid_until'] = (d + datetime.timedelta(days=RATE_DAYS)).isoformat()
    if by and not r.get('by'):
        r['by'] = by
    r.setdefault('state', 'confirmed' if r.get('by') else 'placeholder')


RATE_FIELD_WORDS = {'date': 'дата', 'source': 'источник', 'until': 'срок', 'state': 'состояние', 'unit': 'единица',
                    'base': 'база (машино-час или процент от зарплаты)', 'with_contributions': 'с взносами ли',
                    'usn': 'упрощённая система', 'contributions': 'процент взносов'}


def _set_rate(pr, s, parts, v, by):
    if len(parts) < 2 or parts[1] not in RATES or len(parts) > 3:
        raise Refusal(11, 'USAGE', work('Ставка — rate.<вид>=<число> или rate.<вид>.<поле>; вид: %s.' %
                                        ', '.join(RATES)))
    kind = parts[1]
    path = 'rates.%s' % kind
    r = OrderedDict(_get_path(pr, path) or {})
    title = RATES[kind]
    if len(parts) == 2:
        if is_no(v):
            s.unknown(path, title)
            return
        for f in ('date', 'source', 'valid_until', 'state', 'by'):  # новое число — новая запись ставки
            r.pop(f, None)
        low = v.lower().replace('ё', 'е')
        usn = kind == 'vat' and any(w in low for w in ('усн', 'без ндс', 'упрощ', 'не облага', 'не плат'))
        if usn and num_candidates(v):
            # «УСН, но НДС платим 5 процентов»: и «без НДС», и число — не угадываю, переспрашиваю
            raise Refusal(10, 'VAT', work('В ответе «%s» и упрощённая система (без НДС), и число — что из этого ставка '
                                          'НДС, не угадываю, ничего не записано. Спроси человека: «НДС вы не платите '
                                          'вовсе — тогда ответьте «без НДС»; платите — назовите ставку НДС в процентах '
                                          'одним числом, например 5.»' % v))
        if usn:
            r.update(value=0, usn=True, unit='%')
        else:
            n = _odno_chislo(v, title, 'рублей в час' if kind != 'vat' else 'ставка в процентах или «УСН»')
            if n is None or n < 0 or (n == 0 and kind != 'vat'):
                raise Refusal(10, 'RATE', work('В ответе «%s» нет числа для «%s». Спроси человека ещё раз: '
                                               'число%s.' % (v, title, ' рублей в час' if kind != 'vat' else
                                                              ' процентов или «УСН»')))
            r['value'] = num_out(n)
            if kind == 'vat':
                r['usn'] = False
            r['unit'] = {'downtime': '₽/ч', 'labor': '₽/ч', 'vat': '%'}.get(kind) or (
                '%' if r.get('base') == 'labor_percent' else '₽/ч' if r.get('base') else None)
        _rate_defaults(r, by, v, pr)
        was_state = r['state']
        s.put(path, r, '%s: %s %s, на %s, %s' % (title, num_out(r['value']), r.get('unit') or '',
                                                parse_date(r['date']).strftime('%d.%m.%Y'),
                                                'подтверждена (%s)' % r['by'] if was_state == 'confirmed'
                                                else 'условная: не назван, кто подтверждает'))
        return
    field = parts[2]
    if is_no(v):    # «не знаю» на любое поле ставки — записано, вопрос не повторяется (а не отказ по кругу)
        s.unknown('%s.%s' % (path, field), '%s, %s' % (title, RATE_FIELD_WORDS.get(field, field)))
        return
    if field == 'date':
        d = parse_date(v)
        if not d:
            raise Refusal(10, 'DATE', work('Дата ставки — ГГГГ-ММ-ДД или ДД.ММ.ГГГГ; «%s» не так.' % v))
        _ne_budushchaya(d, title, pr)
        r['date'] = d.isoformat()
        r['valid_until'] = (d + datetime.timedelta(days=RATE_DAYS)).isoformat()
        words = '%s: дата %s' % (title, r['date'])
    elif field == 'source':
        r['source'] = v
        words = '%s: источник — %s' % (title, v)
    elif field == 'until':
        d = parse_date(v)
        if not d:
            raise Refusal(10, 'DATE', work('Срок ставки — ГГГГ-ММ-ДД или ДД.ММ.ГГГГ; «%s» не так.' % v))
        r['valid_until'] = d.isoformat()
        words = '%s: действует до %s' % (title, r['valid_until'])
    elif field == 'state':
        st = RATE_STATES.get(v.strip().lower())
        if not st:
            raise Refusal(10, 'STATE', work('Состояние ставки — confirmed (подтверждена), placeholder (условная) или '
                                            'expired (снята).'))
        if st == 'confirmed':
            if not by:
                raise Refusal(10, 'BY', work('Подтверждённая ставка — с именем: добавь by=@kto (имя человека).'))
            r['by'] = by
        r['state'] = st
        words = '%s: %s' % (title, RATE_STATE_TEXT.get({'confirmed': 'ok'}.get(st, st), st))
    elif field == 'base' and kind == 'overhead':
        b = _word_map(v, OVERHEAD_BASE, 'базы накладных', 'База — «за машино-час» или «процент от зарплаты».')
        r['base'] = b
        if r.get('value') is not None:
            r['unit'] = '%' if b == 'labor_percent' else '₽/ч'
        words = 'накладные — %s' % ('за машино-час' if b == 'machine_hour' else 'процент от зарплаты')
    elif field == 'with_contributions' and kind == 'labor':
        r['with_contributions'] = _bool(v, 'ставки труда')
        if r['with_contributions']:
            r.pop('contributions_pct', None)
        words = 'ставка труда — %s' % ('с взносами' if r['with_contributions'] else 'без взносов')
    elif field == 'contributions' and kind == 'labor':
        # Ставка без взносов — процент взносов называет человек; не придумываем
        n = _odno_chislo(v, 'процент страховых взносов', 'процент взносов')
        if n is None or not 0 < n < 100:
            raise Refusal(10, 'RATE', work('В ответе «%s» нет процента взносов (число больше 0 и меньше 100). Спроси '
                                           'человека ещё раз: какой процент страховых взносов начисляете на зарплату?'
                                           % v))
        r['contributions_pct'] = num_out(n)
        r['with_contributions'] = False
        words = 'ставка труда — без взносов, взносы %s %% сверху' % num_out(n)
    elif field == 'usn' and kind == 'vat':
        r['usn'] = _bool(v, 'НДС')
        words = 'НДС — %s' % ('упрощённая система, без НДС' if r['usn'] else 'общая система')
    elif field == 'unit':
        r['unit'] = v
        words = '%s: единица %s' % (title, v)
    else:
        raise Refusal(11, 'USAGE', work('Поле ставки — date, source, until, state, unit; у overhead ещё base, у labor '
                                        '— with_contributions и contributions (процент взносов), у vat — usn.'))
    s.put(path, r, words)


def _set_margin(pr, s, parts, v, by):
    field = parts[1] if len(parts) > 1 else 'value'
    m = OrderedDict(pr.get('margin') or {})
    if is_no(v):
        s.unknown('margin.%s' % ('kind' if field == 'kind' else 'value'), 'правило прибыли')
        return
    if field == 'kind':
        k = v if v in ('markup', 'share') else _word_map(
            v, MARGIN_KIND, 'вида прибыли', 'Вид — «наценка» или «доля в цене».')
        m['kind'] = k
        words = 'прибыль в цене — %s' % MARGIN_TEXT[k]
    elif field == 'value':
        n = _odno_chislo(v, 'процент прибыли', 'процент прибыли')
        if n is None or n < 0 or n >= 100:
            raise Refusal(10, 'MARGIN', work('Процент прибыли — число от 0 до 100; в «%s» его нет. Спроси человека '
                                             'ещё раз.' % v))
        m['value'] = num_out(n)
        m['unit'] = '%'
        for f in ('date', 'source', 'valid_until', 'state', 'by'):
            m.pop(f, None)
        _rate_defaults(m, by, v, pr)
        words = 'прибыль по умолчанию: %s %%, %s' % (m['value'], 'подтверждено (%s)' % m['by']
                                                     if m['state'] == 'confirmed' else 'условное, не подтверждено')
    elif field in ('date', 'until'):
        d = parse_date(v)
        if not d:
            raise Refusal(10, 'DATE', work('Дата — ГГГГ-ММ-ДД или ДД.ММ.ГГГГ; «%s» не так.' % v))
        if field == 'date':
            _ne_budushchaya(d, 'правило прибыли', pr)
            m['date'] = d.isoformat()
            m['valid_until'] = (d + datetime.timedelta(days=RATE_DAYS)).isoformat()
        else:
            m['valid_until'] = d.isoformat()
        words = 'правило прибыли: %s %s' % ('дата' if field == 'date' else 'действует до', d.isoformat())
    elif field == 'source':
        m['source'] = v
        words = 'правило прибыли: источник — %s' % v
    elif field == 'state':
        st = RATE_STATES.get(v.strip().lower())
        if not st:
            raise Refusal(10, 'STATE', work('Состояние — confirmed, placeholder или expired.'))
        if st == 'confirmed':
            if not by:
                raise Refusal(10, 'BY', work('Подтверждённое правило — с именем: добавь by=@kto.'))
            m['by'] = by
        m['state'] = st
        words = 'правило прибыли: %s' % st
    else:
        raise Refusal(11, 'USAGE', work('Правило прибыли — margin.kind, margin.value, margin.date, margin.source, '
                                        'margin.until, margin.state.'))
    s.put('margin', m, words)


RX_HOURS = re.compile(r'(\d+)\s*(?:час|ч\b|ч\.)')
RX_DAYS = re.compile(r'(\d+)\s*(?:[а-я]+\s+)?(?:дн|день|дня|сут)')


def complaint_words(c):
    """Окно уведомления словами: «24 ч», «3 календарных дн.» или «не задано»."""
    if c.get('hours'):
        return '%s ч' % c['hours']
    if c.get('days'):
        return '%s %s дн.' % (c['days'], DAY_KIND_TEXT.get(c.get('day_kind'), ''))
    return 'не задано'


def _set_complaint(pr, s, kv):
    c = OrderedDict(pr.get('complaint_window') or {})
    said = kv.get('complaint') or kv.get('complaint.days')
    if said is not None:
        if is_no(said):
            s.unknown('complaint_window', 'срок уведомления о браке')
            return
        t = said.lower().replace('ё', 'е')
        mh, md = RX_HOURS.search(t), RX_DAYS.search(t)
        for f in ('days', 'hours', 'day_kind', 'source'):  # новый ответ — новая запись окна
            c.pop(f, None)
        if mh and (not md or mh.start() < md.start()) and 'complaint.days' not in kv:
            # «24 часа» — срок в часах, подряд, без календарных и рабочих: дней из часов не делаем
            c['hours'] = int(mh.group(1))
            c['days'] = None
            c['day_kind'] = None
        else:
            n = int(md.group(1)) if md else parse_num(said)
            if n is None or n <= 0 or not float(n).is_integer():
                raise Refusal(10, 'DAYS', work('В ответе «%s» нет целого числа дней или часов. Спроси человека ещё '
                                               'раз: сколько дней (или часов) на уведомление заказчика о браке.' % said))
            c['days'] = int(n)
            c['hours'] = None
            for w, v in DAY_KIND.items():
                if w in t:
                    c['day_kind'] = v
            if md and 'сут' in md.group(0) and not c.get('day_kind'):
                c['day_kind'] = 'calendar'      # сутки — календарные
        if 'complaint' in kv and not kv.get('complaint.source'):
            c.setdefault('source', 'со слов %s: «%s»' % (s.by or 'человека', said))
    if kv.get('complaint.kind') and not c.get('hours'):
        c['day_kind'] = _word_map(kv['complaint.kind'], DAY_KIND, 'вида дней', 'Дни — календарные или рабочие.')
    if kv.get('complaint.source'):
        c['source'] = kv['complaint.source']
    if c.get('days') and not c.get('day_kind'):
        raise Refusal(10, 'DAYKIND', work('Не сказано, календарных или рабочих дней %d. Спроси человека: «%d дней — '
                                          'календарных или рабочих?» — и повтори команду с complaint.kind=@kind.'
                                          % (c['days'], c['days'])))
    s.put('complaint_window', c, 'уведомить заказчика о браке — за %s%s' % (
        complaint_words(c), ' (%s)' % c['source'] if c.get('source') else ''))


# ---------------------------------------------------------------- профиль словами

def cap(t):
    return t[:1].upper() + t[1:]


def summary(pr, day=None):
    lines = ['Профиль предприятия: %s' % show(profile_path())]
    lines.append('Предприятие: %s' % (pr.get('company') or 'не задано'))
    if pr.get('filled_by'):
        lines.append('Заполняет: %s' % pr['filled_by'])
    sites = pr.get('sites') or {}
    if not sites:
        lines.append('Площадок нет.')
    for name, s in sites.items():
        lines.append('Площадка «%s»%s: пояс %s; сутки с %s; %s; смены %s' % (
            name, ' (по умолчанию)' if name == pr.get('default_site') else '',
            zone_words(s['time_zone']) if s.get('time_zone') else 'НЕ ЗАДАН', s.get('day_start') or 'НЕ ЗАДАНО',
            NIGHT_TEXT.get(s.get('night_shift'), 'правило ночной смены НЕ ЗАДАНО'),
            ', '.join(s.get('shifts') or []) or 'не заданы'))
    systems = pr.get('systems') or {}
    for cat, title in SYSTEMS.items():
        sy = systems.get(cat)
        if sy:
            lines.append('%s: %s; время — %s' % (cap(title), '«%s»' % sy['name'] if sy.get('name')
                                                 else 'имя не названо',
                                                 zone_words(sy['zone']) if sy.get('zone') else 'пояс НЕ ЗАДАН'))
    voc = pr.get('vocabulary') or {}
    if voc:
        lines.append('Словарь: %s' % '; '.join('%s — «%s»' % (VOCAB[k], v) for k, v in voc.items() if k in VOCAB))
    for kind, title in RATES.items():
        r = (pr.get('rates') or {}).get(kind)
        st = rate_state(r, day, pr)
        if st == 'missing':
            lines.append('%s: нет' % cap(title))
            continue
        extra = ''
        if kind == 'overhead':
            extra = '; база %s' % {'machine_hour': 'машино-час', 'labor_percent': '% от зарплаты'}.get(
                r.get('base'), 'НЕ НАЗВАНА')
        if kind == 'labor':
            extra = '; %s' % {True: 'с взносами', False: 'без взносов, взносы %s' % (
                '%s %% сверху' % r['contributions_pct'] if r.get('contributions_pct') is not None
                else 'НЕ НАЗВАНЫ')}.get(r.get('with_contributions'), 'с взносами или без — НЕ СКАЗАНО')
        lines.append('%s: есть; на %s; до %s; источник — %s; %s%s' % (
            cap(title), r.get('date') or '—', (rate_until(r) or '—'), r.get('source') or '—',
            RATE_STATE_TEXT[st], extra))
    m = pr.get('margin') or {}
    lines.append('Правило прибыли: %s; %s' % (
        MARGIN_TEXT.get(m.get('kind'), 'вид НЕ ЗАДАН (наценка или доля в цене)'),
        'по умолчанию %s %%, %s' % (m['value'], RATE_STATE_TEXT[rate_state(m, day, pr)]) if m.get('value') is not None
        else 'процент не задан'))
    lines.append('Ревизия чертежа в учётной системе: %s' % (pr.get('revision_in_1c') or 'место не задано'))
    c = pr.get('complaint_window') or {}
    lines.append('Срок уведомления о браке: %s' % complaint_words(c))
    sv = pr.get('scrap_valuation') or {}
    lines.append('Брак в рублях — по: %s' % SCRAP.get(sv.get('basis'), 'не задано'))
    waiting = [p for p in pr.get('proposed') or [] if p.get('state') in ('pending', 'shown')]
    if waiting:
        lines.append('Ждут подтверждения: %s из файлов (не используются, пока вы не скажете «да»)' %
                     plural(len(waiting), 'значение', 'значения', 'значений'))
    return '\n'.join(lines)
