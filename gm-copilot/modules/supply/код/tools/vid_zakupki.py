# -*- coding: utf-8 -*-
"""Документы закупки для людей — в общем виде набора (oformlenie.py): запрос цены с формой ответа, письма поставщику
(письмо, напоминание, просьба переоформить) и сравнение ответов.

Записи программы (пакет.md, письма.md, сравнение.md, сравнение.json, предложения) остаются в папке события: по ним
идут проверки и цепочка. Здесь из тех же данных собирается страница. Внутреннее — кандидаты, цена действующего
поставщика, числа — в документы для поставщика не попадает. Выводы на странице сравнения считает код: кто брать на
каком объёме, на сколько рублей дешевле следующего, на сколько дней раньше нужного успевает; нет данных — нет фразы."""
import os
import re

import oformlenie as OF
import razbor as RZ

VID = 'Закупки'
ORG_RX = re.compile(r'^(?:ООО|ОАО|ЗАО|ПАО|АО|ИП|НАО)\s+', re.I)
PORYADOK = {1: 'первый', 2: 'второй', 3: 'третий', 4: 'четвёртый', 5: 'пятый'}


def papka(koren=None):
    return OF.papka_dokumentov(koren or os.getcwd(), VID)


def vypustit(doc, imya, formaty, koren=None):
    gotovo, net = OF.vypustit(doc, papka(koren), OF.imya_fayla(imya), formaty)
    return OF.itog_vypuska(gotovo, net)


def korotko(imya):
    """«ООО «Сталь-Резерв»» → «Сталь-Резерв» в кавычках; ИП и прочее — как есть."""
    imya = str(imya or '').strip()
    if imya.startswith('ИП ') or not imya:
        return imya
    s = ORG_RX.sub('', imya)
    return s if s.startswith('«') else '«%s»' % s


def q(b):
    return '%s %s' % (OF.chislo(b['qty']), b['uom'])


def _blank(Z, komu, segodnya):
    b = Z.get('buyer') or {}
    return {'org': b.get('company') or '', 'org_pod': 'площадка «%s»' % Z['site'] if Z.get('site') else '',
            'komu': komu, 'data': segodnya.isoformat(), 'nomer': '____'}


# ---------------------------------------------------------------- запрос цены с формой ответа

def paket_doc(Z, spros_stroki, polya_formy, segodnya):
    """Запрос цены для поставщика: что нужно, количества, сроки, требования, условия и форма ответа — линиями."""
    part, b, kach, t = Z['part'], Z.get('buyer') or {}, Z.get('quality') or {}, Z.get('terms') or {}
    rev = (part.get('revision_drawing') or {}).get('value')
    dl = Z.get('delivery') or {}
    chto = part.get('name') or part['number']
    if part.get('name') and not part.get('catalog_item') and part['number'] not in part['name']:
        chto = '%s %s' % (part['name'], part['number'])
    srok = Z.get('response_due')
    zag = 'Запрос цены %s: %s%s' % (Z['event_ref'], chto, ', ответ до %s' % OF.data_gost(srok) if srok else '')
    kol = ' и '.join(q(x) for x in Z['breaks'])
    sut = 'Просим цену на %s%s.' % (kol, ' — на каждое количество отдельно' if len(Z['breaks']) > 1 else '')
    if dl.get('first_article_by'):
        sut += ' Первая партия нужна к %s.' % OF.data_gost(dl['first_article_by'])
    sut += ' Ответьте по форме в конце: ответ в другой форме вернём на переоформление.'
    usl = [('Количества', kol)]
    if dl.get('first_article_by'):
        usl.append(('Первая партия нужна к', OF.data_gost(dl['first_article_by'])))
    usl.append(('Срок ответа', OF.data_gost(srok) if srok else 'сообщим отдельно'))
    if b.get('reply_to'):
        usl.append(('Ответ присылать', b['reply_to']))
    bloki = [('usloviya', usl), ('h', 2, 'Что нужно')]
    if part.get('catalog_item'):
        # прокат и покупное: называем, что купить; работы у поставщика нет
        bloki.append(('p', '%s.' % (part.get('name') or part['number'])))
    else:
        bloki.append(('p', 'Деталь: %s%s%s.' % (part['number'], ' «%s»' % part['name'] if part.get('name') else '',
                                                ', изменение %s' % rev if rev else '')))
        if str(part.get('operation') or '').strip():
            bloki.append(('p', 'Работа: %s.' % part['operation']))
    docs = [d for d in Z.get('documents') or [] if str(d.get('name') or '').strip()]
    if docs:
        bloki.append(('ul', ['%s (%s%s)' % (d['name'], d.get('type') or 'документ',
                                            ', листов: %s' % d['sheets'] if d.get('sheets') else '') for d in docs]))
    bloki += [('h', 2, 'Количества'), ('p', 'Цена — на каждое количество отдельно: %s.' % '; '.join(
        q(x) for x in Z['breaks']))]
    if spros_stroki:
        bloki.append(('ul', list(spros_stroki)))
    bloki.append(('h', 2, 'Наши сроки'))
    if dl.get('first_article_by'):
        nachalo = ''
        if dl.get('start_date'):
            nachalo = (', срок считаем от %s %s' % (dl.get('start_event') or 'даты', OF.data_gost(dl['start_date']))
                       if part.get('catalog_item') else ', детали передаём %s' % OF.data_gost(dl['start_date']))
        bloki.append(('p', 'Первая партия нужна к %s%s.' % (OF.data_gost(dl['first_article_by']), nachalo)))
    else:
        bloki.append(('p', 'Дата первой партии: уточним.'))
    if dl.get('schedule'):
        bloki.append(('p', 'График: %s.' % dl['schedule']))
    prog = str(kach.get('program_chosen') or '').strip()
    treb = ['%s%s' % (c['name'], ': %s' % c['text'] if c.get('text') else '') for c in kach.get('clauses') or []
            if str(c.get('name') or '').strip() and (not c.get('program') or c.get('program') == prog)]
    if treb:
        bloki += [('h', 2, 'Требования к качеству%s' % (' (%s)' % OF.data_gost(kach['revision']) if kach.get('revision')
                                                       else '')), ('ul', treb)]
    imena = {'payment': 'Оплата', 'freight': 'Доставка', 'packaging': 'Упаковка', 'liability': 'Ответственность',
             'tooling_ownership': 'Оснастка'}
    usl2 = [(imena[k], t[k]) for k in imena if str(t.get(k) or '').strip()]
    if usl2:
        bloki += [('h', 2, 'Условия'), ('kv', usl2)]
    bloki.append(('h', 2, 'Как ответить'))
    if b.get('tech_contact'):
        bloki.append(('p', 'Технические вопросы: %s. Ответы на вопросы одного участника получат все участники.'
                      % b['tech_contact']))
    bloki.append(('p', 'Ответ — по форме ниже, строка на поле. Не знаете — оставьте поле пустым.'))
    bloki.append(('h', 2, 'Форма ответа'))
    bloki.append(('kv', [(k, '', podskazka) for k, podskazka in polya_formy]))
    return {'tip': 'otchet', 'vid': 'Запрос цены · %s · %s' % (Z['event_ref'], b.get('company') or 'покупатель'),
            'zagolovok': zag, 'sut': sut, 'bloki': bloki, 'kolontitul': 'Запрос цены %s' % Z['event_ref'],
            'shtamp': [('Запрос', Z['event_ref']), ('Дата', segodnya.strftime('%d.%m.%Y')),
                       ('Ответ до', OF.data_gost(srok) if srok else ''), ('Покупатель', b.get('company') or ''),
                       ('Площадка', Z.get('site') or '')],
            'otpravitelyu': ['Это вложение к письму поставщику. Кандидаты, цена нынешнего поставщика и расчёт спроса '
                             'сюда не входят — они остаются у вас.',
                             'Отправляете вы сами: программа ничего не отправляет.'],
            'otpravitelyu_zag': 'Закупщику — в пакет не входит и на печать не выходит'}


# ---------------------------------------------------------------- письма поставщику

def pismo_doc(Z, c, uslovia, telo, segodnya, tema):
    """Письмо по тем же строкам, что в черновике письма: обращение, абзацы, список недостающего."""
    bloki = []
    spisok = []
    for s in telo:
        s = s.strip()
        if s.startswith('- '):
            spisok.append(s[2:])
            continue
        if spisok:
            bloki.append(('ul', spisok))
            spisok = []
        if not s:
            continue
        if s.rstrip('!') in ('Добрый день', 'Здравствуйте'):
            bloki.append(('obrashchenie', s))
        else:
            bloki.append(('p', s))
    if spisok:
        bloki.append(('ul', spisok))
    if (Z.get('buyer') or {}).get('company'):
        bloki.append(('p', 'С уважением, %s.' % Z['buyer']['company']))
    komu = [c.get('name') or '']
    if str(c.get('email') or '').strip():
        komu.append(c['email'])
    otpr = []
    if uslovia:
        otpr.append('■ **Задержано:** %s. Пока это не исправлено, не отправляйте.' % '; '.join(uslovia))
    else:
        otpr.append('Готово к отправке. Отправляете вы сами, со своей почты%s.' % (
            '; запрос цены приложите' if 'вложени' in ' '.join(telo).lower() else ''))
    otpr.append('Номер письма впишите по своему журналу. Отправили — скажите, кому и какого числа.')
    return {'tip': 'pismo', 'blank': _blank(Z, komu, segodnya), 'zagolovok': tema, 'bloki': bloki,
            'kolontitul': 'Запрос цены %s · %s' % (Z['event_ref'], c.get('name') or ''),
            'otpravitelyu': otpr, 'otpravitelyu_zag': 'Отправителю — в письмо не входит и на печать не выходит'}


# ---------------------------------------------------------------- сравнение ответов

def _rang_slovom(n):
    return PORYADOK.get(n, '%d-й' % n)


def _summa(s):
    """Сумма для столбца: цена за единицу × количество; цена всей партии — как названа, но вне ранга."""
    if s.get('summa') is not None:
        return s['summa'], False
    b = s['b']
    if b.get('unit_price_null_reason') == 'за партию':
        try:
            x = RZ.pervoe_chislo(str(b.get('as_quoted') or ''))   # общий разбор: спорное число — не цена
        except RZ.Otkaz:
            x = None
        if x is not None:
            return x, True
    return None, True


def srok_gotovnosti(Z, zapis, srok_fn, gotovo_fn, data_fn):
    """(готово к, нужно к) по сроку первой партии от события; не посчитать — None."""
    dl = Z.get('delivery') or {}
    s = srok_fn(zapis['breaks'][0].get('lead_time_first_article') or '')
    nuzhno, start = data_fn(dl.get('first_article_by')), data_fn(dl.get('start_date'))
    if not s or not nuzhno or not start:
        return None
    return gotovo_fn(start, s), nuzhno


def vyvod_sroka(imya, gotovo, nuzhno):
    d = OF.dney_mezhdu(gotovo, nuzhno)
    if d is None:
        return None
    if d == 1:
        return '%s успевает на день раньше нужного' % imya
    if d > 0:
        return '%s успевает на %d %s раньше нужного' % (imya, d, OF.forma(d, 'день', 'дня', 'дней'))
    if d == 0:
        return '%s успевает день в день' % imya
    return '%s опаздывает на %d %s' % (imya, -d, OF.forma(-d, 'день', 'дня', 'дней'))


ISO_RX = re.compile(r'(\d{4})-(\d{2})-(\d{2})')


def _daty(t):
    """2026-12-24 → 24.12.2026 в строке."""
    return ISO_RX.sub(lambda m: '%s.%s.%s' % (m.group(3), m.group(2), m.group(1)), t)


def _s_bolshoy(t):
    return t[:1].upper() + t[1:] if t else t


def vne_slovami(prichiny, uom):
    """Причины «вне ранга» для страницы: «нет цены за кг, продаёт от 1 т» вместо записи программы."""
    out = []
    for p in prichiny:
        m = re.match(r'нет цены за единицу(?: \((.*)\))?$', p)
        if m:
            out.append('нет цены за %s' % uom)
            continue
        m = re.match(r'минимальная партия (.+?) больше .+ — цена не покупает это количество$', p)
        if m:
            out.append('продаёт от %s' % re.sub(r'\s*\(.*\)$', '', m.group(1)))
            continue
        out.append(p)
    return ', '.join(out)


def otkrytoe_slovami(o, uom):
    """Открытое у поставщика («условие — довод» из записи программы) — фразой для человека."""
    usl, _, dovod = o.partition(' — ')
    if usl == 'цена сопоставима' and dovod.startswith('не хватает: '):
        chasti = [re.sub(r'^цена за единицу при (.+?) \(за партию\)$',
                         r'цена за %s на \1: названа только сумма за партию' % uom, x)
                  for x in dovod[len('не хватает: '):].split(', ')]
        return _s_bolshoy('; '.join(chasti)) if len(chasti) == 1 else 'Не хватает: %s' % '; '.join(chasti)
    if usl == 'срок укладывается':
        if dovod == 'срок первой партии не назван от события':
            return 'Срок первой партии: не сказано, от какого события считать'
        if dovod.startswith('не сопоставлен: '):
            return 'Срок не с чем сравнить: %s' % dovod[len('не сопоставлен: '):]
        if dovod.endswith(' — не успевает'):
            return 'Не успевает: %s' % _daty(dovod[:-len(' — не успевает')])
    if usl == 'требования приняты':
        if dovod.startswith('исключения: '):
            return 'Требования приняты не все: %s' % dovod[len('исключения: '):]
        return 'О требованиях к качеству в ответе ничего не сказано'
    if usl.startswith('поставщик одобрен'):
        if dovod.startswith('переаттестация до работы: '):
            return 'Не одобрен; переаттестация до работы: %s' % dovod[len('переаттестация до работы: '):]
        return 'Не одобрен, переаттестация не названа'
    return _daty(_s_bolshoy(o.replace(' — ', ': ', 1)))


def yacheyka_slovami(t, za_edinicu):
    """Ячейка цены для листа: НДС — своей строкой, рубли знаком; цена партии — «не названа»."""
    if za_edinicu:
        return re.sub(r' \+ НДС [\d,]+ %$', '', t).replace(' руб.', ' ₽')
    if t.startswith('не за единицу: '):
        return '○ не названа: %s' % t[len('не за единицу: '):]
    return '○ ' + t


def zagolovok_sravneniya(Z, tablicy, B):
    """Кого брать на каком объёме и на сколько дешевле следующего — из таблиц сравнения."""
    part = Z['part']
    chto = part['number'] if part.get('catalog_item') else part.get('name') or part['number']
    chasti = []
    for t in tablicy:
        if not t['rek']:
            chasti.append('на %s рекомендации нет — %s' % (q(t['b']), t['pochemu_net']))
            continue
        best = next(s for s in t['stroki'] if s['inn'] == t['rek'])
        ost = sorted([s for s in t['stroki'] if s['inn'] != t['rek'] and s.get('cena') is not None
                      and s['zapis']['currency'] == best['zapis']['currency'] and s.get('summa') is not None],
                     key=lambda s: s['cena'])
        f = 'на %s — %s' % (q(t['b']), korotko(B[t['rek']]['supplier_name']))
        if ost and best.get('summa') is not None and ost[0]['summa'] > best['summa']:
            f += ', дешевле следующего на %s' % OF.dengi(ost[0]['summa'] - best['summa'], 0)
        chasti.append(f)
    return '%s: %s' % (chto, '; '.join(chasti))


def sravnenie_doc(Z, B, tablicy, gotov, cifry, molchat, rekomendovano, vybor_zapis, segodnya, k, srok_fn, gotovo_fn,
                  data_fn, yacheyka_ceny, moq_slova, nf_pisma, otpravleno=None):
    ref = Z['event_ref']
    zag = zagolovok_sravneniya(Z, tablicy, B)
    s_ogovorkami = [i for i in rekomendovano if gotov[i][1]]
    if s_ogovorkami:
        zag += ', но с оговорками'
    sut = []
    for i in rekomendovano:
        if B[i]['approval_status'] == 'approved_single_source':
            sut.append('%s — единственный одобренный поставщик.' % korotko(B[i]['supplier_name']))
    for i in s_ogovorkami:
        n = len(gotov[i][1])
        sut.append('У поставщика %s %s %s — они ниже.' % (
            korotko(B[i]['supplier_name']), n, OF.forma(n, 'открытый вопрос', 'открытых вопроса', 'открытых вопросов')))
    sut.append('Рекомендация предварительная, решает закупщик.')
    # столбцы: суммы всех объёмов в одном масштабе
    gruppy = []
    for t in tablicy:
        st = []
        # столбцы по рангу: первый — слева, вне ранга — в конце
        for s in sorted(t['stroki'], key=lambda s: (not s.get('rang') or bool(s.get('vne')), s.get('rang') or 0)):
            z = s['zapis']
            summa, vne = _summa(s)
            if s.get('rang') and not s.get('vne'):
                verdikt = '%s по рангу%s' % (_rang_slovom(s['rang']),
                                             ', предварительно' if s['inn'] == t['rek'] and gotov[s['inn']][1] else '')
            else:
                verdikt = '○ вне ранга: %s' % (vne_slovami(s.get('vne') or [], t['b']['uom']) or
                                               'нет цены за %s' % t['b']['uom'])
            if s['b'].get('unit_price') is not None:
                pod = '%s за %s' % (OF.dengi(s['b']['unit_price']), t['b']['uom'])
            elif summa is not None:
                pod = 'за всю партию'
            else:
                pod = 'цены нет'
            st.append({'imya': korotko(z['supplier_name']), 'summa': summa, 'summa_pod': pod,
                       'vybran': s['inn'] == t['rek'], 'nesravnim': vne or s.get('cena') is None, 'verdikt': verdikt})
        gruppy.append({'zag': q(t['b']), 'pod': 'сумма%s, ₽%s' % (' без НДС' if k is True else '',
                                                                   ' — объёмы в одном масштабе' if len(tablicy) > 1
                                                                   else ''), 'stolbcy': st})
    bloki = [('stolbcy', {'gruppy': gruppy})]
    for i in rekomendovano:
        if B[i]['approval_status'] == 'approved_single_source':
            bloki.append(('metka', 'stop', '**Запасного поставщика нет.** Одобрен только %s (ИНН %s).' % (
                B[i]['supplier_name'], B[i]['supplier_inn'])))
    if vybor_zapis:
        bloki.append(('metka', 'info', '**Выбор уже записан:** %s, %s, %s. Запись не меняется, пока вы не решите '
                                       'заново.' % (vybor_zapis['kto_vybran'], vybor_zapis['by'], vybor_zapis['at'])))
    # конкурентный лист: поставщики столбцами, условия строками
    inns = list(B)
    h = 'Конкурентный лист'
    pobed_cena = [i for i in rekomendovano if gotov[i][1]]
    if len(pobed_cena) == 1:
        h += ': %s выигрывает в цене, но не в условиях' % korotko(B[pobed_cena[0]]['supplier_name'])
    stroki = []

    def ryad(nazv, fn):
        stroki.append([nazv] + [fn(i) for i in inns])
    ryad('Одобрение', lambda i: ({'approved': 'одобрен', 'approved_single_source': '■ единственный одобренный'}.get(
        B[i]['approval_status']) or '▲ не подтверждён'))
    for t in tablicy:
        po_inn = {s['inn']: s for s in t['stroki']}
        ryad('Цена за %s%s, %s' % (t['b']['uom'], ' без НДС' if k is True else '', q(t['b'])),
             lambda i: yacheyka_slovami(yacheyka_ceny(po_inn[i]), po_inn[i]['b'].get('unit_price') is not None))
    b0 = tablicy[0]['b'] if tablicy else {'qty': 0, 'uom': ''}
    ryad('Минимальная партия', lambda i: moq_slova(B[i], b0['uom']) if B[i]['moq'] is not None else '○ не указано')
    ryad('Оснастка', lambda i: ('не нужна' if B[i]['tooling_price'] == 0 else OF.dengi(B[i]['tooling_price']))
         if B[i]['tooling_price'] is not None else ('в цене детали' if B[i]['tooling_in_unit_price'] else '○ не указано'))
    def srok_yach(i):
        t = B[i]['breaks'][0].get('lead_time_first_article')
        if not t:
            return '○ не указано'
        return t if srok_fn(t) else '○ «%s», без точки отсчёта' % t
    ryad('Срок первой партии', srok_yach)
    ryad('Требования', lambda i: {'accepted_all': 'приняты все',
                                  'accepted_with_exceptions': '▲ с исключениями: %s' % '; '.join(
                                      B[i].get('clause_exceptions') or []),
                                  'not_stated': '○ не сказано'}[B[i]['quality_clause_acceptance']].rstrip(': '))
    ryad('Цена действует до', lambda i: OF.data_gost(B[i]['validity_until']) if B[i]['validity_until'] else '○ не указано')
    ryad('НДС', lambda i: {'плательщик': '%s %% сверху' % OF.chislo(B[i].get('vat_rate') or 0),
                           'не облагается': 'не облагается'}.get(B[i]['vat_status'], '○ не указан'))
    ryad('Готовность ответа', lambda i: 'готов к рассмотрению' if not gotov[i][1] else 'предварительный')
    vyb = inns.index(rekomendovano[0]) + 1 if len(rekomendovano) == 1 else None
    bloki += [('h', 2, h), ('table', {'shapka': [''] + [B[i]['supplier_name'] for i in inns], 'stroki': stroki,
                                      'vybran': vyb, 'chislovye': []}),
              ('p', 'Цены сравниваем %s.' % (
                  'без НДС: НДС поставщика предприятие принимает к вычету' if k is True else
                  'с НДС: к вычету его не принимаем' if k is False else 'как названы: НДС у всех одинаковый'), 'small')]
    for t in tablicy:
        for p in t['primechaniya']:
            bloki.append(('metka', 'vnimanie', p))
    # срок: успевает ли и на сколько дней
    sroki, net_sroka = [], []
    for i in inns:
        r = srok_gotovnosti(Z, B[i], srok_fn, gotovo_fn, data_fn)
        if r:
            sroki.append((i, r))
        else:
            net_sroka.append(i)
    if sroki:
        sroki.sort(key=lambda x: x[0] not in rekomendovano)   # рекомендованные — первыми
        v = '; '.join(x for x in (vyvod_sroka(korotko(B[i]['supplier_name']), *r) for i, r in sroki) if x)
        dl = Z.get('delivery') or {}
        tekst = ['Первая партия нужна к %s.' % OF.data_gost(dl.get('first_article_by'))]
        for i, (gotovo, nuzhno) in sroki:
            tekst.append('%s будет готов к %s, если считать от %s %s.' % (
                korotko(B[i]['supplier_name']), gotovo.strftime('%d.%m.%Y'), dl.get('start_event') or 'начала',
                OF.data_gost(dl.get('start_date'))))
        for i in net_sroka:
            tekst.append('У поставщика %s срок не привязан к событию, проверить его нельзя.' % korotko(
                B[i]['supplier_name']))
        bloki += [('h', 2, 'Срок: %s' % v if v else 'Срок'), ('p', ' '.join(tekst))]
    uom = b0['uom']
    for i in inns:
        if gotov[i][1]:
            bloki.append(('h', 2, 'Что открыто у поставщика %s' % korotko(B[i]['supplier_name'])))
            bloki.append(('ul', ['▲ %s.' % otkrytoe_slovami(o, uom) for o in gotov[i][1]]))
    if nf_pisma:
        bloki.append(('p', 'Ответ не по форме: письмо с просьбой переоформить его (%s) лежит в разделе «Закупки».'
                      % ', '.join(nf_pisma), 'ink2'))
    if molchat:
        bloki += [('h', 2, 'Без ответа'), ('ul', ['○ %s' % m for m in molchat]),
                  ('p', 'Ждать ли их — решаете вы.', 'small')]
    bloki += [('h', 2, 'Как посчитаны суммы'),
              ('ul', [_daty(c).replace(' руб.', ' ₽') for c in cifry if not c.startswith('ответов ')], 'melko')]
    istochniki = ['%s — %s' % (korotko(z['supplier_name']), z['source_ref']) for z in B.values()]
    bloki += [('h', 2, 'Откуда ответы'),
              ('p', 'Получено ответов: %d из %d.' % (len(B), otpravleno or len(B)), 'small'),
              ('ul', istochniki, 'melko')]
    budushchie = [z for z in B.values() if z.get('received_at_from_future')]
    if budushchie:
        if len(budushchie) == len(B) and len(B) > 1:
            kto = 'Оба ответа датированы' if len(B) == 2 else 'Все ответы датированы'
        elif len(budushchie) == 1:
            kto = 'Ответ %s датирован' % korotko(budushchie[0]['supplier_name'])
        else:
            kto = 'Ответы %s датированы' % ', '.join(korotko(z['supplier_name']) for z in budushchie)
        bloki.append(('metka', 'vnimanie', '%s позже сегодняшнего дня, %s. Дате ответа не верим и срок действия цены '
                                           'от неё не считаем.' % (kto, segodnya.strftime('%d.%m.%Y'))))
    return {'tip': 'otchet', 'chernovik': None if vybor_zapis else 'Черновик: решает и подписывает закупщик',
            'vid': 'Сравнение ответов поставщиков · внутреннее · %s · %s' % (ref, segodnya.strftime('%d.%m.%Y')),
            'zagolovok': zag, 'sut': ' '.join(sut), 'bloki': bloki,
            'kolontitul': 'Сравнение ответов %s · внутреннее' % ref,
            'shtamp': [('Документ', 'Сравнение ответов'), ('Запрос', ref), ('Дата', segodnya.strftime('%d.%m.%Y')),
                       ('Составил', ''), ('Решил', vybor_zapis['by'] if vybor_zapis else ''),
                       ('Состояние', 'выбор записан' if vybor_zapis else 'черновик')]}
