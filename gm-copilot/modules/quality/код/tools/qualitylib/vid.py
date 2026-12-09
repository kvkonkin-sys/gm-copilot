# -*- coding: utf-8 -*-
"""Документы качества для людей — в новом виде набора (отрисовщик oformlenie, копия общего): уведомление заказчику,
акт о несоответствии, 8D внутренний и пакет 8D для заказчика. Каждый — в видимую папку рабочей папки
«Документы/Качество»: HTML всегда, PDF печатью браузера (нет браузера — причина словами), DOCX — для того, что правят
руками (уведомление, пакет 8D).

Записи программы (json, md с блоком «МОЖНО ОТПРАВЛЯТЬ») остаются в своей папке: их читают проверка и стенд. Здесь
только вид. Все выводы на странице — из записи кодом: сколько замеров вне допуска, насколько позже срока, сколько
версий причины; нет данных — нет и вывода.
"""
import datetime
import json
import os
import re

from qualitylib import akt as A
from qualitylib import naruzhu
from qualitylib import obshchee as o
from qualitylib import oformlenie as of
from qualitylib import reestr

VID = 'Качество'
GDE = {'installed_at_customer': 'у вас, уже в изделиях', 'at_customer': 'у вас, получено', 'in_transit': 'в пути к вам',
       'wip_at_machine': 'у станка, незавершённое производство', 'finished_goods': 'склад готовой продукции'}
GDE_KRATKO = {'installed_at_customer': 'в изделиях', 'at_customer': 'у вас', 'in_transit': 'в пути',
              'wip_at_machine': 'у станка', 'finished_goods': 'на складе'}
GDE_VNUTR = {'installed_at_customer': 'у заказчика, в изделиях', 'at_customer': 'у заказчика',
             'in_transit': 'в пути к заказчику', 'wip_at_machine': 'у станка', 'finished_goods': 'на складе'}


# ---------------------------------------------------------------- общее

def profil():
    """Профиль предприятия (договор enterprise-profile): название и кто подписывает. Нет — пусто, без догадок."""
    for put in (os.path.join(o.BAZA, '_Моды', 'enterprise', 'profile.json'), os.path.join('.enterprise', 'profile.json')):
        if os.path.isfile(put):
            try:
                with open(put, encoding='utf-8-sig') as f:
                    d = json.load(f)
                return d if isinstance(d, dict) else {}
            except (OSError, ValueError):
                return {}
    return {}


def podpis(pr):
    """«Сидоренко Олег Викторович, начальник производства» → («Начальник производства», «О. В. Сидоренко»)."""
    s = (pr.get('filled_by') or '').strip()
    if not s:
        return None
    imya, _, dolzh = s.partition(',')
    slova = imya.split()
    fio = imya.strip()
    if len(slova) >= 2 and all(re.fullmatch(r'[А-ЯЁA-Z][а-яёa-z-]+', x) for x in slova[:3]):
        fio = '%s %s' % (' '.join(x[0] + '.' for x in slova[1:3]), slova[0])
    return (o.zaglavnaya(dolzh.strip()), fio)


def dlitelnost(minut):
    """Минуты → «1 сутки 20 часов», «6 часов 17 минут»."""
    sut, ost = divmod(int(minut), 24 * 60)
    chas, mi = divmod(ost, 60)
    chasti = []
    if sut:
        chasti.append('%d %s' % (sut, of.forma(sut, 'сутки', 'суток', 'суток')))
    if chas:
        chasti.append('%d %s' % (chas, of.forma(chas, 'час', 'часа', 'часов')))
    if mi and not sut:
        chasti.append('%d %s' % (mi, of.forma(mi, 'минуту', 'минуты', 'минут')))
    return ' '.join(chasti) or '1 минуту'


def minut_posle(akt, srok):
    if not srok:
        return 0
    if isinstance(srok, str):
        srok = datetime.datetime.fromisoformat(srok)
    return int((o.seychas_v(akt) - srok).total_seconds() // 60)


def vremya(dt):
    """«2026-12-05T14:30:00+04:00» → «05.12.2026 14:30» (пояс площадки — как записан)."""
    if not dt:
        return ''
    if isinstance(dt, str):
        dt = datetime.datetime.fromisoformat(dt)
    return dt.strftime('%d.%m.%Y %H:%M')


def zamery(akt):
    """Замеры одной характеристики (первой записанной) и сколько из них вне допуска."""
    m = [x for x in akt.get('measurements') or [] if isinstance(x.get('measured'), (int, float))
         and isinstance(x.get('lower'), (int, float)) and isinstance(x.get('upper'), (int, float))]
    if not m:
        return None
    har = m[0]['characteristic']
    m = [x for x in m if x['characteristic'] == har and x['lower'] == m[0]['lower'] and x['upper'] == m[0]['upper']]
    vne = [x for x in m if not x['lower'] <= x['measured'] <= x['upper']]
    return {'har': har, 'niz': m[0]['lower'], 'verh': m[0]['upper'], 'uom': m[0].get('uom') or 'мм', 'vse': m, 'vne': vne,
            'znakov': max([_znakov(x['measured']) for x in m] + [_znakov(m[0]['lower']), _znakov(m[0]['upper'])])}


def _znakov(x):
    s = ('%.6f' % x).rstrip('0')
    return len(s.split('.')[1]) if '.' in s else 0


def _znakov_zamerov(akt):
    z = zamery(akt)
    return z['znakov'] if z else 3


def kavychki(imya):
    """«АО «Волжский агрегат»» не пишем: имя с кавычками — как есть, без — в кавычках."""
    return imya if '«' in (imya or '') else '«%s»' % imya


def provereno(akt):
    """Сколько деталей проверено — словами находки («проверено 20 шт»); не сказано — None."""
    m = re.search(r'проверен\w*\s+(\d+)\s*(?:шт|дет)', akt.get('condition_found') or '', re.I)
    return int(m.group(1)) if m else None


def imya_haraktetistiki(har):
    """«Диаметр 25H7» → «25H7» для подписи поля допуска; без обозначения — как есть."""
    m = re.search(r'\d+(?:[.,]\d+)?\s*[A-Za-z]{1,2}\d{1,2}', har or '')
    return m.group(0).replace(' ', '') if m else (har or '')


def blok_dopuska(akt, z, vnutr=False):
    """Поле допуска и замеры; квадраты проверенных деталей — если находка назвала, сколько проверено."""
    prov = provereno(akt)
    vne_sht = int(akt['qty_found']) if isinstance(akt.get('qty_found'), (int, float)) else len(z['vne'])
    d = {'velichina': z['har'], 'ed': z['uom'], 'niz': z['niz'], 'verh': z['verh'], 'imya': imya_haraktetistiki(z['har']),
         'znakov': z['znakov'], 'zamery': [('замер %d' % i, x['measured']) for i, x in enumerate(z['vse'], 1)]}
    podp = []
    if prov and vne_sht <= prov:
        d['proshli'], d['vne'] = prov, vne_sht
        podp.append('Проверено %d %s, вне допуска %d.' % (prov, of.forma(prov, 'деталь', 'детали', 'деталей'), vne_sht))
    if z['vne']:
        nad = [x['measured'] - z['verh'] for x in z['vne'] if x['measured'] > z['verh']]
        pod = [z['niz'] - x['measured'] for x in z['vne'] if x['measured'] < z['niz']]
        for spisok, slovo in ((nad, 'над верхней границей'), (pod, 'под нижней границей')):
            if spisok:
                a, b = min(spisok), max(spisok)
                rz = of.chislo(a, z['znakov'], False) if abs(a - b) < 1e-12 else 'от %s до %s' % (
                    of.chislo(a, z['znakov'], False), of.chislo(b, z['znakov'], False))
                podp.append('%s — %s %s %s.' % ('Превышение' if slovo.startswith('над') else 'Недобор', rz, z['uom'], slovo))
    if vnutr:
        pribory = sorted(set(x.get('gage') or '' for x in z['vse']) - {''})
        if pribory:
            podp.append('Прибор: %s.' % ', '.join(pribory))
    if podp:
        d['podpis'] = ' '.join(podp)
    return ('dopusk', d)


RODIT = {1: 'одной', 2: 'двух', 3: 'трёх', 4: 'четырёх', 5: 'пяти', 6: 'шести', 7: 'семи', 8: 'восьми',
         9: 'девяти', 10: 'десяти'}


def upd_postavki(akt, zak=None):
    """«УПД № 1184 от 03.12.2026» — документ поставки из записи мест «у заказчика»; не назван — None."""
    for m in akt.get('containment') or []:
        if m.get('location') == 'at_customer' and (zak is None or m.get('customer') == zak):
            r = re.search(r'УПД\s*№\s*[\w/-]+(?:\s+от\s+\d{2}\.\d{2}\.\d{4})?', m.get('source_ref') or '')
            if r:
                return r.group(0)
    return None


def sut_otkloneniya(akt, z, postavka=None):
    """Одна фраза о том, что не так, из замеров: «Диаметр 25H7 у деталей ВА.301.015 из поставки по УПД № 1184
    больше допуска: из 20 проверенных деталей у трёх — 25,026–25,030 мм при верхней границе 25,021 мм»."""
    if not z or not z['vne']:
        return '%s.' % akt['condition_found'].rstrip('.')
    bolshe = all(x['measured'] > z['verh'] for x in z['vne'])
    menshe = all(x['measured'] < z['niz'] for x in z['vne'])
    kak = 'больше допуска' if bolshe else 'меньше допуска' if menshe else 'вне допуска'
    vals = sorted(x['measured'] for x in z['vne'])
    rz = of.chislo(vals[0], z['znakov'], False) if len(set(vals)) == 1 else '%s–%s' % (
        of.chislo(vals[0], z['znakov'], False), of.chislo(vals[-1], z['znakov'], False))
    granica = ('при верхней границе %s %s' % (of.chislo(z['verh'], z['znakov'], False), z['uom']) if bolshe else
               'при нижней границе %s %s' % (of.chislo(z['niz'], z['znakov'], False), z['uom']) if menshe else
               'при допуске %s…%s %s' % (of.chislo(z['niz'], z['znakov'], False), of.chislo(z['verh'], z['znakov'], False),
                                        z['uom']))
    prov = provereno(akt)
    vne_sht = int(akt['qty_found']) if isinstance(akt.get('qty_found'), (int, float)) else len(z['vne'])
    if prov and vne_sht <= prov:
        detaley = of.forma(prov, 'проверенной детали', 'проверенных деталей', 'проверенных деталей')
        if vne_sht == len(z['vne']):     # замер у каждой детали вне допуска — «у трёх — 25,026–25,030 мм»
            skolko = 'из %d %s у %s' % (prov, detaley, RODIT.get(vne_sht, str(vne_sht)))
        else:                            # замеров меньше, чем деталей вне допуска, — числа не приписываем всем
            skolko = 'из %d %s вне допуска %d, %s' % (prov, detaley, vne_sht, 'замер' if len(z['vne']) == 1 else 'замеры')
    else:
        n = len(z['vne'])
        skolko = '%s вне допуска' % of.skolko(n, 'замер', 'замера', 'замеров')
    return '%s у деталей %s%s %s: %s — %s %s %s.' % (z['har'], akt['part_number'],
                                                      ' из поставки по %s' % postavka if postavka else '', kak, skolko,
                                                      rz, z['uom'], granica)


def trebovanie_naruzhu(rc):
    """Требование для заказчика: документ без пометки, откуда он взят («(архив ОГТ, со слов …)» — отправителю),
    характеристика со строчной: «чертёж ВА.301.015, изм. 2, лист 1, вид А: диаметр 25H7 25,000…25,021 мм»."""
    dok = re.sub(r'\s*\([^()]*\)', '', rc.get('document') or '').strip()
    har = A.trebovanie_slovami(rc)
    return '%s, %s: %s' % (dok[:1].lower() + dok[1:], rc.get('locator') or '', har[:1].lower() + har[1:])


def otkuda_trebovanie(rc):
    """«Чертёж ВА.301.015, изм. 2 — архив ОГТ, со слов начальника производства.» — отправителю."""
    m = re.search(r'\(([^()]*)\)', rc.get('document') or '')
    return '%s — %s.' % (re.sub(r'\s*\([^()]*\)', '', rc['document']).strip(), m.group(1)) if m else ''


RODIT_DOK = {'рекламация': 'рекламации', 'выгрузка': 'выгрузки', 'накладная': 'накладной', 'письмо': 'письма',
             'акт': 'акта', 'журнал': 'журнала', 'протокол': 'протокола', 'отчёт': 'отчёта', 'запись': 'записи'}


def iz_dokumentov(osn):
    """«рекламация ВА-Р-118; УПД № 1184 от 03.12.2026» → «из рекламации ВА-Р-118 и УПД № 1184 от 03.12.2026»;
    документ, который не склоняется по словарю, — через двоеточие."""
    chasti = [re.sub(r'^1[СC]:\s*', '', x.strip()) for x in osn.split(';') if x.strip()]
    out = []
    for x in chasti:
        slovo = x.split(' ', 1)
        if slovo[0].lower() in RODIT_DOK:
            out.append(RODIT_DOK[slovo[0].lower()] + (' ' + slovo[1] if len(slovo) > 1 else ''))
        elif re.match(r'^(?:УПД|ТН|ТТН|ТОРГ|М-15)\b', x):
            out.append(x)
        else:
            return 'Количество взято из записей: %s.' % '; '.join(chasti)
    return 'Количество взято из %s.' % (', '.join(out[:-1]) + ' и ' + out[-1] if len(out) > 1 else out[0])


def bez_istochnika(s):
    """Пометку «(источник: таблица чисел, раздел …)» заказчику не показываем: это наши файлы и таблицы."""
    return re.sub(r'\s*\(источник:[^()]*(?:\([^()]*\)[^()]*)*\)', '', s or '').strip()


def strochnaya(s):
    return s[:1].lower() + s[1:] if s and not (len(s) > 1 and s[1].isupper()) else s


def vypustit(doc, imya, formaty):
    papka = of.papka_dokumentov(os.path.abspath('.'), VID)
    return of.vypustit(doc, papka, of.imya_fayla(imya), formaty)


def slovami(gotovo, net, chto):
    """«уведомление — в папке «Документы», раздел «Качество»: HTML, PDF и DOCX» — без путей."""
    f = [x.upper() for x, _ in gotovo]
    s = '%s — в папке «Документы», раздел «%s»: %s' % (chto, VID, ', '.join(f[:-1]) + ' и ' + f[-1] if len(f) > 1 else f[0])
    for x, prich in net:
        s += '; %s не собран: %s' % (x.upper(), prich)
    return s


def tekst_bloka(doc):
    """Всё, что видит заказчик, одной строкой — для проверки перед отправкой (подпись отправителя не в счёт)."""
    out = [doc.get('zagolovok') or '', doc.get('sut') or '']

    def obhod(x):
        if isinstance(x, str):
            out.append(x)
        elif isinstance(x, (int, float)) and not isinstance(x, bool):
            out.append(str(x))
        elif isinstance(x, dict):
            for v in x.values():
                obhod(v)
        elif isinstance(x, (list, tuple)):
            for v in x:
                obhod(v)
    obhod(doc.get('bloki') or [])
    return '\n'.join(s for s in out if s)


def proverit_naruzhu(doc, zag, kont):
    tekst = '=== %s — МОЖНО ОТПРАВЛЯТЬ ===\n%s\n=== КОНЕЦ ===' % (zag, tekst_bloka(doc))
    return naruzhu.proverit(tekst, kont)[1]


# ---------------------------------------------------------------- уведомление

def uvedomlenie(akt, zak, uslovnoe, n):
    pr = profil()
    rc = akt.get('requirement_cited') or {}
    z = zamery(akt)
    u = [m for m in akt['containment'] if m.get('customer') == zak]
    nomer = '%s/%d' % (akt['ncr_ref'], n)
    prosba = 'Просим изолировать полученные детали и не пускать их в производство.'
    upd = upd_postavki(akt, zak)
    sut = sut_otkloneniya(akt, z, upd) + ' ' + (('Если проверка подтвердит отгрузку в ваш адрес, просим изолировать '
                                            'полученные детали и не пускать их в производство.') if uslovnoe else prosba)
    bloki = []
    if z:
        bloki.append(blok_dopuska(akt, z))
    bloki.append(('obrashchenie', 'Уважаемые коллеги!'))
    bloki.append(('p', 'Сообщаем о несоответствии продукции, поставленной в ваш адрес%s.' % (
        ' (если проверка подтвердит отгрузку)' if uslovnoe else '')))
    kv = [('Деталь', '%s, %s' % (akt['part_number'], A.redakciya_chertezha(akt.get('part_revision')).replace(
        'чертёж изм.', 'чертёж, изменение')))]
    kv.append(('Несоответствие', strochnaya(akt['condition_found'].rstrip('.'))))
    if rc:
        kv.append(('Требование', trebovanie_naruzhu(rc)))
    bloki.append(('kv', kv))
    cifry = []
    for mesta, slova in ((('at_customer',), 'получено вами' + (' по %s' % re.sub(r'\s+от\s+.*$', '', upd)
                                                              if upd else '')), (('in_transit',), 'в пути к вам')):
        m = [x for x in u if x['location'] in mesta]
        if not m:
            continue
        prov = [x for x in m if x['checked']]
        if len(prov) < len(m):
            cifry.append({'chislo': '○ не проверено', 'podpis': '%s — сообщим после проверки' % (
                'есть ли детали в пути к вам' if mesta == ('in_transit',) else slova)})
        else:
            q = sum(x['qty'] or 0 for x in prov)
            cifry.append({'chislo': '%s %s' % (o.ch(q), akt['uom']), 'podpis': slova})
    prov_n = provereno(akt)
    if prov_n and isinstance(akt.get('qty_found'), (int, float)):
        cifry.append({'chislo': '%d / %s' % (prov_n, o.ch(akt['qty_found'])), 'podpis': 'проверено / вне допуска'})
    elif isinstance(akt.get('qty_found'), (int, float)):
        cifry.append({'chislo': '%s %s' % (o.ch(akt['qty_found']), akt['uom']), 'podpis': 'найдено вне допуска'})
    if cifry:
        bloki.append(('cifry', cifry))
    bloki += [('h', 2, 'Просим'), ('prosim', ['Поместить полученные детали этой поставки в изолятор и не запускать их '
                                              'в производство.',
                                              'Сообщить, установлены ли уже детали в изделия или отправлены дальше.']),
              ('p', 'Со своей стороны мы изолируем подозрительные детали везде, где они есть, и ищем причину. '
                    'О результатах сообщим.')]
    otpr = []
    srok = (akt.get('customer_deadlines') or {}).get(zak)
    okno = next((w for w in akt.get('contract_windows') or [] if w['customer'] == zak), None)
    if srok:
        mi = minut_posle(akt, srok)
        gde = 'по договору, %s' % okno['locator'] if okno else 'по договору'
        if mi > 0:
            otpr.append('■ **Срок прошёл.** Уведомить нужно было до %s %s. Акт записан %s, на %s позже. Отправляйте '
                        'сразу.' % (vremya(srok), gde, vremya(o.seychas_v(akt)), dlitelnost(mi)))
        else:
            otpr.append('Уведомить нужно до %s %s — осталось %s.' % (vremya(srok), gde, dlitelnost(-mi)))
    else:
        otpr.append('▲ **Срок неизвестен.** Условие об уведомлении в договоре с %s не нашлось — спросите, где '
                    'записаны условия.' % kavychki(zak))
    for m in u:
        if not m['checked'] and m['location'] in ('at_customer', 'in_transit'):
            otpr.append('○ Детали %s не проверены, и в письме так и сказано. Решите, кто и когда это сделает: '
                        '%s.' % (GDE_KRATKO[m['location']], strochnaya(m['action'].rstrip('.'))))
    osn = A.osnovanie_kolichestva(u)
    if osn:
        otpr.append(iz_dokumentov(osn.rstrip('.')))
    if otkuda_trebovanie(rc):
        otpr.append(otkuda_trebovanie(rc))
    if uslovnoe:
        otpr.append('▲ **Условное.** Отправляйте, только если проверка найдёт отгрузку: %s' % (
            akt.get('verify_shipment_action') or 'проверка отгрузки не названа'))
    otpr.append('Отправляете вы сами, со своей почты, после проверки текста.')
    blank = {'org': pr.get('company') or '', 'org_pod': 'площадка «%s»' % akt['site'] if akt.get('site') else '',
             'komu': [zak, 'Служба качества'], 'data': o.seychas_v(akt).date().isoformat(), 'nomer': nomer}
    return {'tip': 'pismo', 'shirina': 880, 'blank': blank, 'kolontitul': nomer,
            'zagolovok': 'О несоответствии продукции по акту %s' % akt['ncr_ref'], 'sut': sut, 'bloki': bloki,
            'podpis': podpis(pr) or ('', ''), 'otpravitelyu': otpr,
            'otpravitelyu_zag': 'Отправителю — в письмо не входит и на печать не выходит'}


# ---------------------------------------------------------------- акт

def akt_doc(akt):
    rc = akt.get('requirement_cited')
    z = zamery(akt)
    sost = reestr.status_akta(akt)
    sost_sl = {'blocked': '■ стоит: требование не найдено', 'awaiting_approval': 'черновик, ждёт подтверждения',
               'open': 'подтверждён: %s, %s' % (akt.get('approved_by'), vremya(akt.get('approved_at')))}.get(sost, sost)
    zag = '%s на %s вне допуска: под подозрением %s %s' % (z['har'], akt['part_number'], A.kolvo(akt), akt['uom']) if z \
        else 'Несоответствие %s: под подозрением %s %s' % (akt['part_number'], A.kolvo(akt), akt['uom'])
    sut = [sut_otkloneniya(akt, z)]
    if akt.get('escape_occurred'):
        sut.append('Детали ушли к заказчику: %s.' % ', '.join(akt['affected_customers']))
    elif akt.get('escape_possible'):
        sut.append('Детали могли уйти к заказчику: %s.' % ', '.join(akt['possible_customers']))
    bloki = []
    if z:
        bloki.append(blok_dopuska(akt, z, vnutr=True))
    for zak, s in sorted((akt.get('customer_deadlines') or {}).items()):
        mi = minut_posle(akt, s)
        if mi > 0:
            bloki.append(('metka', 'stop', '**Срок уведомления %s прошёл.** Нужно было до %s; на момент записи акта — '
                                           'на %s позже.' % (kavychki(zak), vremya(s), dlitelnost(mi))))
        else:
            bloki.append(('metka', 'info', 'Уведомить %s — до %s.' % (kavychki(zak), vremya(s))))
    for zak in akt.get('affected_customers', []) + akt.get('possible_customers', []):
        if zak not in (akt.get('customer_deadlines') or {}):
            bloki.append(('metka', 'vnimanie', '**Срок уведомления %s неизвестен:** в договоре окно не нашлось.' % kavychki(zak)))
    if akt.get('recurrence') == 'recurrence_prior_capa_failed':
        bloki.append(('metka', 'vnimanie', '**Повтор после 8D.** Прежняя мера не удержалась или не была внедрена.'))
    if sost == 'blocked':
        bloki.append(('metka', 'stop', '**Акт стоит:** требование не найдено. Искали: %s.' % '; '.join(
            akt.get('searched') or ['—'])))
    mesta = akt.get('containment') or []
    nepr = [m for m in mesta if not m['checked']]
    cifry = [{'chislo': '%s %s' % (A.kolvo(akt), akt['uom']), 'podpis': 'под подозрением'}]
    if isinstance(akt.get('qty_found'), (int, float)):
        cifry.append({'chislo': '%s %s' % (o.ch(akt['qty_found']), akt['uom']), 'podpis': 'найдено',
                      'vid': 'vnimanie'})
    naydeno = sum(m['qty'] or 0 for m in mesta if m['checked'])
    cifry.append({'chislo': '%s %s' % (o.ch(naydeno), akt['uom']), 'podpis': 'найдено по местам'})
    cifry.append({'chislo': '%d из %d' % (len(nepr), len(mesta)) if nepr else '0', 'podpis': 'мест не проверено',
                  'vid': 'vnimanie' if nepr else None})
    bloki.append(('cifry', cifry))
    bloki += [('h', 2, 'Что нашли'), ('kv', [
        ('Площадка', akt['site']),
        ('Деталь', '%s, %s%s' % (akt['part_number'], A.redakciya_chertezha(akt.get('part_revision')),
                                 '; в источнике записано «%s»' % akt['part_number_verbatim']
                                 if akt.get('part_number_verbatim') and akt['part_number_verbatim'] != akt['part_number']
                                 else '')),
        ('Заказ на производство', akt.get('production_wo') or 'не указан'),
        ('Партия', akt.get('lot_number') or 'не указана'), ('Операция', akt.get('operation') or 'не указана'),
        ('Кто нашёл, когда', '%s, %s' % (akt['found_by'], vremya(akt['found_at']))),
        ('Что нашли', akt['condition_found']),
        ('Находка на глаз', 'да, без чисел' if akt['is_subjective'] else 'нет')])]
    if akt.get('measurements'):
        bloki.append(('table', {'shapka': ['Характеристика', 'Измерено', 'Допуск', 'Прибор', 'Поверка до', 'Источник'],
                                'stroki': [[m['characteristic'], '%s %s' % (of.chislo(m['measured'], _znakov_zamerov(akt), False)
                                                                            if isinstance(m['measured'], (int, float))
                                                                            else o.ch(m['measured']), m['uom']),
                                            '%s (%s…%s)' % (m.get('tolerance') or '—', o.ch(m.get('lower')),
                                                            o.ch(m.get('upper'))), m['gage'],
                                            m.get('gage_valid_until') or 'не указано', m['source_ref']]
                                           for m in akt['measurements']], 'chislovye': [1]}))
    bloki.append(('h', 2, 'Требование'))
    if rc:
        bloki.append(('p', '%s: %s, %s — %s.' % (rc['source'], rc['document'], rc['locator'], A.trebovanie_slovami(rc))))
        bloki.append(('p', 'Изготовлено по: %s.' % (akt.get('requirement_revision_built_to') or
                                                    'не указано — сверено с текущей ревизией'), 'ink2'))
    else:
        bloki.append(('metka', 'stop', 'Требование не найдено.'))
    bloki += [('h', 2, 'Сколько под подозрением: %s %s' % (A.kolvo(akt), akt['uom'])),
              ('p', akt['scope_reasoning'].rstrip('.') + '.'),
              ('p', 'Прослеживаемость полная.' if akt['traceability_complete'] else
               'Прослеживаемость неполная — круг под подозрением расширен.', 'small')]
    bloki.append(('h', 2, 'Где детали'))
    chasti = [{'kolvo': m['qty'], 'nadpis': '%s %s' % (o.ch(m['qty']), akt['uom']), 'pod': GDE_VNUTR[m['location']]}
              for m in mesta if m['checked'] and (m['qty'] or 0) > 0]
    if chasti:
        bloki.append(('gde', chasti))
    bloki.append(('table', {'shapka': ['Место', 'Заказчик', 'Количество', 'Действие', 'Срочность', 'Источник'],
                            'stroki': [[reestr.MESTA[m['location']], m.get('customer') or '—',
                                        A.kolichestvo_v_meste(m) if m['checked'] else '○ не проверено', m['action'],
                                        A.SROCHNOST_SLOVA[m['urgency']], m['source_ref']] for m in mesta],
                            'chislovye': []}))
    bloki += [('h', 2, 'Повтор'), ('p', o.zaglavnaya(povtor_slovami(akt['recurrence'])) + '.'),
              ('p', 'Искали прежние акты по признакам: %s.' % akt.get('history_query'), 'small')]
    rel = ['%s от %s: %s; 8D: %s%s.' % (r['ref'], of.data_gost(r.get('date') or '—'), r['what_matched'],
                                        r.get('capa_ref') or 'нет',
                                        ', закрыт ' + r['capa_closed_at'] if r.get('capa_closed_at') else '')
           for r in akt.get('related_records') or []]
    if rel:
        bloki.append(('ul', rel))
    bloki.append(('h', 2, 'Выход к заказчику'))
    if akt.get('escape_occurred'):
        bloki.append(('p', 'Детали дошли до заказчика: %s. Отмечено %s.' % (', '.join(akt['affected_customers']),
                                                                            vremya(akt['escape_detected_at']))))
    elif akt.get('escape_possible'):
        bloki.append(('p', 'Детали могли дойти до заказчика: %s. Проверить: %s.' % (
            ', '.join(akt['possible_customers']), strochnaya(akt['verify_shipment_action']))))
    else:
        bloki.append(('p', 'По проверенным местам детали до заказчика не дошли.'))
    if akt.get('findings'):
        bloki += [('h', 2, 'Отдельные находки'), ('ul', ['▲ ' + f for f in akt['findings']])]
    bloki.append(('p', otkuda_akt(akt), 'small'))
    return {'tip': 'otchet', 'shirina': 1000, 'vid': 'Акт о несоответствии · %s · площадка «%s»' % (
        akt['ncr_ref'], akt['site']), 'kolontitul': 'Акт %s' % akt['ncr_ref'], 'zagolovok': zag, 'sut': ' '.join(sut),
        'bloki': bloki,
        'shtamp': [('Документ', 'Акт о несоответствии'), ('Номер', akt['ncr_ref']), ('Площадка', akt['site']),
                   ('Обнаружено', vremya(akt['found_at'])), ('Подтвердил', akt.get('approved_by') or ''),
                   ('Состояние', sost_sl)]}


def otkuda_akt(akt):
    """Источники акта одной строкой внизу: файлы — по имени, с датой изменения; число под подозрением — откуда."""
    chasti = []
    if akt.get('sources'):
        chasti.append('; '.join('%s — %s от %s' % (s['what'], os.path.basename(str(s['file']).replace('\\', '/')),
                                                  vremya(s['mtime'])) for s in akt['sources']))
    else:
        chasti.append('выгрузки программой не читались, числа — из записей находки и мест')
    if akt.get('scope_sources'):
        chasti.append('под подозрением — %s' % '; '.join(
            re.sub(r'^.*/', '', str(x).replace('\\', '/')) for x in akt['scope_sources']))
    return 'Данные: %s.' % '; '.join(chasti)


def povtor_slovami(kod):
    from qualitylib import recurrence
    s = recurrence.SLOVA.get(kod, kod)
    return s.replace('ПОВТОР ПОСЛЕ 8D', 'повтор после 8D')


# ---------------------------------------------------------------- 8D

def _bez_razlichaet(s):
    return re.sub(r'\s*[—-]\s*различает кандидат\w*.*$', '', s or '').strip().rstrip('.')


def vosem_d(akt, c, chisto=None, paket=None, vnutr=True, adresat=None):
    """8D по записи. chisto(текст) → текст для заказчика или None (убрать); для внутреннего — тождество.
    paket — записи пакета (уже обезличенные) для D1, D5, D7; без него берутся записи 8D."""
    if vnutr:
        chisto = chisto or (lambda s: s)
    else:
        _chisto = chisto or (lambda s: s)

        def chisto(s):
            s = _chisto(s)
            return bez_istochnika(s) if s else s
    pr = profil()
    ref = akt['ncr_ref']
    z = zamery(akt)
    kand = c['candidates']['list']
    lider = [k for k in kand if k['rank'] == kand[0]['rank']]
    nichya = len(lider) > 1
    zapisi = paket if paket is not None else [{'mesto': x['mesto'], 'text': x['text']} for x in c['doc']
                                              if vnutr or x.get('kat') is None]

    def iz(mesto):
        return [x['text'] for x in zapisi if x['mesto'] == mesto]
    har = z['har'] if z else 'Несоответствие'
    if nichya:
        glavnaya = 'версии причины пока равны — %s' % ' и '.join(filter(None, (chisto(k['title']) for k in lider)))
    else:
        glavnaya = 'главная версия — %s' % (chisto(lider[0]['title']) or 'названа в D4')
    zag = '%s на %s %s: %s' % (har, akt['part_number'], 'вне допуска' if z and z['vne'] else 'не по требованию', glavnaya)
    cheap = chisto(_bez_razlichaet(c['candidates'].get('cheapest')))
    sut = ['Под подозрением %s %s%s.' % (A.kolvo(akt), akt['uom'],
                                         ', вся партия %s' % akt['lot_number'] if akt.get('scope_basis') == 'lot' and
                                         akt.get('lot_number') else '')]
    if cheap:
        sut.append('Быстрее всего %s проверит %s.' % ('версии различит' if nichya else 'версию', cheap[:1].lower() + cheap[1:]))
    sut.append('Внедрение (D6) и закрытие (D8) впишем, когда их сделают.')
    mesta = akt.get('containment') or []
    naydeno = sum(m['qty'] or 0 for m in mesta if m['checked'])
    prov = provereno(akt)
    vne_sht = int(akt['qty_found']) if isinstance(akt.get('qty_found'), (int, float)) else None
    d2 = ('%s из %d вне допуска' % (o.ch(vne_sht), prov)) if prov and vne_sht is not None else \
        ('найдено %s %s' % (o.ch(vne_sht), akt['uom']) if vne_sht is not None else 'описана')
    n_k = len(kand)
    d4 = 'одна версия' if n_k == 1 else ('%s, ничья' % of.skolko(n_k, 'версия', 'версии', 'версий', 'f') if nichya else
                                         '%s, первая сильнее' % of.skolko(n_k, 'версия', 'версии', 'версий', 'f'))
    d5_n = len(c.get('d5') or [])
    d7 = c.get('d7') or []
    povtor = [r for r in akt.get('related_records') or [] if r.get('fix_held') is False]
    komanda = [s for s in (chisto(x) for x in c['d1']['team']) if s]
    s_kolvom = [m for m in mesta if m['checked'] and (m['qty'] or 0) > 0]
    gde_kr = GDE_KRATKO if not vnutr else GDE_VNUTR
    d3 = ', '.join('%s %s' % (o.ch(m['qty']), gde_kr[m['location']]) for m in s_kolvom) or \
        'найдено %s из %s %s' % (o.ch(naydeno), A.kolvo(akt), akt['uom'])
    d1 = ', '.join(komanda)
    if len(d1) > 60 and komanda:
        d1 = '%s: %s и другие' % (of.skolko(len(komanda), 'участник', 'участника', 'участников'), komanda[0])
    d5 = of.skolko(d5_n, 'действие', 'действия', 'действий', 'n')
    if d5_n == 1:
        pervoe = re.split(r',\s|\s—\s', chisto(c['d5'][0].get('action') or '') or '')[0].strip().rstrip('.')
        d5 = strochnaya(pervoe) if pervoe and len(pervoe) <= 60 else d5
    put = [{'kod': 'D1', 'gotovo': bool(komanda), 'pod': d1 if komanda else 'состав — у владельца качества'},
           {'kod': 'D2', 'gotovo': True, 'pod': d2},
           {'kod': 'D3', 'gotovo': bool(mesta), 'pod': d3},
           {'kod': 'D4', 'gotovo': bool(kand), 'pod': d4},
           {'kod': 'D5', 'gotovo': bool(d5_n), 'pod': d5},
           {'kod': 'D6', 'gotovo': False, 'pod': 'впишем, когда сделают'},
           {'kod': 'D7', 'gotovo': bool(d7), 'pod': of.skolko(len(d7), 'мера', 'меры', 'мер', 'f') +
            ('; учтён прежний 8D' if any(x.get('prior_capa') for x in d7) else '')},
           {'kod': 'D8', 'gotovo': False, 'pod': 'подпись владельца качества'}]
    zakazchik = adresat or ', '.join(akt.get('affected_customers') or akt.get('possible_customers') or []) or '—'
    bloki = [('put', put),
             ('usloviya', [('Заказчик', zakazchik),
                           ('Деталь', '%s, %s' % (akt['part_number'], A.redakciya_chertezha(akt.get('part_revision')))),
                           ('Заказ, партия', ', '.join(x for x in (akt.get('production_wo'), akt.get('lot_number')) if x)
                            or '—'),
                           ('Наш акт', ref)])]
    for r in povtor:
        bloki.append(('metka', 'vnimanie', '**Повтор после 8D.** %s: был акт %s от %s и отчёт %s. Прежняя мера не '
                                           'удержалась — почему, сказано в D7.' % (
                                               o.zaglavnaya(r['what_matched']), r['ref'], of.data_gost(r.get('date') or '—'),
                                               r.get('capa_ref') or '8D')))
    if vnutr:
        for x in c['doc']:
            if x.get('kat') == 'деньги':
                bloki.append(('metka', 'info', x['text']))
    # D1
    bloki += [('h', 2, 'D1. Команда'), ('ul', [s for s in iz('D1') if not s.startswith('Нашёл')])]
    nashel = [s for s in iz('D1') if s.startswith('Нашёл')]
    if nashel:
        bloki.append(('p', 'Несоответствие нашли: %s' % nashel[0].split(':', 1)[1].strip()))
    # D2
    zag2 = 'D2. Проблема'
    if prov and vne_sht is not None:
        zag2 += ': %s из %d, под подозрением %s %s' % (o.ch(vne_sht), prov, A.kolvo(akt), akt['uom'])
    rc = akt.get('requirement_cited') or {}
    kv = [('Что нашли', '%s; %s' % (strochnaya(akt['condition_found'].rstrip('.')), vremya(akt['found_at']))),
          ('Кто нашёл', akt['found_by'])]
    if rc:
        kv.append(('Требование', trebovanie_naruzhu(rc) if not vnutr else '%s, %s: %s' % (
            rc['document'], rc['locator'], A.trebovanie_slovami(rc))))
    kv.append(('Под подозрением', '**%s %s** — %s' % (A.kolvo(akt), akt['uom'], chisto(akt['scope_reasoning']) or '')))
    bloki += [('h', 2, zag2), ('kv', [(a, chisto(b)) for a, b in kv if chisto(b)])]
    # D3
    zag3 = 'D3. Сдерживание'
    if s_kolvom:
        zag3 += ': ' + ', '.join('%s %s' % (o.ch(m['qty']), (GDE_KRATKO if not vnutr else GDE_VNUTR)[m['location']])
                                 for m in s_kolvom)
    bloki.append(('h', 2, zag3))
    gde = GDE if not vnutr else GDE_VNUTR
    if s_kolvom:
        bloki.append(('gde', [{'kolvo': m['qty'], 'nadpis': '%s %s' % (o.ch(m['qty']), akt['uom']) if i == 0 else o.ch(m['qty']),
                               'pod': gde[m['location']]} for i, m in enumerate(s_kolvom)]))
    stroki = []
    for m in mesta:
        dey = chisto(m['action'])
        stroki.append([o.zaglavnaya(gde[m['location']]), o.ch(m['qty'] or 0) if m['checked'] else '○ не проверено',
                       dey or '—'])
    bloki.append(('table', {'shapka': ['Где', 'Количество, %s' % akt['uom'], 'Что делаем'], 'stroki': stroki,
                            'chislovye': [1]}))
    if akt.get('escape_possible'):
        bloki.append(('p', '○ Открыто: проверка отгрузки — %s.' % (chisto(akt['verify_shipment_action']) or '—')))
    extra = [x for x in (chisto(s) for s in c.get('d3_extra') or []) if x]
    if extra:
        bloki.append(('ul', extra))
    # D4
    bloki.append(('h', 2, 'D4. Причина: %s' % d4))
    versii = []
    for k in kand:
        zv = []
        for l in k['links']:
            t = chisto(l['text'])
            if not t:
                continue
            zv.append({'zag': o.zaglavnaya(t) + '.', 'za': chisto(l['for'] or '') or ('○ доводов нет — слабое место'
                                                                                  if not l['for'] else '—'),
                       'protiv': chisto(l['against'] or '') or 'не найдено'})
        tit = chisto(k['title'])
        if not tit:
            continue
        versii.append({'zag': '%d. %s' % (k['n'], o.zaglavnaya(tit)), 'glavnaya': k in lider and not nichya, 'zvenya': zv,
                       'proverka': 'Подтвердит — %s. Опровергнет — %s.' % (chisto(k['confirm']) or '—',
                                                                           chisto(k['kill']) or '—')})
    if versii:
        bloki.append(('versii', versii))
    if cheap:
        bloki.append(('klyuch', 'Версии быстрее всего рассудит **%s**.' % cheap))
    # D5
    d5 = iz('D5')
    deystviya = [s for s in d5 if not s.startswith('Улучшение, не корректирующее')]
    uluch = [s.split(':', 1)[1].strip() for s in d5 if s.startswith('Улучшение, не корректирующее')]
    bloki.append(('h', 2, 'D5. Действие'))
    deystviya = [zveno_slovami(s, vnutr) for s in deystviya]
    bloki.append(('ul', deystviya) if len(deystviya) > 1 else ('p', deystviya[0]) if deystviya else ('p', '—'))
    if uluch:
        bloki.append(('p', 'Попутно, как улучшение, а не мера по этому случаю: %s' % '; '.join(strochnaya(x) for x in uluch),
                      'ink2'))
    from qualitylib.capa import pustaya_forma
    bloki += [('h', 2, 'D6. Внедрение и проверка результативности — впишем, когда внедрят'),
              ('kv', [(s.split(':')[0], '') for s in pustaya_forma('D6')])]
    bloki += [('h', 2, 'D7. Предупреждение')] + [('p', s) for s in iz('D7')]
    bloki += [('h', 2, 'D8. Закрытие — подпись владельца качества'),
              ('kv', [(s.split(':')[0].replace(' (подпись владельца)', ''), '') for s in pustaya_forma('D8')])]
    p = podpis(pr)
    pak = c.get('pack') or {}  # утверждение разницы — внутреннее; «Утвердил» в штампе — подпись от руки
    shtamp = [('Документ', '8D по акту %s' % ref), ('Редакция', '1'), ('Дата', o.seychas_v(akt).strftime('%d.%m.%Y')),
              ('Составил', ', '.join(x for x in (p[1], p[0].lower()) if x) if p else ''),
              ('Утвердил', ''), ('Состояние', 'D6 и D8 — впишем, когда сделают')]
    doc = {'tip': 'otchet', 'shirina': 1000, 'kolontitul': '8D по акту %s · ред. 1' % ref,
           'vid': ' · '.join(x for x in ('Отчёт 8D, внутренний' if vnutr else 'Отчёт 8D для заказчика', ref, 'редакция 1',
                                         o.seychas_v(akt).strftime('%d.%m.%Y'), pr.get('company')) if x),
           'zagolovok': zag, 'sut': ' '.join(sut), 'bloki': bloki, 'shtamp': shtamp}
    if vnutr:
        from qualitylib.capa import prilozhenie
        _, pril = of.iz_markdown('\n'.join(prilozhenie(akt, c)))
        doc['bloki'] = bloki + [('razryv',)] + pril
        doc['chernovik'] = 'Внутренний документ: заказчику уходит пакет 8D после утверждения разницы'
    else:
        if pak.get('approval_state') != 'approved':
            doc['chernovik'] = 'Черновик: отправлять после того, как владелец качества утвердит разницу'
        doc['otpravitelyu'] = ['Отправляйте сами, после того как владелец качества утвердит разницу с внутренним 8D.',
                               'Оценка потерь, фамилии исполнителей и внутренние ссылки остались во внутреннем 8D.']
        doc['otpravitelyu_zag'] = 'Отправителю — в пакет не входит и на печать не выходит'
    return doc


def zveno_slovami(s, vnutr):
    """«… — разрывает звено 1.2 «вылет резца изменился…».» → для заказчика: «Так убираем причину по первой версии:
    вылет резца изменился…»; во внутреннем номер звена остаётся."""
    m = re.match(r'^(.*?)\s—\sразрывает звено (\d+)\.(\d+) «(.*)»\.?$', s or '')
    if not m:
        return s
    deystvie, versiya, _, zveno = m.groups()
    nomer = {'1': 'первой', '2': 'второй', '3': 'третьей'}.get(versiya, '%s-й' % versiya)
    if vnutr:
        return '%s. Так убираем причину по %s версии, звено %s.%s: %s.' % (
            deystvie.rstrip('.'), nomer, versiya, m.group(3), zveno.rstrip('.'))
    return '%s. Так убираем причину по %s версии: %s.' % (deystvie.rstrip('.'), nomer, zveno.rstrip('.'))


def vosem_d_chernovik(akt, c):
    """8D не выпускается (blocked): внутренний черновик — кандидаты и приложение."""
    kand = c['candidates']['list']
    versii = [{'zag': '%d. %s' % (k['n'], o.zaglavnaya(k['title'])), 'glavnaya': False,
               'zvenya': [{'zag': o.zaglavnaya(l['text']) + '.', 'za': l['for'] or '○ доводов нет',
                           'protiv': l['against'] or 'не найдено'} for l in k['links']],
               'proverka': 'Подтвердит — %s. Опровергнет — %s.' % (k['confirm'], k['kill'])} for k in kand]
    from qualitylib.capa import prilozhenie
    _, pril = of.iz_markdown('\n'.join(prilozhenie(akt, c)))
    return {'tip': 'otchet', 'shirina': 1000, 'kolontitul': '8D по акту %s · черновик' % akt['ncr_ref'],
            'chernovik': 'Черновик: 8D не выпускается — %s' % c['blocked'],
            'vid': 'Отчёт 8D, внутренний · %s' % akt['ncr_ref'],
            'zagolovok': '8D по акту %s не выпускается: %s' % (akt['ncr_ref'], c['blocked']),
            'bloki': [('h', 2, 'D4. Версии причины')] + ([('versii', versii)] if versii else []) + pril}
