# -*- coding: utf-8 -*-
"""Общее для программы входа: отказ, ответ по протоколу, слова человека файлом, вопрос с вариантами в файле."""
import json
import os
import re

PROTOCOL = 'GO'
DIR = '.start'                    # ответ программы и последний заданный вопрос — служебное, не данные предприятия
ANSWER_FILE = 'otvet.md'
QUESTION_FILE = 'vopros.json'


class Refusal(Exception):
    def __init__(self, code, word, text):
        Exception.__init__(self, text)
        self.code, self.word, self.text = code, word, text


def show(p):
    try:
        r = os.path.relpath(p)
        if not r.startswith('..'):
            p = r
    except ValueError:
        pass
    return p.replace(os.sep, '/')


def answer(code, word, text):
    os.makedirs(DIR, exist_ok=True)
    p = os.path.join(DIR, ANSWER_FILE)
    with open(p, 'w', encoding='utf-8', newline='\n') as f:
        f.write(text.rstrip() + '\n')
    print('%s %d %s %s' % (PROTOCOL, code, word, show(p)))
    return code


def say(text, then=''):
    return 'СКАЖИ ЧЕЛОВЕКУ дословно:\n«%s»\n\n%s' % (text, then or 'Больше ничего не делай.\n')


def ask(question, then):
    return 'СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением, без своих добавлений:\n«%s»\n\n%s' % (question, then)


def work(text):
    return 'ТВОЯ РАБОТА, человека не спрашивай.\n%s\n' % text


RX_VVOD = re.compile(r'^@([A-Za-z][A-Za-z0-9_-]{0,39})$')


def vvod(value):
    """«@ключ» — текст файла .backlog/vvod/<ключ>.txt (слова человека не идут через оболочку); иначе — как есть."""
    m = RX_VVOD.match(value or '')
    if not m:
        return value
    p = os.path.join('.backlog', 'vvod', m.group(1) + '.txt')
    try:
        with open(p, 'rb') as f:
            b = f.read()
    except OSError:
        raise Refusal(10, 'VVOD', work('Нет файла %s — запиши в него слова человека как есть своим инструментом '
                                       'записи файла и повтори команду.' % p.replace(os.sep, '/')))
    try:
        t = b.decode('utf-16') if b[:2] in (b'\xff\xfe', b'\xfe\xff') else b.decode('utf-8-sig')
    except UnicodeDecodeError:
        raise Refusal(10, 'VVOD', work('Файл %s не в UTF-8 — запиши его заново инструментом записи файла.' %
                                       p.replace(os.sep, '/')))
    return t.replace('\r\n', '\n').strip()


def parse_kv(args, allowed):
    kv = {}
    for a in args:
        m = re.match(r'^([a-z]+)=(.*)$', a, re.S)
        if not m or m.group(1) not in allowed:
            raise Refusal(11, 'USAGE', work('Неверный вызов: «%s». Можно: %s.' % (
                a, ', '.join('%s=…' % k for k in allowed))))
        kv[m.group(1)] = vvod(m.group(2))
    return kv


def save_question(kind, options, words=''):
    """Варианты последнего вопроса человеку: [{n, target, words}] — их разбирает команда pick."""
    os.makedirs(DIR, exist_ok=True)
    p = os.path.join(DIR, QUESTION_FILE)
    tmp = p + '.tmp'
    with open(tmp, 'w', encoding='utf-8', newline='\n') as f:
        json.dump({'kind': kind, 'words': words, 'options': options}, f, ensure_ascii=False, indent=1)
    os.replace(tmp, p)


def load_question():
    p = os.path.join(DIR, QUESTION_FILE)
    try:
        with open(p, encoding='utf-8') as f:
            q = json.load(f)
    except (OSError, ValueError):
        return None
    return q if isinstance(q, dict) and isinstance(q.get('options'), list) else None


def clear_question():
    try:
        os.remove(os.path.join(DIR, QUESTION_FILE))
    except OSError:
        pass
