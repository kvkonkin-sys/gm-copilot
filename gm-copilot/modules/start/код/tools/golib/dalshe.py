# -*- coding: utf-8 -*-
"""«Что дальше» — следующие шаги по записям предприятия, со сроком из самих записей.

Источник один — модель страницы «Предприятие сегодня» (договор factory-today): её публичная функция zavod.build()
модуля «Профиль предприятия». Сами записи модулей здесь не читаются и модель не пересобирается по-своему: что
модель не взяла (испорчено, дата из будущего), того нет и здесь. Шаг — строка словами человека и навык, который его
ведёт; срок — только из записи. Нет срока в записи — «срока нет», а не «просрочено».
"""
import datetime
import re

KP_DNI = 5            # КП без ответа заказчика: с этого дня — напоминание первым рядом со сроками
SKORO_CHASOV = 48     # срок ближе этого — «скоро»
POKAZAT = 7           # шагов в ответе; остальные — числом


def parse_ts(v):
    """Время с поясом → datetime; дата → date; иначе None (как в договоре: время без пояса — не время)."""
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
    return t.date() if isinstance(t, datetime.datetime) else t


def _ts(_x, v):
    return parse_ts(v)


def _kogda(_x, v):
    t = parse_ts(v)
    if isinstance(t, datetime.datetime):
        return t.strftime('%d.%m.%Y %H:%M')
    if isinstance(t, datetime.date):
        return t.strftime('%d.%m.%Y')
    return 'нет данных'


def segodnya(m):
    """День и «сейчас» — те, на которые собрана модель: срок сравнивается с тем же днём, что у страницы."""
    return datetime.datetime.fromisoformat(m['built_at']), datetime.date.fromisoformat(m['day'])


def _sdvig(srok, now, today):
    """Срок → (просрочен ли, скоро ли, слова «осталось …» / «прошёл»). Дата без времени — конец того дня."""
    t = _ts(None, srok)
    if t is None:
        return False, False, ''
    if isinstance(t, datetime.datetime):
        ost = (t - now).total_seconds() / 3600.0
        if ost < 0:
            return True, False, 'прошёл'
        return False, ost <= SKORO_CHASOV, ('осталось %d ч' % ost if ost < SKORO_CHASOV else '')
    if t < today:
        return True, False, 'прошёл'
    dn = (t - today).days
    return False, dn <= 1, ('сегодня' if dn == 0 else 'завтра' if dn == 1 else '')


def _shag(delo, tekst, slova, modul, srok=None, prosrochen=False, skoro=False, ugroza=False):
    return {'delo': delo, 'text': tekst, 'words': slova, 'module': modul, 'due': srok, 'overdue': prosrochen,
            'soon': skoro, 'safety': ugroza}


def _srok_slovami(srok, prosrochen, dop):
    s = _kogda(None, srok)
    if prosrochen:
        return '%s — прошёл' % s
    return '%s%s' % (s, (' (%s)' % dop) if dop else '')


def shagi(m, now, today):
    """Модель «Предприятия сегодня» → список шагов (не отсортирован)."""
    out = []
    # угрозы людям — первыми, всегда
    for s in m.get('safety') or []:
        tekst = 'Станок %s («%s»): %s.' % (s['asset'], s['site'], 'угроза людям' if s['state'] == 'threat' else
                                          'есть ли угроза людям, не записано')
        if s.get('reason'):
            tekst = tekst[:-1] + ' — %s.' % s['reason']
        out.append(_shag('breakdown', tekst, 'станок %s: угроза людям' % s['asset'], 'breakdown', ugroza=True))
    # качество: уведомление заказчика и 8D
    for a in m.get('acts') or []:
        if a['status'] == 'closed':
            continue
        akt = 'Акт %s (%s)' % (a['ncr_ref'], a['part'])
        kto = ', '.join(a.get('customers') or []) or 'заказчик в записи не назван'
        if a['status'] in ('blocked', 'awaiting_approval'):
            out.append(_shag('ncr', '%s: %s.' % (akt, 'не найдено, какое требование нарушено, — акт не дописан' if
                                                 a['status'] == 'blocked' else 'акт ждёт подтверждения'),
                             'акт %s: дописать и подтвердить' % a['ncr_ref'], 'quality'))
        if a.get('notified'):
            pass        # уведомление отправлено — по словам человека в записи акта; шаг закрыт
        elif a.get('escape_clock_unknown'):
            tekst = ('%s: срок уведомления заказчика (%s) неизвестен — в договоре его нет. Где записаны условия '
                     'с заказчиком?' % (akt, kto))
            out.append(_shag('ncr', tekst, 'акт %s: срок уведомления неизвестен' % a['ncr_ref'], 'quality', None, False, True))
        elif a.get('escape_clock'):
            pr, sk, dop = _sdvig(a['escape_clock'], now, today)
            tekst = '%s: срок уведомления заказчика (%s) — %s.' % (akt, kto, _srok_slovami(a['escape_clock'], pr, dop))
            if pr:
                tekst += ' Отправлено ли уведомление, в записях не видно.'
            out.append(_shag('ncr', tekst, 'акт %s: уведомление заказчику' % a['ncr_ref'], 'quality',
                             a['escape_clock'], pr, sk))
        # срок по акту — ближайший: пока он совпадает с днём уведомления, это срок уведомления, он выше
        srok = a.get('due_date') if a.get('due_date') and (not a.get('escape_clock') or day_of(
            a['due_date']) != day_of(a['escape_clock'])) else None
        if not a.get('eight_d_step'):
            tekst = '%s: разбора причин (8D) нет.' % akt
            pr = sk = False
            if srok:
                pr, sk, dop = _sdvig(srok, now, today)
                tekst += ' Срок по акту — %s.' % _srok_slovami(srok, pr, dop)
            elif not a.get('escape_clock') or a.get('notified'):
                tekst += ' Срока в записи нет.'
            out.append(_shag('8d', tekst, 'акт %s: разбор причин, 8D' % a['ncr_ref'], 'quality', srok, pr, sk))
        else:
            tekst = '%s: 8D — %s.' % (akt, a['eight_d_step'].rstrip('.'))
            pr = sk = False
            if srok:
                pr, sk, dop = _sdvig(srok, now, today)
                tekst += ' Срок по акту — %s.' % _srok_slovami(srok, pr, dop)
            out.append(_shag('8d', tekst, 'акт %s: продолжить 8D' % a['ncr_ref'], 'quality', srok, pr, sk))
    # продажи: КП без ответа, заказ без денег, запрос без КП
    fin = (m.get('money') or {}).get('report_day')
    for s in m.get('sales') or []:
        if s.get('state') == 'superseded' or s.get('refused'):
            continue        # запрос заменён новым или заказчик от КП отказался — шагов по нему нет
        kto = s.get('customer') or 'заказчик не записан'
        q, o = s.get('quote'), s.get('order')
        if q and not o:
            vyp = _ts(None, q.get('released_at'))
            if vyp is None:
                tekst = 'КП по запросу %s (%s) выпущено, дата выпуска не записана: заказ получен?' % (s['ref'], kto)
                out.append(_shag('quote', tekst, 'КП %s: заказ получен?' % s['ref'], 'sales'))
            else:
                d = vyp.date() if isinstance(vyp, datetime.datetime) else vyp
                dn = (today - d).days
                tekst = 'КП по запросу %s (%s) выпущено %s — %s без ответа заказчика: заказ получен?' % (
                    s['ref'], kto, _kogda(None, q.get('released_at'))[:10], _dney(dn))
                out.append(_shag('quote', tekst, 'КП %s: заказ получен?' % s['ref'], 'sales', None, False,
                                 dn >= KP_DNI))
        elif o and s.get('in_finance') is not True:
            tekst = 'Заказ по КП %s (%s) получен%s, а у финансов в деньгах производства его нет%s.' % (
                s['ref'], kto, (' ' + _kogda(None, o.get('at'))) if o.get('at') else '',
                '' if fin else ': деньги производства ещё не собирали')
            out.append(_shag('cfo', tekst, 'собрать деньги производства: заказ по КП %s' % s['ref'], 'co-cfo'))
        elif not q:
            tekst = 'Запрос %s (%s): КП не выпущено' % (s['ref'], kto)
            if s.get('waiting_on'):
                tekst += '; ждёт: %s' % s['waiting_on']
            pr = sk = False
            if s.get('deadline'):
                pr, sk, dop = _sdvig(s['deadline'], now, today)
                tekst += '; срок ответа заказчику — %s' % _srok_slovami(s['deadline'], pr, dop)
            delo = 'quote' if s.get('decision') == 'confirmed' else 'inquiry'
            out.append(_shag(delo, tekst + '.', 'запрос %s: продолжить' % s['ref'], 'sales', s.get('deadline'), pr, sk))
    # снабжение: предложения есть, выбора нет; срок ответа прошёл, а поставщики молчат
    for p in m.get('supply') or []:
        molchat = p.get('no_answer') or []
        if p.get('decision') is None and p.get('bids'):
            tekst = 'Запрос поставщикам %s: предложений получено %d, сравнения и выбора нет.' % (p['event_ref'], p['bids'])
            if molchat:
                tekst += ' К сроку не ответили: %s.' % ', '.join(molchat)
            out.append(_shag('supply', tekst, 'запрос поставщикам %s: сравнить ответы' % p['event_ref'], 'supply'))
        elif p.get('decision') is None and molchat:
            tekst = ('Запрос поставщикам %s: срок ответа прошёл, поставщики не ответили — %s (из %d, кому запрос '
                     'ушёл). Напомнить или продлить срок.' % (p['event_ref'], ', '.join(molchat),
                                                               p.get('requested') or len(molchat)))
            out.append(_shag('supply', tekst, 'запрос поставщикам %s: поставщики не ответили' % p['event_ref'],
                             'supply', p.get('response_due'), True))
        elif p.get('decision') == 'rebid':
            tekst = 'Запрос поставщикам %s: решено запросить заново — новый запрос не записан.' % p['event_ref']
            out.append(_shag('supply', tekst, 'запрос поставщикам %s: запросить заново' % p['event_ref'], 'supply'))
    # поломки: станок стоит, причину не подтвердил наладчик, простой в сутках без разбора
    razobrany = set()
    for b in m.get('breakdowns') or []:
        razobrany.add((b['site'], b['asset']))
        if b['open']:
            tekst = 'Станок %s («%s») стоит с %s' % (b['asset'], b['site'], _kogda(None, b['started_at']))
            if b.get('technician_step') == 'pending':
                tekst += '; причину наладчик ещё не подтвердил'
            out.append(_shag('breakdown', tekst + '.', 'станок %s: продолжить разбор поломки' % b['asset'],
                             'breakdown'))
        elif b.get('technician_step') == 'pending':
            tekst = 'Поломка станка %s от %s: причину наладчик не подтвердил.' % (b['asset'], _kogda(None, b['started_at']))
            out.append(_shag('breakdown', tekst, 'станок %s: подтверждение наладчика' % b['asset'], 'breakdown'))
    for d in m.get('shop') or []:
        for x in d.get('exceptions') or []:
            if x.get('kind') == 'machine_down' and x.get('ref') and (d['site'], x['ref']) not in razobrany:
                razobrany.add((d['site'], x['ref']))
                tekst = 'Станок %s стоял %s («%s»), а разбора поломки нет.' % (
                    x['ref'], _kogda(None, d['day']), d['site'])
                out.append(_shag('breakdown', tekst, 'станок %s: разобрать поломку' % x['ref'], 'breakdown'))
    # цех: сутки не записаны или записаны неполными
    out += _sutki(m, today)
    # деньги производства: брак, КП и сутки, которых отчёт финансов не видел
    akty_bez_deneg = {'акт %s' % a['ncr_ref'] for a in m.get('acts') or [] if not a.get('money')}
    zakazy = ['КП %s' % s['ref'] for s in m.get('sales') or [] if s.get('order') and s.get('in_finance') is not True]
    ne_vidit = [l['source'] for l in m.get('links') or [] if l['state'] == 'no' and l['kind'] in (
        'scrap_in_money', 'quote_in_money', 'days_in_money') and l['source'] not in akty_bez_deneg and
        not any(l['source'] == z or l['source'].startswith(z + ',') for z in zakazy)]
    if ne_vidit:
        tekst = ('Этих денег производства финансы ещё не видят: %s.' % '; '.join(ne_vidit)) if fin else (
            'Деньги производства ещё не собирали, у финансов их нет: %s.' % '; '.join(ne_vidit))
        out.append(_shag('cfo', tekst, 'собрать деньги производства', 'co-cfo'))
    return out


def _sutki(m, today):
    out = []
    ist = {s['key']: s for s in m.get('sources') or []}
    sd = ist.get('shop_days') or {}
    if not sd.get('records'):
        if any(s.get('records') for k, s in ist.items() if k not in ('profile', 'shop_days')) or (
                ist.get('profile') or {}).get('records'):
            out.append(_shag('shop', 'Записей суток цеха нет — утренний отчёт ещё не записывали.',
                             'утренний отчёт цеха', 'shop-floor'))
        return out
    posl = {}
    for d in m.get('shop') or []:
        if d['site'] not in posl or d['day'] > posl[d['site']]:
            posl[d['site']] = d['day']
    vchera = today - datetime.timedelta(days=1)
    for site, den in sorted(posl.items()):
        dd = day_of(den)
        if dd and dd < vchera:
            s1 = dd + datetime.timedelta(days=1)
            prop = s1.strftime('%d.%m.%Y') if s1 == vchera else '%s–%s' % (s1.strftime('%d.%m'),
                                                                             vchera.strftime('%d.%m.%Y'))
            tekst = 'Сутки цеха «%s»: последние записаны за %s; за %s записей нет.' % (site, _kogda(None, den), prop)
            out.append(_shag('shop', tekst, 'утренний отчёт цеха: «%s», сутки после %s' % (site, _kogda(None, den)),
                             'shop-floor'))
    for d in m.get('shop') or []:
        if not d.get('complete') and d['day'] == posl.get(d['site']):
            chego = '; '.join(d.get('gaps') or []) or 'чего не хватает, не записано'
            tekst = 'Сутки %s («%s») записаны не полностью: %s.' % (_kogda(None, d['day']), d['site'], chego)
            out.append(_shag('shop', tekst, 'утренний отчёт цеха: дописать сутки %s' % _kogda(None, d['day']),
                             'shop-floor'))
    return out


def _dney(n):
    if n <= 0:
        return 'меньше дня'
    k = n % 100
    slovo = 'дней' if 11 <= k <= 14 else {1: 'день', 2: 'дня', 3: 'дня', 4: 'дня'}.get(n % 10, 'дней')
    return '%d %s' % (n, slovo)


def poryadok(shagi_, iz=None):
    """Угрозы людям; просроченное; срок скоро; шаги той же цепочки, что только что прошла; остальное."""
    def klyuch(s):
        return (not s['safety'], not s['overdue'], not s['soon'], s['module'] != iz, str(s['due'] or '9999'))
    return sorted(shagi_, key=klyuch)


def svezhest(m):
    """Строка свежести: у каждого источника с записями — дата самой свежей, «устарело» по сроку договора."""
    est, net = [], []
    for s in m.get('sources') or []:
        if s['key'] == 'profile':
            continue
        if not s['records']:
            net.append(s['name'])
            continue
        est.append('%s — %s%s' % (s['name'], ('на ' + _kogda(None, s['as_of'])) if s.get('as_of') else 'дата не записана',
                                     ' (устарело)' if s['state'] == 'stale' else ''))
    t = 'Свежесть: ' + ('; '.join(est) if est else 'записей нет')
    if est and net:
        t += '. Нет записей: ' + ', '.join(net)
    return t + '.'


def pusto(m):
    return not any(s['records'] for s in m.get('sources') or [])
