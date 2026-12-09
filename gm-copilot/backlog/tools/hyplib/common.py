# -*- coding: utf-8 -*-
"""Общее для трёх ходов (сигналы, проверка, интент): хранение прогона, тексты указаний, улики из базы.

Улика — строка «> <цитата> — <файл от корня базы>»: файл есть в фактах базы (kb.py), цитата дословно есть в
файле или в его сверенных фактах, раздел файла — из разрешённых для этого места. Числа модели — только те, что
есть в уликах, фактах базы, журнале или словах человека (numbers_known).
"""
import datetime
import json
import os
import re

from kblib import base
from kblib import flow as kbflow
from hyplib import vklady

KOM = 'python tools/hyp.py'
# согласие одним словом — только явное; «хорошо», «конечно», «давай», «так» — лишь после «да» (проверка Кими, круг 6:
# «хорошо» записало гипотезу в журнал)
SOGLASIE = (r'yes|ок|ok|окей|подходит|верно|всё верно|все верно|согласен|согласна|подтверждаю|'
            r'записывай|запиши|записать|пиши')
POSLE_DA = SOGLASIE + r'|хорошо|конечно|давай|так'
YES = re.compile(r'^\s*(?:да\b[\s,!.]*(?:(?:%s)\b[\s,!.]*)*|(?:%s)\b[\s,!.]*)$' % (POSLE_DA, SOGLASIE), re.I)
NO = re.compile(r'^\s*(?:нет|no|не надо|не записывай|не пиши|стоп|отмена)[\s.!)]*$', re.I)
RX_G = re.compile(r'(?<![А-Яа-яЁёA-Za-z0-9])Г\s*(\d{1,6})(?!\d)')
RX_G_TOLKO = re.compile(r'^\s*Г\s*(\d{1,6})\s*[.!]?\s*$')
RX_DATA = re.compile(r'(?<![\d-])20\d\d-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?![\d-])')


def now():
    return datetime.datetime.now().strftime('%Y-%m-%d %H:%M')


def nomer(t):
    """Номер варианта — только когда весь ответ и есть номер («2», «вариант 2», «2.»): «3 дня подумаю» — не вариант 3
    (проверка Fable 04.12)."""
    m = re.match(r'^\s*(?:вариант\s*|№\s*)?(\d{1,2})\s*[.!)]?\s*$', (t or '').strip().lower())
    return int(m.group(1)) if m else None


def nomer_s_prichinoy(t):
    """(номер, причина): «3 — дорого», «3, дорого», «3: дорого»; номер без причины — (номер, ''); иначе (None, '')."""
    n = nomer(t)
    if n is not None:
        return n, ''
    m = re.match(r'^\s*(\d{1,2})\s*[—–\-.,:)]\s*(\S.*)$', (t or '').strip(), re.S)
    return (int(m.group(1)), m.group(2).strip()) if m else (None, '')


def nomera_spiskom(t):
    """Номера через запятую — только когда весь ответ из них («1, 3», «1 и 3»); иначе None."""
    if not re.match(r'^\s*\d{1,2}(?:\s*(?:,|;|и)\s*\d{1,2})*\s*[.!]?\s*$', t or ''):
        return None
    return [int(x) for x in re.findall(r'\d+', t)]


def hyp_number(t):
    """Номер гипотезы — «Г3» отдельным словом где угодно в ответе («проверим Г3»), или ответ — одно число."""
    m = RX_G.search(t or '')
    if m:
        return int(m.group(1))
    m = re.match(r'^\s*(\d{1,6})\s*$', t or '')
    return int(m.group(1)) if m else None


# ---------------------------------------------------------------- хранение

def hyp_dir(rab):
    return os.path.join(rab, '.backlog', 'hyp')


def run_dir(rab, r):
    return os.path.join(hyp_dir(rab), r['id'])


def new_run(rab, kind):
    rid = 'H' + datetime.datetime.now().strftime('%Y%m%d%H%M%S')
    n = 1
    while os.path.exists(os.path.join(hyp_dir(rab), 'ход', rid + '.json')):
        n += 1
        rid = rid[:15] + '-%d' % n
    return {'id': rid, 'kind': kind, 'created': now(), 'step': None, 'answers': [], 'confirmations': []}


def load(rab, rid):
    if not re.match(r'^H\d{14}(-\d+)?$', rid or ''):
        return None
    p = os.path.join(hyp_dir(rab), 'ход', rid + '.json')
    if not os.path.isfile(p):
        return None
    with open(p, encoding='utf-8') as f:
        return json.load(f)


def save(rab, r):
    os.makedirs(os.path.join(hyp_dir(rab), 'ход'), exist_ok=True)
    with open(os.path.join(hyp_dir(rab), 'ход', r['id'] + '.json'), 'w', encoding='utf-8') as f:
        json.dump(r, f, ensure_ascii=False, indent=1)


def rel(rab, p):
    return os.path.relpath(p, rab).replace(os.sep, '/')


def draft(rab, r, name):
    os.makedirs(run_dir(rab, r), exist_ok=True)
    return os.path.join(run_dir(rab, r), name)


def read_draft(p):
    """Текст файла модели; None — файла нет; False — файл не в UTF-8 (проверка Кими, круг 6: черновик в cp1251
    проходил сверку с заменой знаков и падал сбоем при записи)."""
    if not os.path.isfile(p):
        return None
    try:
        with open(p, 'rb') as f:
            f.read().decode('utf-8-sig')
    except UnicodeDecodeError:
        return False
    return kbflow.read_model_file(p)  # UTF-8 с меткой или без, NFC


def net_fayla(rab, p):
    """Почему файла модели нет для сверки: не записан, пуст или записан не в UTF-8."""
    if not os.path.isfile(p):
        return 'нет файла %s' % rel(rab, p)
    if read_draft(p) is False:
        return 'файл %s не в кодировке UTF-8 — запиши его заново своим инструментом записи, в UTF-8' % rel(rab, p)
    return 'файл %s пуст' % rel(rab, p)


# ---------------------------------------------------------------- тексты указаний

def ask(r, question, hint='ответ человека'):
    return ('СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением, без своих добавлений:\n«%s»\n\n'
            'Его ответ передай как есть, его словами: %s answer id=%s text="<%s>"\n' % (question, KOM, r['id'], hint))


def say(text, after=''):
    return 'СКАЖИ ЧЕЛОВЕКУ дословно:\n«%s»\n\n%s' % (text, after or 'Больше ничего не делай.\n')


def error(what, then):
    return 'КОМАНДА НЕ ПРОШЛА: %s.\n%s\n' % (what, then)


def where_cmd(r):
    return 'Потерял нить — выполни: %s where id=%s' % (KOM, r['id'])


def failed(r, what, osh, p, rab):
    return 10, 'vhod', error('%s не прошёл проверку:\n- %s' % (what, '\n- '.join(osh[:30])),
                             'Исправь %s и снова выполни: %s next id=%s' % (rel(rab, p), KOM, r['id']))


def record_answer(r, t):
    r['answers'].append({'step': r['step'], 'text': t, 'time': now()})


# ---------------------------------------------------------------- база и улики

def base_ready(rab):
    """'' — база знаний собрана (есть сверенные факты); иначе — что сказать человеку."""
    store = base.load_store(rab)
    if not any(e.get('facts') for e in store['files'].values()):
        return ('Базы знаний о продукте ещё нет — гипотезы строятся только на её фактах. Сначала соберите базу: '
                'скажите «собери базу знаний».')
    return ''


def section_has_facts(rab, k):
    store = base.load_store(rab)
    return any(e.get('facts') for x, e in store['files'].items() if base.section_of(x) == k)


def base_date(rab):
    p = os.path.join(base.root(rab), *base.MARKER.split('/'))
    try:
        with open(p, encoding='utf-8', errors='replace') as f:
            m = re.search(r'^(?:Обновлена knowledge-base|База подтверждена владельцем):\s*(\S+)', f.read(), re.M)
        return m.group(1) if m else '—'
    except OSError:
        return '—'


class Evidence(kbflow.Uliki):
    """Сверка улик с базой — та же, что у связности базы знаний (kblib.flow.Uliki): файл по пути или уникальному
    имени, цитата — в тексте файла или в сверенных цитатах его фактов, не режет слово или число. Файлы модулей
    набора, объявленные источниками сигналов (vklady), — тоже улики: раздел у них тот, что объявил модуль."""

    def __init__(self, rab):
        super(Evidence, self).__init__(rab)
        self.dop = {k: v for k, v in vklady.istochniki(rab).items() if k not in self.store['files']}

    def resolve(self, f):
        r = super(Evidence, self).resolve(f)
        if r or not self.dop:
            return r
        f = base.nfc(f).strip().strip('`«»"')
        if f.startswith(base.ROOT + '/'):
            f = f[len(base.ROOT) + 1:]
        if f in self.dop:
            return f
        v = [x for x in self.dop if os.path.basename(x) == f]
        return v[0] if len(v) == 1 and f not in self.by_name else None

    def text(self, f):
        if f in self.dop:
            if f not in self.texts:
                self.texts[f] = base.text_of(self.dop[f]['put'])[0] or ''
            return self.texts[f]
        return super(Evidence, self).text(f)

    def razdel(self, f):
        return self.dop[f]['razdel'] if f in self.dop else base.section_of(f)

    def modul(self, f, q):
        """Для улики из файла модуля: (ошибка или '', дата устаревшего значения или ''); файл базы — ('', '')."""
        if f not in self.dop:
            return '', ''
        return vklady.proverit_stroku(self.dop[f], self.text(f), q)

    def numbers_in_sections(self, sections):
        out = set()
        for x, e in self.store['files'].items():
            if base.section_of(x) in sections:
                for f in e.get('facts', []):
                    out.update(base.numbers(f['quote']))
        return out

    def all_numbers(self):
        return self.numbers_in_sections(set(base.FOLDERS))


RX_ULIKA_FAYL = re.compile(r'^(\s*>.*?)\s[—–-]\s(?!.*\s[—–-]\s)([^\n]*)$', re.M)


def bez_fayla_ulik(text):
    """Строки улик «> цитата — файл» без файла, когда хвост — путь или имя файла: путь в базе начинается с номера
    раздела («04-Метрики-и-цели/…»), это не число текста (проверка Кими, круг 6: шаблон плана просил улики, а сверка
    чисел их отклоняла)."""
    def bez(m):
        hvost = m.group(2).strip()
        return m.group(1) if ('/' in hvost or re.search(r'\.[A-Za-z0-9]{2,5}$', hvost)) else m.group(0)
    return RX_ULIKA_FAYL.sub(bez, text or '')


def unknown_numbers(text, known):
    """Числа текста, которых нет в known. Не считаются: настоящие даты ГГГГ-ММ-ДД (пометки «со слов руководителя,
    <дата>»; «2027-99-99» — не дата, его числа считаются) и файлы в строках улик."""
    return [x for x in base.numbers(RX_DATA.sub(' ', bez_fayla_ulik(text))) if x not in known]


RX_PROBLEM = re.compile(r'мы верим, что .+потому что.+мы поймем, что правы, если .+', re.S)
RX_SOLUTION = re.compile(r'мы верим, что .+приведет к .+потому что.+мы поймем, что правы, если .+', re.S)
RX_VELICHINA = re.compile(r'изменит\w*\s+на\s+[^.;]*?\d[^.;]*?\s+за\s+\S', re.S)
PLACEHOLDER = 'которые назначит владелец продукта'


def _slova(t):
    return [w for w in re.findall(r'[а-яa-z0-9]+', base.norm(t)) if len(w) >= 3]


def est_slova(chto, gde):
    """Слова chto есть в gde с точностью до окончания («владельцы» ~ «владельцев»)."""
    v = _slova(gde)
    for a in _slova(chto):
        if len(a) < 4:  # «лет», «мсб», «при» — целиком (проверка Кими, круг 6: короткое слово не совпадало с собой)
            if a not in v:
                return False
            continue
        k = max(4, len(a) - 3)
        if not any(b[:min(k, len(b))] == a[:min(k, len(b))] and min(len(a), len(b)) >= min(k, 4) for b in v):
            return False
    return True


def check_formulation(form, tip, segment, metric, known):
    """Ошибки формулировки гипотезы — одно правило для сигналов и переформулировки (проверка Fable 04.12): формула
    по типу; сегмент и метрика — внутри формулировки; величина и период числом («изменится на … за …») или дословная
    заглушка порога; числа — только из known."""
    osh = []
    low = (form or '').lower().replace('ё', 'е')
    if not (RX_SOLUTION if tip == 'решение' else RX_PROBLEM).search(low):
        osh.append('формулировка не по формуле %s' % ('решения' if tip == 'решение' else 'проблемы'))
    for pole, v in (('сегмент', segment), ('метрика', metric)):
        if v and not est_slova(v, form):
            osh.append('в формулировке нет %s «%s» — назови его словами базы' % (
                'сегмента' if pole == 'сегмент' else 'метрики', v))
    lishnie = unknown_numbers(form, known)
    if lishnie:
        osh.append('в формулировке числа %s, которых нет в целях и метриках базы (03, 04) — возьми оттуда или '
                   'напиши «%s»' % (', '.join(lishnie), PLACEHOLDER))
    elif PLACEHOLDER not in form and not RX_VELICHINA.search(RX_DATA.sub('дата', low.split('правы', 1)[-1])):
        osh.append('нет величины и периода: «изменится на <число> за <период>» числами из 03, 04 — или дословно '
                   '«изменится на величину и за период, %s»' % PLACEHOLDER)
    return osh


def parse_blocks(text, level='## '):
    """Текст по заголовкам уровня: [(заголовок, [строки])]."""
    out, tek = [], None
    for s in (text or '').split('\n'):
        if s.startswith(level) and not s.startswith(level + '#'):
            tek = (s[len(level):].strip(), [])
            out.append(tek)
        elif tek is not None:
            tek[1].append(s)
    return out


def fields(lines):
    """«Поле: значение» → словарь (ключ в нижнем регистре); улики «> …» — списком под последним полем."""
    out, ul, last = {}, {}, None
    for s in lines:
        st = s.strip()
        if st.startswith('>') and last:
            ul.setdefault(last, []).append(st)
            continue
        m = re.match(r'^([А-Яа-яЁёA-Za-z /-]+):\s*(.*)$', st)
        if m:
            last = m.group(1).strip().lower()
            out[last] = m.group(2).strip()
    return out, ul
