# -*- coding: utf-8 -*-
"""«Линия» — инструмент навыка: заготовка онбординга на линию и проверка карточек на всех языках.

    python liniya.py start <имя линии> [языки через запятую, по умолчанию ru,zh,uz,tg,ky]
    python liniya.py check <имя линии>
    python liniya.py print <имя линии> [bez-pdf]     инструкция HTML и PDF — только после проверки

Папка линии — .liniya/<имя>/ в рабочей папке: fakty.md (факты из документов производителя со ссылкой на
страницу), slovar.md (термины на всех языках), kartochka-<язык>.md (карточка оператора), voprosy.md (чего
в документах нет). Ответ — строка `LN <код> <слово> <файл>`. Коды: 0 — готово; 10 — проверка не прошла, по
отчёту; 11 — неверный вызов; 12 — папка недоступна; 14 — сбой.

Проверка — кодом, без модели. Величина — число со знаком и единицей: «−0,09 МПа» не равно «0,09 МПа» и «−0,09 бар».
Величины русской карточки есть в столбце фактов с той же единицей; в каждом шаге, строке и пункте всех языков —
те же величины; разделы, шаги, строки, пункты и знаки безопасности на месте; термины словаря стоят в тех же шагах
(так ловится и перестановка шагов). Смысл перевода код не проверяет: карточка без подписи носителя языка — черновик.
"""
import collections
import datetime
import glob
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import pechat  # noqa: E402
import velichiny  # noqa: E402

PAPKA = '.liniya'
YAZYKI = {'ru': 'русский', 'zh': 'китайский', 'uz': 'узбекский', 'tg': 'таджикский', 'ky': 'киргизский',
          'en': 'английский', 'kk': 'казахский'}
PO_UMOLCHANIYU = ('ru', 'zh', 'uz', 'tg', 'ky')
RAZDELY = (('liniya', 'Что это за линия'), ('pusk', 'Пуск'), ('ostanovka', 'Остановка'),
           ('neispravnosti', 'Неисправности'), ('bezopasnost', 'Безопасность'), ('uhod', 'Ежедневный уход'))
RX_RAZDEL = re.compile(r'<!--\s*razdel:\s*([a-z]+)\s*-->')
RX_SHAG = re.compile(r'^\s*(\d+)[.)](?:\s+(.*))?$')  # пустой «1.» заготовки — пустой шаг, а не число «1» в тексте
# Пункт списка и его знак: [!] осторожно, [x] запрещено, [o] обязательно (средства защиты) — метки не переводятся,
# поэтому знаки безопасности сверяются на всех языках
RX_PUNKT_STR = re.compile(r'^\s*[-*]\s+(?:\[([!xo])\]\s*)?(.*)$')
RX_NOSITEL = re.compile(r'(?im)^Проверил носитель языка:[ \t]*(.*)$')  # не \s*: перескочит строку
# Подпись носителя — имя и фамилия и дата проверки: «Анвар Каримов, 2026-11-28». Прочерк, «нет», «модель» — не подпись.
RX_PODPIS = re.compile(r"^(?P<imya>[^\W\d_][^\W\d_'’ʻ.\-]*(?:\s+[^\W\d_][^\W\d_'’ʻ.\-]*)+)\s*,\s*(?P<data>\d{4}-\d{2}-\d{2})$")
NE_PODPIS = {'модель', 'нейросеть', 'ии', 'ai', 'gpt', 'нет', 'не', 'проверено', 'проверен', 'проверила', 'черновик',
             'никто', 'автоматически', 'машинный', 'перевод', 'model', 'none', 'no', 'translator', 'переводчик',
             'носитель', 'языка', 'основа', 'claude', 'gigachat', 'гигачат', 'chatgpt', 'deepseek'}
VID = {'tekst': 'текст раздела', 'shag': 'шаг', 'stroka': 'строка', 'punkt': 'пункт', 'zag': 'заголовок'}


class Otkaz(Exception):
    def __init__(self, kod, slovo, tekst):
        Exception.__init__(self, tekst)
        self.kod, self.slovo, self.tekst = kod, slovo, tekst


def _put(liniya, *chasti):
    imya = re.sub(r'[^\w.-]+', '-', liniya.strip(), flags=re.U).strip('-')
    if not imya:
        raise Otkaz(11, 'USAGE', 'Нужно имя линии, например «розлив-SICI».')
    return os.path.join(PAPKA, imya, *chasti)


def _otvet(kod, slovo, tekst):
    try:
        os.makedirs(PAPKA, exist_ok=True)
        p = os.path.join(PAPKA, 'otvet.md')
        with open(p, 'w', encoding='utf-8', newline='\n') as f:
            f.write(tekst.rstrip() + '\n')
    except OSError as e:
        print('LN 12 ENV — в рабочую папку нельзя писать: %s' % e)
        return 12
    print('LN %d %s %s' % (kod, slovo, p.replace(os.sep, '/')))
    return kod


def _chitat(p):
    with open(p, encoding='utf-8-sig') as f:  # -sig: Блокнот Windows пишет BOM
        return f.read()


# ---------- заготовка ----------

def shablon_kartochki(yazyk):
    s = ['# Карточка оператора — %s' % YAZYKI.get(yazyk, yazyk), '',
         'Язык: %s' % yazyk, 'Проверил носитель языка: ', '',
         '<!-- Заголовки и текст — на языке карточки. Метки razdel не переводить и не удалять. Подпись носителя —'
         ' «Имя Фамилия, ГГГГ-ММ-ДД», ставит только человек. -->', '']
    for kod, zag in RAZDELY:
        s += ['<!-- razdel: %s -->' % kod, '## %s' % zag, '']
        if kod == 'neispravnosti':
            s += ['| Что видно | Почему | Что сделать | Кого звать |', '|---|---|---|---|', '']
        elif kod in ('pusk', 'ostanovka', 'uhod'):
            s += ['1. ', '']
        elif kod == 'bezopasnost':
            s += ['- [x] ', '']
        else:
            s += ['', '']
    return '\n'.join(s)


FAKTY = '''# Факты из документов производителя

Каждая строка — один факт и где он написан: документ, страница или раздел. Числа карточек берутся только
из столбца «Факт», с той же единицей. Чего в документах нет — в voprosy.md, а не сюда.

| Факт | Документ, страница |
|---|---|
'''
SLOVAR = '''# Словарь терминов

Один термин — одна строка, на каждом языке линии. Термин в карточке пишется так, как здесь (окончание может
меняться). Строку подтверждает инженер или носитель языка — отметка в последнем столбце.

| %s | Подтвердил |
|%s---|
'''
SCHEMA = '''# Схема линии

Узлы или этапы по порядку, каждый строкой «- <термин>» — русским термином из словаря: подписи на других
языках инструмент берёт из словаря. Пусто — схемы в инструкции не будет.

'''
VOPROSY = '''# Чего в документах нет

Что нужно оператору, но в документах производителя не нашлось. Не додумывать — спросить инженера.

'''


def nachat(liniya, yazyki=None):
    yazyki = [y.strip() for y in (yazyki or ','.join(PO_UMOLCHANIYU)).split(',') if y.strip()]
    chuzhie = [y for y in yazyki if y not in YAZYKI]
    if chuzhie or 'ru' not in yazyki:
        raise Otkaz(10, 'LANGUAGES', 'Языки — коды из списка: %s; русский обязателен. Не узнал: %s' %
                    (', '.join('%s (%s)' % kv for kv in YAZYKI.items()), ', '.join(chuzhie) or '—'))
    papka = _put(liniya)
    try:
        os.makedirs(papka, exist_ok=True)
    except OSError as e:
        raise Otkaz(12, 'ENV', 'Папку линии не создать: %s' % e)
    sozdano = []
    fayly = [('fakty.md', FAKTY), ('voprosy.md', VOPROSY), ('schema.md', SCHEMA),
             ('slovar.md', SLOVAR % (' | '.join(yazyki), '---|' * len(yazyki))),
             ('yazyki.txt', ','.join(yazyki) + '\n')] + \
            [('kartochka-%s.md' % y, shablon_kartochki(y)) for y in yazyki]
    for imya, tekst in fayly:
        p = os.path.join(papka, imya)
        if not os.path.exists(p):
            with open(p, 'w', encoding='utf-8', newline='\n') as f:
                f.write(tekst)
            sozdano.append(imya)
    return ('Линия «%s»: папка %s\nСоздано: %s\nУже было — не тронуто: %s\n\nДальше: факты из документов → fakty.md, '
            'термины → slovar.md, карточка на русском, затем остальные языки; в конце `check`.' %
            (liniya, papka.replace(os.sep, '/'), ', '.join(sozdano) or '—',
             ', '.join(sorted(set(i for i, _ in fayly) - set(sozdano))) or '—'))


# ---------- разбор ----------

def _bez_sluzhebnogo(tekst):
    tekst = re.sub(r'<!--.*?-->', ' ', tekst, flags=re.S)
    return re.sub(r'(?m)^(Язык|Проверил носитель языка):.*$', ' ', tekst)


def chisla(tekst):
    """Величины текста мешком: (знак, число, единица); служебные строки и номера шагов не считаются."""
    tekst = re.sub(r'(?m)^\s*\d+[.)]\s', ' ', _bez_sluzhebnogo(tekst))
    return collections.Counter(velichiny.velichiny(tekst))


def chasti(tekst):
    """Карточка → {раздел: [(вид, номер, текст, знак)]}; заголовок карточки — раздел 'zag'.

    Вид: tekst — весь свободный текст раздела одним куском; shag — шаг с номером; stroka — строка таблицы без шапки;
    punkt — пункт списка со знаком [!] [x] [o] или без знака ('')."""
    kuski = RX_RAZDEL.split(tekst)
    out = {}
    zag = re.search(r'(?m)^#\s+(.+)$', kuski[0])
    out['zag'] = [('zag', 0, zag.group(1).strip() if zag else '', '')]
    for i in range(1, len(kuski) - 1, 2):
        elementy, svobodno, tablica, n_punkt = [], [], 0, 0
        for s in re.sub(r'<!--.*?-->', ' ', kuski[i + 1], flags=re.S).split('\n'):
            st = s.strip()
            if not st or st.startswith('## '):
                continue
            m, p = RX_SHAG.match(st), RX_PUNKT_STR.match(st)
            if st.startswith('|'):
                if re.match(r'^\|[\s|:-]*$', st):
                    continue
                tablica += 1
                if tablica > 1:  # первая строка — шапка
                    elementy.append(('stroka', tablica - 1, ' '.join(k.strip() for k in st.strip('|').split('|')), ''))
            elif m:
                if (m.group(2) or '').strip():
                    elementy.append(('shag', int(m.group(1)), m.group(2).strip(), ''))
            elif p:
                if p.group(2).strip():
                    n_punkt += 1
                    elementy.append(('punkt', n_punkt, p.group(2).strip(), p.group(1) or ''))
            else:
                svobodno.append(st)
        out[kuski[i]] = ([('tekst', 0, ' '.join(svobodno), '')] if svobodno else []) + elementy
    return out


def razdely(tekst):
    """{код раздела: (шагов, строк таблицы, пунктов списка, знаки пунктов)} по меткам razdel."""
    out = {}
    for kod, el in chasti(tekst).items():
        if kod == 'zag':
            continue
        vid = collections.Counter(e[0] for e in el)
        out[kod] = (vid['shag'], vid['stroka'], vid['punkt'], ''.join(e[3] or '·' for e in el if e[0] == 'punkt'))
    return out


def slovar(tekst, yazyki):
    """Строки словаря: [{язык: термин, '_podtverdil': кто}] — по шапке таблицы."""
    stroki = [s for s in tekst.split('\n') if s.strip().startswith('|')]
    if len(stroki) < 2:
        return []
    shapka = [k.strip() for k in stroki[0].strip().strip('|').split('|')]
    out = []
    for s in stroki[1:]:
        if re.match(r'^\|[\s|:-]*$', s.strip()):
            continue
        kl = [k.strip() for k in s.strip().strip('|').split('|')]
        zapis = {y: kl[shapka.index(y)] for y in yazyki if y in shapka and shapka.index(y) < len(kl)}
        if any(zapis.values()):
            if 'Подтвердил' in shapka and shapka.index('Подтвердил') < len(kl):
                zapis['_podtverdil'] = kl[shapka.index('Подтвердил')]
            out.append(zapis)
    return out


def _prostoy(t):
    return re.sub(r"['’ʻ`]", "'", t.lower().replace('ё', 'е'))


def _osnova(slovo):
    return slovo if len(slovo) <= 4 else slovo[:max(4, len(slovo) - 2)]


def termin_v(termin, tekst):
    """Стоит ли термин в тексте: иероглифы — дословно; слова — по основе, окончание может меняться
    («крышка» — «крышку», «qopqoq» — «qopqoqni», «капкак» — «капкакты»)."""
    termin, tekst = _prostoy(termin.strip()), _prostoy(tekst)
    if not termin:
        return False
    if re.search('[　-鿿]', termin):
        return termin in tekst
    return all(re.search(_rx_slova(w), tekst) for w in termin.split())


def _rx_slova(w):
    """Основа и окончание разумной длины: «слив» — «слива», но не «сливайте» (глагол — не термин);
    «капкак» — «капкакты», «гомогенизатор» — «гомогенизатором»."""
    o = _osnova(w)
    k = len(w) - len(o) + 4 if len(o) < len(w) else 3
    return r"(?<![^\W\d_'])%s[^\W\d_']{0,%d}(?![^\W\d_'])" % (re.escape(o), k)


def podpis_nositelya(tekst):
    """(подписано ли, что не так) — подпись «Имя Фамилия, ГГГГ-ММ-ДД»."""
    m = RX_NOSITEL.search(tekst)
    z = m.group(1).strip() if m else ''
    if not z:
        return False, 'подписи нет'
    p = RX_PODPIS.match(z)
    if not p:
        return False, '«%s» — не подпись: нужно «Имя Фамилия, ГГГГ-ММ-ДД»' % z
    if set(_prostoy(p.group('imya')).replace('.', ' ').split()) & NE_PODPIS:
        return False, '«%s» — подпись ставит человек, носитель языка, своим именем' % z
    try:
        d = datetime.date(*map(int, p.group('data').split('-')))
    except ValueError:
        return False, '«%s» — такой даты нет' % z
    if d > datetime.date.today():
        return False, '«%s» — дата проверки ещё не наступила' % z
    return True, ''


def fakty_velichiny(tekst):
    """Величины столбца «Факт» таблицы фактов: номера страниц и даты чтения из столбца документа не в счёт."""
    out = collections.Counter()
    stroki = [s for s in tekst.split('\n') if s.strip().startswith('|') and not re.match(r'^\|[\s|:-]*$', s.strip())]
    for s in stroki[1:]:
        out.update(velichiny.velichiny(s.strip().strip('|').split('|')[0]))
    return out


def _gde(kod, el):
    zag = dict(RAZDELY).get(kod, kod)
    if el[0] in ('tekst', 'zag'):
        return '«%s», %s' % (zag, VID[el[0]]) if el[0] == 'tekst' else 'заголовок'
    return '«%s», %s %d' % (zag, VID[el[0]], el[1])


def _po_klyuchu(ch):
    return {(kod, e[0], e[1]): e for kod, el in ch.items() for e in el}


def _ustarelo(papka):
    """Печать в print/ старше карточек, фактов или словаря — значит, напечатаны прежние карточки."""
    pechat_ = glob.glob(os.path.join(papka, 'print', 'instrukciya*.*'))
    if not pechat_:
        return False
    istochniki = glob.glob(os.path.join(papka, '*.md'))
    return bool(istochniki) and max(os.path.getmtime(p) for p in istochniki) > min(os.path.getmtime(p) for p in pechat_)


# ---------- проверка ----------

def proverit(liniya):
    papka = _put(liniya)
    if not os.path.isdir(papka):
        raise Otkaz(10, 'NOTFOUND', 'Линии «%s» нет — начните командой `start`.' % liniya)
    try:
        yazyki = [y.strip() for y in _chitat(os.path.join(papka, 'yazyki.txt')).strip().split(',') if y.strip()]
    except OSError:
        yazyki = list(PO_UMOLCHANIYU)
    oshibki, chernoviki = [], []
    lishnie = sorted(os.path.basename(p)[10:-3] for p in glob.glob(os.path.join(papka, 'kartochka-*.md')))
    lishnie = [y for y in lishnie if y not in yazyki]
    if lishnie:
        oshibki.append('карточки на языках %s есть, а в yazyki.txt их нет — они не проверяются: добавьте языки '
                       'в yazyki.txt через запятую' % ', '.join(lishnie))
    kartochki = {}
    for y in yazyki:
        p = os.path.join(papka, 'kartochka-%s.md' % y)
        if not os.path.isfile(p):
            oshibki.append('нет карточки на языке «%s» (%s)' % (YAZYKI.get(y, y), os.path.basename(p)))
        else:
            kartochki[y] = _chitat(p)
    if 'ru' not in kartochki:
        raise Otkaz(10, 'CHECK', 'Нет русской карточки — с неё сверяются остальные.\n\n' +
                    '\n'.join('- ' + o for o in oshibki))
    ru = kartochki['ru']
    ru_ch = chasti(ru)
    ru_razd = razdely(ru)
    # разделы на месте и не пустые; безопасность — каждым пунктом со знаком
    for kod, zag in RAZDELY:
        if kod not in ru_razd:
            oshibki.append('в русской карточке нет раздела «%s» (метка razdel: %s)' % (zag, kod))
        elif not ru_ch[kod]:
            oshibki.append('в русской карточке раздел «%s» пуст' % zag)
    for kod in ('pusk', 'ostanovka'):
        if kod in ru_razd and ru_ch[kod] and ru_razd[kod][0] == 0:
            oshibki.append('в русской карточке раздел «%s» без шагов' % dict(RAZDELY)[kod])
    if 'neispravnosti' in ru_razd and ru_ch['neispravnosti'] and ru_razd['neispravnosti'][1] == 0:
        oshibki.append('в русской карточке в «Неисправностях» нет ни одной строки таблицы')
    if 'bezopasnost' in ru_razd and ru_ch['bezopasnost']:
        punkty = [e for e in ru_ch['bezopasnost'] if e[0] == 'punkt']
        if not punkty:
            oshibki.append('в русской карточке в «Безопасности» нет пунктов: каждое предупреждение — пунктом «- [x] …»')
        bez = [e[1] for e in punkty if not e[3]]
        if bez:
            oshibki.append('в русской карточке в «Безопасности» пункты %s без знака: [!] осторожно, [x] запрещено, '
                           '[o] обязательно' % ', '.join(map(str, bez)))
    # величины русской карточки — из столбца фактов, с тем же знаком и единицей
    p_fakty = os.path.join(papka, 'fakty.md')
    fakty = fakty_velichiny(_chitat(p_fakty)) if os.path.isfile(p_fakty) else collections.Counter()
    pridumano = []
    for kod, el in ru_ch.items():
        for e in el:
            for v in velichiny.velichiny(e[2]):
                if v not in fakty:
                    pohozhie = [velichiny.pokaz(f) for f in fakty if f[1] == v[1] and f != v]
                    pridumano.append('%s (%s)%s' % (velichiny.pokaz(v), _gde(kod, e),
                                                    '; в фактах — %s' % ', '.join(pohozhie) if pohozhie else ''))
    if pridumano:
        oshibki.append('в русской карточке величины, которых нет в фактах из документов (столбец «Факт», с той же '
                       'единицей и знаком): %s — откуда они?' % '; '.join(pridumano))
    p_slovar = os.path.join(papka, 'slovar.md')
    terminy = slovar(_chitat(p_slovar), yazyki) if os.path.isfile(p_slovar) else []
    if len(kartochki) > 1 and not terminy:
        oshibki.append('словарь пуст или в шапке не коды языков (нужно «| ru | zh | … | Подтвердил |»): без словаря '
                       'не сверить термины и порядок шагов')
    ispolzovany = [z for z in terminy if z.get('ru') and termin_v(z['ru'], ru)]
    ru_po = _po_klyuchu(ru_ch)
    for y, t in kartochki.items():
        if y == 'ru':
            continue
        imya = YAZYKI.get(y, y)
        raz = razdely(t)
        for kod, zag in RAZDELY:
            if kod in ru_razd and kod not in raz:
                oshibki.append('%s: нет раздела «%s» (метка razdel: %s)' % (imya, zag, kod))
            elif kod in ru_razd and raz[kod] != ru_razd[kod]:
                a, b = raz[kod], ru_razd[kod]
                oshibki.append('%s: в разделе «%s» шагов %d, строк таблицы %d, пунктов %d (знаки %s) — в русской %d, %d, '
                               '%d (знаки %s)' % ((imya, zag) + tuple(a) + tuple(b)))
        y_po = _po_klyuchu(chasti(t))
        for klyuch, e in ru_po.items():
            ey = y_po.get(klyuch)
            if ey is None:
                continue  # пропавший шаг или пункт уже назван выше
            mesto = _gde(klyuch[0], e)
            a, b = collections.Counter(velichiny.velichiny(e[2])), collections.Counter(velichiny.velichiny(ey[2]))
            if a != b:
                net, lishnee = a - b, b - a
                oshibki.append('%s, %s: числа не совпадают с русской%s%s' % (
                    imya, mesto, '; потеряно: ' + ', '.join(velichiny.pokaz(v) for v in sorted(net.elements())) if net
                    else '', '; лишнее: ' + ', '.join(velichiny.pokaz(v) for v in sorted(lishnee.elements()))
                    if lishnee else ''))
            for z in ispolzovany:
                if not termin_v(z['ru'], e[2]):
                    continue
                t_y = z.get(y, '')
                if not t_y:
                    continue  # нет перевода в словаре — ниже, одной строкой на термин
                if not termin_v(t_y, ey[2]):
                    oshibki.append('%s, %s: термин «%s» должен стоять как «%s» (по словарю) — его там нет; '
                                   'переставлены шаги или термин заменён' % (imya, mesto, z['ru'], t_y))
        for z in ispolzovany:
            if not z.get(y):
                oshibki.append('словарь: у термина «%s» нет перевода на %s' % (z['ru'], imya))
        ok, pochemu = podpis_nositelya(t)
        if not ok:
            chernoviki.append('%s (%s)' % (imya, pochemu))
    # узлы схемы — термины словаря на всех языках: подписи схемы берутся только оттуда и влезают в узел
    for uzel in pechat.uzly_shemy(papka):
        zapis = next((z for z in terminy if z.get('ru', '').lower() == uzel.lower()), None)
        if not zapis:
            oshibki.append('схема: узла «%s» нет в словаре — подпись на других языках взять неоткуда' % uzel)
            continue
        net = [YAZYKI.get(y, y) for y in kartochki if y != 'ru' and not zapis.get(y)]
        if net:
            oshibki.append('схема: у узла «%s» нет перевода в словаре на %s' % (uzel, ', '.join(net)))
        dlinnye = [zapis.get(y) or uzel for y in kartochki if not pechat.podpis_vlezaet(zapis.get(y) or uzel)]
        if dlinnye:
            oshibki.append('схема: подпись узла не влезает в три строки — %s; сократите термин в словаре' %
                           ', '.join('«%s»' % d for d in dlinnye))
    ustarelo = _ustarelo(papka)
    if ustarelo:
        try:
            with open(os.path.join(papka, 'print', 'УСТАРЕЛО — напечатать заново.txt'), 'w', encoding='utf-8') as f:
                f.write('Карточки менялись после печати. Эти HTML и PDF — прежние; команда print напечатает заново.\n')
        except OSError:
            pass
    if oshibki:
        raise Otkaz(10, 'CHECK', 'Карточки линии «%s» не прошли проверку:\n\n%s%s' % (
            liniya, '\n'.join('- ' + o for o in oshibki),
            '\n\nВ print/ лежит печать прежних карточек — операторам её не выдавать.' if ustarelo else ''))
    nepodtv = [z['ru'] for z in terminy if z.get('ru') and not z.get('_podtverdil')]
    s = ['Карточки линии «%s» прошли проверку программой: %s.' % (liniya, ', '.join(YAZYKI.get(y, y) for y in kartochki)),
         'Величины русской карточки — из фактов, с той же единицей и знаком; в каждом шаге, строке и пункте всех языков '
         '— те же величины; разделы, шаги, пункты и знаки безопасности на месте; термины словаря стоят в тех же шагах.',
         'Программа не проверяет смысл перевода (не стал ли запрет разрешением), полноту безопасности по документам и то, '
         'к какому узлу относится предел, — это читают инженер и носитель языка.']
    if terminy and nepodtv:
        s.append('Термины без подтверждения в словаре: %d из %d (%s).' % (len(nepodtv), len(terminy), ', '.join(nepodtv)))
    if chernoviki:
        s.append('Черновик, перевод не подписан носителем языка: %s. Перевод сделан моделью — перед выдачей операторам '
                 'его читает носитель и сам ставит подпись «Проверил носитель языка: Имя Фамилия, ГГГГ-ММ-ДД».'
                 % '; '.join(chernoviki))
    if ustarelo:
        s.append('В print/ — печать прежних карточек: напечатайте заново командой print.')
    return '\n'.join(s)


def pechat_instrukcii(liniya, rezhim=''):
    """`print`: только после проверки — красивая страница с потерянным числом опаснее некрасивой."""
    otchet_proverki = proverit(liniya)
    papka = _put(liniya)
    yazyki = [y.strip() for y in _chitat(os.path.join(papka, 'yazyki.txt')).strip().split(',') if y.strip()]
    kartochki = {y: _chitat(os.path.join(papka, 'kartochka-%s.md' % y)) for y in yazyki}
    terminy = slovar(_chitat(os.path.join(papka, 'slovar.md')), yazyki) if os.path.isfile(
        os.path.join(papka, 'slovar.md')) else []
    podpisany = {y for y in yazyki if y != 'ru' and podpis_nositelya(kartochki[y])[0]}
    vse, stroki = pechat.napechatat(papka, yazyki, kartochki, terminy, RAZDELY, YAZYKI, pdf=rezhim != 'bez-pdf',
                                    podpisany=podpisany)
    try:
        os.remove(os.path.join(papka, 'print', 'УСТАРЕЛО — напечатать заново.txt'))
    except OSError:
        pass
    otchet_proverki = otchet_proverki.replace('\nВ print/ — печать прежних карточек: напечатайте заново командой print.', '')
    return ('Инструкция линии «%s» напечатана.\n\nВсе языки, с выбором языка: %s\nПо языкам:\n%s\n\n%s' %
            (liniya, vse.replace(os.sep, '/'), '\n'.join(stroki), otchet_proverki))


KOMANDY = {'start': nachat, 'check': proverit, 'print': pechat_instrukcii}
RX_YAZYKI = re.compile(r'^[a-z]+(,[a-z]+)+$|^(%s)$' % '|'.join(YAZYKI))


# Языки словами («русский,узбекский», «узбекский таджикский») — тоже языки, а не хвост имени линии (раньше
# слова уходили в имя, и заготовка ставила все пять языков по умолчанию). Сравнение — по началу слова.
OSNOVY_YAZYKOV = {'русск': 'ru', 'китай': 'zh', 'узбек': 'uz', 'таджи': 'tg', 'кирги': 'ky', 'кыргы': 'ky',
                  'англи': 'en', 'казах': 'kk'}


def _kod_yazyka(slovo):
    slovo = slovo.strip().lower()
    if slovo in YAZYKI:
        return slovo
    return next((k for osn, k in OSNOVY_YAZYKOV.items() if slovo.startswith(osn)), None)


def _yazyki_v_hvoste(ostatok):
    """С конца аргументов — слова и коды языков (через запятую или пробел): (сколько слов с конца, 'ru,uz') или (0, None)."""
    kody, n = [], 0
    for tok in reversed(ostatok[1:]):
        chasti = [c for c in tok.split(',') if c.strip()]
        k = [_kod_yazyka(c) for c in chasti]
        if not chasti or None in k:
            break
        kody = k + kody
        n += 1
    return (n, ','.join(dict.fromkeys(kody))) if n else (0, None)


def _argumenty(komanda, ostatok):
    """Имя линии с пробелом без кавычек («розлив SICI») — тоже имя: склеиваем всё, кроме режима или языков в конце."""
    if komanda == 'start' and len(ostatok) > 1:
        n, kody = _yazyki_v_hvoste(ostatok)
        if n:
            return [' '.join(ostatok[:-n]), kody]
    if komanda == 'start' and len(ostatok) > 1 and RX_YAZYKI.match(ostatok[-1]):
        return [' '.join(ostatok[:-1]), ostatok[-1]]
    if komanda == 'print' and len(ostatok) > 1 and ostatok[-1] == 'bez-pdf':
        return [' '.join(ostatok[:-1]), 'bez-pdf']
    return [' '.join(ostatok)]


# Прежние имена команд (латиницей по-русски) — молча понимаются; в тексте навыка только английские
STARYE_KOMANDY = {'nachat': 'start', 'proverit': 'check'}


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    if argv:
        argv[0] = STARYE_KOMANDY.get(argv[0], argv[0])
    if len(argv) < 2 or argv[0] not in KOMANDY:
        print(__doc__)
        print('LN 11 USAGE —')
        return 11
    try:
        return _otvet(0, 'OK', KOMANDY[argv[0]](*_argumenty(argv[0], argv[1:])))
    except Otkaz as o:
        return _otvet(o.kod, o.slovo, o.tekst)
    except Exception as e:  # сбой — строкой, а не трассой в чат
        return _otvet(14, 'FAILURE', 'Сбой инструмента: %s: %s' % (type(e).__name__, e))


if __name__ == '__main__':
    sys.exit(main())
