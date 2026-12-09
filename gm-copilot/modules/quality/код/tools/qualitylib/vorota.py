# -*- coding: utf-8 -*-
"""Точки подтверждения: состояние держит программа, модель только передаёт слова человека.

Правила:
- «да» покрывает ровно показанный пункт; пункты — по одному;
- «продолжай», «давай», «да, и на всё остальное» — не согласие: пункт спрашивается снова;
- «ок», «да?», «наверное да» — не ответ: пункт спрашивается снова;
- «да, но…» и любые другие слова — замечание, а не согласие: точка не пройдена, слова записаны;
- имя спрашивается у человека и пишется как он его назвал; должность, «да», «я» — не имя, вопрос повторяется;
  отказался — «не назвал»; из учётной записи не берётся;
- любое изменение того, что подтверждалось, сбрасывает подтверждение (сброс делает код записи).
"""
from qualitylib import obshchee as o

IMENA = {
    'gate1': 'точка 1 цепочки «акт → 8D», после шага 2',
    'gate2': 'точка 2 цепочки «акт → 8D», после шага 7',
    'flag': 'подтверждение отметки «вина поставщика», после шага 6',
    'close': 'закрытие акта в реестре набора',
}
OTKLONIT = ('отклоняю', 'отклонить', 'отклонено', 'не утверждаю', 'не подтверждаю')


def otkryt(akt, imya, punkty):
    """punkty — список (заголовок, текст). Ставит точку и возвращает вопрос по первому пункту."""
    akt['chain']['gate'] = {'name': imya, 'items': [{'title': z, 'text': t} for z, t in punkty], 'i': 0,
                            'confirmed': [], 'stage': 'items', 'opened_at': o.iso(o.seychas())}
    akt['chain']['paused_at_step'] = {'gate1': 2, 'gate2': 7, 'flag': 6, 'close': None}[imya]
    akt['chain']['waiting_on'] = IMENA[imya]
    return vopros(akt)


def vopros(akt, pered=''):
    g = akt['chain'].get('gate')
    if not g:
        return None
    if g['stage'] == 'name':
        return o.sprosi((pered + ' ' if pered else '') + 'Все пункты подтверждены. Как записать, кто подтвердил? Назовите '
                        'фамилию и имя (или фамилию с инициалами) и, через запятую, должность; если не хотите '
                        'называть — ответьте «не скажу».',
                        akt['ncr_ref'])
    p = g['items'][g['i']]
    v = '%sСтоим: %s. Пункт %d из %d — %s:\n%s\n\nПодтверждаете этот пункт? Ответьте «да» или скажите, что не так.' % (
        (pered + '\n\n') if pered else '', IMENA[g['name']], g['i'] + 1, len(g['items']), p['title'], p['text'])
    return o.sprosi(v, akt['ncr_ref'])


def otvet(akt, slova):
    """Слова человека на открытую точку. Возвращает ('dalshe', текст вопроса) | ('gotovo', имя) |
    ('zamechanie', слова) | ('otkloneno', слова)."""
    g = akt['chain'].get('gate')
    s = (slova or '').strip()
    if g['stage'] == 'name':
        if not s:
            return 'dalshe', vopros(akt, 'Ответ пустой.')
        if o.NET_IMENI.match(s):
            return 'gotovo', 'не назвал'
        kto = o.imya_cheloveka(s)
        if not kto:
            return 'dalshe', vopros(akt, '«%s» — это не имя. Нужны фамилия и имя (или фамилия с инициалами) того, '
                                         'кто подтвердил; должность — после запятой.' % s)
        return 'gotovo', kto
    if o.DA.match(s):
        g['confirmed'].append({'item': g['items'][g['i']]['title'], 'words': s, 'at': o.iso(o.seychas())})
        g['i'] += 1
        if g['i'] >= len(g['items']):
            g['stage'] = 'name'
        return 'dalshe', vopros(akt)
    if not s or o.DALSHE.match(s) or o.NEYASNO.match(s):
        return 'dalshe', vopros(akt, '«%s» — это не подтверждение показанного пункта: подтверждается каждый пункт '
                                     'отдельно, словом «да». Не согласны — скажите, что не так.' % (s or 'пустой ответ'))
    zamech = {'item': g['items'][g['i']]['title'], 'words': s, 'at': o.iso(o.seychas())}
    akt['chain'].setdefault('remarks', []).append(zamech)
    akt['chain']['gate'] = None
    if any(w in s.lower() for w in OTKLONIT):
        return 'otkloneno', s
    return 'zamechanie', s
