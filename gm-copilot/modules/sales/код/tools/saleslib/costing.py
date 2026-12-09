# -*- coding: utf-8 -*-
"""Калькуляция по разрывам количества и проверка срока по загрузке цеха.

Себестоимость = материал + основная зарплата + накладные + сторонние операции.
  материал = норма расхода × цена закупки (документ с номером и датой) × Q;
  зарплата = Σ по операциям (Тпз + Тшт·Q/60) × ставка труда; наладка (Σ Тпз × ставка) показана отдельно и на штуку;
  накладные = те же часы × ставка машино-часа или % от зарплаты — вид базы записан в ставке.
Цена = себестоимость × (1 + m) при правиле «наценка» или себестоимость / (1 − m) при правиле «доля в цене»;
прибыль — отдельной строкой. Правило без вида — отказ. Ставки нет или она истекла — ни итога, ни цены за штуку."""
import datetime

from saleslib.common import refuse, num, num_prichina, date, norm_key, fmt, add_workdays, is_workday, kop
from saleslib import vybor as VY

DEFAULT_RATE_DAYS = 90
DEFAULT_PRICE_AGE = 90
PLACEHOLDER = 'условное значение, не подтверждено'   # до 6.3 — «ставка-заглушка, не подтверждена»
TITLES = {'labor': 'ставка труда', 'overhead': 'ставка накладных', 'margin': 'правило прибыли', 'vat': 'НДС'}
ASK_USN = ('НДС записан двояко: упрощённая система без НДС и ставка %s %% — цену не считаю и не угадываю. Спросите: '
           '«НДС вы не платите вовсе или платите — по какой ставке?»')


def rate(rates, key, today):
    """→ (запись, пометка, почему блок). Пометка — «условное значение»; почему блок — строка или None."""
    r = (rates or {}).get(key)
    if r and r.get('conflict'):   # правило собрано из двух записей — не считаю, спрашиваю (rates() продаж)
        return None, None, r['conflict']
    value = None if not r else (r.get('default') if key == 'margin' else r.get('value'))
    if key == 'vat' and r and r.get('usn'):
        if num(value) not in (None, 0):   # «УСН, но НДС платим 5 %» — не угадываю, как профиль предприятия и закупки
            return None, None, ASK_USN % fmt(num(value))
        value = 0
    if not r or value is None:
        return None, None, '%s не задана' % TITLES[key]
    if not r.get('date') or not r.get('source'):
        return None, None, 'у записи «%s» нет даты или источника' % TITLES[key]
    d = date(r['date'])
    if d and d > today:
        return None, None, '%s от %s — дата позже сегодняшней: ставка ещё не действует, не взята' % (
            TITLES[key], d.strftime('%d.%m.%Y'))
    until = date(r.get('valid_until')) if r.get('valid_until') else (
        d + datetime.timedelta(days=DEFAULT_RATE_DAYS) if d else None)
    if until is None or until < today:
        return None, None, '%s истекла %s — подтвердите заново' % (TITLES[key], until.isoformat() if until else '?')
    label = None
    if r.get('state') != 'confirmed' or not r.get('by'):
        label = PLACEHOLDER
    return r, label, None


def check_rules(rates):
    """Правила, без которых счёт неверен при любых числах: отказ, а не пометка."""
    errs = []
    m = (rates or {}).get('margin')
    if m and not m.get('conflict') and m.get('kind') not in ('markup', 'share'):
        errs.append('в правиле прибыли не сказано, наценка это (цена = себестоимость × (1 + m)) или доля в цене '
                    '(цена = себестоимость / (1 − m)): «kind»: «markup» или «share». Одно и то же число даёт две '
                    'разные цены — спросите у предприятия, как у них принято')
    lab = (rates or {}).get('labor')
    if lab and not isinstance(lab.get('with_contributions'), bool):
        errs.append('в ставке труда не сказано, с взносами она или без: «with_contributions»: true или false')
    ov = (rates or {}).get('overhead')
    if ov and ov.get('base') not in ('machine_hour', 'labor_percent'):
        errs.append('у ставки накладных не названа база: «base»: «machine_hour» (₽ за час) или «labor_percent» '
                    '(% от зарплаты)')
    if errs:
        raise refuse('правила ставок в rates.json неполные:\n- ' + '\n- '.join(errs))


ASK_CONTRIB = ('ставка труда — без взносов, а процент взносов не назван: без него себестоимость занижена, цену не '
               'считаю и процент не придумываю — назовите, какой процент страховых взносов начисляете на зарплату')


def contributions(lab):
    """Взносы к зарплате, если ставка без них: → (процент или None, почему блок или None). Процент не придумываю."""
    if not lab or lab.get('with_contributions') is not False:
        return None, None
    pct = num(lab.get('contributions_pct'))
    if pct is None or not 0 < pct < 100:
        return None, ASK_CONTRIB
    return pct, None


def margin_pct(rule, customer, job_type=None):
    for name, v in (rule.get('by_customer') or {}).items():
        if norm_key(name) == norm_key(customer):
            return float(v), 'для заказчика'
    if job_type and job_type in (rule.get('by_job_type') or {}):
        return float(rule['by_job_type'][job_type]), 'по виду работ'
    return float(rule['default']), 'общее'


def price_rows(prices, name):
    if not prices:
        return []
    return [r for r in prices['rows'] if norm_key(r.get('материал')) == norm_key(name)]


def future_rows(prices, name, today):
    """Строки цены с датой позже сегодняшней: им не верим — ни в цену, ни в свежесть; называем, что не взяли."""
    return ['цена «%s» от %s (%s) — дата позже сегодняшней, не взята' % (
        name, date(r.get('дата')).strftime('%d.%m.%Y'), r.get('_file') or (prices or {}).get('file') or 'выгрузка')
        for r in price_rows(prices, name) if date(r.get('дата')) and date(r.get('дата')) > today]


def unreadable(prices, rows, cols):
    """Ячейка записана, а числа в ней нет («181,200» без подсказки столбца — спорно): причина блока с файлом,
    строкой и столбцом или None. Такую строку не выбрасываем и другую цену вместо неё не берём (проверка Fable 07.12:
    КП молча брало цену месячной давности)."""
    for r in rows:
        for c in cols:
            v = r.get(c)
            if v not in (None, '') and not isinstance(v, (int, float)) and str(v).strip() and num(v) is None:
                why = num_prichina(v) or 'не число'
                return ('«%s» в %s, строка %s, столбец «%s» — не прочитать однозначно (%s); ни эту строку, ни другую '
                        'цену вместо неё не беру — спросите человека, какое это число' % (
                            str(v).strip(), r.get('_file') or (prices or {}).get('file') or 'выгрузке', r.get('_row'),
                            c, why))
    return None


def material_price(prices, name, uom, today, max_age):
    bad = unreadable(prices, [r for r in price_rows(prices, name) if not (date(r.get('дата')) and
                                                                          date(r.get('дата')) > today)],
                     ('цена_без_ндс',))
    if bad:
        return None, 'цена «%s»: %s' % (name, bad)
    rows = [r for r in price_rows(prices, name) if date(r.get('дата')) and num(r.get('цена_без_ндс')) is not None
            and date(r.get('дата')) <= today]
    if not rows:
        return None, 'цены «%s» нет в документах закупки%s' % (
            name, ' с датой не позже сегодняшней' if future_rows(prices, name, today) else '')
    r = max(rows, key=lambda x: date(x['дата']))
    if norm_key(r.get('ед')) != norm_key(uom):
        return None, 'единица цены «%s» (%s) не совпадает с единицей нормы (%s) — не пересчитываю' % (
            name, r.get('ед'), uom)
    d = date(r['дата'])
    note = None
    if (today - d).days > max_age:
        note = 'цена %s от %s старше %d дн. — срок действия КП короче' % (name, d.isoformat(), max_age)
    if r.get('_manual'):
        doc = 'со слов человека: %s от %s, записал %s %s (%s)' % (r.get('документ'), d.strftime('%d.%m.%Y'),
                                                                 r['_manual']['by'], r['_manual']['at'][:10],
                                                                 r['_file'])
    else:
        doc = '%s № %s от %s, %s' % (r.get('документ'), r.get('номер') or 'б/н', d.strftime('%d.%m.%Y'),
                                     r.get('_file') or prices['file'])
    return {'price': num(r['цена_без_ндс']), 'doc': doc, 'supplier': r.get('поставщик'), 'date': d.isoformat(),
            'row': r['_row']}, note


def outside_price(prices, op, q, today=None):
    bad = unreadable(prices, [r for r in price_rows(prices, op['description'])
                              if not (today and date(r.get('дата')) and date(r.get('дата')) > today)],
                     ('цена_без_ндс', 'от_кол_во'))
    if bad:
        return None, 'сторонняя операция %s «%s» не оценена: %s' % (op['op'], op['description'], bad)
    rows = [r for r in price_rows(prices, op['description']) if num(r.get('цена_без_ндс')) is not None
            and not (today and date(r.get('дата')) and date(r.get('дата')) > today)]
    if not rows:
        return None, 'сторонняя операция %s «%s» не оценена: нет предложения поставщика' % (op['op'], op['description'])
    fit = [r for r in rows if (num(r.get('от_кол_во')) or 0) <= q]
    if not fit:
        return None, 'для %s шт у поставщика нет ступени цены («%s» — от %s шт), между ступенями цену не угадываю' % (
            fmt(q), op['description'], fmt(min(num(r.get('от_кол_во')) or 0 for r in rows)))
    r = max(fit, key=lambda x: ((num(x.get('от_кол_во')) or 0), date(x.get('дата')) or datetime.date.min))
    return {'price': num(r['цена_без_ндс']), 'supplier': r.get('поставщик'), 'lead': num(r.get('срок_рд')),
            'doc': '%s № %s от %s, %s' % (r.get('документ'), r.get('номер') or 'б/н', r.get('дата'), prices['file'])}, None


def calc_line(line, est, ops, inputs, rates, profile, customer, today, margin_override=None):
    """Разрывы количества строки → список разрывов (договор quote, breaks[])."""
    profile = profile or {}
    out = []
    lab, lab_l, lab_b = rate(rates, 'labor', today)
    ov, ov_l, ov_b = rate(rates, 'overhead', today)
    mg, mg_l, mg_b = rate(rates, 'margin', today)
    vat, vat_l, vat_b = rate(rates, 'vat', today)
    contrib, contrib_b = contributions(lab)
    labels =sorted(set('%s: %s' % (TITLES[k], lbl) for k, lbl in (('labor', lab_l), ('overhead', ov_l),
                                                                   ('margin', mg_l), ('vat', vat_l)) if lbl))
    prices = inputs.get('prices')
    hist = [num(r.get('кол_во')) for r in (inputs.get('actuals') or {}).get('rows', [])
            if norm_key(r.get('деталь')) == norm_key(line.get('part_number')) and num(r.get('кол_во'))]
    for qd in line.get('quantities') or []:
        q = qd.get('qty') if qd.get('qty') is not None else qd.get('max')
        if q is None or q <= 0:   # запись формы до проверки при разборе: ноль штук — не расчёт, а вопрос
            raise refuse('позиция %s: количество «%s %s» — не больше нуля, считать нечего. Спроси человека: «Какое '
                         'количество рассчитать для позиции %s?» — исправь строку количества в извлечении и выполни '
                         'put.' % (line.get('line_no'), fmt(q) if q is not None else '—', qd.get('uom') or '',
                                   line.get('line_no')))
        b = {'qty': q, 'uom': qd['uom'], 'blocked': [], 'notes': [], 'labels': labels}
        for why in (lab_b, ov_b, mg_b, vat_b, contrib_b):
            if why:
                b['blocked'].append(why)
        for o in ops:
            if o.get('blocked'):
                b['blocked'].append(o['blocked'])
        mn = est.get('material_norm')
        b['material_rub'] = None
        if not mn:
            b['blocked'].append('норма расхода материала не задана')
        else:
            b['future'] = future_rows(prices, mn['material'], today)
            mp, note = material_price(prices, mn['material'], mn['uom'], today,
                                      profile.get('material_price_max_age_days') or DEFAULT_PRICE_AGE)
            if mp:
                b['material_rub'] = mn['qty'] * mp['price'] * q
                b['material_doc'] = mp['doc']
                b['material_supplier'] = mp['supplier']
                b['material_date'] = mp['date']
                b['material_name'] = mn['material']
                if note:
                    b['notes'].append(note)
            else:
                b['blocked'].append(note)
        hours = sum((o['tpz_h'] or 0) + (o['tsht_min'] or 0) * q / 60 for o in ops if not o['outside'])
        setup_h = sum(o['tpz_h'] or 0 for o in ops if not o['outside'])
        b['hours'] = hours
        # Ставка без взносов — взносы сверху по названному проценту (входят в зарплату, показаны отдельно);
        # накладные «% от зарплаты» — от зарплаты без взносов.
        k = 1 + (contrib or 0) / 100.0
        wage = hours * lab['value'] if lab else None
        b['contributions_pct'] = contrib
        b['contributions_rub'] = wage * contrib / 100.0 if lab and contrib else None
        b['labor_rub'] = wage * k if lab else None
        b['setup_rub'] = setup_h * lab['value'] * k if lab else None
        b['setup_per_unit_rub'] = b['setup_rub'] / q if lab else None
        b['tsht_k'] = {o['op']: o['tsht_min'] + o['tpz_h'] * 60 / q for o in ops
                       if not o['outside'] and o['tsht_min'] is not None}
        if contrib:
            b['notes'].append('ставка труда без взносов — взносы %s %% сверху: %s ₽ в зарплате' % (
                fmt(contrib), fmt(b['contributions_rub'])))
        if ov and lab:
            b['overhead_rub'] = hours * ov['value'] if ov['base'] == 'machine_hour' else \
                wage * ov['value'] / 100
        else:
            b['overhead_rub'] = None
        b['outside_rub'] = 0.0
        b['outside'] = []
        for o in ops:
            if not o['outside']:
                continue
            p, why, notes = VY.cena(inputs.get('awards'), line.get('line_no'), o, q, today)
            b['notes'] += notes
            if p is None and why is None:   # выбора закупщика нет — цена из документов закупки
                p, why = outside_price(prices, o, q, today)
                if p:
                    p = {'op': o['op'], 'price': p['price'], 'supplier': p['supplier'], 'doc': p['doc'],
                         'lead': p['lead'], 'source': 'документ закупки'}
            if p:
                b['outside_rub'] += p['price'] * q + (p.get('tooling_rub') or 0)
                b['outside'].append(p)
            else:
                b['blocked'].append(why)
        if hist and q > 10 * max(hist):
            b['notes'].append('партия %s шт больше наибольшей в истории (%s шт) в десять с лишним раз — цена за пределами опыта' % (
                fmt(q), fmt(max(hist))))
        b['cost_rub'] = b['margin_rub'] = b['price_total_rub'] = b['price_unit_rub'] = None
        b['vat_rub'] = b['total_with_vat_rub'] = None
        if not b['blocked']:
            cost = b['material_rub'] + b['labor_rub'] + b['overhead_rub'] + b['outside_rub']
            pct, basis = (margin_override, 'изменено в редакции') if margin_override is not None else \
                margin_pct(mg, customer)
            m = pct / 100
            if mg['kind'] == 'share' and m >= 1:
                raise refuse('доля прибыли в цене %s %% — не меньше 100 %%, цены нет' % fmt(pct))
            if mg['kind'] == 'markup' and m <= -1:
                raise refuse('наценка %s %% — цена выходит не больше нуля, цены нет. Наценка должна быть больше '
                             '−100 %%: переспроси человека, какую наценку он имел в виду' % fmt(pct))
            price = cost * (1 + m) if mg['kind'] == 'markup' else cost / (1 - m)
            vr = 0 if vat.get('usn') else vat['value']
            # Деньги КП сходятся: цена за единицу — до копеек; сумма = цена × количество; НДС и итог — от суммы.
            unit = kop(price / q)
            total = kop(unit * q)
            vat_rub = kop(total * vr / 100.0)
            b.update({'cost_rub': cost, 'margin_pct': pct, 'margin_basis': basis, 'margin_kind': mg['kind'],
                      'margin_rub': total - cost, 'price_total_rub': total, 'price_unit_rub': unit,
                      'vat_rate': vr, 'usn': bool(vat.get('usn')), 'vat_rub': vat_rub,
                      'total_with_vat_rub': kop(total + vat_rub)})
        out.append(b)
    return out


def _load_row(load, center, d):
    for r in load['rows']:
        if norm_key(r.get('рц')) != norm_key(center):
            continue
        a = date(r.get('с') or r.get('дата'))
        z = date(r.get('по') or r.get('дата'))
        if a and z and a <= d <= z:   # пустая ячейка — None, не ноль: решает finish_date
            return num(r.get('мощность_ч_в_день')), num(r.get('занято_ч_в_день'))
    return None


def finish_date(ops, q, inputs, profile, today, breaks_outside):
    """Проверка загрузки, не расписание. → (дата или None, пояснение)."""
    load = inputs.get('load')
    if not load:
        return None, 'не проверено по загрузке цеха: выгрузки загрузки нет'
    hol = set(profile.get('holidays') or [])
    lead = profile.get('material_lead_workdays')
    notes = []
    if lead is None:
        notes.append('срок поставки материала не задан в профиле — счёт от сегодняшнего дня')
        day = today
    else:
        day = add_workdays(today, int(lead), hol)
    bottleneck = None
    for o in ops:
        if o['outside']:
            ld = next((x['lead'] for x in breaks_outside if x['op'] == o['op'] and x.get('lead')), None) or \
                profile.get('outside_lead_workdays')
            if ld is None:
                notes.append('срок сторонней операции %s не задан — не учтён' % o['op'])
                continue
            day = add_workdays(day, int(ld), hol)
            continue
        need = (o['tpz_h'] or 0) + (o['tsht_min'] or 0) * q / 60
        center = o.get('work_center')
        if not center:
            return None, 'срок не посчитан: операция %s — %s' % (o['op'], o.get('work_center_missing') or
                                                                 'рабочий центр не назван')
        busy_days = 0
        while need > 1e-9:
            if is_workday(day, hol):
                row = _load_row(load, center, day)
                if row is None:
                    return None, 'загрузка «%s» на %s не выгружена — срок проверен до этой даты' % (
                        center, day.strftime('%d.%m.%Y'))
                empty = [w for w, v in zip(('мощность', 'занято'), row) if v is None]
                if empty:
                    return None, 'загрузка «%s» на %s: %s — пусто, а пусто не ноль; срок от этого центра не считаю, ' \
                                 'проверен до этой даты' % (center, day.strftime('%d.%m.%Y'),
                                                           ' и '.join('«%s»' % w for w in empty))
                free = max(0.0, row[0] - row[1])
                need -= free
                busy_days += 1
            if need > 1e-9:
                day += datetime.timedelta(days=1)
        if bottleneck is None or busy_days > bottleneck[1]:
            bottleneck = (center, busy_days)
        day = add_workdays(day, 1, hol)
    text = 'по загрузке цеха из %s' % load['file']
    if bottleneck:
        text += '; держится на «%s» (%d раб. дн.)' % bottleneck
    if notes:
        text += '; ' + '; '.join(notes)
    return day, text


def verdict(finish, required):
    """Сравнение с запрошенным сроком; required — список дат (несколько, если срок сказан по-разному)."""
    if finish is None or not required:
        return None
    late = [r for r in required if finish > r]
    if late:
        return 'не выдерживаем %s, ближайший — %s' % (' и '.join(r.strftime('%d.%m.%Y') for r in late),
                                                      finish.strftime('%d.%m.%Y'))
    return 'выдерживаем: готово к %s' % finish.strftime('%d.%m.%Y')
