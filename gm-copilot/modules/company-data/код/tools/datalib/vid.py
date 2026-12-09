# -*- coding: utf-8 -*-
"""Свод данных компании для людей — в новом виде набора (отрисовщик oformlenie, копия общего): HTML и PDF в
видимую папку рабочей папки «Документы/Данные». Отчёт.md, расчёт и набор остаются в папке данных компании: их
читают проверка и другие навыки.

Выводы первого экрана — из расчёта кодом: сколько строк сведено из скольких, что ждёт решения, где несведённое;
нет данных — нет и вывода."""
import os
import re

from . import oformlenie as of
from . import roles as RL
from .report import freshness_line

VID = 'Данные'


def slovami(gotovo, net, chto):
    f = [x.upper() for x, _ in gotovo]
    s = '%s — в папке «Документы», раздел «%s»: %s' % (chto, VID, ' и '.join(f))
    for x, prich in net:
        s += '; %s не собран: %s' % (x.upper(), prich)
    return s


def _vkladka(tab):
    return (RL.ROLES.get(tab) or {}).get('title') or tab


def svod(res, tekst_md):
    """Свод: заголовок-вывод (сведено N из M строк), суть (свежесть, окно), ряд чисел, полосы «сколько сведено» по
    вкладкам, дальше — разделы отчёта как есть."""
    s = res['summary']
    vsego, svedeno = s['rows'], s['joined']
    if vsego:
        zag = 'Данные компании: сведено %s из %s %s' % (of.chislo(svedeno, 0, False), of.chislo(vsego, 0, False),
                                                        of.forma(vsego, 'строки', 'строк', 'строк'))
        if svedeno == vsego:
            zag = 'Данные компании сведены целиком: %s %s' % (of.chislo(vsego, 0, False),
                                                             of.forma(vsego, 'строка', 'строки', 'строк'))
    else:
        zag = 'Данные компании: строк для сведения нет'
    hvost = []
    if s['pending']:
        hvost.append('ждут вашего решения %s' % of.skolko(s['pending'], 'приведение', 'приведения', 'приведений', 'n'))
    if s['questions']:
        hvost.append('%s без автоисправления' % of.skolko(s['questions'], 'вопрос', 'вопроса', 'вопросов'))
    if hvost:
        zag += '; ' + ', '.join(hvost)
    starye = [f['file'] for f in res.get('freshness') or [] if not f['trusted'] or f['stale']]
    sut = ['▲ Устарели или не доверены: %s.' % ', '.join(starye)] if starye else ['Все выгрузки свежие.']
    w = res.get('window') or {}
    if w.get('from'):
        sut.append('Итоги — в окне %s — %s.' % (of.data_gost(w['from']), of.data_gost(w['to'])))
    cifry = [{'chislo': of.chislo(vsego, 0), 'podpis': 'строк в выгрузках'},
             {'chislo': of.chislo(svedeno, 0), 'podpis': 'сведено' + (' — %s' % of.procent(svedeno / vsego) if vsego else ''),
              'vid': 'akcent'},
             {'chislo': of.chislo(s['pending'], 0), 'podpis': 'ждут «да» или «нет»', 'vid': 'vnimanie' if s['pending'] else None},
             {'chislo': of.chislo(s['questions'], 0), 'podpis': 'вопросов без автоисправления',
              'vid': 'vnimanie' if s['questions'] else None}]
    stroki = []
    for tab in RL.TAB_ORDER:
        f = res['figures'].get(tab)
        if not f or not f['rows']:
            continue
        d = (f['matched'] + f['normalized']) / f['rows']
        stroki.append((_vkladka(tab), int(round(d * 100)), 'akcent' if f['not_joined'] == 0 and not
                       f['proposed_normalization'] else 'vnimanie'))
    bloki = [('cifry', cifry)]
    if stroki:
        hudshaya = min(stroki, key=lambda x: x[1])
        bloki.append(('polosy', {'zag': 'Сколько сведено по вкладкам', 'shapka': ('Вкладка', 'сведено, %'),
                                 'stroki': stroki,
                                 'podpis': 'Синяя полоса — вкладка сведена целиком, охра — есть несведённое или ждёт '
                                           '«да». Меньше всего сведено: %s — %d %%.' % (hudshaya[0], hudshaya[1])
                                 if hudshaya[1] < 100 else 'Все вкладки сведены целиком.'}))
    # разделы отчёта — как их написала программа, без шапки и прописных пометок
    t = re.sub(r'\*\*НУЖНО РЕШЕНИЕ: ПРИНЯТЬ ИЛИ ОТКЛОНИТЬ\*\*', '▲ **Нужно решение:**', tekst_md)
    for tab in RL.ROLES:
        t = re.sub(r'`%s`|(?<![\w.])%s(?![\w.])' % (re.escape(tab), re.escape(tab)), _vkladka(tab), t)
    t = re.sub(r'\s*\(класс \d+\)', '', t)        # номер класса — служебный, человеку не нужен
    t = t.replace('## Несведённое по классам', '## Что не сведено')
    _, razdely = of.iz_markdown(t)
    while razdely and razdely[0][0] == 'p':      # строка свежести и «Собрано: …» — уже в шапке
        razdely.pop(0)
    b = str(res.get('built_at') or '')
    m = re.match(r'(\d{4})-(\d{2})-(\d{2})[T ](\d{2}:\d{2})', b)
    sobrano = ('Собрано %s.%s.%s в %s.' % (m.group(3), m.group(2), m.group(1), m.group(4))) if m else ''
    return {'tip': 'otchet', 'shirina': 1080, 'kolontitul': 'Данные компании · %s' % res.get('site', ''),
            'vid': 'Данные компании · что сведено и что нет · площадка %s' % (res.get('site') or 'не названа'),
            'zagolovok': zag, 'sut': ' '.join(sut),
            'meta': freshness_line(res) + (' ' + sobrano if sobrano else ''),
            'bloki': bloki + razdely,
            'podval': ['Свод только читает выгрузки: в 1С, MES и другие системы ничего не записано.']}


def vypustit(res, tekst_md):
    doc = svod(res, tekst_md)
    papka = of.papka_dokumentov(os.path.abspath('.'), VID)
    return slovami(*of.vypustit(doc, papka, of.imya_fayla('Свод данных %s' % res['built_at'][:10]), ('html', 'pdf')),
                   chto='Отчёт для чтения и печати')
