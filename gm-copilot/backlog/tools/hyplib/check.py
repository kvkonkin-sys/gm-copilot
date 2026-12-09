# -*- coding: utf-8 -*-
"""Проверка гипотезы и план проверки: модель заполняет чек-лист с уликами, вердикт считает код.

Шаги: pick (какую гипотезу) → checklist (модель) → [reject_ok → reject_reason] (отклонить — только словом
владельца) → threshold (порог — человек) → [вердикт и запись] → reformulate ⇄ reform_ok | plan (модель) → voi
(человек: от результата зависит, что делать?) → [план] → done.
Значения чек-листа — без двойного отрицания (проверка Fable 04.12: «нет» на «не дубль?» отклоняло гипотезу):
сегмент и метрика — «есть / нет», обратная связь и конкуренты — «противоречит / не противоречит / риск», соседи и
эпики — «дубль / не дубль», основание — «есть / нет»; раздел пункта пуст — только «не удалось», не пуст — не
«не удалось». Правило вердикта (как в основе): «нет» или «не удалось» по 1, 2, 7 → переформулировать; «дубль» по 4 или
5 → отклонить, если владелец подтвердит; «противоречит» по 3 или 6 → переформулировать; иначе — проверять, риски и
непроверенные пункты — первыми строками плана. Перед каждой записью статус гипотезы перечитывается: изменился —
не пишем.
Есть у гипотезы расчёт эффекта в деньгах от модуля набора (vklady) — модель называет его одной фразой с числами
файла, код сверяет числа и ставит фразу в основание вердикта; расчёта нет — проверка идёт как обычно, в конце —
подсказка, какой навык его посчитает.
"""
import datetime
import os
import re

from kblib import base
from hyplib import common as c
from hyplib import journal as jr
from hyplib import vklady

ITEMS = ((1, 'сегмент гипотезы есть в базе', ('02',), ('есть', 'нет', 'не удалось')),
         (2, 'метрика гипотезы есть в базе и связана с целью', ('04',), ('есть', 'нет', 'не удалось')),
         (3, 'обратная связь пользователей', ('08',), ('не противоречит', 'противоречит', 'риск', 'не удалось')),
         (4, 'внутренние соседи — нет ли того же у них', ('09',), ('не дубль', 'дубль', 'не удалось')),
         (5, 'эпики бэклога — нет ли той же работы', ('06',), ('не дубль', 'дубль', 'не удалось')),
         (6, 'конкурентная картина', ('10',), ('не противоречит', 'противоречит', 'риск', 'не удалось')),
         (7, 'основание — сигнал из «Источников» гипотезы', None, ('есть', 'нет', 'не удалось')))
RAZDEL = {n: rz for n, _, rz, _ in ITEMS}
VALUES = {n: v for n, _, _, v in ITEMS}
ULIKA = ('есть', 'противоречит', 'риск', 'дубль')  # значения, которым нужна улика из раздела пункта
ARCHETYPES = ('quick fix', 'кампания', 'классический', 'пересборка', 'стратегия')
RX_METHOD = re.compile(r'^(?:QL-[1-5]|QT-[1-7]|I-[1-3]|X-[1-4]|DR-[1-5]|SIM)$')
AB = ('управляемость', 'рандомизация', 'изоляция', 'измеримость', 'метрика с guardrails', 'выборка',
      'допустимый риск')
ALTERNATIVES = ('fake door', 'пилот', 'campaign test', 'holdout', 'кластерный эксперимент')
REPO = ('применимо как есть', 'с оговорками', 'только как гипотеза', 'устарел')
RX_ITEM = re.compile(r'^(\d)\.\s*(не противоречит|противоречит|не дубль|дубль|не удалось|риск|есть|нет)(?![а-яё])'
                     r'\s*[—:-]?\s*(.*)$', re.I)
OTKRYTYE = ('требует проверки', 'сформулирована', 'переформулировать')
NE_PO_ROGU = re.compile(r'^\s*(?:не знаю|незнаю|пока не|спрошу|уточню|нет|не назнача|-|—)', re.I)


def start(rab, n):
    r = c.new_run(rab, 'check')
    r.update({'hyp': None, 'items': {}, 'jtbd': '', 'plan_text': '', 'verdict': None, 'risks': [], 'plan': None,
              'popravki': [], 'otlichie': ''})
    net = c.base_ready(rab)
    if net:
        r['step'] = 'done'
        return r, (0, 'gotovo', c.say(net))
    r['step'] = 'pick'
    if not n:
        return r, None
    return r, take(rab, r, n)


def candidates(j):
    return [e for e in j.entries if not j.closed(e) and (
        j.status(e) in OTKRYTYE or (j.status(e) == 'проверять' and j.verdict(e) == 'проверять'
                                    and j.section(e, 'План проверки') is None))]


def take(rab, r, n):
    j = jr.load(base.root(rab))
    e = j.get(n)
    if not e:
        r['step'] = 'pick'  # следующий ответ — номер (проверка Fable: «Г1» после неверного номера уходил в никуда)
        return 10, 'vhod', c.ask(r, 'Гипотезы Г%d в журнале нет. Какую проверяем? Назовите номер.' % n, 'номер гипотезы')
    r['hyp'] = n
    st, stop = j.status(e), None
    if j.kind(e) not in jr.TYPES:
        stop = 'У Г%d тип «%s» — ни «проблема», ни «решение». Поправьте поле «Тип» в журнале.' % (n, j.kind(e))
    elif j.closed(e):
        stop = 'Г%d закрыта (%s). Причина: %s' % (n, st, j.why_closed(e)[:300])
    elif st not in jr.STATUSES:
        stop = 'У Г%d статус «%s» — его нет в списке статусов журнала. Поправьте статус, и проверим.' % (n, st)
    elif st in ('интент собран', 'в разработке', 'подтверждена'):
        stop = 'Г%d уже в статусе «%s» — проверка не нужна.' % (n, st)
    elif st == 'проверять':
        if j.verdict(e) != 'проверять':  # статус набран руками, проверки не было (проверка Fable 04.12)
            stop = ('У Г%d статус «проверять», но проверки в журнале нет. Верните статус «требует проверки» — и '
                    'проверим.' % n)
        elif j.section(e, 'План проверки') is not None:
            stop = route(j, e)
        else:
            r['verdict'] = 'проверять'
            r['step'] = 'plan'
            return None
    if stop:
        r['step'] = 'done'
        return 0, 'gotovo', c.say(stop)
    r['step'] = 'checklist'
    return None


def route(j, e):
    if j.kind(e) == 'решение':
        return ('Г%d проверена, план проверки есть. Дальше — интент: скажите «собери интент по Г%d».' % (e.n, e.n))
    return ('Г%d — гипотеза о проблеме, план проверки есть. Дальше — решения к ней: скажите «предложи решения для Г%d».'
            % (e.n, e.n))


def checklist_file(rab, r):
    return c.draft(rab, r, 'проверка.md')


def plan_file(rab, r):
    return c.draft(rab, r, 'план.md')


def form_file(rab, r):
    return c.draft(rab, r, 'формулировка.md')


def hyp_block(rab, r):
    j = jr.load(base.root(rab))
    e = j.get(r['hyp'])
    return '\n'.join(j.lines[e.start:e.end]).strip()


def known_numbers(rab, r):
    """Числа, которым можно быть в чек-листе и плане: цитаты фактов базы, формулировка гипотезы, порог владельца."""
    j = jr.load(base.root(rab))
    e = j.get(r['hyp'])
    out = c.Evidence(rab).all_numbers()
    out.update(base.numbers(j.formulation(e)))
    out.update(base.numbers(j.threshold(e)))
    return out


def checklist_text(rab, r):
    s = ['ТВОЯ РАБОТА, человека не спрашивай. Проверь гипотезу Г%d по базе знаний: прочитай %s/%s/ФАКТЫ.md и запись '
         'гипотезы ниже. Вердикт не пиши — его посчитает программа по списку проверок.' % (r['hyp'], base.ROOT,
                                                                                    base.REPORTS), '', '<<<',
         hyp_block(rab, r), '>>>', '',
         'Запиши своим инструментом записи файла в %s:' % c.rel(rab, checklist_file(rab, r)), '', '## Список проверок']
    for n, chto, razdely, vals in ITEMS:
        s.append('%d. <%s> — %s%s' % (n, ' | '.join(vals), chto,
                                      ' (раздел %s)' % razdely[0] if razdely else ''))
        s.append('> <цитата> — <файл>')
    ef = vklady.effekt(rab, r['hyp'])
    s += ['', '## Ценность', 'JTBD: Когда <ситуация>, я хочу <действие>, чтобы <результат> — без названия продукта', '',
          '## План самой дешёвой проверки', '<что проверяем, как, на какой выборке, срок, критерий подтверждения>', '']
    if ef:
        s[0] += ' Для Г%d есть расчёт эффекта в деньгах — %s: прочитай его целиком.' % (
            r['hyp'], c.rel(rab, ef['put']))
        s += ['## Эффект в деньгах', '<одна фраза: %s — числа слово в слово из файла эффекта>' % (
            ', '.join(ef['nazvat']) or 'эффект в деньгах'), '']
    s += ['Правила, их проверит программа:',
          '- значение — ровно одно из перечисленных у пункта; «%s» — с уликой «> цитата — файл» из раздела пункта;'
          % '», «'.join(ULIKA),
          '- «дубль» — цитата двойника из 09 или 06; «риск» — противоречие косвенное, «противоречит» — прямое;',
          '- раздел пункта пуст — только «не удалось»; раздел с фактами — проверь по нему;',
          '- числа в ценности и плане — только из фактов базы и формулировки; результаты проверки не выдумывай: план — '
          'что сделать, а не что получится.']
    if ef:
        s.append('- «Эффект в деньгах» — одна фраза, числа — только из файла эффекта; вердикт от неё не зависит%s'
                 % ('; ' + ef['pravilo'].rstrip('.') if ef['pravilo'] else '') + '.')
    s += ['', 'Затем выполни: %s next id=%s' % (c.KOM, r['id'])]
    return '\n'.join(s) + '\n'


def check_checklist(rab, r):
    t = c.read_draft(checklist_file(rab, r))
    if not t:
        return [c.net_fayla(rab, checklist_file(rab, r))]
    ev = c.Evidence(rab)
    j = jr.load(base.root(rab))
    e = j.get(r['hyp'])
    istochniki = ((j.field(e, 'Источники') or '') + ' ' + (j.field(e, 'Основание') or '')).strip(' —-;.')
    osh, items, jtbd, plan, effekt_text = [], {}, '', '', ''
    for head, lines in c.parse_blocks(t):
        low = head.lower()
        if low.startswith(('список проверок', 'чек-лист')):  # «чек-лист» — так писали до 6.2
            tek = None
            for s in lines:
                st = s.strip()
                m = RX_ITEM.match(st)
                if m:
                    tek = int(m.group(1))
                    items[tek] = {'value': m.group(2).lower(), 'note': m.group(3).strip(), 'ev': []}
                elif re.match(r'^\d\.\s', st):
                    osh.append('строка списка проверок не по форме: %s — значение одно из перечисленных у пункта' % st[:80])
                    tek = None
                elif st.startswith('>') and tek in RAZDEL:
                    f, q, err = ev.check(s, RAZDEL[tek], 'пункт %d' % tek)
                    if err:
                        osh.append(err)
                    elif tek == 7 and istochniki and os.path.basename(f) not in istochniki and f not in istochniki:
                        osh.append('пункт 7: улика из «%s», а основание гипотезы — %s' % (f, istochniki[:120]))
                    else:
                        items[tek]['ev'].append({'file': f, 'quote': q})
        elif low.startswith('ценность'):
            pole, _ = c.fields(lines)
            jtbd = pole.get('jtbd', '')
        elif low.startswith('план'):
            plan = ' '.join(x.strip() for x in lines if x.strip())
        elif low.startswith('эффект'):
            effekt_text = ' '.join(x.strip() for x in lines if x.strip())
    ef = vklady.effekt(rab, r['hyp'])
    osh += check_effekt(ef, effekt_text, r['hyp'])
    for n, chto, razdely, vals in ITEMS:
        it = items.get(n)
        if not it:
            osh.append('нет пункта %d (%s)' % (n, chto))
            continue
        if it['value'] not in vals:
            osh.append('пункт %d: «%s» нельзя — %s' % (n, it['value'], ' | '.join(vals)))
            continue
        if razdely:
            pust = not c.section_has_facts(rab, razdely[0])
            if pust and it['value'] != 'не удалось':
                osh.append('пункт %d: раздел %s пуст — только «не удалось»' % (n, razdely[0]))
            if not pust and it['value'] == 'не удалось':
                osh.append('пункт %d: раздел %s не пуст — проверь по нему' % (n, razdely[0]))
        if it['value'] in ULIKA and not it['ev'] and not any(('пункт %d:' % n) in o for o in osh):
            osh.append('пункт %d: «%s» — нужна улика «> цитата — файл»%s' % (
                n, it['value'], ' из раздела %s' % razdely[0] if razdely else ''))
    if not re.search(r'когда .+хоч.+чтобы', base.norm(jtbd), re.S):
        osh.append('JTBD не по формуле «Когда …, я хочу …, чтобы …»')
    if len(plan) < 20:
        osh.append('нет плана самой дешёвой проверки')
    known = known_numbers(rab, r)
    for chto, tekst in (('ценности', jtbd), ('плане', plan)):
        lishnie = c.unknown_numbers(tekst, known)
        if lishnie:
            osh.append('в %s числа %s — их нет в фактах базы и формулировке; результат проверки не выдумывай' % (
                chto, ', '.join(lishnie)))
    if not osh:
        r['items'] = {str(k): v for k, v in items.items()}
        r['jtbd'], r['plan_text'] = jtbd, plan
        r['bez_istochnikov'] = not istochniki
        r['effekt'] = {'file': os.path.basename(ef['file']), 'text': effekt_text} if ef else None
    return osh


def check_effekt(ef, tekst, n):
    """Фраза об эффекте в деньгах (файл эффекта модуля есть): числа — из файла, названо всё, что просит модуль."""
    if not ef:
        return []
    if not tekst:
        return ['для Г%d есть расчёт эффекта в деньгах (%s) — нужен раздел «## Эффект в деньгах» одной фразой' % (
            n, ef['file'])]
    v_fayle = set(base.numbers(base.text_of(ef['put'])[0] or ''))
    osh = []
    if not [x for x in base.numbers(c.RX_DATA.sub(' ', tekst)) if x in v_fayle]:
        osh.append('в «Эффекте в деньгах» нет чисел из файла %s — перенеси их слово в слово' % ef['file'])
    lishnie = c.unknown_numbers(tekst, v_fayle)
    if lishnie:
        osh.append('в «Эффекте в деньгах» числа %s, которых нет в файле %s — только числа файла, слово в слово' % (
            ', '.join(lishnie), ef['file']))
    net = [x for x, sl in zip(ef['nazvat'], ef['slova']) if base.norm(sl) not in base.norm(tekst)]
    if net:
        osh.append('в «Эффекте в деньгах» не названо: %s' % ', '.join(net))
    return osh


def verdict(r):
    it = {int(k): v for k, v in r['items'].items()}
    val = {k: v['value'] for k, v in it.items()}
    risks = []
    if any(val[k] in ('нет', 'не удалось') for k in (1, 2, 7)):
        return 'переформулировать', [k for k in (1, 2, 7) if val[k] in ('нет', 'не удалось')], risks
    if val[4] == 'дубль' or val[5] == 'дубль':
        return 'отклонена', [k for k in (4, 5) if val[k] == 'дубль'], risks
    if val[3] == 'противоречит' or val[6] == 'противоречит':
        return 'переформулировать', [k for k in (3, 6) if val[k] == 'противоречит'], risks
    for k in (3, 6):
        if val[k] == 'риск':
            u = it[k]['ev'][0]
            risks.append('риск: «%s» (%s)' % (u['quote'], u['file']))
    for k in (3, 4, 5, 6):
        if val[k] == 'не удалось':
            risks.append('риск: пункт %d не проверен — раздел %s пуст, добрать' % (k, RAZDEL[k][0]))
    return 'проверять', [], risks


def osnovanie(r, prichiny):
    it = {int(k): v for k, v in r['items'].items()}
    s = []
    for n, chto, _, _ in ITEMS:
        x = it[n]
        u = ('; «%s» (%s)' % (x['ev'][0]['quote'], x['ev'][0]['file'])) if x['ev'] else ''
        s.append('п.%d %s%s' % (n, x['value'], u if n in prichiny or x['value'] in ('дубль', 'противоречит', 'риск')
                                else ''))
    if r.get('otlichie'):
        s.append('не дубль — слово владельца: «%s»' % r['otlichie'])
    if r.get('bez_istochnikov'):
        s.append('у гипотезы не было «Источников» — основание проверено по базе')
    if r.get('effekt'):
        s.append('эффект в деньгах (%s): %s' % (r['effekt']['file'], r['effekt']['text']))
    return '; '.join(s)


def status_ne_tot(rab, r, dopustimye):
    """'' или что сказать: статус гипотезы изменился с начала хода (другой прогон, человек) — не пишем."""
    j = jr.load(base.root(rab))
    e = j.get(r['hyp'])
    if not e:
        return 'Г%d в журнале больше нет — ничего не записал.' % r['hyp']
    if j.closed(e) or j.status(e) not in dopustimye:
        return ('Статус Г%d изменился, пока шла проверка: «%s». Ничего не записал — начните проверку заново, если '
                'она ещё нужна.' % (r['hyp'], j.status(e)))
    return ''


def apply_verdict(rab, r):
    stop = status_ne_tot(rab, r, OTKRYTYE)
    if stop:
        return stop
    v, prichiny, risks = verdict(r)
    r['verdict'], r['risks'] = v, risks
    b = base.root(rab)
    j = jr.load(b)
    e = j.get(r['hyp'])
    plan = r['plan_text']
    if j.threshold_missing(e):
        plan = 'порог подтверждения не назначен — эксперимент нечем закрыть; ' + plan
    zamechanie = ''
    m = c.hyp_number(j.field(e, 'Решает') or '')
    if j.kind(e) == 'решение' and m and j.get(m) and j.status(j.get(m)) not in ('проверять', 'подтверждена'):
        zamechanie = '; решает непроверенную проблему Г%d' % m
    j.set_section(e, 'РЕЗУЛЬТАТ · проверка', {
        'гипотеза': 'Г%d — %s' % (e.n, e.title), 'сегмент': j.field(e, 'Сегмент') or '—',
        'метрика': j.field(e, 'Метрика') or '—', 'ценность': r['jtbd'], 'вердикт': v,
        'основание_вердикта': osnovanie(r, prichiny) + zamechanie,
        'план_проверки': '; '.join(risks + [plan]) if v == 'проверять' else '—'})
    if v in ('проверять', 'отклонена'):
        j.set_status(e, v, 'check')
    jr.save(b, j)
    return ''


def plain(v):
    return re.sub(r'\s*\([^()]*\)\s*$', '', v or '').strip()


def form_text(rab, r):
    s = ('ТВОЯ РАБОТА, человека не спрашивай. Вердикт по Г%d — переформулировать: %s. Перепиши формулировку так, '
         'чтобы она держалась на базе, — по той же формуле; сегмент и метрика — те же, что в записи; величина и период '
         '— числами из 03 и 04, иначе «%s».\n\nЗапиши своим инструментом записи файла в %s одну строку:\n'
         'Формулировка: <новая формулировка>\n' % (r['hyp'], osnovanie_short(r), jr.PLACEHOLDER,
                                                   c.rel(rab, form_file(rab, r))))
    if r.get('popravki'):
        s += '\nПоправки человека — учти их все:\n<<<\n%s\n>>>\n' % '\n'.join(r['popravki'])
    return s + '\nЗатем выполни: %s next id=%s\n' % (c.KOM, r['id'])


def osnovanie_short(r):
    it = {int(k): v for k, v in r['items'].items()}
    return ', '.join('п.%d %s' % (k, it[k]['value']) for k in sorted(it)
                     if it[k]['value'] not in ('есть', 'не противоречит', 'не дубль')) or '—'


def check_form(rab, r):
    t = c.read_draft(form_file(rab, r))
    if not t:
        return [c.net_fayla(rab, form_file(rab, r))], ''
    m = re.search(r'^Формулировка:\s*(.+)$', t, re.M)
    if not m:
        return ['нет строки «Формулировка: …»'], ''
    form = m.group(1).strip()
    j = jr.load(base.root(rab))
    e = j.get(r['hyp'])
    known = c.Evidence(rab).numbers_in_sections({'03', '04'})
    for p in r.get('popravki', []):
        known.update(base.numbers(p))
    osh = c.check_formulation(form, j.kind(e), plain(j.field(e, 'Сегмент')), plain(j.field(e, 'Метрика')), known)
    from hyplib import signals as sg
    osh += sg.dubli(j, {'title': e.title, 'f': {'формулировка': form, 'сегмент': plain(j.field(e, 'Сегмент')),
                                                'метрика': plain(j.field(e, 'Метрика')), 'не дубль': 'та же'}},
                    'новая формулировка', skip=e.n)
    return osh, form


def plan_text(rab, r):
    s = ['ТВОЯ РАБОТА, человека не спрашивай. Составь план проверки Г%d: что известно, что нет, можно ли не опрашивать, '
         'метод. Читай %s/%s/ФАКТЫ.md, исследования раздела 13 и запись гипотезы:' % (r['hyp'], base.ROOT,
                                                                                      base.REPORTS),
         '<<<', hyp_block(rab, r), '>>>', '',
         'Запиши своим инструментом записи файла в %s:' % c.rel(rab, plan_file(rab, r)), '',
         'Архетип: <%s>' % ' | '.join(ARCHETYPES),
         'Известно: <что уже известно>', '> <цитата> — <файл>',
         'Неизвестно: <что именно неизвестно — для проблемы боль, для решения эффект>',
         'Исследования: <нет | файл из 13 — %s>' % ' | '.join(REPO),
         'Метод: <один код: QL-1…5, QT-1…7, I-1…3, X-1…4, DR-1…5 или SIM>',
         'Исполнитель и срок: <кто и порядок срока словами: «неделя», «месяц», «квартал»>',
         'Останется неизвестным: <что не узнаем и этим методом — «ничего» не принимается>', 'A/B:']
    s += ['%d. %s: <да | нет | неизвестно> — <основание>' % (i, x) for i, x in enumerate(AB, 1)]
    s += ['Дизайн: <если в A/B есть «нет» — выбери один из: %s; программа проверит выбор>' % ', '.join(ALTERNATIVES), '',
          'Числа — только из фактов базы и формулировки. Эффект подтверждает только тест на трафике; опрос эффект не '
          'подтверждает. Исследование 13 старше года — «устарел». Затем выполни: %s next id=%s' % (c.KOM, r['id'])]
    return '\n'.join(s) + '\n'


def check_plan(rab, r):
    t = c.read_draft(plan_file(rab, r))
    if not t:
        return [c.net_fayla(rab, plan_file(rab, r))]
    ev = c.Evidence(rab)
    pole, ul = c.fields(t.split('\n'))
    osh = []
    arh = (pole.get('архетип') or '').lower()
    if arh not in ARCHETYPES:
        osh.append('«Архетип:» — %s' % ' | '.join(ARCHETYPES))
    for u in ul.get('известно', []):
        _, _, err = ev.check(u, None, 'известно')
        if err:
            osh.append(err)
    if not pole.get('неизвестно'):
        osh.append('нет «Неизвестно:»')
    issl = pole.get('исследования') or ''
    repo = None
    if not re.match(r'^нет\b', issl, re.I):
        f0, _, st = issl.rpartition(' — ')
        f = ev.resolve(f0)
        if not f or base.section_of(f) != '13' or st.strip().lower() not in REPO:
            osh.append('«Исследования:» — «нет» или «<файл из 13> — %s»' % ' | '.join(REPO))
        else:
            repo = {'file': f, 'status': st.strip().lower()}
    if not RX_METHOD.match((pole.get('метод') or '').strip()):
        osh.append('«Метод:» — один код из перечня')
    if not pole.get('исполнитель и срок'):
        osh.append('нет «Исполнитель и срок:»')
    ost = (pole.get('останется неизвестным') or '').strip()
    if not ost or re.match(r'^ничего\b', ost, re.I):
        osh.append('«Останется неизвестным:» — назови, что не узнаем; «ничего» не принимается')
    ab = {}
    for i, x in enumerate(AB, 1):
        m = re.search(r'^%d\.\s*%s:\s*(да|нет|неизвестно)\b' % (i, re.escape(x)), t, re.M | re.I)
        if not m:
            osh.append('A/B, критерий %d «%s»: да | нет | неизвестно' % (i, x))
        else:
            ab[x] = m.group(1).lower()
    dizayn = (pole.get('дизайн') or '').strip().lower()
    if 'нет' in ab.values() and dizayn not in ALTERNATIVES:
        osh.append('в A/B есть «нет» — «Дизайн:» один из: %s' % ', '.join(ALTERNATIVES))
    tekst = '\n'.join(re.sub(r'^\s*\d+\.\s', '', s) for s in t.split('\n')
                      if not re.match(r'^\s*(?:Метод|Архетип|Исследования):', s, re.I))
    lishnie = c.unknown_numbers(tekst, known_numbers(rab, r))
    if lishnie:
        osh.append('в плане числа %s — их нет в фактах базы и формулировке; сроки — словами' % ', '.join(lishnie))
    if not osh:
        if all(v == 'да' for v in ab.values()):
            d = 'A/B-тест на трафике'
        elif 'нет' in ab.values():
            d = '%s (A/B невозможен: %s)' % (dizayn, ', '.join(k for k, v in ab.items() if v == 'нет'))
        else:
            d = 'A/B-тест с запасным дизайном (неизвестно: %s)' % ', '.join(k for k, v in ab.items() if v != 'да')
        r['plan'] = {'архетип': arh, 'неизвестно': pole['неизвестно'], 'известно': pole.get('известно', ''),
                     'известно_улики': ul.get('известно', []), 'repo': repo, 'метод': pole['метод'].strip(),
                     'исполнитель': pole['исполнитель и срок'], 'останется': ost, 'ab': ab, 'дизайн': d}
    return osh


def write_plan(rab, r, voi_words, voi):
    stop = status_ne_tot(rab, r, ('проверять',))
    if stop:
        r['step'] = 'done'
        return stop
    p = r['plan']
    repo = p.get('repo')
    if voi == 2:
        pole = 'не нужно: при любом исходе делаем одно и то же — слова владельца «%s»' % voi_words
    else:
        pole = 'нужно: от результата зависит, что делать — слова владельца «%s»' % voi_words
    if repo and repo['status'] == 'применимо как есть':
        pole += '; ответ, возможно, уже есть: %s' % repo['file']
    b = base.root(rab)
    data = datetime.date.today().isoformat()
    imya = 'ПЛАН-ПРОВЕРКИ-Г%d-%s.md' % (r['hyp'], data)
    rel_plan = '%s/%s' % (jr.DIR, imya)
    j = jr.load(b)
    e = j.get(r['hyp'])
    s = ['# План проверки Г%d — %s' % (e.n, e.title), '', '> Пишет программа hyp.py, %s.' % c.now(), '',
         '## Гипотеза и архетип', '', j.field(e, 'Формулировка') or '', '', 'Архетип: %s' % p['архетип'], '',
         '## Что известно и что нет', '', 'Известно: %s' % p['известно']]
    s += ['- %s' % u.lstrip('> ') for u in p['известно_улики']]
    s += ['', 'Неизвестно: %s' % p['неизвестно'], '', '## Можно ли не опрашивать', '', pole, '',
          '## Найдено в репозитории', '', ('%s — %s' % (repo['file'], repo['status'])) if repo else 'нет', '',
          '## Что именно неизвестно', '', p['неизвестно'], '', '## Метод', '',
          '%s; исполнитель и срок: %s' % (p['метод'], p['исполнитель']), '',
          '## Что останется неизвестным', '', p['останется'], '', '## Проверка эффекта на трафике', '']
    s += ['- %s: %s' % kv for kv in p['ab'].items()] + ['', 'Дизайн: %s' % p['дизайн'], '',
                                                        '## Открытые вопросы', '',
                                                        '| Вопрос | Кому |', '|---|---|']
    s += ['| %s — неизвестно | аналитик данных |' % k for k, v in p['ab'].items() if v == 'неизвестно'] or \
        ['| открытых вопросов нет | — |']
    with open(os.path.join(b, *rel_plan.split('/')), 'w', encoding='utf-8', newline='\n') as f:
        f.write('\n'.join(s) + '\n')
    j.set_section(e, 'План проверки', {
        'архетип': p['архетип'], 'нужно_ли_поле': pole, 'что_неизвестно': p['неизвестно'],
        'метод': p['метод'], 'исполнитель_и_срок': p['исполнитель'], 'останется_неизвестным': p['останется'],
        'валидация_эффекта': p['дизайн'], 'файл': rel_plan})
    jr.save(b, j)
    r['plan_file'] = rel_plan
    r['step'] = 'done'
    return ''


def dvoynik(r):
    it = {int(k): v for k, v in r['items'].items()}
    k = next(n for n in (4, 5) if it[n]['value'] == 'дубль')
    u = it[k]['ev'][0]
    return '«%s» (%s)' % (u['quote'], u['file'])


def instruction(rab, r):
    st = r['step']
    if st == 'pick':
        j = jr.load(base.root(rab))
        ks = candidates(j)
        if not ks:
            r['step'] = 'done'
            return 0, 'gotovo', c.say('Проверять нечего: в журнале нет гипотез в статусе «требует проверки». Новые — '
                                      'скажите «что происходит с продуктом».')
        spisok = '\n'.join('Г%d — %s (%s)' % (e.n, e.title, j.status(e)) for e in ks)
        return 0, 'vopros', c.ask(r, 'Какую гипотезу проверяем?\n%s\nНазовите номер.' % spisok, 'номер гипотезы')
    if st == 'checklist':
        return 0, 'rabota', checklist_text(rab, r)
    if st == 'reject_ok':
        return 0, 'vopros', c.ask(r, 'По списку проверок Г%d — дубль: %s. 1 — отклонить гипотезу · 2 — это не дубль '
                                     '(номер и чем отличается, например «2 — у них другой сегмент»).' % (
                                         r['hyp'], dvoynik(r)), 'номер и, если не дубль, чем отличается')
    if st == 'reject_reason':
        return 0, 'vopros', c.ask(r, 'Чем Г%d отличается от %s? Запишу вашими словами.' % (r['hyp'], dvoynik(r)))
    if st == 'threshold':
        j = jr.load(base.root(rab))
        e = j.get(r['hyp'])
        return 0, 'vopros', c.ask(r, 'Какой прирост метрики «%s» и за какой срок считать подтверждением Г%d? «Не знаю» '
                                     '— тоже ответ: тогда эксперимент будет нечем закрыть, так и запишу.' % (
                                         plain(j.field(e, 'Метрика')), e.n))
    if st == 'reformulate':
        return 0, 'rabota', form_text(rab, r)
    if st == 'reform_ok':
        return 0, 'vopros', c.ask(r, 'Вердикт по Г%d — переформулировать (%s). Новая формулировка:\n%s\nЗаписать её? '
                                     '«Да» — запишу и гипотеза снова пойдёт на проверку; или напишите свою поправку.'
                                  % (r['hyp'], osnovanie_short(r), r['new_form']), 'да или поправка человека')
    if st == 'plan':
        return 0, 'rabota', plan_text(rab, r)
    if st == 'voi':
        return 0, 'vopros', c.ask(r, 'От результата проверки Г%d зависит, что делать дальше? 1 — да, от результата '
                                     'зависит · 2 — при любом исходе сделаем одно и то же.' % r['hyp'])
    return 0, 'gotovo', c.say(r.get('itog') or done_text(rab, r))


def done_text(rab, r):
    j = jr.load(base.root(rab))
    e = j.get(r['hyp']) if r.get('hyp') else None
    if not e:
        return 'Готово.'
    v = r.get('verdict')
    if v == 'отклонена':
        return 'Г%d отклонена: двойник %s. Новые гипотезы — «что происходит с продуктом».' % (e.n, dvoynik(r))
    if v == 'переформулировать':
        return ('Г%d переформулирована и снова ждёт проверки — скажите «проверь гипотезу Г%d».' % (e.n, e.n)
                if r.get('reformed') else 'Г%d: вердикт — переформулировать (%s); формулировка не изменена.' % (
                    e.n, osnovanie_short(r)))
    if r.get('plan_file'):
        return 'Г%d — проверять. План проверки — %s/%s. %s%s' % (e.n, base.ROOT, r['plan_file'], route(j, e),
                                                                 bez_effekta(r, e.n))
    return route(j, e) + bez_effekta(r, e.n)


def bez_effekta(r, n):
    """Модуль набора считает эффект гипотезы в деньгах, а расчёта для неё не было — подсказать, кто посчитает."""
    navyk = vklady.navyk_effekta() if r.get('items') and not r.get('effekt') else ''
    return (' Эффекта в деньгах по Г%d ещё нет — его посчитает навык %s: скажите «посчитай эффект гипотезы Г%d».'
            % (n, navyk, n)) if navyk else ''


def after_verdict(rab, r):
    stop = apply_verdict(rab, r)
    if stop:
        r['step'], r['itog'] = 'done', stop
        return None
    r['step'] = {'проверять': 'plan', 'переформулировать': 'reformulate'}.get(r['verdict'], 'done')
    return None


def k_verdiktu(rab, r):
    """После чек-листа (или слова владельца о дубле): отклонить — только с его «1»; порог — до записи."""
    v = verdict(r)[0]
    if v == 'отклонена':
        r['step'] = 'reject_ok'
        return None
    j = jr.load(base.root(rab))
    if v == 'проверять' and j.threshold_missing(j.get(r['hyp'])):
        r['step'] = 'threshold'
        return None
    return after_verdict(rab, r)


def next_step(rab, r):
    st = r['step']
    if st == 'checklist':
        osh = check_checklist(rab, r)
        if osh:
            return c.failed(r, 'список проверок', osh, checklist_file(rab, r), rab)
        return k_verdiktu(rab, r)
    if st == 'reformulate':
        osh, form = check_form(rab, r)
        if osh:
            return c.failed(r, 'формулировка', osh, form_file(rab, r), rab)
        r['new_form'] = form
        r['step'] = 'reform_ok'
        return None
    if st == 'plan':
        osh = check_plan(rab, r)
        if osh:
            return c.failed(r, 'план проверки', osh, plan_file(rab, r), rab)
        r['step'] = 'voi'  # нужно ли поле — решает человек всегда (проверка Fable: архетип модели его пропускал)
        return None
    return 10, 'vhod', c.error('сейчас шаг «%s» — next не нужен' % st, c.where_cmd(r))


def ne_dubl(r, slova):
    it = {int(k): v for k, v in r['items'].items()}
    for k in (4, 5):
        if it[k]['value'] == 'дубль':
            it[k]['value'] = 'не дубль'
    r['items'] = {str(k): v for k, v in it.items()}
    r['otlichie'] = slova


def answer(rab, r, t):
    st = r['step']
    if st == 'pick':
        n = c.hyp_number(t)
        if not n:
            return 10, 'vhod', c.ask(r, 'Назовите номер гипотезы, например «Г3».', 'номер гипотезы')
        return take(rab, r, n)
    if st == 'reject_ok':
        n, slova = c.nomer_s_prichinoy(t)
        if n == 1 and not slova:
            r['confirmations'].append({'gate': 'отклонить', 'words': t, 'time': c.now()})
            return after_verdict(rab, r)
        if n == 2 and slova:
            ne_dubl(r, slova)
            return k_verdiktu(rab, r)
        if n == 2:
            r['step'] = 'reject_reason'
            return None
        return 10, 'vhod', c.ask(r, 'Ответьте «1» — отклонить, или «2 — <чем отличается>» — не дубль.')
    if st == 'reject_reason':
        ne_dubl(r, t)
        return k_verdiktu(rab, r)
    if st == 'threshold':
        stop = status_ne_tot(rab, r, OTKRYTYE)
        if stop:
            r['step'], r['itog'] = 'done', stop
            return None
        if not NE_PO_ROGU.match(t) and base.numbers(t):  # «пока не знаю, спрошу» — порог не назначен
            b = base.root(rab)
            j = jr.load(b)
            j.add_threshold(j.get(r['hyp']), t)
            jr.save(b, j)
        return after_verdict(rab, r)
    if st == 'reform_ok':
        if c.YES.match(t):
            stop = status_ne_tot(rab, r, OTKRYTYE)
            if stop:
                r['step'], r['itog'] = 'done', stop
                return None
            b = base.root(rab)
            j = jr.load(b)
            e = j.get(r['hyp'])
            j.rewrite_formulation(e, r['new_form'])
            j.set_status(e, 'требует проверки', 'check')
            jr.save(b, j)
            r['reformed'] = True
            r['confirmations'].append({'gate': 'новая формулировка', 'words': t, 'time': c.now()})
            r['step'] = 'done'
            return None
        if c.NO.match(t):
            r['step'] = 'done'
            return None
        r.setdefault('popravki', []).append(t)  # поправка хранится в ходе: where её не теряет, её числа — известны
        r['step'] = 'reformulate'
        return None
    if st == 'voi':
        n = c.nomer(t)
        if n not in (1, 2):
            return 10, 'vhod', c.ask(r, 'Ответьте номером: 1 — от результата зависит · 2 — при любом исходе сделаем '
                                        'одно и то же.')
        stop = write_plan(rab, r, t, n)
        if stop:
            r['itog'] = stop
        return None
    return 10, 'vhod', c.error('сейчас шаг «%s» — ответа человека он не ждёт' % st, c.where_cmd(r))
