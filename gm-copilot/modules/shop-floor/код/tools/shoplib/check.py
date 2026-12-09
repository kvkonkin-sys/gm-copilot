# -*- coding: utf-8 -*-
"""Проверка страницы отчёта перед показом человеку (перенос проверок `render_short.py`, строки 591–693, открытого
набора навыков для производства, Apache 2.0) с русскими форматами чисел: «1 234,5», даты ДД.ММ.ГГГГ.

Отказ, если: число в `data-fig` не равно своей строке таблицы чисел; фраза `data-figtext` не дословна; после
удаления отмеченных чисел и фраз, идентификаторов, дат и времени на странице осталась хоть одна цифра; свежесть не
первая (выше — только безопасность; угроза или заблокированная запись — выше свежести) или не называет пояс; решений больше трёх или они не по порядку; у станка нет
«Безопасность не оценивалась», когда записи поломки нет; предосторожность есть без признака или признак без неё;
пропало «предварительно»; есть слова «обновлено», «отправлено», «запланировано»; есть красный цвет; раздел пуст.
"""
import html
import re

from shoplib import razbor as Z
from shoplib.common import po_vremeni

RX_NUM_RU = re.compile(r'[-−]?\d{1,3}(?:[   ]\d{3})+(?:,\d+)?|[-−]?\d+(?:,\d+)?')
RX_NUM_MACHINE = re.compile(r'-?\d+(?:\.\d+)?')
RX_DATES = re.compile(r'\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?(?:[+-]\d{2}:\d{2}|Z)?)?'
                      r'|\b\d{1,2}\.\d{1,2}\.\d{4}\b|\b\d{1,2}:\d{2}\b'
                      r'|\b(?:0[1-9]|[12]\d|3[01])\.(?:0[1-9]|1[0-2])\b(?![.,]\d)')   # «04.12» — дата без года
FORBIDDEN = ('обновлено', 'отправлено', 'запланировано')
ORDER = {'export': 1, 'machine': 2, 'quality_hold': 3, 'late_orders': 4}
TOLERANCE = 0.051
WORDS = {'1С', '1C'}   # слова с цифрой, которые не числа


def ru_to_float(s):
    """Число нашего отчёта: дробь всегда запятой (fmt_num) — правило набора с этим знаком."""
    return Z.chislo(s, ',')


def reddish(hexcode):
    h = hexcode.lstrip('#')
    if len(h) == 3:
        h = ''.join(c * 2 for c in h)
    r, g, b = int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)
    return r >= 0x99 and g <= 0x66 and b <= 0x66 and r - max(g, b) >= 0x50


def red_colours(page):
    out = []
    low = page.lower()
    for w in re.findall(r'\b(?:red|crimson|darkred|firebrick|indianred|tomato|orangered)\b', low):
        out.append(w)
    for h in re.findall(r'#(?:[0-9a-f]{6}|[0-9a-f]{3})\b', low):
        if reddish(h):
            out.append(h)
    for r, g, b in re.findall(r'rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)', low):
        if reddish('#%02x%02x%02x' % (int(r), int(g), int(b))):
            out.append('rgb(%s,%s,%s)' % (r, g, b))
    return out


def identifiers(model):
    """Строки модели без пробелов и с цифрой — номера, коды, имена файлов: печатаются как есть, это не числа."""
    out = set()

    def walk(o):
        if isinstance(o, str):
            for tok in re.split(r'[\s,;«»()]+', o):
                tok = tok.strip('.:')
                if len(tok) >= 3 and re.search(r'\d', tok) and re.search(r'[^\d.,:\s-]', tok):
                    out.add(tok)
                elif re.match(r'^\d{2,}-\d+$', tok):    # код 1С без букв: 00-00001234
                    out.add(tok)
        elif isinstance(o, dict):
            for k, v in o.items():
                walk(k)
                walk(v)
        elif isinstance(o, list):
            for v in o:
                walk(v)
    walk({k: v for k, v in model.items() if k not in ('checks',)})
    return out | WORDS


def has_production(model):
    """Есть ли за сутки отчёта хоть одна строка выпуска или простоя: без них отчёт — о пустом дне."""
    t = model.get('today') or {}
    return bool(t.get('output_rows') or t.get('downtime_rows'))


def threat(model):
    """Показывать ли безопасность первой: угроза, заблокированная или отклонённая запись поломки. Без этого строка
    безопасности — мелким текстом после решений (макет утра цеха), с этим — выше свежести."""
    b = model.get('breakdowns') or {}
    return bool(b.get('blocked_safety_unknown') or b.get('safety_flagged') or b.get('rejected'))


def check_page(page, figs, model):
    errs = []
    if not has_production(model):
        errs.append('за сутки отчёта нет ни выпуска, ни простоев — отчёт о пустом дне не показывается')
    text = re.sub(r'<style\b.*?</style>|<script\b.*?</script>', '', page, flags=re.S | re.I)
    for c in red_colours(page):
        errs.append('красный цвет на странице: %s' % c)
    low = html.unescape(re.sub(r'<[^>]+>', ' ', text)).lower()
    for w in FORBIDDEN:
        if w in low:
            errs.append('слово «%s»: отчёт только читает данные' % w)
    # числа: каждое — своя строка таблицы чисел
    for fid, scale, shown in re.findall(r'<span class="n" data-fig="([^"]+)"(?: data-scale="([^"]+)")?>([^<]*)</span>', text):
        fid = html.unescape(fid)
        row = figs.get(fid)
        if row is None:
            errs.append('число %r без строки в таблице чисел (%s)' % (shown, fid))
            continue
        vals = [float(x) * float(scale or 1) for x in RX_NUM_MACHINE.findall(row['value'])]
        got = [ru_to_float(x) for x in RX_NUM_RU.findall(html.unescape(shown))]
        if not got or not all(any(abs(g - v) < TOLERANCE for v in vals) for g in got):
            errs.append('число %r не равно строке %s (%s)' % (shown, fid, row['value']))
    for fid, shown in re.findall(r'<span class="ft" data-figtext="([^"]+)">([^<]*)</span>', text):
        row = figs.get(html.unescape(fid))
        if row is None or html.unescape(shown) != row['value']:
            errs.append('фраза %s не совпадает со строкой таблицы чисел' % html.unescape(fid))
    # голые цифры
    bare = re.sub(r'<span class="(?:n|ft)"[^>]*>[^<]*</span>|<code[^>]*>[^<]*</code>|<title>.*?</title>', ' ', text,
                  flags=re.S)
    bare = html.unescape(re.sub(r'<[^>]+>', ' ', bare))
    bare = RX_DATES.sub(' ', bare)
    for ident in sorted(identifiers(model), key=len, reverse=True):
        if ident in bare:
            bare = re.sub(r'(?<![\w-])%s(?![\w])' % re.escape(ident), ' ', bare)
    stray = sorted(set(re.findall(r'\S*\d\S*', bare)))
    if stray:
        errs.append('цифры без строки в таблице чисел: %s' % ', '.join(stray[:15]))
    # порядок: заголовок → безопасность → свежесть → остальное
    pos = {k: text.find(v) for k, v in (('h1', '<h1>'), ('safety', 'id="safety"'), ('fresh', '<p class="fresh"'),
                                        ('key', 'id="key"'), ('decisions', 'id="decisions"'))}
    if min(pos.values()) < 0:
        errs.append('нет обязательного раздела: %s' % ', '.join(k for k, v in pos.items() if v < 0))
    elif not pos['h1'] < pos['fresh'] < pos['key'] < pos['decisions'] or pos['safety'] < pos['h1']:
        errs.append('порядок: заголовок, свежесть, главное, решения — нарушен')
    elif threat(model) and not pos['safety'] < pos['fresh']:
        errs.append('угроза или заблокированная запись поломки — а безопасность не выше свежести')
    other = [m.start() for m in re.finditer(r'<section id="(?!safety)', text)]
    if pos['fresh'] >= 0 and other and min(other) < pos['fresh']:
        errs.append('выше строки свежести есть раздел, кроме безопасности')
    fresh = re.search(r'<p class="fresh">(.*?)</p>', text, re.S)
    tz = model['meta']['time_zone']
    if fresh and tz not in fresh.group(1) and po_vremeni(tz) not in fresh.group(1):
        errs.append('строка свежести не называет пояс площадки')
    # безопасность
    b = model.get('breakdowns') or {}
    sec = re.search(r'<section id="safety">(.*?)</section>', text, re.S)
    st = html.unescape(re.sub(r'<[^>]+>', ' ', sec.group(1))) if sec else ''
    if b.get('blocked_safety_unknown') and 'Заблокировано: безопасность неизвестна' not in st:
        errs.append('запись поломки без отметки о безопасности не показана первой')
    if not b.get('records') and 'не оценивалась' not in st:
        errs.append('нет записей поломок, а страница не говорит «не оценивалась»')
    # решения
    dsec = re.search(r'<section id="decisions">(.*?)</section>', text, re.S)
    kinds = re.findall(r'<li data-kind="([a-z_]+)"', dsec.group(1)) if dsec else []
    if len(kinds) > 3 or [ORDER.get(k, 9) for k in kinds] != sorted(ORDER.get(k, 9) for k in kinds):
        errs.append('решения не по порядку важности или их больше трёх: %s' % kinds)
    mach = next((x for x in model['decisions']['shown'] if x['kind'] == 'machine'), None)
    if mach and dsec:
        li = re.search(r'<li data-kind="machine">(.*?)</li>', dsec.group(1), re.S)
        body = html.unescape(re.sub(r'<[^>]+>', '', li.group(1))) if li else ''
        if not mach['assessed'] and not mach['safety'] and 'Безопасность не оценивалась' not in body:
            errs.append('у станка нет «Безопасность не оценивалась», хотя записи поломки нет')
        has = 'наряду-допуску' in body
        if has != bool(mach['precaution']):
            errs.append('строка про наряд-допуск не следует признаку (повторные аварии или заклинивание)')
        if has and 'Предосторожность, не вывод' not in body:
            errs.append('наряд-допуск без пометки «Предосторожность, не вывод»')
        prose = re.sub(r'«[^»]*»|\([^()]*\)', '', body)
        n = len([x for x in re.split(r'(?<=[.!?])\s+(?=[А-ЯЁA-Z])', prose.strip()) if x.strip()])
        if n > 4:
            errs.append('решение по станку длиннее четырёх предложений (%d)' % n)
    today = model.get('today') or {}
    if today.get('output_provisional') and 'предварительно' not in low:
        errs.append('выпуск стоит на неодобренном приведении, а пометки «предварительно» нет')
    for sid, body in re.findall(r'<section id="([^"]+)">(.*?)</section>', text, re.S):
        if not re.sub(r'<h2>.*?</h2>|<[^>]+>|\s', '', body):
            errs.append('пустой раздел %s без фразы, чего не видно' % sid)
    return errs
