# -*- coding: utf-8 -*-
"""Документы для людей: КП заказчику, письмо с вопросами, калькуляция — в общем виде набора (oformlenie.py).

Записи программы (кп.json, КП-ред<N>.md, калькуляция, письмо-вопросы.md) остаются там, где были: по ним идут
проверка перед отправкой и цепочка. Здесь из записей собирается страница: HTML всегда, PDF печатью браузера, DOCX — для того,
что правят руками. Все выводы на первом экране считаются из записи: «большая партия дешевле на N %», «на N ₽
дешевле», сколько вопросов; нет данных — нет и фразы."""
import os
import re

from saleslib import common as C
from saleslib import tolerances as T
from saleslib import oformlenie as OF

VID = 'КП'           # раздел папки «Документы»
STD_TITLES = (('payment', 'Оплата'), ('freight', 'Доставка'), ('packaging', 'Упаковка'),
              ('liability', 'Ответственность'))
RX_VOPROS = re.compile(r'^Без ответа на (?:вопрос \d+|[а-яё]+ вопрос) нашего письма:\s*')


def papka(koren=None):
    return OF.papka_dokumentov(koren or os.getcwd(), VID)


def imya_kp(ref, rev_no):
    return OF.imya_fayla('КП-%s-ред%d' % (ref, rev_no))


def imya_kalk(ref, rev_no):
    return OF.imya_fayla('Калькуляция-КП-%s-ред%d' % (ref, rev_no))


def imya_pisma(ref):
    return OF.imya_fayla('Вопросы-по-запросу-%s' % ref)


def podpisant(ent):
    """«Сидоренко Олег Викторович, начальник производства» (кто заполнил профиль предприятия) →
    («Начальник производства», «О. В. Сидоренко»). Не разобрать — None: строки подписи без имени не будет."""
    s = (ent or {}).get('filled_by') or ''
    m = re.match(r'^\s*([А-ЯЁ][а-яё-]+)\s+([А-ЯЁ])[а-яё]*\.?\s*(?:([А-ЯЁ])[а-яё]*\.?)?\s*,\s*(.+?)\s*$', s)
    if not m:
        return None
    fio = '%s.%s %s' % (m.group(2), (' %s.' % m.group(3)) if m.group(3) else '', m.group(1))
    dolzh = m.group(4)
    return dolzh[:1].upper() + dolzh[1:], fio


def blank(form, profile, ent, today, nomer):
    org = (profile or {}).get('company') or (ent or {}).get('company') or ''
    site = (profile or {}).get('site')
    b = {'org': org, 'org_pod': 'площадка «%s»' % site if site else '', 'komu': [form.get('customer') or ''],
         'data': today.isoformat(), 'nomer': nomer}
    if form.get('rfq_reference'):
        b['na_nomer'] = form['rfq_reference']
    return b


def nepolnyy_blank(ent):
    net = [t for k, t in (('address', 'адреса'), ('phone', 'телефона'), ('inn', 'ИНН')) if not (ent or {}).get(k)]
    if not net:
        return None
    return 'В профиле предприятия нет %s, поэтому бланк неполный.' % (
        ', '.join(net[:-1]) + ' и ' + net[-1] if len(net) > 1 else net[0])


def trebuemye_sroki(form, line_no):
    """Сроки поставки из запроса по позиции: один или несколько, если в запросе сказан по-разному."""
    for ln in form.get('line_items') or []:
        if ln.get('line_no') == line_no and ln.get('required_delivery'):
            d = C.date(ln['required_delivery'])
            return [d] if d else []
    out = []
    for a in form.get('ambiguous_register') or []:
        if a.get('line_no') == line_no and a.get('field') == 'required_delivery':
            out += [C.date(v.get('value')) for v in a.get('values_found') or [] if C.date(v.get('value'))]
    return sorted(set(out))


def kolvo(b):
    return '%s %s' % (OF.chislo(b['qty']), b.get('uom') or 'шт')


def izdelie(ln):
    d = (ln.get('description') or '').strip()
    d = d[:1].lower() + d[1:] if d[:2] != d[:2].upper() else d
    return ' '.join(x for x in (d, ln.get('part_number') or '') if x)


def Izdelie(ln):
    s = izdelie(ln)
    return s[:1].upper() + s[1:]


def otkrytye_voprosy(rev, form=None):
    """Вопросы письма, на которые заказчик не ответил, — словами самого письма, если вопрос нашёлся по номеру."""
    po_nomeru = {q.get('no'): q.get('question') for q in (form or {}).get('missing_register', []) +
                 (form or {}).get('ambiguous_register', []) if q.get('question')}
    out = []
    for ln in rev['lines']:
        for q in ln.get('open_for_customer') or []:
            m = re.match(r'^Без ответа на вопрос (\d+) ', q)
            t = po_nomeru.get(int(m.group(1))) if m else None
            t = (t or RX_VOPROS.sub('', q)).strip()
            t = t[:1].upper() + t[1:]
            if not t.endswith(('?', '.')):
                t += '?'
            if t not in out:
                out.append(t)
    return out


def _sut(rev):
    """Суть одной-двумя фразами — из записи: партии со сроками, на сколько большая партия дешевле, НДС."""
    fr = []
    usn = False
    for ln in rev['lines']:
        br = [b for b in ln.get('breaks') or [] if b.get('price_unit_rub') is not None]
        if not br:
            continue
        usn = usn or any(b.get('usn') for b in br)
        if len(br) == 1:
            b = br[0]
            s = '%s — %s по %s' % (Izdelie(ln), kolvo(b), OF.dengi(b['price_unit_rub']))
            if b.get('finish_date'):
                s += ', изготовим к %s' % OF.data_gost(b['finish_date'])
            fr.append(s + '.')
            continue
        chasti = ['партию %s%s' % (kolvo(b), ' к %s' % OF.data_gost(b['finish_date']) if b.get('finish_date') else '')
                  for b in br]
        s = '%s: %s %s.' % (Izdelie(ln), 'изготовим' if any(b.get('finish_date') for b in br) else 'считали',
                            ', '.join(chasti[:-1]) + ' или ' + chasti[-1])
        po_kol = sorted(br, key=lambda b: b['qty'])
        d = OF.deshevle_na(po_kol[0]['price_unit_rub'], po_kol[-1]['price_unit_rub'])
        if d is not None:
            s += ' Большая партия дешевле на %s за штуку.' % OF.procent(d)
        fr.append(s)
    if fr:
        fr.append('Цены без НДС (УСН).' if usn else 'Цены без НДС.')
    return ' '.join(fr)


def _sroki(form, rev, today):
    stroki, metki = [], []
    for ln in rev['lines']:
        br = [b for b in ln.get('breaks') or [] if b.get('price_unit_rub') is not None]
        pervaya = br[0]['price_unit_rub'] if br else None
        for i, b in enumerate(br):
            pod = 'за штуку без НДС'
            if i and pervaya and b['price_unit_rub'] < pervaya:
                pod = 'за штуку, на %s дешевле' % OF.dengi(pervaya - b['price_unit_rub'])
            stroki.append({'kolvo': kolvo(b), 'chto': izdelie(ln), 'cena': b['price_unit_rub'], 'cena_pod': pod,
                           'gotovo': b.get('finish_date'), 'net': 'срок изготовления в расчёте не назван'})
        for d in trebuemye_sroki(form, ln['line_no']):
            if d.isoformat() not in [m[0] for m in metki]:
                metki.append((d.isoformat(), d.strftime('%d.%m')))
    if not stroki:
        return None, []
    metki.sort()
    if metki:
        metki[0] = (metki[0][0], 'срок в запросе: ' + metki[0][1])
    return {'ot': today.isoformat(), 'stroki': stroki, 'metki': metki}, metki


def _podpis_srokov(form, rev):
    """Подпись под шкалой — из дат: что значит пунктир (один раз на все позиции), где срок в запросе назван по-разному
    и успевает ли самая поздняя партия к сроку запроса."""
    mnogo = len([ln for ln in rev['lines'] if trebuemye_sroki(form, ln['line_no'])]) > 1
    fr = []
    for ln in rev['lines']:
        req = trebuemye_sroki(form, ln['line_no'])
        if not req:
            continue
        chto = 'по %s ' % (ln.get('part_number') or izdelie(ln)) if mnogo else ''
        chasti = []
        if len(req) > 1:
            chasti.append('%sсрок назван %s: %s' % (chto, {2: 'дважды', 3: 'трижды'}.get(len(req), 'по-разному'),
                                                     ' и '.join(d.strftime('%d.%m.%Y') for d in req)))
            chto = ''
        fin = [C.date(b.get('finish_date')) for b in ln.get('breaks') or [] if b.get('finish_date')]
        zapas = OF.dney_mezhdu(max(fin), min(req)) if fin else None
        dni = '%d %s' % (abs(zapas), OF.forma(abs(zapas), 'день', 'дня', 'дней')) if zapas else ''
        if zapas is not None and zapas > 0:
            chasti.append('%s%s будет готова за %s до %s' % (
                chto, 'последняя партия' if len(fin) > 1 else 'партия', dni, 'любого из них' if len(req) > 1 else
                'срока'))
        elif zapas is not None and zapas < 0:
            chasti.append('▲ %s%s к сроку опаздывает на %s' % (chto, 'последняя партия' if len(fin) > 1 else 'партия',
                                                             dni))
        if chasti:
            t = '; '.join(chasti)
            fr.append(t[:1].upper() + t[1:] + '.')
    if not any(trebuemye_sroki(form, ln['line_no']) for ln in rev['lines']):
        return ''
    return ' '.join(['Пунктир — срок поставки из вашего запроса.'] + fr)


def _usloviya(form, profile, today):
    std = (profile or {}).get('standard_terms') or {}
    out = []
    for k, title in STD_TITLES:
        v = form.get(k) or std.get(k)
        if v:
            out.append((title, v))
    valid = (profile or {}).get('quote_valid_days') or 30
    out.append(('Предложение действует', '%d календарных дней с %s' % (valid, today.strftime('%d.%m.%Y'))))
    return out


def _dopushcheniya(rev):
    out = []
    for ln in rev['lines']:
        if not ln.get('breaks'):
            continue
        if ln.get('path') == 'A':
            out.append('%s посчитан без чертежа, по вашему описанию.' % Izdelie(ln))
        else:
            out.append('%s посчитана по чертежу %s, изменение %s.' % (
                Izdelie(ln), ln.get('part_number') or '', ln.get('revision') or 'не указано'))
        for s in ln.get('specs', []):
            out.append(T.kak_chitaem(s))
    return out


def svezhest_korotko(fresh):
    """Строка «Свежесть: …» калькуляции → одна строка для отправителя: источники одной даты вместе, устаревшее
    первым, правила прибыли нет."""
    if not fresh or not fresh.startswith('Свежесть: ') or ' — на ' not in fresh:
        return None
    po_date, stare, prochee = {}, [], []
    for x in fresh[len('Свежесть: '):].rstrip('.').split('; '):
        m = re.match(r'^(.*?) — на (\d\d\.\d\d\.\d{4})( по дате файла)?(, устарело)?$', x)
        if not m:
            prochee.append(x)
            continue
        if re.search(r'прибыл|себестоим|Тпз|Тшт', x):
            continue   # полосу могут переслать вместе с КП: о прибыли в ней ни слова
        imya = re.sub(r'\s*\([^()]*\.(?:csv|xlsx|json|txt)\)', '', m.group(1))
        if m.group(4):
            stare.append('%s — на %s' % (imya, m.group(2)))
        else:
            po_date.setdefault(m.group(2), []).append(imya)
    chasti = ['▲ устарело: ' + '; '.join(stare)] if stare else []
    chasti += prochee
    for d in sorted(po_date, key=lambda d: d[6:] + d[3:5] + d[:2]):
        im = po_date[d]
        chasti.append('%s — на %s' % (', '.join(im[:-1]) + ' и ' + im[-1] if len(im) > 1 else im[0], d))
    t = '; '.join(chasti)
    return 'Расчёт стоит на данных: %s.' % t


def kp_doc(form, rev, profile, ent, today):
    ref = form['ref']
    nomer = 'КП-%s' % ref
    rom = any(ln.get('path') == 'A' for ln in rev['lines'] if ln.get('breaks'))
    imena = [izdelie(ln) for ln in rev['lines'] if ln.get('breaks')]
    zag = 'О коммерческом предложении'
    if imena:
        zag += ': ' + (', '.join(imena[:-1]) + ' и ' + imena[-1] if len(imena) > 1 else imena[0])
    bloki = []
    sroki, _ = _sroki(form, rev, today)
    if sroki:
        sroki['podpis'] = _podpis_srokov(form, rev)
        bloki.append(('sroki', sroki))
    bloki.append(('usloviya', _usloviya(form, profile, today)))
    qs = otkrytye_voprosy(rev, form)
    n = OF.skolko(len(qs), 'вопрос', 'вопроса', 'вопросов') if qs else ''
    if rom:
        bloki.append(('metka', 'net', '**Это бюджетная оценка, а не оферта.** Твёрдую цену дадим по чертежу' +
                      (', когда ответите на %s из нашего письма.' % n if qs else '.')))
    elif qs:
        bloki.append(('metka', 'net', '**Посчитано без ответов на %s нашего письма.** Ответите — пересчитаем.' % n))
    if qs:
        bloki.append(('prosim', qs))
    for ln in rev['lines']:
        if not ln.get('breaks'):
            bloki.append(('h', 2, '%s: не предлагаем' % Izdelie(ln)))
            bloki.append(('p', 'Не предлагаем: %s.' % ln.get('not_quoted', 'без причины в записи')))
            continue
        br = ln['breaks']
        if ln.get('path') == 'A':
            bloki.append(('h', 2, '%s: посчитан по описанию, без чертежа' % Izdelie(ln)))
            bloki.append(('p', 'Материал — %s. Размеры и допуски взяли из вашего описания.' % (
                ln.get('material') or 'не назван'), 'ink2'))
        else:
            hv = ': %s на выбор' % OF.skolko(len(br), 'партия', 'партии', 'партий', 'f') if len(br) > 1 else ''
            bloki.append(('h', 2, Izdelie(ln) + hv))
            bloki.append(('p', 'Чертёж %s, изменение %s. Материал — %s.' % (
                ln.get('part_number') or '', ln.get('revision') or 'не указано', ln.get('material') or 'не назван'),
                'ink2'))
        vat = 'без НДС (УСН), ₽' if br[0].get('usn') else 'НДС %s %%, ₽' % C.fmt(br[0].get('vat_rate'))
        srok = any(b.get('finish_date') for b in br)
        shapka = ['Количество', 'Цена за шт без НДС, ₽', 'Сумма без НДС, ₽', vat, 'Сумма с НДС, ₽'] + (
            ['Изготовим до'] if srok else [])
        stroki = []
        for b in br:
            if b.get('price_unit_rub') is None:
                stroki.append([kolvo(b), 'по запросу', '—', '—', '—'] + (['—'] if srok else []))
                continue
            stroki.append([kolvo(b), OF.chislo(b['price_unit_rub'], 2), OF.chislo(b['price_total_rub'], 2),
                           OF.chislo(b['vat_rub'], 2), OF.chislo(b['total_with_vat_rub'], 2)] +
                          ([OF.data_gost(b['finish_date']) if b.get('finish_date') else '○ не назван'] if srok else []))
        bloki.append(('table', {'shapka': shapka, 'stroki': stroki}))
    if rev.get('changes_for_customer'):
        bloki.append(('h', 2, 'Что изменилось против редакции %d' % (rev['rev'] - 1)))
        bloki.append(('ul', list(rev['changes_for_customer'])))
    dop = _dopushcheniya(rev)
    if dop:
        bloki.append(('h', 2, 'На чём стоит расчёт'))
        bloki.append(('ol', dop, 'melko'))
    otpr = []
    chk = rev.get('check') or {}
    if chk.get('ok'):
        otpr.append('Проверка КП пройдена: можно отправлять со своей почты. Калькуляция — внутренний документ, '
                    'заказчику не уходит.')
    elif chk:
        otpr.append('▲ **Проверка КП не пройдена:** %s. Не отправляйте, пока не исправлено.' % '; '.join(
            chk.get('found') or ['изменено после проверки']))
    # HTML могут переслать целиком: в полосе только то, что не раскрывает расчёт (часы, ставки, прибыль — в калькуляции)
    for ln in rev['lines']:
        for b in ln.get('breaks') or []:
            if b.get('price_unit_rub') is None:
                continue
            if not b.get('finish_date'):
                otpr.append('▲ %s, %s: срок изготовления не посчитан — впишите его сами или скажите заказчику, '
                            'когда назовёте.' % (Izdelie(ln), kolvo(b)))
            elif (b.get('verdict') or '').startswith('не выдерживаем'):
                m = re.match(r'^не выдерживаем (.+?), ближайший — (.+)$', b['verdict'])
                otpr.append('▲ %s, %s: %s.' % (Izdelie(ln), kolvo(b), 'к %s не успеваем, успеем к %s' % m.groups()
                                               if m else 'к сроку запроса не успеваем — ' + b['verdict']))
    for ln in rev['lines']:
        if ln.get('breaks') and ln.get('path') == 'A' and ln.get('basis_docs'):
            otpr.append('%s посчитан по описанию из %s.' % (Izdelie(ln), ', '.join('«%s»' % d for d in ln['basis_docs'])))
    sv = svezhest_korotko(rev.get('freshness'))
    if sv:
        otpr.append(sv)
    if rev.get('warnings'):
        otpr.append('В калькуляции %s расчёта — заказчику их не показываем.' % OF.skolko(
            len(rev['warnings']), 'замечание', 'замечания', 'замечаний', 'n'))
    nb = nepolnyy_blank(ent)
    if nb:
        otpr.append(nb)
    doc = {'tip': 'pismo', 'blank': blank(form, profile, ent, today, nomer), 'zagolovok': zag, 'sut': _sut(rev),
           'bloki': bloki, 'kolontitul': '%s · ред. %d' % (nomer, rev['rev']), 'okno': '%s, редакция %d' % (nomer, rev['rev']),
           'otpravitelyu': otpr, 'otpravitelyu_zag': 'Отправителю — в письмо не входит и на печать не выходит'}
    p = podpisant(ent)
    if p:
        doc['podpis'] = p
    if rev['rev'] > 1:
        doc['vid'] = 'Редакция %d, взамен редакции %d' % (rev['rev'], rev['rev'] - 1)
    return doc


def _mesto(ref):
    """«тз.txt:п. 4» → «тз.txt, п. 4»."""
    return re.sub(r'^([^:]+):\s*', r'\1, ', str(ref or '').strip())


def istochniki_voprosov(form):
    """Где в запросе стоит каждое значение, о котором спрашиваем, — отправителю, не заказчику."""
    out = []
    for q in (form or {}).get('ambiguous_register') or []:
        vals = ['%s — %s' % (I_shown(v.get('value')), _mesto(v.get('source_ref'))) for v in q.get('values_found') or []
                if v.get('source_ref')]
        if vals:
            out.append((q.get('no') or 0, 'Вопрос %s: %s.' % (q.get('no'), '; '.join(vals))))
    for q in (form or {}).get('missing_register') or []:
        m = re.search(r'\(([^()]+)\)$', q.get('should_have_come_from') or '')
        if q.get('field') == 'revision_risk' and m:
            out.append((q.get('no') or 0, 'Вопрос %s — %s.' % (q.get('no'), _mesto(m.group(1)))))
    return ('Где это в запросе. %s' % ' '.join(t for _, t in sorted(out))) if out else None


def I_shown(v):
    d = C.date(v) if isinstance(v, str) else None
    return d.strftime('%d.%m.%Y') if d else str(v)


def pismo_doc(form, profile, ent, today, voprosy):
    """Письмо с вопросами по запросу — черновик: номер письма ставит отправитель."""
    n = len(voprosy)
    ref = form.get('rfq_reference')
    doc = {'tip': 'pismo', 'blank': blank(form, profile, ent, today, '____'),
           'zagolovok': 'О вопросах по запросу%s' % (' № %s' % ref if ref else ''),
           'sut': 'Чтобы рассчитать цену и срок точно, просим ответить на %s. После ответа подготовим '
                  'коммерческое предложение.' % OF.skolko(n, 'вопрос', 'вопроса', 'вопросов'),
           'bloki': [('obrashchenie', 'Уважаемые коллеги!'), ('p', 'Спасибо за запрос%s.' % (' № %s' % ref if ref else '')),
                     ('prosim', voprosy)],
           'kolontitul': 'Вопросы по запросу %s' % (ref or form['ref']),
           'otpravitelyu': ['Черновик: письмо отправляете вы сами, со своей почты. Номер письма впишите по своему '
                            'журналу. Отправили — скажите «отправил» и назовите себя.'],
           'otpravitelyu_zag': 'Отправителю — в письмо не входит и на печать не выходит'}
    otkuda = istochniki_voprosov(form)
    if otkuda:
        doc['otpravitelyu'].append(otkuda)
    if form.get('procedure') in ('223', '44'):
        doc['bloki'].append(('metka', 'net', 'Закупка по %s-ФЗ: вопросы направляются запросом разъяснений через '
                                             'электронную площадку.' % form['procedure']))
    nb = nepolnyy_blank(ent)
    if nb:
        doc['otpravitelyu'].append(nb)
    p = podpisant(ent)
    if p:
        doc['podpis'] = p
    return doc


def kalk_doc(form, rev, tekst_md):
    """Калькуляция — внутренний отчёт. Тело — разделы той же калькуляции, что пишет программа (одна правда);
    первый экран — итог по позициям, посчитанный из записи."""
    stroki = []
    for s in tekst_md.splitlines():
        if s.startswith('==='):
            continue
        stroki.append(s)
        if s.strip() and not s.lstrip().startswith(('|', '-', '#')):
            stroki.append('')   # строка калькуляции — свой абзац, а не склейка со следующей
    _, bloki = OF.iz_markdown('\n'.join(stroki))
    for i, b in enumerate(bloki):   # прописные «НЕТ ЦЕНЫ» — отметкой и словом
        if b[0] in ('ul', 'ol'):
            bloki[i] = (b[0], [x.replace('НЕТ ЦЕНЫ — ', '■ нет цены: ') for x in b[1]]) + tuple(b[2:])
        elif b[0] == 'p':
            bloki[i] = ('p', b[1].replace('НЕТ ЦЕНЫ — ', '■ нет цены: ')) + tuple(b[2:])
    cifry, sut = [], []
    for ln in rev['lines']:
        br = [b for b in ln.get('breaks') or [] if b.get('price_total_rub') is not None]
        for b in br:
            cifry.append({'chislo': OF.dengi(b['price_unit_rub']),
                          'podpis': '%s, %s: себестоимость %s, прибыль %s за штуку' % (
                              Izdelie(ln), kolvo(b), OF.dengi(b['cost_rub'] / b['qty']),
                              OF.dengi(b['margin_rub'] / b['qty']))})
        net = [b for b in ln.get('breaks') or [] if b.get('price_total_rub') is None]
        for b in net:
            sut.append('■ %s, %s: нет цены — %s.' % (Izdelie(ln), kolvo(b), '; '.join(b.get('blocked') or [])))
    zag = 'Калькуляция к КП-%s, редакция %d' % (form['ref'], rev['rev'])
    doc = {'tip': 'otchet', 'vid': 'Калькуляция · внутреннее · заказчику не уходит', 'zagolovok': zag,
           'sut': ' '.join(sut) if sut else None, 'bloki': ([('cifry', cifry[:5])] if cifry else []) + bloki,
           'kolontitul': 'Калькуляция к КП-%s · ред. %d · внутреннее' % (form['ref'], rev['rev']),
           'albom': True}   # таблица калькуляции в 12 столбцов — на печати альбомом
    return doc


def vypustit(doc, imya, formaty, koren=None):
    """Пишет документ в «Документы/КП»; возвращает строку человеку: какие форматы вышли, чего нет и почему."""
    gotovo, net = OF.vypustit(doc, papka(koren), imya, formaty)
    return OF.itog_vypuska(gotovo, net)


def formaty_na_diske(imya, koren=None):
    """Какие форматы документа лежат в папке — словами, для повторного показа без новой печати."""
    p = papka(koren)
    est = [f.upper() for f in ('html', 'pdf', 'docx') if os.path.isfile(os.path.join(p, imya + '.' + f))]
    if not est:
        return None
    s = ', '.join(est)
    if 'PDF' not in est:
        s += ' (PDF не собран — откройте HTML в браузере и напечатайте в PDF)'
    return s
