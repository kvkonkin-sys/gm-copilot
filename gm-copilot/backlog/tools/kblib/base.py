# -*- coding: utf-8 -*-
"""Папки базы знаний, чтение файлов и проверки, которые держит код, а не модель.

Контракт:
- SECTIONS — 13 разделов канона (те же, что в базе GM Copilot: базы совместимы), DIALOG — какие составляются
  в диалоге и какими вопросами; FROM_FILES — какие только из выгрузки или поиска.
- text_of(путь) -> (текст, '') | (None, почему не читается): .md .txt .csv .tsv .json — как есть; .docx .pptx .xlsx —
  текст из XML средствами стандартной библиотеки; остальное — не читается.
- doc_date(путь, текст) -> (ГГГГ-ММ-ДД, 'из шапки' | 'дата файла'): дату факта ставит код, не модель.
- quote_ok(цитата, текст), numbers_ok(факт, цитата) — цитата дословно есть в файле; каждое число факта есть в цитате.
- load_store / save_store — факты по файлам базы (_Отчёты/факты.json): по ним обновление разбирает только новое.
"""
import datetime
import hashlib
import html
import unicodedata
import json
import os
import re
import zipfile
import xml.etree.ElementTree as ET

ROOT = 'База-знаний-продукта'
SCHEMA = 9  # схема базы GM Copilot той же раскладки: базы взаимно читаются
OVERVIEW = '00-Обзор'
MARKER = OVERVIEW + '/О-базе-знаний.md'
REPORTS = '_Отчёты'
STORE = REPORTS + '/факты.json'
TOGETHER = 'составлено-вместе.md'  # файл раздела со словами человека из диалога

SECTIONS = (
    ('01', '01-Видение'), ('02', '02-Аудитория-и-сегменты'), ('03', '03-Стратегия'), ('04', '04-Метрики-и-цели'),
    ('05', '05-Дорожная-карта'), ('06', '06-Бэклог'), ('07', '07-Гипотезы-и-эксперименты'),
    ('08', '08-Обратная-связь'), ('09', '09-Внутренние-соседи'), ('10', '10-Конкуренты'),
    ('11', '11-Тренды-и-рынок'), ('12', '12-Публикации-о-продукте'), ('13', '13-Исследования'),
)
FOLDERS = dict(SECTIONS)
OTHER_FOLDERS = (OVERVIEW, '14-Идеи-на-подумать', REPORTS, '_Интенты')

# раздел → поля, которые человек может назвать в диалоге: (поле, вопрос, проверка формы или None)
DIALOG = {
    '01': (('Описание', 'Что это за продукт — одной-двумя фразами?', None),
           ('Проблема', 'Какую проблему он решает и у кого?', None),
           ('Решение', 'Как продукт её решает?', None),
           ('Выгода', 'Что получает пользователь и что получает компания?', None)),
    '02': (('Основной сегмент', 'Кто основной сегмент пользователей?', None),
           ('Работа (JTBD)', 'Какую работу сегмент «нанимает» продукт сделать? Формула: «Когда [ситуация], я хочу '
                             '[действие], чтобы [результат]».', r'когда.+хоч.+чтобы'),),
    '03': (('Позиционирование', 'Как продукт позиционируется: для кого, чем отличается от альтернатив?', None),
           ('Цель периода', 'Какая цель продукта на ближайший период и как она связана с видением?', None)),
    '04': (('Главная метрика', 'Какая главная метрика продукта и что она показывает?', None),
           ('Значения', 'Какое у неё значение сейчас и какое целевое — с периодом?', None)),
    '05': (('Темы', 'Какие темы на дорожной карте и к какому сроку — по теме на строку: «тема — горизонт»?', None),),
    '06': (('Эпики', 'Какие крупные работы (эпики) сейчас в бэклоге: статус, приоритет и к какой цели или теме '
                     'каждая привязана?', None),),
    '07': (('Гипотеза', 'Какая гипотеза у вас сейчас главная? Формула: «Мы верим, что [изменение] для [сегмент] '
                        'приведёт к [результат], это покажет [метрика]».', r'верим'),),
}
FROM_FILES = {
    '08': 'положите выгрузку обращений, отзывов или опросов ваших пользователей — в диалоге этот раздел не '
          'составляется никогда',
    '09': 'перечень продуктов вашей компании: кто рядом с вами и с кем вы делите клиента',
    '10': 'сравнение с конкурентами с датой и ссылкой — из открытых источников',
    '11': 'тренды и данные рынка с датой и ссылкой',
    '12': 'публикации о продукте с датой и ссылкой; раздел может остаться пустым',
    '13': 'исследования: метод, выборка, дата; раздел может остаться пустым',
}
EMPTY_OK = ('12', '13')
WHERE = {k: 'составим в диалоге или положите документ в папку раздела' for k in DIALOG}
WHERE.update(FROM_FILES)

# 11 проверок связности: номер → (что сверяем, разделы одной стороны, разделы другой)
LINKS = (
    (1, 'Видение ↔ Аудитория', ('01',), ('02',)),
    (2, 'Видение ↔ Стратегия', ('01',), ('03',)),
    (3, 'Аудитория ↔ Стратегия и гипотезы', ('02',), ('03', '07')),
    (4, 'Стратегия ↔ Метрики', ('03',), ('04',)),
    (5, 'Стратегия и метрики ↔ Дорожная карта', ('03', '04'), ('05',)),
    (6, 'Гипотезы ↔ Метрики и цели', ('07',), ('04',)),
    (7, 'Дорожная карта ↔ Бэклог', ('05',), ('06',)),
    (8, 'Обратная связь ↔ Бэклог', ('08',), ('06',)),
    (9, 'Стратегия ↔ Внутренние соседи и конкуренты', ('03',), ('09', '10')),
    (10, 'Публикации о продукте ↔ Стратегия и метрики', ('12',), ('03', '04')),
    (11, 'Видение, сегменты и гипотезы ↔ Исследования', ('01', '02', '07'), ('13',)),
)

TEXT = ('.md', '.txt', '.csv', '.tsv', '.json')
OFFICE = ('.docx', '.pptx', '.xlsx')
SKIP_DIRS = ('.git', '.gigacode', '.backlog', '.portfel', '.intent-to-spec', '.bz', '__pycache__', 'node_modules',
             'skills', 'gm-copilot')


def now():
    return datetime.datetime.now().strftime('%Y-%m-%d %H:%M')


def today():
    return datetime.date.today().isoformat()


def root(rab):
    return os.path.join(rab, ROOT)


def rel(base, p):
    return os.path.relpath(p, base).replace(os.sep, '/')


def is_base(papka):
    """Папка — уже собранная база (а не материалы): отметка базы или папки разделов."""
    if os.path.isfile(os.path.join(papka, *MARKER.split('/'))):
        return True
    try:
        return sum(1 for d in os.listdir(papka) if d in FOLDERS.values()) >= 3
    except OSError:
        return False


def init(rab):
    """Папки канона; существующее не трогается. → True, если базы не было (режим сбора)."""
    b = root(rab)
    new = not os.path.isfile(os.path.join(b, *MARKER.split('/')))
    for d in list(FOLDERS.values()) + list(OTHER_FOLDERS):
        os.makedirs(os.path.join(b, d), exist_ok=True)
    return new


# ---------------------------------------------------------------- чтение файлов

def L(p):
    """Путь для открытия: на Windows длинный путь — с приставкой \\\\?\\ (без включённых длинных путей предел 260)."""
    if os.name == 'nt' and p and not p.startswith('\\\\?\\'):
        a = os.path.abspath(p)
        if len(a) >= 240:
            return '\\\\?\\' + a
    return p


def _local(tag):
    return tag.rsplit('}', 1)[-1]


def _abzacy(xml, abzac):
    """Текст абзацев XML Office: w:t / a:t — текст, w:tab — табуляция, w:br — перевод строки; удалённое в
    рецензировании (w:delText) не берётся. XML не разбирается (файл собран не Office) — текст по тегам."""
    try:
        root = ET.fromstring(xml)
    except ET.ParseError:
        t = xml.decode('utf-8', 'replace')
        t = re.sub(r'<w:delText[^>]*>.*?</w:delText>', '', t, flags=re.S)
        t = re.sub(r'</w:p>|</a:p>|<w:br/>|<a:br/>', '\n', t)
        return html.unescape(re.sub(r'<[^>]+>', '', t)).strip('\n')
    out = []
    for p in root.iter():
        if _local(p.tag) != abzac:
            continue
        s = []
        for x in p.iter():
            n = _local(x.tag)
            if n == 't' and x.text:
                s.append(x.text)
            elif n == 'tab':
                s.append('\t')
            elif n in ('br', 'cr'):
                s.append('\n')
        out.append(''.join(s))
    return '\n'.join(out)


def _xlsx(z):
    obshchie = []
    if 'xl/sharedStrings.xml' in z.namelist():
        for si in ET.fromstring(z.read('xl/sharedStrings.xml')):
            obshchie.append(''.join(x.text or '' for x in si.iter() if _local(x.tag) == 't'))
    listy = sorted((n for n in z.namelist() if re.match(r'xl/worksheets/sheet\d+\.xml$', n)),
                   key=lambda n: int(re.findall(r'\d+', n)[0]))
    out = []
    for n in listy:
        out.append('## Лист %s' % re.findall(r'\d+', n)[0])
        for row in ET.fromstring(z.read(n)).iter():
            if _local(row.tag) != 'row':
                continue
            kletki = []
            for c in row:
                if _local(c.tag) != 'c':
                    continue
                v = next((x.text for x in c if _local(x.tag) == 'v'), None)
                if c.get('t') == 's' and v is not None:
                    i = int(v)
                    kletki.append(obshchie[i] if i < len(obshchie) else '')
                elif c.get('t') == 'inlineStr':
                    kletki.append(''.join(x.text or '' for x in c.iter() if _local(x.tag) == 't'))
                else:
                    kletki.append(v or '')
            if any(k.strip() for k in kletki):
                out.append(' | '.join(k.strip() for k in kletki))
    return '\n'.join(out)


def decode(b):
    """Байты текстового файла → (текст, кодировка) или (None, None): метка UTF-16, UTF-8, иначе cp1251."""
    if b[:2] in (b'\xff\xfe', b'\xfe\xff'):
        try:
            return b.decode('utf-16'), 'utf-16'
        except UnicodeDecodeError:
            return None, None
    for enc in ('utf-8-sig', 'cp1251'):
        try:
            t = b.decode(enc)
        except UnicodeDecodeError:
            continue
        if re.search(r'[\x00-\x08\x0e-\x1f]', t):  # UTF-16 без метки читается как текст с нулями
            return None, None
        return t, enc
    return None, None


def text_of(put, with_enc=False):
    """(текст, '') или (None, почему не читается); with_enc — третьим кодировка ('utf-8-sig', 'cp1251', …, 'office')."""
    ext = os.path.splitext(put)[1].lower()
    enc = 'office'
    try:
        if ext in TEXT:
            with open(L(put), 'rb') as f:
                t, enc = decode(f.read())
            res = (t.replace('\r\n', '\n'), '') if t is not None else (None, 'кодировка не распознана')
        elif ext in OFFICE:
            with zipfile.ZipFile(L(put)) as z:
                if ext == '.docx':
                    res = _abzacy(z.read('word/document.xml'), 'p'), ''
                elif ext == '.pptx':
                    slaydy = sorted((n for n in z.namelist() if re.match(r'ppt/slides/slide\d+\.xml$', n)),
                                    key=lambda n: int(re.findall(r'\d+', n)[0]))
                    res = '\n\n'.join('## Слайд %s\n%s' % (re.findall(r'\d+', n)[0],
                                                            _abzacy(z.read(n), 'p'))
                                      for n in slaydy), ''
                else:
                    res = _xlsx(z), ''
        elif ext == '.pdf':
            res = None, 'PDF не читается — выложите текст файлом .md или .docx'
        else:
            res = None, 'формат %s не читается' % (ext or 'без расширения')
    except Exception as e:  # noqa: BLE001 — испорченный файл (zip, xml, сжатие) не роняет весь прогон
        res = None, 'файл не открылся (%s)' % type(e).__name__
    return res + (enc,) if with_enc else res


def sha(put):
    h = hashlib.sha256()
    with open(L(put), 'rb') as f:
        for kusok in iter(lambda: f.read(1 << 16), b''):
            h.update(kusok)
    return h.hexdigest()[:16]


MESYACY = ('январ', 'феврал', 'март', 'апрел', 'ма[йя]', 'июн', 'июл', 'август', 'сентябр', 'октябр', 'ноябр',
           'декабр')
MES_FORMY = r'(?:ь|я|е|ю|ем|ём|а)?'  # январь, января, январе; март, марта; май, мая


def doc_date(put, tekst):
    """Дата документа — первая дата в шапке (первые 15 строк), не позже сегодняшнего дня (дата цели в будущем — не дата
    документа); иначе дата изменения файла. → (дата, 'из шапки' | 'дата файла')."""
    shapka = '\n'.join((tekst or '').split('\n')[:15])
    segodnya = datetime.date.today()
    nayd = []
    for rx, poryadok in ((r'(?<!\d)(20\d\d)-(\d\d)-(\d\d)(?!\d)', (0, 1, 2)),
                         (r'(?<![\d.])(\d{1,2})\.(\d{1,2})\.(20\d\d)(?!\d)', (2, 1, 0))):
        for m in re.finditer(rx, shapka):
            g = m.groups()
            try:
                d = datetime.date(int(g[poryadok[0]]), int(g[poryadok[1]]), int(g[poryadok[2]]))
            except ValueError:
                continue
            if d <= segodnya:
                nayd.append((m.start(), d.isoformat()))
    for m in re.finditer(r'(?<![а-яё])(%s)%s\s+(20\d\d)(?!\d)' % ('|'.join('(?:%s)' % x for x in MESYACY), MES_FORMY),
                         shapka.lower()):
        n = next(i for i, rx in enumerate(MESYACY, 1) if re.match(rx, m.group(1)))
        if (int(m.group(2)), n) <= (segodnya.year, segodnya.month):
            nayd.append((m.start(), '%s-%02d' % (m.group(2), n)))
    if nayd:
        return min(nayd)[1], 'из шапки'
    try:
        return datetime.date.fromtimestamp(os.path.getmtime(L(put))).isoformat(), 'дата файла'
    except OSError:
        return today(), 'дата файла'


# ---------------------------------------------------------------- проверки

def nfc(t):
    return unicodedata.normalize('NFC', t or '')


def norm(t):
    t = nfc(t).lower().replace('ё', 'е').replace(' ', ' ').replace(' ', ' ')
    t = re.sub(r'[«»“”„"\'`*_]', '', t)
    t = re.sub(r'[–—−]', '-', t)
    t = t.replace('|', ' ')  # ячейки таблицы: цитата строки — без разделителей
    return re.sub(r'\s+', ' ', t).strip(' .,;:!?-')


def _granica(s, i, vlevo):
    """Цитата не режет слово или число: соседний знак — не буква и не цифра, и не часть числа («1 200», «15,5»)."""
    if vlevo:
        if i == 0:
            return True
        a = s[i - 1]
        if a.isalnum():
            return False
        return not (a in ' .,' and i >= 2 and s[i - 2].isdigit() and s[i].isdigit())
    if i >= len(s):
        return True
    a = s[i]
    if a.isalnum():
        return False
    return not (a in ' .,' and i + 1 < len(s) and s[i + 1].isdigit() and s[i - 1].isdigit())


def quote_ok(tsitata, tekst):
    """Слова цитаты подряд есть в тексте, и цитата не начинается и не кончается посреди слова или числа."""
    n, t = norm(tsitata), norm(tekst)
    if len(n) < 2:
        return False
    i = t.find(n)
    while i >= 0:
        if _granica(t, i, True) and _granica(t, i + len(n), False):
            return True
        i = t.find(n, i + 1)
    return False


def quote_short(tsitata):
    n = norm(tsitata)
    return len(n) < 8 or len(n.split()) < 2


RX_CHISLO = re.compile(r'(?<![\d.,])([-−–](?=\d))?(\d{1,3}(?:[   ]\d{3})+(?!\d)|\d+)([.,]\d+)?')


def numbers(t):
    """Числа текста: «1 200 500» — одно число, «15,5» = «15.5», знак минуса учитывается («−12%» ≠ «12%»)."""
    out = []
    t = nfc(t or '')
    for m in RX_CHISLO.finditer(t):
        znak = m.group(1) or ''
        # минус — только перед числом, отделённым от слова: «−12%», «( -3 )»; в «10-12» дефис — диапазон
        if znak and m.start() > 0 and not t[m.start() - 1].isspace() and t[m.start() - 1] not in '(:':
            znak = ''
        celoe = re.sub(r'[   ]', '', m.group(2))
        out.append(('-' if znak else '') + celoe + (m.group(3) or '').replace(',', '.'))
    return out


def numbers_ok(fakt, tsitata):
    """Числа факта, которых нет в цитате (пусто — всё на месте)."""
    v = set(numbers(tsitata))
    return [x for x in numbers(fakt) if x not in v]


# ---------------------------------------------------------------- факты по файлам

class StoreError(ValueError):
    """Файл фактов базы испорчен: не разбирать базу заново молча."""


def load_store(rab):
    p = os.path.join(root(rab), *STORE.split('/'))
    if not os.path.isfile(p):
        return {'формат': 1, 'files': {}}
    try:
        with open(p, encoding='utf-8') as f:
            d = json.load(f)
    except (OSError, ValueError):
        d = None
    if not (isinstance(d, dict) and isinstance(d.get('files'), dict)):
        raise StoreError('файл фактов %s/%s испорчен — удалите его, и база разберётся заново' % (ROOT, STORE))
    return d


def save_store(rab, store):
    p = os.path.join(root(rab), *STORE.split('/'))
    os.makedirs(os.path.dirname(p), exist_ok=True)
    tmp = p + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(store, f, ensure_ascii=False, indent=1)
    os.replace(tmp, p)  # целиком или никак: оборванная запись не портит факты


def section_of(relp):
    """Код раздела по пути от корня базы: «03-Стратегия/x.md» → «03»; вне разделов — None."""
    top = relp.split('/')[0]
    for k, d in SECTIONS:
        if d == top:
            return k
    return None


def walk(papka):
    """os.walk, который на Windows не теряет папки глубже 260 знаков: обход по пути с \\\\?\\, пути — без неё."""
    if os.name != 'nt':
        for x in os.walk(papka):
            yield x
        return
    a = os.path.abspath(papka)
    for kor, papki, fayly in os.walk('\\\\?\\' + a if not a.startswith('\\\\') else a):
        yield (kor[4:] if kor.startswith('\\\\?\\') else kor), papki, fayly


def programmy_fayl(razdel, imya):
    """Файлы, которые пишет программа гипотез (журнал, планы проверки), — не материалы: их текст не становится фактами
    базы (проверка Fable 04.12: иначе слова модели из плана шли бы уликой и «известным» числом)."""
    return razdel == FOLDERS['07'] and (imya == 'ГИПОТЕЗЫ.md' or imya.startswith('ПЛАН-ПРОВЕРКИ-'))


def base_files(rab):
    """Файлы в папках разделов 01–13 (с вложенными): путь от корня базы → полный путь."""
    b, out = os.path.abspath(root(rab)), {}
    for _, d in SECTIONS:
        for kor, papki, fayly in walk(os.path.join(b, d)):
            papki[:] = sorted(x for x in papki if not x.startswith('.'))
            for f in sorted(fayly):
                if f.startswith(('.', '~$')) or programmy_fayl(d, f):
                    continue
                p = os.path.join(kor, f)
                out[nfc(rel(b, p))] = p  # имя с Мака (NFD) и из ответа модели (NFC) — одно
    return out


def material_files(papka):
    """Файлы материалов в названной папке (с вложенными), без служебных папок и файлов навыков."""
    out = []
    for kor, papki, fayly in walk(papka):
        papki[:] = sorted(x for x in papki if not x.startswith('.') and x not in SKIP_DIRS and x != ROOT)
        for f in sorted(fayly):
            if f.startswith(('.', '~$')) or f in ('SKILL.md', 'ONBOARDING.md'):
                continue
            out.append(os.path.join(kor, f))
    return out


def line_count(tekst):
    return tekst.count('\n') + 1 if tekst else 0
