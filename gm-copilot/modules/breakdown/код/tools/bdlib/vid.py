# -*- coding: utf-8 -*-
"""Документы поломки для людей — в новом виде набора (отрисовщик oformlenie, копия общего): разбор поломки и
рейтинг худшего оборудования. Оба — в видимую папку рабочей папки «Документы/Поломки», HTML и PDF (печатью
браузера; нет браузера — причина словами). Разбор.md, история и запись простоя остаются в своих папках: их читают
проверка и утренний отчёт цеха.

Выводы на странице — из записей кодом: главная версия — первая причина разбора, сколько аварийных ремонтов и через
сколько дней, первые в рейтинге по минутам и по частоте; нет данных — нет и вывода.
"""
import os
import re

from bdlib import logic
from bdlib import oformlenie as of
from bdlib.common import fmt_num, fmt_ts, parse_dt

VID = 'Поломки'
UVERENNOST = {'high': 'высокая', 'medium': 'средняя', 'low': 'низкая'}


def vypustit(doc, imya):
    return of.vypustit(doc, of.papka_dokumentov(os.path.abspath('.'), VID), of.imya_fayla(imya), ('html', 'pdf'))


def slovami(gotovo, net, chto):
    """«разбор — в папке «Документы», раздел «Поломки»: HTML и PDF» — без путей; чего нет — с причиной."""
    f = [x.upper() for x, _ in gotovo]
    s = '%s — в папке «Документы», раздел «%s»: %s' % (chto, VID, ' и '.join(f) if len(f) < 3 else
                                                         ', '.join(f[:-1]) + ' и ' + f[-1])
    for x, prich in net:
        s += '; %s не собран: %s' % (x.upper(), prich)
    return s


def _bloki_programmy(header):
    """Часть программы разбора → блоки: запросы, шаблоны, таблица чисел. Строки безопасности и заголовок — уже
    в шапке документа, а раздел «ППР» с указанием модели в документ человеку не идёт."""
    t = header.replace(logic.END_MARK, '')
    t = t.split('\n## ', 1)[1] if '\n## ' in t else ''
    t = '## ' + t
    t = re.split(r'\n## ППР\s*\n', t)[0]
    _, bloki = of.iz_markdown(_po_lyudski(t))
    return bloki


ZAPROS_RX = re.compile(r'^Запрос (\d) — (.+?)\. Фильтр: (.+?)\. Записей: (\d+); содержательных: (\d+) из \d+ '
                       r'\(шаблонных (\d+), пустых по смыслу (\d+)\)\.$', re.M)


def _po_lyudski(t):
    """Часть программы из разбор.md (её читает и модель) — словами для человека: без путей к файлам и без
    служебных «запрос», «фильтр», «содержательных»."""
    t = t.replace('## Что нашли запросы', '## Что есть в истории ремонтов')
    t = t.replace('## Шаблоны — не цитировать', '## Шаблонные записи — не в счёт')
    t = t.replace('| Цитировать |', '| По делу |')
    t = ZAPROS_RX.sub(lambda m: '**%s** (%s): записей %s, по делу %s, шаблонных %s, пустых %s.' % (
        m.group(2)[:1].upper() + m.group(2)[1:], m.group(3), m.group(4), m.group(5), m.group(6), m.group(7)), t)
    t = re.sub(r' ?[^\s;|]*набор\.json', '', t)          # путь к набору данных — не для человека
    for a, b in (('| Запрос 1: ', '| Этот станок: '), ('| Запрос 2: ', '| Станки той же модели: '),
                 (': содержательных |', ': по делу |'), (': пустых по смыслу |', ': пустых |')):
        t = t.replace(a, b)
    return t.replace('| этот прогон;', '| расчёт разбора;').replace('| этот прогон |', '| расчёт разбора |')


def prichina_slovami(cause):
    """«Наладчик проверил: биение 0,04 мм…» → «биение 0,04 мм…»: кто подтвердил, скажет подпись рядом."""
    c = str(cause or '').strip().rstrip('. ')
    c = re.sub(r'^наладчик\s+(?:проверил|подтвердил|сказал|нашёл)\s*[:,—-]\s*', '', c, flags=re.I)
    return c[:1].lower() + c[1:] if c[:1].isupper() and not c[1:2].isupper() else c


def _ppr(mine):
    i = mine.find(logic.PARTS[1])
    if i < 0:
        return []
    return [s.strip() for s in mine[i + len(logic.PARTS[1]):].split('\n') if s.strip() and not s.startswith('#')]


def razbor(event, h, text, rec=None):
    """Разбор поломки: заголовок-вывод (станок, сколько стоит, главная версия), суть, ряд чисел, версии причины
    рядом, первая проверка, предложение по ППР, что нашли запросы."""
    head, mine = logic.split(text)
    cands, _ = logic.candidates(mine or '')
    start = parse_dt(event['started_at'])
    flagged, reason = h.get('safety') or event['safety']
    asset = event['asset_id']
    if event.get('ended_at'):
        stoyal = 'простоял %s мин' % fmt_num(event['duration_minutes'], 0)
    else:
        stoyal = 'стоит с %s' % fmt_ts(start)
    zag = '%s %s' % (asset, stoyal)
    tech = (rec or {}).get('technician_step')
    if tech == 'confirmed' and rec.get('leading_cause'):
        zag += ': %s — подтвердил наладчик' % prichina_slovami(rec['leading_cause'])
    elif cands:
        zag += ': главная версия — %s' % cands[0]['title']
    sut = ['Со слов наладчика: «%s».' % event['symptom'].rstrip('.')]
    if cands and tech != 'confirmed':
        sut.append('Быстрее всего версию проверить так: %s' % cands[0]['text'].get('Первая проверка', '')
                   .rstrip('.') + '.')
    n_av = len(h.get('corrective') or [])
    if n_av >= 2 and h.get('corrective_gap') is not None:
        sut.append('В выгрузке у станка %s, между ними в среднем %d %s.' % (
            of.skolko(n_av, 'аварийный ремонт', 'аварийных ремонта', 'аварийных ремонтов'), h['corrective_gap'],
            of.forma(h['corrective_gap'], 'день', 'дня', 'дней')))
    cifry = [{'chislo': 'стоит' if not event.get('ended_at') else '%s мин' % fmt_num(event['duration_minutes'], 0),
              'podpis': 'с %s, минуты не оценены' % fmt_ts(start) if not event.get('ended_at') else 'простой',
              'vid': 'stop' if not event.get('ended_at') else None}]
    cifry.append({'chislo': '%d' % n_av, 'podpis': '%s в выгрузке' % of.forma(n_av, 'аварийный ремонт станка',
                                                                              'аварийных ремонта станка',
                                                                              'аварийных ремонтов станка')})
    q1 = h.get('q1') or {}
    vse = len(q1.get('rows') or [])
    sod = sum(1 for x in q1.get('rows') or [] if x.get('class') not in ('template', 'empty'))
    if vse:
        cifry.append({'chislo': '%d из %d' % (sod, vse), 'podpis': 'записей станка по делу, остальные — шаблон или пусто',
                      'vid': 'vnimanie' if sod * 2 < vse else None})
    if h.get('rate', {}).get('ok') and event.get('duration_minutes') is not None:
        cifry.append({'chislo': '%s ₽' % fmt_num(h['rate']['cost'], 0), 'podpis': 'цена простоя (%s)' % h['rate']['why']})
    bloki = [('cifry', cifry)]
    if h.get('seized'):
        bloki.append(('metka', 'stop', '**Предосторожность:** в истории станка было заклинивание (%s).' % ', '.join(
            h['seized'])))
    if cands:
        bloki.append(('h', 2, 'Версии причины: %s' % (
            'одна' if len(cands) == 1 else '%s, первая сильнее' % of.skolko(len(cands), 'версия', 'версии', 'версий',
                                                                           'f').split(' ', 1)[0])))
        versii = []
        for i, c in enumerate(cands):
            tx = c['text']
            versii.append({'zag': '%d. %s — уверенность %s' % (c['n'], c['title'][:1].upper() + c['title'][1:], c['confidence']),
                           'glavnaya': i == 0,
                           'zvenya': [{'zag': 'Доводы', 'za': tx.get('Доводы за', ''), 'protiv': tx.get('Доводы против', '')}],
                           'proverka': 'Первая проверка — %s Ожидаемый ремонт — %s' % (
                               tx.get('Первая проверка', '').rstrip('.') + '.', tx.get('Ожидаемый ремонт', '').rstrip('.') + '.')})
        bloki.append(('versii', versii))
        if tech != 'confirmed':
            bloki.append(('klyuch', 'Начать с проверки: **%s**' % cands[0]['text'].get('Первая проверка', '').rstrip('.')))
    ppr = _ppr(mine or '')
    if ppr:
        bloki += [('h', 2, 'Предложение по ППР — черновик для планировщика')] + [('p', s) for s in ppr]
    bloki += _bloki_programmy(head or '')
    meta = []
    fr = h.get('freshness') or {}
    if fr.get('file') and fr.get('formed') and not fr.get('untrusted'):
        try:
            dni = int(fr['age_days'])
            meta.append('Выгрузка ремонтов сформирована %s, за %s до разбора.' % (
                fr['formed'], of.skolko(dni, 'день', 'дня', 'дней') if dni != 1 else 'день'))
        except (TypeError, ValueError):
            meta.append('Выгрузка ремонтов сформирована %s.' % fr['formed'])
    elif fr.get('untrusted'):
        meta.append('▲ В выгрузке ремонтов даты из будущего — времени в ней не верим.')
    if (h.get('sensors') or {}).get('state') == 'none':
        meta.append('Датчиков у станка в выгрузках нет — разбор по истории ремонтов, фото и руководству.')
    elif (h.get('sensors') or {}).get('text'):
        meta.append('Датчики: %s' % h['sensors']['text'])
    shapka = [logic.SAFETY_LINE]
    shapka.append('■ **Безопасность: угроза есть** — %s. Работы только по наряду-допуску, после снятия энергии и вывешивания '
                  'бирок.' % reason.replace('**', '') if flagged else 'Безопасность: %s.' % re.sub(
                      r'^признаков угрозы не видно \(ответ человека: «(.*)»\)$',
                      r'признаков угрозы не видно — человек ответил «\1»', reason))
    shag = {'pending': 'ждёт наладчика', 'confirmed': 'подтверждено наладчиком', 'skipped': 'в отчёт без наладчика'}
    return {'tip': 'otchet', 'shirina': 1000, 'kolontitul': 'Разбор поломки %s' % event['case'],
            'chernovik': ' '.join(shapka),
            'vid': 'Разбор поломки · %s%s · площадка «%s» · %s' % (
                asset, ', модель %s' % h['model'] if h.get('model') else '', event['site'], fmt_ts(start)),
            'zagolovok': zag, 'sut': ' '.join(s for s in sut if s), 'meta': ' '.join(meta), 'bloki': bloki,
            'podval': ['Разбор и запись — черновик: в ТОиР, MES и 1С ничего не записано.'],
            'shtamp': [('Документ', 'Разбор поломки'), ('Станок', asset), ('Остановка', fmt_ts(start)),
                       ('Причина', (rec or {}).get('reason_code') or '—'),
                       ('Наладчик', shag.get(tech, 'запись простоя не сделана')),
                       ('Безопасность', '■ угроза' if flagged else 'угрозы не видно')]}


def reyting(m, F):
    """Рейтинг худшего оборудования: два рейтинга одного окна полосами рядом и таблицы."""
    r = m['rows']
    mtops = [a for a in m['by_minutes'] if r[a]['rank_minutes'] == 1 and r[a]['with_minutes']]
    etops = [a for a in m['by_events'] if r[a]['rank_events'] == 1]
    chasti = []
    if mtops:
        chasti.append('по минутам первым — %s (%s мин)' % (', '.join(mtops), fmt_num(r[mtops[0]]['minutes'], 0)))
    if etops:
        chasti.append('по частоте — %s (%s)' % (', '.join(etops), of.skolko(r[etops[0]]['events'], 'событие', 'события',
                                                                            'событий', 'n')))
    zag = 'Худшее оборудование за %s' % m['period'] + (': ' + ', '.join(chasti) if chasti else '')
    sut = []
    if mtops and etops and set(mtops) != set(etops):
        sut.append('Первыми в двух рейтингах идут разные станки: много минут при малом числе событий — крупный узел, много событий — мелкие '
                   'остановки, которые чаще лечит ППР или наладка.')
    if m['ongoing']:
        sut.append('Стоит сейчас, вне минут: %s.' % ', '.join(m['ongoing']))
    if m.get('uncoded_share') is not None and m['uncoded_share'] >= 0.2:
        sut.append('Причина не записана или «прочее» у %d из %d событий — рейтинг по причинам ненадёжен.' % (
            m['uncoded'], m['events']))

    def vid(a):
        return 'stop' if a in m['ongoing'] else None
    po_min = [(a, r[a]['minutes'] if r[a]['with_minutes'] else '—', vid(a)) for a in m['by_minutes']]
    po_chast = [(a, r[a]['events'], vid(a)) for a in m['by_events']]
    bloki = [('dva', [('polosy', {'zag': 'По минутам простоя', 'shapka': ('Станок', 'мин'), 'stroki': po_min})],
              [('polosy', {'zag': 'По частоте', 'shapka': ('Станок', 'событий'), 'stroki': po_chast})])]
    if m['ongoing']:
        bloki.append(('p', '■ Тёмная полоса — станок стоит сейчас; его идущая остановка в минуты не вошла, это не ноль.',
                      'small'))
    if m['no_history']:
        bloki.append(('metka', 'net', 'Без истории ремонтов: %s — это не значит, что они надёжны: о них нет данных.' %
                      ', '.join(m['no_history'])))
    for zag_t, order, rk in (('По минутам простоя', m['by_minutes'], 'rank_minutes'),
                             ('По частоте', m['by_events'], 'rank_events')):
        stroki = []
        for a in order:
            x = r[a]
            povtor = x['theme'] or '—'
            if x['signals']:
                povtor += '; ▲ слов-сигналов: %d' % x['signals']
            stroki.append([str(x[rk]), a + (' (%s)' % x['name'] if x['name'] else ''),
                           (fmt_num(x['minutes'], 0) if x['with_minutes'] else '—') +
                           (' (+%d идёт)' % x['ongoing'] if x['ongoing'] else ''), str(x['events']),
                           fmt_num(x['mttr'], 0) if x['mttr'] is not None else '—',
                           '%s (%s %%)' % (x['top_code'], fmt_num(x['top_share'] * 100, 0)), x['notes'], povtor])
        bloki += [('h', 2, zag_t), ('table', {'shapka': ['Ранг', 'Станок', 'Минут', 'Событий', 'Восстановление, мин',
                                                          'Частая причина', 'Содержательных записей ремонтов',
                                                          'Повторяется в записях'], 'stroki': stroki,
                                               'chislovye': [2, 3, 4]})]
    _, tabl = of.iz_markdown(_po_lyudski(F.table()))
    bloki += [('h', 2, 'Таблица чисел')] + tabl
    return {'tip': 'otchet', 'shirina': 1080, 'kolontitul': 'Худшее оборудование · %s' % m['period'],
            'vid': 'Худшее оборудование · %s · часы: %s' % (m['basis'], m['clock']), 'zagolovok': zag,
            'sut': ' '.join(sut), 'meta': 'Источник: %s.' % re.sub(r' ?[^\s;|]*набор\.json', '', m['origin']), 'bloki': bloki,
            'podval': ['Рейтинг только читает выгрузки: в ТОиР, MES и 1С ничего не записано.']}
