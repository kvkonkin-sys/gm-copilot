# -*- coding: utf-8 -*-
"""Лестница приведения ключей — своя для каждого типа ключа.

Ступени по порядку, первая сработавшая решает; сравнение — по приведённой форме, хранится исходное написание:
  trim       — пробелы по краям (и неразрывные, табуляция)                     класс 5
  case       — регистр и «ё»                                                     класс 5
  lookalike  — латиница вместо кириллицы в одинаковых буквах (C/С, B/В, …)       класс 2
  punct      — знаки и пробелы внутри                                             класс 2
  prefix     — потерянный буквенный префикс, только если подходит ровно одна позиция класс 2
  zeros      — потерянные ведущие нули, только если дополненный вариант есть и он один класс 3
  revision   — суффикс ревизии (rev, изм., ред., версия); исполнение по ЕСКД (-01, исп. 2) не снимается класс 4
Ни одна ступень не применяется без «да» человека: результат ступени — предложение.
У ИНН — только обрезка пробелов: ведущий ноль значим, латиница в ИНН — ошибка, а не написание."""
import re

LADDERS = {
    'part': ['trim', 'case', 'lookalike', 'punct', 'prefix', 'zeros', 'revision'],
    'wo': ['trim', 'case', 'lookalike', 'punct', 'zeros'],
    'so': ['trim', 'case', 'lookalike', 'punct', 'zeros'],
    'asset': ['trim', 'case', 'lookalike', 'punct', 'zeros'],
    'lot': ['trim', 'case', 'lookalike', 'punct'],
    'inn': ['trim'],
}
RULE_CLASS = {'trim': 5, 'case': 5, 'lookalike': 2, 'punct': 2, 'prefix': 2, 'zeros': 3, 'revision': 4}
RULE_TITLE = {
    'trim': 'лишние пробелы по краям',
    'case': 'другой регистр букв или «ё»',
    'lookalike': 'латинские буквы вместо одинаковых русских',
    'punct': 'другие знаки и пробелы внутри',
    'prefix': 'потерян буквенный префикс',
    'zeros': 'потеряны ведущие нули',
    'revision': 'суффикс ревизии',
}
_LOOK = str.maketrans('ABEKMHOPCTX', 'АВЕКМНОРСТХ')  # заглавные латинские → такие же на вид русские
_WS = ' \t   \r\n'
RX_REVISION = re.compile(r'[\s_,\-]*(?:rev|изм|ред|версия|вер)\.?\s*([0-9A-Za-zА-Яа-яЁё]{1,4})\s*$', re.I)
RX_ESKD = re.compile(r'(?:-\d{2}|исп\.?\s*\d+)\s*$', re.I)


def f_trim(s):
    return s.strip(_WS)


def f_case(s):
    return f_trim(s).upper().replace('Ё', 'Е')


def f_look(s):
    return f_case(s).translate(_LOOK)


def f_punct(s):
    return re.sub(r'[^0-9A-ZА-Я]', '', f_look(s))


FORMS = {'trim': f_trim, 'case': f_case, 'lookalike': f_look, 'punct': f_punct}


def strip_revision(s):
    """'ФЛ-0310 изм.3' → ('ФЛ-0310', '3'); исполнение ЕСКД и прочее — (s, None)."""
    m = RX_REVISION.search(s or '')
    if not m or not s[:m.start()].strip():
        return s, None
    return s[:m.start()], m.group(1)


def looks_like_eskd(s):
    return bool(RX_ESKD.search(s or ''))


class Outcome(object):
    """Итог сведения одного ключа.
    status: exact | approved | proposed | rejected | unmatched | ambiguous | empty | no_master."""

    def __init__(self, status, cls=None, rule=None, target=None, canon=None, candidates=None, note=None,
                 revision=None, by=None, at=None):
        self.status, self.cls, self.rule, self.target, self.canon = status, cls, rule, target, canon
        self.candidates, self.note, self.revision, self.by, self.at = candidates or [], note, revision, by, at


class Matcher(object):
    """Справочник одного типа ключа: написание на стороне правды → канон (код позиции, (номер, год) заказа …).
    pick(канон-список, строка) — выбор среди нескольких канонов одного написания (год заказа); вернуть список."""

    def __init__(self, key_type, entries, decisions=None, pick=None):
        self.key_type = key_type
        self.ladder = LADDERS[key_type]
        self.by_spelling = {}
        for spelling, canon in entries:
            if spelling:
                lst = self.by_spelling.setdefault(spelling, [])
                if canon not in lst:
                    lst.append(canon)
        self.decisions = decisions or {}
        self.pick = pick
        self.forms = {}
        for rule in ('trim', 'case', 'lookalike', 'punct'):
            d = {}
            for sp in self.by_spelling:
                d.setdefault(FORMS[rule](sp), set()).add(sp)
            self.forms[rule] = d
        self.noprefix = {}
        self.nozeros = {}
        for sp in self.by_spelling:
            p = f_punct(sp)
            m = re.match(r'^[A-ZА-Я]+(?=\d)', p)
            if m:
                self.noprefix.setdefault(p[m.end():], set()).add(sp)
            self.nozeros.setdefault(p.lstrip('0'), set()).add(sp)

    def _canons(self, spellings, ctx):
        out = []
        for sp in sorted(spellings):
            for c in self.by_spelling.get(sp, []):
                if c not in out:
                    out.append(c)
        if self.pick and len(out) > 1:
            out = self.pick(out, ctx)
        return out

    def _one(self, spellings, ctx):
        """Ровно одна позиция → (написание, канон); несколько → (None, [каноны]); ничего → (None, [])."""
        canons = self._canons(spellings, ctx)
        if len(canons) == 1:
            sp = next(s for s in sorted(spellings) if canons[0] in self.by_spelling[s])
            return sp, canons[0]
        return None, canons

    def resolve(self, value, ctx=None):
        v = value if value is not None else ''
        if not f_trim(v):
            return Outcome('empty')
        if not self.by_spelling:
            return Outcome('no_master')
        dec = self.decisions.get((self.key_type, v))
        if dec is not None and dec['decision'] == 'yes' and dec['target'] in self.by_spelling:
            sp, canon = self._one({dec['target']}, ctx)
            if sp is not None:
                return Outcome('approved', dec['cls'], dec['rule'], sp, canon, revision=dec.get('revision'),
                               by=dec['by'], at=dec['at'])
        if v in self.by_spelling:
            sp, canon = self._one({v}, ctx)
            if sp is not None:
                return Outcome('exact', target=sp, canon=canon)
            return self._ambiguous(v, canon)
        for rule in self.ladder:
            sps, revision = self._rung(rule, v)
            if not sps:
                continue
            sp, canon = self._one(sps, ctx)
            if sp is None:
                return self._ambiguous(v, canon, rule)
            if dec is not None and dec['decision'] == 'no' and dec['target'] == sp:
                return Outcome('rejected', RULE_CLASS[rule], rule, sp, None, by=dec['by'], at=dec['at'],
                               note='приведение «%s → %s» отклонено' % (v, sp))
            return Outcome('proposed', RULE_CLASS[rule], rule, sp, canon, revision=revision)
        note = None
        if self.key_type == 'part' and looks_like_eskd(v):
            note = 'похоже на исполнение по ЕСКД — это другое изделие, его суффикс не снимается'
        if self.key_type == 'inn':
            digits = re.sub(r'\D', '', v)
            if len(digits) not in (10, 12):
                note = 'ИНН из %d цифр: ведущий ноль не дописывается, сверьте с источником' % len(digits)
        return Outcome('unmatched', 1, note=note)

    def _ambiguous(self, v, canons, rule=None):
        return Outcome('ambiguous', 1, rule, candidates=canons,
                       note='неоднозначно: подходит больше одной записи')

    def _rung(self, rule, v):
        """Написания на стороне правды, совпавшие на ступени; и ревизия, если ступень её сняла."""
        if rule in FORMS:
            return self.forms[rule].get(FORMS[rule](v), set()), None
        p = f_punct(v)
        if rule == 'prefix':
            return self.noprefix.get(p, set()), None
        if rule == 'zeros':
            if not p or not p[0].isdigit():
                return set(), None
            hits = {sp for sp in self.nozeros.get(p.lstrip('0'), set()) if len(f_punct(sp)) > len(p)}
            return hits, None
        if rule == 'revision':
            base, rev = strip_revision(v)
            if rev is None:
                return set(), None
            b = f_punct(base)
            hits = set(self.forms['punct'].get(b, set()))
            if not hits:
                hits = {sp for sp in self.nozeros.get(b.lstrip('0'), set())} if b and b[0].isdigit() else set()
            return hits, rev
        return set(), None
