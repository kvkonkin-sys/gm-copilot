# -*- coding: utf-8 -*-
"""Документы сравнения вариантов для людей — в общем виде набора (oformlenie.py): таблица сравнения (HTML, PDF) и
записка (HTML, PDF, DOCX — её правят и подписывают).

Записи программы (расчёт.json, таблица.md, записка.md) остаются в папке сравнения. Первый экран — заголовок-вывод
и итоги вариантов полосами одного масштаба; вывод считает код из расчёта: кто первый, отрыв против полосы шума,
на каком критерии держится решение. Нет данных — нет и фразы."""
import os

import oformlenie as OF

VID = 'Сравнения'


def papka(koren=None):
    return OF.papka_dokumentov(koren or os.getcwd(), VID)


def vypustit(doc, imya, formaty, koren=None):
    """(какие форматы вышли — словами, почему какого нет — словами или '')."""
    gotovo, net = OF.vypustit(doc, papka(koren), OF.imya_fayla(imya), formaty)
    return ', '.join(f.upper() for f, _ in gotovo), '; '.join('%s не собран: %s' % (f.upper(), p) for f, p in net)


def _ch(x, d=2):
    return OF.chislo(round(float(x), d), d, False)


def vyvod(M, R, imya):
    """(заголовок, суть) — из расчёта."""
    tema = M.get('topic') or 'Сравнение вариантов'
    vd = R['verdikt']
    sut = []
    if vd == 'победитель':
        p, d = R['poryadok'][0], R['poryadok'][1]
        zag = '%s: первый по расчёту — %s' % (tema, imya(p))
        sut.append('Итог %s из 100 против %s у варианта %s: отрыв %s больше полосы шума %s.' % (
            _ch(R['itog'][p]), _ch(R['itog'][d]), imya(d), _ch(R['otryv']), _ch(R['polosa'])))
    elif vd == 'шум':
        zag = '%s: победителя по расчёту нет — %s в пределах шума' % (tema, ' и '.join(imya(i) for i in R['pervye']))
        sut.append('Отрыв первого от второго %s, полоса шума %s: разница неразличима.' % (
            _ch(R['otryv']), _ch(R['polosa'])))
    elif vd == 'ничья':
        zag = '%s: ничья — %s' % (tema, ' и '.join(imya(i) for i in R['pervye']))
        sut.append('У них одинаковый итог %s из 100.' % _ch(R['itog'][R['pervye'][0]]))
    elif vd == 'один':
        zag = '%s: в ранге один вариант — %s' % (tema, imya(R['ids'][0]))
        sut.append('Сравнивать его не с чем.')
    else:
        zag = '%s: ранга нет' % tema
    r = R.get('reshayushchiy')
    if R.get('chuvstv'):
        if r is None:
            sut.append('Первый не меняется ни при каком весе одного критерия.')
        else:
            sut.append('Решение держится на критерии «%s»: первый сменится, если его вес сдвинуть на %s п. п.%s' % (
                r['name'], _ch(r['distance'], 1), ' Решение хрупкое.' if R.get('hrupko') else ''))
    vne = len(R['diskv']) + len(R['ne_ustan']) + len(R['nepolnye']) + len(R['neocenen'])
    if vne:
        sut.append('Не в ранге: %s.' % OF.skolko(vne, 'вариант', 'варианта', 'вариантов'))
    if R.get('vse_suzhdenie'):
        sut.append('Все оценки — оценки людей, а не измерения.')
    return zag, ' '.join(sut)


def polosy(R, imya):
    pervye = set(R['pervye']) if R['verdikt'] in ('победитель', 'шум', 'ничья', 'один') else set()
    return ('polosy', {'zag': 'Итог из 100 — сумма вкладов критериев', 'shapka': ('Вариант', 'итог'),
                       'stroki': [(imya(i), round(R['itog'][i], 2), 'akcent' if i in pervye else None)
                                  for i in R['poryadok']],
                       'podpis': 'Синим — первый по расчёту%s.' % (
                           ' и варианты в пределах шума' if R['verdikt'] in ('шум', 'ничья') else '')})


def _telo(md, propustit=0):
    zag, bloki = OF.iz_markdown(md)
    return zag, bloki[propustit:]


def tablica_doc(M, R, imya, tablica_md, segodnya):
    zag, sut = vyvod(M, R, imya)
    _, bloki = _telo(tablica_md)
    bloki = [b for b in bloki if not (b[0] == 'p' and b[1].startswith('Черновик для человека'))]
    return {'tip': 'otchet', 'albom': True, 'chernovik': 'Черновик: решает и подписывает руководитель',
            'vid': 'Сравнение вариантов · %s · %s' % (M['study_ref'], segodnya.strftime('%d.%m.%Y')),
            'zagolovok': zag, 'sut': sut, 'bloki': ([polosy(R, imya)] if R['ids'] else []) + bloki,
            'kolontitul': 'Сравнение вариантов %s' % M['study_ref'],
            'shtamp': [('Документ', 'Сравнение вариантов'), ('Номер', M['study_ref']),
                       ('Дата', segodnya.strftime('%d.%m.%Y')), ('Площадка', M.get('site') or ''), ('Решил', ''),
                       ('Состояние', 'черновик')]}


def zapiska_doc(M, R, imya, zapiska_md, segodnya):
    """Записка: первая строка модели («Рекомендация: …») — заголовок; числа в ней проверил код (check);
    график — из расчёта."""
    stroki = zapiska_md.replace('\r\n', '\n').lstrip('\ufeff').split('\n')
    stroki = [s for s in stroki if not s.startswith('# ')]          # заголовок файла «# Записка» — не вывод
    i = next((n for n, s in enumerate(stroki) if s.strip().startswith('Рекомендация')),
             next((n for n, s in enumerate(stroki) if s.strip() and not s.startswith('#')), None))
    pervaya = stroki[i].strip() if i is not None else ''
    ostatok = '\n'.join(stroki[:i] + stroki[i + 1:]) if i is not None else '\n'.join(stroki)
    _, bloki = _telo(ostatok)
    zag, sut = vyvod(M, R, imya)
    return {'tip': 'otchet', 'chernovik': 'Черновик: решает и подписывает руководитель',
            'vid': 'Записка к сравнению вариантов · %s · %s' % (M['study_ref'], M.get('topic') or ''),
            'zagolovok': pervaya or zag, 'sut': sut,
            'bloki': ([polosy(R, imya)] if R['ids'] else []) + bloki,
            'kolontitul': 'Записка к сравнению %s' % M['study_ref'],
            'podpis': ('Решение принял', ''),
            'shtamp': [('Документ', 'Записка'), ('Сравнение', M['study_ref']), ('Дата', segodnya.strftime('%d.%m.%Y')),
                       ('Составил', ''), ('Решил', ''), ('Состояние', 'черновик')]}
