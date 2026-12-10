# -*- coding: utf-8 -*-
"""Акт о несоответствии (договор ncr): находка → требование → круг подозрительных → пять мест → повтор → выход к
заказчику → запись и точка 1.

Модель пишет входы JSON по образцам (`example <вид>`), код проверяет и считает: количество под подозрением — по
выгрузке выпуска и только растёт; пять мест, «не проверено» — не ноль; повтор — четыре исхода; срок уведомления —
только из договора, с дословной цитатой; черновики уведомлений и акт пишет код.
"""
import datetime
import os
import re
import sys

from qualitylib import naruzhu, obshchee as o, recurrence, reestr, tablica, vorota

OSNOVY = ('single_part', 'lot', 'production_run', 'production_window', 'widened_incomplete_traceability')
MESTA = ('installed_at_customer', 'at_customer', 'in_transit', 'wip_at_machine', 'finished_goods')
MESTA_ZAKAZCHIKA = ('installed_at_customer', 'at_customer', 'in_transit')
SROCHNOST = ('immediate', 'same_day', 'routine')
SROCHNOST_SLOVA = {'immediate': 'немедленно', 'same_day': 'в тот же день', 'routine': 'в плановом порядке'}
OTGRUZHEN = re.compile(r'отгруж|shipped|частично|передан|доставлен', re.I)
SHAGI_AKTA = (('requirement', 'ncr requirement', 'требование'), ('scope', 'ncr scope', 'круг подозрительных'),
              ('locate', 'ncr locate', 'пять мест'), ('history', 'ncr history', 'поиск повтора'),
              ('escape', 'ncr escape', 'выход к заказчику'))


# ---------------------------------------------------------------- хранение

def put_akta(ref):
    return os.path.join(o.papka('акты'), o.imya_fayla(ref) + '.json')


def vse_akty():
    p = o.papka('акты')
    out = []
    for f in sorted(os.listdir(p)):
        if f.endswith('.json'):
            try:
                out.append(o.chitat_json(os.path.join(p, f), 'акт'))
            except o.Otkaz:
                continue
    return out


def zagruzit(ref):
    p = put_akta(ref)
    if not os.path.isfile(p):
        est = [a['ncr_ref'] for a in vse_akty()]
        raise o.vhod('акта «%s» нет. Заведённые акты: %s. Новый — %s.' % (
            ref, ', '.join(est) or 'ни одного', o.kom('ncr new', '-')))
    return o.chitat_json(p, 'акт')


def sohranit(akt):
    o.pisat_json(put_akta(akt['ncr_ref']), akt)


def papka_dokumentov(ref):
    return o.papka('документы', o.imya_fayla(ref))


def sbros(akt, chto):
    """Акт изменился — подтверждение точки 1 и всё, что за ней, снимается. Возвращает строку для ответа или ''."""
    ch = akt['chain']
    bylo = akt.get('approval_state') == 'approved' or (ch.get('gate') or {}).get('name') == 'gate1' or \
        (ch.get('pending_gate') or {}).get('name') == 'gate1'
    if not bylo:
        return ''
    akt['approval_state'] = 'draft'
    akt['approved_by'] = akt['approved_at'] = None
    ch['gates_passed'] = [g for g in ch['gates_passed'] if g not in (1, 2)]
    if (ch.get('gate') or {}).get('name') in ('gate1', 'gate2', 'flag'):
        ch['gate'] = None
    if (ch.get('pending_gate') or {}).get('name') in ('gate1', 'gate2', 'flag'):
        ch['pending_gate'] = None
    akt.get('done', {}).pop('write', None)
    ch['step'] = 2
    ch.setdefault('resets', []).append({'what': chto, 'at': o.iso(o.seychas())})
    return ('Подтверждение точки 1 снято: в акте изменилось «%s». Акт нужно записать и подтвердить заново '
            '(ncr write).' % chto)


# ---------------------------------------------------------------- проверки полей

def _stroka(d, pole, obyaz=True):
    v = d.get(pole)
    if v is None or (isinstance(v, str) and not v.strip()):
        if obyaz:
            raise o.vhod('нет поля «%s».' % pole)
        return None
    if not isinstance(v, str):
        raise o.vhod('поле «%s» — строка, а пришло «%s».' % (pole, v))
    return v.strip()


def _da_net(d, pole):
    v = d.get(pole)
    if not isinstance(v, bool):
        raise o.vhod('поле «%s» — true или false, а пришло «%s».' % (pole, v))
    return v


def _chislo(v, pole, pustoe=False):
    if v is None or v == '':
        if pustoe:
            return None
        raise o.vhod('нет поля «%s» — число.' % pole)
    x = o.chislo(v)
    if x is None:
        raise o.vhod('в поле «%s»: %s.' % (pole, o.chislo_prichina(v) or '«%s» — не число' % v))
    return x


def izmereniya(spisok, najdeno):
    out, zametki, nahodki = [], [], []
    if spisok is None:
        return out, zametki, nahodki
    if not isinstance(spisok, list):
        raise o.vhod('«measurements» — список измерений.')
    for i, m in enumerate(spisok, 1):
        if not isinstance(m, dict):
            raise o.vhod('измерение %d — не объект.' % i)
        if o.pusto(m.get('gage')):
            raise o.vhod('у измерения %d нет прибора («gage»): число без прибора не принимается.' % i)
        z = {'characteristic': _stroka(m, 'characteristic'), 'measured': _chislo(m.get('measured'), 'measured'),
             'nominal': m.get('nominal'), 'tolerance': m.get('tolerance'),
             'lower': _chislo(m.get('lower'), 'lower', True), 'upper': _chislo(m.get('upper'), 'upper', True),
             'uom': _stroka(m, 'uom'), 'gage': _stroka(m, 'gage'),
             'gage_valid_until': m.get('gage_valid_until') or None, 'source_ref': _stroka(m, 'source_ref')}
        if z['lower'] is None and z['upper'] is None:
            zametki.append('У измерения «%s» нет границ допуска числами (lower, upper): годные и отказы в выгрузке '
                           'не отличить, группировка отказов потребует их.' % z['characteristic'])
        if z['gage_valid_until']:
            d = o.data(z['gage_valid_until'], 'gage_valid_until')
            if d < najdeno.date():
                nahodki.append('Поверка прибора «%s» кончилась %s, раньше находки %s: под подозрением все замеры этим '
                               'прибором после %s — отдельная находка.' % (z['gage'], d.isoformat(),
                                                                          najdeno.date().isoformat(), d.isoformat()))
        else:
            zametki.append('У прибора «%s» не указан срок поверки (gage_valid_until) — проверка поверки не '
                           'сделана.' % z['gage'])
        out.append(z)
    granicy = [z for z in out if z['lower'] is not None or z['upper'] is not None]
    if granicy and all((z['lower'] is None or z['measured'] >= z['lower']) and
                       (z['upper'] is None or z['measured'] <= z['upper']) for z in granicy):
        raise o.vhod('все измерения в границах допуска (%s) — по числу несоответствия нет. Проверь числа и границы '
                     'по КД; несоответствие по другому признаку — опиши его в condition_found без этих чисел.' %
                     '; '.join('%s %s в %s…%s' % (z['characteristic'], o.ch(z['measured']), o.ch(z['lower']),
                                                  o.ch(z['upper'])) for z in granicy))
    return out, zametki, nahodki


# ---------------------------------------------------------------- ncr new

def sleduyushchiy_nomer(god):
    """Следующий номер акта по реестру: АН-<год>-<n+1>, n — наибольший номер этого года среди заведённых актов и
    строк реестра; актов этого года нет — АН-<год>-001."""
    nomera = [a.get('ncr_ref') for a in vse_akty()]
    papka = o.papka('реестр')
    for f in os.listdir(papka):
        if f.endswith('.json'):
            try:
                nomera.append(o.chitat_json(os.path.join(papka, f), 'строка реестра').get('ncr_ref'))
            except o.Otkaz:
                continue
    n = [int(m.group(1)) for r in nomera for m in [re.fullmatch(r'АН-%d-(\d+)' % god, r or '')] if m]
    return 'АН-%d-%03d' % (god, max(n or [0]) + 1)


def new(argv):
    if not argv:
        raise o.Otkaz(11, 'USAGE', o.ne_proshla('нужен файл находки.', 'Образец: %s; потом %s.' % (
            o.kom('example new'), o.kom('ncr new', '-'))))
    popravka = '--popravka' in argv
    argv = [a for a in argv if a != '--popravka']   # флаг где угодно: «-» стоит в конце команды
    if not argv:
        raise o.Otkaz(11, 'USAGE', o.ne_proshla('нужен вход находки.', 'Образец: %s; потом %s.' % (
            o.kom('example new'), o.kom('ncr new', '-'))))
    d = o.chitat_vhod(argv[0], 'вход находки', o.kom('ncr new', '-'))
    najdeno = o.vremya(d.get('found_at'), 'found_at')
    if najdeno > o.seychas() + datetime.timedelta(minutes=5):
        raise o.vhod('время находки %s ещё не наступило — по нему посчитались бы срок уведомления и повтор. Спроси '
                     'человека, когда нашли на самом деле, и поправь found_at.' % o.kratko(najdeno))
    prisvoen = o.pusto(d.get('ncr_ref'))
    if prisvoen:
        if popravka:
            raise o.vhod('поправка — к заведённому акту: впиши его номер в ncr_ref.')
        tot = [a['ncr_ref'] for a in vse_akty() if a.get('found_at') == o.iso(najdeno) and
               a.get('part_number') == (d.get('part_number') or '').strip()]
        if tot:
            raise o.vhod('эта находка уже заведена как акт %s (то же время и деталь). Поправить её — впиши номер в '
                         'ncr_ref и выполни %s.' % (tot[0], o.kom('ncr new', '--popravka', argv[0])))
    ref = o.imya_fayla(sleduyushchiy_nomer(najdeno.year) if prisvoen else _stroka(d, 'ncr_ref'))
    subj = _da_net(d, 'is_subjective')
    izm, zametki, nahodki = izmereniya(d.get('measurements'), najdeno)
    if subj and izm:
        raise o.vhod('находка на глаз (is_subjective: true) не несёт чисел: убери measurements или поставь false.')
    if not subj and not izm:
        zametki.append('Измерений нет: контрольная карта по этому акту не построится.')
    qty = _chislo(d.get('qty_found'), 'qty_found', True)
    if qty is None and o.pusto(d.get('qty_found_reason')):
        raise o.vhod('qty_found пусто — тогда нужно qty_found_reason: что в источнике вместо количества. Количество '
                     'не подставляй.')
    zapis = {
        'contract_version': o.KONTRAKT_NCR, 'ncr_ref': ref, 'site': _stroka(d, 'site'),
        'part_number': _stroka(d, 'part_number'),
        'part_number_verbatim': _stroka(d, 'part_number_verbatim', False),
        'part_revision': _stroka(d, 'part_revision', False),
        'production_wo': _stroka(d, 'production_wo', False),
        'production_wo_verbatim': _stroka(d, 'production_wo_verbatim', False),
        'lot_number': _stroka(d, 'lot_number', False), 'lot_number_verbatim': _stroka(d, 'lot_number_verbatim', False),
        'operation': _stroka(d, 'operation', False), 'machine': _stroka(d, 'machine', False),
        'supplier': _stroka(d, 'supplier', False),
        'found_by': _stroka(d, 'found_by'), 'found_at': o.iso(najdeno), 'disposition_pending': True,
        'customer_complaint': bool(d.get('customer_complaint')),
        'condition_found': _stroka(d, 'condition_found'), 'measurements': izm, 'is_subjective': subj,
        'qty_found': qty, 'qty_found_reason': _stroka(d, 'qty_found_reason', False) if qty is None else None,
        'uom': _stroka(d, 'uom'), 'findings': nahodki,
    }
    for k in ('part_number', 'production_wo', 'lot_number'):
        if zapis[k] and not zapis[k + '_verbatim']:
            zapis[k + '_verbatim'] = zapis[k]
            zametki.append('«%s_verbatim» не дано — записано как приведённое «%s»; если в источнике иначе — поправь '
                           'файл и выполни ncr new с --popravka.' % (k, zapis[k]))
    for k, slovo in (('part_revision', 'извещение (изменение) КД'), ('lot_number', 'партия'),
                     ('production_wo', 'заказ на производство'), ('operation', 'операция')):
        if not zapis[k]:
            zametki.append('Нет поля «%s» (%s): %s' % (k, slovo, {
                'lot_number': 'группировка по партии и отметка «вина поставщика» по партии не посчитаются, круг расширится.',
            }.get(k, 'работаю без него.')))
    p = put_akta(ref)
    sbrosheno = ''
    if os.path.isfile(p):
        if not popravka:
            raise o.vhod('акт %s уже заведён. Где он стоит — %s. Поправить находку — тот же файл ещё раз, как поправка: %s.' % (
                ref, o.kom('status', ref), o.kom('ncr new', '--popravka', argv[0])))
        star = o.chitat_json(p, 'акт')
        star.update(zapis)
        zapis = star
        sbrosheno = sbros(zapis, 'находка')
    else:
        zapis.update({'requirement_cited': None, 'requirement_not_locatable': None, 'searched': [],
                      'qty_suspect': None, 'qty_suspect_is_minimum': None, 'scope_basis': None,
                      'scope_reasoning': None, 'traceability_complete': None, 'scope_history': [],
                      'containment': [], 'recurrence': None, 'prior_ncrs_found': None, 'related_records': [],
                      'history_searched': False, 'escape_occurred': None, 'escape_possible': None,
                      'verify_shipment_action': None, 'escape_detected_at': None, 'notification_drafted': False,
                      'notification_deadline': None, 'escape_clock_unknown': None, 'affected_customers': [],
                      'approval_state': 'draft', 'approved_by': None, 'approved_at': None,
                      'chain': {'step': 2, 'paused_at_step': None, 'waiting_on': None, 'gates_passed': [],
                                'gate': None},
                      'done': {}, 'sources': []})
    zapis['done']['new'] = o.iso(o.seychas())
    sohranit(zapis)
    t = ['Акт %s заведён (шаг 1 цепочки «акт → 8D» — находка).' % ref]
    if prisvoen:
        t.append('Номер %s присвоен программой — следующий по реестру актов. Скажи человеку одной строкой: «Акту '
                 'присвоен номер %s. Если у ОТК свой номер — назовите его, заведу акт под ним». Назовёт — впиши его в '
                 'ncr_ref находки и выполни %s; акт %s тогда не нужен.' % (
                     ref, ref, o.kom('ncr new', argv[0]), ref))
    if sbrosheno:
        t.append(sbrosheno)
    t += ['- ' + z for z in nahodki + zametki]
    t.append('\nДальше — шаг 2: найди требование в КД (чертёж, ТУ, ГОСТ, договор) по ревизии, по которой деталь '
             'изготовлена. Допуск не придумывай: не нашёл — запиши, где искал. Образец: %s. Затем: %s.' % (
                 o.kom('example requirement'), o.kom('ncr requirement', ref, '-')))
    return 0, 'OK', o.rabota('\n'.join(t))


# ---------------------------------------------------------------- ncr requirement

def _tablica_dopuskov():
    """Таблица допусков ГОСТ 25346 — одна на набор, в модуле продаж (saleslib/tolerances.py); здесь — только чтение
    через соседнюю папку модуля. Нет модуля продаж — None: числа по обозначению не считаются."""
    put = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..', '..', 'sales',
                                        'код', 'tools'))
    if not os.path.isfile(os.path.join(put, 'saleslib', 'tolerances.py')):
        return None
    if put not in sys.path:
        sys.path.append(put)
    try:
        from saleslib import tolerances
    except ImportError:
        return None
    return tolerances


# границы числами: «20,000…20,021», «20,000-20,021», «±0,1», «+0,021»
EST_CHISLA = re.compile(r'\d[.,]\d+\s*(?:…|\.\.\.?|-|–|—)\s*\d|\d\s*(?:…|\.\.\.?)\s*\d|±|[+−-]\s*0[.,]\d')
OBOZNACHENIE = re.compile(r'(?:Ø|⌀|ф\s*)?(\d+(?:[.,]\d+)?)\s*([A-Za-z]{1,2})\s*(\d{1,2})(?![\d.,])')


def po_oboznacheniyu(znachenie):
    """«Ø20H7» без чисел → {oboznachenie, nominal, lower, upper | pochemu}; числа в значении есть или обозначения нет —
    None. Перевод обозначения в числа — чтение стандарта, а не вывод: основа так и называется."""
    if EST_CHISLA.search(znachenie):
        return None
    m = OBOZNACHENIE.search(znachenie)
    if not m:
        return None
    nom = float(m.group(1).replace(',', '.'))
    out = {'oboznachenie': m.group(0).strip(), 'nominal': nom, 'lower': None, 'upper': None}
    tab = _tablica_dopuskov()
    r = tab.fit(m.group(2) + m.group(3), nom) if tab else None
    if r:
        out['lower'], out['upper'] = round(nom + r[0], 4), round(nom + r[1], 4)
    else:
        out['pochemu'] = ('таблицы допусков в наборе нет' if not tab else
                          'поле «%s%s» вне таблицы программы (она знает H, h, JS, js квалитетов 5–17 до 500 мм)' % (
                              m.group(2), m.group(3)))
    return out


def requirement(argv):
    if len(argv) < 2:
        raise o.Otkaz(11, 'USAGE', o.ne_proshla('нужно: ncr requirement <акт> -.', 'Образец: %s.' %
                                                o.kom('example requirement')))
    akt = zagruzit(argv[0])
    d = o.chitat_vhod(argv[1], 'вход требования', o.kom('ncr requirement', argv[0], '-'))
    zametki = []
    if d.get('not_locatable') is True:
        iskal = d.get('searched')
        if not isinstance(iskal, list) or not [s for s in iskal if isinstance(s, str) and s.strip()]:
            raise o.vhod('требование не нашлось — тогда нужен список «searched»: где искал (документ, лист, '
                         'ревизия), чтобы следующий не повторял.')
        akt['requirement_cited'] = None
        akt['requirement_not_locatable'] = True
        akt['searched'] = [s.strip() for s in iskal if isinstance(s, str) and s.strip()]
        akt['requirement_revision_built_to'] = None
        izmenenie = 'требование'
        zametki.append('Требование не найдено — акт стоит. Это честный исход: требование не придумывается. '
                       'Изоляция и уведомление заказчика от этого не ждут — продолжай.')
    else:
        rc = {}
        for k in ('source', 'document', 'locator', 'characteristic', 'stated_value'):
            v = d.get(k)
            if o.pusto(v) or not isinstance(v, str):
                raise o.vhod('у требования нет поля «%s». Нужны все пять: source, document, locator (лист, вид, '
                             'пункт), characteristic, stated_value. Не нашёл — {"not_locatable": true, "searched": '
                             '[…]}.' % k)
            rc[k] = v.strip()
        ob = po_oboznacheniyu(rc['stated_value']) or (None if EST_CHISLA.search(rc['stated_value']) else
                                                      po_oboznacheniyu(rc['characteristic']))
        if ob:
            rc['stated_value_verbatim'] = rc['stated_value']
            if ob['lower'] is not None:
                rc['stated_value'] = '%s, %s…%s мм' % (ob['oboznachenie'], o.ch_tochno(ob['lower'], 3),
                                                       o.ch_tochno(ob['upper'], 3))
                rc['stated_value_basis'] = 'по обозначению поля допуска, ГОСТ 25346: числа посчитала программа'
                zametki.append('В документе — обозначение «%s» без чисел: границы %s…%s мм посчитаны по ГОСТ 25346 '
                               '(основа так и записана в акте). Скажи это человеку одной строкой.' % (
                                   ob['oboznachenie'], o.ch_tochno(ob['lower'], 3), o.ch_tochno(ob['upper'], 3)))
                for m in akt.get('measurements') or []:
                    if m.get('lower') is None and m.get('upper') is None:
                        m['lower'], m['upper'] = ob['lower'], ob['upper']
                        m['limits_basis'] = 'по обозначению %s, ГОСТ 25346' % ob['oboznachenie']
            else:
                rc['stated_value_basis'] = 'обозначение поля допуска; числа не посчитаны: %s' % ob['pochemu']
                zametki.append('Требование записано обозначением «%s»: числа не посчитаны (%s). Границы числами даст '
                               'технолог по ГОСТ 25347 — без них карта и группировка отказов не построятся.' % (
                                   ob['oboznachenie'], ob['pochemu']))
        else:
            rc['stated_value_basis'] = 'как в документе'
        akt['requirement_cited'] = rc
        akt['requirement_not_locatable'] = False
        akt['searched'] = []
        akt['requirement_revision_built_to'] = (d.get('revision_built_to') or '').strip() or None
        akt['revisions_in_circulation'] = [r for r in d.get('revisions_in_circulation') or [] if isinstance(r, str)]
        izmenenie = 'требование'
        if not akt['requirement_revision_built_to']:
            zametki.append('Не указано, по какому извещению деталь изготовлена (revision_built_to): требование '
                           'сверено с текущей ревизией — так и сказано в акте.')
        elif akt.get('part_revision') and tablica.norm(akt['part_revision']) != tablica.norm(
                akt['requirement_revision_built_to']):
            zametki.append('Ревизия находки «%s» и ревизия изготовления «%s» расходятся: две ревизии в обороте — '
                           'частая настоящая причина. Обе записаны в акт.' % (
                               akt['part_revision'], akt['requirement_revision_built_to']))
        izm = set(tablica.norm(m['characteristic']) for m in akt.get('measurements') or [])
        if izm and tablica.norm(rc['characteristic']) not in izm:
            zametki.append('Характеристика требования «%s» не совпадает с измеренной (%s) — проверь, то ли '
                           'требование.' % (rc['characteristic'], ', '.join(
                               m['characteristic'] for m in akt['measurements'])))
    sb = sbros(akt, izmenenie)
    akt['done']['requirement'] = o.iso(o.seychas())
    sohranit(akt)
    t = ['Требование записано в акт %s.' % akt['ncr_ref'] if akt['requirement_cited'] else
         'Записано: требование не найдено, искали: %s.' % '; '.join(akt['searched'])]
    if sb:
        t.append(sb)
    t += ['- ' + z for z in zametki]
    t.append('\nДальше: почему под подозрением именно эта совокупность деталей? Рассуждай от причины наружу: одна '
             'наладка — весь прогон; одна партия материала — вся партия по всем заказам; дрейф — окно по времени с '
             'доказанными краями; неполная прослеживаемость — круг шире и «не менее». Образец: %s. Затем: %s.' % (
                 o.kom('example scope'), o.kom('ncr scope', akt['ncr_ref'], '-')))
    return 0, 'OK', o.rabota('\n'.join(t))


# ---------------------------------------------------------------- ncr scope

def _vypusk(put, poyas):
    t = tablica.chitat(put)
    k = {x: t.kolonka(x) for x in ('zakaz', 'partiya', 'stanok', 'kolichestvo', 'ed', 'nachalo', 'vremya', 'konec')}
    if not k['kolichestvo']:
        raise o.vhod('в выгрузке выпуска «%s» нет столбца количества (количество, кол_во, выпуск). Столбцы: %s.' % (
            put, ', '.join(t.zagolovki)))
    stroki = []
    for i, s in enumerate(t.stroki, 2):
        q = t.chislo(s, k['kolichestvo'], i)
        if q is None:
            continue
        vr = None
        kol_vr = k['nachalo'] or k['vremya']
        if kol_vr and s.get(kol_vr):
            vr = tablica.vremya_yacheyki(s.get(kol_vr), poyas)
        konec = None
        if k['nachalo'] and k['konec'] and s.get(k['konec']):
            konec = tablica.vremya_yacheyki(s.get(k['konec']), poyas)
        stroki.append({'zakaz': s.get(k['zakaz'], '') if k['zakaz'] else '',
                       'partiya': s.get(k['partiya'], '') if k['partiya'] else '',
                       'stanok': s.get(k['stanok'], '') if k['stanok'] else '', 'qty': q,
                       'ed': (s.get(k['ed'], '') if k['ed'] else '').strip(), 'vremya': vr, 'konec': konec,
                       'istochnik': '%s, строка %d' % (put, i), 'nomer': i,
                       'yacheyki': tuple((z, (s.get(z) or '').strip()) for z in t.zagolovki)})
    return t, stroki


def _summa(stroki, uom, chto, storno_v_kruge=None):
    """Сумма выпуска по выбранным строкам. Возвращает словарь: qty, ist (источники), zametki (модели), ne_menee
    (круг — нижняя граница), vopros (человеку) и prichina (в рассуждение акта).

    Строка, совпадающая с другой целиком (со временем), — задвоение выгрузки: считается один раз и называется
    (проверка Кими 06.12: дубль 300 шт давал 780 вместо 480). Строка с минусом — сторно: молча не вычитается
    и не отбрасывается; пока человек не сказал, относится ли оно к этому кругу (storno_in_scope), круг — «не
    менее» суммы за вычетом сторно — это верно при любом ответе."""
    if not stroki:
        raise o.vhod('в выгрузке выпуска нет строк для %s — проверь значение и выгрузку. Ноль не ставлю: пусто — не '
                     'ноль.' % chto)
    ed = set(tablica.norm(s['ed']) for s in stroki if s['ed'])
    if len(ed) > 1:
        raise o.vhod('в строках для %s разные единицы (%s) — не суммирую: сумма по разным единицам не итог.' % (
            chto, ', '.join(sorted(ed))))
    if ed and tablica.norm(uom) not in ed:
        raise o.vhod('единица акта «%s», в выпуске «%s» — не пересчитываю без коэффициента из справочника 1С.' % (
            uom, ', '.join(ed)))
    klyuchi, celye, dubli, vzyato = {}, {}, [], []
    storno = [s for s in stroki if s['qty'] < 0]
    for s in stroki:
        if s['qty'] < 0:
            continue
        if s['yacheyki'] in celye:
            pervaya = celye[s['yacheyki']]
            if s['vremya'] is None:
                raise o.vhod('дубль: строки %d и %d выгрузки выпуска совпадают целиком (заказ %s, партия %s, %s), '
                             'а времени в них нет — одна запись выгружена дважды или это два выпуска, не различить. '
                             'Это находка, а не опечатка: спроси человека.' % (
                                 pervaya['nomer'], s['nomer'], s['zakaz'] or '—', s['partiya'] or '—', o.ch(s['qty'])))
            dubli.append((pervaya, s))
            continue
        celye[s['yacheyki']] = s
        kl = (tablica.norm(s['zakaz']), tablica.norm(s['partiya']), s['vremya'])
        if kl in klyuchi and klyuchi[kl]['qty'] != s['qty']:
            raise o.vhod('дубль: заказ %s, партия %s дважды с разным количеством (%s — %s; %s — %s). Это находка, '
                         'а не опечатка: спроси, какая строка верна.' % (
                             s['zakaz'], s['partiya'], klyuchi[kl]['istochnik'], o.ch(klyuchi[kl]['qty']),
                             s['istochnik'], o.ch(s['qty'])))
        klyuchi[kl] = s
        vzyato.append(s)
    plyus = sum(s['qty'] for s in vzyato)
    minus = sum(s['qty'] for s in storno)
    r = {'zametki': [], 'prichina': [], 'ne_menee': False, 'vopros': None}
    if dubli:
        spisok = ', '.join('строка %d = строка %d' % (b['nomer'], a['nomer']) for a, b in dubli)
        r['zametki'].append('Задвоение выгрузки выпуска: %s — строки совпадают целиком, каждая посчитана один раз.'
                            % spisok)
        r['prichina'].append('в выгрузке выпуска строки-двойники посчитаны один раз (%s)' % spisok)
    if storno:
        opis = '; '.join('строка %d: заказ %s, партия %s, %s' % (s['nomer'], s['zakaz'] or '—', s['partiya'] or '—',
                                                               o.ch(s['qty'])) for s in storno)
        if storno_v_kruge is True:
            r['zametki'].append('Сторно вычтено со слов человека (относится к этому кругу): %s.' % opis)
            r['prichina'].append('сторно в выгрузке выпуска вычтено со слов человека: %s' % opis)
        elif storno_v_kruge is False:
            minus = 0
            r['zametki'].append('Сторно не вычтено со слов человека (к этому кругу не относится): %s.' % opis)
            r['prichina'].append('сторно в выгрузке выпуска к кругу не относится, со слов человека: %s' % opis)
        else:
            r['ne_menee'] = True
            r['zametki'].append('Сторно в выгрузке выпуска: %s. Вычтено, круг — не менее %s: без сторно было бы %s, '
                                'относится ли сторно к этим деталям, решает человек.' % (
                                    opis, o.ch(plyus + minus), o.ch(plyus)))
            r['prichina'].append('в выгрузке выпуска сторно (%s): относится ли оно к кругу, не сказано — круг не '
                                 'менее суммы за вычетом сторно' % opis)
            r['vopros'] = ('В выгрузке выпуска есть строки со знаком минус (сторно): %s. Без них под подозрением %s '
                           '%s, с ними — %s. Сторно относится к деталям этого круга — их на самом деле меньше — или '
                           'к ним не относится? Пока вы не сказали, в акте стоит «не менее %s».' % (
                               '; '.join('заказ %s, партия %s, %s %s' % (s['zakaz'] or '—', s['partiya'] or '—',
                                                                       o.ch(s['qty']), uom) for s in storno),
                               o.ch(plyus), uom, o.ch(plyus + minus), o.ch(plyus + minus)))
    qty = plyus + minus
    if qty <= 0:
        raise o.vhod('по выгрузке выпуска для %s выходит %s: строки со знаком минус не меньше выпуска. Это находка — '
                     'спроси человека, какие строки верны.' % (chto, o.ch(qty)))
    r['qty'] = qty
    r['ist'] = [s['istochnik'] for s in vzyato + ([] if storno_v_kruge is False else storno)]
    return r


def scope(argv):
    if len(argv) < 2:
        raise o.Otkaz(11, 'USAGE', o.ne_proshla('нужно: ncr scope <акт> -.', 'Образец: %s.' %
                                                o.kom('example scope')))
    akt = zagruzit(argv[0])
    d = o.chitat_vhod(argv[1], 'вход круга', o.kom('ncr scope', argv[0], '-'))
    osnova = d.get('basis')
    if osnova not in OSNOVY:
        raise o.vhod('basis — одно из: %s.' % ', '.join(OSNOVY))
    rassuzhdenie = (d.get('reasoning') or '').strip()
    if len(rassuzhdenie) < 20:
        raise o.vhod('нет рассуждения (reasoning): почему под подозрением этот круг, а не уже. Одно число без '
                     'рассуждения не принимается.')
    proslezh = d.get('traceability_complete', True)
    if not isinstance(proslezh, bool):
        raise o.vhod('traceability_complete — true или false.')
    poyas = tablica.poyas_iz_stroki(d.get('vypusk_zone'))
    storno = d.get('storno_in_scope')
    if storno not in (None, True, False):
        raise o.vhod('storno_in_scope — true (сторно относится к деталям круга), false (не относится) или null '
                     '(человек не сказал).')
    ist, qty, vs = [], None, None
    vyp = d.get('vypusk')
    stroki = None
    if vyp:
        t, stroki = _vypusk(vyp, poyas)
        akt['sources'] = [s for s in akt.get('sources', []) if s.get('what') != 'выпуск'] + [
            {'what': 'выпуск', 'file': vyp, 'mtime': datetime.datetime.fromtimestamp(
                os.path.getmtime(vyp)).astimezone().isoformat(timespec='minutes')}]
    zametki = []
    if osnova == 'single_part':
        if akt.get('qty_found') is None:
            raise o.vhod('основа single_part — круг равен найденному, а количество найденного не записано '
                         '(qty_found = null). Выбери основу по причине.')
        qty, ist = akt['qty_found'], ['акт: найдено']
    elif stroki is not None and osnova in ('lot', 'production_run', 'production_window',
                                           'widened_incomplete_traceability'):
        if osnova == 'lot':
            if not akt.get('lot_number'):
                raise o.vhod('в акте нет партии — основа lot невозможна. Прослеживаемость неполная: '
                             'widened_incomplete_traceability, круг шире и «не менее».')
            vyb = [s for s in stroki if tablica.norm(s['partiya']) == tablica.norm(akt['lot_number'])]
            vs = _summa(vyb, akt['uom'], 'партии %s' % akt['lot_number'], storno)
            qty, ist = vs['qty'], vs['ist']
            zakazy = sorted(set(s['zakaz'] for s in vyb if s['zakaz']))
            zametki.append('Партия %s по выпуску: %s шт в заказах %s.' % (akt['lot_number'], o.ch(qty),
                                                                         ', '.join(zakazy) or '—'))
        elif osnova == 'production_run':
            if not akt.get('production_wo'):
                raise o.vhod('в акте нет заказа — основа production_run невозможна.')
            vyb = [s for s in stroki if tablica.norm(s['zakaz']) == tablica.norm(akt['production_wo'])]
            vs = _summa(vyb, akt['uom'], 'заказа %s' % akt['production_wo'], storno)
            qty, ist = vs['qty'], vs['ist']
        elif osnova == 'production_window':
            ot = o.vremya(d.get('window_from'), 'window_from')
            do = o.vremya(d.get('window_to'), 'window_to')
            for k in ('edge_evidence_from', 'edge_evidence_to'):
                if o.pusto(d.get(k)):
                    raise o.vhod('у окна нет доказательства края «%s»: край ставится по данным, а не по '
                                 'удобству.' % k)
            stanok = d.get('machine') or akt.get('machine')
            if not stanok:
                raise o.vhod('для окна по времени нужен станок (machine).')
            if any(s['vremya'] is None or s['vremya'].tzinfo is None or (s.get('konec') and s['konec'].tzinfo is None)
                   for s in stroki if tablica.norm(s['stanok']) == tablica.norm(stanok)):
                raise o.vhod('в выпуске у станка %s есть строки без времени или время без пояса — задай '
                             'vypusk_zone (пояс выгрузки), спросив человека.' % stanok)
            # выпуск с началом и концом попадает в окно, если пересекается с ним: заказ, начатый до края и идущий
            # внутри окна, берётся целиком — детали одного выпуска по времени не разделить
            vyb, celikom = [], []
            for s in stroki:
                if tablica.norm(s['stanok']) != tablica.norm(stanok):
                    continue
                konec = s.get('konec') or s['vremya']
                if s['vremya'] <= do and konec >= ot:
                    vyb.append(s)
                    if not ot <= s['vremya'] <= do:
                        celikom.append('%s (начат %s)' % (s['zakaz'] or s['istochnik'], o.kratko(s['vremya'])))
            vs = _summa(vyb, akt['uom'], 'станка %s в окне' % stanok, storno)
            qty, ist = vs['qty'], vs['ist']
            if celikom:
                zametki.append('Выпуск начат до окна и шёл внутри него — взят целиком: %s.' % ', '.join(celikom))
            akt['scope_window'] = {'from': o.iso(ot), 'to': o.iso(do), 'machine': stanok,
                                   'edge_evidence_from': d['edge_evidence_from'],
                                   'edge_evidence_to': d['edge_evidence_to']}
        else:
            zak = [z for z in d.get('candidate_orders') or [] if isinstance(z, str) and z.strip()]
            if not zak:
                raise o.vhod('для неполной прослеживаемости нужен список заказов-кандидатов (candidate_orders).')
            n = set(tablica.norm(z) for z in zak)
            vyb = [s for s in stroki if tablica.norm(s['zakaz']) in n]
            vs = _summa(vyb, akt['uom'], 'заказов %s' % ', '.join(zak), storno)
            qty, ist = vs['qty'], vs['ist']
            netu = [z for z in zak if tablica.norm(z) not in set(tablica.norm(s['zakaz']) for s in vyb)]
            if netu:
                zametki.append('Заказов %s в выпуске нет — их количество не вошло, круг — не менее.' % ', '.join(netu))
    else:
        if osnova == 'widened_incomplete_traceability' or d.get('qty') is None:
            raise o.vhod('нужна выгрузка выпуска («vypusk»: путь к CSV или XLSX) — количество считает код. Если '
                         'выгрузки нет, а количество заказа взято из документа, дай «qty» и «source_ref».')
        if o.pusto(d.get('source_ref')):
            raise o.vhod('количество без выгрузки — только с источником (source_ref): документ и место.')
        qty, ist = _chislo(d.get('qty'), 'qty'), [d['source_ref'].strip()]
    minimum = osnova == 'widened_incomplete_traceability' or not proslezh or bool(vs and vs['ne_menee'])
    if vs:
        zametki += vs['zametki']
    if osnova == 'widened_incomplete_traceability':
        proslezh = False
    if not proslezh and o.pusto(d.get('traceability_reason')) and osnova != 'widened_incomplete_traceability':
        raise o.vhod('прослеживаемость неполная — скажи почему (traceability_reason).')
    if akt.get('qty_found') is not None and qty < akt['qty_found']:
        raise o.vhod('под подозрением %s меньше найденного %s — так не бывает. Расширь круг.' % (
            o.ch(qty), o.ch(akt['qty_found'])))
    prezhnie = [h['qty'] for h in akt.get('scope_history') or []]
    if prezhnie and qty < max(prezhnie):
        raise o.vhod('круг был %s, теперь %s — круг не сужается. Годные после сортировки — это решение по '
                     'несоответствию: поле «sorted_good» в этом же файле, а qty_suspect остаётся.' % (
                         o.ch(max(prezhnie)), o.ch(qty)))
    izmenilos = (akt.get('qty_suspect') != qty or akt.get('scope_basis') != osnova
                 or akt.get('qty_suspect_is_minimum') != minimum)
    akt.update({'qty_suspect': qty, 'qty_suspect_is_minimum': minimum, 'scope_basis': osnova,
                'scope_reasoning': rassuzhdenie + (('; прослеживаемость: ' + d['traceability_reason'].strip())
                                                  if d.get('traceability_reason') else '') +
                ''.join('; ' + p for p in (vs['prichina'] if vs else [])),
                'traceability_complete': proslezh, 'scope_sources': ist,
                'sorted_good': _chislo(d.get('sorted_good'), 'sorted_good', True)})
    akt['scope_history'].append({'qty': qty, 'basis': osnova, 'at': o.iso(o.seychas())})
    sb = sbros(akt, 'круг подозрительных') if izmenilos else ''
    akt['done']['scope'] = o.iso(o.seychas())
    sohranit(akt)
    t = ['Под подозрением: %s%s %s (основа %s).' % ('не менее ' if minimum else '', o.ch(qty), akt['uom'], osnova)]
    if sb:
        t.append(sb)
    t += ['- ' + z for z in zametki]
    if minimum:
        t.append('- Это нижняя граница: везде, где число печатается, — «не менее %s».' % o.ch(qty))
    t.append('\nДальше: где эти детали физически — все пять мест: установлено у заказчика, у заказчика, в пути, НЗП '
             'у станка, склад готовой продукции. Место, которое никто не проверял, — checked: false, это не ноль. '
             'Ответственных не ставь (owner: null). Образец: %s. Затем: %s.' % (
                 o.kom('example locate'), o.kom('ncr locate', akt['ncr_ref'], '-')))
    if vs and vs['vopros']:
        # вопрос о сторно — человеку; его ответ модель вносит полем файла круга и повторяет scope
        return 0, 'OK', o.skazhi(vs['vopros'], o.rabota('\n'.join(t)) + (
            'Когда человек ответит про сторно — его ответ полем storno_in_scope в файле круга: true — сторно '
            'относится к деталям круга, false — не относится; затем снова %s. Не знает — оставь null: круг так и '
            'останется «не менее».\n' % o.kom('ncr scope', akt['ncr_ref'], argv[1])))
    return 0, 'OK', o.rabota('\n'.join(t))


# ---------------------------------------------------------------- ncr locate

def locate(argv):
    if len(argv) < 2:
        raise o.Otkaz(11, 'USAGE', o.ne_proshla('нужно: ncr locate <акт> -.', 'Образец: %s.' %
                                                o.kom('example locate')))
    akt = zagruzit(argv[0])
    if akt.get('qty_suspect') is None:
        raise o.vhod('сначала круг подозрительных: %s.' % o.kom('ncr scope', akt['ncr_ref'], '-'))
    d = o.chitat_vhod(argv[1], 'вход мест', o.kom('ncr locate', argv[0], '-'))
    spisok = d.get('containment')
    if not isinstance(spisok, list) or not spisok:
        raise o.vhod('нужен список «containment» — по месту на строку.')
    out = []
    for i, m in enumerate(spisok, 1):
        if not isinstance(m, dict):
            raise o.vhod('место %d — не объект.' % i)
        mesto = m.get('location')
        if mesto not in MESTA:
            raise o.vhod('место %d: location — одно из %s.' % (i, ', '.join(MESTA)))
        if not isinstance(m.get('checked'), bool):
            raise o.vhod('место %d (%s): checked — true или false. Не проверяли — false, это не ноль.' % (i, mesto))
        if m.get('owner') not in (None, ''):
            raise o.vhod('место %d (%s): owner заполнен «%s». Ответственного назначает человек, который знает, кто '
                         'на смене, — оставь null.' % (i, mesto, m['owner']))
        q = _chislo(m.get('qty'), 'qty', not m['checked'])
        if m['checked'] and q is None:
            raise o.vhod('место %d (%s): проверено, а количества нет.' % (i, mesto))
        if m.get('urgency') not in SROCHNOST:
            raise o.vhod('место %d (%s): urgency — одно из %s.' % (i, mesto, ', '.join(SROCHNOST)))
        zak = (m.get('customer') or '').strip() or None
        if mesto in ('installed_at_customer', 'at_customer') and not zak:
            raise o.vhod('место %d (%s): у места заказчика нужен заказчик (customer) — одно место на заказчика.'
                         % (i, mesto))
        for k in ('action', 'source_ref', 'uom'):
            if o.pusto(m.get(k)):
                raise o.vhod('место %d (%s): нет поля «%s».' % (i, mesto, k))
        if tablica.norm(m['uom']) != tablica.norm(akt['uom']):
            raise o.vhod('место %d: единица «%s», в акте «%s» — не пересчитываю.' % (i, m['uom'], akt['uom']))
        out.append({'location': mesto, 'qty': q if m['checked'] else (q if q else None), 'uom': m['uom'],
                    'checked': m['checked'], 'action': m['action'].strip(), 'urgency': m['urgency'],
                    'owner': None, 'customer': zak, 'source_ref': m['source_ref'].strip()})
    netu = [reestr.MESTA[x] for x in MESTA if x not in set(m['location'] for m in out)]
    if netu:
        raise o.vhod('не все пять мест: нет %s. Пропущенное место читается как «там ничего», а не «не '
                     'проверено» — добавь его, хотя бы с checked: false.' % ', '.join(netu))
    proverennye = sum(m['qty'] for m in out if m['checked'] and m['qty'])
    if proverennye > akt['qty_suspect']:
        raise o.vhod('по местам проверено %s, а под подозрением %s — круг узок. Расширь его (ncr scope), круг '
                     'только растёт.' % (o.ch(proverennye), o.ch(akt['qty_suspect'])))
    out.sort(key=lambda m: (SROCHNOST.index(m['urgency']), MESTA.index(m['location'])))
    sb = sbros(akt, 'места') if akt.get('containment') and akt['containment'] != out else ''
    akt['containment'] = out
    akt['done']['locate'] = o.iso(o.seychas())
    sohranit(akt)
    t = ['Места записаны: %s.' % reestr.svodka_izolyacii(akt)]
    if sb:
        t.append(sb)
    ostatok = akt['qty_suspect'] - proverennye
    if ostatok > 0:
        t.append('- Найдено по проверенным местам %s из %s: где остальные %s — не проверено.' % (
            o.ch(proverennye), o.ch(akt['qty_suspect']), o.ch(ostatok)))
    t.append('\nДальше — поиск повтора (шаг 3, при записи акта, а не по просьбе). Нужна выгрузка прежних актов и 8D '
             '(CSV или XLSX); нет её — слово «нет»: %s.' % o.kom('ncr history', akt['ncr_ref'], '<файл|нет>'))
    return 0, 'OK', o.rabota('\n'.join(t))


# ---------------------------------------------------------------- ncr history

def s_8d(a):
    """Прежний акт набора вместе с его 8D: 8D живёт в своей записи, а не в акте (проверка Fable 05.12 — повтор после
    8D читался как «история не найдена»). Закрыт 8D — когда акт закрыт в реестре набора."""
    p = os.path.join(o.papka('8d'), o.imya_fayla(a['ncr_ref']) + '.json')
    if not os.path.isfile(p):
        return a
    try:
        c = o.chitat_json(p, 'запись 8D')
    except o.Otkaz:
        return a
    if not (c.get('done') or {}).get('8d'):
        return a
    stroka = reestr.prochitat(reestr.klyuch(a)) or {}
    return dict(a, capa_ref=c.get('capa_ref') or '8D-' + a['ncr_ref'],
                capa_closed_at=(stroka.get('closed_at') or '')[:10] or None)


def history(argv):
    if len(argv) < 2:
        raise o.Otkaz(11, 'USAGE', o.ne_proshla('нужно: ncr history <акт> <файл прежних актов|нет>.',
                                                'Нет выгрузки — так и напиши: нет.'))
    akt = zagruzit(argv[0])
    biblio, est = [], False
    if argv[1].strip().lower() not in ('нет', '-', 'no'):
        t = tablica.chitat(argv[1])
        stroki, pochemu = recurrence.iz_tablicy(t)
        if stroki is None:
            raise o.vhod(pochemu + '.')
        biblio += stroki
        est = True
        akt['sources'] = [s for s in akt.get('sources', []) if s.get('what') != 'прежние акты'] + [
            {'what': 'прежние акты', 'file': argv[1], 'mtime': datetime.datetime.fromtimestamp(
                os.path.getmtime(argv[1])).astimezone().isoformat(timespec='minutes')}]
    svoi = [s_8d(a) for a in vse_akty() if a['ncr_ref'] != akt['ncr_ref']]
    if svoi:
        biblio += recurrence.iz_aktov(svoi)
        est = True
    r = recurrence.iskat(akt, biblio, est)
    izm = akt.get('recurrence') not in (None, r['recurrence'])
    akt.update(r)
    akt['history_searched'] = True
    akt['done']['history'] = o.iso(o.seychas())
    sb = sbros(akt, 'повтор') if izm else ''
    sohranit(akt)
    t = ['Поиск повтора: %s.' % recurrence.SLOVA[r['recurrence']], 'Искали: %s.' % r['history_query']]
    if r['recurrence'] == 'no_searchable_history' and r['prior_ncrs_found']:
        t.append('Прежних актов: %d; записей 8D по ним нет — удержалась ли мера, судить нечем.' % r['prior_ncrs_found'])
    for z in r['related_records']:
        t.append('- %s от %s: %s; 8D %s%s.' % (z['ref'], z['date'] or '—', z['what_matched'], z['capa_ref'] or 'нет',
                                               ', закрыт ' + z['capa_closed_at'] if z.get('capa_closed_at') else ''))
    for z in r['unreliable_records']:
        t.append('- %s — ненадёжно, не считается: %s.' % (z['ref'], z['unreliable_reason']))
    if sb:
        t.append(sb)
    t.append('\nДальше — выход к заказчику: условия уведомления из договора каждого заказчика (дословная цитата и '
             'окно), заказы на эти детали со сроком и состоянием отгрузки. Окна в договоре нет — так и запиши, срок '
             'не придумывай. Образец: %s. Затем: %s.' % (o.kom('example escape'),
                                                          o.kom('ncr escape', akt['ncr_ref'], '-')))
    return 0, 'OK', o.rabota('\n'.join(t))


# ---------------------------------------------------------------- ncr escape

def _norm_teksta(s):
    return re.sub(r'\s+', ' ', (s or '').replace('ё', 'е').replace('Ё', 'Е')).strip().lower()


def okno_dogovora(z):
    """Окно уведомления из договора: цитата дословно в документе, число окна — в цитате."""
    zak = (z.get('customer') or '').strip()
    if not zak:
        raise o.vhod('у условия договора нет заказчика (customer).')
    for k in ('document', 'locator', 'quote'):
        if o.pusto(z.get(k)):
            raise o.vhod('у условия договора «%s» нет поля «%s».' % (zak, k))
    doc = z['document']
    if not os.path.isfile(doc):
        raise o.vhod('документа договора «%s» нет — цитату не с чем сверить. Путь — от рабочей папки.' % doc)
    with open(doc, 'rb') as f:
        tekst = tablica._dekodirovat(f.read())
    if _norm_teksta(z['quote']) not in _norm_teksta(tekst):
        raise o.vhod('цитаты «%s» в «%s» нет дословно. Скопируй фразу из документа как есть.' % (z['quote'], doc))
    chasov = z.get('window_hours')
    dney = z.get('window_days')
    if 'рабоч' in z['quote'].lower():
        return {'customer': zak, 'document': doc, 'locator': z['locator'], 'quote': z['quote'], 'window_hours': None,
                'note': 'окно в рабочих днях: календарь предприятия не задан — срок не считаю'}
    if chasov is None and dney is None:
        raise o.vhod('у условия «%s» нет окна (window_hours или window_days). Нет окна в договоре — запиши заказчика '
                     'в «contracts_not_found» с тем, где искал.' % zak)
    chislo = o.chislo(chasov if chasov is not None else dney)
    if chislo is None or chislo <= 0:
        raise o.vhod('окно «%s» — не положительное число.' % (chasov if chasov is not None else dney))
    if not re.search(r'(?<!\d)%s(?!\d)' % re.escape(o.ch(chislo)), z['quote']):
        raise o.vhod('в цитате нет числа %s — окно берётся только из текста договора.' % o.ch(chislo))
    return {'customer': zak, 'document': doc, 'locator': z['locator'], 'quote': z['quote'],
            'window_hours': chislo if chasov is not None else chislo * 24}


def escape(argv):
    if len(argv) < 2:
        raise o.Otkaz(11, 'USAGE', o.ne_proshla('нужно: ncr escape <акт> -.', 'Образец: %s.' %
                                                o.kom('example escape')))
    akt = zagruzit(argv[0])
    if not akt.get('done', {}).get('locate'):
        raise o.vhod('сначала пять мест: %s.' % o.kom('ncr locate', akt['ncr_ref'], '-'))
    d = o.chitat_vhod(argv[1], 'вход выхода к заказчику', o.kom('ncr escape', argv[0], '-'))
    okna = {}
    for z in d.get('contracts') or []:
        w = okno_dogovora(z)
        okna[w['customer']] = w
    ne_nashli = {}
    for z in d.get('contracts_not_found') or []:
        zak = (z.get('customer') or '').strip()
        if zak:
            ne_nashli[zak] = [s for s in z.get('searched') or [] if isinstance(s, str)]
    mesta = akt['containment']
    zakazchiki = []
    for m in mesta:
        if m['location'] in MESTA_ZAKAZCHIKA and m.get('customer') and m['customer'] not in zakazchiki:
            zakazchiki.append(m['customer'])
    vyshlo = sorted(set(m['customer'] for m in mesta if m['location'] in ('at_customer', 'installed_at_customer')
                        and m['checked'] and (m['qty'] or 0) > 0))
    neprov = sorted(set(m['customer'] for m in mesta if m['location'] in ('at_customer', 'installed_at_customer')
                        and not m['checked'] and m['customer'] not in vyshlo))
    zakazy = d.get('orders')
    if neprov and not isinstance(zakazy, list):
        raise o.vhod('места заказчика %s не проверены — нужен список «orders» (заказы на эти детали: заказчик, срок, '
                     'состояние отгрузки, источник), пусть пустой: по нему решается, правдоподобен ли выход.' %
                     ', '.join(neprov))
    segodnya = o.seychas().date()
    pravdop = []
    for z in zakazy or []:
        zak = (z.get('customer') or '').strip()
        srok = o.data(z.get('promised'), 'promised', True)
        if zak in neprov and srok and srok <= segodnya and OTGRUZHEN.search(z.get('status') or ''):
            pravdop.append(zak)
    # непроверенное место заказчика с названным количеством (человек: «у заказчика 120 шт по УПД») — тоже выход
    # возможен: «не проверено» не значит «не дошли» (экзамен 6.1 07.12: пустой список заказов давал «уведомление не
    # нужно» при 120 шт у заказчика)
    pravdop += [m['customer'] for m in mesta if m['location'] in MESTA_ZAKAZCHIKA and not m['checked']
                and m.get('customer') and m['customer'] not in vyshlo and (m['qty'] or 0) > 0]
    vozm = sorted(set(pravdop))
    proverka = (d.get('verify_shipment_action') or '').strip()
    if vozm and not proverka:
        raise o.vhod('выход к %s возможен (заказы со сроком до сегодня, отгрузка), а места не проверены — нужна '
                     'проверка, которая решит вопрос (verify_shipment_action): что и где сверить.' % ', '.join(vozm))
    for zak in vyshlo + vozm:
        if zak not in okna and zak not in ne_nashli:
            raise o.vhod('для заказчика «%s» нет ни условия уведомления (contracts), ни записи, что его нет '
                         '(contracts_not_found с тем, где искал). Срок не придумывается.' % zak)
    najdeno = datetime.datetime.fromisoformat(akt['found_at'])
    sroki, neizv = {}, []
    for zak in vyshlo + vozm:
        w = okna.get(zak)
        if w and w.get('window_hours'):
            sroki[zak] = najdeno + datetime.timedelta(hours=w['window_hours'])
        else:
            neizv.append(zak)
    stal = bool(vyshlo)
    if stal and not akt.get('escape_detected_at'):
        akt['escape_detected_at'] = o.iso(o.seychas_v(akt))
    akt.update({'escape_occurred': stal, 'escape_possible': bool(vozm) and not stal,
                'verify_shipment_action': proverka or None, 'affected_customers': vyshlo,
                'possible_customers': vozm, 'contract_windows': list(okna.values()),
                'contracts_not_found': [{'customer': k, 'searched': v} for k, v in ne_nashli.items()],
                'customer_deadlines': {k: o.iso(v) for k, v in sroki.items()},
                'notification_deadline': o.iso(min(sroki.values())) if sroki else None,
                'escape_clock_unknown': bool(neizv), 'notification_drafted': bool(vyshlo or vozm),
                'orders': zakazy or [], 'all_customers': zakazchiki})
    akt['done']['escape'] = o.iso(o.seychas())
    sohranit(akt)
    t = []
    for zak in vyshlo:
        proshlo = srok_proshyol(akt, sroki.get(zak))
        t.append('Детали у заказчика «%s» — выход состоялся. Срок уведомления: %s%s.' % (
            zak, o.kratko(sroki[zak]) if zak in sroki else 'окно неизвестно — в договоре не нашлось',
            ' — уже прошёл, %s назад: скажи это человеку первым' % proshlo if proshlo else ''))
    for zak in vozm:
        t.append('Выход к «%s» возможен: места заказчика не проверены, а отгрузка правдоподобна. Уведомление — '
                 'условное, уйдёт только если проверка найдёт отгрузку: %s. Срок: %s.' % (
                     zak, proverka, o.kratko(sroki[zak]) if zak in sroki else 'окно неизвестно'))
    if not (vyshlo or vozm):
        t.append('До заказчика детали не дошли по проверенным данным; уведомление не нужно.')
    if neizv:
        t.append('Окна уведомления нет для: %s. Спроси человека, где записаны условия с этим заказчиком; срок не '
                 'назначай.' % ', '.join(neizv))
    t.append('\nДальше — записать акт: %s.' % o.kom('ncr write', akt['ncr_ref']))
    return 0, 'OK', o.rabota('\n'.join(t))


# ---------------------------------------------------------------- документы акта

def kolichestvo_v_meste(m):
    if not m['checked']:
        return 'не проверено'
    return '%s (проверено)' % o.ch(m['qty'] or 0)


def kolvo(akt, q=None):
    q = akt['qty_suspect'] if q is None else q
    return ('не менее %s' if akt.get('qty_suspect_is_minimum') else '%s') % o.ch(q)


def svezhest(akt):
    if not akt.get('sources'):
        return 'Свежесть: выгрузки программой не читались — числа акта взяты из записей находки и мест.'
    return 'Свежесть: ' + '; '.join('%s — файл %s, изменён %s' % (s['what'], s['file'], s['mtime'][:16].replace('T', ' '))
                                    for s in akt['sources']) + '.'


def dokument_akta(akt):
    rc = akt.get('requirement_cited')
    sost = {'blocked': 'СТОИТ: требование не найдено', 'awaiting_approval': 'черновик, ждёт подтверждения (точка 1)',
            'open': 'подтверждён: %s, %s' % (akt.get('approved_by'), o.kratko(akt.get('approved_at')))}
    t = [svezhest(akt), '', '# Акт о несоответствии %s' % akt['ncr_ref'], '',
         'Состояние: %s.' % sost[reestr.status_akta(akt)], '']
    srok = []
    for zak, s in sorted((akt.get('customer_deadlines') or {}).items()):
        proshlo = srok_proshyol(akt, s)
        srok.append('Срок уведомления «%s»: %s%s.' % (
            zak, o.kratko(s), ' — срок уже прошёл, %s назад, на момент записи акта' % proshlo if proshlo else ''))
    for zak in akt.get('affected_customers', []) + akt.get('possible_customers', []):
        if zak not in (akt.get('customer_deadlines') or {}):
            srok.append('Срок уведомления «%s»: окно неизвестно — в договоре не нашлось.' % zak)
    if srok:
        t += srok + ['']
    t += ['## Что нашли', '',
          '| Поле | Значение |', '|---|---|',
          '| Площадка | %s |' % akt['site'],
          '| Деталь | %s (в источнике: %s), %s |' % (akt['part_number'], akt.get('part_number_verbatim'),
                                                    redakciya_chertezha(akt.get('part_revision'))),
          '| Заказ на производство | %s |' % (akt.get('production_wo') or 'не указан'),
          '| Партия | %s |' % (akt.get('lot_number') or 'не указана'),
          '| Операция | %s |' % (akt.get('operation') or 'не указана'),
          '| Кто нашёл, когда | %s, %s |' % (akt['found_by'], o.kratko(akt['found_at'])),
          '| Что нашли | %s |' % akt['condition_found'],
          '| Найдено | %s |' % (('%s %s' % (o.ch(akt['qty_found']), akt['uom'])) if akt.get('qty_found') is not None
                                else 'счёта нет: ' + (akt.get('qty_found_reason') or '')),
          '| Находка на глаз | %s |' % ('да, без чисел' if akt['is_subjective'] else 'нет'), '']
    if akt.get('measurements'):
        t += ['| Характеристика | Измерено | Допуск | Прибор | Поверка до | Источник |', '|---|---|---|---|---|---|']
        for m in akt['measurements']:
            t.append('| %s | %s %s | %s (%s…%s) | %s | %s | %s |' % (
                m['characteristic'], o.ch(m['measured']), m['uom'], m.get('tolerance') or '—', o.ch(m.get('lower')),
                o.ch(m.get('upper')), m['gage'], m.get('gage_valid_until') or 'не указано', m['source_ref']))
        t.append('')
    t += ['## Требование', '']
    if rc:
        t.append('%s: %s, %s — %s.' % (rc['source'], rc['document'], rc['locator'], trebovanie_slovami(rc)))
        if 'обозначени' in (rc.get('stated_value_basis') or ''):
            t.append('Основа значения: %s; в документе — «%s».' % (rc['stated_value_basis'],
                                                                   rc.get('stated_value_verbatim')))
        t.append('Изготовлено по: %s.' % (akt.get('requirement_revision_built_to') or 'не указано — сверено с текущей '
                                          'ревизией'))
        if akt.get('revisions_in_circulation'):
            t.append('В обороте: %s.' % ', '.join(akt['revisions_in_circulation']))
    else:
        t.append('Требование не найдено. Искали: %s. Акт стоит, пока требование не найдено.' % '; '.join(
            akt.get('searched') or []))
    t += ['', '## Сколько под подозрением', '',
          '%s %s — основа %s. %s' % (o.zaglavnaya(kolvo(akt)), akt['uom'], akt['scope_basis'], akt['scope_reasoning']),
          'Прослеживаемость: %s. Источник числа: %s.' % ('полная' if akt['traceability_complete'] else
                                                         'неполная — круг расширен',
                                                         '; '.join(akt.get('scope_sources') or [])), '',
          '## Где детали — пять мест', '',
          '| Место | Заказчик | Количество | Действие | Срочность | Ответственный | Источник |',
          '|---|---|---|---|---|---|---|']
    for m in akt['containment']:
        t.append('| %s | %s | %s | %s | %s | не назначен | %s |' % (
            reestr.MESTA[m['location']], m.get('customer') or '—', kolichestvo_v_meste(m), m['action'],
            SROCHNOST_SLOVA[m['urgency']], m['source_ref']))
    t += ['', '## Повтор', '', o.zaglavnaya(recurrence.SLOVA[akt['recurrence']]) + '.',
          'Искали: %s.' % akt.get('history_query')]
    if akt['recurrence'] == 'no_searchable_history' and akt.get('prior_ncrs_found'):
        t.append('Прежних актов: %d; записей 8D нет — удержалась ли мера, судить нечем.' % akt['prior_ncrs_found'])
    for z in akt.get('related_records') or []:
        t.append('- %s от %s: %s; 8D: %s%s.' % (z['ref'], z.get('date') or '—', z['what_matched'],
                                               z.get('capa_ref') or 'нет',
                                               ', закрыт ' + z['capa_closed_at'] if z.get('capa_closed_at') else ''))
    t += ['', '## Выход к заказчику', '']
    if akt.get('escape_occurred'):
        t.append('Выход состоялся: %s. Отмечен %s.' % (', '.join(akt['affected_customers']),
                                                        o.kratko(akt['escape_detected_at'])))
    elif akt.get('escape_possible'):
        t.append('Выход возможен, не исключён: %s. Проверка: %s.' % (', '.join(akt['possible_customers']),
                                                                    akt['verify_shipment_action']))
    else:
        t.append('По проверенным местам детали до заказчика не дошли.')
    if akt.get('findings'):
        t += ['', '## Отдельные находки', ''] + ['- ' + f for f in akt['findings']]
    return '\n'.join(t)


def srok_proshyol(akt, srok):
    """Сколько прошло после срока уведомления к этому моменту («4 ч 40 мин») или '' — срок не прошёл."""
    if not srok:
        return ''
    if isinstance(srok, str):
        srok = datetime.datetime.fromisoformat(srok)
    minut = int((o.seychas_v(akt) - srok).total_seconds() // 60)
    if minut <= 0:
        return ''
    sut, ost = divmod(minut, 24 * 60)
    chas, mi = divmod(ost, 60)
    chasti = (['%d сут.' % sut] if sut else []) + (['%d ч' % chas] if chas else []) + \
        (['%d мин' % mi] if mi and not sut else [])
    return ' '.join(chasti) or '1 мин'


def kolichestvo_zakazchiku(akt, u):
    """Строка «Количество» уведомления заказчику. Непроверенное место — «не проверено», никогда не ноль."""
    ed = akt['uom']
    chasti = []
    for mesta, slova in ((('at_customer', 'installed_at_customer'), 'у вас'), (('in_transit',), 'в пути к вам')):
        m = [x for x in u if x['location'] in mesta]
        prov = [x for x in m if x['checked']]
        n = sum(x['qty'] or 0 for x in prov)
        if n:
            chasti.append('%s %s %s%s' % (slova, o.ch(n), ed, ' (проверено не всё — сообщим после проверки)'
                                          if mesta == ('in_transit',) and len(prov) < len(m) else ''))
        elif m and len(prov) < len(m):
            chasti.append('%s — не проверено, сообщим после проверки' % slova)
    if not chasti:
        return ''
    return 'Количество: %s.' % ', '.join(chasti)


def osnovanie_kolichestva(u):
    """Откуда числа «у вас» и «в пути» — записи мест как есть. Внутреннее: в них слова ОТК и сомнения людей
    («со слов», «проведён ли в 1С — не знаю»), заказчику они не уходят."""
    return '; '.join(sorted(set(x['source_ref'] for x in u if x['checked'] and (x['qty'] or 0) > 0)))


def redakciya_chertezha(rev):
    """«изм. 2» → «чертёж изм. 2»; «2» → «чертёж изм. 2»; пусто — «изменение чертежа не указано»."""
    r = (rev or '').strip().rstrip('.')
    if not r:
        return 'изменение чертежа не указано'
    if re.match(r'(?i)(?:изм|ред|извещ|исп)', r):
        return 'чертёж %s' % r
    return 'чертёж изм. %s' % r


def trebovanie_slovami(rc):
    """Характеристика и значение одной строкой без повтора: «Диаметр 20H7» и «Ø20H7» — это одно и то же."""
    har, zn = (rc.get('characteristic') or '').strip(), (rc.get('stated_value') or '').strip()
    klyuch = lambda s: re.sub(r'[\sØ⌀]', '', s).lower()  # noqa: E731
    if zn and klyuch(zn) in klyuch(har):
        return har
    m = re.match(r'([^,\s]*[A-Za-zА-Яа-яЁё][^,\s]*)\s*,\s*(.+)$', zn)  # «Ø20H7, 20,000…20,021 мм» при «Диаметр 20H7»
    if m and klyuch(m.group(1)) in klyuch(har):
        zn = m.group(2)
    return ('%s %s' % (har, zn)).strip()


def uvedomlenie(akt, zak, uslovnoe):
    rc = akt.get('requirement_cited') or {}
    srok = (akt.get('customer_deadlines') or {}).get(zak)
    okno = next((w for w in akt.get('contract_windows') or [] if w['customer'] == zak), None)
    u = [m for m in akt['containment'] if m.get('customer') == zak]
    t = []
    if srok:
        t.append('СРОК УВЕДОМЛЕНИЯ: до %s — %s, %s: «%s».' % (o.kratko(srok), okno['document'], okno['locator'],
                                                             okno['quote']))
        proshlo = srok_proshyol(akt, srok)
        if proshlo:
            t.append('Срок уже прошёл: %s назад, на момент записи акта (%s). Отправляйте сразу.' % (
                         proshlo, o.kratko(o.seychas_v(akt))))
    else:
        t.append('СРОК УВЕДОМЛЕНИЯ: окно неизвестно — условие в договоре с «%s» не нашлось. Срок не назначен: '
                 'спросите, где записаны условия.' % zak)
    nepr = [m for m in u if not m['checked'] and m['location'] in ('at_customer', 'in_transit')]
    for m in nepr:
        t.append('НЕ ПРОВЕРЕНО: %s — в уведомлении так и сказано «не проверено». Спросите, кто проверит и когда: %s.'
                 % (reestr.MESTA[m['location']].lower(), m['action'].rstrip('.')))
    osn = osnovanie_kolichestva(u)
    if osn:
        t.append('Откуда количество (для вас, заказчику не уходит): %s.' % osn.rstrip('.'))
    if uslovnoe:
        t.append('УСЛОВНОЕ: отправляется, только если проверка найдёт отгрузку — %s' % akt['verify_shipment_action'])
    t += ['Отправляет человек сам, после проверки текста.', '',
          '=== Уведомление по акту %s для %s — МОЖНО ОТПРАВЛЯТЬ ===' % (akt['ncr_ref'], zak), '',
          'Уважаемые коллеги!', '',
          'Сообщаем о несоответствии продукции, поставленной в ваш адрес%s.' % (
              ' (если проверка подтвердит отгрузку)' if uslovnoe else ''),
          '', 'Деталь: %s (%s).' % (akt['part_number'], redakciya_chertezha(akt.get('part_revision'))),
          'Несоответствие: %s.' % akt['condition_found'].rstrip('.')]
    if rc:
        t.append('Требование: %s, %s — %s.' % (rc['document'], rc['locator'], trebovanie_slovami(rc)))
    kolvo_stroka = kolichestvo_zakazchiku(akt, u)
    if kolvo_stroka:
        t.append(kolvo_stroka)
    t += ['', 'Просим:', '- поместить полученные детали этой поставки в изолятор и не запускать их в производство;',
          '- сообщить, установлены ли детали или отправлены дальше.', '',
          'Мы изолируем подозрительные детали на всех местах и ищем причину; о результатах сообщим.',
          'Номер нашего акта: %s.' % akt['ncr_ref'], '', '=== КОНЕЦ ===']
    return '\n'.join(t)


def kontekst_naruzhu(akt, capa=None):
    """Что нельзя наружу: другие заказчики, люди, поставщик, посторонние акты."""
    vse = set(akt.get('all_customers') or [])
    for a in vse_akty():
        for m in a.get('containment') or []:
            if m.get('customer'):
                vse.add(m['customer'])
    lyudi = [akt.get('approved_by') or '']
    postav = [akt.get('supplier') or '']
    if capa:
        lyudi += [capa.get('pack_approved_by') or ''] + list((capa.get('d1') or {}).get('team') or [])
        fl = capa.get('flag') or {}
        postav += [fl.get('supplier_name') or '', fl.get('supplier_inn') or '']
        lyudi += [fl.get('approved_by') or '']
        lyudi += capa.get('operator_names') or []
    povtor_ref = [z['ref'] for z in akt.get('related_records') or [] if z.get('fix_held') is False]
    chuzhie = [z['ref'] for z in (akt.get('related_records') or []) + (akt.get('unreliable_records') or [])
               if z['ref'] not in povtor_ref]
    return {'zakazchiki': sorted(x for x in vse if x), 'lyudi': naruzhu.familii([x for x in lyudi if x]),
            'postavshchiki': [x for x in postav if x], 'chuzhie_akty': chuzhie,
            'qty_min': o.ch(akt['qty_suspect']) if akt.get('qty_suspect_is_minimum') else None,
            'povtor': akt.get('recurrence') == 'recurrence_prior_capa_failed'}


# ---------------------------------------------------------------- ncr write

def punkty_tochki_1(akt):
    rc = akt.get('requirement_cited') or {}
    izm = '; '.join('%s %s %s прибором %s' % (m['characteristic'], o.ch(m['measured']), m['uom'], m['gage'])
                    for m in akt.get('measurements') or [])
    return [
        ('находка', '%s. Нашёл: %s, %s.%s' % (akt['condition_found'].rstrip('.'), akt['found_by'],
                                               o.kratko(akt['found_at']), (' Измерения: ' + izm + '.') if izm else '')),
        ('требование', '%s: %s, %s — %s %s; изготовлено по: %s.' % (
            rc.get('source'), rc.get('document'), rc.get('locator'), rc.get('characteristic'), rc.get('stated_value'),
            akt.get('requirement_revision_built_to') or 'не указано')),
        ('количество под подозрением', '%s %s, основа %s. %s' % (kolvo(akt), akt['uom'], akt['scope_basis'],
                                                                  akt['scope_reasoning'])),
        ('изоляция', '\n'.join('- %s%s: %s — %s (%s)' % (
            reestr.MESTA[m['location']], ' (%s)' % m['customer'] if m.get('customer') else '',
            kolichestvo_v_meste(m), m['action'], SROCHNOST_SLOVA[m['urgency']]) for m in akt['containment'])),
    ]


def vypustit_dokumenty(akt, uved, kontekst):
    """Акт и уведомления в новом виде — в «Документы/Качество». Возвращает строки человеку, без путей."""
    from qualitylib import vid as V
    out = []
    for n, (zak, _, uslovnoe) in enumerate(uved, 1):
        doc = V.uvedomlenie(akt, zak, uslovnoe, n)
        nahodki = V.proverit_naruzhu(doc, 'Уведомление по акту %s для %s' % (akt['ncr_ref'], zak), kontekst)
        if nahodki:
            raise o.Otkaz(14, 'FAILURE', 'Сбой: уведомление для «%s» в новом виде не прошло проверку перед отправкой: %s' % (
                zak, '; '.join(nahodki)))
        out.append(V.slovami(*V.vypustit(doc, 'Уведомление %s-%d%s' % (akt['ncr_ref'], n, ' условное' if uslovnoe else ''),
                                         ('html', 'pdf', 'docx')),
                             chto='уведомление для %s%s' % (zak, ' (условное)' if uslovnoe else '')))
    out.append(V.slovami(*V.vypustit(V.akt_doc(akt), 'Акт %s' % akt['ncr_ref'], ('html', 'pdf')), chto='акт'))
    return out


def write(argv):
    if not argv:
        raise o.Otkaz(11, 'USAGE', o.ne_proshla('нужно: ncr write <акт>.', ''))
    akt = zagruzit(argv[0])
    netu = [(kom, chto) for k, kom, chto in SHAGI_AKTA if not akt.get('done', {}).get(k)]
    if netu:
        raise o.vhod('акт ещё не собран — нет: %s. Следующая команда: %s.' % (
            ', '.join(c for _, c in netu), o.kom(netu[0][0], akt['ncr_ref'], '-' if netu[0][0] !=
                                                 'ncr history' else '<файл|нет>')))
    papka = papka_dokumentov(akt['ncr_ref'])
    put_akt = os.path.join(papka, 'акт.md')
    o.pisat_tekst(put_akt, dokument_akta(akt))
    uved = []
    kontekst = kontekst_naruzhu(akt)
    for zak in akt.get('affected_customers', []) + akt.get('possible_customers', []):
        uslovnoe = zak not in akt.get('affected_customers', [])
        tekst = uvedomlenie(akt, zak, uslovnoe)
        _, nahodki = naruzhu.proverit(tekst, kontekst)
        if nahodki:
            raise o.Otkaz(14, 'FAILURE', 'Сбой: уведомление для «%s» не прошло проверку перед отправкой: %s' % (
                zak, '; '.join(nahodki)))
        n = len(uved) + 1
        p = os.path.join(papka, 'уведомление-%d.md' % n)
        o.pisat_tekst(p, tekst)
        uved.append((zak, p, uslovnoe))
    vypusk = vypustit_dokumenty(akt, uved, kontekst)
    akt['notification_files'] = [o.otn(p) for _, p, _ in uved]
    akt['done']['write'] = o.iso(o.seychas())
    stroka = reestr.zapisat_iz_akta(akt)
    akt['record_key'] = stroka['record_key']
    sohranit(akt)
    t = []
    if uved:
        t.append('Покажи человеку ПЕРВЫМИ уведомления заказчикам, целиком, со сроком вверху: %s. Отправляет он сам; '
                 'ты ничего не отправляешь.' % ', '.join(o.otn(p) + (' (условное)' if u else '') for _, p, u in uved))
    t.append('Покажи человеку акт целиком: %s. Реестр обновлён: %s (внутренний: в нём заказчики и сроки).' % (
        o.otn(put_akt), o.otn(os.path.join(o.papka(), 'РЕЕСТР.md'))))
    t.append('Скажи человеку: «%s».' % '; '.join(vypusk))
    if stroka['status'] == 'blocked':
        akt['chain'].update({'paused_at_step': 2, 'waiting_on': 'требование не найдено'})
        sohranit(akt)
        t.append('Скажи человеку: «Цепочка стоит на шаге 2: требование не найдено, акт заблокирован. Изоляция и '
                 'уведомления — в силе. Когда требование найдётся — пришлите его, акт запишется и подтвердится '
                 'заново». Найдётся — %s, затем %s.' % (o.kom('ncr requirement', akt['ncr_ref'], '-'),
                                                        o.kom('ncr write', akt['ncr_ref'])))
        return 0, 'OK', o.rabota('\n'.join(t))
    if 1 in akt['chain']['gates_passed']:
        t.append('Точка 1 уже пройдена. Дальше: %s.' % o.kom('next', akt['ncr_ref']))
        return 0, 'OK', o.rabota('\n'.join(t))
    akt['chain'].update({'paused_at_step': 2, 'waiting_on': vorota.IMENA['gate1'], 'pending_gate': {'name': 'gate1'},
                         'gate': None})
    sohranit(akt)
    t.append('Когда человек прочитал, выполни: %s — программа спросит подтверждение по одному пункту. Подтверждение '
             'в этом же ходе не бери.' % o.kom('next', akt['ncr_ref']))
    return 0, 'OK', o.rabota('\n'.join(t))
