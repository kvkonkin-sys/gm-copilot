# -*- coding: utf-8 -*-
"""Печать «Линии»: проверенные карточки → инструкция HTML (все языки и по странице на язык) и PDF через браузер.

Рисует сама, без внешних файлов и сети: схема узлов из schema.md с подписями по словарю на каждом языке, знаки
безопасности по меткам пунктов ([!] осторожно, [x] запрещено, [o] обязательно), шаги крупными номерами, величины
выделены, неисправности — карточками. Фото из папки foto/ встраиваются. PDF — печатью установленного браузера
(Edge, Chrome, Chromium); браузера нет — остаётся HTML с кнопкой печати.
"""
import base64
import datetime
import glob
import html
import math
import os
import re
import shutil
import subprocess
import tempfile

import velichiny

RAZDEL_ZNAK = {
    'liniya': '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>',
    'pusk': '<circle cx="12" cy="12" r="9"/><path d="M10 8.5l6 3.5-6 3.5z" fill="currentColor"/>',
    'ostanovka': '<circle cx="12" cy="12" r="9"/><rect x="8.5" y="8.5" width="7" height="7" fill="currentColor"/>',
    'neispravnosti': '<path d="M14.5 5.5a4 4 0 0 0-5 5L4 16l4 4 5.5-5.5a4 4 0 0 0 5-5l-2.5 2.5-2.5-.5-.5-2.5z"/>',
    'bezopasnost': '<path d="M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
    'uhod': '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V2.5h6V4M8.5 10l1.5 1.5L13 8.5M8.5 16l1.5 '
            '1.5L13 14.5M15 10h1M15 16h1"/>',
}
ZNAK = {
    '!': ('ost', '<path d="M12 2.5L22.5 21h-21z" fill="#FFD100" stroke="#111" stroke-width="1.6" '
                 'stroke-linejoin="round"/><path d="M12 9v6" stroke="#111" stroke-width="2.4" stroke-linecap="round"/>'
                 '<circle cx="12" cy="18.3" r="1.3" fill="#111"/>'),
    'x': ('zap', '<circle cx="12" cy="12" r="9.5" fill="#fff" stroke="#C8102E" stroke-width="3"/>'
                 '<path d="M5.5 5.5l13 13" stroke="#C8102E" stroke-width="3"/>'),
    'o': ('obz', '<circle cx="12" cy="12" r="10.5" fill="#005EB8"/><path d="M12 6.5v7" stroke="#fff" stroke-width="2.6" '
                 'stroke-linecap="round"/><circle cx="12" cy="17.2" r="1.5" fill="#fff"/>'),
}
# Пометка черновика — на языке листа и по-русски: оператор читает свой язык, мастер — русский
CHERNOVIK = {
    'ru': 'Черновик перевода — не проверен носителем языка. Операторам не выдавать.',
    'zh': '翻译草稿——未经母语人士核对。请勿发给操作员。',
    'uz': "Tarjima qoralamasi — ona tili egasi tekshirmagan. Operatorlarga bermang.",
    'tg': 'Тарҷумаи хомакӣ — забондони модарзод санҷида нашудааст. Ба операторон надиҳед.',
    'ky': 'Котормонун долбоору — эне тилинде сүйлөгөн адам текшере элек. Операторлорго бербеңиз.',
    'kk': 'Аударманың жобасы — ана тілінде сөйлейтін адам тексерген жоқ. Операторларға бермеңіз.',
    'en': 'Draft translation — not checked by a native speaker. Do not issue to operators.',
}
# самоназвание языка — в шапке листа и на переключателе: оператор видит свой язык по-своему
SAMONAZVANIE = {'ru': 'Русский', 'zh': '中文', 'uz': "O'zbekcha", 'tg': 'Тоҷикӣ', 'ky': 'Кыргызча', 'en': 'English',
                'kk': 'Қазақша'}
def _zvezda(cx, cy, r, cvet, povorot=0):
    """Пятиконечная звезда — для флагов."""
    t = []
    for i in range(10):
        a = math.radians(povorot - 90 + i * 36)
        rr = r if i % 2 == 0 else r * 0.38
        t.append('%.2f,%.2f' % (cx + rr * math.cos(a), cy + rr * math.sin(a)))
    return '<polygon points="%s" fill="%s"/>' % (' '.join(t), cvet)


def _flag_uz():
    zv = ''.join(_zvezda(x, y, 0.75, '#fff') for x, y in ((9.5, 2.6), (11.6, 2.6), (13.7, 2.6), (11.6, 4.6), (13.7, 4.6)))
    return ('<rect width="30" height="20" fill="#fff"/><rect width="30" height="6.4" fill="#0099B5"/>'
            '<rect y="13.6" width="30" height="6.4" fill="#1EB53A"/><rect y="6.4" width="30" height=".5" fill="#CE1126"/>'
            '<rect y="13.1" width="30" height=".5" fill="#CE1126"/><circle cx="5" cy="3.4" r="2.3" fill="#fff"/>'
            '<circle cx="5.9" cy="3.4" r="2" fill="#0099B5"/>' + zv)


def _flag_tg():
    zv = ''.join(_zvezda(15 + 4.2 * math.cos(math.radians(a)), 9.4 - 3.4 * math.sin(math.radians(a)), .55, '#F8C300')
                 for a in (165, 135, 112, 90, 68, 45, 15))
    return ('<rect width="30" height="20" fill="#fff"/><rect width="30" height="5.7" fill="#CC0000"/>'
            '<rect y="14.3" width="30" height="5.7" fill="#006600"/>'
            '<path d="M13.4 11.4h3.2l.5-1.8-1 .6-.8-1.2-.8 1.2-1-.6z" fill="#F8C300"/>' + zv)


def _flag_ky():
    luchi = ''.join('<path d="M15 10L%.2f %.2f" stroke="#FFEF00" stroke-width=".7"/>'
                    % (15 + 6.3 * math.cos(math.radians(a)), 10 + 6.3 * math.sin(math.radians(a))) for a in range(0, 360, 9))
    return ('<rect width="30" height="20" fill="#E8112D"/>' + luchi + '<circle cx="15" cy="10" r="3.9" fill="#FFEF00"/>'
            '<circle cx="15" cy="10" r="3" fill="#E8112D"/><path d="M12.2 9.2q2.8-1.6 5.6 0M12.2 10.8q2.8 1.6 5.6 0'
            'M13.6 7.4v5.2M16.4 7.4v5.2" stroke="#FFEF00" stroke-width=".5" fill="none"/>')


# Флаги — упрощённые, рисуются кодом: эмодзи-флаги Windows не показывает (выходят буквы «UZ»)
FLAGI = {
    'ru': lambda: ('<rect width="30" height="20" fill="#fff"/><rect y="6.67" width="30" height="6.67" fill="#0039A6"/>'
                   '<rect y="13.33" width="30" height="6.67" fill="#D52B1E"/>'),
    'zh': lambda: ('<rect width="30" height="20" fill="#EE1C25"/>' + _zvezda(5, 5, 3, '#FFFF00') +
                   ''.join(_zvezda(x, y, 1, '#FFFF00', p) for x, y, p in ((10, 2, 23), (12, 4, 45), (12, 7, 70), (10, 9, 20)))),
    'uz': _flag_uz,
    'tg': _flag_tg,
    'ky': _flag_ky,
    'kk': lambda: ('<rect width="30" height="20" fill="#00AFCA"/><circle cx="15" cy="9" r="3.2" fill="#FEC50C"/>'),
}


def flag(y, klass='flag'):
    risunok = FLAGI.get(y)
    if not risunok:
        return ''
    return ('<svg class="%s" viewBox="0 0 30 20" width="30" height="20" aria-hidden="true"><g>%s</g>'
            '<rect width="30" height="20" fill="none" stroke="rgba(0,0,0,.25)" stroke-width=".6"/></svg>' % (klass, risunok()))


SHRIFTY = ('"Segoe UI", "Inter", system-ui, -apple-system, "Helvetica Neue", Arial, "PingFang SC", '
           '"Microsoft YaHei", "Noto Sans CJK SC", "Noto Sans", sans-serif')


def _e(s):
    return html.escape(s, quote=True)


def _stroka(s):
    """Строка карточки → HTML: экранирование, **жирное**, величины выделены — те же, что сверяет проверка,
    целиком со знаком и единицей и без разрыва слова («2 лопасти» не выделяется как «2 л»)."""
    s, out, poz = s.strip(), [], 0
    for nach, kon, _, _, _ in velichiny.najti(s):
        out.append(_e(s[poz:nach]))
        out.append('<span class="v">%s</span>' % _e(s[nach:kon]))
        poz = kon
    out.append(_e(s[poz:]))
    return re.sub(r'\*\*(.+?)\*\*', r'<strong>\1</strong>', ''.join(out))


def _svg(telo, klass='', razmer=24):
    return ('<svg class="%s" viewBox="0 0 24 24" width="%d" height="%d" aria-hidden="true">%s</svg>'
            % (klass, razmer, razmer, telo))


# ---------- карточка → части ----------

def razobrat(tekst, razdely):
    """Карточка → заголовок, строка носителя и разделы {код: (заголовок, [строки тела])}."""
    tekst = tekst.lstrip('﻿')
    zag = (re.search(r'(?m)^#\s+(.+)$', tekst) or re.match(r'(.*)', '')).group(1).strip()
    m = re.search(r'(?im)^Проверил носитель языка:[ \t]*(.*)$', tekst)
    nositel = m.group(1).strip() if m else ''
    kuski = re.split(r'<!--\s*razdel:\s*([a-z]+)\s*-->', tekst)
    chasti = {}
    for i in range(1, len(kuski) - 1, 2):
        telo = re.sub(r'<!--.*?-->', '', kuski[i + 1], flags=re.S).strip('\n').split('\n')
        h = next((s[3:].strip() for s in telo if s.startswith('## ')), dict(razdely).get(kuski[i], kuski[i]))
        chasti[kuski[i]] = (h, [s for s in telo if not s.startswith('## ')])
    return zag, nositel, chasti


def _telo(kod, stroki):
    out, abzac, tabl = [], [], []

    def sbros():
        if abzac:
            out.append('<p>%s</p>' % _stroka(' '.join(abzac)))
            del abzac[:]

    for s in stroki + ['']:
        st = s.strip()
        if st.startswith('|'):
            sbros()
            if not re.match(r'^\|\s*-', st):
                tabl.append([k.strip() for k in st.strip('|').split('|')])
            continue
        if tabl:
            out.append(_tablica(tabl))
            tabl = []
        m = re.match(r'^(\d+)[.)]\s+(.+)$', st)
        p = re.match(r'^[-*]\s+(?:\[([!xo])\]\s*)?(.+)$', st)
        if m:
            sbros()
            out.append('<li class="shag"><span class="n">%s</span><span class="t">%s</span></li>' % (m.group(1), _stroka(m.group(2))))
        elif p:
            sbros()
            klass, risunok = ZNAK.get(p.group(1) or '', ('obych', '<circle cx="12" cy="12" r="4" fill="#9aa0a6"/>'))
            out.append('<li class="punkt %s">%s<span class="t">%s</span></li>' % (klass, _svg(risunok, 'znak', 30), _stroka(p.group(2))))
        elif st:
            abzac.append(st)
        else:
            sbros()
    html_ = '\n'.join(out)
    html_ = re.sub(r'((?:<li class="shag">.*?</li>\n?)+)', r'<ol class="shagi">\1</ol>', html_, flags=re.S)
    return re.sub(r'((?:<li class="punkt.*?</li>\n?)+)', r'<ul class="punkty">\1</ul>', html_, flags=re.S)


def _tablica(stroki):
    shapka, telo = stroki[0], stroki[1:]
    if len(shapka) == 4:  # неисправности: что видно → почему → что сделать → кого звать
        kartochki = []
        for r in telo:
            r = (r + [''] * 4)[:4]
            kartochki.append(
                '<div class="neispr"><div class="vidno">%s</div><div class="pochemu"><span class="m">%s</span> %s</div>'
                '<div class="sdelat"><span class="m">%s</span> %s</div><div class="kto">%s</div></div>'
                % (_stroka(r[0]), _e(shapka[1]), _stroka(r[1]), _e(shapka[2]), _stroka(r[2]), _stroka(r[3])))
        return '<div class="neispr-spisok">%s</div>' % ''.join(kartochki)
    ryad = lambda r, t: '<tr>%s</tr>' % ''.join('<%s>%s</%s>' % (t, _stroka(k), t) for k in r)  # noqa: E731
    return '<table><thead>%s</thead><tbody>%s</tbody></table>' % (ryad(shapka, 'th'), ''.join(ryad(r, 'td') for r in telo))


# ---------- схема ----------

def uzly_shemy(papka):
    p = os.path.join(papka, 'schema.md')
    if not os.path.isfile(p):
        return []
    with open(p, encoding='utf-8-sig') as f:
        return [m.group(1).strip() for m in re.finditer(r'(?m)^\s*[-*\d.)]+\s+(.+)$', f.read())]


def _perenos(tekst, shirina):
    slova, stroki, tek = tekst.split(), [], ''
    if len(slova) <= 1 and len(tekst) > shirina:  # без пробелов (китайский) — по знакам
        return [tekst[i:i + shirina] for i in range(0, len(tekst), shirina)]
    for s in slova:
        if tek and len(tek) + 1 + len(s) > shirina:
            stroki.append(tek)
            tek = s
        else:
            tek = (tek + ' ' + s).strip()
    return stroki + [tek]


def _shirina(podpis):
    return 8 if re.search(r'[\u3000-\u9fff]', podpis) else 15


def podpis_vlezaet(podpis):
    """Подпись узла схемы — не больше трёх строк и без слова длиннее строки: проверка не пускает обрезанную."""
    linii = _perenos(podpis, _shirina(podpis))
    return len(linii) <= 3 and all(len(l) <= _shirina(podpis) + 3 for l in linii)


def shema(podpisi):
    """Узлы по порядку → SVG: прямоугольники со стрелками, по четыре в ряд, ряд змейкой."""
    if not podpisi:
        return ''
    W, H, G, V, V_RYAD = 168, 76, 44, 4, 112
    ryady = [podpisi[i:i + V] for i in range(0, len(podpisi), V)]
    shir = min(len(podpisi), V) * W + (min(len(podpisi), V) - 1) * G + 8
    vys = len(ryady) * V_RYAD
    el, nomer = [], 0
    for ri, ryad in enumerate(ryady):
        for ci, podpis in enumerate(ryad):
            col = ci if ri % 2 == 0 else (len(ryad) - 1 - ci) + (V - len(ryad))
            x, y = 4 + col * (W + G), 8 + ri * V_RYAD
            nomer += 1
            linii = _perenos(podpis, _shirina(podpis))
            if len(linii) > 3:  # проверка такого не пускает; если всё же — видно, что обрезано
                linii = linii[:2] + [linii[2][:-1] + '…']
            y0 = y + H / 2 - (len(linii) - 1) * 9 + 5
            tspans = ''.join('<tspan x="%g" y="%g">%s</tspan>' % (x + W / 2, y0 + k * 18, _e(l)) for k, l in enumerate(linii))
            el.append('<g><rect x="%g" y="%g" width="%d" height="%d" rx="10" class="uzel"/>'
                      '<circle cx="%g" cy="%g" r="11" class="nomer"/><text x="%g" y="%g" class="nomer-t">%d</text>'
                      '<text class="podpis" text-anchor="middle">%s</text></g>'
                      % (x, y, W, H, x + 14, y + 14, x + 14, y + 18, nomer, tspans))
            posledniy_v_ryadu = ci == len(ryad) - 1
            if not posledniy_v_ryadu:
                if ri % 2 == 0:
                    x1, x2 = x + W + 4, x + W + G - 6
                else:
                    x1, x2 = x - 4, x - G + 6
                el.append('<path d="M%g %gH%g" class="strelka" marker-end="url(#s)"/>' % (x1, y + H / 2, x2))
            elif ri < len(ryady) - 1:
                el.append('<path d="M%g %gV%g" class="strelka" marker-end="url(#s)"/>' % (x + W / 2, y + H + 4, y + V_RYAD - 6))
    return ('<svg class="shema" viewBox="0 0 %d %d" role="img"><defs><marker id="s" viewBox="0 0 10 10" refX="8" refY="5" '
            'markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" fill="#111"/></marker></defs>%s</svg>'
            % (shir, vys, ''.join(el)))


# ---------- страница ----------

CSS = '''
:root{--tush:#111418;--bumaga:#fbfaf7;--seryy:#5f6670;--liniya:#d9d6cf;--zh:#FFD100;--kr:#C8102E;--umb:#4e3420;--sin:#005EB8;--zel:#1f7a4d}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;background:#ecebe6;color:var(--tush);font:17px/1.5 SHRIFTY;font-feature-settings:"tnum" 1}
.yazyki{position:sticky;top:0;z-index:5;display:flex;gap:6px;flex-wrap:wrap;padding:10px 16px;background:var(--tush)}
.yazyki label{color:#cfd3d8;padding:6px 14px;border-radius:999px;cursor:pointer;font-weight:600;font-size:15px}
.yazyki input{display:none}
.list{display:none;max-width:860px;margin:18px auto;background:var(--bumaga);box-shadow:0 1px 0 var(--liniya),0 10px 30px rgba(0,0,0,.08)}
.shapka{display:flex;align-items:stretch;border-bottom:3px solid var(--tush)}
.shapka .polosa{width:22px;background:repeating-linear-gradient(-45deg,var(--zh) 0 10px,var(--tush) 10px 20px)}
.shapka .zag{padding:22px 26px 18px}
.shapka h1{margin:0;font-size:30px;line-height:1.15;letter-spacing:-.01em;text-wrap:balance}
.shapka .yaz{display:flex;align-items:center;gap:8px;margin-top:8px;color:var(--seryy);font-size:14px;letter-spacing:.06em;text-transform:uppercase}.shapka .flag{border-radius:2px}
section{padding:22px 26px 8px;border-bottom:1px solid var(--liniya)}
section h2{display:flex;align-items:center;gap:10px;margin:0 0 14px;font-size:21px;break-after:avoid}
section h2 svg{flex:none;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
p{margin:0 0 12px;text-wrap:pretty}
.v{font-weight:700;white-space:nowrap;background:linear-gradient(transparent 60%,rgba(255,209,0,.55) 60%);padding:0 2px}
ol.shagi{list-style:none;margin:0 0 12px;padding:0;display:grid;gap:10px}
.shag{display:grid;grid-template-columns:44px 1fr;gap:14px;align-items:start;padding:12px 14px;border:1px solid var(--liniya);border-radius:10px;background:#fff;break-inside:avoid}
.shag .n{display:grid;place-items:center;width:44px;height:44px;border-radius:50%;background:var(--tush);color:#fff;font-weight:800;font-size:20px}
.shag .t{padding-top:9px}
ul.punkty{list-style:none;margin:0 0 12px;padding:0;display:grid;gap:8px}
.punkt{display:grid;grid-template-columns:34px 1fr;gap:12px;align-items:center;padding:10px 14px;border-radius:10px;background:#fff;border:1px solid var(--liniya);break-inside:avoid}
.punkt.ost{border-left:6px solid var(--zh)}.punkt.zap{border-left:6px solid var(--kr)}.punkt.obz{border-left:6px solid var(--sin)}
.neispr-spisok{display:grid;gap:10px;margin-bottom:12px}
.neispr{display:grid;grid-template-columns:1fr auto;gap:4px 14px;padding:12px 14px;border:1px solid var(--liniya);border-left:6px solid var(--umb);border-radius:10px;background:#fff;break-inside:avoid}
.neispr .vidno{font-weight:700;font-size:18px}.neispr .kto{grid-row:1;grid-column:2;align-self:start;font-size:14px;font-weight:600;padding:3px 10px;border-radius:999px;background:#eef1f4;white-space:nowrap}
.neispr .pochemu{color:var(--seryy)}.neispr .sdelat{grid-column:1/-1}.neispr .m{font-size:12px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:var(--seryy);margin-right:4px}
.shema{display:block;width:100%;height:auto;margin:6px 0 16px}
.shema .uzel{fill:#fff;stroke:var(--tush);stroke-width:2}.shema .nomer{fill:var(--zh);stroke:var(--tush);stroke-width:1.5}
.shema .nomer-t{font:700 12px SHRIFTY;text-anchor:middle}.shema .podpis{font:600 14px SHRIFTY;fill:var(--tush)}
.shema .strelka{stroke:var(--tush);stroke-width:2;fill:none}
.foto{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:10px;margin:0 0 14px}
.foto img{width:100%;border-radius:8px;border:1px solid var(--liniya)}
table{border-collapse:collapse;width:100%;margin-bottom:12px;font-size:15px}th,td{border:1px solid var(--liniya);padding:6px 8px;text-align:left}
.podval{padding:14px 26px 18px;color:var(--seryy);font-size:13px;display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap}
.chernovik{color:#8a5a00;font-weight:700}
.plashka{margin:0;padding:12px 26px;background:repeating-linear-gradient(-45deg,#fff3c4 0 14px,#ffe9a0 14px 28px);border-bottom:2px solid #8a5a00;color:#5a3a00;font-weight:800;font-size:17px;line-height:1.35}
.plashka div+div{font-weight:600;font-size:14px;margin-top:2px}
.vodyanoy{display:none}
.pechat{position:fixed;right:18px;bottom:18px;padding:10px 18px;border:0;border-radius:999px;background:var(--tush);color:#fff;font:600 15px SHRIFTY;cursor:pointer}
@media (max-width:640px){body{font-size:16px}.shapka h1{font-size:24px}section{padding:18px 16px 6px}}
@media print{.vodyanoy{display:block;position:fixed;top:45%;left:0;right:0;text-align:center;transform:rotate(-30deg);font:800 60px SHRIFTY;color:rgba(138,90,0,.13);pointer-events:none;z-index:9}
.plashka{-webkit-print-color-adjust:exact;print-color-adjust:exact}
@page{size:A4;margin:12mm}body{background:#fff}.yazyki,.pechat{display:none}.list{box-shadow:none;margin:0;max-width:none;background:#fff}.shema{break-inside:avoid}
section{padding:12px 0 4px}.shapka .zag{padding:6px 14px 10px}.podval{padding:10px 0}}
'''.replace('SHRIFTY', SHRIFTY)


def list_yazyka(y, imya_yaz, zag, nositel, chasti, razdely, svg_shemy, foto, podpisan=False):
    sek = []
    for kod, _ in razdely:
        if kod not in chasti:
            continue
        h, stroki = chasti[kod]
        dop = (svg_shemy + foto) if kod == 'liniya' else ''
        sek.append('<section class="r-%s"><h2>%s%s</h2>%s%s</section>' % (kod, _svg(RAZDEL_ZNAK[kod], razmer=26), _e(h), _telo(kod, stroki), dop))
    chernovik = y != 'ru' and not podpisan
    if y == 'ru':
        status = 'Основа перевода'
    elif podpisan:
        status = 'Проверил носитель языка: %s' % _e(nositel)
    else:
        status = '<span class="chernovik">%s</span>' % _e(CHERNOVIK['ru'])
    plashka = ''
    if chernovik:
        svoy = CHERNOVIK.get(y, CHERNOVIK['en'])
        plashka = '<div class="plashka"><div>%s</div><div>%s</div></div><div class="vodyanoy">%s</div>' % (
            _e(svoy), _e(CHERNOVIK['ru']), _e(re.split('——|—', svoy)[0].strip()))
    return ('<article class="list" lang="%s"><header class="shapka"><div class="polosa"></div><div class="zag"><h1>%s</h1>'
            '<div class="yaz">%s%s</div></div></header>%s%s<footer class="podval"><span>%s</span><span>Числа с единицами '
            'сверены программой с фактами и между языками; смысл перевода — за носителем языка · %s</span></footer></article>'
            % (y, _e(zag), flag(y), _e(imya_yaz), plashka, ''.join(sek), status,
               datetime.date.today().strftime('%d.%m.%Y')))


def stranica(zagolovok, listy, s_vyborom):
    if s_vyborom:
        knopki = ''.join('<input type="radio" name="y" id="y-%s"%s><label for="y-%s" title="%s">%s</label>'
                         % (y, ' checked' if i == 0 else '', y, _e(im), flag(y, 'flag knopka') or _e(im))
                         for i, (y, im, _) in enumerate(listy))
        pravila = ''.join('#y-%s:checked~.lst-%s{display:block}#y-%s:checked+label{border-color:#111;box-shadow:0 0 0 3px #FFD100}' % (y, y, y)
                          for y, _, _ in listy)
        # выбор языка: радиокнопки — соседи листов, поэтому всё в одном контейнере, без скриптов
        listy_html = ''.join(l.replace('<article class="list"', '<article class="list lst-%s"' % y, 1) for y, _, l in listy)
        telo = '<div class="obertka">%s%s</div>' % (knopki, listy_html)
        css_dop = '.obertka>input{display:none}.obertka>label{display:inline-flex;align-items:center;margin:12px 0 0 10px;color:#111;padding:6px;border-radius:8px;cursor:pointer;font-weight:600;background:#fff;border:2px solid #d9d6cf;line-height:0}.obertka>label .flag{width:42px;height:28px;border-radius:3px}' + pravila + \
            '@media print{.obertka>label{display:none}}'
    else:
        telo = listy[0][2].replace('<article class="list"', '<article class="list" style="display:block"', 1)
        css_dop = ''
    return ('<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,'
            'initial-scale=1"><title>%s</title><style>%s%s</style></head><body>%s<button class="pechat" '
            'onclick="window.print()">PDF / печать</button></body></html>' % (_e(zagolovok), CSS, css_dop, telo))


# ---------- PDF ----------

BRAUZERY = [
    r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe', r'C:\Program Files\Microsoft\Edge\Application\msedge.exe',
    r'C:\Program Files\Google\Chrome\Application\chrome.exe', r'C:\Program Files (x86)\Google\Chrome\Application\chrome.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
]


def brauzer():
    for p in BRAUZERY:
        if os.path.isfile(p):
            return p
    for imya in ('msedge', 'google-chrome', 'chromium', 'chromium-browser', 'chrome'):
        p = shutil.which(imya)
        if p:
            return p
    return None


def v_pdf(put_html, put_pdf):
    b = brauzer()
    if not b:
        return 'браузера Edge или Chrome нет — откройте HTML и нажмите «PDF / печать»'
    profil = tempfile.mkdtemp(prefix='liniya-pdf-')
    try:
        uri = 'file:///' + os.path.abspath(put_html).replace(os.sep, '/').lstrip('/')
        r = subprocess.run([b, '--headless=new', '--disable-gpu', '--no-pdf-header-footer', '--user-data-dir=' + profil,
                            '--print-to-pdf=' + os.path.abspath(put_pdf), uri], capture_output=True, timeout=90)
        if not os.path.isfile(put_pdf) or os.path.getsize(put_pdf) < 1000:
            return 'браузер не напечатал PDF (код %s) — откройте HTML и нажмите «PDF / печать»' % r.returncode
        return ''
    except (OSError, subprocess.TimeoutExpired) as e:
        return 'браузер не напечатал PDF (%s) — откройте HTML и нажмите «PDF / печать»' % e
    finally:
        shutil.rmtree(profil, ignore_errors=True)


def foto_html(papka):
    kartinki = sorted(glob.glob(os.path.join(papka, 'foto', '*')))
    tip = {'.jpg': 'jpeg', '.jpeg': 'jpeg', '.png': 'png', '.webp': 'webp'}
    out = []
    for p in kartinki:
        t = tip.get(os.path.splitext(p)[1].lower())
        if t and os.path.getsize(p) < 3 * 1024 * 1024:
            with open(p, 'rb') as f:
                out.append('<img alt="" src="data:image/%s;base64,%s">' % (t, base64.b64encode(f.read()).decode('ascii')))
    return '<div class="foto">%s</div>' % ''.join(out) if out else ''


def napechatat(papka, yazyki, kartochki, terminy, razdely, imena_yaz, pdf=True, podpisany=()):
    """Карточки уже прошли проверку. Пишет print/ в папке линии; возвращает отчёт строками."""
    uzly = uzly_shemy(papka)
    foto = foto_html(papka)
    kuda = os.path.join(papka, 'print')
    os.makedirs(kuda, exist_ok=True)
    listy, otchet = [], []
    for y in yazyki:
        zag, nositel, chasti = razobrat(kartochki[y], razdely)
        perevod = {z.get('ru', '').lower(): z.get(y, '') for z in terminy}
        podpisi = [perevod.get(u.lower()) or u for u in uzly] if y != 'ru' else uzly
        podpisi = [p[:1].upper() + p[1:] for p in podpisi]  # в словаре термины строчные, на схеме — с заглавной
        svoe = SAMONAZVANIE.get(y, imena_yaz.get(y, y))
        l = list_yazyka(y, svoe, zag, nositel, chasti, razdely, shema(podpisi), foto, podpisan=y in podpisany)
        listy.append((y, svoe, l))
        odna = os.path.join(kuda, 'instrukciya-%s.html' % y)
        with open(odna, 'w', encoding='utf-8', newline='\n') as f:
            f.write(stranica(zag, [(y, svoe, l)], False))
        stroka = '- %s: %s' % (imena_yaz.get(y, y), odna.replace(os.sep, '/'))
        if pdf:
            pdf_put = os.path.join(kuda, 'instrukciya-%s.pdf' % y)
            beda = v_pdf(odna, pdf_put)
            stroka += (' · PDF: ' + pdf_put.replace(os.sep, '/')) if not beda else (' · PDF не сделан: ' + beda)
        otchet.append(stroka)
    vse = os.path.join(kuda, 'instrukciya.html')
    with open(vse, 'w', encoding='utf-8', newline='\n') as f:
        f.write(stranica(razobrat(kartochki['ru'], razdely)[0], listy, True))
    return vse, otchet
