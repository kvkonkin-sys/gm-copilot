# -*- coding: utf-8 -*-
"""Разбор причин и 8D по акту: шкала времени с проверкой часов, контрольная карта и правила Нельсона, группировка
отказов против доли выпуска, связь с ремонтом, форма кандидатов, 8D (D6 и D8 — пустые формы), отметка «вина
поставщика», пакет для заказчика — разницей с журналом отказов.

Считает код; модель пишет только цепочки причин (kandidaty.md) и предложения действий — код проверяет их форму.
"""
import datetime
import json
import os
import re

from qualitylib import akt as A
from qualitylib import chisla as C
from qualitylib import klaster, naruzhu, obshchee as o, recurrence, reestr, spc, tablica, vorota
from qualitylib import razbor as Z
from qualitylib import vid as V

NE_STOLBCY = ('nomer', 'smena', 'posle_smeny', 'kolichestvo', 'partiya', 'operator', 'stanok', 'vremya', 'rezultat',
              'zakaz')
OTKAZ_SLOVA = re.compile(r'^\s*(?:брак|не годен|негоден|нет|несоотв\w*|0|fail|ng)\s*$', re.I)
VREMENNYE = re.compile(r'после ремонт|ремонт\w* (?:перед|накануне|до)|накануне|в окне перед|перед первым отказ|'
                       r'сразу после|по времени|датчик|совпадает по времени|одновременно с', re.I)
SKOPLENIE = re.compile(r'скоплен|кластер|все отказы|все \d+ отказ', re.I)


# ---------------------------------------------------------------- хранение

def put_capa(ref):
    return os.path.join(o.papka('8d'), o.imya_fayla(ref) + '.json')


def zagruzit(ref):
    p = put_capa(ref)
    if os.path.isfile(p):
        c = o.chitat_json(p, 'запись разбора')
        if not isinstance(c, dict) or not isinstance(c.get('done'), dict) or c.get('ncr_ref') != ref:
            raise o.Otkaz(12, 'STATE', 'Запись разбора %s испорчена: в ней нет отметок программы — похоже, поверх неё '
                                       'записан другой файл. Скажи человеку, что разбор причин по этому акту нужно '
                                       'пройти заново с шага шкалы времени; запись %s перенеси в сторону.' % (
                                           ref, o.otn(p)))
        return c
    return {'ncr_ref': ref, 'capa_ref': '8D-' + ref, 'done': {}}


def sohranit(c):
    o.pisat_json(put_capa(c['ncr_ref']), c)


def nachat(argv, n, usage):
    if len(argv) < n:
        raise o.Otkaz(11, 'USAGE', o.ne_proshla('нужно: %s.' % usage, ''))
    akt = A.zagruzit(argv[0])
    if not akt.get('done', {}).get('write'):
        raise o.vhod('акт %s ещё не записан — разбор причин начинается после ncr write.' % akt['ncr_ref'])
    if not akt.get('requirement_cited'):
        raise o.vhod('в акте %s нет требования — несоответствие всегда против требования, разбор стоит на шаге 2. '
                     'Найдётся требование — %s, затем акт записывается и подтверждается заново.' % (
                         akt['ncr_ref'], o.kom('ncr requirement', akt['ncr_ref'], '-')))
    return akt, zagruzit(akt['ncr_ref'])


def shag(akt, n):
    if akt['chain'].get('step', 2) < n:
        akt['chain']['step'] = n


def opcii(argv):
    """--ключ значение → словарь; остальное — позиционные."""
    poz, op = [], {}
    i = 0
    while i < len(argv):
        if argv[i].startswith('--') and i + 1 < len(argv):
            op[argv[i][2:]] = argv[i + 1]
            i += 2
        else:
            poz.append(argv[i])
            i += 1
    return poz, op


def poyas_akta(akt):
    return datetime.datetime.fromisoformat(akt['found_at']).tzinfo


def chernovik(akt):
    """Почему наружу ничего: акт не подтверждён или требования нет."""
    if not akt.get('requirement_cited'):
        return 'требование не найдено (requirement_cited пусто)'
    if akt.get('approval_state') != 'approved':
        return 'акт не подтверждён владельцем качества (точка 1 не пройдена)'
    return ''


# ---------------------------------------------------------------- capa timeline

NE_ZNAYU = re.compile(r'не\s*зна\w*|неизвест\w*|не\s+извест\w*|не\s+сказ\w*|\?', re.I)


def _vremya_istochnika(s, ist, pole):
    """Время источника с поясом; пояс источника человек не знает, а время без пояса — None: по нему не связываем."""
    if s in (None, ''):
        raise o.vhod('нет поля «%s».' % pole)
    dt = tablica.vremya_yacheyki(str(s))
    if dt.tzinfo is None:
        if ist.get('zone_unknown'):
            return None
        if ist['poyas'] is None:
            raise o.vhod('время «%s» источника «%s» без пояса, а пояс источника не задан. Спроси человека, в каком '
                         'поясе пишет этот источник; не знает — впиши в zone «не знаю»: источник останется без '
                         'пояса, связь по времени по нему не строится.' % (s, ist['name']))
        dt = dt.replace(tzinfo=ist['poyas'])
    return dt - datetime.timedelta(minutes=ist['offset_min'])


def timeline(argv):
    akt, c = nachat(argv, 2, 'capa timeline <акт> -')
    d = o.chitat_vhod(argv[1], 'вход шкалы', o.kom('capa timeline', argv[0], '-'))
    poyas = tablica.poyas_iz_stroki(d.get('site_zone')) or poyas_akta(akt)
    ist = {}
    for s in d.get('sources') or []:
        imya = (s.get('name') or '').strip()
        if not imya:
            raise o.vhod('у источника нет имени (name).')
        p = tablica.poyas_iz_stroki(s.get('zone'))
        ne_znaet = p is None and (s.get('zone_unknown') is True or bool(NE_ZNAYU.search(str(s.get('zone') or ''))))
        ist[imya] = {'name': imya, 'poyas': p, 'zone': None if ne_znaet else s.get('zone'),
                     'zone_unknown': ne_znaet, 'naive': bool(s.get('naive')),
                     'offset_min': o.chislo(s.get('offset_min')) or 0.0,
                     'covers_from': s.get('covers_from'), 'covers_to': s.get('covers_to'),
                     'entered_later': bool(s.get('entered_later'))}
    if not ist:
        raise o.vhod('нужен список источников (sources): имя, пояс (zone), без пояса ли (naive), замеренное '
                     'смещение (offset_min), покрытие (covers_from, covers_to).')
    okno = o.chislo(d.get('search_window_min'))
    if not okno or okno <= 0:
        raise o.vhod('нужно окно поиска связи в минутах (search_window_min): насколько близко по времени события '
                     'считаются связанными.')
    zametki, proveren, ostatok = [], False, None
    a = d.get('anchor')
    if a:
        for k in ('source_a', 'source_b'):
            if a.get(k) not in ist:
                raise o.vhod('опорное событие: источника «%s» нет в sources.' % a.get(k))
        ta = _vremya_istochnika(a.get('time_a'), ist[a['source_a']], 'anchor.time_a')
        tb = _vremya_istochnika(a.get('time_b'), ist[a['source_b']], 'anchor.time_b')
        if ta is None or tb is None:
            zametki.append('Опорное событие — через источник без пояса («%s»): часы не сверены.' % (
                a['source_a'] if ta is None else a['source_b']))
        else:
            ostatok = abs((ta - tb).total_seconds()) / 60.0
            proveren = ostatok < okno / 2.0
        if ostatok is not None and not proveren and ostatok >= 50 and abs(ostatok / 60 - round(ostatok / 60)) < 0.1:
            zametki.append('Расхождение около %d ч — похоже на неверный пояс источника; это находка для ИТ.' %
                           round(ostatok / 60))
    else:
        zametki.append('Опорного события, видимого в двух источниках, нет — часы не проверены.')
    pokrytie = []
    ev = d.get('event_window') or {}
    if ev.get('from') and ev.get('to'):
        e_ot, e_do = o.vremya(ev['from'], 'event_window.from'), o.vremya(ev['to'], 'event_window.to')
        for s in ist.values():
            if s['covers_from'] and s['covers_to']:
                ot = _vremya_istochnika(s['covers_from'], s, 'covers_from')
                do = _vremya_istochnika(s['covers_to'], s, 'covers_to')
                if ot is None or do is None:
                    pokrytie.append({'source': s['name'], 'covers': None})
                    continue
                pokr = ot <= e_ot and do >= e_do
                pokrytie.append({'source': s['name'], 'from': o.iso(ot), 'to': o.iso(do), 'covers': pokr})
                if not pokr:
                    zametki.append('Источник «%s» не покрывает окно события — соседние данные о событии не '
                                   'говорят.' % s['name'])
            else:
                pokrytie.append({'source': s['name'], 'covers': None})
                zametki.append('У источника «%s» не указано покрытие — свежесть не проверена.' % s['name'])
    else:
        zametki.append('Окно события (event_window) не задано — покрытие источников не проверено.')
    zakazy = []
    for z in d.get('orders') or []:
        zakazy.append({'order': z.get('order'), 'label': 'связь данных' if z.get('data_join') else
                       'по тексту акта, не связь данных', 'source_ref': z.get('source_ref')})
    for s in ist.values():
        if s['zone_unknown']:
            zametki.append('Пояс источника «%s» не известен (человек не знает): источник без пояса, связь по времени '
                           'с ним не строится — так и записано в 8D.' % s['name'])
        if s['entered_later']:
            zametki.append('Записи «%s» вносятся позже события: берётся время события, а не время внесения.' %
                           s['name'])
    c['timeline'] = {'verified': proveren, 'residual_min': ostatok, 'window_min': okno, 'zone': str(poyas),
                     'day_start': d.get('day_start'), 'night_shift_rule': d.get('night_shift_rule'),
                     'sources': list(ist.values()), 'anchor': a, 'coverage': pokrytie, 'orders': zakazy,
                     'notes': zametki}
    for s in c['timeline']['sources']:
        s['poyas'] = str(s['poyas']) if s['poyas'] else None
    stroki = [('шкала: пояс', str(poyas)),
              ('шкала: остаток расхождения часов, мин', o.ch(ostatok, 1) if ostatok is not None else 'не измерен'),
              ('шкала: окно поиска связи, мин', o.ch(okno)),
              ('шкала: проверена', 'да' if proveren else 'нет — связь по времени не строится')]
    C.zapisat(akt['ncr_ref'], 'шкала', stroki,
              ne_zapushchen=None if proveren else 'часы не сопоставлены: связь по времени не строится')
    c['done']['timeline'] = o.iso(o.seychas())
    sohranit(c)
    shag(akt, 4)
    A.sohranit(akt)
    t = []
    if proveren:
        t.append('Часы сверены по событию «%s»: остаток %s мин при окне %s мин — связь по времени разрешена.' % (
            a.get('event'), o.ch(ostatok, 1), o.ch(okno)))
    else:
        t.append('Часы НЕ сверены%s: связь по времени (ремонты, датчики) не строится. Держится без часов: '
                 'группировка по партии, станку, оператору, смене из выгрузки.' % (
                     ' (остаток %s мин при окне %s мин)' % (o.ch(ostatok, 1), o.ch(okno)) if ostatok is not None else ''))
    t += ['- ' + z for z in zametki]
    t.append('\nДальше — контрольная карта по характеристике: %s.' % o.kom('capa spc', akt['ncr_ref'],
                                                                         '<выгрузка ОТК>'))
    return 0, 'OK', o.rabota('\n'.join(t))


# ---------------------------------------------------------------- выгрузка ОТК

def vygruzka(akt, c, put, op):
    """Строки выгрузки ОТК: значение, время, признаки; столбец значения — по --column или единственный числовой."""
    t = tablica.chitat(put, op.get('sheet'))
    if op.get('column'):
        kol = t.kolonka_po_imeni(op['column'])
        if not kol:
            raise o.vhod('столбца «%s» в «%s» нет. Столбцы: %s.' % (op['column'], put, ', '.join(t.zagolovki)))
    else:
        znaem = set(t.kolonka(x) for x in NE_STOLBCY)
        chisl = [z for z in t.zagolovki if z not in znaem and z and
                 sum(1 for s in t.stroki if Z.chteniya(s.get(z))) >= max(1, len(t.stroki) // 2)]
        if len(chisl) != 1:
            raise o.vhod('не понял, в каком столбце значение характеристики: %s. Укажи --column "<имя столбца>"; '
                         'столбцы: %s.' % ('числовых столбцов несколько' if chisl else 'числового столбца нет',
                                          ', '.join(t.zagolovki)))
        kol = chisl[0]
    zona_slova = ''
    poyas = tablica.poyas_iz_stroki(op.get('zone'))
    if poyas is None:
        poyas = poyas_akta(akt)
        zona_slova = 'пояс выгрузки не задан — время без пояса читается в поясе площадки из акта (%s)' % poyas
    k = {x: t.kolonka(x) for x in ('vremya', 'partiya', 'smena', 'operator', 'stanok', 'posle_smeny', 'rezultat')}
    stroki = []
    for i, s in enumerate(t.stroki, 2):
        x = t.chislo(s, kol, i)
        if x is None:
            continue
        vr = tablica.vremya_yacheyki(s.get(k['vremya']), poyas) if k['vremya'] and s.get(k['vremya']) else None
        stroki.append({'x': x, 'vremya': vr, 'stroka': i,
                       **{p: (s.get(k[p], '').strip() if k[p] else '') for p in k if p != 'vremya'}})
    if not stroki:
        raise o.vhod('в столбце «%s» нет чисел.' % kol)
    if all(s['vremya'] for s in stroki):
        stroki.sort(key=lambda s: s['vremya'])
    sejchas = o.seychas()
    budushchee = [s for s in stroki if s['vremya'] and s['vremya'] > sejchas]
    vremena = [s['vremya'] for s in stroki if s['vremya']]
    svezh = {'file': put, 'column': kol, 'mtime': datetime.datetime.fromtimestamp(os.path.getmtime(put)).astimezone().isoformat(
        timespec='minutes'), 'from': o.iso(min(vremena)) if vremena else None,
        'to': o.iso(max(vremena)) if vremena else None, 'rows': len(stroki),
        'untrusted': bool(budushchee), 'zone_note': zona_slova}
    if budushchee:
        svezh['untrusted_latest'] = o.iso(max(s['vremya'] for s in budushchee))
    return stroki, svezh, k


def svezh_stroka(sv):
    if sv.get('untrusted'):
        return ('ИСТОЧНИК НЕ ДОВЕРЕН: в «%s» есть время из будущего (последнее %s) — часы источника впереди или данные '
                'заведены неверно; возраст не указывается.' % (sv['file'], sv['untrusted_latest']))
    return 'выгрузка «%s», столбец «%s»: %d строк, данные с %s по %s, файл изменён %s%s' % (
        sv['file'], sv['column'], sv['rows'], o.kratko(sv['from']), o.kratko(sv['to']), sv['mtime'][:16].replace('T', ' '),
        ('; ' + sv['zone_note']) if sv.get('zone_note') else '')


def granicy(akt, kolonka):
    """Границы допуска из измерения акта: по имени столбца, иначе первое измерение с границами."""
    izm = [m for m in akt.get('measurements') or [] if m.get('lower') is not None or m.get('upper') is not None]
    for m in izm:
        if tablica.norm(m['characteristic']) and tablica.norm(m['characteristic']) in tablica.norm(kolonka):
            return m
    return izm[0] if izm else None


# ---------------------------------------------------------------- capa spc

def spc_cmd(argv):
    poz, op = opcii(argv)
    akt, c = nachat(poz, 2, 'capa spc <акт> <выгрузка ОТК> [--column "<столбец>"] [--subgroup n] [--zone +05:00]')
    ref = akt['ncr_ref']
    if akt.get('is_subjective') or not akt.get('measurements'):
        prichina = 'находка на глаз — измеренной характеристики нет' if akt.get('is_subjective') else \
            'в акте нет измерений'
        C.zapisat(ref, 'карта', [], ne_zapushchen=prichina)
        c['spc'] = {'ne_zapushchena': prichina}
        c['done']['spc'] = o.iso(o.seychas())
        sohranit(c)
        return 0, 'OK', o.rabota('Контрольная карта не строится: %s. Это записано в «не смогли запустить». Дальше: '
                                 '%s.' % (prichina, o.kom('capa cluster', ref, '<выгрузка ОТК>')))
    stroki, sv, k = vygruzka(akt, c, poz[1], op)
    n = int(op.get('subgroup') or 1)
    if n != 1 and n not in spc.KONSTANTY:
        raise o.vhod('--subgroup — от 2 до 10 (или не задавать: одно измерение на деталь).')
    if op.get('base-lots') or op.get('study-lots'):
        bl = set(tablica.norm(x) for x in (op.get('base-lots') or '').split(',') if x.strip())
        sl = set(tablica.norm(x) for x in (op.get('study-lots') or '').split(',') if x.strip())
        baza = [s for s in stroki if tablica.norm(s['partiya']) in bl]
        issl = [s for s in stroki if tablica.norm(s['partiya']) in sl]
        osnova_slova = 'база — партии %s; исследуемые — партии %s' % (op.get('base-lots'), op.get('study-lots'))
    elif akt.get('lot_number') and k['partiya']:
        lot = tablica.norm(akt['lot_number'])
        issl = [s for s in stroki if tablica.norm(s['partiya']) == lot]
        if not issl:
            raise o.vhod('в выгрузке нет строк партии %s. Задай --study-lots и --base-lots.' % akt['lot_number'])
        pervaya = stroki.index(issl[0])
        baza = [s for s in stroki[:pervaya] if tablica.norm(s['partiya']) != lot]
        osnova_slova = 'база — партии до %s (%s); исследуемая — партия %s' % (
            akt['lot_number'], ', '.join(sorted(set(s['partiya'] for s in baza))) or '—', akt['lot_number'])
    else:
        raise o.vhod('в акте нет партии или в выгрузке нет столбца партии — задай --base-lots и --study-lots '
                     '(через запятую).')
    rez = spc.karta([s['x'] for s in baza], [s['x'] for s in issl], n)
    m = granicy(akt, sv['column'])
    if 'ne_zapushchena' in rez:
        C.zapisat(ref, 'карта', [('карта: основа', osnova_slova)], svezhest=svezh_stroka(sv),
                  ne_zapushchen=rez['ne_zapushchena'])
        c['spc'] = rez
        c['done']['spc'] = o.iso(o.seychas())
        sohranit(c)
        return 0, 'OK', o.rabota('Карта не построена: %s. Записано в «не смогли запустить». Дальше: %s.' % (
            rez['ne_zapushchena'], o.kom('capa cluster', ref, poz[1])))
    z = spc.znakov(*[s['x'] for s in baza[:50]])
    smeshchenie = len(baza) if n == 1 else len(spc.podgruppy([s['x'] for s in baza], n))
    pravila = []
    for p in spc.PRAVILA:
        tochki = rez['nelson'][p]
        if tochki:
            pravila.append('правило %d (%s): сработало с точки %d, точек %d' % (
                p, spc.OPISANIE[p], tochki[0] + smeshchenie, len(tochki)))
        else:
            pravila.append('правило %d: нет' % p)
    rh = rez['razmahi_za_predelom']
    stroki_ch = [
        ('карта: средняя линия (CL)', o.ch_tochno(rez['cl'], z)),
        ('карта: верхний предел (UCL)', o.ch_tochno(rez['ucl'], z)),
        ('карта: нижний предел (LCL)', o.ch_tochno(rez['lcl'], z)),
        ('карта: основа', '%s, n = %d; база %d точек%s; исследуемых %d точек; %s' % (
            rez['karta'], n, rez['tochek'], ' — предварительные пределы (меньше 20)' if rez['predvaritelnye'] else '',
            rez['tochek_issl'], osnova_slova)),
        ('карта: правила Нельсона', '; '.join(pravila)),
        ('карта: σ точки', o.ch_tochno(rez['sigma_tochki'], z + 1)),
        ('карта: средняя исследуемых', o.ch_tochno(rez['sred_issl'], z)),
        ('карта: сдвиг средней', '%s (%s σ)' % (o.ch_tochno(rez['sdvig'], z), o.ch(rez['sdvig_sigm'], 1))),
        ('карта: наибольшее отклонение от CL', '%s (%s σ)' % (o.ch_tochno(rez['naibolshee'], z),
                                                              o.ch(rez['naibolshee_sigm'], 1))),
        ('карта: размахи', 'UCL %s; за пределом: %s' % (o.ch_tochno(rez['r_ucl'], z), ', '.join(
            str(x + smeshchenie) for x in rh) if rh else 'нет')),
    ]
    if m:
        vne = [s for s in issl if (m['lower'] is not None and s['x'] < m['lower']) or
               (m['upper'] is not None and s['x'] > m['upper'])]
        vne_b = [s for s in baza if (m['lower'] is not None and s['x'] < m['lower']) or
                 (m['upper'] is not None and s['x'] > m['upper'])]
        stroki_ch.append(('допуск (не предел карты)', '%s…%s %s — %s' % (
            o.ch(m['lower']), o.ch(m['upper']), m['uom'], m.get('tolerance') or '')))
        stroki_ch.append(('вне допуска', 'в исследуемых %d из %d, в базе %d из %d' % (len(vne), len(issl), len(vne_b),
                                                                                  len(baza))))
    else:
        stroki_ch.append(('допуск (не предел карты)', 'границ допуска в акте нет'))
    C.zapisat(ref, 'карта', stroki_ch, svezhest=svezh_stroka(sv))
    c['spc'] = {k_: v for k_, v in rez.items() if k_ != 'ryad'}
    c['spc']['pravila'] = pravila
    c['done']['spc'] = o.iso(o.seychas())
    sohranit(c)
    shag(akt, 5)
    A.sohranit(akt)
    t = ['Карта посчитана, пять строк — в таблице чисел (%s):' % o.otn(C.put(ref))]
    t += ['- %s: %s' % s for s in stroki_ch[:5]]
    if sv.get('untrusted'):
        t.insert(0, svezh_stroka(sv))
    t.append('Пределы карты — не допуск чертежа: это разные вещи, печатай обе строки с их словами.')
    t.append('\nДальше — группировка отказов: %s.' % o.kom('capa cluster', ref, poz[1]))
    return 0, 'OK', o.rabota('\n'.join(t))


# ---------------------------------------------------------------- capa cluster

def _smena_po_vremeni(vr, nachalo, smen=3):
    h, mnt = [int(x) for x in nachalo.split(':')]
    ot = vr.replace(hour=h, minute=mnt, second=0, microsecond=0)
    if vr < ot:
        ot -= datetime.timedelta(days=1)
    dlit = 24.0 / smen
    return str(int((vr - ot).total_seconds() // 3600 // dlit) + 1)


def ch_p(p):
    return '< 0,0001' if p < 0.0001 else o.ch(p, 4)


def pohozhe_na_imya(s):
    return bool(re.fullmatch(r'[А-ЯЁ][а-яё]{2,}(?:\s+[А-ЯЁ]\.?\s*(?:[А-ЯЁ]\.?)?)?', (s or '').strip()))


def cluster(argv):
    poz, op = opcii(argv)
    akt, c = nachat(poz, 2, 'capa cluster <акт> <выгрузка ОТК> [--column "<столбец>"] [--zone +05:00]')
    ref = akt['ncr_ref']
    stroki, sv, k = vygruzka(akt, c, poz[1], op)
    if k['rezultat']:
        otkaz = lambda s: bool(OTKAZ_SLOVA.match(s['rezultat']))  # noqa: E731
        kak = 'по столбцу «%s»' % k['rezultat']
    else:
        m = granicy(akt, sv['column'])
        if not m:
            raise o.vhod('чем отличить отказ: в выгрузке нет столбца результата, а в акте нет границ допуска '
                         '(lower, upper). Поправь находку (ncr new --popravka) или выгрузку.')
        otkaz = lambda s: (m['lower'] is not None and s['x'] < m['lower']) or (  # noqa: E731
            m['upper'] is not None and s['x'] > m['upper'])
        kak = 'вне допуска %s…%s' % (o.ch(m['lower']), o.ch(m['upper']))
    tl = c.get('timeline') or {}
    imena = []
    kody = {}

    def kod_operatora(s):
        v = s['operator']
        if not v:
            return None
        if pohozhe_na_imya(v) and v not in imena:
            imena.append(v)
        if v not in kody:
            kody[v] = 'оператор %d' % (len(kody) + 1)
        return kody[v]

    priznaki = [('партия', lambda s: s['partiya'] or None, bool(k['partiya']), 'нет столбца партии'),
                ('станок', lambda s: s['stanok'] or None, bool(k['stanok']), 'нет столбца станка'),
                ('оператор', kod_operatora, bool(k['operator']), 'нет столбца оператора')]
    if k['smena']:
        priznaki.append(('смена', lambda s: s['smena'] or None, True, ''))
    elif tl.get('day_start') and all(s['vremya'] for s in stroki):
        priznaki.append(('смена', lambda s: _smena_po_vremeni(s['vremya'], tl['day_start']), True, ''))
    else:
        priznaki.append(('смена', None, False, 'нет столбца смены, а граница суток не задана (capa timeline, '
                                               'day_start)'))
    priznaki.append(('после смены инструмента', lambda s: klaster.korzina(s['posle_smeny']), bool(k['posle_smeny']),
                     'нет столбца счётчика после смены инструмента'))
    itogi, ne_zap, chistye, stroki_ch = {}, [], [], []
    for imya, fn, est_, pochemu in priznaki:
        if not est_:
            ne_zap.append('%s: %s' % (imya, pochemu))
            continue
        r = klaster.po_priznaku(stroki, fn, otkaz)
        itogi[imya] = r
        for g in r['gruppy']:
            stroki_ch.append((g['gruppa'] if imya == 'оператор' else '%s %s' % (imya, g['gruppa']), 'отказов %d из %d (%s %%), выпуск %d из %d (%s %%), '
                              'подъём %s, p = %s — %s' % (
                                  g['f'], r['F'], o.ch((g['dolya_otkazov'] or 0) * 100, 1), g['n'], r['N'],
                                  o.ch((g['dolya_vypuska'] or 0) * 100, 1), o.ch(g['podem'], 2),
                                  ch_p(g['p']), g['verdikt'])))
        if not r['skoplenie']:
            chistye.append('%s: скопления нет' % imya if r['F'] >= klaster.MIN_F else
                           '%s: мало случаев (%d отказов), не закономерность' % (imya, r['F']))
    F = sum(1 for s in stroki if otkaz(s))
    pervyy = min((s['vremya'] for s in stroki if otkaz(s) and s['vremya']), default=None)
    stroki_ch.insert(0, ('отказы всего', '%d из %d (%s)' % (F, len(stroki), kak)))
    C.zapisat(ref, 'группировка', stroki_ch, svezhest=svezh_stroka(sv),
              ne_zapushchen='; '.join(ne_zap) if ne_zap else None, chistye=chistye)
    c['cluster'] = {'itogi': itogi, 'F': F, 'N': len(stroki), 'kak': kak,
                    'first_failure_at': o.iso(pervyy) if pervyy else None,
                    'lot_clustering_observed': bool(itogi.get('партия', {}).get('skoplenie')) if 'партия' in itogi
                    else None}
    c['operator_names'] = sorted(set((c.get('operator_names') or []) + imena))
    c['done']['cluster'] = o.iso(o.seychas())
    sohranit(c)
    shag(akt, 5)
    A.sohranit(akt)
    t = ['Группировка посчитана: отказов %d из %d (%s).' % (F, len(stroki), kak)]
    for imya, r in itogi.items():
        if r['skoplenie']:
            for g in r['gruppy']:
                if g['verdikt'] == 'скопление':
                    t.append('- Скопление: %s %s — отказов %d из %d, а выпуска %s %%; p = %s.' % (
                        imya, g['gruppa'], g['f'], r['F'], o.ch(g['dolya_vypuska'] * 100, 1), ch_p(g['p'])))
    t += ['- Чисто: ' + x for x in chistye]
    t += ['- Не смогли запустить: ' + x for x in ne_zap]
    t.append('Скопление называй только с долей выпуска рядом. Оператор — кодом, фамилии в выводы не идут.')
    t.append('\nДальше — связь с ремонтами станка: %s (нет выгрузки ремонтов — слово «нет»).' % o.kom(
        'capa maint', ref, '<выгрузка ремонтов|нет>'))
    return 0, 'OK', o.rabota('\n'.join(t))


# ---------------------------------------------------------------- capa maint

def maint(argv):
    poz, op = opcii(argv)
    akt, c = nachat(poz, 2, 'capa maint <акт> <выгрузка ремонтов|нет> [--window-days 7]')
    ref = akt['ncr_ref']
    tl = c.get('timeline')
    dalshe = '\nДальше — твоя работа: цепочки причин. Образец: %s. Затем: %s.' % (
        o.kom('example candidates'), o.kom('capa candidates', ref, '-'))
    ist_rem = next((s for s in (tl or {}).get('sources') or [] if 'ремонт' in s['name'].lower()), None)
    if not tl or not tl.get('verified') or (ist_rem or {}).get('zone_unknown'):
        prichina = ('пояс ремонтов не известен — время ремонтов не сопоставить с отказами'
                    if (ist_rem or {}).get('zone_unknown') else
                    'часы не сверены (capa timeline)' if tl else 'шкала не строилась (capa timeline)')
        C.zapisat(ref, 'ремонты', [], ne_zapushchen='связь с ремонтом: ' + prichina)
        c['maint'] = {'ne_zapushchena': prichina}
        c['done']['maint'] = o.iso(o.seychas())
        sohranit(c)
        return 0, 'OK', o.rabota('Связь с ремонтом не считается: %s. Записано в «не смогли запустить».%s' % (
            prichina, dalshe))
    if poz[1].strip().lower() in ('нет', '-', 'no'):
        C.zapisat(ref, 'ремонты', [], ne_zapushchen='выгрузки ремонтов нет')
        c['maint'] = {'ne_zapushchena': 'выгрузки ремонтов нет'}
        c['done']['maint'] = o.iso(o.seychas())
        sohranit(c)
        return 0, 'OK', o.rabota('Выгрузки ремонтов нет — так и записано: «не смогли запустить», а не «ремонтов '
                                 'не было».%s' % dalshe)
    perv = (c.get('cluster') or {}).get('first_failure_at')
    if not perv:
        raise o.vhod('нет времени первого отказа — сначала %s.' % o.kom('capa cluster', ref, '<выгрузка ОТК>'))
    perv = datetime.datetime.fromisoformat(perv)
    w = o.chislo(op.get('window-days'))
    pometka = ''
    if not w:
        w = 7.0
        pometka = 'окно 7 суток — по умолчанию модуля, профиль предприятия окна не задал'
    ist = next((s for s in tl['sources'] if 'ремонт' in s['name'].lower()), None)
    poyas = tablica.poyas_iz_stroki(ist.get('zone')) if ist else None
    if poyas is None:
        poyas = poyas_akta(akt)
        pometka += ('; ' if pometka else '') + 'пояс ремонтов не задан в шкале — взят пояс площадки из акта'
    t_ = tablica.chitat(poz[1])
    kv, ks, ko = t_.kolonka('vremya'), t_.kolonka('stanok'), t_.kolonka('opisanie')
    if not kv:
        raise o.vhod('в выгрузке ремонтов нет столбца времени события. Столбцы: %s.' % ', '.join(t_.zagolovki))
    stanok = akt.get('machine')
    ot = perv - datetime.timedelta(days=w)
    vyb = []
    for i, s in enumerate(t_.stroki, 2):
        vr = tablica.vremya_yacheyki(s.get(kv), poyas)
        if vr is None:
            continue
        if ist and ist.get('offset_min'):
            vr -= datetime.timedelta(minutes=ist['offset_min'])
        if stanok and ks and tablica.norm(s.get(ks)) != tablica.norm(stanok):
            continue
        if ot <= vr <= perv:
            vyb.append({'vremya': o.iso(vr), 'stanok': s.get(ks, '') if ks else '',
                        'opisanie': s.get(ko, '') if ko else '', 'istochnik': '%s, строка %d' % (poz[1], i)})
    zapros = 'станок %s, с %s по %s' % (stanok or 'любой (в акте станка нет)', o.kratko(ot), o.kratko(perv))
    stroki_ch = [('ремонты: окно', zapros + ((' — ' + pometka) if pometka else ''))]
    for v in vyb:
        do_otkaza = (perv - datetime.datetime.fromisoformat(v['vremya'])).total_seconds() / 3600
        stroki_ch.append(('ремонт %s' % o.kratko(v['vremya']), '%s; за %s ч до первого отказа; %s' % (
            v['opisanie'], o.ch(do_otkaza, 1), v['istochnik'])))
    C.zapisat(ref, 'ремонты', stroki_ch, chistye=[] if vyb else ['ремонтов в окне нет (%s)' % zapros])
    c['maint'] = {'okno': zapros, 'remonty': vyb, 'pometka': pometka}
    c['done']['maint'] = o.iso(o.seychas())
    sohranit(c)
    t = ['Ремонты в окне (%s): %s.' % (zapros, '; '.join('%s — %s' % (o.kratko(v['vremya']), v['opisanie'])
                                                        for v in vyb) or 'нет')]
    if pometka:
        t.append('- ' + pometka)
    return 0, 'OK', o.rabota('\n'.join(t) + dalshe)


# ---------------------------------------------------------------- capa candidates

def razobrat_kandidatov(tekst):
    kand, tek, zven = [], None, None
    deshevaya = None
    for n, s in enumerate(tekst.replace('\r\n', '\n').split('\n'), 1):
        st = s.strip()
        m = re.match(r'^#+\s*Кандидат\s+(\d+)\s*[—:-]?\s*(.*)$', st)
        if m:
            tek = {'n': int(m.group(1)), 'title': m.group(2).strip(), 'rank': None, 'material': False, 'links': [],
                   'confirm': '', 'kill': '', 'line': n}
            kand.append(tek)
            zven = None
            continue
        m = re.match(r'^Самая дешёвая различающая проверка\s*:\s*(.*)$', st, re.I)
        if m:
            deshevaya = m.group(1).strip()
            tek = None
            continue
        if tek is None:
            continue
        m = re.match(r'^(Ранг|Материал поставщика|Звено\s+\d+|За|Против|Подтвердит|Опровергнет)\s*:\s*(.*)$', st)
        if not m:
            continue
        kl, zn = m.group(1), m.group(2).strip()
        if kl == 'Ранг':
            try:
                tek['rank'] = int(zn)
            except ValueError:
                raise o.vhod('строка %d: ранг — целое число, а не «%s».' % (n, zn))
        elif kl == 'Материал поставщика':
            tek['material'] = zn.lower().startswith('да')
        elif kl.startswith('Звено'):
            zven = {'n': int(kl.split()[1]), 'text': zn, 'for': None, 'against': None}
            tek['links'].append(zven)
        elif kl in ('За', 'Против'):
            if zven is None:
                raise o.vhod('строка %d: «%s:» до первого «Звено N:» — доводы ставятся к звену.' % (n, kl))
            zven['for' if kl == 'За' else 'against'] = zn
        elif kl == 'Подтвердит':
            tek['confirm'] = zn
        else:
            tek['kill'] = zn
    return kand, deshevaya


PUSTO = re.compile(r'^\s*(?:—|-|нет|пусто)?\s*$', re.I)


def _s_istochnikom(s):
    return bool(re.search(r'источник|\(.+\)|\.csv|\.xlsx|\.md|строка \d|таблица чисел|УПД|акт', s, re.I))


def candidates(argv):
    akt, c = nachat(argv, 2, 'capa candidates <акт> -')
    ref = akt['ncr_ref']
    tekst = o.chitat_tekst_vhoda(argv[1], 'вход кандидатов', o.kom('capa candidates', ref, '-'))
    if tekst is None:
        raise o.vhod('файла «%s» нет. Передай кандидатов стандартным вводом: %s. Образец: %s.' % (
            argv[1], o.kak_vvod(o.kom('capa candidates', ref, '-'), chto='текст по форме'), o.kom('example candidates')))
    kand, deshevaya = razobrat_kandidatov(tekst)
    oshibki, slabye = [], []
    if not kand:
        raise o.vhod('кандидатов нет: каждый начинается строкой «## Кандидат N — название». Образец: %s.' %
                     o.kom('example candidates'))
    nomera = [k['n'] for k in kand]
    for k in kand:
        if k['rank'] is None or k['rank'] < 1:
            oshibki.append('кандидат %d: нет строки «Ранг: N»' % k['n'])
        if not k['links']:
            oshibki.append('кандидат %d: нет звеньев — причина пишется цепочкой «Звено 1: …», «Звено 2: …»' % k['n'])
        for z in k['links']:
            for chto, slovo in (('for', 'За'), ('against', 'Против')):
                if z[chto] is None:
                    oshibki.append('кандидат %d, звено %d: нет строки «%s:»' % (k['n'], z['n'], slovo))
            if z['for'] is not None and PUSTO.match(z['for']):
                slabye.append('кандидат %d, звено %d «%s» — слабое место цепочки: доводов «за» нет' % (
                    k['n'], z['n'], z['text']))
            elif z['for'] and not _s_istochnikom(z['for']):
                oshibki.append('кандидат %d, звено %d: довод «за» без источника — допиши (источник: файл, строка или '
                               'таблица чисел)' % (k['n'], z['n']))
            if z['against'] and not PUSTO.match(z['against']) and 'не найден' not in z['against'].lower() and \
                    not _s_istochnikom(z['against']):
                oshibki.append('кандидат %d, звено %d: довод «против» без источника' % (k['n'], z['n']))
        if PUSTO.match(k['confirm']) or PUSTO.match(k['kill']):
            oshibki.append('кандидат %d: нужны две отдельные строки — «Подтвердит:» и «Опровергнет:»' % k['n'])
        elif tablica.norm(k['confirm']) == tablica.norm(k['kill']):
            oshibki.append('кандидат %d: «Подтвердит» и «Опровергнет» — одна и та же проверка' % k['n'])
    if not deshevaya:
        oshibki.append('нет последней строки «Самая дешёвая различающая проверка: … — различает кандидатов N и M»')
    elif len(kand) > 1:
        nazv = set(int(x) for x in re.findall(r'\d+', deshevaya.split('различает')[-1]) if int(x) in nomera)
        if len(nazv) < 2:
            oshibki.append('в «Самой дешёвой различающей проверке» назови кандидатов, которых она различает: '
                           '«— различает кандидатов 1 и 2»')
    t_ch = C.zagruzit(ref)
    vse = C.dopustimye(t_ch, akt)
    bez_istochnikov = re.sub(r'\((?:[^()]*)\)', ' ', tekst)
    bez_istochnikov = re.sub(r'(?im)^\s*(?:#+\s*Кандидат\s+\d+|Ранг\s*:.*|Звено\s+\d+\s*:)', ' ', bez_istochnikov)
    bez_istochnikov = re.sub(r'(?i)различает кандидат\w*[^\n]*', ' ', bez_istochnikov)
    chuzhie = []
    for s, x in C.chisla_v_tekste(bez_istochnikov):
        if ('.' not in s and ',' not in s) and x <= 10:
            continue
        if not C.est(s, x, vse):
            chuzhie.append(s)
    if chuzhie:
        oshibki.append('числа не из таблицы чисел: %s. Числа в выводах — только из %s (или убери число)' % (
            ', '.join(sorted(set(chuzhie))), o.otn(C.put(ref))))
    for imya in c.get('operator_names') or []:
        if re.search(r'(?<!\w)%s(?!\w)' % re.escape(imya), tekst):
            oshibki.append('фамилия «%s» в выводах: оператор — кодом («оператор 1»), а причина — в системе, не в '
                           'человеке' % imya)
    if not (c.get('timeline') or {}).get('verified') and VREMENNYE.search(tekst):
        oshibki.append('вывод со связью по времени («%s»), а часы не сверены — убери его или сначала capa timeline '
                       'с опорным событием' % VREMENNYE.search(tekst).group(0))
    for s in tekst.split('\n'):
        if SKOPLENIE.search(s) and 'выпуск' not in s.lower():
            oshibki.append('скопление без доли выпуска рядом: «%s» — допиши долю выпуска из таблицы чисел' %
                           s.strip()[:90])
    if oshibki:
        raise o.vhod('кандидаты не приняты:\n' + '\n'.join('- ' + x for x in oshibki) +
                     '\nИсправь %s и выполни команду снова.' % argv[1])
    kand.sort(key=lambda k: (k['rank'], k['n']))
    pervye = [k for k in kand if k['rank'] == kand[0]['rank']]
    nichya = len(pervye) > 1
    c['candidates'] = {'list': kand, 'tie': nichya, 'cheapest': deshevaya, 'weak': slabye, 'file': argv[1]}
    c['done']['candidates'] = o.iso(o.seychas())
    sohranit(c)
    shag(akt, 5)
    A.sohranit(akt)
    t = ['Кандидаты приняты: %d. Первый по рангу: %s.' % (len(kand), ' и '.join(
        'кандидат %d — %s' % (k['n'], k['title']) for k in pervye) + (' — НИЧЬЯ, это честный ответ' if nichya else ''))]
    t += ['- ' + s for s in slabye]
    t.append('\nДальше — 8D: действия D5 (каждое разрывает звено «кандидат.звено»), D7 (системная мера%s). D6 и D8 '
             'не заполняй. Образец: %s. Затем: %s.' % (
                 '; повтор после 8D — объясни, почему прежняя мера не удержалась' if akt.get('recurrence') ==
                 'recurrence_prior_capa_failed' else '', o.kom('example 8d'), o.kom('capa 8d', ref, '-')))
    return 0, 'OK', o.rabota('\n'.join(t))


# ---------------------------------------------------------------- capa 8d

def _zveno(kand, ssylka):
    m = re.fullmatch(r'\s*(\d+)\.(\d+)\s*', str(ssylka or ''))
    if not m:
        return None, None
    k = next((x for x in kand if x['n'] == int(m.group(1))), None)
    if not k:
        return None, None
    z = next((x for x in k['links'] if x['n'] == int(m.group(2))), None)
    return k, z


def pustaya_forma(chto):
    if chto == 'D6':
        return ['Что внедрено: ____', 'Когда внедрено: ____', 'Как проверена результативность: ____',
                'Результат проверки: ____', 'Кто проверил: ____']
    return ['Дата закрытия: ____', 'Кто закрыл (подпись владельца): ____', 'Команда отмечена: ____']


def d8(argv):
    akt, c = nachat(argv, 2, 'capa 8d <акт> -')
    ref = akt['ncr_ref']
    if not c['done'].get('candidates'):
        raise o.vhod('сначала кандидаты: %s.' % o.kom('capa candidates', ref, '-'))
    d = o.chitat_vhod(argv[1], 'вход 8D', o.kom('capa 8d', argv[0], '-'))
    for k in ('d6', 'd8', 'D6', 'D8'):
        if not o.pusto(d.get(k)):
            raise o.vhod('в файле есть %s. D6 (внедрение и проверка результативности) и D8 (закрытие) пишутся '
                         'когда их сделают, с подписью человека — оставь их пустыми, программа поставит пустые формы.' % k)
    kand = c['candidates']['list']
    d5 = []
    for i, x in enumerate(d.get('d5') or [], 1):
        kk, z = _zveno(kand, x.get('breaks_link'))
        if o.pusto(x.get('action')):
            raise o.vhod('действие D5 №%d без текста.' % i)
        if not z:
            raise o.vhod('действие D5 №%d «%s» не разрывает звено (breaks_link «кандидат.звено», например «1.2»). '
                         'Без звена это изоляция (в d3_extra) или «улучшение, не корректирующее действие» (в '
                         'improvements).' % (i, x['action']))
        d5.append({'action': x['action'].strip(), 'link': '%d.%d' % (kk['n'], z['n']), 'link_text': z['text']})
    if not d5:
        raise o.vhod('нет ни одного действия D5.')
    d7 = [x for x in d.get('d7') or [] if not o.pusto(x.get('action'))]
    if not d7:
        raise o.vhod('D7 пуст: нужна системная мера, чтобы класс проблемы не вернулся.')
    if akt.get('recurrence') == 'recurrence_prior_capa_failed':
        prezhnie = set(z.get('capa_ref') for z in akt.get('related_records') or [] if z.get('fix_held') is False)
        ok = [x for x in d7 if x.get('prior_capa') in prezhnie and not o.pusto(x.get('why_not_held'))]
        if not ok:
            raise o.vhod('это повтор после 8D (%s): в D7 нужна мера со ссылкой на прежний 8D (prior_capa) и '
                         'объяснением, почему прежняя мера не удержалась (why_not_held). Повторить прежнюю меру — '
                         'самый верный способ получить отказ.' % ', '.join(sorted(x for x in prezhnie if x)))
    blok = chernovik(akt)
    c['d1'] = {'team': [s for s in d.get('team') or [] if isinstance(s, str) and s.strip()]}
    c['d5'] = d5
    c['d7'] = d7
    c['improvements'] = [s for s in d.get('improvements') or [] if isinstance(s, str)]
    c['d3_extra'] = [s for s in d.get('d3_extra') or [] if isinstance(s, str)]
    eff = effekt(akt, c, d.get('losses'))
    c['blocked'] = blok or None
    c['doc'] = sobrat_8d(akt, c, eff)
    papka = A.papka_dokumentov(ref)
    put = os.path.join(papka, '8D-черновик.md' if blok else '8D.md')
    o.pisat_tekst(put, tekst_8d(akt, c))
    c['done']['8d'] = o.iso(o.seychas())
    sohranit(c)
    lider = [k for k in kand if k['rank'] == kand[0]['rank']]
    reestr.zapisat_iz_8d(akt, {
        'eight_d_step': ('заблокирован: ' + blok) if blok else 'D1–D5 и D7 составлены; D6 и D8 — пустые формы',
        'leading_cause': 'Кандидат: ' + ' / '.join(k['title'] for k in lider) + (' (ничья)' if len(lider) > 1 else ''),
        'effekt_ref': eff['ref']})
    shag(akt, 6)
    A.sohranit(akt)
    t = []
    if blok:
        vyp = V.slovami(*V.vypustit(V.vosem_d_chernovik(akt, c), '8D %s черновик' % ref, ('html', 'pdf')),
                        chto='черновик 8D')
        t.append('8D не выпускается: %s. Кандидаты и приложение — черновиком: %s. Покажи его человеку.' % (
            blok, o.otn(put)))
        t.append('Скажи человеку: «%s».' % vyp)
        return 0, 'OK', o.rabota('\n'.join(t))
    vyp = V.slovami(*V.vypustit(V.vosem_d(akt, c), '8D %s внутренний' % ref, ('html', 'pdf')), chto='внутренний 8D')
    t.append('8D составлен: %s. D6 и D8 — пустые формы. Покажи человеку целиком.' % o.otn(put))
    t.append('Скажи человеку: «%s».' % vyp)
    t.append('Деньги брака для Co-CFO: %s — %s.' % (eff['put'], eff['slova']))
    if lider[0].get('material') and len(lider) == 1:
        t.append('\nПервый кандидат — материал поставщика, ничьей нет: поставь отметку «вина поставщика». Образец: %s. Затем: %s.' % (
            o.kom('example flag'), o.kom('capa flag', ref, '-')))
    else:
        if any(k.get('material') for k in lider):
            t.append('Материал поставщика — в ничьей за первое место: отметка «вина поставщика» не ставится, пока самая дешёвая '
                     'проверка не разведёт кандидатов.')
        else:
            mat = [k for k in kand if k.get('material')]
            if mat:
                t.append('Скажи человеку одной строкой: «Материал поставщика — кандидат %d (ранг %d), не первый: '
                         'вину поставщика не объявляем и к закупке не идём. Если самая дешёвая проверка (%s) '
                         'опровергнет первого кандидата — пересоберём кандидатов, и вопрос о поставщике встанет '
                         'снова».' % (
                             mat[0]['n'], mat[0]['rank'], c['candidates']['cheapest']))
        t.append('\nДальше — пакет для заказчика и разница с внутренним 8D: %s (просьбы убрать что-то — файлом, образец: %s).' % (
            o.kom('capa redact', ref), o.kom('example redact')))
    return 0, 'OK', o.rabota('\n'.join(t))


def usn_predpriyatiya():
    """Упрощённая система у предприятия: true / false из общего профиля (rates.vat.usn), не задано — None."""
    for put in (os.path.join(o.BAZA, '_Моды', 'enterprise', 'profile.json'), os.path.join('.enterprise', 'profile.json')):
        if os.path.isfile(put):
            try:
                with open(put, encoding='utf-8-sig') as f:
                    usn = (((json.load(f).get('rates') or {}).get('vat')) or {}).get('usn')
            except (OSError, ValueError, AttributeError):
                return None
            return usn if isinstance(usn, bool) else None
    return None


def effekt(akt, c, poteri):
    """Деньги брака для Co-CFO: только поле договора, в пакет заказчику не попадает. Сумма — себестоимость, без НДС:
    НДС к потерям не начисляется (stavka и summa НДС — null), УСН — из профиля предприятия, не задано — null."""
    ref = akt['ncr_ref']
    zapis = {'contract': 'ncr-effect', 'contract_version': o.KONTRAKT_NCR, 'istochnik': 'akt:%s' % ref,
             'site': akt['site'], 'vid': 'poteri_brak', 'summa': None, 'currency': 'RUB',
             'summa_ne_menee': bool(akt.get('qty_suspect_is_minimum')),
             'nds': {'stavka': None, 'summa': None, 'usn': usn_predpriyatiya()},
             'data': akt['found_at'][:10], 'sostoyanie': 'ocenka', 'osnova': None,
             'chisla_ref': o.otn(C.put(ref))}
    if isinstance(poteri, dict) and o.chislo(poteri.get('cost_per_unit')) is not None and \
            not o.pusto(poteri.get('basis')) and not o.pusto(poteri.get('source_ref')):
        cena = o.chislo(poteri['cost_per_unit'])
        zapis['summa'] = round(akt['qty_suspect'] * cena, 2)
        zapis['osnova'] = '%s %s × %s ₽ (%s; %s)' % (o.ch(akt['qty_suspect']), akt['uom'], o.ch(cena, 2),
                                                     poteri['basis'], poteri['source_ref'])
        slova = '%s%s ₽ без НДС, оценка' % ('не менее ' if zapis['summa_ne_menee'] else '', o.ch(zapis['summa'], 2))
    else:
        zapis['osnova'] = 'брак в рублях не оценён: нет себестоимости до операции обнаружения с основой и источником'
        slova = 'брак в рублях не оценён (нет правила предприятия: плановая или фактическая себестоимость)'
    put = os.path.join(o.papka('effekt'), 'akt-%s.json' % o.imya_fayla(ref))
    o.pisat_json(put, zapis)
    return {'ref': 'effekt/akt-%s.json' % ref, 'put': o.otn(put), 'slova': slova, 'zapis': zapis}


def sobrat_8d(akt, c, eff):
    """8D как список записей {mesto, text, kat}: kat — что редактура уберёт по умолчанию."""
    D = []

    def dob(mesto, text, kat=None):
        D.append({'mesto': mesto, 'text': text, 'kat': kat})

    rc = akt.get('requirement_cited') or {}
    for s in c['d1']['team'] or ['состав предлагает владелец качества']:
        dob('D1', s, 'люди' if naruzhu.familii([s]) and ',' in s else None)
    dob('D1', 'Нашёл: %s.' % akt['found_by'])
    dob('D2', 'Деталь %s, %s; заказ %s; партия %s.' % (
        akt['part_number'], A.redakciya_chertezha(akt.get('part_revision')), akt.get('production_wo') or 'не указан',
        akt.get('lot_number') or 'не указана'))
    dob('D2', 'Что нашли: %s (%s).' % (akt['condition_found'].rstrip('.'), o.kratko(akt['found_at'])))
    if rc:
        dob('D2', 'Требование: %s, %s — %s.' % (rc['document'], rc['locator'], A.trebovanie_slovami(rc)))
    dob('D2', 'Под подозрением: %s %s. %s' % (A.kolvo(akt), akt['uom'], akt['scope_reasoning']))
    if eff['zapis']['summa'] is not None:
        dob('D2', 'Оценка потерь (внутреннее): %s.' % eff['slova'], 'деньги')
    for m in akt['containment']:
        dob('D3', '%s%s: %s — %s.' % (reestr.MESTA[m['location']], ' (%s)' % m['customer'] if m.get('customer') else '',
                                      A.kolichestvo_v_meste(m), m['action']))
    if akt.get('escape_possible'):
        dob('D3', 'Открыто: проверка отгрузки — %s.' % akt['verify_shipment_action'])
    for s in c['d3_extra']:
        dob('D3', s)
    kand = c['candidates']['list']
    lider = [k for k in kand if k['rank'] == kand[0]['rank']]
    if len(lider) > 1:
        dob('D4', 'Ничья за первое место: %s. Данные пока не различают кандидатов.' % ', '.join(
            'кандидат %d — %s' % (k['n'], k['title']) for k in lider))
    for k in kand:
        dob('D4', 'Кандидат %d (ранг %d) — %s.' % (k['n'], k['rank'], k['title']))
        for z in k['links']:
            dob('D4', 'Звено %d.%d: %s. За: %s. Против: %s.' % (k['n'], z['n'], z['text'], z['for'] or 'нет — слабое '
                                                                'место цепочки', z['against'] or 'не найдено'))
        dob('D4', 'Подтвердит: %s. Опровергнет: %s.' % (k['confirm'], k['kill']))
    dob('D4', 'Самая дешёвая различающая проверка: %s.' % c['candidates']['cheapest'])
    dob('D4', 'Повтор: %s.' % recurrence.SLOVA[akt['recurrence']])
    for z in akt.get('related_records') or []:
        dob('D4', 'Прежний акт %s от %s: %s; 8D %s.' % (z['ref'], z.get('date') or '—', z['what_matched'],
                                                       z.get('capa_ref') or 'нет'),
            None if z.get('fix_held') is False else 'посторонние акты')
    for x in c['d5']:
        dob('D5', '%s — разрывает звено %s «%s».' % (x['action'], x['link'], x['link_text']))
    for s in c['improvements']:
        dob('D5', 'Улучшение, не корректирующее действие: %s.' % s)
    for s in pustaya_forma('D6'):
        dob('D6', s)
    for x in c['d7']:
        tx = x['action'].strip().rstrip('.') + '.'
        if x.get('prior_capa'):
            tx += ' Повтор после %s: почему прежняя мера не удержалась — %s.' % (x['prior_capa'],
                                                                                 x.get('why_not_held', '').strip())
        dob('D7', tx)
    for s in pustaya_forma('D8'):
        dob('D8', s)
    return D


NAZVANIYA = {'D1': 'D1. Команда', 'D2': 'D2. Описание проблемы', 'D3': 'D3. Сдерживающие меры',
             'D4': 'D4. Причина (кандидаты с рангом)', 'D5': 'D5. Корректирующие действия',
             'D6': 'D6. Внедрение и проверка результативности — заполняется, когда внедрят',
             'D7': 'D7. Предупреждение повторения', 'D8': 'D8. Закрытие — подпись владельца'}


def prilozhenie(akt, c):
    t_ch = C.zagruzit(akt['ncr_ref'])
    t = ['## Приложение: таблица чисел и проверки', '', 'Свежесть источников:']
    t += ['- %s: %s' % kv for kv in t_ch.get('svezhest', {}).items()] or ['- выгрузки не читались']
    tl = c.get('timeline')
    if tl:
        t.append('- шкала: пояс %s; граница суток %s; %s' % (tl['zone'], tl.get('day_start') or 'не задана',
                                                              tl.get('night_shift_rule') or 'правило ночной смены не задано'))
        for z in tl.get('orders') or []:
            t.append('- заказ %s на шкале: %s' % (z['order'], z['label']))
        for s in tl.get('sources') or []:
            if s.get('zone_unknown'):
                t.append('- источник «%s»: пояс не известен — связь по времени с ним не строилась' % s['name'])
    t += ['', C.tablica_md(t_ch), '', 'Проверки без находок:']
    t += ['- %s' % x for v in t_ch.get('chistye', {}).values() for x in v] or ['- нет']
    t += ['', 'Не смогли запустить:']
    t += ['- %s: %s' % kv for kv in t_ch.get('ne_zapushcheny', {}).items()] or ['- нет']
    return t


def tekst_8d(akt, c):
    t = ['# 8D по акту %s%s' % (akt['ncr_ref'], ' — ЧЕРНОВИК: ' + c['blocked'] if c.get('blocked') else ''), '',
         'Форма — восемь дисциплин; шаблон предприятия или заказчика не задан — использована стандартная форма.', '']
    for mesto in ('D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8'):
        if c.get('blocked') and mesto not in ('D4',):
            continue
        t += ['## ' + NAZVANIYA[mesto], '']
        t += ['- ' + z['text'] for z in c['doc'] if z['mesto'] == mesto]
        t.append('')
    return '\n'.join(t + prilozhenie(akt, c))


# ---------------------------------------------------------------- capa flag

def inn_veren(inn):
    if not re.fullmatch(r'\d{10}|\d{12}', inn or ''):
        return False
    c = [int(x) for x in inn]
    if len(c) == 10:
        return c[9] == sum(a * b for a, b in zip(c, (2, 4, 10, 3, 5, 9, 4, 6, 8))) % 11 % 10
    k1 = sum(a * b for a, b in zip(c, (7, 2, 4, 10, 3, 5, 9, 4, 6, 8))) % 11 % 10
    k2 = sum(a * b for a, b in zip(c, (3, 7, 2, 4, 10, 3, 5, 9, 4, 6, 8))) % 11 % 10
    return c[10] == k1 and c[11] == k2


def flag(argv):
    akt, c = nachat(argv, 2, 'capa flag <акт> -')
    ref = akt['ncr_ref']
    if not c['done'].get('8d'):
        raise o.vhod('сначала 8D: %s.' % o.kom('capa 8d', ref, '-'))
    kand = c['candidates']['list']
    lider = [k for k in kand if k['rank'] == kand[0]['rank']]
    if len(lider) > 1:
        raise o.vhod('первое место — ничья (%s): отметка «вина поставщика» не ставится. Сначала самая дешёвая проверка: %s.' % (
            ', '.join('кандидат %d' % k['n'] for k in lider), c['candidates']['cheapest']))
    if not lider[0].get('material'):
        raise o.vhod('первый кандидат — не материал поставщика («Материал поставщика: нет»): отметка «вина поставщика» не ставится.')
    d = o.chitat_vhod(argv[1], 'вход отметки «вина поставщика»', o.kom('capa flag', argv[0], '-'))
    if d.get('determination') not in ('supplier_caused', 'supplier_contributing', 'not_supplier_caused'):
        raise o.vhod('determination — supplier_caused, supplier_contributing или not_supplier_caused.')
    if d.get('confidence') not in ('high', 'medium', 'low'):
        raise o.vhod('confidence — high, medium или low.')
    inn = re.sub(r'\D', '', str(d.get('supplier_inn') or ''))
    if not inn_veren(inn):
        raise o.vhod('ИНН поставщика «%s» неверен (10 или 12 цифр, контрольные разряды не сходятся).' %
                     d.get('supplier_inn'))
    for k in ('supplier_name',):
        if o.pusto(d.get(k)):
            raise o.vhod('нет поля «%s».' % k)
    za = [s for s in d.get('evidence_for') or [] if isinstance(s, str) and s.strip()]
    if not za:
        raise o.vhod('нет доводов «за» (evidence_for), каждый — с источником.')
    if 'evidence_against' not in d or not isinstance(d['evidence_against'], list):
        raise o.vhod('нет поля evidence_against (списком). Пусть пустой — но поле есть: поставщика не обвиняют по '
                     'половине картины.')
    rev = d.get('part_revision') or akt.get('part_revision')
    if o.pusto(rev):
        raise o.vhod('нет извещения детали (part_revision): без него запрос поставщику не сверить — стоп.')
    kl = c.get('cluster') or {}
    fl = {'contract_version': o.CONTRACT_VERSION, 'site': akt['site'], 'determination': d['determination'],
          'confidence': d['confidence'], 'is_leading_candidate': True,
          'competing_candidates': ['Кандидат %d (ранг %d): %s' % (k['n'], k['rank'], k['title'])
                                   for k in kand if k is not lider[0]],
          'ncr_ref': ref, 'capa_ref': c['capa_ref'], 'part_number': akt['part_number'],
          'part_number_verbatim': akt.get('part_number_verbatim'), 'part_revision': rev,
          'lot_number': akt.get('lot_number'), 'lot_number_verbatim': akt.get('lot_number_verbatim'),
          'supplier_inn': inn, 'supplier_name': d['supplier_name'].strip(),
          'purchase_doc': d.get('purchase_doc') or None, 'received_at': d.get('received_at') or None,
          'qty_affected': o.chislo(d.get('qty_affected')) if d.get('qty_affected') is not None else akt['qty_suspect'],
          'uom': akt['uom'], 'evidence_for': za,
          'evidence_against': [s for s in d['evidence_against'] if isinstance(s, str) and s.strip()],
          'lot_clustering_observed': kl.get('lot_clustering_observed'), 'recurrence': akt.get('recurrence'),
          'escape_occurred': bool(akt.get('escape_occurred')), 'escape_detected_at': akt.get('escape_detected_at'),
          'determination_made_at': o.iso(o.seychas_v(akt)), 'approval_state': 'draft', 'approved_by': None,
          'approved_at': None}
    c['flag'] = fl
    put = os.path.join(o.papka('флаги'), 'flag-%s.json' % o.imya_fayla(ref))
    o.pisat_json(put, fl)
    c['flag_file'] = o.otn(put)
    sohranit(c)
    reestr.zapisat_iz_8d(akt, {'supplier_caused': True})
    punkty = [
        ('определение', '%s, уверенность %s, первый кандидат: %s.' % (
            {'supplier_caused': 'вина поставщика', 'supplier_contributing': 'поставщик причастен',
             'not_supplier_caused': 'не вина поставщика'}[fl['determination']],
            {'high': 'высокая', 'medium': 'средняя', 'low': 'низкая'}[fl['confidence']], lider[0]['title'])),
        ('конкурирующие причины', '\n'.join('- ' + s for s in fl['competing_candidates']) or 'других кандидатов нет'),
        ('доводы за', '\n'.join('- ' + s for s in fl['evidence_for'])),
        ('доводы против', '\n'.join('- ' + s for s in fl['evidence_against']) or 'доводов против не найдено'),
    ]
    akt['chain']['pending_gate'] = {'name': 'flag', 'items': punkty}
    akt['chain'].update({'paused_at_step': 6, 'waiting_on': vorota.IMENA['flag']})
    A.sohranit(akt)
    return 0, 'OK', o.rabota(
        'Отметка «вина поставщика» поставлена черновиком: %s. Скажи человеку одной строкой: «Время определения вины — '
        'средняя из трёх отметок (выход к заказчику → определение → запрос поставщикам), задним числом не '
        'восстанавливается». Покажи человеку отметку: определение, конкурентов, доводы за и против. Когда прочитал — %s: '
        'программа спросит подтверждение владельца по одному пункту.' % (c['flag_file'], o.kom('next', ref)))


# ---------------------------------------------------------------- capa redact

def _adresat(akt, d):
    vse = list(akt.get('affected_customers') or []) + list(akt.get('possible_customers') or [])
    if d.get('customer'):
        return d['customer'].strip()
    if len(vse) == 1:
        return vse[0]
    if not vse:
        zak = [m['customer'] for m in akt['containment'] if m.get('customer')]
        if len(set(zak)) == 1:
            return zak[0]
    raise o.vhod('для кого пакет? Укажи «customer» в файле просьб (заказчики акта: %s). Один пакет — один '
                 'заказчик.' % (', '.join(vse) or 'не названы'))


def _zashchishcheno(akt, tekst):
    """Что убрать нельзя: повтор, требование, измерение, количество — это не редактура, а искажение."""
    t = tekst.lower()
    if 'повтор' in t or 'прежн' in t:
        return 'повтор остаётся: убрать его — искажение, а не редактура'
    for z in akt.get('related_records') or []:
        if z.get('fix_held') is False and (z['ref'].lower() in t or (z.get('capa_ref') or '#').lower() in t):
            return 'повтор остаётся: убрать его — искажение, а не редактура'
    rc = akt.get('requirement_cited') or {}
    for v in (rc.get('stated_value'), rc.get('characteristic')):
        if v and v.lower() in t:
            return 'нарушенное требование остаётся у заказчика'
    if 'подозрени' in t or 'количеств' in t:
        return 'количество под подозрением остаётся у заказчика'
    return ''


def _zamena(nov, kont, drugie, c):
    """Обезличивание строки для заказчика: другие заказчики, поставщик, люди по имени, операторы."""
    prich = []
    for imya in kont['zakazchiki']:
        if imya in drugie and imya in nov:
            nov = nov.replace(imya, 'другой заказчик')
            prich.append('другие заказчики')
    for p in kont['postavshchiki']:
        if p and p in nov:
            nov = nov.replace(p, 'поставщик материала')
            prich.append('поставщик')
    for f in kont['lyudi']:
        if re.search(r'(?<!\w)%s(?!\w)' % re.escape(f), nov):
            nov = re.sub(r'(?<!\w)%s(?!\w)' % re.escape(f), 'сотрудник', nov)
            prich.append('люди')
    for f in c.get('operator_names') or []:
        if f in nov:
            nov = nov.replace(f, 'оператор')
            prich.append('люди')
    return nov, prich


def sobrat_paket(akt, c, adresat, zhurnal, kont=None):
    """Разница и пакет для заказчика из записей 8D; chisto(текст) — то же правило для любой строки документа:
    деньги, посторонние акты и убранное по просьбе — None, остальное обезличено."""
    kont = kont or A.kontekst_naruzhu(akt, c)
    drugie = [z for z in kont['zakazchiki'] if z != adresat]
    raznica, paket = [], []
    for z in c['doc']:
        tx = z['text']
        pochemu = z['kat']
        if pochemu == 'деньги' or (pochemu is None and naruzhu.DENGI.search(tx)):
            raznica.append((z['mesto'], tx, '— (убрано)', 'деньги'))
            continue
        if pochemu == 'посторонние акты':
            raznica.append((z['mesto'], tx, '— (убрано)', 'посторонние акты'))
            continue
        prosba = next((p for p in zhurnal if not p['refused'] and p['what'].lower() in tx.lower()), None)
        if prosba:
            prosba['applied'] = True
            raznica.append((z['mesto'], tx, '— (убрано)', 'по просьбе: %s' % prosba['who']))
            continue
        nov, prich = tx, []
        if pochemu == 'люди':
            nov = tx.split(',', 1)[1].strip() if ',' in tx else 'участник команды'
            prich.append('люди')
        nov, pr2 = _zamena(nov, kont, drugie, c)
        prich += pr2
        if nov != tx:
            raznica.append((z['mesto'], tx, nov, ', '.join(sorted(set(prich)))))
        paket.append({'mesto': z['mesto'], 'text': nov})

    def chisto(s):
        s = (s or '').strip()
        if not s or naruzhu.DENGI.search(s):
            return None
        if any(naruzhu._nayti(a, s) for a in kont['chuzhie_akty']):
            return None
        if any(not p['refused'] and p['what'].lower() in s.lower() for p in zhurnal):
            return None
        return _zamena(s, kont, drugie, c)[0]
    return raznica, paket, chisto


def vypustit_paket(akt, c):
    """Пакет 8D заказчику в новом виде — в «Документы/Качество»: HTML, PDF, DOCX. Наружная проверка — та же, что у
    пакета-записи; не прошла — документ не выпускается."""
    pak = c.get('pack') or {}
    kont = A.kontekst_naruzhu(akt, c)
    _, paket, chisto = sobrat_paket(akt, c, pak['customer'], [dict(x) for x in pak.get('log') or []], kont)
    doc = V.vosem_d(akt, c, chisto=chisto, paket=paket, vnutr=False, adresat=pak['customer'])
    nahodki = V.proverit_naruzhu(doc, 'Пакет 8D по акту %s для %s' % (akt['ncr_ref'], pak['customer']), kont)
    if nahodki:
        raise o.vhod('пакет 8D в новом виде не прошёл проверку перед отправкой: ' + '; '.join(nahodki))
    return V.slovami(*V.vypustit(doc, '8D %s для заказчика' % akt['ncr_ref'], ('html', 'pdf', 'docx')),
                     chto='пакет 8D для заказчика')


def redact(argv):
    akt, c = nachat(argv, 1, 'capa redact <акт> [-]')
    ref = akt['ncr_ref']
    d = o.chitat_vhod(argv[1], 'вход просьб', o.kom('capa redact', argv[0], '-')) if len(argv) > 1 else {}
    zhurnal = []
    for x in d.get('requests') or []:
        kto = (x.get('who') or 'не назвал').strip()
        chto = (x.get('remove') or '').strip()
        if not chto:
            continue
        pochemu = _zashchishcheno(akt, chto)
        zhurnal.append({'who': kto, 'what': chto, 'refused': bool(pochemu), 'why': pochemu})
    papka = A.papka_dokumentov(ref)
    if not c['done'].get('8d') or c.get('blocked'):
        put = os.path.join(papka, 'журнал-ожидающей-редактуры.md')
        t = ['# Журнал ожидающей редактуры — акт %s' % ref, '',
             'Пакет для заказчика заблокирован: %s.' % (c.get('blocked') or '8D ещё не составлен'), '',
             '| Кто просил | Что убрать | Решение | Почему |', '|---|---|---|---|']
        t += ['| %s | %s | %s | %s |' % (z['who'], z['what'], 'отказ' if z['refused'] else 'ждёт пакета',
                                         z['why'] or '—') for z in zhurnal]
        c['pending_redaction_log'] = zhurnal
        sohranit(c)
        o.pisat_tekst(put, '\n'.join(t))
        return 0, 'OK', o.rabota('Пакет заблокирован — записан журнал ожидающей редактуры: %s. Покажи его '
                                 'человеку.' % o.otn(put))
    zhurnal = (c.get('pending_redaction_log') or []) + zhurnal
    adresat = _adresat(akt, d)
    kont = A.kontekst_naruzhu(akt, c)
    raznica, paket, _ = sobrat_paket(akt, c, adresat, zhurnal, kont)
    raznica.append(('Приложение', 'таблица чисел, группировка по сменам, операторам и станкам, шкала времени',
                    '— (не входит в пакет)', 'внутренние данные процесса'))
    for p in zhurnal:
        if not p['refused'] and not p.get('applied'):
            p['why'] = 'в документе такого текста нет — нечего убирать'
    t = ['# Пакет 8D для заказчика — акт %s' % ref, '',
         'Отправляет человек сам, после утверждения разницы владельцем качества.', '',
         '=== Пакет 8D по акту %s для %s — МОЖНО ОТПРАВЛЯТЬ ===' % (ref, adresat), '']
    for mesto in ('D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8'):
        t += [NAZVANIYA[mesto]] + ['- ' + z['text'] for z in paket if z['mesto'] == mesto] + ['']
    t.append('=== КОНЕЦ ===')
    tekst = '\n'.join(t)
    _, nahodki = naruzhu.proverit(tekst, dict(kont, zakazchiki=kont['zakazchiki']))
    if nahodki:
        raise o.vhod('пакет не прошёл проверку перед отправкой:\n' + '\n'.join('- ' + n for n in nahodki) +
                     '\nПроверь просьбы и записи 8D; убрать повтор нельзя.')
    put_p = os.path.join(papka, 'пакет-заказчику.md')
    o.pisat_tekst(put_p, tekst)
    r = ['# Разница: внутренний 8D → пакет для заказчика, акт %s' % ref, '',
         'Утверждается разница, а не чистая версия: по чистой не видно, что убрано.', '',
         '| Место | Внутреннее | Для заказчика | Почему |', '|---|---|---|---|']
    r += ['| %s | %s | %s | %s |' % x for x in raznica] or ['| — | без изменений | — | — |']
    r += ['', '## Журнал просьб и отказов', '', '| Кто просил | Что убрать | Решение | Почему |', '|---|---|---|---|']
    r += ['| %s | %s | %s | %s |' % (z['who'], z['what'], 'отказ' if z['refused'] else
                                     ('убрано' if z.get('applied') else 'не найдено'), z['why'] or '—')
          for z in zhurnal] or ['| — | просьб не было | — | — |']
    put_r = os.path.join(papka, 'разница.md')
    o.pisat_tekst(put_r, '\n'.join(r))
    c['pack'] = {'customer': adresat, 'file': o.otn(put_p), 'diff': o.otn(put_r), 'approval_state': 'draft',
                 'approved_by': None, 'approved_at': None, 'log': zhurnal}
    vypusk = vypustit_paket(akt, c)
    c['done']['redact'] = o.iso(o.seychas())
    sohranit(c)
    shag(akt, 7)
    kategorii = {}
    for x in raznica:
        for k in x[3].split(', '):
            kategorii.setdefault(k, []).append(x)
    punkty = [('убрано или заменено: %s' % k, '\n'.join('- %s: «%s» → «%s»' % (x[0], x[1][:160], x[2][:160])
                                                       for x in v)) for k, v in kategorii.items()]
    otk = [z for z in zhurnal if z['refused']]
    if otk:
        punkty.append(('отказано в просьбах', '\n'.join('- %s просил убрать «%s» — отказ: %s' % (
            z['who'], z['what'], z['why']) for z in otk)))
    if not punkty:
        punkty.append(('разница', 'внутренний 8D и пакет совпадают: убирать нечего'))
    akt['chain']['pending_gate'] = {'name': 'gate2', 'items': punkty}
    akt['chain'].update({'paused_at_step': 7, 'waiting_on': vorota.IMENA['gate2']})
    A.sohranit(akt)
    return 0, 'OK', o.rabota(
        'Пакет для заказчика «%s» и разница записаны. Покажи человеку разницу целиком (%s), затем пакет (%s). '
        'Утверждается разница, а не чистая версия. Когда прочитал — %s: программа спросит подтверждение по '
        'одному пункту. Пакет отправляет человек сам. Скажи человеку: «%s, черновиком до утверждения разницы».' % (
            adresat, o.otn(put_r), o.otn(put_p), o.kom('next', ref), vypusk))
