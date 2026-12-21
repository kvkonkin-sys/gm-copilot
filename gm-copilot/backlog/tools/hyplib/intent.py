# -*- coding: utf-8 -*-
"""Интент: из гипотезы о решении (или изменения вне цикла гипотез) — интент из 8 разделов, проверку держит код.

Шаги: pick → [ворота по статусу и типу] (→ unchecked) | kind (тип изменения вне цикла) → questions (модель: до 5
вопросов) → ask_block (человек отвечает одним сообщением; вопрос об очевидном OCHEVIDNOE программа добавляет всегда,
даже когда у модели вопросов нет) → draft (модель пишет интент) → write_ok (человек: записать?)
→ done. Код проверяет: 8 разделов по порядку, назначение и пометку в шапке, 5 строк ожидаемого результата, ту же
метрику и сегмент, что в гипотезе, ≥3 признака готовности и строку «Кто принимает» (не определён — вопрос в разделе 8),
риски и открытые вопросы, каждое число — из базы, журнала,
плана проверки или слов человека; «не определён» без открытого вопроса — нельзя. Файл в _Интенты/ и путь в журнал
пишет код после «да»; статус «интент собран» — только из «проверять» с назначением «проверка гипотезы экспериментом».
Слова человека называют документ модуля набора (vklady: «собери интент по решению <файл>») — программа даёт его
модели источником, его числа в интенте разрешены; порядок интента — те же 8 разделов.
"""
import datetime
import hashlib
import json
import os
import re

from kblib import base
from hyplib import common as c
from hyplib import journal as jr
from hyplib import vklady

HEADS = ('1. Шапка', '2. Зачем и для кого', '3. Ожидаемый результат', '4. Что меняется для пользователя',
         '5. Готово, когда', '6. Границы и гардрейлы', '7. Риски', '8. Открытые вопросы')
RESULT = ('Целевая метрика', 'Опережающий индикатор', 'Период подтверждения', 'Условие пересмотра',
          'Признаем ошибкой, если')
KINDS = {1: 'Customer Outcome', 2: 'System Evolution', 3: 'Compliance & Risk', 4: 'Operational Improvement'}
PURPOSE = {'experiment': 'проверка гипотезы экспериментом', 'rollout': 'раскатка подтверждённого',
           'outside': 'изменение вне цикла гипотез'}
MARK = 'собрано без вердикта проверки — риск: непроверенная гипотеза'
FORBIDDEN = ('как обычно', 'см. базу', 'смотри базу', 'и т.д', 'и т. д', 'и прочее')
DIR = '_Интенты'
MAX_Q = 5
KTO = 'Кто принимает'  # строка раздела «Готово, когда»: кто принимает результат и по какому признаку
OCHEVIDNOE = 'Что в этом изменении вам кажется очевидным и потому нигде не записано?'  # задаётся всегда


def start(rab, n=None, text=None):
    r = c.new_run(rab, 'intent')
    r.update({'hyp': None, 'change': None, 'purpose': None, 'itype': None, 'mark': False, 'questions': [],
              'owner': '', 'path': None, 'popravki': []})
    net = c.base_ready(rab)
    if net:
        r['step'] = 'done'
        return r, (0, 'gotovo', c.say(net))
    text = (text or '').strip()
    if n and text:  # и гипотеза, и текст — непонятно, по чему собирать (проверка Fable: текст молча побеждал)
        r['step'] = 'done'
        return r, (10, 'vhod', c.error('названы и гипотеза, и текст изменения',
                                       'Выполни одно из двух: intent hyp=Г<N> или intent text=@text.'))
    m = c.RX_G_TOLKO.match(text)
    if m:  # весь текст — «Г3»
        n, text = int(m.group(1)), ''
    if text:
        r['step'] = 'done'
        j = jr.load(base.root(rab))
        for s, nn, zakryta in jr.similar(j, text):
            if zakryta:
                return r, (0, 'gotovo', c.say('Это изменение похоже на гипотезу Г%d, а она закрыта: %s. Интент по ней '
                                              'не собирается.' % (nn, j.why_closed(j.get(nn))[:200])))
            return r, (0, 'gotovo', c.say('Это изменение похоже на гипотезу Г%d. Если это она — скажите «собери интент '
                                          'по Г%d»; если другое — опишите, чем отличается, и начнём заново.' % (nn, nn)))
        r.update({'change': text, 'purpose': 'outside', 'step': 'kind'})
        dok = vklady.dokument_intenta(rab, text)  # «собери интент по решению <файл>»: документ модуля набора
        if dok:
            r['dokument'] = {'file': dok['file'], 'chto': dok['chto']}
        return r, None
    r['step'] = 'pick'
    if not n:
        return r, None
    return r, take(rab, r, n)


def take(rab, r, n):
    j = jr.load(base.root(rab))
    e = j.get(n)
    if not e:
        r['step'] = 'pick'
        return 10, 'vhod', c.ask(r, 'Гипотезы Г%d в журнале нет. По какой собираем интент? Назовите номер.' % n,
                                 'номер гипотезы')
    r['hyp'] = n
    stop = vorota(j, e)
    if stop:
        r['step'] = 'done'
        return 0, 'gotovo', c.say(stop)
    r['itype'] = KINDS[1]
    st = j.status(e)
    if st == 'требует проверки':
        r['step'] = 'unchecked'
        return None
    r['purpose'] = 'experiment' if st == 'проверять' else 'rollout'
    r['step'] = 'questions'
    return None


def vorota(j, e):
    """'' — по гипотезе можно собирать интент; иначе — почему нет. На неизвестном статусе или типе останавливаемся,
    а не считаем «раскаткой» (проверка Fable 04.12: «Опровергнута» с большой буквы проходила)."""
    n, st, kind = e.n, j.status(e), j.kind(e)
    if kind not in jr.TYPES:
        return 'У Г%d тип «%s» — ни «проблема», ни «решение». Поправьте поле «Тип» в журнале.' % (n, kind)
    if kind == 'проблема':
        return ('Интент собирается только из гипотезы о решении, а Г%d — гипотеза о проблеме. Сначала решения к ней: '
                'скажите «предложи решения для Г%d».' % (n, n))
    if j.closed(e):
        return 'Г%d закрыта (%s); интент по ней не собирается. Причина: %s' % (n, st, j.why_closed(e)[:300])
    if st not in jr.STATUSES:
        return 'У Г%d статус «%s» — его нет в списке статусов журнала. Поправьте статус.' % (n, st)
    if st in ('сформулирована', 'переформулировать'):
        return 'Г%d ещё не проверена. Сначала проверка: скажите «проверь гипотезу Г%d».' % (n, n)
    if st == 'требует проверки' and j.verdict(e) == 'переформулировать':
        return ('Проверка Г%d вынесла «переформулировать», новая формулировка не записана. Сначала она: скажите '
                '«проверь гипотезу Г%d».' % (n, n))
    if st in ('интент собран', 'в разработке'):
        return 'По Г%d интент уже есть (%s): %s.' % (n, st, (j.section(e, 'Интент') or '—').replace('\n', ', '))
    if st in ('проверять', 'подтверждена') and j.verdict(e) != 'проверять':
        return ('У Г%d статус «%s», но проверки в журнале нет. Сначала проверка: скажите «проверь гипотезу Г%d».'
                % (n, st, n))
    return ''


def entry(rab, r):
    j = jr.load(base.root(rab))
    return j, (j.get(r['hyp']) if r.get('hyp') else None)


def plain(v):
    """Значение поля журнала без хвоста «(файл)» и пометок."""
    v = re.sub(r'\s*\[ОБНОВЛЕНО:[^\]]*\].*$', '', v or '')
    return re.sub(r'\s*\([^()]*\)\s*$', '', v).strip()


def dokument_text(rab, r):
    """Текст документа модуля, по которому собирается интент ('' — его нет или файл пропал)."""
    d = r.get('dokument')
    if not d:
        return ''
    return base.text_of(os.path.join(base.root(rab), *d['file'].split('/')))[0] or ''


def context_block(rab, r):
    if r.get('change'):
        s = 'Изменение словами человека:\n<<<\n%s\n>>>' % r['change']
        if r.get('dokument'):
            s += ('\nДокумент, по которому собираешь интент%s, — %s/%s: прочитай его целиком. Из него — что решаем и '
                  'зачем, варианты, эффект в деньгах, ограничения и риски; числа из него можно, переноси слово в '
                  'слово. Решение человека — только если оно записано в документе его словами и с датой; иначе — в '
                  'открытые вопросы.' % (' (%s)' % r['dokument']['chto'] if r['dokument']['chto'] else '',
                                          base.ROOT, r['dokument']['file']))
        return s
    j, e = entry(rab, r)
    s = 'Запись гипотезы:\n<<<\n%s\n>>>' % '\n'.join(j.lines[e.start:e.end]).strip()
    plan = re.search(r'^файл:\s*(\S+)', j.section(e, 'План проверки') or '', re.M)
    if plan:
        s += '\nПлан проверки — %s/%s.' % (base.ROOT, plan.group(1))
    return s


def questions_file(rab, r):
    return c.draft(rab, r, 'вопросы.md')


def draft_file(rab, r):
    return c.draft(rab, r, 'интент.md')


def questions_text(rab, r):
    return ('ТВОЯ РАБОТА, человека не спрашивай. Собираем интент (%s). Прочитай %s/%s/ФАКТЫ.md и контекст ниже и '
            'реши, чего не хватает для интента: результат и порог, сроки, ограничения на запуск, кто затронут. '
            'Спрашивай только то, что человек знает по своей роли; что он знать не может (данные, замеры) — не '
            'спрашивай, это уйдёт в открытые вопросы.\n\n%s\n\nЗапиши своим инструментом записи файла в %s — до %d '
            'строк вида:\n- <вопрос> — зачем: <почему без ответа интент неполон>\nили одну строку «вопросов нет».\n\n'
            'Затем выполни: %s next id=%s\n' % (PURPOSE[r['purpose']], base.ROOT, base.REPORTS, context_block(rab, r),
                                                c.rel(rab, questions_file(rab, r)), MAX_Q, c.KOM, r['id']))


def check_questions(rab, r):
    t = c.read_draft(questions_file(rab, r))
    if not t:
        return [c.net_fayla(rab, questions_file(rab, r))]
    if re.search(r'^\s*вопросов нет\.?\s*$', t, re.M | re.I):
        r['questions'] = []
        return []
    qs = [s.strip()[2:].strip() for s in t.split('\n') if s.strip().startswith('- ')]
    osh = []
    if not qs:
        osh.append('нет ни одного вопроса «- … — зачем: …» и нет строки «вопросов нет»')
    if len(qs) > MAX_Q:
        osh.append('вопросов %d — не больше %d' % (len(qs), MAX_Q))
    for q in qs:
        if ' — зачем:' not in q:
            osh.append('у вопроса «%s» нет « — зачем: …»' % q[:60])
    if not osh:
        r['questions'] = qs
    return osh


def shapka(rab, r):
    """Строки шапки — их пишет программа, модель переносит как есть; программа сверяет каждую (проверка Fable:
    тип интента в шапке не сверялся). Дата — первого показа, чтобы переход через полночь не ломал проверку."""
    j, e = entry(rab, r)
    r.setdefault('data', datetime.date.today().isoformat())
    s = ['Дата: %s' % r['data']]
    if e:
        s.append('Гипотеза: Г%d — %s. %s' % (e.n, e.title, j.formulation(e)))
    else:
        s.append('Изменение: %s' % r['change'].replace('\n', ' '))
    s += ['Тип интента: %s' % r['itype'], 'Назначение: %s' % PURPOSE[r['purpose']]]
    if r['mark']:
        s.append('Пометка: %s' % MARK)
    return s


def draft_text(rab, r):
    j, e = entry(rab, r)
    s = ['ТВОЯ РАБОТА, человека не спрашивай. Собери интент — что и зачем меняем, для кого и как поймём, что вышло; '
         'без технических деталей: имён полей, систем и экранов. Источники — %s/%s/ФАКТЫ.md, контекст и ответы человека '
         'ниже. Чего нет в них — не выдумывай: в открытые вопросы.' % (base.ROOT, base.REPORTS), '',
         context_block(rab, r), '']
    if r['owner']:
        s += ['Ответы человека на вопросы (помечай факт из них «(со слов руководителя, %s)»):' %
              datetime.date.today().isoformat(), '<<<', r['owner'], '>>>', '']
    s += ['Запиши своим инструментом записи файла в %s:' % c.rel(rab, draft_file(rab, r)), '',
          '# Интент: <название без чисел>', '', '## 1. Шапка'] + shapka(rab, r) + [
          '', '## 2. Зачем и для кого', '<проблема с источником; что будет без изменений; сегмент%s; почему сейчас>' % (
              ' — «%s»' % plain(j.field(e, 'Сегмент')) if e else ''),
          '', '## 3. Ожидаемый результат'] + ['- %s: <…>' % x for x in RESULT] + [
          '', '## 4. Что меняется для пользователя', '<сейчас и после; не меньше двух неочевидных ситуаций>',
          '', '## 5. Готово, когда', '- При <ситуации> пользователь <результат> — не меньше трёх строк',
          '- %s: <кто принимает результат и по какому признаку>' % KTO,
          '', '## 6. Границы и гардрейлы', '<что входит и что нет; ограничения с источником; гардрейл с порогом '
                                           'остановки или «гардрейл не определён»>',
          '', '## 7. Риски', '- <риск> — что делаем, если сбудется; или «рисков не выявлено»',
          '', '## 8. Открытые вопросы', '| Вопрос | Почему без ответа не начать | Кто отвечает |', '|---|---|---|', '',
          'Правила, их проверит программа: шапку перенеси как есть; в «Ожидаемом результате» все пять строк и в «Готово, '
          'когда» строка «%s», неизвестное — «не определён» и вопрос в разделе 8%s; каждое число — только из базы, '
          'гипотезы, плана проверки или ответов человека; без «как обычно», «см. базу», «и т. д.».' % (
              KTO, '; целевая метрика — «%s»' % plain(j.field(e, 'Метрика')) if e else ''), '',
          'Затем выполни: %s next id=%s' % (c.KOM, r['id'])]
    if r.get('popravki'):  # поправки хранятся в ходе: where их не теряет (проверка Fable)
        s += ['', 'Человек поправил интент — внеси все его поправки, его числа можно:', '<<<',
              '\n'.join(r['popravki']), '>>>']
    return '\n'.join(s) + '\n'


def known_numbers(rab, r):
    """Числа, которым можно быть в интенте: цитаты фактов базы, проверенная формулировка гипотезы и назначенный
    владельцем порог, ответы и поправки человека, текст изменения. Не берутся тексты модели из журнала и плана
    (проверка Fable 04.12: через них в интент проходили числа из ниоткуда)."""
    known = c.Evidence(rab).all_numbers()
    j, e = entry(rab, r)
    if e:
        known.update(base.numbers(j.formulation(e)))
        known.update(base.numbers(j.threshold(e)))
    for x in [r.get('owner') or '', r.get('change') or '', dokument_text(rab, r)] + r.get('popravki', []):
        known.update(base.numbers(x))
    return known


def check_draft(rab, r):
    t = c.read_draft(draft_file(rab, r))
    if not t:
        return [c.net_fayla(rab, draft_file(rab, r))]
    osh = []
    m = re.search(r'^# Интент:\s*(.+)$', t, re.M)
    if not m:
        osh.append('первая строка — «# Интент: <название>»')
    bloki = c.parse_blocks(t)
    imena = [h for h, _ in bloki]
    if [base.norm(h) for h in imena] != [base.norm(h) for h in HEADS]:
        osh.append('разделы — ровно эти 8 по порядку: %s; сейчас: %s' % (' · '.join(HEADS), ' · '.join(imena) or '—'))
        return osh
    sec = {h: '\n'.join(lines).strip() for h, lines in bloki}
    j, e = entry(rab, r)
    nado = [base.norm(x) for x in shapka(rab, r)]
    est = [base.norm(x.lstrip('- ')) for x in sec[HEADS[0]].split('\n') if x.strip()]
    if est != nado:
        osh.append('шапка — ровно эти строки, как выдала программа, без своих добавлений: %s' % ' | '.join(
            shapka(rab, r)))
    preambula = t[:t.find('## 1.')] if '## 1.' in t else ''
    if re.sub(r'^# Интент:.*$', '', preambula, flags=re.M).strip():
        osh.append('между «# Интент:» и «## 1. Шапка» ничего не пиши')
    if e and base.norm(plain(j.field(e, 'Сегмент'))) not in base.norm(sec[HEADS[1]]):
        osh.append('в «Зачем и для кого» нет сегмента гипотезы «%s»' % plain(j.field(e, 'Сегмент')))
    rez = {}
    for x in RESULT:
        mm = re.search(r'^\s*-?\s*%s:\s*(.+)$' % re.escape(x), sec[HEADS[2]], re.M)
        if not mm or not mm.group(1).strip():
            osh.append('в «Ожидаемом результате» нет строки «%s: …»' % x)
        else:
            rez[x] = mm.group(1).strip()
    if e and rez.get(RESULT[0]) and base.norm(plain(j.field(e, 'Метрика'))) not in base.norm(rez[RESULT[0]]):
        osh.append('целевая метрика — та же, что в гипотезе: «%s»' % plain(j.field(e, 'Метрика')))
    otkr = sec[HEADS[7]]
    pusto = not re.sub(r'\|[\s|-]*\|', '', re.sub(r'^\|\s*Вопрос.*$', '', otkr, flags=re.M)).strip() or \
        re.search(r'открытых вопросов нет', otkr, re.I)
    if any(re.match(r'^не определ', v, re.I) for v in rez.values()) and pusto:
        osh.append('«не определён» в ожидаемом результате — значит, вопрос в разделе 8')
    kto = re.search(r'^\s*-?\s*%s:\s*(.*)$' % KTO, sec[HEADS[4]], re.M)
    if not kto or not kto.group(1).strip():
        osh.append('в «Готово, когда» нет строки «%s: …» — кто принимает результат и по какому признаку' % KTO)
    elif re.match(r'^не определ', kto.group(1).strip(), re.I) and pusto:
        osh.append('«%s: не определён» — значит, вопрос в разделе 8' % KTO)
    if len([s for s in sec[HEADS[3]].split('\n') if s.strip()]) < 2:
        osh.append('«Что меняется для пользователя» — сейчас, после и не меньше двух ситуаций')
    if len([s for s in sec[HEADS[4]].split('\n') if re.search(r'\bпри\b', s, re.I)]) < 3:
        osh.append('«Готово, когда» — не меньше трёх строк «При <ситуации> пользователь <результат>»')
    for h in HEADS[5:7]:
        if not sec[h]:
            osh.append('раздел «%s» пуст' % h)
    if not otkr:
        osh.append('раздел «8. Открытые вопросы» пуст — таблица или «открытых вопросов нет»')
    low = base.norm(t)
    for x in FORBIDDEN:
        if base.norm(x) in low:
            osh.append('убери «%s» — интент читается без базы и без догадок' % x)
    telo = '\n'.join([m.group(1) if m else ''] + [s for h, lines in bloki if h != HEADS[0] for s in lines])
    telo = re.sub(r'^\s*\d+\.\s', '', telo, flags=re.M)
    lishnie = c.unknown_numbers(telo, known_numbers(rab, r))
    if lishnie:
        osh.append('числа %s не из фактов базы, формулировки гипотезы или слов человека — убери или вынеси в '
                   'открытые вопросы'
                   % ', '.join(sorted(set(lishnie))))
    if not osh:
        r['title'] = m.group(1).strip()
        r['open'] = 0 if pusto else len([s for s in otkr.split('\n') if s.strip().startswith('|')]) - 2
        r['result'] = rez
        r['prinimaet'] = kto.group(1).strip()
    return osh


def slug(t):
    w = re.findall(r'[0-9A-Za-zА-Яа-яЁё]+', (t or '').lower())
    s = '-'.join(w)[:40].strip('-')
    return s or 'интент'


def target(rab, r):
    data = datetime.date.today().isoformat()
    imya = 'ИНТЕНТ-%s%s-%s' % ('Г%d-' % r['hyp'] if r.get('hyp') else '', slug(r['title']), data)
    papka = os.path.join(base.root(rab), DIR)
    p, k = os.path.join(papka, imya + '.md'), 2
    while os.path.exists(p):
        p, k = os.path.join(papka, '%s-%d.md' % (imya, k)), k + 1
    return p


REESTR = base.REPORTS + '/интенты.json'  # интенты, записанные программой: постановка задачи считает их «в цепочке»


def otpechatok(t):
    return hashlib.sha256(t.replace('\r\n', '\n').encode('utf-8')).hexdigest()[:16]


def write(rab, r, words):
    """→ '' записано; 'izmenen' — черновик изменён после показа; иначе — что сказать человеку (журнал или статус
    гипотезы не те). Журнал читается и проверяется до записи файла (проверка Fable: сбой журнала после записи давал
    «ничего не записано» и второй файл при повторе)."""
    t = c.read_draft(draft_file(rab, r))
    if not t or otpechatok(t) != r.get('shown'):  # пропал, не UTF-8 или правлен — «да» было другому тексту
        return 'izmenen'  # человек сказал «да» другому тексту
    j = e = None
    if r.get('hyp'):
        j = jr.load(base.root(rab))
        e = j.get(r['hyp'])
        stop = vorota(j, e) if e else 'Г%d в журнале больше нет.' % r['hyp']
        if not stop and j.status(e) == 'требует проверки' and not r['mark']:
            stop = 'статус Г%d сменился на «требует проверки»' % r['hyp']
        if stop:
            return 'Пока собирался интент, гипотеза изменилась: %s Интент не записан.' % stop
    p = target(rab, r)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, 'w', encoding='utf-8', newline='\n') as f:
        f.write(t)
    relp = '%s/%s' % (DIR, os.path.basename(p))
    r['path'] = relp
    r['confirmations'].append({'gate': 'запись интента', 'words': words, 'time': c.now()})
    rp = os.path.join(base.root(rab), *REESTR.split('/'))
    reestr = {}
    if os.path.isfile(rp):
        try:
            with open(rp, encoding='utf-8') as f:
                reestr = json.load(f)
        except ValueError:
            reestr = {}
    reestr[relp] = {'отпечаток': otpechatok(t), 'гипотеза': 'Г%d' % r['hyp'] if r.get('hyp') else None,
                    'назначение': PURPOSE[r['purpose']], 'записан': c.now()}
    with open(rp, 'w', encoding='utf-8') as f:
        json.dump(reestr, f, ensure_ascii=False, indent=1)
    if e is not None:
        j.add_intent(e, relp)
        if j.status(e) == 'проверять' and r['purpose'] == 'experiment':
            j.set_status(e, 'интент собран', 'intent')
        jr.save(base.root(rab), j)
    return ''


def instruction(rab, r):
    st = r['step']
    if st == 'pick':
        j = jr.load(base.root(rab))
        ks = [e for e in j.entries if j.kind(e) == 'решение' and j.status(e) in ('проверять', 'подтверждена')
              and not vorota(j, e)]
        if not ks:
            r['step'] = 'done'
            return 0, 'gotovo', c.say('Готовых гипотез о решении нет: интент собирается по решению в статусе '
                                      '«проверять» или «подтверждена». Изменение вне гипотез — опишите его словами.')
        return 0, 'vopros', c.ask(r, 'По какой гипотезе собираем интент?\n%s\nНазовите номер.' % '\n'.join(
            'Г%d — %s (%s)' % (e.n, e.title, j.status(e)) for e in ks), 'номер гипотезы')
    if st == 'unchecked':
        return 0, 'vopros', c.ask(r, 'Г%d ещё не проверена. 1 — сначала проверить гипотезу · 2 — собрать интент без '
                                     'проверки (риск: строим непроверенное). Ответьте номером.' % r['hyp'])
    if st == 'kind':
        return 0, 'vopros', c.ask(r, 'Какого рода изменение? 1 — результат для клиента · 2 — развитие системы или '
                                     'платформы · 3 — регуляторика и риск · 4 — улучшение процесса. Ответьте номером.')
    if st == 'questions':
        return 0, 'rabota', questions_text(rab, r)
    if st == 'ask_block':
        q = ['Чтобы собрать интент, нужны ваши ответы. «Не знаю» — нормальный ответ: такой пункт уйдёт в открытые '
             'вопросы.', '']
        q += ['%d. %s' % (i, x.split(' — зачем:')[0]) for i, x in enumerate(r['questions'] + [OCHEVIDNOE], 1)]
        return 0, 'vopros', c.ask(r, '\n'.join(q))
    if st == 'draft':
        return 0, 'rabota', draft_text(rab, r)
    if st == 'write_ok':
        q = ['Интент «%s» собран (%s).' % (r['title'], PURPOSE[r['purpose']])]
        q += ['%s: %s' % kv for kv in r['result'].items()]
        if r.get('prinimaet'):
            q.append('%s: %s' % (KTO, r['prinimaet']))
        q += ['Открытых вопросов: %d.' % r['open'], 'Черновик — %s.' % c.rel(rab, draft_file(rab, r)), '',
              'Записать интент в %s/%s? «Да» — запишу%s; или напишите поправку.' % (
                  base.ROOT, DIR, ' и отмечу в журнале гипотез' if r.get('hyp') else '')]
        return 0, 'vopros', c.ask(r, '\n'.join(q), 'да или поправка человека')
    return 0, 'gotovo', c.say(done_text(r))


def done_text(r):
    if not r.get('path'):
        return 'Интент не записан.'
    s = 'Интент записан: %s/%s.' % (base.ROOT, r['path'])
    if r.get('open'):
        s += ' Открытых вопросов: %d — закройте их до начала работы.' % r['open']
    return s + (' Дальше — постановка задачи: скажите «поставь задачу» и назовите этот файл.')


def next_step(rab, r):
    st = r['step']
    if st == 'questions':
        osh = check_questions(rab, r)
        if osh:
            return c.failed(r, 'список вопросов', osh, questions_file(rab, r), rab)
        r['step'] = 'ask_block'  # вопрос об очевидном — и когда у модели вопросов нет
        return None
    if st == 'draft':
        osh = check_draft(rab, r)
        if osh:
            return c.failed(r, 'интент', osh, draft_file(rab, r), rab)
        r['shown'] = otpechatok(c.read_draft(draft_file(rab, r)))
        r['step'] = 'write_ok'
        return None
    return 10, 'vhod', c.error('сейчас шаг «%s» — next не нужен' % st, c.where_cmd(r))


def answer(rab, r, t):
    st = r['step']
    if st == 'pick':
        n = c.hyp_number(t)
        if not n:
            return 10, 'vhod', c.ask(r, 'Назовите номер гипотезы, например «Г3».', 'номер гипотезы')
        return take(rab, r, n)
    if st == 'unchecked':
        n = c.nomer(t)
        if n == 1:
            r['step'] = 'done'
            return 0, 'gotovo', c.say('Хорошо. Скажите «проверь гипотезу Г%d».' % r['hyp'])
        if n != 2:
            return 10, 'vhod', c.ask(r, 'Ответьте номером: 1 — сначала проверить · 2 — собрать без проверки.')
        r['mark'], r['purpose'] = True, 'experiment'
        r['confirmations'].append({'gate': 'без проверки', 'words': t, 'time': c.now()})
        r['step'] = 'questions'
        return None
    if st == 'kind':
        n = c.nomer(t)
        if n not in KINDS:
            return 10, 'vhod', c.ask(r, 'Ответьте номером от 1 до 4.')
        r['itype'] = KINDS[n]
        r['step'] = 'questions'
        return None
    if st == 'ask_block':
        r['owner'] = t
        r['step'] = 'draft'
        return None
    if st == 'write_ok':
        if c.YES.match(t):
            ne = write(rab, r, t)
            if ne == 'izmenen':
                r['step'] = 'draft'
                c.save(rab, r)
                return 10, 'vhod', c.error('черновик интента изменён после показа человеку — его «да» относилось '
                                           'к другому тексту', 'Выполни: %s next id=%s — программа проверит черновик и '
                                           'покажет его заново.' % (c.KOM, r['id']))
            r['step'] = 'done'
            if ne:
                return 0, 'gotovo', c.say(ne)
            return None
        if c.NO.match(t):
            r['step'] = 'done'
            return 0, 'gotovo', c.say('Хорошо, интент не записываю. Черновик — %s.' % c.rel(rab, draft_file(rab, r)))
        r.setdefault('popravki', []).append(t)
        r['step'] = 'draft'
        c.save(rab, r)
        return 0, 'rabota', draft_text(rab, r)
    return 10, 'vhod', c.error('сейчас шаг «%s» — ответа человека он не ждёт' % st, c.where_cmd(r))
