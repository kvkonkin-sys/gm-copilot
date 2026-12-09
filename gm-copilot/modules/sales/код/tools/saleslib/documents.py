# -*- coding: utf-8 -*-
"""Два документа: КП заказчику (наружу, в границах блока) и внутренняя калькуляция; запись эффекта для Co-CFO."""
from saleslib.common import rub, fmt, date
from saleslib.tolerances import kak_chitaem

KP_OPEN = '=== КП ЗАКАЗЧИКУ — МОЖНО ОТПРАВЛЯТЬ ==='
CALC_OPEN = '=== ВНУТРЕННЯЯ КАЛЬКУЛЯЦИЯ — НЕ ДЛЯ ЗАКАЗЧИКА ==='
END = '=== КОНЕЦ ==='
STD_TITLES = {'payment': 'Оплата', 'freight': 'Доставка', 'packaging': 'Упаковка', 'liability': 'Ответственность'}
CONTRACT_VERSION = '1+ru.6'   # договор quote, запись КП (1+ru.6: отказ заказчика; 1+ru.5: деньги до копеек, взносы)
EFFECT_VERSION = '1+ru.5'     # запись эффекта: её форма с 1+ru.5 не менялась — читатель Co-CFO читает её, как прежде
FILE_STALE_DAYS = 7           # выгрузка старше недели — устарела (как у набора данных компании)
RATE_TITLES = {'labor': 'ставка труда', 'overhead': 'ставка накладных', 'margin': 'правило прибыли', 'vat': 'НДС'}


def freshness(rev, tables, rates, today, price_max_age):
    """«Свежесть: <источник> — на <дата>[, устарело]; …» — устаревшее первым.
    tables: [(что, файл, дата файла)] — дата изменения файла, не выгрузки (прокси, так и сказано)."""
    stale, ok = [], []

    def put(text, old, mark=', устарело'):
        (stale if old else ok).append(text + (mark if old else ''))
    seen = set()
    for ln in rev['lines']:
        for b in ln.get('breaks') or []:
            for x in b.get('future') or []:     # дата позже сегодняшней — не взята, называется первой
                if x not in seen:
                    seen.add(x)
                    put(x, True, '')
            d = date(b.get('material_date'))
            key = ('m', b.get('material_name'), d)
            if d and key not in seen:
                seen.add(key)
                put('цена «%s» — на %s' % (b.get('material_name') or 'материала', d.strftime('%d.%m.%Y')),
                    (today - d).days > price_max_age)
            for x in b.get('outside', []):
                d = date(x.get('received_at') or x.get('doc'))
                if d and ('o', x['op'], d) not in seen:
                    seen.add(('o', x['op'], d))
                    put('цена сторонней операции %s — на %s' % (x['op'], d.strftime('%d.%m.%Y')),
                        (today - d).days > price_max_age)
    for what, name, d in tables:
        put('%s (%s) — на %s по дате файла' % (what, name, d.strftime('%d.%m.%Y')),
            (today - d).days > FILE_STALE_DAYS)
    for k, title in RATE_TITLES.items():
        r = (rates or {}).get(k) or {}
        d = date(r.get('date'))
        if d and d > today:
            put('%s от %s — дата позже сегодняшней, не взята' % (title, d.strftime('%d.%m.%Y')), True, '')
        elif d:
            until = date(r.get('valid_until'))
            put('%s — на %s' % (title, d.strftime('%d.%m.%Y')), bool(until and until < today))
    if not stale and not ok:
        return 'Свежесть: источников с датой нет — расчёт не на чем проверить по времени.'
    return 'Свежесть: ' + '; '.join(stale + ok) + '.'


def kp(form, rev, profile, today):
    """Текст КП: цены по разрывам, срок, условия, допущения для заказчика. Ни часов, ни себестоимости, ни прибыли.
    Свежести расчёта в файле КП нет (файл пересылают целиком): её видит человек на точке 4 и в калькуляции."""
    t = [KP_OPEN]
    rom = any(ln['path'] == 'A' for ln in rev['lines'] if ln.get('breaks'))
    if rom:
        t += ['Бюджетная оценка', 'Не оферта: твёрдое коммерческое предложение — по чертежу.', '']
    t.append('Коммерческое предложение № КП-%s, редакция %d от %s' % (form['ref'], rev['rev'], today.strftime(
        '%d.%m.%Y')))
    if rev['rev'] > 1:
        t.append('Взамен редакции %d.' % (rev['rev'] - 1))
    t.append('Кому: %s' % form['customer'])
    if form.get('rfq_reference'):
        t.append('На запрос № %s' % form['rfq_reference'])
    t.append('')
    for ln in rev['lines']:
        head = 'Позиция %d. %s %s' % (ln['line_no'], ln['description'], ln.get('part_number') or '')
        if not ln.get('breaks'):
            t += [head.strip(), 'Не предлагаем: %s.' % ln['not_quoted'], '']
            continue
        t.append(head.strip() + ', %s, материал — %s.' % (
            'без чертежа' if ln.get('path') == 'A' else 'изменение чертежа %s' % (ln.get('revision') or 'не указано'),
            ln.get('material')))
        vat_title = 'без НДС (УСН)' if ln['breaks'][0].get('usn') else 'НДС %s %%' % fmt(ln['breaks'][0].get(
            'vat_rate'))
        t.append('| Количество | Цена за единицу без НДС, ₽ | Сумма без НДС, ₽ | %s, ₽ | Сумма с НДС, ₽ |' % vat_title)
        t.append('|---|---|---|---|---|')
        for b in ln['breaks']:
            if b['price_unit_rub'] is None:
                t.append('| %s %s | по запросу | — | — | — |' % (fmt(b['qty']), b['uom']))
                continue
            t.append('| %s %s | %s | %s | %s | %s |' % (fmt(b['qty']), b['uom'], rub(b['price_unit_rub']),
                                                       rub(b['price_total_rub']), rub(b['vat_rub']),
                                                       rub(b['total_with_vat_rub'])))
        for b in ln['breaks']:
            if b.get('finish_date'):
                t.append('Срок изготовления %s %s — до %s.' % (fmt(b['qty']), b['uom'], date(
                    b['finish_date']).strftime('%d.%m.%Y')))
        t.append('')
    std = (profile or {}).get('standard_terms') or {}
    terms = []
    for k, title in STD_TITLES.items():
        if form.get(k):
            terms.append('%s — %s.' % (title, form[k]))
        elif std.get(k):
            terms.append('%s — %s (наши стандартные условия).' % (title, std[k]))
    if terms:
        t += ['Условия:'] + ['- ' + x for x in terms] + ['']
    assume = []
    for ln in rev['lines']:
        if not ln.get('breaks'):
            continue
        if ln.get('path') == 'A':   # чертежа нет — считали по тексту запроса
            assume.append('Позиция %d посчитана без чертежа, по вашему описанию: размеры и допуски — как сказаны '
                          'там.' % ln['line_no'])
        else:
            assume.append('Позиция %d посчитана по чертежу %s, изменение %s.' % (
                ln['line_no'], ln.get('part_number') or '', ln.get('revision') or 'не указано'))
        for s in ln.get('specs', []):
            assume.append(kak_chitaem(s))
        for q in ln.get('open_for_customer', []):
            if q not in assume:   # вопрос ко всем позициям записан у каждой — в КП один раз
                assume.append(q)
    if assume:
        t += ['Допущения:'] + ['- ' + x for x in assume] + ['']
    if rev.get('changes_for_customer'):
        t += ['Изменения против редакции %d:' % (rev['rev'] - 1)] + ['- ' + x for x in rev['changes_for_customer']] + [
            '']
    valid = (profile or {}).get('quote_valid_days') or 30
    t.append('Предложение действительно %d календарных дней.' % valid)
    t.append(END)
    return '\n'.join(t) + '\n'


def internal(form, rev, rates_note, threshold, fresh=None):
    t = [CALC_OPEN] + ([fresh] if fresh else []) + ['Калькуляция к КП-%s, редакция %d. Запрос: %s, заказчик — %s.' % (
        form['ref'], rev['rev'], form.get('rfq_reference') or form['ref'], form['customer'])]
    if rev.get('unconfirmed'):
        t.append('Посчитано, не дожидаясь ответов заказчика, — так решил %s. Открытые вопросы — внизу по позициям.'
                 % rev['unconfirmed'])
    if rev['rev'] > 1:
        t += ['', 'Просьба заказчика: «%s»' % rev['request'], 'Почему изменилось: %s' % rev['reason']]
        if rev.get('declined'):
            t.append('Просили и не дали: %s' % rev['declined'])
        for c in rev['changes']:
            t.append('- позиция %s, %s шт, %s: было %s → стало %s' % (c['line'], fmt(c['qty']), c['field'], c['was'],
                                                                     c['now']))
        if rev.get('margin_moved'):
            t.append(rev['margin_moved'])
    t += ['', 'Ставки: ' + rates_note]
    for ln in rev['lines']:
        t += ['', '## Позиция %d — %s' % (ln['line_no'], ln['description'])]
        if not ln.get('breaks'):
            t.append('Не считается: %s.' % ln['not_quoted'])
            continue
        if ln['path'] == 'A':
            t.append('Бюджетная оценка — путь A: только текст, без чертежа. Не твёрдое КП и не выпускается как твёрдое.')
        t.append('Оценка операций: %s.' % ln['estimate_state'].replace('_', ' '))
        t.append('| Оп | Операция | Центр | Ступень | Тпз, ч | Тшт, мин/шт | Разброс | Источник |')
        t.append('|---|---|---|---|---|---|---|---|')
        for o in ln['ops']:
            if o['outside']:
                t.append('| %s | %s | сторонняя | — | — | — | — | цена поставщика |' % (o['op'], o['description']))
                continue
            t.append('| %s | %s | %s | %s | %s | %s | %s | %s |' % (
                o['op'], o['description'], o.get('work_center') or 'не назван', ('%s — %s' % (o['rung'], o.get('rung_title')))
                if o['rung'] else 'нет', fmt(o['tpz_h']), fmt(o['tsht_min']), o.get('spread', '—'),
                '; '.join(o.get('sources', [])) or o.get('blocked', '')))
        for o in ln['ops']:
            for c in o.get('checks', []):
                t.append('- оп %s, сверка «%s»: Тпз %s ч (%s %%), Тшт %s мин (%s %%)%s' % (
                    o['op'], c['title'], fmt(c['tpz_h']), fmt(c['div_tpz_pct'], 1), fmt(c['tsht_min']),
                    fmt(c['div_tsht_pct'], 1), ' — выше порога %s %%, причина: не названа — уточнить у технолога'
                    % fmt(threshold) if c['over_threshold'] and not o.get('reason') else ''))
            if o.get('rung_note'):
                t.append('- оп %s: точнее оценки не посчитать — %s' % (o['op'], o['rung_note']))
            for n in o.get('notes', []):
                t.append('- оп %s: %s' % (o['op'], n))
        t.append('')
        t.append('| Кол-во | Материал | Зарплата | Наладка (на шт) | Накладные | Сторонние | Себестоимость | '
                 'Прибыль | Цена без НДС | За шт | НДС | С НДС |')
        t.append('|---|---|---|---|---|---|---|---|---|---|---|---|')
        for b in ln['breaks']:
            t.append('| %s | %s | %s | %s (%s) | %s | %s | %s | %s | %s | %s | %s | %s |' % (
                fmt(b['qty']), rub(b['material_rub']), rub(b['labor_rub']), rub(b['setup_rub']),
                rub(b['setup_per_unit_rub']), rub(b['overhead_rub']), rub(b['outside_rub']), rub(b['cost_rub']),
                rub(b['margin_rub']), rub(b['price_total_rub']), rub(b['price_unit_rub']), rub(b['vat_rub']),
                rub(b['total_with_vat_rub'])))
        for b in ln['breaks']:
            q = fmt(b['qty'])
            if b.get('margin_pct') is not None:
                t.append('- %s шт: прибыль %s %% (%s, %s) = %s ₽ отдельной строкой' % (
                    q, fmt(b['margin_pct']), 'наценка' if b['margin_kind'] == 'markup' else 'доля в цене',
                    b['margin_basis'], rub(b['margin_rub'])))
            if b.get('material_doc'):
                t.append('- %s шт: цена материала — %s' % (q, b['material_doc']))
            for x in b.get('outside', []):
                t.append('- %s шт: оп %s — %s ₽/шт, %s (%s)' % (q, x['op'], rub(x['price']), x['supplier'], x['doc']))
            if b.get('tsht_k'):
                t.append('- %s шт: Тшт-к = Тшт + Тпз·60/Q: %s' % (q, ', '.join(
                    'оп %s — %s мин' % (k, fmt(v)) for k, v in b['tsht_k'].items())))
            for x in b['blocked']:
                t.append('- %s шт: НЕТ ЦЕНЫ — %s' % (q, x))
            for x in b['notes'] + b.get('labels', []):
                t.append('- %s шт: %s' % (q, x))
            if b.get('date_text'):
                t.append('- %s шт: срок — %s%s' % (q, b['date_text'], ('; ' + b['verdict']) if b.get('verdict') else ''))
        for x in ln.get('exclusions', []):
            t.append('- %s' % x)
    t.append(END)
    return '\n'.join(t) + '\n'


def effect(form, rev, written_at, draft_rev=None):
    """Запись эффекта по выпущенной редакции rev: одна на КП, выпуск следующей её заменяет. draft_rev — номер
    новой редакции в работе (не выпущена, денег не меняет); заказ — rev['ordered'] (команда order)."""
    variants = []
    for ln in rev['lines']:
        for b in ln.get('breaks') or []:
            if b['price_total_rub'] is None:
                continue
            variants.append({'line': ln['line_no'], 'qty': b['qty'], 'uom': b['uom'],
                             'summa': round(b['price_total_rub'], 2),
                             'nds': {'stavka': b['vat_rate'], 'summa': round(b['vat_rub'], 2),
                                     'usn': bool(b.get('usn'))},
                             'sebestoimost': round(b['cost_rub'], 2), 'pribyl': round(b['margin_rub'], 2)})
    labels = sorted({x for ln in rev['lines'] for b in ln.get('breaks') or [] for x in b.get('labels', [])})
    order = rev.get('ordered')
    d = date(rev.get('at'))
    return {'contract': 'quote-effect', 'contract_version': EFFECT_VERSION,
            'istochnik': 'kp:%s-%d' % (form['ref'], rev['rev']), 'rev': rev['rev'],
            'as_of': d.isoformat() if d else None, 'written_at': written_at, 'draft_rev': draft_rev,
            'site': form.get('site'), 'currency': 'RUB',
            'vid': 'vyruchka_ozhidaemaya', 'varianty': variants, 'data': None,
            'data_prichina': 'дата денег — по условиям оплаты заказа; в записи их нет' if order else
            'дата денег — по условиям оплаты после заказа; заказа нет',
            'sostoyanie': 'podtverzhdeno' if order else 'ocenka', 'order': order,
            'osnova': 'цена = себестоимость и прибыль по правилу rates.json' + (
                '; ' + '; '.join(labels) if labels else '')}
