# -*- coding: utf-8 -*-
"""Вид страницы «Предприятие сегодня»: модель (договор factory-today) → страница в общем оформлении набора
(eplib/oformlenie.py — копия gm-copilot/dizayn/oformlenie.py; образец — макет «Предприятие сегодня») и короткий текст человеку.

Вид ничего не ищет в папках: всё берёт из модели. Выводы словами — сколько дел не ждут, какая потеря времени больше,
расходятся ли записи — считает из той же модели; нет данных — нет вывода. Красного нет: умбра ■ — стоит, срок прошёл;
охра ▲ — отклонение и старое; серый ○ — нет данных. Путей, меток и команд на странице нет: только слова человека.
Печать — один лист A4 альбомом.
"""
import datetime
import html as H
import re

from . import oformlenie as OF
from .zavod import fmt_ts, parse_ts, rub

SOSTOYANIE_ISTOCHNIKA = {'ok': 'на дату', 'stale': 'устарело', 'empty': 'нет записей'}
PRICHINA = {'advisory': 'предложено', 'technician_confirmed': 'подтверждено наладчиком'}
NALADCHIK = {'confirmed': 'подтверждён', 'pending': 'ждёт', 'skipped': 'пропущен'}
AKT = {'blocked': 'нет требования', 'awaiting_approval': 'ждёт подтверждения', 'open': 'открыт', 'closed': 'закрыт'}
BRATSYA = {'draft': 'браться ли — не решено', 'confirmed': 'берёмся', 'declined': 'не берёмся'}
VYBOR = {'award': 'выбран поставщик', 'split_award': 'выбраны поставщики', 'no_award': 'никого не выбрали',
         'rebid': 'решено запросить заново'}
POVOD = {'direct': 'напрямую', 'quote': 'для КП', 'supplier_caused_flag': 'по отметке «вина поставщика»'}
ISKLYUCHENIE = {'machine_down': 'станок стоит', 'late_order': 'опаздывает заказ', 'quality_hold': 'удержание по качеству'}
POTERI = {'ostanovki': 'остановки', 'medlennaya': 'медленную работу', 'brak': 'брак'}


def e(x):
    return H.escape('' if x is None else str(x))


def nd(x):
    """Пустое — «нет данных», а не ноль."""
    return 'нет данных' if x is None else str(x)


def qty(d):
    if not isinstance(d, dict) or not d:
        return None
    return '; '.join('%s %s' % (rub(v) if isinstance(v, (int, float)) else v, k) for k, v in d.items())


def pct(x):
    return None if x is None else OF.procent(float(x))


def money(x, ne_menee=False):
    return None if x is None else '%s%s руб' % ('не менее ' if ne_menee else '', rub(x))


def source_of(m, key):
    return next((s for s in m['sources'] if s['key'] == key), None)


def empty_line(m, *keys):
    """«нет записей — искали: …» по пустым источникам блока."""
    s = [source_of(m, k) for k in keys]
    return ('p', '○ Нет записей — искали: %s.' % '; '.join(x['where'] for x in s if x), 'small')


def prichina(b):
    """Причина из записи поломки словами: «Наладчик проверил: …» в начале снимается — кто подтвердил, скажет хвост."""
    c = str(b.get('cause') or '').strip().rstrip('. ')
    if not c:
        return None
    c = re.sub(r'^наладчик\s+(?:проверил|подтвердил|сказал|нашёл)\s*[:,—-]\s*', '', c, flags=re.I)
    if b.get('cause_state') == 'technician_confirmed':
        return '%s — подтвердил наладчик' % c
    return '%s — предположение, %s' % (c, {'pending': 'наладчик ещё не смотрел', 'skipped': 'наладчик не проверял'}
                                       .get(b.get('technician_step'), 'наладчик не подтвердил'))


def bez_kandidata(v):
    """«Кандидат: наладка сбита…» → «наладка сбита…»: что это версия, скажет фраза рядом."""
    c = re.sub(r'^кандидат\s*[:—-]\s*', '', str(v or '').strip().rstrip('. '), flags=re.I)
    return c[:1].lower() + c[1:] if c[:1].isupper() and not c[1:2].isupper() else c


def kogda(v):
    """«04.12, 18:40» — коротко для карточки; без времени — дата."""
    t = parse_ts(v)
    if isinstance(t, datetime.datetime):
        return t.strftime('%d.%m, %H:%M')
    return fmt_ts(v)


def _pozzhe(a, b):
    """a позже b (оба — время с поясом или дата); не сравнить — False."""
    ta, tb = parse_ts(a), parse_ts(b)
    try:
        return ta is not None and tb is not None and ta > tb
    except TypeError:
        return False


# ---------------------------------------------------------------- выводы из модели

def dela(m):
    """«Решить сегодня»: карточки {vid, zag, tekst, sdelat, imya} — угроза людям, станок стоит, срок уведомления
    прошёл, данные цеха устарели. Число дел в заголовке — по числу карточек, а не текстом."""
    out = []
    for s in m['safety']:
        if s['state'] == 'threat':
            out.append({'vid': 'stop', 'zag': 'Угроза людям: %s' % s['asset'], 'imya': 'угроза на станке %s' % s['asset'],
                        'tekst': 'С %s: %s.' % (kogda(s['started_at']), s['reason'] or 'причина не записана'),
                        'sdelat': 'работы на станке — только по наряду-допуску'})
        else:
            out.append({'vid': 'vnimanie', 'zag': 'Безопасность неизвестна: %s' % s['asset'],
                        'imya': 'безопасность на станке %s' % s['asset'],
                        'tekst': 'С %s: об угрозе людям в записи поломки ничего нет.' % kogda(s['started_at']),
                        'sdelat': 'выяснить до работ'})
    zakazy = {}
    for d in m['shop']:
        for x in d['exceptions']:
            if x.get('kind') == 'machine_down' and x.get('impact'):
                zakazy.setdefault(x['ref'], x['impact'])
    for b in m['breakdowns']:
        if b['open'] and not any(s['asset'] == b['asset'] and s['state'] == 'threat' for s in m['safety']):
            pr = prichina(b)
            tekst = 'С %s%s.' % (kogda(b['started_at']), (': ' + pr[:1].lower() + pr[1:]) if pr else
                                 ', причина не записана')
            if zakazy.get(b['asset']):
                tekst += ' Задет %s.' % zakazy[b['asset']]
            out.append({'vid': 'stop', 'zag': '%s стоит' % b['asset'], 'imya': 'станок %s' % b['asset'], 'tekst': tekst,
                        'sdelat': None if b['cause'] and b['cause_state'] == 'technician_confirmed' else
                        'подтвердить причину у наладчика' if b['cause'] else 'разобрать поломку'})
    for a in m['acts']:
        prosrochen = a.get('escape_clock') and _pozzhe(m['built_at'], a['escape_clock'])
        if a['status'] != 'closed' and not a.get('notified') and prosrochen:
            komu = ', '.join(a['customers']) or 'заказчика'
            out.append({'vid': 'stop', 'zag': 'Акт %s: срок уведомления прошёл' % a['ncr_ref'],
                        'imya': 'уведомление заказчику по акту %s' % a['ncr_ref'],
                        'tekst': 'Уведомить %s нужно было до %s.' % (komu, fmt_ts(a['escape_clock'])),
                        'sdelat': 'отправить уведомление, если ещё не ушло'})
    s = source_of(m, 'shop_days')
    if s and s['state'] == 'stale':
        out.append({'vid': 'vnimanie', 'zag': 'Данные цеха устарели', 'imya': 'выгрузки цеха',
                    'tekst': 'Записи суток цеха не обновлялись с %s.' % fmt_ts(s['as_of']),
                    'sdelat': 'проверить задание выгрузки в 1С и MES'})
    return out


def i_spisok(slova):
    return slova[0] if len(slova) == 1 else '%s и %s' % (', '.join(slova[:-1]), slova[-1])


def zagolovok(m, karty):
    if not karty:
        return 'Сегодня срочных дел по записям нет'
    return 'Сегодня не ждут %s: %s' % (OF.skolko(len(karty), 'дело', 'дела', 'дел', 'n'),
                                       i_spisok([k['imya'] for k in karty]))


def rashozhdeniya(m):
    """Поломка открыта, а запись суток той площадки за тот же день или позже говорит «стоят к концу суток: 0»; или
    станок стоит по записи поломки, а в выгрузке MES его остановка закончена (mes_end исключения «станок стоит»)."""
    out = []
    for b in m['breakdowns']:
        if not b['open']:
            continue
        for d in m['shop']:
            if d['site'] != b['site'] or d['day'] < b['production_day']:
                continue
            if d.get('open_outages') == 0:
                out.append('▲ **Записи расходятся:** по записи о поломке %s стоит с %s, а в записи суток цеха за %s '
                           'стоящих станков нет. Уточните у мастера.' % (
                               b['asset'], kogda(b['started_at']), fmt_ts(d['day'])[:5]))
                break
            mes = next((x['mes_end'] for x in d.get('exceptions') or [] if x.get('kind') == 'machine_down' and
                        x.get('ref') == b['asset'] and x.get('mes_end')), None)
            if mes:
                out.append('▲ **Записи расходятся:** по записи о поломке %s стоит с %s, а в выгрузке MES остановка '
                           'закончилась %s. В сутках цеха станок считается стоящим. Уточните у мастера.' % (
                               b['asset'], kogda(b['started_at']), mes))
                break
    return out


# ---------------------------------------------------------------- блоки страницы

def svezhest(m):
    """Свежесть одной полосой: источники по дате, старые — охрой, пустые — серым; профиль — не данные, его нет."""
    grp = []
    segodnya = str(m.get('day') or '')[:10]
    for s in m['sources']:
        if s['key'] == 'profile' and s['state'] != 'empty':
            continue
        if s['state'] == 'empty':
            klyuch, vid = ('empty', 'записей нет' if not s['not_taken'] else 'ничего из найденного не учтено'), 'net'
        else:
            if not s['as_of']:
                data = 'дата не принята' if any('позже сегодняшней' in str(x) for x in s.get('notes') or [])                     else 'без даты'
            elif str(s['as_of'])[:10] == segodnya:
                data = 'сегодня'
            else:
                data = 'на %s' % fmt_ts(s['as_of'])[:5]
            klyuch = (s['state'], data + (', устарели' if s['state'] == 'stale' else ''))
            vid = 'vnimanie' if s['state'] == 'stale' else None
        for g in grp:
            if g[0] == klyuch:
                g[2].append(s['name'])
                break
        else:
            grp.append((klyuch, vid, [s['name']]))
    return ('svezhest', [(vid, '%s — %s' % (', '.join(imena), k[1])) for k, vid, imena in grp])


def sutki(m):
    """Левая колонка: сутки цеха — заголовок-вывод, числа, ступени OEE, станки."""
    if not m['shop']:
        return [('h', 2, 'Цех: сутки и неделя'), empty_line(m, 'shop_days')]
    d = m['shop'][0]
    p = OF.oee_poteri(d.get('availability'), d.get('performance'), d.get('quality'))
    zag = 'Сутки цеха %s' % fmt_ts(d['day'])[:5]
    if d['oee'] is not None:
        zag += ': OEE %s' % pct(d['oee'])
    if p:
        bolshe = max(POTERI, key=lambda k: p[k])
        zag += ', больше всего времени ушло на %s' % POTERI[bolshe]
    bloki = [('h', 2, zag)]
    cifry = []
    pl, ak = d['planned'] or {}, d['actual'] or {}
    obshchie = [u for u in ak if u in pl and pl[u]]
    if len(obshchie) == 1:
        u = obshchie[0]
        cifry.append({'chislo': '%s %s' % (OF.chislo(ak[u], 0, False), u), 'podpis': 'годных, план %s' % OF.chislo(pl[u], 0, False)})
        nedobor = pl[u] - ak[u]
        cifry.append({'chislo': OF.procent(ak[u] / float(pl[u])), 'vid': 'vnimanie' if nedobor > 0 else None,
                      'podpis': ('плана, не хватает %s %s' % (OF.chislo(nedobor, 0, False), u)) if nedobor > 0 else 'плана'})
    else:
        cifry.append({'chislo': qty(ak) or '○ нет данных', 'podpis': 'годных; план: %s' % (qty(pl) or 'нет данных')})
    cifry.append({'chislo': '%s мин' % rub(d['downtime_minutes']) if d['downtime_minutes'] is not None else '○ нет данных',
                  'podpis': 'простой'})
    cifry.append({'chislo': '%s ₽' % rub(d['loss_scrap_rub']) if d['loss_scrap_rub'] is not None else '○ не оценён',
                  'podpis': 'брак по плановой себестоимости'})
    bloki.append(('cifry', cifry))
    if p:
        bloki.append(('stupeni', {'dostupnost': d['availability'], 'proizvoditelnost': d['performance'],
                                  'kachestvo': d['quality']}))
        bloki.append(('p', OF.stupeni_vyvod(d['availability'], d['performance'], d['quality']), 'small'))
    else:
        bloki.append(('metka', 'net', 'Ступени OEE не построены: в записи суток нет доступности, производительности '
                                      'или качества.'))
    for r in rashozhdeniya(m):
        bloki.append(('metka', 'vnimanie', r[2:]))
    if not d['complete']:
        bloki.append(('p', '▲ Сутки неполные: %s. Это разрыв в данных, а не плохой день.' % (
            '; '.join(d['gaps']) or 'чего не хватает — не записано'), 'small'))
    stroki = []
    for b in m['breakdowns']:
        if b['open'] or (m['period'] and b['production_day'] < m['period']['day_from']):
            continue          # стоящий станок уже в «Решить сегодня» и в «Поломках»; раньше недели — в «Поломках»
        sost = 'запущен' + ((', простой %s мин' % rub(b['duration_minutes'])) if b['duration_minutes'] is not None else '')
        pr = prichina(b)
        stroki.append([b['asset'], sost + ((' — ' + pr) if pr else '')])
    if stroki:
        bloki.append(('table', {'shapka': ['Станок', 'Поломки за неделю'], 'stroki': stroki, 'chislovye': []}))
    if len(m['shop']) > 1:
        ned = []
        for x in m['shop'][1:]:
            ned.append([fmt_ts(x['day']), x['site'], nd(qty(x['actual'])), nd(pct(x['oee'])),
                        nd(None if x['downtime_minutes'] is None else '%s мин' % rub(x['downtime_minutes'])),
                        'полные' if x['complete'] else '▲ неполные'])
        p_ = m['period']
        bloki.append(('table', {'podpis': 'Неделя цеха: %s — %s' % (fmt_ts(p_['day_from']), fmt_ts(p_['day_to'])),
                                'shapka': ['Сутки', 'Площадка', 'Годные', 'OEE', 'Простой', 'Полнота'], 'stroki': ned}))
    return bloki


def razdel_polomki(m):
    if not m['breakdowns'] and source_of(m, 'breakdowns')['state'] == 'empty':
        return ('razdel', 'Поломки', [('p', 'Безопасность не оценивалась: записей поломок нет.'),
                                      empty_line(m, 'breakdowns')])
    sp = []
    for s in m['safety']:
        if s['state'] == 'threat':
            sp.append('■ **угроза людям:** станок %s («%s»), с %s — %s. Работы — только по наряду-допуску.' % (
                s['asset'], s['site'], fmt_ts(s['started_at']), s['reason'] or 'причина не записана'))
        else:
            sp.append('▲ **безопасность неизвестна:** станок %s («%s»), с %s — об угрозе людям в записи ничего нет, '
                      'выясните до работ.' % (s['asset'], s['site'], fmt_ts(s['started_at'])))
    if not m['safety']:
        sp.append('Угроз людям в записях о поломках нет.')
    for b in m['breakdowns']:
        pr = prichina(b)
        sp.append('%s%s, %s: %s%s. %s.' % (
            '■ ' if b['open'] else '', b['asset'], kogda(b['started_at']),
            'стоит' if b['open'] else 'запущен', '' if b['open'] or b['duration_minutes'] is None
            else ', простой %s мин' % rub(b['duration_minutes']),
            (pr[:1].upper() + pr[1:]) if pr else 'Причина не записана'))
    if not m['breakdowns']:
        sp.append('Открытых поломок и поломок за неделю цеха в записях нет.')
    if m.get('breakdowns_earlier'):
        sp.append('Раньше недели закрыто поломок: %d — они в записях поломок, на странице их нет.' % m['breakdowns_earlier'])
    return ('razdel', 'Поломки', [('p', x) for x in sp])


def razdel_akty(m):
    if not m['acts']:
        return ('razdel', 'Акты о несоответствии', [empty_line(m, 'acts')])
    sp = []
    for a in m['acts']:
        mo = a['money']
        if mo is None:
            dengi = 'записи денег брака нет'
        else:
            dengi = 'брак %s, %s' % (nd(money(mo['summa'], mo['ne_menee'])),
                                     'подтверждено' if mo['state'] == 'confirmed' else 'оценка')
        znak = '' if a['status'] == 'closed' else '▲ '
        summary = str(a['summary'] or '').rstrip('. ')
        if a.get('notified'):
            uved = ' Уведомление заказчику отправлено %s, %s.' % (kogda(a['notified']['at']),
                                                                 a['notified']['by'] or 'кто — не записано')
        elif a['status'] != 'closed' and a.get('escape_clock_unknown'):
            uved = ' Окно уведомления заказчика неизвестно: в договоре не нашлось.'
        else:
            uved = ''
        sp.append('%s%s, %s: %s. %s. Акт %s, срок — %s, ответственный %s. 8D: %s%s. %s.' % (
            znak, a['ncr_ref'], ', '.join(a['customers']) or a['site'], a['part'], summary[:1].upper() + summary[1:],
            AKT.get(a['status'], a['status']), fmt_ts(a['due_date']) if a['due_date'] else 'не назначен',
            a['owner'] or 'не назначен', a['eight_d_step'] or 'не разбиралось',
            ('; главная версия — %s, пока это версия, а не установленная причина' % bez_kandidata(a['leading_cause']))
            if a['leading_cause'] else '', dengi[:1].upper() + dengi[1:]) + uved)
    return ('razdel', 'Акты о несоответствии', [('p', x) for x in sp])


def razdel_kp(m):
    bloki = []
    if not m['sales']:
        bloki.append(empty_line(m, 'inquiries', 'quotes'))
    for s in m['sales']:
        kp = ('КП, редакция %s, выпущено %s' % (s['quote']['rev'], fmt_ts(s['quote']['released_at'])[:10])) \
            if s['quote'] else 'КП не выпущено'
        var = '; '.join('%s %s — %s' % (rub(v['qty']) if v['qty'] is not None else 'нет данных', v['uom'],
                                        money(v['summa']) or 'нет данных') for v in s['variants'])
        if s['order']:
            o = s['order']
            zakaz = 'Заказ получен: %s %s' % (rub(o['qty']) if o.get('qty') is not None else 'нет данных',
                                              o.get('uom') or '')
        elif s.get('refused'):
            zakaz = 'Заказчик отказался %s%s' % (kogda(s['refused']['at']), (': ' + s['refused']['reason'].rstrip('.'))
                                                if s['refused'].get('reason') else '')
        else:
            zakaz = 'Заказа пока нет'
        bratsya = BRATSYA.get(s['decision'], 'решение не записано')
        bloki.append(('p', '%s, %s: %s%s. %s%s.' % (
            s['ref'], nd(s['customer']), (bratsya + ', ') if s['decision'] != 'confirmed' else '', kp,
            ('Ожидаемая выручка без НДС: %s. ' % var) if var else
            ('Ожидаемой выручки нет. ' if s.get('refused') else 'Выручка не оценена. '), zakaz)))
    for p in m['supply']:
        povod = {'quote': ' (для КП %s)' % p['trigger_ref'] if p['trigger_ref'] else ' (для КП)',
                 'supplier_caused_flag': ' (по вине поставщика%s)' % ((', ' + p['trigger_ref']) if p['trigger_ref'] else '')
                 }.get(p['trigger'], '')
        bloki.append(('p', '%sЗакупка %s%s: %s%s, предложений — %d%s.' % (
            '' if p['decision'] else '○ ', p['event_ref'], povod, VYBOR.get(p['decision'], 'выбор не сделан'),
            (' — ' + ', '.join(p['suppliers'])) if p['suppliers'] else '', p['bids'],
            ('; к сроку не ответили: %s' % ', '.join(p['no_answer'])) if p.get('no_answer') and not p['decision']
            else '')))
    if m['sales']:
        bloki.append(('p', 'Варианты по количеству — альтернативы, они не складываются; ожидаемая выручка станет '
                           'выручкой, когда придёт заказ.', 'small'))
    if not m['supply']:
        bloki.append(empty_line(m, 'supply', 'bids'))
    elif any(p['decision'] for p in m['supply']):
        bloki.append(('p', 'Выбор поставщика — ещё не заказ: заказ оформляет закупщик в учётной системе.', 'small'))
    return ('razdel', 'КП и заказы, закупки', bloki)


def razdel_dengi(m):
    mo = m['money']
    if mo['report_day'] is None:
        return ('razdel', 'Деньги производства', [('p', '○ Деньги производства не собраны: отчёта финансов нет. Суммы '
                                                         'брака по актам и выручки по КП — из записей модулей, у финансов их нет.')])
    b = [('p', 'По отчёту финансов от %s%s. Это оценки по ставкам модулей, а не бухгалтерский учёт.' % (
        fmt_ts(mo['report_day']), ' — ▲ отчёт устарел' if mo['report_stale'] else ''), 'small')]
    for s in mo['shop']:
        b.append(('p', 'Цех «%s», простой и брак: %s; %s%s.' % (
            s['site'], ('подтверждено %s (суток: %s)' % (money(s['confirmed']), s['days_confirmed']))
            if s['confirmed'] is not None else 'подтверждённых суток нет',
            ('оценка %s (суток: %s)' % (money(s['estimate']), s['days_estimate'])) if s['estimate'] is not None
            else 'оценок нет', ('; не оценено суток: %s' % s['days_unpriced']) if s['days_unpriced'] else '')))
    a = mo['acts']
    if a:
        b.append(('p', 'Брак по актам: %s; %s%s.' % (
            ('подтверждено %s' % money(a['confirmed'], a['confirmed_min'])) if a['confirmed'] is not None else
            'подтверждённого нет',
            ('оценка %s' % money(a['estimate'], a['estimate_min'])) if a['estimate'] is not None else 'оценки нет',
            ('; не оценено актов: %s' % a['unpriced']) if a['unpriced'] else '')))
    if not mo['shop'] and not a:
        b.append(('p', '○ В отчёте финансов нет ни суток цеха, ни актов.'))
    b.append(('p', 'Брак суток и брак по акту не складываются: это могут быть одни и те же детали.', 'small'))
    for c in mo['checks']:
        if c['state'] != 'match':
            b.append(('p', '▲ **%s — расходится:** в записях модулей %s, у финансов %s.' % (
                c['what'][:1].upper() + c['what'][1:], nd(money(c['modules'])), nd(money(c['finance'])))))
    if mo['checks'] and all(c['state'] == 'match' for c in mo['checks']):
        b.append(('p', 'Сверка с записями модулей: всё сходится.', 'small'))
    if mo['outside']:
        b.append(('p', '▲ Финансы ещё не видели: %s.' % '; '.join(mo['outside'])))
    return ('razdel', 'Деньги производства', b)


def svyazi(m):
    """Как одно дело видно в двух местах — для сверки, внизу страницы."""
    if not m['links']:
        return [('p', '○ Связей по записям нет: записей одного дела в двух местах пока нет.', 'small')]
    return [('h', 3, 'Одно дело в двух местах'),
            ('ul', ['%s%s' % ('' if l['state'] == 'yes' else '▲ ', l['text']) for l in m['links']], 'melko'),
            ('p', 'Связь — только по ссылкам в самих записях: номер акта, станок и сутки, номер запроса, запись в '
                  'отчёте финансов.', 'small')]


def istochniki(m):
    stroki = []
    for s in m['sources']:
        data = fmt_ts(s['as_of']) if s['as_of'] else ('настройки' if s['key'] == 'profile' and s['records'] else '—')
        ne = ('не учтено: %d' % s['not_taken']) if s['not_taken'] else ''
        primech = '; '.join(x for x in ([('искали: ' + s['where']) if s['state'] == 'empty' and not s['not_taken'] else
                                         ('срок %d дн.' % s['srok_days'] if s.get('srok_days') else ''), ne] +
                                        list(s.get('notes') or [])) if x)
        sost = {'ok': 'на дату', 'stale': '▲ устарело', 'empty': '○ нет записей'}[s['state']]
        if s['state'] == 'empty' and s['not_taken']:
            sost = '○ ничего из найденного не учтено'
        stroki.append([s['name'], sost, data, str(s['records']), primech or '—'])
    bloki = [('h', 3, 'Источники'), ('table', {'shapka': ['Источник', 'Состояние', 'На дату', 'Записей', 'Заметки'],
                                                'stroki': stroki, 'chislovye': [3]})]
    if m['not_taken']:
        bloki += [('h', 3, 'Не учтено'), ('ul', ['%s: %s (%s)' % (x['source'], x['why'], x['file'].rsplit('/', 1)[-1])
                                               for x in m['not_taken']])]
    return bloki


def dokument(m):
    """Модель → документ общего оформления (альбом A4)."""
    kto = m['company'] or 'профиля предприятия нет'
    sites = ', '.join('«%s»' % s for s in m['sites']) or 'площадки не названы'
    karty = dela(m)
    bloki = [svezhest(m), ('h', 2, 'Решить сегодня')]
    if karty:
        bloki.append(('resheniya', karty, 'ryad'))
    else:
        bloki.append(('p', 'По записям срочного нет: станки не стоят, сроки уведомлений не прошли, угроз людям не '
                           'отмечено.'))
    bloki.append(('kolonki', sutki(m), [razdel_polomki(m), razdel_akty(m), razdel_kp(m), razdel_dengi(m)]))
    # сверка и источники — внизу, свёрнуто: странице они не нужны по ходу чтения, проверяющему — нужны
    bloki.append(('html', OF.Html('<details class="tiho"><summary>Как сверено и откуда данные</summary>%s</details>' %
                                  OF.bloki_html(svyazi(m) + istochniki(m)))))
    podval = 'Страница только читает данные: в 1С, MES и другие системы ничего не записано. Чего нет — «нет данных», а не ноль.'
    if m['not_taken']:
        podval += ' Записи с датой из будущего и испорченные не учтены — они внизу, в «Не учтено».'
    built = fmt_ts(m['built_at'])
    return {'tip': 'otchet', 'albom': True, 'shirina': 1240,
            'kolontitul': 'Предприятие сегодня · %s' % built,
            'okno': 'Предприятие сегодня %s' % fmt_ts(m['day'])[:5],
            'vid': 'Предприятие сегодня · %s, %s %s · %s' % (kto, 'площадки' if len(m['sites']) > 1 else 'площадка', sites,
                                                     built.replace(' ', ', ', 1)),
            'zagolovok': zagolovok(m, karty), 'bloki': bloki, 'podval': [podval],
            'css': 'details.tiho{margin-top:32px;font-size:13px;color:var(--ink3)}details.tiho summary{cursor:pointer;'
                   'color:var(--ink2)}details.tiho h3{margin-top:12px}@media print{details.tiho{display:none}}'}


def html(m):
    """Модель → страница: «Решить сегодня» сверху, слева сутки цеха, справа поломки, акты, КП, деньги, связи."""
    return OF.html(dokument(m))


# ---------------------------------------------------------------- коротко человеку

def kratko(m):
    """Несколько строк главного — для «СКАЖИ ЧЕЛОВЕКУ». Только слова, без путей."""
    L = ['Предприятие сегодня, %s — %s.' % (fmt_ts(m['day']), m['company'] or 'профиля предприятия нет')]
    L.append(zagolovok(m, dela(m)) + '.')
    ugr = [s for s in m['safety'] if s['state'] == 'threat']
    nez = [s for s in m['safety'] if s['state'] == 'unknown']
    if ugr:
        L.append('Угроза людям: %s.' % '; '.join('станок %s — %s' % (s['asset'], s['reason'] or 'причина не записана')
                                                for s in ugr))
    if nez:
        L.append('Безопасность неизвестна: станки %s — выясните до работ.' % ', '.join(s['asset'] for s in nez))
    if source_of(m, 'breakdowns')['state'] == 'empty':
        L.append('Безопасность не оценивалась: записей поломок нет.')
    elif not m['safety']:
        L.append('Угроз людям в записях о поломках нет.')
    op = [b for b in m['breakdowns'] if b['open']]
    if op:
        L.append('%s: %s.' % ('Стоит' if len(op) == 1 else 'Стоят', '; '.join(
            '%s с %s' % (b['asset'], kogda(b['started_at'])) for b in op)))
    if m['shop']:
        d = m['shop'][0]
        L.append('Цех «%s», сутки %s%s: годные %s, OEE %s, простой %s.' % (
            d['site'], fmt_ts(d['day']), '' if d['complete'] else ' (неполные)', qty(d['actual']) or 'нет данных',
            pct(d['oee']) or 'нет данных',
            'нет данных' if d['downtime_minutes'] is None else '%s мин' % rub(d['downtime_minutes'])))
    else:
        L.append('Записей суток цеха нет.')
    otkr = [a for a in m['acts'] if a['status'] != 'closed']
    if otkr:
        L.append('Открытые акты: %s.' % '; '.join(
            '%s (8D: %s)' % (a['ncr_ref'], a['eight_d_step'] or 'не разбиралось') for a in otkr))
    if m['sales']:
        zak = sum(1 for s in m['sales'] if s['order'])
        L.append('Запросов заказчиков: %d, %s.' % (len(m['sales']), ('заказов получено: %d' % zak) if zak else
                                                    'заказов пока нет'))
    mo = m['money']
    if mo['report_day'] is None:
        L.append('Деньги производства финансы ещё не собирали.')
    else:
        L.append('Деньги производства — по отчёту финансов от %s%s; с записями модулей %s.' % (
            fmt_ts(mo['report_day']), ' (устарел)' if mo['report_stale'] else '',
            'расходятся — смотрите страницу' if any(c['state'] == 'mismatch' for c in mo['checks']) else 'сходятся'
            if mo['checks'] else 'сверять нечего'))
    pusto = [s['name'] for s in m['sources'] if s['state'] == 'empty' and not s['not_taken']]
    star = [s['name'] for s in m['sources'] if s['state'] == 'stale']
    if star:
        L.append('Устарело: %s.' % ', '.join(star))
    if pusto:
        L.append('Нет записей: %s.' % ', '.join(pusto))
    if m['not_taken']:
        L.append('Не учтено записей: %d — причины на странице.' % len(m['not_taken']))
    return '\n'.join(L)
