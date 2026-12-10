# -*- coding: utf-8 -*-
"""Оформление документов набора: один отрисовщик на все модули (стандарт — STANDART.md рядом, образцы вида —
maket/). Источник правды — gm-copilot/dizayn/oformlenie.py; в модулях лежат его копии, тест сверяет их побайтно.

Документ — словарь с полями шапки и списком блоков. Из него:
    html(doc)              → самодостаточная страница: стили внутри, без сети и внешних файлов, системные шрифты
    docx(doc)              → байты .docx (минимальный OOXML через zipfile) — для документов, которые правят руками
    pdf(html_put, pdf_put) → PDF печатью установленного браузера (Edge, Chrome, Chromium); не напечатал один —
                             пробует следующий; не напечатал ни один или браузера нет — причина словами
    vypustit(doc, papka, imya, formaty) → пишет файлы, возвращает ([(формат, путь)], [(формат, причина)])
    papka_dokumentov(koren, vid) → видимая папка выпущенных документов: <рабочая папка>/Документы/<вид>

Поля документа:
    tip          'pismo' — письмо на бланке (КП, уведомление, письма) или 'otchet' — отчёт, сводка, записка
    albom        True — печать A4 альбомом (утро цеха, «Предприятие сегодня»)
    shirina      ширина листа на экране, px (по умолчанию 900, альбом — 1240)
    blank        для письма: {org, org_pod, komu: [строки], data, nomer, na_nomer}
    vid          строка вида над заголовком отчёта («Отчёт 8D для заказчика · АН-2026-118 · редакция 1»)
    chernovik    пометка «Черновик: …» в рамке над заголовком (печатается)
    zagolovok    заголовок-вывод (h1)
    sut          суть или просьба одной-двумя фразами под заголовком
    meta         мелкая строка под сутью (когда посчитано, по какому времени)
    bloki        список блоков, первым — главная графика
    podpis       (должность, И. О. Фамилия) — строка подписи
    shtamp       [(поле, значение)] — штамп как основная надпись чертежа, до шести клеток в ряд
    podval       [строки] — подвал листа (печатается)
    otpravitelyu [строки] — полоса «Отправителю»: видна на экране, не печатается, в DOCX и PDF не идёт
    otpravitelyu_zag  заголовок этой полосы
    uchebnyy     строка «Учебное предприятие: …» — только на экране
    kolontitul   текст колонтитула печати (по умолчанию — номер документа)
    okno         заголовок вкладки браузера (по умолчанию — zagolovok)
    css          добавка к стилям для разметки модуля (по возможности не нужна)

Блоки (кортежи; текст — строка с **жирным**, отметками ▲ ■ ○ и числами без переноса):
    ('h', 2|3, текст) · ('p', текст[, 'ink2'|'small'|'centr']) · ('ul'|'ol', [пункты]) · ('obrashchenie', текст)
    ('table', {shapka, stroki, itog, podpis, chislovye, vybran})   таблица; числа вправо сами
    ('kv', [(поле, значение[, подсказка])])  поля «название — значение»; пустое значение — линия для записи
    ('metka', 'vnimanie'|'stop'|'net'|'info', текст)  плашка с отметкой: ▲ охра, ■ умбра, ○ серый; info — синька
    ('cifry', [{chislo, podpis, vid}])   ряд крупных чисел; vid: None, 'vnimanie', 'akcent'
    ('usloviya', [(поле, значение)][, столбцов])  условия в ряд (оплата, доставка, срок действия); по умолчанию до 4
    ('prosim', [пункты])                 нумерованная просьба или вопросы
    ('klyuch', текст)                    вывод в синей плашке
    ('sroki', {...})                     полосы срока на шкале времени против сроков запроса (КП) — см. _sroki
    ('dopusk', {...})                    поле допуска и замеры (уведомление, акт) — см. _dopusk
    ('put', [{kod, imya, pod, gotovo}])  путь D1–D8: пройденные — синькой, остальные пунктиром
    ('gde', [{kolvo, nadpis, pod}])      где лежат детали — одна полоса долями
    ('versii', [{zag, glavnaya, zvenya: [{zag, za, protiv}], proverka}])  версии причины рядом
    ('planfakt', {...})                  план против факта со штриховкой недобора — см. _planfakt
    ('stupeni', {dostupnost, proizvoditelnost, kachestvo})  ступени от 100 % времени к OEE
    ('polosy', {zag, shapka, stroki: [(имя, значение, vid[, текст значения])], podpis, masshtab})  полосы одного масштаба
    ('stolbcy', {gruppy: [...]})         суммы в одном масштабе с решением на столбце (сравнение) — см. _stolbcy
    ('resheniya', [{vid, zag, tekst, sdelat, pod}], 'ryad'|'spisok')  что решить: карточки в ряд или список
    ('svezhest', [(vid, текст)])         полоса свежести данных
    ('kolonki', [блоки], [блоки])        две колонки
    ('razdel', заголовок, [блоки])       раздел боковой колонки
    ('html', Html(...))                  готовая разметка модуля (утро цеха с data-fig)
    ('razryv',)                          новая страница при печати

Красного нет нигде: синька — выбор и факт, охра ▲ — отклонение, умбра ■ — стоит, срок прошёл, серый ○ — нет данных.
Цвет всегда идёт вместе со значком и словом, поэтому читается и в чёрно-белой печати. Только стандартная библиотека.
"""
import datetime
import html as _html
import io
import os
import re
import shutil
import signal
import subprocess
import tempfile
import urllib.parse
import zipfile

VERSIYA = '6.1'

# ---------- токены ----------

CVET = {
    'chernila': '#1B1E22', 'vtoroy': '#4D545C', 'tihiy': '#6B7179', 'liniya': '#D5D8DC', 'liniya_t': '#9AA0A8',
    'bumaga': '#FFFFFF', 'stol': '#E6E8EB', 'podlozhka': '#F3F4F6',
    'akcent': '#1F4E79', 'akcent_f': '#E3EBF3',      # синька: выбор, факт, пройденный шаг
    'vnimanie': '#8A5A12', 'vnimanie_f': '#F6EEDF',  # охра: отклонение
    'stop': '#4E3420', 'stop_f': '#EDE5DD',          # умбра: стоит, срок прошёл
    'net': '#6B7179',                                # нет данных, не проверено
}
METKA = {'vnimanie': '▲', 'stop': '■', 'net': '○'}
KLASS_METKI = {'▲': 'och', '■': 'umb', '○': 'gry'}
KLASS_VIDA = {'vnimanie': 'och', 'stop': 'umb', 'net': 'gry', 'info': 'blu', None: '', '': ''}
SHRIFT = '"PT Sans","Segoe UI","Helvetica Neue",Arial,sans-serif'
SHRIFT_CHISEL = '"PT Sans Narrow","Arial Narrow","PT Sans","Segoe UI",Arial,sans-serif'
SHRIFT_DOCX = 'Arial'
POLYA_MM = {'verh': 20, 'pravo': 15, 'niz': 20, 'levo': 25}       # ГОСТ Р 7.0.97-2025, п. 6.1
POLYA_ALBOM_MM = {'verh': 12, 'pravo': 12, 'niz': 12, 'levo': 15}
KEGL = {'pismo': 12, 'otchet': 10.5, 'tablica': 9.5, 'meta': 8.5, 'h1': 16, 'h2': 12, 'h3': 10.5}
PAPKA_DOKUMENTOV = 'Документы'
# 8D: названия шагов с мягким переносом — длинные слова в узкой колонке пути
SHY = '\u00ad'
SHAGI_8D = {'D1': 'Команда', 'D2': 'Проблема', 'D3': 'Сдержи' + SHY + 'вание', 'D4': 'Причина', 'D5': 'Действие',
            'D6': 'Внедрение', 'D7': 'Предупре' + SHY + 'ждение', 'D8': 'Закрытие'}


class Html(str):
    """Готовая разметка: отрисовщик вставляет её как есть (числа с data-fig утреннего отчёта цеха)."""


# ---------- числа и даты ----------

NBSP = '\u00a0'
UZKIY = '\u202f'  # узкий неразрывный: в крупных числах узкого шрифта обычный пробел слишком широк
MINUS = '\u2212'
MESYACY = ('январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь',
           'ноябрь', 'декабрь')


def chislo(x, znakov=None, v_tablice=True):
    """1234567.891 → «1 234 567,89». Разряды — неразрывным пробелом; в тексте четырёхзначные не делятся
    (1250, но 12 500), в таблице делятся все. Минус — настоящий минус."""
    if znakov is None:
        znakov = 0 if float(x).is_integer() else 2
    s = '%.*f' % (znakov, abs(x))
    cel, _, drob = s.partition('.')
    if v_tablice or len(cel) > 4:
        gr = []
        while len(cel) > 3:
            gr.insert(0, cel[-3:])
            cel = cel[:-3]
        gr.insert(0, cel)
        cel = NBSP.join(gr)
    return (MINUS if x < 0 and float(s) != 0 else '') + cel + (',' + drob if drob else '')


def dengi(x, znakov=2, znak=True):
    return chislo(x, znakov) + (NBSP + '₽' if znak else '')


def procent(dolya, znakov=1):
    """0.6738 → «67,4 %» (доля → проценты, пробел перед знаком); ровно 1 → «100 %»."""
    if abs(dolya - 1) < 1e-9 or dolya == 0:
        znakov = 0
    return chislo(dolya * 100, znakov) + NBSP + '%'


RX_ISO = re.compile(r'(?<![\d.-])(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}:\d{2})(?::\d{2})?(?:[+-]\d{2}:?\d{2}|Z)?)?(?![\d-])')


def data_gost(s):
    """«2026-12-11» → «11.12.2026»; «2026-12-07T11:22+04:00» → «07.12.2026 11:22» (ГОСТ Р 7.0.97-2025, п. 5.10)."""
    return RX_ISO.sub(lambda m: '%s.%s.%s' % (m.group(3), m.group(2), m.group(1)) +
                      (' ' + m.group(4) if m.group(4) else ''), s or '')


def data(s):
    """ISO-дата или «ДД.ММ.ГГГГ» → datetime.date; не дата — None."""
    if isinstance(s, datetime.date):
        return s
    s = str(s or '').strip()
    m = re.match(r'^(\d{4})-(\d{2})-(\d{2})', s) or None
    try:
        if m:
            return datetime.date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
        m = re.match(r'^(\d{2})\.(\d{2})\.(\d{4})', s)
        if m:
            return datetime.date(int(m.group(3)), int(m.group(2)), int(m.group(1)))
    except ValueError:
        return None
    return None


def tipograf(s):
    """Типографика без смены смысла: даты ISO — по ГОСТ, дефис между словами — тире."""
    s = data_gost(s)
    return re.sub(r'(?<=\s)-(?=\s)', '—', s)


# ---------- выводы: считает код из данных, а не пишет текст ----------

_SLOVA = {1: ('один', 'одна', 'одно'), 2: ('два', 'две', 'два'), 3: ('три',) * 3, 4: ('четыре',) * 3,
          5: ('пять',) * 3, 6: ('шесть',) * 3, 7: ('семь',) * 3, 8: ('восемь',) * 3, 9: ('девять',) * 3,
          10: ('десять',) * 3}


def forma(n, odin, dva, pyat):
    """Согласование с числом: 1 дело, 2 дела, 5 дел; 21 дело, 11 дел."""
    n = abs(int(n))
    if n % 10 == 1 and n % 100 != 11:
        return odin
    if 2 <= n % 10 <= 4 and not 12 <= n % 100 <= 14:
        return dva
    return pyat


def skolko(n, odin, dva, pyat, rod='m'):
    """«три дела», «одно дело», «12 дел»: до десяти — словом, дальше — цифрами. rod: m, f, n."""
    n = int(n)
    i = {'m': 0, 'f': 1, 'n': 2}[rod]
    slovo = _SLOVA[n][i] if n in _SLOVA else chislo(n, 0, False)
    return '%s %s' % (slovo, forma(n, odin, dva, pyat))


def vo_skolko_raz(a, b):
    """Во сколько раз a больше b, округлено до целого; нет данных, ноль или меньше полутора раз — None."""
    try:
        a, b = float(a), float(b)
    except (TypeError, ValueError):
        return None
    if a <= 0 or b <= 0 or a / b < 1.5:
        return None
    return int(round(a / b))


DOLI = ((1 / 4, 'четверть'), (1 / 3, 'треть'), (1 / 2, 'половина'), (2 / 3, 'две трети'), (3 / 4, 'три четверти'),
        (1.0, 'всё'))


def dolya_slovami(chast, celoe, dopusk=0.03):
    """154 из 202 → «три четверти»: только если доля близка к простой дроби (±3 пункта), иначе None —
    тогда модуль пишет проценты, а не округляет смысл."""
    try:
        if not celoe or float(celoe) <= 0:
            return None
        x = float(chast) / float(celoe)
    except (TypeError, ValueError):
        return None
    for d, slovo in DOLI:
        if abs(x - d) <= dopusk:
            return slovo
    return None


def deshevle_na(dorogo, deshevo):
    """Цена большей партии против меньшей: на сколько процентов дешевле (доля 0…1); нет данных или не дешевле — None."""
    try:
        a, b = float(dorogo), float(deshevo)
    except (TypeError, ValueError):
        return None
    if a <= 0 or b >= a:
        return None
    return (a - b) / a


def dney_mezhdu(ranshe, pozzhe):
    """Сколько дней от ranshe до pozzhe (ISO или ДД.ММ.ГГГГ); нет даты — None."""
    a, b = data(ranshe), data(pozzhe)
    if not a or not b:
        return None
    return (b - a).days


def oee_poteri(dostupnost, proizvoditelnost, kachestvo):
    """Ступени OEE: сколько пунктов планового времени забрал каждый шаг. Нет составляющей — None."""
    if None in (dostupnost, proizvoditelnost, kachestvo):
        return None
    a = dostupnost
    ap = a * proizvoditelnost
    apq = ap * kachestvo
    return {'ostanovki': 1 - a, 'medlennaya': a - ap, 'brak': ap - apq, 'oee': apq,
            'stupeni': (1.0, a, ap, apq)}


def punktov(x):
    """Доля 0…1 → «22 пункта», «около 10», «меньше одного» — для подписи под ступенями."""
    p = x * 100
    if p < 1:
        return 'меньше одного'
    n = int(round(p))
    return '%d %s' % (n, forma(n, 'пункт', 'пункта', 'пунктов'))


# ---------- таблицы: где числа ----------

RX_CHISLO_YACHEYKI = re.compile(
    r'^[−\-+]?\d[\d\u00a0\u202f ]*(?:[.,]\d+)?(?:\s?(?:%|₽|руб\.?|шт\.?|кг|т|мм|мин|ч|дн\.?|σ))?'
    r'(?:\s?\([−\-+]?\d[\d\u00a0 ]*(?:[.,]\d+)?\))?$|^\d{2}\.\d{2}\.\d{4}$')
PUSTO = ('', '—', '–', '-', 'нет', 'н/д')


def chislovaya(yach):
    return bool(RX_CHISLO_YACHEYKI.match(str(yach).strip()))


def chislovye_stolbcy(shapka, stroki):
    """Номера столбцов, где числа: не меньше двух третей непустых клеток — числа."""
    out = []
    for i in range(1, len(shapka)):  # первый столбец — названия строк, всегда слева
        kl = [str(r[i]).strip() for r in stroki if i < len(r) and str(r[i]).strip() not in PUSTO]
        if kl and sum(chislovaya(k) for k in kl) * 3 >= len(kl) * 2:
            out.append(i)
    return out


# ---------- строка текста → HTML ----------

RX_METKA = re.compile(r'(?:^|(?<=[\s(;,—]))([▲■○])[ \u00a0]?(?:\*\*(.+?)\*\*)?')
RX_SOSTAV_CHISLA = re.compile(r'(?<![\w,])[−\-]?\d{1,3}(?:[ \u00a0]\d{3})+(?:,\d+)?(?:[ \u00a0](?:%|₽|руб\.|шт|кг|мм|мин|т))?'
                              r'|(?<![\w,])[−\-]?\d+(?:,\d+)?[ \u00a0](?:%|₽|шт|кг|мм|мин|т)(?!\w)')


def _e(s):
    return _html.escape(str(s), quote=True)


def _chisla_html(s):
    out, p = [], 0
    for n in RX_SOSTAV_CHISLA.finditer(s):
        out.append(_e(s[p:n.start()]))
        t = n.group(0)
        if t.startswith('-'):
            t = MINUS + t[1:]
        out.append('<span class="nw">%s</span>' % _e(t))
        p = n.end()
    out.append(_e(s[p:]))
    return ''.join(out)


def stroka_html(s):
    """Экранирование, **жирное**, числа с единицами — без переноса; отметка ▲ ■ ○ — значок своим цветом, жирная
    фраза сразу за ним — тем же цветом. Html(...) вставляется как есть."""
    if isinstance(s, Html):
        return str(s)
    s = tipograf('' if s is None else str(s))
    out, poz = [], 0
    for m in RX_METKA.finditer(s):
        out.append(_chisla_html(s[poz:m.start()]))
        kl = KLASS_METKI[m.group(1)]
        out.append('<span class="mk %s">%s</span>' % (kl, m.group(1)))
        if m.group(2):
            out.append('<b class="%s">%s</b>' % (kl, _chisla_html(m.group(2))))
        poz = m.end()
    out.append(_chisla_html(s[poz:]))
    t = ''.join(out)
    t = re.sub(r'\*\*(.+?)\*\*', r'<b>\1</b>', t)
    return re.sub(r'`([^`]+)`', r'<span class="nw">\1</span>', t)


def _proc_css(x):
    return '%.1f%%' % max(0.0, min(100.0, x * 100))


# ---------- CSS: общий стиль макетов (maket/base.css) и компоненты главных графиков ----------

CSS_OSNOVA = '''
:root{color-scheme:light dark;
--desk:light-dark(#e6e8eb,#0f1113);--paper:light-dark(#ffffff,#1a1d21);
--ink:light-dark(#1b1e22,#e9ebee);--ink2:light-dark(#4d545c,#b4bac2);--ink3:light-dark(#6b7179,#949aa3);
--line:light-dark(#d5d8dc,#33383f);--line2:light-dark(#9aa0a8,#5a6069);--tint:light-dark(#f3f4f6,#22262b);
--blue:light-dark(#1f4e79,#8fb6de);--blue-bg:light-dark(#e3ebf3,#1d2a38);
--och:light-dark(#8a5a12,#dcae63);--och-bg:light-dark(#f6eedf,#33291a);
--umb:light-dark(#4e3420,#cfae92);--umb-bg:light-dark(#ede5dd,#30261e);
--hatch:repeating-linear-gradient(-45deg,var(--och-bg) 0 4px,transparent 4px 8px)}
*{box-sizing:border-box;min-width:0}
html{scroll-padding-top:24px}
body{margin:0;background:var(--desk);color:var(--ink);font:16px/1.5 @@SHRIFT@@;overflow-x:clip;-webkit-text-size-adjust:100%}
.sheet{max-width:var(--w,900px);margin:clamp(0px,3vw,40px) auto;background:var(--paper);padding:clamp(24px,5vw,64px) max(4.5vw,16px);box-shadow:0 1px 2px rgba(0,0,0,.06),0 8px 24px rgba(0,0,0,.06)}
h1,h2,h3{font-weight:700;margin:0;text-wrap:balance}
h1{font-size:clamp(28px,4.4vw,40px);line-height:1.08;letter-spacing:-.02em}
h2{font-size:20px;line-height:1.25;margin:40px 0 12px}
h3{font-size:16px;line-height:1.35;margin:20px 0 6px}
p{margin:0 0 10px;max-width:70ch}
.lead{font-size:18px;line-height:1.45;margin-top:14px;max-width:62ch}
.meta,.small{font-size:13px;color:var(--ink3);line-height:1.45}
.meta{margin-top:10px}
.ink2{color:var(--ink2)}.centr{text-align:center;max-width:none}
.num,td.n,th.n{font-variant-numeric:tabular-nums;text-align:right;white-space:nowrap}
.nw{white-space:nowrap}
b,strong{font-weight:700}
.blue{color:var(--blue)}
.mk{font-family:Arial,"Segoe UI",sans-serif;font-size:.9em;display:inline-block;width:1.1em;margin-right:.2em;font-style:normal}
.och{color:var(--och)}.umb{color:var(--umb)}.gry{color:var(--ink3)}.blu{color:var(--blue)}
.flag{padding:10px 14px;border-left:3px solid currentColor;margin:12px 0}
.flag.och{background:var(--och-bg)}.flag.umb{background:var(--umb-bg)}.flag.gry{background:var(--tint)}.flag.blu{background:var(--blue-bg)}
.flag>span{color:var(--ink)}.flag>span.mk{color:inherit}.flag p{margin:0;max-width:none;color:var(--ink)}
code{font:inherit;white-space:nowrap}
.kind{font-size:14px;color:var(--ink3);margin-bottom:8px}
.draft{font-size:14px;color:var(--ink2);padding:8px 12px;border:1px dashed var(--line2);display:inline-block;margin-bottom:16px}
.blank{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:16px 32px;padding-bottom:20px;border-bottom:1px solid var(--line);margin-bottom:28px}
.org{font-weight:700;font-size:17px;line-height:1.3}
.org>span{display:block;font-weight:400;font-size:13px;color:var(--ink3)}
.reg{font-size:15px;line-height:1.5}
.to{justify-self:end;text-align:left;font-size:16px;line-height:1.4;max-width:280px}
.hello{text-align:center;margin:18px 0 12px}
.sign-row{display:grid;grid-template-columns:auto minmax(60px,1fr) auto;align-items:end;gap:0;margin-top:36px;break-inside:avoid}
.sign-row .ln{border-bottom:1px solid var(--line2);height:22px;margin:0 20px}
.scroll{overflow-x:auto}
table{border-collapse:collapse;width:100%;font-size:14px;line-height:1.4}
th{font-weight:700;color:var(--ink2);text-align:left;vertical-align:bottom;padding:8px 10px 6px;border-bottom:1px solid var(--line2)}
td{padding:8px 10px;border-bottom:1px solid var(--line);vertical-align:top}
th:first-child,td:first-child{padding-left:0}th:last-child,td:last-child{padding-right:0}
tr.total td{font-weight:700;border-top:1px solid var(--line2);border-bottom:0}
th.pk{color:var(--blue);border-bottom:2px solid var(--blue)}td.pk{background:var(--blue-bg)}
.tcap{font-size:13px;color:var(--ink2);margin:0 0 4px}
thead{display:table-header-group}tr{break-inside:avoid}
.dl{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:6px 20px;margin:0 0 10px;font-size:15px}
.dl dt{color:var(--ink2)}.dl dd{margin:0}
.fill{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:0 20px;font-size:15px;margin:0 0 10px}
.fill dt{color:var(--ink2);padding:14px 0 4px}.fill dd{margin:0;border-bottom:1px solid var(--line2);min-height:28px}
.fill dd small{display:block;font-size:12px;color:var(--ink3);padding-top:30px}
ul.l,ol.l{margin:6px 0 10px;padding-left:1.2em;max-width:70ch}ul.l li,ol.l li{margin:4px 0}
ul.mks{list-style:none;padding-left:0}ul.mks li{padding-left:1.2em;text-indent:-1.2em}
.stamp{display:grid;grid-template-columns:repeat(var(--k,6),minmax(0,1fr));border:1px solid var(--line2);margin-top:40px;font-size:13px;break-inside:avoid}
.stamp div{padding:6px 8px;border-left:1px solid var(--line)}.stamp div:first-child{border-left:0}
.stamp div>b{display:block;font-weight:400;color:var(--ink3);font-size:12px}
.sender{max-width:var(--w,900px);margin:0 auto 40px;padding:16px max(4.5vw,16px);font-size:14px;color:var(--ink2);border-top:1px dashed var(--line2)}
.sender h2{font-size:15px;margin:0 0 6px;color:var(--ink2)}
.sender p{margin:4px 0}
.foot{margin-top:28px;font-size:13px;color:var(--ink3)}.foot p{margin:2px 0;max-width:none}
/* условия, просьба, вывод */
.terms{display:grid;grid-template-columns:repeat(var(--k,4),minmax(0,1fr));gap:0;border-top:1px solid var(--line2);border-bottom:1px solid var(--line2);margin:28px 0 12px}
.terms div{padding:12px 16px 12px 0;font-size:15px;line-height:1.35;overflow-wrap:anywhere}
.terms div+div{padding-left:16px;border-left:1px solid var(--line)}
.terms div>b{display:block;font-size:13px;font-weight:400;color:var(--ink3);margin-bottom:2px}
.ask{display:grid;grid-template-columns:minmax(0,1fr);gap:0;margin:8px 0 10px;padding:0;list-style:none;counter-reset:q}
.ask li{counter-increment:q;display:grid;grid-template-columns:28px minmax(0,1fr);padding:10px 0;border-bottom:1px solid var(--line)}
.ask li::before{content:counter(q)".";font-weight:700}
.key{margin:20px 0 10px;padding:12px 16px;background:var(--blue-bg);font-size:16px;max-width:none}
/* ряд крупных чисел */
.figs{display:grid;grid-template-columns:repeat(var(--k,4),minmax(0,1fr));border-top:1px solid var(--line2);border-bottom:1px solid var(--line2);margin:24px 0 0}
.figs div{padding:12px 16px 12px 0;font-size:14px;color:var(--ink2);line-height:1.35}
.figs div+div{padding-left:16px;border-left:1px solid var(--line)}
.figs div>b{display:block;font:700 clamp(28px,3.4vw,40px)/1.05 @@SHRIFT_CHISEL@@;color:var(--ink);font-variant-numeric:tabular-nums;white-space:nowrap}
.figs .o>b{color:var(--blue)}.figs .w>b{color:var(--och)}.figs .u>b{color:var(--umb)}
.figs .g>b{font:700 18px/1.3 @@SHRIFT@@;color:var(--ink3);white-space:normal;padding:6px 0 4px}
/* КП: цена и полоса срока на шкале времени против сроков запроса */
.ladder{margin:28px 0 8px;border-top:1px solid var(--line2)}
.rung{display:grid;grid-template-columns:minmax(150px,1.1fr) minmax(150px,1fr) minmax(0,3fr);gap:8px 24px;align-items:center;padding:16px 0;border-bottom:1px solid var(--line)}
.what{font-size:15px;line-height:1.3}.what>b{display:block;font-size:20px}
.price{font-size:clamp(26px,3.4vw,34px);font-weight:700;line-height:1;color:var(--blue);font-variant-numeric:tabular-nums;white-space:nowrap}
.price small{display:block;font-size:13px;font-weight:400;color:var(--ink3);margin-top:6px;letter-spacing:0;white-space:normal}
.track{position:relative;height:44px}
.track .base{position:absolute;left:0;right:0;top:20px;height:1px;background:var(--line)}
.track .bar{position:absolute;left:0;top:14px;height:12px;background:var(--blue)}
.track .end{position:absolute;top:11px;font-size:14px;line-height:18px;white-space:nowrap;padding:0 6px 0 10px;color:var(--ink2);background:var(--paper);z-index:1}
.track .end.l{padding:0 10px 0 6px;transform:translateX(-100%)}
.track .end b{color:var(--ink)}
.track .dd{position:absolute;top:-16px;bottom:-16px;border-left:1px dashed var(--och)}
.track .none{position:absolute;left:0;top:10px;font-size:14px;background:var(--paper);padding-right:8px;z-index:1}
.scale{display:grid;grid-template-columns:minmax(150px,1.1fr) minmax(150px,1fr) minmax(0,3fr);gap:0 24px;padding-top:6px}
.axis{position:relative;height:40px;font-size:12px;color:var(--ink3)}
.axis>span{position:absolute;top:0;transform:translateX(-50%);white-space:nowrap}
.axis>span.f{transform:none}
.axis>i{position:absolute;top:18px;transform:translateX(-50%);white-space:nowrap;font-style:normal;color:var(--och)}
.axis>i.r{transform:translateX(-100%)}
/* уведомление: поле допуска и замеры */
.fit{margin:28px 0 6px;border-top:1px solid var(--line2);padding-top:14px}
.fit-h,.fit .row,.fitwrap{display:grid;grid-template-columns:120px minmax(0,1fr) 90px;gap:0 16px}
.fit-h{font-size:13px;color:var(--ink3)}
.fit .row{align-items:center;height:44px;border-bottom:1px solid var(--line)}
.fit .lab{font-size:14px;color:var(--ink2)}
.fit .val{font-size:18px;font-weight:700;font-variant-numeric:tabular-nums;text-align:right;white-space:nowrap}
.lane{position:relative;height:100%}
.zone{position:absolute;top:0;bottom:0;background:var(--blue-bg);border-left:2px solid var(--blue);border-right:2px solid var(--blue)}
.dot{position:absolute;top:50%;width:14px;height:14px;margin:-7px 0 0 -7px;background:var(--och);clip-path:polygon(50% 0,100% 100%,0 100%)}
.dot.in{background:var(--blue);clip-path:circle(45%)}
.ticks{position:relative;height:40px;font-size:13px;color:var(--ink2)}
.ticks span{position:absolute;top:6px;transform:translateX(-50%);white-space:nowrap;font-variant-numeric:tabular-nums}
.zlab{position:absolute;top:24px;text-align:center;color:var(--blue);font-weight:700;font-size:13px;white-space:nowrap}
.parts{display:flex;flex-wrap:wrap;gap:6px;margin:20px 0 6px}
.parts i{width:22px;height:22px;border:1.5px solid var(--line2);border-radius:3px}
.parts i.bad{background:var(--och);border-color:var(--och)}
/* 8D: путь D1–D8 и где лежат детали */
.route{display:grid;grid-template-columns:repeat(var(--k,8),minmax(0,1fr));margin:36px 0 8px;position:relative;padding:24px 0 20px;border-top:1px solid var(--line2)}
.st{position:relative;padding:0 10px 0 0}
.st::before{content:"";position:absolute;top:18px;left:0;right:0;height:3px;background:var(--blue)}
.st.todo::before{background:none;border-top:2px dashed var(--line2)}
.st:last-child::before{right:auto;width:38px}
.st .c{position:relative;width:38px;height:38px;border-radius:50%;background:var(--blue);color:var(--paper);font-weight:700;font-size:14px;font-style:normal;display:grid;place-items:center}
.st.todo .c{background:var(--paper);color:var(--ink2);border:2px dashed var(--line2)}
.st>b{display:block;margin-top:12px;font-size:17px;line-height:1.2;hyphens:manual}
.st>span{display:block;font-size:14px;line-height:1.35;color:var(--ink2);margin-top:6px}
.st.todo>span{color:var(--ink3)}
.where{margin:20px 0 4px}
.wbar{display:flex;height:34px;border:1px solid var(--line2)}
.wbar div{display:flex;align-items:center;padding:0 10px;font-size:14px;font-weight:700;white-space:nowrap;overflow:hidden}
.wbar div:nth-child(1){background:var(--blue-bg)}.wbar div+div{background:var(--tint);border-left:1px solid var(--line2)}
.wlab{display:flex;font-size:13px;color:var(--ink2);margin-top:6px}.wlab div{padding-right:10px}
.cands{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:24px;margin-top:8px}
.cand{border-top:3px solid var(--line2);padding-top:12px}.cand.lead{border-top-color:var(--blue)}
.cand h3{margin-top:0}
.link{margin:12px 0;font-size:15px}.link p{margin:2px 0}
.pro,.con{display:grid;grid-template-columns:76px minmax(0,1fr);font-size:14px}
.pro em,.con em{font-style:normal;color:var(--ink3)}
.test{font-size:14px;color:var(--ink2);border-top:1px solid var(--line);padding-top:8px}
/* утро цеха: план против факта со штриховкой недобора; полосы одного масштаба */
.pf{margin:28px 0 6px}
.pf-row{display:grid;grid-template-columns:150px minmax(0,1fr) 150px;gap:16px;align-items:center;padding:10px 0;border-bottom:1px solid var(--line)}
.pf-row .nm{font-weight:700;font-size:15px}
.pf-row .nm>span{display:block;font-weight:400;font-size:13px;color:var(--ink3)}
.bars{position:relative;height:30px}
.plan{position:absolute;left:0;top:0;bottom:0;border:1.5px solid var(--line2);background:var(--hatch)}
.fact{position:absolute;left:0;top:0;bottom:0;background:var(--blue)}
.pf-row .d{font-variant-numeric:tabular-nums;text-align:right;font-size:14px;color:var(--ink2);white-space:nowrap}
.pf-row .d>b{display:block;font-size:18px;color:var(--och)}.pf-row .d>b.ok{color:var(--ink)}
.legend{display:flex;flex-wrap:wrap;gap:6px 20px;font-size:13px;color:var(--ink2);margin-top:10px}
.legend i{display:inline-block;width:18px;height:12px;vertical-align:-1px;margin-right:6px}
.legend i.f{background:var(--blue)}.legend i.p{border:1.5px solid var(--line2);background:var(--hatch)}
.hbw h3{margin:0 0 8px;font-size:15px}
.hb{display:grid;grid-template-columns:110px minmax(0,1fr) 64px;gap:12px;align-items:center;padding:6px 0;font-size:14px;border-bottom:1px solid var(--line)}
.hb .t{height:14px;background:var(--line)}
.hb .t i{display:block;height:100%;background:var(--ink2)}
.hb .t i.u{background:var(--umb)}.hb .t i.o{background:var(--och)}.hb .t i.b{background:var(--blue)}
.hb .v{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.hb.head{color:var(--ink3);font-size:13px;border-bottom:1px solid var(--line2)}
.decide{list-style:none;padding:0;margin:0}
.decide li{display:grid;grid-template-columns:28px minmax(0,1fr);padding:12px 0;border-bottom:1px solid var(--line);font-size:16px}
.decide li>.mk{font-size:16px;padding-top:2px}
.decide p{margin:2px 0 0;font-size:14px;color:var(--ink2)}
.decide .act{display:block;margin-top:4px;font-size:14px;color:var(--ink2)}
.two{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:24px 48px}
/* «Предприятие сегодня»: решить сегодня, ступени OEE, колонки */
.svezh{display:flex;flex-wrap:wrap;gap:4px 18px;font-size:13px;color:var(--ink2);padding:10px 0;border-top:1px solid var(--line);border-bottom:1px solid var(--line);margin-top:16px}
.today{list-style:none;padding:0;margin:0;display:grid;grid-template-columns:repeat(var(--k,3),minmax(0,1fr));gap:0;border-top:3px solid var(--ink)}
.today li{padding:14px 20px 14px 0;font-size:16px;line-height:1.35}
.today li+li{padding-left:20px;border-left:1px solid var(--line)}
.today li>b{display:block;font-size:18px;margin-bottom:4px}
.today .act{display:block;margin-top:6px;font-size:14px;color:var(--ink2)}
.cols{display:grid;grid-template-columns:minmax(0,1.35fr) minmax(0,1fr);gap:32px 48px;margin-top:8px}
.steps{margin-top:18px}
.step{display:grid;grid-template-columns:170px minmax(0,1fr) 64px;gap:12px;align-items:center;padding:7px 0}
.step .l{font-size:14px;line-height:1.25}.step .l>span{display:block;font-size:12.5px;color:var(--ink3)}
.step .t{position:relative;height:26px}
.step .t i{position:absolute;top:0;bottom:0;left:0;background:var(--line2)}
.step .t s{position:absolute;top:0;bottom:0;background:var(--hatch);border:1px solid var(--och);text-decoration:none}
.step .v{text-align:right;font-variant-numeric:tabular-nums;font-weight:700;white-space:nowrap}
.step.oee .t i{background:var(--blue)}.step.oee .v{color:var(--blue);font-size:22px}
.side section{padding:12px 0;border-bottom:1px solid var(--line)}
.side section:first-child{padding-top:0}
.side h3{margin:0 0 6px;font-size:16px}
.side p{margin:4px 0;font-size:14.5px;line-height:1.45}
/* сравнение: суммы в одном масштабе, решение на столбце */
.vols{display:grid;grid-template-columns:repeat(var(--k,2),minmax(0,1fr));gap:24px 48px;margin-top:28px}
.vol h3{margin:0 0 4px;font-size:18px}
.vol .sub{font-size:13px;color:var(--ink3);margin-bottom:12px}
.chart{display:grid;grid-template-columns:repeat(var(--n,2),minmax(0,1fr));gap:20px;align-items:end;height:250px;border-bottom:1.5px solid var(--ink2);padding:0 8px}
.col{display:flex;flex-direction:column;justify-content:flex-end;height:100%}
.col .sum{font:700 clamp(22px,2.6vw,30px)/1.05 @@SHRIFT_CHISEL@@;font-variant-numeric:tabular-nums;white-space:nowrap;margin-bottom:6px}
.col .sum small{display:block;font:400 12.5px/1.3 @@SHRIFT@@;color:var(--ink3);white-space:normal}
.col .b{background:var(--line2);min-height:2px}
.col.pick .b{background:var(--blue)}.col.pick .sum{color:var(--blue)}
.col.na .b{background:none;border:1.5px dashed var(--line2);border-bottom:0}
.col.na .sum{color:var(--ink3)}
.names{display:grid;grid-template-columns:repeat(var(--n,2),minmax(0,1fr));gap:20px;padding:8px 8px 0;font-size:14px;line-height:1.3}
.names div>b{display:block;font-size:15px}
.verdict{display:block;margin-top:4px;font-size:13px}
@media(max-width:900px){.today{grid-template-columns:minmax(0,1fr)}.today li+li{padding-left:0;border-left:0;border-top:1px solid var(--line)}.cols,.two{grid-template-columns:minmax(0,1fr)}}
@media(max-width:760px){.vols{grid-template-columns:minmax(0,1fr)}.chart{height:200px}}
@media(max-width:720px){
 .rung{grid-template-columns:minmax(0,1fr) auto}.track{grid-column:1/-1}
 .scale{grid-template-columns:minmax(0,1fr)}.scale>div:not(.axis){display:none}
 .terms{grid-template-columns:repeat(2,minmax(0,1fr))}.terms div:nth-child(odd){border-left:0;padding-left:0}
 .route{grid-template-columns:minmax(0,1fr);gap:0}
 .st{display:grid;grid-template-columns:38px minmax(0,1fr);column-gap:14px;padding:0 0 16px}
 .st::before{top:0;bottom:0;left:17px;right:auto;width:3px;height:auto}
 .st.todo::before{border-top:0;border-left:2px dashed var(--line2);width:0}
 .st:last-child::before{display:none}
 .st>b{margin-top:4px;grid-column:2}.st>span{grid-column:2}.st .c{grid-row:1/3}
 .cands{grid-template-columns:minmax(0,1fr)}
}
@media(max-width:600px){
 body{font-size:16px}.sheet{margin:0;box-shadow:none}
 .blank{grid-template-columns:minmax(0,1fr)}.to{justify-self:start}
 table{font-size:13px}th,td{padding:6px 4px}
 .stack thead{display:none}.stack tr{display:grid;padding-block:8px;border-bottom:1px solid var(--line)}.stack td{display:flex;justify-content:space-between;gap:12px;border:0;padding:2px 0;text-align:right}.stack td::before{content:attr(data-l);color:var(--ink3);text-align:left}
 .stamp{grid-template-columns:repeat(2,minmax(0,1fr))}.stamp div{border-left:0;border-top:1px solid var(--line)}
 .dl,.fill{grid-template-columns:minmax(0,1fr)}.dl dd{margin-bottom:8px}
 .figs{grid-template-columns:repeat(2,minmax(0,1fr))}.figs div:nth-child(n){border-left:0;padding-left:0;border-top:1px solid var(--line)}.figs div:nth-child(even){padding-left:12px;border-left:1px solid var(--line)}
 .fit-h,.fit .row,.fitwrap{grid-template-columns:76px minmax(0,1fr) 64px;gap:0 8px}.fit .val{font-size:15px}
 .pf-row{grid-template-columns:minmax(0,1fr) auto}.bars{grid-column:1/-1;grid-row:2}
 .hb{grid-template-columns:84px minmax(0,1fr) 56px}
 .step{grid-template-columns:minmax(0,1fr) 56px}.step .t{grid-column:1/-1;grid-row:2}
}
@page{size:A4;margin:20mm 15mm 20mm 25mm;@bottom-left{content:"@@KOLONTITUL@@";font:8pt Arial,sans-serif;color:#6b7179}@bottom-right{content:"лист " counter(page) " из " counter(pages);font:8pt Arial,sans-serif;color:#6b7179}@top-center{content:counter(page);font:9pt Arial,sans-serif}}
@page:first{@top-center{content:none}}
@media print{
 :root{color-scheme:light}
 body{background:#fff;font-size:10.5pt;line-height:1.4}
 .sheet{max-width:none;margin:0;padding:0;box-shadow:none}
 .sender,.noprint{display:none}
 h1{font-size:20pt}h2{font-size:13pt;margin-top:16pt;break-after:avoid}h3{font-size:11pt;break-after:avoid}
 .lead{font-size:11.5pt}table{font-size:9.5pt}a{color:inherit;text-decoration:none}
 .razryv{break-after:page}
 .flag,.track .bar,.zone,.dot,.parts i.bad,.st .c,.st::before,.wbar div,.key,.fact,.plan,.hb .t i,.step .t i,.step .t s,.col .b,td.pk,.legend i{print-color-adjust:exact;-webkit-print-color-adjust:exact}
 .ladder{margin-top:14pt}.rung{padding:8pt 0}.price{font-size:20pt}.terms{margin-top:14pt}
 .fit{margin-top:12pt}.figs div>b{font-size:22pt}.pf{margin-top:12pt}
 .route{margin-top:16pt}.st .c{width:24pt;height:24pt;font-size:9pt}.st::before{top:11pt}.st>b{font-size:10pt}.st>span{font-size:8.5pt}
 .cand,section,.vol{break-inside:avoid}.chart{height:150pt}.col .sum{font-size:16pt}
}
'''

CSS_ALBOM = '''
@page{size:A4 landscape;margin:12mm 12mm 12mm 15mm;@bottom-left{content:"@@KOLONTITUL@@";font:7.5pt Arial,sans-serif;color:#6b7179}@bottom-right{content:"лист " counter(page) " из " counter(pages);font:7.5pt Arial,sans-serif;color:#6b7179}@top-center{content:none}}
@media print{body{font-size:9pt}h1{font-size:17pt}h2{font-size:11pt;margin:8pt 0 4pt}.svezh{font-size:7.5pt;padding:4pt 0;margin-top:6pt}.today li{font-size:9pt;padding-top:6pt;padding-bottom:6pt}.today li>b{font-size:10pt}.today .act{font-size:8pt}.figs div>b{font-size:18pt}.figs div{font-size:7.5pt}.step{padding:2pt 0}.step .t{height:14pt}.step .l{font-size:8.5pt}.step .l>span{font-size:7.5pt}.side p{font-size:8.5pt}.side h3{font-size:9.5pt}.side section{padding:5pt 0}.cols{gap:10pt 24pt}table{font-size:8.5pt}td,th{padding:3pt 6pt}.decide li{font-size:10pt}}
'''


def css(doc):
    t = CSS_OSNOVA + (CSS_ALBOM if doc.get('albom') else '') + (doc.get('css') or '')
    kol = doc.get('kolontitul') or (doc.get('blank') or {}).get('nomer') or doc.get('vid') or ''
    # колонтитул несёт данные (имя площадки, номер): в строку CSS — только буквы, цифры и спокойная пунктуация,
    # чтобы ни «";}», ни «</style>» не вышли из строки content и не стали правилом; обратная косая из номера
    # («ЗП\2026\15») остаётся — экранированной, как требует строка CSS (проверка Fable 07.12: она пропадала)
    kol = re.sub(r"[^\w .,·№'«»()%+:/\\–—-]", '', re.sub(r'\s+', ' ', tipograf(kol).replace('"', "'")))
    kol = kol.replace('\\', '\\\\')
    return (t.replace('@@SHRIFT_CHISEL@@', SHRIFT_CHISEL).replace('@@SHRIFT@@', SHRIFT)
            .replace('@@KOLONTITUL@@', kol))


# ---------- блоки → HTML ----------

def _tablica_html(t):
    shapka, stroki, itog = t['shapka'], t['stroki'], t.get('itog')
    ch = set(t['chislovye'] if t.get('chislovye') is not None else chislovye_stolbcy(shapka, stroki + ([itog] if itog else [])))
    vyb = t.get('vybran')

    def kl(i):
        k = [x for x in ('n' if i in ch else '', 'pk' if i == vyb else '') if x]
        return ' class="%s"' % ' '.join(k) if k else ''

    def l(i):
        return ' data-l="%s"' % _e(tipograf(str(shapka[i]))) if i < len(shapka) and isinstance(shapka[i], str) else ''
    th = ''.join('<th%s>%s</th>' % (kl(i), stroka_html(h)) for i, h in enumerate(shapka))
    tr = ''.join('<tr>%s</tr>' % ''.join('<td%s%s>%s</td>' % (kl(i), l(i), stroka_html(c)) for i, c in enumerate(r))
                 for r in stroki)
    if itog:
        tr += '<tr class="total">%s</tr>' % ''.join('<td%s%s>%s</td>' % (kl(i), l(i), stroka_html(c)) for i, c in enumerate(itog))
    podp = '<p class="tcap">%s</p>' % stroka_html(t['podpis']) if t.get('podpis') else ''
    return '%s<div class="scroll"><table class="stack"><thead><tr>%s</tr></thead><tbody>%s</tbody></table></div>' % (
        podp, th, tr)


def _pustoe(v):
    v = str(v or '')
    return not v.strip() or set(v.strip()) <= set('_')


def _kv(pary):
    if pary and all(_pustoe(x[1]) for x in pary):
        return '<dl class="fill">%s</dl>' % ''.join(
            '<dt>%s</dt><dd>%s</dd>' % (stroka_html(x[0]), '<small>%s</small>' % stroka_html(x[2]) if len(x) > 2 and x[2] else '')
            for x in pary)
    out = []
    for x in pary:
        if _pustoe(x[1]):
            out.append('<dt>%s</dt><dd class="pole" style="border-bottom:1px solid var(--line2);min-height:26px">%s</dd>' % (
                stroka_html(x[0]), '<span class="small">%s</span>' % stroka_html(x[2]) if len(x) > 2 and x[2] else ''))
        else:
            out.append('<dt>%s</dt><dd>%s</dd>' % (stroka_html(x[0]), stroka_html(x[1])))
    return '<dl class="dl">%s</dl>' % ''.join(out)


def _metka(vid, tekst):
    kl = KLASS_VIDA.get(vid, 'gry')
    znak = METKA.get(vid)
    t = stroka_html(tekst)
    return '<div class="flag %s">%s<span>%s</span></div>' % (kl, '<span class="mk">%s</span>' % znak if znak else '', t)


def _cifry(cifry):
    vid = {'vnimanie': ' class="w"', 'akcent': ' class="o"', 'stop': ' class="u"', 'net': ' class="g"'}

    def kl(c):
        # не число («○ не проверено») — мельче и серым, чтобы слово не спорило с числами ряда
        return vid['net'] if not re.search(r'\d', str(c['chislo'])) else vid.get(c.get('vid'), '')
    return '<div class="figs" style="--k:%d">%s</div>' % (len(cifry), ''.join(
        '<div%s><b>%s</b>%s</div>' % (kl(c), stroka_html(c['chislo']).replace(NBSP, UZKIY),
                                      stroka_html(c.get('podpis', ''))) for c in cifry))


def _sroki(d):
    """КП: полоса срока готовности на шкале времени от даты КП; пунктир — сроки из запроса.
    d = {ot: дата КП, stroki: [{kolvo, chto, cena (число), cena_pod, gotovo (дата) или None, net: текст}],
         metki: [(дата, подпись)] — сроки запроса, podpis: строка под графиком}"""
    ot = data(d['ot'])
    daty = [data(s.get('gotovo')) for s in d['stroki']] + [data(m[0]) for m in d.get('metki', [])]
    daty = [x for x in daty if x and ot and x > ot]
    if not ot or not daty:
        konec = None
    else:
        dney = (max(daty) - ot).days
        konec = ot + datetime.timedelta(days=max(14, int(dney * 1.06) + 1))

    def poz(x):
        x = data(x)
        if not konec or not x:
            return None
        return max(0.0, min(1.0, (x - ot).days / float((konec - ot).days)))
    metki = [(poz(m[0]), m) for m in d.get('metki', []) if poz(m[0]) is not None]
    dd = ''.join('<i class="dd" style="left:%s"></i>' % _proc_css(p) for p, _ in metki)
    ryady = []
    for s in d['stroki']:
        p = poz(s.get('gotovo'))
        if p is not None:
            konec_kl = 'end l' if p > 0.62 else 'end'
            trek = ('<div class="base"></div>%s<div class="bar" style="width:%s"></div><div class="%s" style="left:%s">'
                    'готовы до <b>%s</b></div>' % (dd, _proc_css(p), konec_kl, _proc_css(p), _e(data_gost(s['gotovo']))))
        else:
            trek = '<div class="base"></div>%s<div class="none gry"><span class="mk">○</span>%s</div>' % (
                dd, stroka_html(s.get('net') or 'срок изготовления не назван'))
        cena = (dengi(s['cena']).replace(NBSP, UZKIY) if isinstance(s.get('cena'), (int, float))
                else stroka_html(s.get('cena', '')))
        ryady.append('<div class="rung"><div class="what"><b>%s</b>%s</div><div class="price">%s<small>%s</small></div>'
                     '<div class="track">%s</div></div>' % (stroka_html(s['kolvo']), stroka_html(s.get('chto', '')), cena,
                                                             stroka_html(s.get('cena_pod', '')), trek))
    os_ = ''
    if konec:
        shtrihi = ['<span class="f" style="left:0">%s</span>' % ot.strftime('%d.%m')]
        m = datetime.date(ot.year + (ot.month == 12), ot.month % 12 + 1, 1)
        zanyato = [0.0]
        while m < konec:
            p = poz(m)
            if all(abs(p - z) > 0.09 for z in zanyato) and p < 0.97:
                shtrihi.append('<span style="left:%s">%s</span>' % (_proc_css(p), MESYACY[m.month - 1]))
                zanyato.append(p)
            m = datetime.date(m.year + (m.month == 12), m.month % 12 + 1, 1)
        po_poryadku = sorted(metki, key=lambda x: x[0])
        for i, (p, (dt, podp)) in enumerate(po_poryadku):
            sled = po_poryadku[i + 1][0] if i + 1 < len(po_poryadku) else None
            kl = ' class="r"' if sled is not None and sled - p < 0.15 else ''
            shtrihi.append('<i%s style="left:%s">%s</i>' % (kl, _proc_css(p), stroka_html(podp)))
        os_ = '<div class="scale" aria-hidden="true"><div></div><div></div><div class="axis">%s</div></div>' % ''.join(shtrihi)
    return ('<div class="ladwrap"><div class="ladder" role="img" aria-label="Цена за штуку и срок готовности">%s</div>%s</div>%s'
            % (''.join(ryady), os_, '<p class="small">%s</p>' % stroka_html(d['podpis']) if d.get('podpis') else ''))


def _dopusk(d):
    """Поле допуска и замеры. d = {velichina, ed, niz, verh, imya, znakov, zamery: [(подпись, значение)],
    proshli: проверено штук, vne: вне допуска штук, podpis}. Замер вне поля — треугольник охрой, в поле — круг синькой."""
    niz, verh = float(d['niz']), float(d['verh'])
    zn = [float(v) for _, v in d['zamery']]
    lo, hi = min([niz] + zn), max([verh] + zn)
    shir = (hi - lo) or abs(verh - niz) or 1.0
    lo, hi = lo - shir * 0.22, hi + shir * 0.22
    znakov = d.get('znakov', 3)

    def poz(x):
        return (x - lo) / (hi - lo)
    z0, z1 = poz(niz), poz(verh)
    zona = '<div class="zone" style="left:%s;width:%s"></div>' % (_proc_css(z0), _proc_css(z1 - z0))
    ed = d.get('ed', 'мм')
    ryady = ['<div class="fit-h"><span></span><span>%s</span><span style="text-align:right">%s</span></div>' % (
        stroka_html('%s, %s' % (d.get('velichina', 'Размер'), ed)), _e(ed))]
    for (podp, v), x in zip(d['zamery'], zn):
        vne = x < niz or x > verh
        ryady.append('<div class="row"><span class="lab">%s</span><div class="lane">%s<i class="dot%s" style="left:%s" '
                     'title="%s"></i></div><span class="val">%s%s</span></div>' % (
                         stroka_html(podp), zona, '' if vne else ' in', _proc_css(poz(x)),
                         'вне допуска' if vne else 'в допуске', '', chislo(x, znakov)))
    tiki, zanyato = [], []
    vne_zn = [x for x in zn if x < niz or x > verh]
    for x in [niz, verh] + ([max(vne_zn)] if vne_zn and max(vne_zn) > verh else []) + \
            ([min(vne_zn)] if vne_zn and min(vne_zn) < niz else []):
        p = poz(x)
        if all(abs(p - z) > 0.08 for z in zanyato):
            tiki.append('<span style="left:%s">%s</span>' % (_proc_css(p), chislo(x, znakov)))
            zanyato.append(p)
    tiki.append('<div class="zlab" style="left:%s;width:%s">допуск %s</div>' % (_proc_css(z0), _proc_css(z1 - z0),
                                                                              _e(d.get('imya', ''))))
    ryady.append('<div class="fitwrap"><span></span><div class="ticks">%s</div><span></span></div>' % ''.join(tiki))
    vne_n = len(vne_zn)
    opis = 'Замеров %d, вне допуска %d' % (len(zn), vne_n)
    out = '<div class="fit" role="img" aria-label="%s">%s</div>' % (_e(opis), ''.join(ryady))
    proshli, plohih = d.get('proshli'), d.get('vne')
    if isinstance(proshli, int) and isinstance(plohih, int) and 0 < proshli <= 60 and 0 <= plohih <= proshli:
        out += '<div class="parts" role="img" aria-label="Проверено %d, вне допуска %d">%s</div>' % (
            proshli, plohih, '<i class="bad"></i>' * plohih + '<i></i>' * (proshli - plohih))
    if d.get('podpis'):
        out += '<p class="small">%s</p>' % stroka_html(d['podpis'])
    return out


def _put(shagi):
    gotovo = sum(1 for s in shagi if s.get('gotovo'))
    return '<div class="route" style="--k:%d" role="img" aria-label="Сделано шагов: %d из %d">%s</div>' % (
        len(shagi), gotovo, len(shagi), ''.join(
            '<div class="st%s"><i class="c">%s</i><b>%s</b><span>%s</span></div>' % (
                '' if s.get('gotovo') else ' todo', _e(s['kod']), _e(s.get('imya', SHAGI_8D.get(s['kod'], ''))).replace(
                    '\u00ad', '&shy;'), stroka_html(s.get('pod', ''))) for s in shagi))


def _gde(chasti):
    chasti = [c for c in chasti if isinstance(c.get('kolvo'), (int, float)) and c['kolvo'] > 0]
    if not chasti:
        return ''
    return ('<div class="where" role="img" aria-label="%s"><div class="wbar">%s</div><div class="wlab">%s</div></div>' % (
        _e('; '.join('%s — %s' % (tipograf(str(c.get('nadpis', c['kolvo']))), tipograf(str(c.get('pod', '')))) for c in chasti)),
        ''.join('<div style="flex:%s">%s</div>' % (c['kolvo'], stroka_html(c.get('nadpis', chislo(c['kolvo'])))) for c in chasti),
        ''.join('<div style="flex:%s">%s</div>' % (c['kolvo'], stroka_html(c.get('pod', ''))) for c in chasti)))


def _versii(versii):
    out = []
    for v in versii:
        zv = ''.join('<div class="link"><p><b>%s</b></p>%s%s</div>' % (
            stroka_html(z.get('zag', '')),
            '<div class="pro"><em>за</em><span>%s</span></div>' % stroka_html(z['za']) if z.get('za') else '',
            '<div class="con"><em>против</em><span>%s</span></div>' % stroka_html(z['protiv']) if z.get('protiv') else '')
            for z in v.get('zvenya', []))
        out.append('<div class="cand%s"><h3>%s</h3>%s%s</div>' % (
            ' lead' if v.get('glavnaya') else '', stroka_html(v['zag']), zv,
            '<div class="test">%s</div>' % stroka_html(v['proverka']) if v.get('proverka') else ''))
    return '<div class="cands">%s</div>' % ''.join(out)


def _planfakt(d):
    """План против факта. d = {stroki: [{imya, plan, fakt, pod, raznica, raznica_pod}], legenda: (факт, недобор),
    primechanie}. Масштаб — наибольший план или факт; недобор — штриховка охрой внутри контура плана."""
    stroki = [s for s in d['stroki'] if isinstance(s.get('plan'), (int, float))]
    mx = max([max(s['plan'], s.get('fakt') or 0) for s in stroki] or [0])
    out = []
    for s in d['stroki']:
        if mx and isinstance(s.get('plan'), (int, float)):
            bary = '<div class="plan" style="width:%s"></div><div class="fact" style="width:%s"></div>' % (
                _proc_css(s['plan'] / mx), _proc_css((s.get('fakt') or 0) / mx))
        else:
            bary = '<div class="none gry small"><span class="mk">○</span>плана нет</div>'
        ok = isinstance(s.get('plan'), (int, float)) and (s.get('fakt') or 0) >= s['plan']
        out.append('<div class="pf-row"><div class="nm">%s<span>%s</span></div><div class="bars">%s</div>'
                   '<div class="d"><b%s>%s</b>%s</div></div>' % (
                       stroka_html(s['imya']), stroka_html(s.get('pod', '')), bary, ' class="ok"' if ok else '',
                       stroka_html(s.get('raznica', '')), stroka_html(s.get('raznica_pod', ''))))
    leg = d.get('legenda') or ('годные', 'недобор до плана')
    out.append('<div class="legend"><span><i class="f"></i>%s</span><span><i class="p"></i>%s</span>%s</div>' % (
        _e(leg[0]), _e(leg[1]), '<span>%s</span>' % stroka_html(d['primechanie']) if d.get('primechanie') else ''))
    return '<div class="pf" role="img" aria-label="План и факт">%s</div>' % ''.join(out)


def _stupeni(d):
    """Ступени от 100 % планового времени к OEE. Нет составляющей — честная строка, а не график."""
    p = oee_poteri(d.get('dostupnost'), d.get('proizvoditelnost'), d.get('kachestvo'))
    if not p:
        return _metka('net', d.get('net') or 'OEE не посчитан: нет одной из составляющих')
    st = p['stupeni']
    ryady = [('Плановое время', 'без ППР', st[0], None, ''),
             ('Минус остановки', 'доступность %s' % procent(d['dostupnost']), st[1], (st[1], st[0] - st[1]), ''),
             ('Минус медленная работа', 'производительность %s' % procent(d['proizvoditelnost']), st[2],
              (st[2], st[1] - st[2]), ''),
             ('<b>Минус брак — OEE</b>', 'качество %s' % procent(d['kachestvo']), st[3], (st[3], st[2] - st[3]), ' oee')]
    out = []
    for l, pod, v, poter, kl in ryady:
        s = '<s style="left:%s;width:%s"></s>' % (_proc_css(poter[0]), _proc_css(poter[1])) if poter and poter[1] > 0 else ''
        out.append('<div class="step%s"><div class="l">%s<span>%s</span></div><div class="t"><i style="width:%s"></i>%s</div>'
                   '<div class="v">%s</div></div>' % (kl, l if l.startswith('<b>') else _e(l), _e(pod), _proc_css(v), s,
                                                      procent(v)))
    return '<div class="steps" role="img" aria-label="От 100 %% планового времени к OEE %s">%s</div>' % (
        procent(st[3]), ''.join(out))


def stupeni_vyvod(dostupnost, proizvoditelnost, kachestvo):
    """Подпись под ступенями: какая потеря больше всех — словами из чисел."""
    p = oee_poteri(dostupnost, proizvoditelnost, kachestvo)
    if not p:
        return None
    imena = {'ostanovki': 'остановки', 'medlennaya': 'медленная работа', 'brak': 'брак'}
    rod = {'ostanovki': 'забрали', 'medlennaya': 'забрала', 'brak': 'забрал'}
    por = sorted(imena, key=lambda k: -p[k])
    pervaya = por[0]
    ost = ', '.join('%s — %s' % (imena[k], punktov(p[k])) for k in por[1:])
    return ('Штриховка — потерянная доля времени на каждом шаге. %s %s %s, %s.' % (
        imena[pervaya][:1].upper() + imena[pervaya][1:], rod[pervaya], punktov(p[pervaya]), ost))


def _polosy(d):
    stroki = d['stroki']
    mx = d.get('masshtab') or max([s[1] for s in stroki if isinstance(s[1], (int, float))] or [0])
    kl = {'stop': ' class="u"', 'vnimanie': ' class="o"', 'akcent': ' class="b"'}
    sh = d.get('shapka') or ('', '')
    out = ['<h3>%s</h3>' % stroka_html(d['zag'])] if d.get('zag') else []
    out.append('<div class="hb head"><span>%s</span><span></span><span class="v">%s</span></div>' % (_e(sh[0]), _e(sh[1])))
    for s in stroki:
        imya, v, vid = s[:3]
        tekst = s[3] if len(s) > 3 else chislo(v) if isinstance(v, (int, float)) else v
        w = _proc_css(v / mx) if mx and isinstance(v, (int, float)) else '0%'
        out.append('<div class="hb"><span>%s</span><div class="t"><i%s style="width:%s"></i></div><span class="v">%s</span></div>'
                   % (stroka_html(imya), kl.get(vid, ''), w, stroka_html(tekst)))
    if d.get('podpis'):
        out.append('<p class="small" style="margin-top:8px">%s</p>' % stroka_html(d['podpis']))
    return '<div class="hbw">%s</div>' % ''.join(out)


def _stolbcy(d):
    """Суммы поставщиков в одном масштабе на все группы (объёмы). d = {gruppy: [{zag, pod, stolbcy: [{imya, summa,
    summa_pod, vybran, nesravnim, verdikt}]}]}. Несравнимое — пустым контуром со словом, а не столбцом наравне."""
    vse = [s.get('summa') for g in d['gruppy'] for s in g['stolbcy'] if isinstance(s.get('summa'), (int, float))]
    mx = max(vse or [0])
    out = []
    for g in d['gruppy']:
        n = len(g['stolbcy'])
        cols, names = [], []
        for s in g['stolbcy']:
            kl = ' pick' if s.get('vybran') else ' na' if s.get('nesravnim') else ''
            v = s.get('summa')
            h = _proc_css(v / mx * 0.72) if mx and isinstance(v, (int, float)) else '0%'
            cols.append('<div class="col%s"><div class="sum">%s<small>%s</small></div><div class="b" style="height:%s"></div></div>'
                        % (kl, chislo(v, 0).replace(NBSP, UZKIY) if isinstance(v, (int, float)) else '—',
                           stroka_html(s.get('summa_pod', '')), h))
            names.append('<div><b>%s</b><span class="verdict%s">%s</span></div>' % (
                stroka_html(s['imya']), ' blu' if s.get('vybran') else '', stroka_html(s.get('verdikt', ''))))
        out.append('<div class="vol"><h3>%s</h3><div class="sub">%s</div><div class="chart" style="--n:%d">%s</div>'
                   '<div class="names" style="--n:%d">%s</div></div>' % (
                       stroka_html(g['zag']), stroka_html(g.get('pod', '')), n, ''.join(cols), n, ''.join(names)))
    return '<div class="vols" style="--k:%d">%s</div>' % (len(d['gruppy']), ''.join(out))


def _resheniya(sp, vid='spisok'):
    klass = {'stop': 'umb', 'vnimanie': 'och', 'net': 'gry'}
    if vid == 'ryad':
        return '<ol class="today" style="--k:%d">%s</ol>' % (min(len(sp), 3) or 1, ''.join(
            '<li><b class="%s">%s%s</b>%s%s</li>' % (
                klass.get(r.get('vid'), ''), '<span class="mk">%s</span>' % METKA[r['vid']] if r.get('vid') in METKA else '',
                stroka_html(r['zag']), stroka_html(r.get('tekst', '')),
                '<span class="act">Сделать: %s</span>' % stroka_html(r['sdelat']) if r.get('sdelat') else '') for r in sp))
    return '<ol class="decide">%s</ol>' % ''.join(
        '<li>%s<span><b class="%s">%s</b> %s%s%s</span></li>' % (
            '<span class="mk %s">%s</span>' % (klass.get(r.get('vid'), ''), METKA.get(r.get('vid'), '·')),
            klass.get(r.get('vid'), '') if r.get('vid') == 'stop' else '', stroka_html(r['zag']), stroka_html(r.get('tekst', '')),
            '<span class="act">Сделать: %s</span>' % stroka_html(r['sdelat']) if r.get('sdelat') else '',
            '<p>%s</p>' % stroka_html(r['pod']) if r.get('pod') else '') for r in sp)


def _svezhest(sp):
    return '<div class="svezh" aria-label="Свежесть данных">%s</div>' % ''.join(
        '<span class="%s">%s%s</span>' % (KLASS_VIDA.get(v, ''), '<span class="mk">%s</span>' % METKA[v] if v in METKA else '',
                                          stroka_html(t)) for v, t in sp)


def bloki_html(bloki):
    out = []
    for b in bloki:
        k = b[0]
        if k == 'h':
            out.append('<h%d>%s</h%d>' % (b[1], stroka_html(b[2]), b[1]))
        elif k == 'p':
            kl = b[2] if len(b) > 2 and b[2] else ''
            out.append('<p%s>%s</p>' % (' class="%s"' % kl if kl else '', stroka_html(b[1])))
        elif k in ('ul', 'ol'):
            s_metkami = k == 'ul' and b[1] and all(re.match(r'^\s*[▲■○]', str(x)) for x in b[1])
            kl = 'l mks' if s_metkami else 'l'
            if len(b) > 2 and b[2] == 'melko':
                kl += ' small'
            out.append('<%s class="%s">%s</%s>' % (k, kl, ''.join('<li>%s</li>' % stroka_html(x) for x in b[1]), k))
        elif k == 'obrashchenie':
            out.append('<div class="hello">%s</div>' % stroka_html(b[1]))
        elif k == 'table':
            out.append(_tablica_html(b[1]))
        elif k == 'kv':
            out.append(_kv(b[1]))
        elif k == 'metka':
            out.append(_metka(b[1], b[2]))
        elif k == 'cifry':
            out.append(_cifry(b[1]))
        elif k == 'usloviya':
            out.append('<div class="terms" style="--k:%d">%s</div>' % (b[2] if len(b) > 2 else min(len(b[1]), 4), ''.join(
                '<div><b>%s</b>%s</div>' % (stroka_html(x[0]), stroka_html(x[1])) for x in b[1])))
        elif k == 'prosim':
            out.append('<ol class="ask">%s</ol>' % ''.join('<li><span>%s</span></li>' % stroka_html(x) for x in b[1]))
        elif k == 'klyuch':
            out.append('<p class="key">%s</p>' % stroka_html(b[1]))
        elif k == 'sroki':
            out.append(_sroki(b[1]))
        elif k == 'dopusk':
            out.append(_dopusk(b[1]))
        elif k == 'put':
            out.append(_put(b[1]))
        elif k == 'gde':
            out.append(_gde(b[1]))
        elif k == 'versii':
            out.append(_versii(b[1]))
        elif k == 'planfakt':
            out.append(_planfakt(b[1]))
        elif k == 'stupeni':
            out.append(_stupeni(b[1]))
        elif k == 'polosy':
            out.append(_polosy(b[1]))
        elif k == 'stolbcy':
            out.append(_stolbcy(b[1]))
        elif k == 'resheniya':
            out.append(_resheniya(b[1], b[2] if len(b) > 2 else 'spisok'))
        elif k == 'svezhest':
            out.append(_svezhest(b[1]))
        elif k == 'kolonki':
            out.append('<div class="cols"><div>%s</div><div class="side">%s</div></div>' % (bloki_html(b[1]), bloki_html(b[2])))
        elif k == 'dva':
            out.append('<div class="two"><div>%s</div><div>%s</div></div>' % (bloki_html(b[1]), bloki_html(b[2])))
        elif k == 'razdel':
            out.append('<section><h3>%s</h3>%s</section>' % (stroka_html(b[1]), bloki_html(b[2])))
        elif k == 'shtamp':
            out.append(_shtamp(b[1]))
        elif k == 'html':
            out.append(str(b[1]))
        elif k == 'razryv':
            out.append('<div class="razryv"></div>')
        else:
            raise ValueError('неизвестный блок: %r' % (k,))
    return '\n'.join(out)


def _shtamp(pary):
    return '<div class="stamp" style="--k:%d">%s</div>' % (min(len(pary), 6), ''.join(
        '<div><b>%s</b>%s</div>' % (_e(x[0]), stroka_html(x[1]) if not _pustoe(x[1]) else '') for x in pary))


def _blank(b):
    reg = '<span class="nw">%s</span> № <span class="nw">%s</span>' % (_e(data_gost(b.get('data', ''))), _e(b.get('nomer', '')))
    if b.get('na_nomer'):
        reg += '<br>На № %s' % stroka_html(b['na_nomer'])
    return ('<header class="blank"><div class="org">%s%s</div><div class="to">%s</div><div class="reg">%s</div></header>' % (
        _e(b.get('org', '')), '<span>%s</span>' % stroka_html(b['org_pod']) if b.get('org_pod') else '',
        '<br>'.join(stroka_html(x) for x in b.get('komu', [])), reg))


def html(doc):
    """Документ → самодостаточная HTML-страница (стили внутри, без сети)."""
    telo = []
    if doc.get('chernovik'):
        telo.append('<div class="draft">%s</div>' % stroka_html(doc['chernovik']))
    if doc.get('tip') == 'pismo' and doc.get('blank'):
        telo.append(_blank(doc['blank']))
    if doc.get('vid'):
        telo.append('<div class="kind">%s</div>' % stroka_html(doc['vid']))
    if doc.get('zagolovok'):
        telo.append('<h1>%s</h1>' % stroka_html(doc['zagolovok']))
    if doc.get('sut'):
        telo.append('<p class="lead">%s</p>' % stroka_html(doc['sut']))
    if doc.get('meta'):
        telo.append('<p class="meta">%s</p>' % stroka_html(doc['meta']))
    telo.append(bloki_html(doc.get('bloki', [])))
    if doc.get('podpis'):
        dolzh, fio = doc['podpis']
        telo.append('<div class="sign-row"><span>%s</span><span class="ln"></span><span>%s</span></div>' % (
            stroka_html(dolzh or ''), stroka_html(fio or '')))
    if doc.get('shtamp'):
        telo.append(_shtamp(doc['shtamp']))
    podval = list(doc.get('podval') or [])
    if podval or doc.get('uchebnyy') and not doc.get('otpravitelyu'):
        telo.append('<div class="foot">%s%s</div>' % (''.join('<p>%s</p>' % stroka_html(x) for x in podval),
                                                     '<p class="noprint">%s</p>' % stroka_html(doc['uchebnyy'])
                                                     if doc.get('uchebnyy') and not doc.get('otpravitelyu') else ''))
    shir = doc.get('shirina') or (1240 if doc.get('albom') else 900)
    otpr = ''
    if doc.get('otpravitelyu'):
        otpr = '<aside class="sender" style="--w:%dpx"><h2>%s</h2>%s%s</aside>' % (
            shir, stroka_html(doc.get('otpravitelyu_zag') or 'Отправителю — в документ не входит и на печать не выходит'),
            ''.join('<p>%s</p>' % stroka_html(x) for x in doc['otpravitelyu']),
            '<p class="meta">%s</p>' % stroka_html(doc['uchebnyy']) if doc.get('uchebnyy') else '')
    zag = doc.get('okno') or doc.get('zagolovok') or (doc.get('blank') or {}).get('nomer', '')
    return ('<!DOCTYPE html>\n<html lang="ru">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, '
            'initial-scale=1">\n<title>%s</title>\n<style>%s</style>\n</head>\n<body>\n<main class="sheet" style="--w:%dpx">\n%s\n'
            '</main>\n%s\n</body>\n</html>\n' % (_e(tipograf(zag)), css(doc), shir, '\n'.join(t for t in telo if t), otpr))


# ---------- markdown модулей → блоки (для разделов, которые модуль уже пишет текстом) ----------

def _yacheyki(s):
    return [k.strip() for k in s.strip().strip('|').split('|')]


def iz_markdown(tekst):
    """Markdown, который пишут модули, → (заголовок # или '', блоки). Таблицы, списки, ## и ### заголовки."""
    zag, bloki, abzac, spisok, tabl = '', [], [], None, []

    def sbros():
        nonlocal spisok, tabl
        if abzac:
            bloki.append(('p', ' '.join(abzac)))
            del abzac[:]
        if spisok:
            bloki.append(spisok)
            spisok = None
        if tabl:
            stroki = [r for r in tabl[1:] if not re.match(r'^:?-{2,}', r[0] if r else '')]
            bloki.append(('table', {'shapka': tabl[0], 'stroki': stroki, 'itog': None}))
            tabl = []
    tekst = re.sub(r'<!--.*?-->', '', tekst, flags=re.S)  # служебные метки модулей — не текст документа
    for s in tekst.replace('\r\n', '\n').lstrip('\ufeff').split('\n'):
        st = s.strip()
        if st.startswith('|'):
            if abzac or spisok:
                t, tabl = tabl, []
                sbros()
                tabl = t
            tabl.append(_yacheyki(st))
            continue
        if tabl:
            sbros()
        m = re.match(r'^(#{1,3})\s+(.+)$', st)
        li = re.match(r'^[-*]\s+(.+)$', st)
        ol = re.match(r'^\d+[.)]\s+(.+)$', st)
        if m:
            sbros()
            if len(m.group(1)) == 1 and not zag:
                zag = m.group(2).strip()
            else:
                bloki.append(('h', max(2, len(m.group(1))), m.group(2).strip()))
        elif li or ol:
            vid = 'ul' if li else 'ol'
            if abzac:
                bloki.append(('p', ' '.join(abzac)))
                del abzac[:]
            if spisok and spisok[0] != vid:
                bloki.append(spisok)
                spisok = None
            if not spisok:
                spisok = (vid, [])
            spisok[1].append((li or ol).group(1).strip())
        elif st:
            if spisok:
                bloki.append(spisok)
                spisok = None
            abzac.append(st)
        else:
            sbros()
    sbros()
    return zag, bloki


# ---------- DOCX: то же содержание текстом и таблицами (графика — таблицей чисел) ----------

_NE_XML = re.compile('[\x00-\x08\x0b\x0c\x0e-\x1f￾￿]')


def _x(s):
    """Текст в XML документа Word: управляющие символы (из ячеек, слов) XML 1.0 запрещает — Word такой файл не
    откроет; они становятся пробелом."""
    return _html.escape(_NE_XML.sub(' ', s), quote=False)


def _twip(mm):
    return int(round(mm * 1440 / 25.4))


def _kegl(pt):
    return str(int(round(pt * 2)))


def _hex(c):
    return c.lstrip('#').upper()


CVET_METKI = {'▲': CVET['vnimanie'], '■': CVET['stop'], '○': CVET['net']}


def _runy(s, razmer=None, cvet=None, zhirnyy=False):
    """Строка → прогоны w:r: **жирное**, отметка — значок своим цветом, жирная фраза за ним — тем же цветом."""
    if isinstance(s, Html):
        s = re.sub(r'<[^>]+>', '', str(s))
        s = _html.unescape(s)
    s = tipograf('' if s is None else str(s)).replace('`', '').replace('\u00ad', '')
    s = RX_SOSTAV_CHISLA.sub(lambda m: m.group(0).replace(' ', NBSP), s)
    kuski, poz = [], 0

    def prostoy(x, cv=None):
        for i, k in enumerate(re.split(r'\*\*(.+?)\*\*', x)):
            if k:
                kuski.append((k, i % 2 == 1, cv))
    for m in RX_METKA.finditer(s):
        prostoy(s[poz:m.start()])
        cv = CVET_METKI[m.group(1)]
        kuski.append((m.group(1) + NBSP, False, cv))
        if m.group(2):
            kuski.append((m.group(2), True, cv))
        poz = m.end()
    prostoy(s[poz:])
    out = []
    for t, zh, cv in kuski:
        rpr = ''
        if zh or zhirnyy:
            rpr += '<w:b/>'
        if cv or cvet:
            rpr += '<w:color w:val="%s"/>' % _hex(cv or cvet)
        if razmer:
            rpr += '<w:sz w:val="%s"/><w:szCs w:val="%s"/>' % (_kegl(razmer), _kegl(razmer))
        out.append('<w:r>%s<w:t xml:space="preserve">%s</w:t></w:r>' % ('<w:rPr>%s</w:rPr>' % rpr if rpr else '', _x(t)))
    return ''.join(out)


def _abz(runy, stil=None, vyr=None, posle=None, do=None, otstup=None, sohr_s_sled=False, ramka=None, zalivka=None):
    ppr = ''
    if stil:
        ppr += '<w:pStyle w:val="%s"/>' % stil
    if sohr_s_sled:
        ppr += '<w:keepNext/>'
    if ramka:
        ppr += '<w:pBdr><w:left w:val="single" w:sz="18" w:space="6" w:color="%s"/></w:pBdr>' % _hex(ramka)
    if zalivka:
        ppr += '<w:shd w:val="clear" w:color="auto" w:fill="%s"/>' % _hex(zalivka)
    if posle is not None or do is not None:
        ppr += '<w:spacing%s%s/>' % (' w:before="%d"' % do if do is not None else '',
                                     ' w:after="%d"' % posle if posle is not None else '')
    if otstup is not None:
        ppr += '<w:ind w:firstLine="%d"/>' % otstup
    if vyr:
        ppr += '<w:jc w:val="%s"/>' % vyr
    return '<w:p>%s%s</w:p>' % ('<w:pPr>%s</w:pPr>' % ppr if ppr else '', runy)


RAZDELITEL = '<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="120" w:lineRule="exact"/></w:pPr></w:p>'


def _granica(storony, sz=4, cvet=None):
    return ''.join('<w:%s w:val="single" w:sz="%d" w:space="0" w:color="%s"/>' % (s, sz, _hex(cvet or CVET['liniya']))
                   for s in storony)


def _tablica_docx(t, shirina_mm=170):
    shapka, stroki, itog = t['shapka'], t['stroki'], t.get('itog')
    ch = set(t['chislovye'] if t.get('chislovye') is not None else chislovye_stolbcy(shapka, stroki + ([itog] if itog else [])))
    kegl = KEGL['tablica']
    vyb = t.get('vybran')

    def yach(tekst, i, verh=False, niz_sz=4, niz_cvet=None, verh_sz=0, zhirnyy=False):
        gr = '<w:tcBorders>%s%s</w:tcBorders>' % (
            _granica(['top'], verh_sz, CVET['chernila']) if verh_sz else '', _granica(['bottom'], niz_sz, niz_cvet))
        zal = '<w:shd w:val="clear" w:color="auto" w:fill="%s"/>' % _hex(CVET['akcent_f']) if i == vyb and not verh else ''
        vyr = 'right' if i in ch else 'left'
        return ('<w:tc><w:tcPr>%s%s<w:tcMar><w:left w:w="0" w:type="dxa"/><w:right w:w="113" w:type="dxa"/></w:tcMar>'
                '%s</w:tcPr>%s</w:tc>' % (gr, zal, '<w:vAlign w:val="bottom"/>' if verh else '',
                                         _abz(_runy(tekst, kegl, CVET['vtoroy'] if verh else None, zhirnyy or verh),
                                              vyr=vyr, posle=40, do=40)))
    rows = ['<w:tr><w:trPr><w:tblHeader/><w:cantSplit/></w:trPr>%s</w:tr>' % ''.join(
        yach(h, i, verh=True, niz_sz=6, niz_cvet=CVET['liniya_t']) for i, h in enumerate(shapka))]
    for r in stroki:
        rows.append('<w:tr><w:trPr><w:cantSplit/></w:trPr>%s</w:tr>' % ''.join(yach(c, i) for i, c in enumerate(r)))
    if itog:
        rows.append('<w:tr><w:trPr><w:cantSplit/></w:trPr>%s</w:tr>' % ''.join(
            yach(c, i, verh_sz=6, niz_sz=0, zhirnyy=True) for i, c in enumerate(itog)))
    out = []
    if t.get('podpis'):
        out.append(_abz(_runy(t['podpis'], KEGL['meta'], CVET['vtoroy']), posle=40, sohr_s_sled=True))
    out.append('<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblLayout w:type="autofit"/>'
               '<w:tblCellMar><w:left w:w="0" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>%s</w:tblGrid>%s</w:tbl>'
               % (''.join('<w:gridCol w:w="%d"/>' % (_twip(shirina_mm) // max(1, len(shapka))) for _ in shapka), ''.join(rows)))
    out.append(RAZDELITEL)
    return ''.join(out)


def _kv_docx(pary, shtamp=False):
    rows = []
    for x in pary:
        a, v = x[0], x[1]
        pole = _pustoe(v)
        podskazka = _runy(x[2], KEGL['meta'], CVET['tihiy']) if pole and len(x) > 2 and x[2] else ''
        rows.append('<w:tr><w:trPr><w:cantSplit/>%s</w:trPr><w:tc><w:tcPr><w:tcW w:w="%d" w:type="dxa"/><w:tcBorders>%s'
                    '</w:tcBorders></w:tcPr>%s</w:tc><w:tc><w:tcPr><w:tcBorders>%s</w:tcBorders></w:tcPr>%s</w:tc></w:tr>' % (
                        '<w:trHeight w:val="454"/>' if pole else '', _twip(48 if not shtamp else 30),
                        _granica(['bottom'], 4),
                        _abz(_runy(a, KEGL['tablica'] if not shtamp else KEGL['meta'], CVET['vtoroy']), posle=30, do=30),
                        _granica(['bottom'], 6 if pole else 4, CVET['liniya_t'] if pole else None),
                        _abz(podskazka if pole else _runy(v, KEGL['tablica'] if not shtamp else KEGL['meta']), posle=30, do=30)))
    tbl = ('<w:tbl><w:tblPr><w:tblW w:w="%s" w:type="%s"/>%s<w:tblCellMar><w:left w:w="57" w:type="dxa"/>'
           '<w:right w:w="57" w:type="dxa"/></w:tblCellMar>%s</w:tblPr><w:tblGrid><w:gridCol w:w="%d"/><w:gridCol w:w="%d"/>'
           '</w:tblGrid>%s</w:tbl>' % (
               _twip(120) if shtamp else 4500, 'dxa' if shtamp else 'pct', '<w:jc w:val="right"/>' if shtamp else '',
               '<w:tblBorders>%s</w:tblBorders>' % _granica(['top', 'left', 'bottom', 'right'], 6, CVET['liniya_t'])
               if shtamp else '', _twip(48 if not shtamp else 30), _twip(110 if not shtamp else 90), ''.join(rows)))
    return tbl + RAZDELITEL


def _spisok_docx(punkty, numer=False, kegl=None):
    out = []
    rpr = '<w:rPr><w:sz w:val="%s"/></w:rPr>' % _kegl(kegl) if kegl else ''
    for i, x in enumerate(punkty, 1):
        znak = '%d.' % i if numer else '–'
        if not numer and re.match(r'^\s*[▲■○]', str(x)):
            out.append(_abz(_runy(x, kegl), posle=40))
            continue
        out.append('<w:p><w:pPr><w:spacing w:after="40"/><w:ind w:left="%d" w:hanging="%d"/></w:pPr>%s%s</w:p>' % (
            _twip(6), _twip(5), '<w:r>%s<w:t xml:space="preserve">%s\t</w:t></w:r>' % (rpr, znak), _runy(x, kegl)))
    return ''.join(out)


def bloki_docx(bloki, pismo=False):
    out = []
    kegl = KEGL['pismo'] if pismo else KEGL['otchet']
    for b in bloki:
        k = b[0]
        if k == 'h':
            out.append(_abz(_runy(b[2], KEGL['h2'] if b[1] == 2 else KEGL['h3'], zhirnyy=True),
                            stil='Heading%d' % (b[1] - 1), sohr_s_sled=True))
        elif k == 'p':
            kl = b[2] if len(b) > 2 else ''
            out.append(_abz(_runy(b[1], KEGL['meta'] if kl == 'small' else None, CVET['vtoroy'] if kl in ('small', 'ink2') else None),
                            vyr='center' if kl == 'centr' else None, posle=120))
        elif k == 'obrashchenie':
            out.append(_abz(_runy(b[1]), vyr='center', posle=120, do=120))
        elif k in ('ul', 'ol'):
            out.append(_spisok_docx(b[1], k == 'ol', KEGL['tablica'] if len(b) > 2 and b[2] == 'melko' else None))
        elif k == 'prosim':
            out.append(_spisok_docx(b[1], True))
        elif k == 'table':
            out.append(_tablica_docx(b[1]))
        elif k in ('kv', 'usloviya'):
            out.append(_kv_docx(b[1]))
        elif k == 'shtamp':
            out.append(_kv_docx(b[1], shtamp=True))
        elif k == 'metka':
            znak = METKA.get(b[1])
            out.append(_abz(_runy(('%s %s' % (znak, b[2])) if znak else b[2]),
                            ramka=CVET.get(b[1], CVET['akcent']), posle=120, do=60))
        elif k == 'klyuch':
            out.append(_abz(_runy(b[1]), ramka=CVET['akcent'], posle=120, do=60))
        elif k == 'cifry':
            out.append(_kv_docx([(c.get('podpis', ''), c['chislo']) for c in b[1]]))
        elif k == 'sroki':
            d = b[1]
            stroki = [[s['kolvo'] + (' — ' + s['chto'] if s.get('chto') else ''),
                       dengi(s['cena']) if isinstance(s.get('cena'), (int, float)) else str(s.get('cena', '')),
                       data_gost(s['gotovo']) if s.get('gotovo') else '○ ' + (s.get('net') or 'не назван')] for s in d['stroki']]
            out.append(_tablica_docx({'shapka': ['Партия', 'Цена за штуку без НДС', 'Готовы до'], 'stroki': stroki,
                                      'chislovye': [1]}))
            if d.get('podpis'):
                out.append(_abz(_runy(d['podpis'], KEGL['meta'], CVET['vtoroy']), posle=120))
        elif k == 'dopusk':
            d = b[1]
            niz, verh, zn = float(d['niz']), float(d['verh']), d.get('znakov', 3)
            stroki = [[p, chislo(float(v), zn), '▲ вне допуска' if not niz <= float(v) <= verh else 'в допуске']
                      for p, v in d['zamery']]
            out.append(_tablica_docx({'shapka': ['Замер', '%s, %s' % (d.get('velichina', 'Размер'), d.get('ed', 'мм')),
                                                 'Допуск %s: %s…%s' % (d.get('imya', ''), chislo(niz, zn), chislo(verh, zn))],
                                      'stroki': stroki, 'chislovye': [1]}))
            if d.get('podpis'):
                out.append(_abz(_runy(d['podpis'], KEGL['meta'], CVET['vtoroy']), posle=120))
        elif k == 'put':
            out.append(_tablica_docx({'shapka': [s['kod'] for s in b[1]],
                                      'stroki': [[(s.get('imya') or SHAGI_8D.get(s['kod'], '')) for s in b[1]],
                                                 [('сделано' if s.get('gotovo') else '○ впишем, когда сделают') for s in b[1]]],
                                      'chislovye': []}))
        elif k == 'gde':
            out.append(_kv_docx([(c.get('pod', ''), c.get('nadpis', chislo(c['kolvo']))) for c in b[1]
                                 if isinstance(c.get('kolvo'), (int, float))]))
        elif k == 'versii':
            for v in b[1]:
                out.append(_abz(_runy(v['zag'], KEGL['h3'], zhirnyy=True), sohr_s_sled=True, do=120, posle=40,
                                ramka=CVET['akcent'] if v.get('glavnaya') else None))
                for z in v.get('zvenya', []):
                    out.append(_abz(_runy('**%s**' % z.get('zag', '')), posle=20))
                    if z.get('za'):
                        out.append(_abz(_runy('за: ' + z['za'], KEGL['tablica']), posle=20))
                    if z.get('protiv'):
                        out.append(_abz(_runy('против: ' + z['protiv'], KEGL['tablica']), posle=20))
                if v.get('proverka'):
                    out.append(_abz(_runy(v['proverka'], KEGL['meta'], CVET['vtoroy']), posle=120))
        elif k == 'planfakt':
            out.append(_tablica_docx({'shapka': ['Позиция', 'План', 'Факт', 'Разница'], 'stroki': [
                [str(s['imya']), chislo(s['plan']) if isinstance(s.get('plan'), (int, float)) else '—',
                 chislo(s.get('fakt') or 0), re.sub(r'<[^>]+>', '', str(s.get('raznica', '')))] for s in b[1]['stroki']]}))
        elif k == 'stupeni':
            p = oee_poteri(b[1].get('dostupnost'), b[1].get('proizvoditelnost'), b[1].get('kachestvo'))
            if p:
                out.append(_kv_docx([('Плановое время', '100 %'), ('Минус остановки', procent(p['stupeni'][1])),
                                     ('Минус медленная работа', procent(p['stupeni'][2])), ('Минус брак — OEE', procent(p['oee']))]))
        elif k == 'polosy':
            d = b[1]
            if d.get('zag'):
                out.append(_abz(_runy(d['zag'], zhirnyy=True), posle=40, sohr_s_sled=True))
            out.append(_tablica_docx({'shapka': list(d.get('shapka') or ('', '')), 'stroki': [
                [str(s[0]), str(s[3]) if len(s) > 3 else chislo(s[1]) if isinstance(s[1], (int, float)) else str(s[1])]
                for s in d['stroki']]}))
        elif k == 'stolbcy':
            for g in b[1]['gruppy']:
                out.append(_abz(_runy(g['zag'], zhirnyy=True), posle=40, sohr_s_sled=True))
                out.append(_tablica_docx({'shapka': ['Поставщик', 'Сумма без НДС, ₽', 'Решение'], 'stroki': [
                    [s['imya'], chislo(s['summa'], 0) if isinstance(s.get('summa'), (int, float)) else '—',
                     s.get('verdikt', '')] for s in g['stolbcy']], 'chislovye': [1]}))
        elif k == 'resheniya':
            for r in b[1]:
                znak = METKA.get(r.get('vid'))
                out.append(_abz(_runy('%s**%s** %s' % (znak + ' ' if znak else '', r['zag'], r.get('tekst', ''))), posle=40))
                if r.get('sdelat'):
                    out.append(_abz(_runy('Сделать: ' + r['sdelat'], KEGL['tablica'], CVET['vtoroy']), posle=120))
        elif k == 'svezhest':
            out.append(_abz(_runy('; '.join(('%s %s' % (METKA[v], t)) if v in METKA else t for v, t in b[1]),
                                  KEGL['meta'], CVET['vtoroy']), posle=120))
        elif k in ('kolonki', 'dva'):
            out.append(bloki_docx(b[1], pismo))
            out.append(bloki_docx(b[2], pismo))
        elif k == 'razdel':
            out.append(_abz(_runy(b[1], KEGL['h3'], zhirnyy=True), sohr_s_sled=True, do=120))
            out.append(bloki_docx(b[2], pismo))
        elif k == 'html':
            pass
        elif k == 'razryv':
            out.append('<w:p><w:r><w:br w:type="page"/></w:r></w:p>')
        else:
            raise ValueError('неизвестный блок: %r' % (k,))
    return ''.join(out)


def _telo_docx(doc):
    out = []
    if doc.get('chernovik'):
        out.append(_abz(_runy(doc['chernovik'], KEGL['meta'], CVET['vtoroy'], True), posle=200))
    pismo = doc.get('tip') == 'pismo'
    if pismo and doc.get('blank'):
        b = doc['blank']
        out.append(_abz(_runy(b.get('org', ''), 13, zhirnyy=True), posle=20))
        if b.get('org_pod'):
            out.append(_abz(_runy(b['org_pod'], KEGL['meta'], CVET['vtoroy']), posle=0))
        out.append('<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="4" w:space="1" w:color="%s"/></w:pBdr>'
                   '<w:spacing w:after="240"/></w:pPr></w:p>' % _hex(CVET['liniya']))
        reg = [_abz(_runy('%s № %s' % (data_gost(b.get('data', '')), b.get('nomer', '')), 10), posle=0)]
        if b.get('na_nomer'):
            reg.append(_abz(_runy('На № %s' % b['na_nomer'], 10), posle=0))
        adr = ''.join(_abz(_runy(x), posle=0) for x in b.get('komu', [])) or _abz('')
        bez = '<w:tcBorders>%s</w:tcBorders>' % ''.join('<w:%s w:val="nil"/>' % s for s in ('top', 'left', 'bottom', 'right'))
        out.append('<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>'
                   '<w:gridCol w:w="%d"/><w:gridCol w:w="%d"/></w:tblGrid><w:tr><w:tc><w:tcPr><w:tcW w:w="%d" w:type="dxa"/>'
                   '%s</w:tcPr>%s</w:tc><w:tc><w:tcPr>%s</w:tcPr>%s</w:tc></w:tr></w:tbl>' % (
                       _twip(90), _twip(80), _twip(90), bez, ''.join(reg), bez, adr))
        out.append(_abz('', posle=200))
    if doc.get('vid'):
        out.append(_abz(_runy(doc['vid'], KEGL['meta'], CVET['tihiy']), posle=40))
    if doc.get('zagolovok'):
        out.append(_abz(_runy(doc['zagolovok'], KEGL['h1'] if not pismo else 13, zhirnyy=True), stil='Title', posle=120))
    if doc.get('sut'):
        out.append(_abz(_runy(doc['sut'], 11.5 if not pismo else None), posle=200))
    if doc.get('meta'):
        out.append(_abz(_runy(doc['meta'], KEGL['meta'], CVET['tihiy']), posle=200))
    out.append(bloki_docx(doc.get('bloki', []), pismo))
    if doc.get('podpis'):
        dolzh, fio = doc['podpis']
        out.append(_abz('', posle=360))
        out.append('<w:p><w:pPr><w:tabs><w:tab w:val="left" w:pos="%d"/><w:tab w:val="right" w:pos="%d"/></w:tabs></w:pPr>'
                   '%s<w:r><w:tab/><w:t xml:space="preserve">____________________</w:t><w:tab/></w:r>%s</w:p>' % (
                       _twip(75), _twip(170), _runy(dolzh or ''), _runy(fio or '')))
    if doc.get('shtamp'):
        out.append(_abz('', posle=120))
        out.append(_kv_docx(doc['shtamp'], shtamp=True))
    for x in doc.get('podval') or []:
        out.append(_abz(_runy(x, KEGL['meta'], CVET['tihiy']), posle=20))
    return ''.join(out)


NS = ('xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" '
      'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"')


def kolontitul(doc):
    return tipograf(doc.get('kolontitul') or (doc.get('blank') or {}).get('nomer') or doc.get('vid') or '')


def docx(doc):
    """Документ → байты .docx: A4 (или альбом), поля по ГОСТ, Arial, номер страницы со второй — вверху по центру.
    Полоса «Отправителю» и учебная строка в DOCX не идут."""
    p = POLYA_ALBOM_MM if doc.get('albom') else POLYA_MM
    kegl = KEGL['pismo'] if doc.get('tip') == 'pismo' else KEGL['otchet']
    w, h = (16838, 11906) if doc.get('albom') else (11906, 16838)
    sect = ('<w:sectPr><w:headerReference w:type="default" r:id="rIdH"/><w:footerReference w:type="default" r:id="rIdF"/>'
            '<w:footerReference w:type="first" r:id="rIdF1"/><w:pgSz w:w="%d" w:h="%d"%s/><w:pgMar w:top="%d" w:right="%d" '
            'w:bottom="%d" w:left="%d" w:header="567" w:footer="567" w:gutter="0"/><w:titlePg/></w:sectPr>' % (
                w, h, ' w:orient="landscape"' if doc.get('albom') else '', _twip(p['verh']), _twip(p['pravo']),
                _twip(p['niz']), _twip(p['levo'])))
    document = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document %s><w:body>%s%s</w:body></w:document>'
                % (NS, _telo_docx(doc), sect))
    rp = '<w:rPr><w:color w:val="%s"/><w:sz w:val="16"/></w:rPr>' % _hex(CVET['tihiy'])
    pole = ('<w:r>{0}<w:fldChar w:fldCharType="begin"/></w:r><w:r>{0}<w:instrText xml:space="preserve"> %s </w:instrText>'
            '</w:r><w:r>{0}<w:fldChar w:fldCharType="separate"/></w:r><w:r>{0}<w:t>1</w:t></w:r><w:r>{0}<w:fldChar '
            'w:fldCharType="end"/></w:r>').format(rp)
    header = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:hdr %s><w:p><w:pPr><w:jc w:val="center"/>'
              '<w:rPr><w:sz w:val="18"/></w:rPr></w:pPr>%s</w:p></w:hdr>' % (NS, pole % 'PAGE'))
    footer = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:ftr %s><w:p><w:pPr><w:tabs><w:tab w:val="right" '
              'w:pos="%d"/></w:tabs></w:pPr>%s<w:r><w:rPr><w:color w:val="%s"/><w:sz w:val="16"/></w:rPr><w:tab/>'
              '<w:t xml:space="preserve">лист </w:t></w:r>%s<w:r><w:rPr><w:color w:val="%s"/><w:sz w:val="16"/></w:rPr>'
              '<w:t xml:space="preserve"> из </w:t></w:r>%s</w:p></w:ftr>' % (
                  NS, _twip(170), _runy(kolontitul(doc), KEGL['meta'], CVET['tihiy']), _hex(CVET['tihiy']), pole % 'PAGE',
                  _hex(CVET['tihiy']), pole % 'NUMPAGES'))
    styles = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:styles %s><w:docDefaults><w:rPrDefault><w:rPr>'
              '<w:rFonts w:ascii="{f}" w:hAnsi="{f}" w:cs="{f}" w:eastAsia="{f}"/><w:color w:val="%s"/><w:sz w:val="%s"/>'
              '<w:szCs w:val="%s"/><w:lang w:val="ru-RU"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr>'
              '<w:spacing w:after="0" w:line="%d" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>'
              '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>'
              '<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/>'
              '<w:qFormat/><w:pPr><w:keepNext/></w:pPr><w:rPr><w:b/><w:sz w:val="%s"/></w:rPr></w:style>'
              '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/>'
              '<w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="280" w:after="80"/><w:outlineLvl w:val="0"/></w:pPr>'
              '<w:rPr><w:b/><w:sz w:val="%s"/></w:rPr></w:style>'
              '<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/>'
              '<w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="200" w:after="60"/><w:outlineLvl w:val="1"/></w:pPr>'
              '<w:rPr><w:b/><w:sz w:val="%s"/></w:rPr></w:style>'
              '</w:styles>' % (NS, _hex(CVET['chernila']), _kegl(kegl), _kegl(kegl), 300 if kegl >= 12 else 288,
                               _kegl(KEGL['h1']), _kegl(KEGL['h2']), _kegl(KEGL['h3']))).replace('{f}', SHRIFT_DOCX)
    settings = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:settings %s><w:defaultTabStop w:val="709"/>'
                '<w:characterSpacingControl w:val="doNotCompress"/></w:settings>' % NS)
    tipy = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/'
            '2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            '<Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType='
            '"application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName='
            '"/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'
            '<Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.'
            'wordprocessingml.settings+xml"/><Override PartName="/word/header1.xml" ContentType="application/vnd.'
            'openxmlformats-officedocument.wordprocessingml.header+xml"/><Override PartName="/word/footer1.xml" ContentType='
            '"application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/><Override PartName="/word/footer2.xml" '
            'ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/><Override PartName='
            '"/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>')
    rels = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/'
            'package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/'
            'relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.'
            'openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>'
            '</Relationships>')
    drels = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/'
             'package/2006/relationships"><Relationship Id="rIdS" Type="http://schemas.openxmlformats.org/officeDocument/2006/'
             'relationships/styles" Target="styles.xml"/><Relationship Id="rIdT" Type="http://schemas.openxmlformats.org/'
             'officeDocument/2006/relationships/settings" Target="settings.xml"/><Relationship Id="rIdH" Type="http://'
             'schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/><Relationship '
             'Id="rIdF" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target='
             '"footer1.xml"/><Relationship Id="rIdF1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/'
             'footer" Target="footer2.xml"/></Relationships>')
    core = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.'
            'openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" '
            'xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>%s'
            '</dc:title><dc:language>ru-RU</dc:language></cp:coreProperties>' % _x(tipograf(doc.get('zagolovok') or '')))
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w', zipfile.ZIP_DEFLATED) as z:
        for imya, t in (('[Content_Types].xml', tipy), ('_rels/.rels', rels), ('word/_rels/document.xml.rels', drels),
                        ('word/document.xml', document), ('word/styles.xml', styles), ('word/settings.xml', settings),
                        ('word/header1.xml', header), ('word/footer1.xml', footer), ('word/footer2.xml', footer),
                        ('docProps/core.xml', core)):
            z.writestr(zipfile.ZipInfo(imya, (2026, 1, 1, 0, 0, 0)), t.encode('utf-8'))
    return buf.getvalue()


# ---------- PDF и снимок страницы — печатью установленного браузера ----------

BRAUZERY = [
    r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe', r'C:\Program Files\Microsoft\Edge\Application\msedge.exe',
    r'C:\Program Files\Google\Chrome\Application\chrome.exe', r'C:\Program Files (x86)\Google\Chrome\Application\chrome.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
]
NET_BRAUZERA = 'нет браузера Edge или Chrome'


def brauzery():
    """Все установленные браузеры для печати — по порядку BRAUZERY, затем найденные по имени; без повторов."""
    if os.environ.get('GM_BEZ_BRAUZERA'):
        return []
    naydeno = [p for p in BRAUZERY if os.path.isfile(p)]
    naydeno += [shutil.which(imya) for imya in ('msedge', 'google-chrome', 'chromium', 'chromium-browser', 'chrome')]
    vse, bylo = [], set()
    for p in naydeno:
        k = p and os.path.normcase(os.path.realpath(p))
        if k and k not in bylo:
            bylo.add(k)
            vse.append(p)
    return vse


def brauzer():
    """Первый из установленных браузеров или None. Печать пробует все по очереди — brauzery()."""
    b = brauzery()
    return b[0] if b else None


def imya_brauzera(put):
    """Имя браузера для человека — по имени его программы."""
    n = os.path.basename(put).lower()
    for klyuch, imya in (('edge', 'Edge'), ('chromium', 'Chromium'), ('chrome', 'Chrome')):
        if klyuch in n:
            return imya
    return 'браузер'


def _uri(put):
    """Адрес файла для браузера: путь кодируется — «#», «%», «?» в имени папки иначе обрезают адрес, и браузер
    печатает чужую страницу (проверка Fable 07.12)."""
    return 'file:///' + urllib.parse.quote(os.path.abspath(put).replace(os.sep, '/').lstrip('/'), safe='/:')


ZHDAT_BRAUZER = 120  # секунд на одну печать; дольше — браузер снимается вместе с дочерними процессами


def _tselyy(put):
    """Файл записан до конца: PDF кончается меткой %%EOF, PNG — блоком IEND. Код выхода браузера не в счёт: Edge
    выходит с 0 и без файла (10.12), а упавший посреди записи оставляет обрывок любой длины (проверка Кими 6.6)."""
    try:
        razmer = os.path.getsize(put)
        if razmer < 1000:
            return False
        with open(put, 'rb') as f:
            f.seek(max(0, razmer - 1024))
            hvost = f.read()
    except OSError:
        return False
    rasshirenie = os.path.splitext(put)[1].lower()
    if rasshirenie == '.pdf':
        return b'%%EOF' in hvost
    if rasshirenie == '.png':
        return hvost.endswith(b'IEND\xaeB`\x82')
    return True


def _snyat_derevo(p):
    """Снять зависший браузер вместе с дочерними процессами: снятый один главный оставляет их жить (проверка Кими 6.6)."""
    try:
        if os.name == 'nt':
            subprocess.run(['taskkill', '/T', '/F', '/PID', str(p.pid)], stdin=subprocess.DEVNULL,
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=30)
        else:
            os.killpg(p.pid, signal.SIGKILL)
    except (OSError, subprocess.SubprocessError):
        pass
    try:
        p.kill()
    except OSError:
        pass
    p.wait()


def _zapusk(argi, rezultat, chto):
    """Печать браузером: пробует установленные по очереди, пока один не запишет файл целиком. '' — готово, иначе
    причина словами — без текста ошибки на английском и без служебных папок. 10.12: Edge в фоне вышел с кодом 0 и
    файла не записал, а Chrome на той же машине печатал — поэтому один неудачный браузер не значит «PDF не будет».
    Вывод браузера не нужен и не читается: дочерний процесс, который держит его открытым, не задержит ответ."""
    spisok = brauzery()
    if not spisok:
        return NET_BRAUZERA
    neudachi = []
    for b in spisok:
        _ubrat_staryy(rezultat)              # обрывок от прежнего браузера не должен сойти за готовый файл
        profil = tempfile.mkdtemp(prefix='oformlenie-')
        try:
            p = subprocess.Popen([b, '--headless=new', '--disable-gpu', '--no-first-run', '--user-data-dir=' + profil] +
                                 argi, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                 start_new_session=os.name != 'nt')
            try:
                p.wait(timeout=ZHDAT_BRAUZER)
            except subprocess.TimeoutExpired:
                _snyat_derevo(p)
                raise
            if _tselyy(rezultat):
                return ''
            neudachi.append('%s закрылся, не записав файл' % imya_brauzera(b))
        except subprocess.TimeoutExpired:
            neudachi.append('%s не ответил за 2 минуты' % imya_brauzera(b))
        except OSError:
            neudachi.append('%s не запустился' % imya_brauzera(b))
        finally:
            shutil.rmtree(profil, ignore_errors=True)
    _ubrat_staryy(rezultat)                  # битый обрывок в «Документах» хуже, чем честное «нет»
    return '%s не %s %s: %s' % ('ни один браузер' if len(spisok) > 1 else 'браузер',
                                'напечатал' if chto == 'PDF' else 'сделал', chto, '; '.join(neudachi))


def _ubrat_staryy(put):
    """Прежний файл убрать перед печатью: '' — убран или его не было, иначе причина словами."""
    try:
        if os.path.exists(put):
            os.remove(put)
        return ''
    except OSError:
        return 'прежний файл «%s» открыт в другой программе — закройте его и повторите' % os.path.basename(put)


PODSKAZKA_PDF = '. HTML готов — откройте его в браузере и сохраните в PDF через «Печать»'


def pdf(put_html, put_pdf, podskazka=PODSKAZKA_PDF):
    """PDF печатью браузера: '' — готово, иначе причина словами. Колонтитулы — из @page документа. podskazka —
    что делать человеку, когда браузеры есть, но ни один не напечатал (у «Линии» — своя кнопка печати на листе)."""
    zanyat = _ubrat_staryy(put_pdf)
    if zanyat:
        return zanyat
    beda = _zapusk(['--no-pdf-header-footer', '--print-to-pdf=' + os.path.abspath(put_pdf), _uri(put_html)], put_pdf,
                   'PDF')
    if beda and beda != NET_BRAUZERA:
        beda += podskazka
    return beda


def snimok(put_html, put_png, shirina=1280, vysota=2000):
    """Снимок страницы в PNG (для проверки глазами): '' — готово, иначе причина."""
    zanyat = _ubrat_staryy(put_png)
    if zanyat:
        return zanyat
    return _zapusk(['--hide-scrollbars', '--window-size=%d,%d' % (shirina, vysota), '--screenshot=' + os.path.abspath(put_png),
                    _uri(put_html)], put_png, 'снимок')


def papka_dokumentov(koren, vid):
    """Видимая папка выпущенных документов: <рабочая папка>/Документы/<вид> (вид — «КП», «Качество», …)."""
    return os.path.join(koren, PAPKA_DOKUMENTOV, vid)


def imya_fayla(s):
    """Номер документа → имя файла: без знаков, которые не любят Windows и macOS."""
    return re.sub(r'[\\/:*?"<>|\s]+', '-', tipograf(str(s))).strip('-.') or 'документ'


def vypustit(doc, papka, imya, formaty=('html', 'pdf')):
    """Пишет документ в папку: html всегда (из него печатается PDF), pdf и docx — по списку.
    Возвращает ([(формат, путь)], [(формат, причина)]) — то, что не вышло, с причиной словами."""
    os.makedirs(papka, exist_ok=True)
    gotovo, net = [], []
    ph = os.path.join(papka, imya + '.html')
    beda = _zapisat(ph, html(doc).encode('utf-8'))
    if beda:                       # без HTML нет и PDF: причина — каждому формату
        return [], [(f, beda) for f in ('html',) + tuple(x for x in formaty if x != 'html')]
    gotovo.append(('html', ph))
    if 'pdf' in formaty:
        pp = os.path.join(papka, imya + '.pdf')
        beda = pdf(ph, pp)
        (net if beda else gotovo).append(('pdf', beda or pp))
    if 'docx' in formaty:
        pd = os.path.join(papka, imya + '.docx')
        beda = _zapisat(pd, docx(doc))
        (net if beda else gotovo).append(('docx', beda or pd))
    return gotovo, net


def _zapisat(put, bayty):
    """Файл документа целиком: '' — записан, иначе причина словами. Прежний файл открыт в Word или просмотрщике —
    «закройте его и повторите», а не сбой с «перешлите разработчику» (проверка Fable 07.12)."""
    try:
        with open(put, 'wb') as f:
            f.write(bayty)
        return ''
    except OSError:
        return 'файл «%s» открыт в другой программе или недоступен для записи — закройте его и повторите' % (
            os.path.basename(put))


def itog_vypuska(gotovo, net):
    """Строка человеку: какие форматы вышли и почему какого нет — без путей."""
    s = ', '.join(f.upper() for f, _ in gotovo)
    if net:
        s += '; ' + '; '.join('%s не собран: %s' % (f.upper(), p) for f, p in net)
    return s
