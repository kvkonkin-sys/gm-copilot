# -*- coding: utf-8 -*-
"""Журнал гипотез — 07-Гипотезы-и-эксперименты/ГИПОТЕЗЫ.md в формате базы GM Copilot: базы взаимно читаются.

Контракт: Journal(текст) — записи «## Г<N>. название» с полями «- **Поле:** значение» и секциями «### …»;
правки — только через методы (add, set_status, set_field, set_section, add_intent, rewrite_formulation): чужие
строки не трогаются ни на символ. Права на статусы — RIGHTS: какой навык какой статус ставит; «в разработке»,
«подтверждена», «опровергнута» ставит только человек. similar() — дубли по основам слов (порог 0,6, как в основе).
"""
import datetime
import os
import re

DIR = '07-Гипотезы-и-эксперименты'
FILE = 'ГИПОТЕЗЫ.md'
HEADER = '# Журнал гипотез'
STATUSES = ('сформулирована', 'требует проверки', 'проверять', 'переформулировать', 'отклонена', 'интент собран',
            'в разработке', 'подтверждена', 'опровергнута')
RIGHTS = {'signals': ('требует проверки',), 'check': ('проверять', 'требует проверки', 'отклонена'),
          'intent': ('интент собран',)}
CLOSED = ('отклонена', 'опровергнута')
TYPES = ('проблема', 'решение')
SECTIONS = ('РЕЗУЛЬТАТ · сигналы', 'РЕЗУЛЬТАТ · проверка', 'План проверки', 'Интент')
STUB = {'РЕЗУЛЬТАТ · сигналы': 'не проводилось', 'РЕЗУЛЬТАТ · проверка': 'не проводилась', 'Интент': 'не собран'}
KEYS = {'РЕЗУЛЬТАТ · сигналы': ('главный_вывод', 'сигналы_внутренние', 'сигналы_внешние', 'сигналы_обращения',
                                'гипотезы', 'дыры_базы', 'дата_базы'),
        'РЕЗУЛЬТАТ · проверка': ('гипотеза', 'сегмент', 'метрика', 'ценность', 'вердикт', 'основание_вердикта',
                                 'план_проверки'),
        'План проверки': ('архетип', 'нужно_ли_поле', 'что_неизвестно', 'метод', 'исполнитель_и_срок',
                          'останется_неизвестным', 'валидация_эффекта', 'файл')}
PLACEHOLDER = 'которые назначит владелец продукта'
RX_HEAD = re.compile(r'^##\s*Г\s*(\d{1,6})\s*[.:]?\s*(.*)$')
RX_FIELD = re.compile(r'^- \*\*([^*:]+):\*\*\s?(.*)$')
RX_SECTION = re.compile(r'^###\s+(.+?)\s*(?:\[ОБНОВЛЕНО:[^\]]*\])?\s*$')


def today():
    return datetime.date.today().isoformat()


def path(base_root):
    return os.path.join(base_root, DIR, FILE)


def one_line(v):
    return re.sub(r'\s+', ' ', (v or '').replace('[ОБНОВЛЕНО', '[обновлено')).strip()


class JournalError(ValueError):
    """Журнал не в том виде, чтобы его править кодом: сказать человеку, что поправить."""


class Entry(object):
    def __init__(self, n, title, start, end):
        self.n, self.title, self.start, self.end = n, title, start, end


class Journal(object):
    def __init__(self, text=''):
        self.lines = (text or '').replace('\r\n', '\n').split('\n')
        if not (text or '').strip():
            self.lines = [HEADER, '']
        self._parse()

    def _parse(self):
        self.entries, starts, kod = [], [], False
        for i, s in enumerate(self.lines):
            if s.strip().startswith(('```', '~~~')):
                kod = not kod
                continue
            m = None if kod else RX_HEAD.match(s)
            if m:
                starts.append((i, int(m.group(1)), m.group(2).strip()))
        if kod:
            raise JournalError('в журнале гипотез незакрытый блок кода — закройте его руками')
        seen = set()
        for k, (i, n, t) in enumerate(starts):
            if n in seen:
                raise JournalError('в журнале гипотез номер Г%d встречается дважды — поправьте руками' % n)
            seen.add(n)
            end = starts[k + 1][0] if k + 1 < len(starts) else len(self.lines)
            self.entries.append(Entry(n, t, i, end))

    def text(self):
        return '\n'.join(self.lines).rstrip('\n') + '\n'

    def get(self, n):
        return next((e for e in self.entries if e.n == n), None)

    def field(self, e, name):
        for s in self.lines[e.start + 1:e.end]:
            m = RX_FIELD.match(s)
            if m and m.group(1).strip().lower() == name.lower():
                return m.group(2).strip()
        return None

    def status(self, e):
        """Статус из канона — как бы его ни набрал человек: «Опровергнута», «отклонена.», «в разработке (с 01.12)»;
        не из канона — строка как есть (её вызывающий не примет: на неизвестном останавливаемся, проверка Fable)."""
        v = re.sub(r'\s*\(обновл[её]н[^)]*\)\s*$', '', self.field(e, 'Статус') or '').strip()
        n = v.lower().replace('ё', 'е')
        for s in sorted(STATUSES, key=len, reverse=True):
            if n == s.replace('ё', 'е') or re.match(r'^%s(?![а-яa-z])' % re.escape(s.replace('ё', 'е')), n):
                return s
        return v

    def kind(self, e):
        """«проблема», «решение» или как набрано, если иначе (вызывающий остановится); поля нет — «проблема»."""
        v = (self.field(e, 'Тип') or 'проблема').strip()
        n = v.lower()
        return next((x for x in TYPES if n == x or n.startswith(x + ' ') or n.rstrip('.') == x), v)

    def closed(self, e):
        """Закрыта: статус «отклонена» или «опровергнута», или владелец решил «отклонена» (проверка Fable 04.12:
        решение владельца не закрывало гипотезу, и её можно было завести и проверить заново)."""
        reshenie = (self.field(e, 'Решение') or '').lower()
        return self.status(e) in CLOSED or reshenie.startswith('отклонен')

    def why_closed(self, e):
        rez = self.section(e, 'РЕЗУЛЬТАТ · проверка') or ''
        m = re.search(r'^основание_вердикта:\s*(.+)$', rez, re.M)
        return (m.group(1) if m else '') or self.field(e, 'Ответ владельца') or '—'

    def verdict(self, e):
        """Последний вердикт проверки из «РЕЗУЛЬТАТ · проверка» или None."""
        m = re.search(r'^вердикт:\s*(\S+)', self.section(e, 'РЕЗУЛЬТАТ · проверка') or '', re.M)
        return m.group(1) if m else None

    def section(self, e, name):
        """Текст секции (без заголовка) или None."""
        a, b = self._section_span(e, name)
        if a is None:
            return None
        return '\n'.join(self.lines[a + 1:b]).strip()

    def _section_span(self, e, name):
        a = None
        for i in range(e.start + 1, e.end):
            m = RX_SECTION.match(self.lines[i])
            if m and a is None and m.group(1).strip().lower() == name.lower():
                a = i
            elif m and a is not None:
                return a, i
        return (a, e.end) if a is not None else (None, None)

    def _reparse(self):
        self._parse()

    # ---------------------------------------------------------------- правки

    def next_number(self):
        return max([e.n for e in self.entries] or [0]) + 1

    def add(self, fields, status, who):
        """Новая запись по канону; → номер. fields: название, тип, решает, формулировка, сегмент, метрика,
        основание, откуда, основа, источники."""
        if status not in RIGHTS.get(who, ()):
            raise JournalError('статус «%s» этот навык не ставит' % status)
        n = self.next_number()
        s = ['## Г%d. %s' % (n, one_line(fields['название'])),
             '- **Статус:** %s (обновлён %s)' % (status, today()),
             '- **Тип:** %s' % fields['тип']]
        if fields['тип'] == 'решение':
            s.append('- **Решает:** %s' % (fields.get('решает') or '—'))
        for k, name in (('формулировка', 'Формулировка'), ('сегмент', 'Сегмент'), ('метрика', 'Метрика'),
                        ('основание', 'Основание')):
            s.append('- **%s:** %s' % (name, one_line(fields[k])))
        s += ['- **Решение:** не разобрана',
              '- **Откуда:** %s' % one_line(fields.get('откуда') or 'предложил GM Copilot'),
              '- **Основа:** %s' % one_line(fields.get('основа') or 'нет'),
              '- **Источники:** %s' % one_line(fields.get('источники') or '—'),
              '- **Направление:** не указано', '- **Этап пути:** не указано', '']
        for sec in ('РЕЗУЛЬТАТ · сигналы', 'РЕЗУЛЬТАТ · проверка', 'Интент'):
            s += ['### ' + sec, STUB[sec], '']
        while self.lines and not self.lines[-1].strip():
            self.lines.pop()
        self.lines += [''] + s
        self._reparse()
        return n

    def set_field(self, e, name, value, gotovo=False):
        """gotovo — значение уже собрано программой (с пометкой [ОБНОВЛЕНО]): не пропускать через one_line, иначе
        пометка станет строчной (проверка Fable)."""
        value = value if gotovo else one_line(value)
        for i in range(e.start + 1, e.end):
            m = RX_FIELD.match(self.lines[i])
            if m and m.group(1).strip().lower() == name.lower():
                self.lines[i] = '- **%s:** %s' % (m.group(1).strip(), value)
                return
        # нет поля — дописать перед первой секцией
        k = next((i for i in range(e.start + 1, e.end) if RX_SECTION.match(self.lines[i])), e.end)
        while k > e.start + 1 and not self.lines[k - 1].strip():
            k -= 1
        self.lines.insert(k, '- **%s:** %s' % (name, value))
        self._reparse()

    def set_status(self, e, status, who):
        if status not in RIGHTS.get(who, ()):
            raise JournalError('статус «%s» этот навык не ставит' % status)
        self.set_field(e, 'Статус', '%s (обновлён %s)' % (status, today()), gotovo=True)

    def block(self, name, values):
        keys = KEYS[name]
        if set(values) != set(keys):
            raise JournalError('блок «%s»: нужны ровно поля %s' % (name, ', '.join(keys)))
        return ['%s: %s' % (k, one_line(values[k]) or '—') for k in keys]

    def set_section(self, e, name, values):
        """Блок секции целиком; заменяет заготовку, а прежний блок — с пометкой [ОБНОВЛЕНО: дата]."""
        body = self.block(name, values)
        a, b = self._section_span(e, name)
        if a is None:  # «План проверки» — после «проверки», перед «Интент»
            a2, _ = self._section_span(e, 'Интент')
            k = a2 if a2 is not None else e.end
            self.lines[k:k] = ['### ' + name] + body + ['']
        else:
            old = '\n'.join(self.lines[a + 1:b]).strip()
            head = '### ' + name + ('' if old in ('', STUB.get(name)) else ' [ОБНОВЛЕНО: %s]' % today())
            self.lines[a:b] = [head] + body + ['']
        self._reparse()

    def add_intent(self, e, rel):
        if not re.match(r'^_Интенты/[^\s#`\[\]|]+\.md$', rel):
            raise JournalError('путь интента не в _Интенты/: %s' % rel)
        a, b = self._section_span(e, 'Интент')
        if a is None:
            self.lines[e.end:e.end] = ['### Интент', rel, '']
        else:
            body = [s for s in self.lines[a + 1:b] if s.strip()]
            if rel in body:
                return
            body = [s for s in body if s.strip() != STUB['Интент']] + [rel]
            self.lines[a:b] = [self.lines[a]] + body + ['']
        self._reparse()

    def rewrite_formulation(self, e, text):
        self.set_field(e, 'Формулировка', '%s [ОБНОВЛЕНО: %s]' % (one_line(text), today()), gotovo=True)

    def add_threshold(self, e, words):
        f = re.sub(r'\s*\[ОБНОВЛЕНО:[^\]]*\].*$', '', self.field(e, 'Формулировка') or '', flags=re.I)
        self.set_field(e, 'Формулировка', '%s [ОБНОВЛЕНО: %s] Владелец назначил: %s' % (f, today(), one_line(words)),
                       gotovo=True)

    def threshold(self, e):
        m = re.search(r'Владелец назначил:\s*(.+)$', self.field(e, 'Формулировка') or '')
        return m.group(1).strip() if m else ''

    def formulation(self, e):
        """Формулировка без пометки и назначенного порога."""
        return re.sub(r'\s*\[ОБНОВЛЕНО:[^\]]*\].*$', '', self.field(e, 'Формулировка') or '', flags=re.I).strip()

    def threshold_missing(self, e):
        f = self.field(e, 'Формулировка') or ''
        return PLACEHOLDER in f and 'Владелец назначил:' not in f


def load(base_root):
    p = path(base_root)
    if not os.path.isfile(p):
        return Journal('')
    with open(p, 'rb') as f:
        b = f.read()
    try:
        return Journal(b.decode('utf-8-sig'))
    except UnicodeDecodeError:  # переписать с заменой знаков — испортить журнал человека (проверка Fable)
        raise JournalError('журнал гипотез не в UTF-8 — пересохраните его в UTF-8, программа его не правит')


def save(base_root, j):
    p = path(base_root)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, 'w', encoding='utf-8', newline='\n') as f:
        f.write(j.text())


# ---------------------------------------------------------------- дубли

STOP = set('мы верим что у для при по на в во из от до за и а но или не же ли бы как так это эта этот эти есть быть будет '
           'приведёт приведет потому поймём поймем правы если изменится величина период их его её ее с со к ко о об то '
           'тот та те'.split())
WORD = re.compile(r'[0-9A-Za-zА-Яа-яЁё]+')
DUP_AT = 0.6


def words(text):
    out = set()
    for w in WORD.findall((text or '').lower().replace('ё', 'е')):
        if w in STOP or len(w) < 3:
            continue
        out.add(w[:max(4, len(w) - 2)] if len(w) > 4 else w)
    return out


def score(a, b):
    if not a or not b:
        return 0.0
    m = min(len(a), len(b))
    return len(a & b) / float(m if m >= 5 else len(a | b))


def _bez_obshchego(text, obshchee):
    text = (text or '').replace(PLACEHOLDER, ' ')
    return words(text) - words(' '.join(obshchee))


def similar(j, text, skip=None, obshchee=()):
    """[(оценка, Г<N>, закрыта ли)] — похожие записи журнала, по убыванию. Заглушка порога и слова сегмента и
    метрики (obshchee) не считаются: две разные боли одного сегмента — не дубль (проверка Fable 04.12)."""
    want = _bez_obshchego(text, obshchee)
    hits = []
    for e in j.entries:
        if e.n == skip:
            continue
        s = score(want, _bez_obshchego(e.title + ' ' + j.formulation(e), obshchee +
                                      ((j.field(e, 'Сегмент') or ''), (j.field(e, 'Метрика') or ''))))
        if s >= DUP_AT:
            hits.append((s, e.n, j.closed(e)))
    return sorted(hits, key=lambda x: -x[0])
