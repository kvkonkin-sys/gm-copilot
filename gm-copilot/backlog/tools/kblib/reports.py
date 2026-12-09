# -*- coding: utf-8 -*-
"""Отчёты базы знаний пишет код — из сверенных фактов, а не из пересказа модели.

_Отчёты/ФАКТЫ.md — факты по разделам и файлам с датой и цитатой (их читают навыки дальше по цепочке);
ПОКРЫТИЕ.md — что собрано, чего не хватает и где взять; СВЯЗНОСТЬ.md — 11 проверок с цитатами обеих сторон;
ИТОГ.md — коротко для человека; ЖУРНАЛ-ПРОГОНОВ.md — строка на прогон; 00-Обзор/О-базе-знаний.md — отметка базы.
Раздел закрыт по наличию сверенных фактов и полей диалога: полноту по смыслу видит человек — так и написано в отчёте.
"""
import os
import re

from kblib import base

GOTOVO, CHAST, PUSTO, MOZHNO = '✅', '⚠️', '❌', '—'


def path(rab, *chasti):
    return os.path.join(base.root(rab), *chasti)


def facts_path(rab):
    return path(rab, base.REPORTS, 'ФАКТЫ.md')


def _write(p, tekst):
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, 'w', encoding='utf-8', newline='\n') as f:
        f.write(tekst)


def _istochnik(relp, e):
    if e.get('together'):
        return 'составлено вместе с руководителем, %s' % e.get('date', '')
    return '%s, %s%s' % (os.path.basename(relp), e.get('date', ''),
                         ' (дата файла)' if e.get('date_kind') == 'дата файла' else '')


def write_facts(rab):
    store = base.load_store(rab)
    s = ['# Факты базы знаний', '',
         '> Пишет программа knowledge-base. Каждый факт сверен: цитата дословно есть в файле, числа факта — в цитате. '
         'Дата — из шапки документа, иначе дата файла. Руками не править: при следующем обновлении файл '
         'перепишется.', '']
    for k, d in base.SECTIONS:
        fayly = sorted((x, e) for x, e in store['files'].items() if base.section_of(x) == k)
        if not fayly:
            continue
        s += ['## %s' % d, '']
        for relp, e in fayly:
            s.append('### %s' % relp)
            s.append('')
            s.append('Источник: %s.' % _istochnik(relp, e))
            if e.get('status') in ('не читается', 'пропущен'):
                s += ['', 'Не разобрано: %s.' % e.get('why', 'формат не читается'), '']
                continue
            if e.get('read_to', 0) < e.get('lines', 0) and not e.get('together'):
                s.append('Разобрано строк %d из %d — остальное — в следующий раз.' % (e.get('read_to', 0),
                                                                                      e.get('lines', 0)))
            s.append('')
            if not e.get('facts'):
                s += ['- фактов о продукте нет', '']
                continue
            for x in e['facts']:
                s.append('- %s' % x['text'] if e.get('together') else '- %s — «%s»' % (x['text'], x['quote']))
            s.append('')
    _write(facts_path(rab), '\n'.join(s).rstrip() + '\n')
    return base.rel(rab, facts_path(rab))


def write_together(rab, k, e):
    s = ['# %s — составлено вместе с руководителем' % base.FOLDERS[k], '',
         '> Записано словами руководителя в диалоге. Источник — разговор, не документ. Поправить — скажите '
         '«обнови базу» и на вопрос о разделах ответьте «переписать %s».' % k, '']
    for pole, _, _ in base.DIALOG[k]:
        v = e['fields'].get(pole)
        s += ['## %s' % pole, '']
        s += [v['text'], '', '(составлено вместе с руководителем, %s)' % v['date']] if v else ['данных нет']
        s.append('')
    _write(path(rab, base.FOLDERS[k], base.TOGETHER), '\n'.join(s).rstrip() + '\n')


def remove_together(rab, k):
    try:
        os.remove(base.L(path(rab, base.FOLDERS[k], base.TOGETHER)))
    except OSError:
        pass


def coverage(rab, r):
    from kblib.flow import section_states
    st = section_states(rab)
    nerazob = {}
    for x in r.get('unparsed', []):
        nerazob.setdefault(base.section_of(x), []).append(os.path.basename(x))
    out = []
    for k, d in base.SECTIONS:
        v = st[k]
        nedost = []
        if v['unreadable']:
            nedost.append('не читается файлов: %d' % v['unreadable'])
        if v['skipped']:
            nedost.append('пропущено по вашему слову файлов: %d' % v['skipped'])
        if nerazob.get(k):
            nedost.append('не разобрано в этот раз: ' + ', '.join(nerazob[k]))
        elif v['partial']:
            nedost.append('разобрано не до конца')
        if k in base.DIALOG and v['fields'] and not v['file_facts']:
            pustye = [p for p, _, _ in base.DIALOG[k] if p not in v['fields']]
            if pustye:
                nedost.append('в диалоге не названо: ' + ', '.join(pustye))
        if v['files'] and not v['facts'] and not v['unreadable'] and not v['skipped'] and not nerazob.get(k):
            nedost.append('в файлах нет фактов о продукте')
        if not v['facts'] and not v['files']:
            znak = MOZHNO if k in base.EMPTY_OK else PUSTO
            nedost.append('пусто' + (' — допустимо' if k in base.EMPTY_OK else ''))
        else:
            znak = CHAST if nedost else GOTOVO
        out.append((k, d, znak, v['facts'], '; '.join(nedost) or '—', base.WHERE[k] if znak in (CHAST, PUSTO) else '—'))
    return out


def write_all(rab, r):
    napisano = [write_facts(rab)]
    pokr = coverage(rab, r)
    s = ['# Покрытие базы знаний', '',
         '> Пишет программа knowledge-base, %s. Раздел закрыт (✅), когда в нём есть сверенные факты и всё разобрано; '
         'полноту по смыслу оцениваете вы.' % base.now(), '',
         '| Раздел | Состояние | Фактов | Чего не хватает | Где взять |', '|---|---|---|---|---|']
    s += ['| %s | %s | %d | %s | %s |' % (d, z, n, chto, gde) for _, d, z, n, chto, gde in pokr]
    p = path(rab, base.REPORTS, 'ПОКРЫТИЕ.md')
    _write(p, '\n'.join(s) + '\n')
    napisano.append(base.rel(rab, p))

    s = ['# Связность разделов', '', '> Пишет программа knowledge-base, %s. Цитаты обеих сторон сверены с файлами.'
         % base.now(), '']
    est = {int(n) for n in r.get('links', {})}
    rash = 0
    if r.get('links_skipped'):
        s += ['Сверка пропущена по вашему слову: «%s».' % r['links_skipped'], '']
    for n, chto, a, b in base.LINKS:
        s += ['## %d. %s' % (n, chto), '']
        bl = r.get('links', {}).get(str(n))
        if n not in est and r.get('links_skipped') and n in r.get('links_required', []):
            s += ['Не сверено: сверка пропущена.', '']
            continue
        if n not in est:
            s += ['Нечем сверить: с одной из сторон нет фактов (разделы %s ↔ %s).' % (', '.join(a), ', '.join(b)), '']
            continue
        if not bl['items']:
            s += ['Расхождений нет.', '']
            continue
        for it in bl['items']:
            rash += 1
            s.append('- %s' % it['text'])
            s += ['  - «%s» (%s)' % (q['quote'], q['file']) for q in it['quotes']]
        s.append('')
    p = path(rab, base.REPORTS, 'СВЯЗНОСТЬ.md')
    _write(p, '\n'.join(s).rstrip() + '\n')
    napisano.append(base.rel(rab, p))
    r['discrepancies'] = rash

    p = path(rab, base.REPORTS, 'ИТОГ.md')
    _write(p, '# Итог сбора базы знаний\n\n' + summary(rab, r) + '\n')
    napisano.append(base.rel(rab, p))
    journal(rab, r, 'сбор' if r['mode'] == 'collect' else 'обновление', 'отчёты записаны')
    marker(rab)
    return napisano


def summary(rab, r):
    pokr = coverage(rab, r)
    gotovo = [d for _, d, z, *_ in pokr if z == GOTOVO]
    chast = [(d, chto) for _, d, z, _, chto, _ in pokr if z == CHAST]
    pusto = [d for _, d, z, *_ in pokr if z == PUSTO]
    faktov = sum(x[3] for x in pokr)
    s = ['База знаний: фактов %d, разделов собрано %d из 13.' % (faktov, len(gotovo))]
    if r.get('copied'):
        s.append('Скопировано в разделы файлов: %d (оригиналы на месте).' % len(r['copied']))
    if r.get('removed'):
        s.append('Файлов больше нет в базе, их факты сняты: %d.' % len(r['removed']))
    if r.get('in_base'):
        s.append('Уже были в базе, не копировал: %d.' % len(r['in_base']))
    neopr = [m['rel'] for m in r.get('materials', []) if r.get('layout', {}).get(str(m['n']), {}).get('section') == '?']
    if neopr:
        s.append('Не разложено — нужна ваша подсказка: ' + ', '.join(neopr) + '.')
    if r.get('not_copied'):
        s.append('Не скопировано: ' + '; '.join('%s — %s' % (x['file'], x['why']) for x in r['not_copied']) + '.')
    if r.get('unparsed'):
        s.append('Не разобрано в этот раз файлов: %d — скажите «обнови базу», разбор продолжится с места '
                 'остановки.' % len(r['unparsed']))
    if r.get('later'):
        s.append('Ещё не разложено файлов из папки материалов: %d — «обнови базу» с той же папкой.' % len(r['later']))
    if chast:
        s.append('Собрано не полностью: ' + '; '.join('%s — %s' % x for x in chast) + '.')
    if pusto:
        s.append('Пусто: ' + ', '.join(pusto) + '.')
    s.append('Сверка разделов пропущена по вашему слову.' if r.get('links_skipped') else
             'Расхождений между разделами: %d.' % r.get('discrepancies', 0) if r.get('links') else
             'Сверять разделы между собой пока нечем.')
    s.append('Отчёты — папка %s/%s: ИТОГ, ПОКРЫТИЕ, СВЯЗНОСТЬ, ФАКТЫ.' % (base.ROOT, base.REPORTS))
    return '\n'.join(s)


def journal(rab, r, rezhim, ishod):
    p = path(rab, base.REPORTS, 'ЖУРНАЛ-ПРОГОНОВ.md')
    if not os.path.isfile(p):
        _write(p, '# Журнал запусков\n\n| Дата | Навык | Режим или вход | Чем закончилось | Вопросов | Записано |\n'
                  '|---|---|---|---|---|---|\n')
    with open(p, 'a', encoding='utf-8', newline='\n') as f:
        f.write('| %s | knowledge-base | %s | %s | %d | %d |\n' % (base.now(), rezhim, ishod, len(r.get('answers', [])),
                                                                  len(r.get('written', [])) + len(r.get('copied', []))))


def marker(rab, podtverzhdena=None):
    p = path(rab, *base.MARKER.split('/'))
    t = ''
    if os.path.isfile(p):
        with open(p, encoding='utf-8', errors='replace') as f:
            t = f.read()
    if not t.strip():
        t = ('# О базе знаний\n\nБаза знаний о продукте: тринадцать разделов, отчёты — в %s. Собирает навык '
             'knowledge-base (GM Copilot).\n\nВерсия схемы базы: %d\n' % (base.REPORTS, base.SCHEMA))
    if not re.search(r'^Версия схемы базы:', t, re.M):
        t = t.rstrip('\n') + '\nВерсия схемы базы: %d\n' % base.SCHEMA
    for stroka, znach in (('Обновлена knowledge-base', base.today()),
                          ('База подтверждена владельцем', podtverzhdena)):
        if not znach:
            continue
        if re.search(r'^%s:.*$' % stroka, t, re.M):
            t = re.sub(r'^%s:.*$' % stroka, '%s: %s' % (stroka, znach), t, flags=re.M)
        else:
            t = t.rstrip('\n') + '\n%s: %s\n' % (stroka, znach)
    _write(p, t)


def drop_confirmation(rab):
    p = path(rab, *base.MARKER.split('/'))
    try:
        with open(base.L(p), encoding='utf-8', errors='replace') as f:
            t = f.read()
    except OSError:
        return
    _write(p, re.sub(r'^База подтверждена владельцем:.*\n?', '', t, flags=re.M))


def confirm(rab, r, words):
    marker(rab, base.today())
    journal(rab, r, 'подтверждение базы', 'завершён: «%s»' % words.replace('|', '/').replace('\n', ' ')[:200])
