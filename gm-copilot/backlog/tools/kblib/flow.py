# -*- coding: utf-8 -*-
"""Ход сбора базы знаний: шаги ведёт код, модель раскладывает файлы и выписывает факты внутри шага.

Контракт: каждая функция шага получает прогон (словарь), меняет его и возвращает (код, слово, текст ответа модели).
Ответ начинается с «СПРОСИ ЧЕЛОВЕКА дословно», «ТВОЯ РАБОТА» или «СКАЖИ ЧЕЛОВЕКУ дословно» и кончается следующей
командой.

Шаги: source (→ copy_base) → layout ⇄ research → layout_ok (→ conflicts) → [скан базы] → parse … → empty →
dialog … → links → [отчёты] → confirm → done. Обновление — тот же ход: скан берёт только новые и изменённые файлы.
Что держит код: файлы копирует только он и только после «1» человека (оригиналы не трогаются, чужой файл в базе не
затирается); про кого исследование — решает человек по каждому файлу, идущему в 08 или 13; цитата факта дословно
есть в файле и не режет слово или число, числа факта — в цитате, дату ставит код; предел строк за прогон; раздел 08
в диалоге не составляется; слова человека пишутся в раздел как есть, после каждого ответа; связность — с цитатами
обеих сторон из их файлов; отчёты пишет код. Номер варианта — только ответ из одного номера или подписи варианта
(проверка Fable 04.12: «3 → 04» читалось как вариант 3).
"""
import datetime
import hashlib
import json
import os
import re
import shutil

from kblib import base, reports

KOM = 'python tools/kb.py'
LIMIT = 2000  # строк материалов за прогон, раскладка входит: окно модели не резиновое, остальное — следующим прогоном
BATCH = 600   # строк за один шаг разбора
HEAD = 40     # строк начала файла для раскладки
MAX_FILES = 40  # файлов в одной раскладке; остальные — следующим прогоном
# согласие — «да» или явное слово целым ответом; знаки без слов («.», «!») — не согласие, «хорошо», «давай», «так» —
# только после «да» (проверка Кими, круг 6: точка открыла копирование)
SOGLASIE = (r'yes|ок|ok|окей|подходит|верно|всё верно|все верно|согласен|согласна|подтверждаю|раскладывай|разложи|'
            r'собрана|база собрана')
POSLE_DA = SOGLASIE + r'|хорошо|конечно|давай|так'
YES = re.compile(r'^\s*(?:да\b[\s,!.)]*(?:(?:%s)\b[\s,!.)]*)*|(?:%s)\b[\s,!.)]*)$' % (POSLE_DA, SOGLASIE), re.I)
NO_MATERIALS = re.compile(r'^\s*(?:нет|no|нету|нет материалов|материалов нет|материалов пока нет|пока нет|ничего|'
                          r'в диалоге|соберём в диалоге|соберем в диалоге)[\s.!)]*$', re.I)
UNKNOWN = re.compile(r'^\s*(?:не знаю|незнаю|нет данных|пропусти\w*|пропуск|дальше|-|—|не скажу|нет|нету|пока нет|'
                     r'нет\s+\S+|никаких|никакой)[\s.!)]*$', re.I)
# «стоп» — только целым ответом: «потом решим, а пока …» — ответ, а не конец диалога (проверка Кими, круг 6)
STOP = re.compile(r'^\s*(?:(?:стоп|хватит|закончим|остановимся|остальное потом|на сегодня всё|на сегодня все)'
                  r'[\s,.!)]*)+$', re.I)
# «пропустить» — только целым ответом: «не пропускай этот раздел» — не пропуск (проверка Кими, круг 6)
SKIP = re.compile(r'^\s*(?:да[\s,]*)?(?:пропусти\w*|пропуск\w*)(?:\s+(?:эт\w+|файл\w*|раздел\w*|пачк\w*|их|его|е[её]|'
                  r'вс[её]|сверк\w*|разбор))*[\s.!)]*$', re.I)
NONE = re.compile(r'никак|ни одного|ничего|не надо|не нужно|пропусти|^\s*нет[\s.!]*$', re.I)


def yes(t):
    return bool((t or '').strip()) and bool(YES.match(t))


def vybor(t, labels):
    """Номер варианта: ответ — один номер («2», «вариант 2») или подпись варианта целиком, как её вернёт окно выбора
    («2 — поправлю раскладку (…)», «разложить так»). Иначе None: это поправка или вопрос, а не выбор."""
    s = base.norm(t)
    m = re.fullmatch(r'(?:вариант\s*|№\s*)?(\d{1,2})', s)
    if m:
        n = int(m.group(1))
        return n if n in labels else None
    for n, lab in labels.items():
        korotko = re.sub(r'\s*\(.*\)\s*$', '', lab)
        if s in {base.norm(x) for x in (lab, korotko, '%d — %s' % (n, lab), '%d — %s' % (n, korotko),
                                         '%d %s' % (n, lab), '%d %s' % (n, korotko))}:
            return n
    return None


def options(labels):
    return ' · '.join('%d — %s' % kv for kv in sorted(labels.items()))


LAYOUT_OK = {1: 'разложить так', 2: 'поправлю раскладку (напишите, что куда)', 3: 'не трогать файлы, разберу вручную'}
CONFIRM = {1: 'да, база собрана', 2: 'хочу добавить материалы', 3: 'на сегодня всё'}
COPY_BASE = {1: 'взять эту базу: скопировать сюда и обновить', 2: 'это материалы, разложить заново'}
CONFLICTS = {1: 'заменить: прежние — в папку _Архив базы', 2: 'оставить оба: новый — с номером'}


def research_labels(v):
    k = v.get('proposed', v['section'])
    tret = 'это не исследование: оставить в «%s»' % base.FOLDERS[k] if k in base.FOLDERS else \
        'это не исследование: не копировать'
    return {1: 'про наших пользователей — в «08-Обратная-связь»', 2: 'про категорию и рынок вообще — в '
            '«13-Исследования»', 3: tret}


# ---------------------------------------------------------------- хранение

def kb_dir(rab):
    return os.path.join(rab, '.backlog', 'kb')


def run_dir(rab, r):
    return os.path.join(kb_dir(rab), r['id'])


def new_run(rab, mode):
    rid = 'K' + datetime.datetime.now().strftime('%Y%m%d%H%M%S')
    n = 1
    while os.path.exists(os.path.join(kb_dir(rab), 'ход', rid + '.json')):
        n += 1
        rid = rid[:15] + '-%d' % n
    return {'id': rid, 'created': base.now(), 'mode': mode, 'step': 'source', 'answers': [], 'source_dir': None,
            'materials': [], 'layout': {}, 'research': [], 'copied': [], 'not_copied': [], 'in_base': [],
            'later': [], 'conflicts': [], 'popravka': '', 'layout_shown': None, 'queue': [], 'batch': None,
            'batch_n': 0, 'used': 0, 'unparsed': [], 'skipped': [], 'removed': [], 'changed': [], 'empty': [],
            'missing': {}, 'dialog_queue': [], 'reask': 0, 'links_required': [], 'links': {}, 'links_skipped': '',
            'confirmations': [], 'written': []}


def load(rab, rid):
    if not re.match(r'^K\d{14}(-\d+)?$', rid or ''):
        return None
    p = os.path.join(kb_dir(rab), 'ход', rid + '.json')
    if not os.path.isfile(p):
        return None
    with open(p, encoding='utf-8') as f:
        return json.load(f)


def last_open(rab):
    """id последнего незаконченного сбора — подсказка, когда модель назвала чужой id."""
    papka = os.path.join(kb_dir(rab), 'ход')
    try:
        imena = sorted(f[:-5] for f in os.listdir(papka) if re.match(r'^K\d{14}(-\d+)?\.json$', f))
    except OSError:
        return None
    for rid in reversed(imena):
        r = load(rab, rid)
        if r and r.get('step') != 'done':
            return rid
    return None


def save(rab, r):
    os.makedirs(os.path.join(kb_dir(rab), 'ход'), exist_ok=True)
    with open(os.path.join(kb_dir(rab), 'ход', r['id'] + '.json'), 'w', encoding='utf-8') as f:
        json.dump(r, f, ensure_ascii=False, indent=1)


def rel(rab, p):
    return os.path.relpath(p, rab).replace(os.sep, '/')


def read_model_file(p):
    """Файл, записанный моделью: UTF-8 с меткой или без, переводы строк любые."""
    with open(base.L(p), encoding='utf-8-sig', errors='replace') as f:
        return base.nfc(f.read().replace('\r\n', '\n'))


def fresh(p):
    """Задание выдано — прежний рабочий файл прошлого захода убрать, чтобы его не приняли за новый."""
    try:
        os.remove(p)
    except OSError:
        pass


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


def nazv(k):
    return base.FOLDERS[k]


def source_question(rab, r):
    if r['mode'] == 'update' or base.base_files(rab):
        return ('База знаний уже есть. Есть новые материалы по продукту? Назовите папку с ними — или ответьте «нет»: '
                'тогда проверю, что изменилось в самой базе.')
    return ('Где лежат материалы по продукту — выгрузки, таблицы, презентации, документы? Назовите папку. Если '
            'материалов пока нет, ответьте «нет» — соберём в диалоге.')


def mat(r, n):
    return next(x for x in r['materials'] if x['n'] == n)


def instruction(rab, r):
    st = r['step']
    if st == 'source':
        return 0, 'vopros', ask(r, source_question(rab, r), 'путь к папке или «нет»')
    if st == 'copy_base':
        return 0, 'vopros', ask(r, 'В папке «%s» уже лежит база знаний, а не материалы. %s. Ответьте номером.' % (
            r['source_dir'], options(COPY_BASE)))
    if st == 'layout':
        return 0, 'rabota', layout_work(rab, r)
    if st == 'research':
        n = r['research'][0]
        v = r['layout'][str(n)]
        return 0, 'vopros', ask(r, 'Файл «%s» %s. Про кого он? %s. Ответьте номером: от этого зависит, в какой раздел '
                                   'пойдут его выводы.' % (mat(r, n)['rel'], 'модель считает исследованием' if
                                                          v['research'] else 'идёт в «%s»' % nazv(v['section']),
                                                          options(research_labels(v))))
    if st == 'layout_ok':
        return 0, 'vopros', ask(r, layout_question(r), 'номер варианта или поправка человека')
    if st == 'layout_fix':
        return 0, 'vopros', ask(r, 'Что куда переложить? Номер файла и раздел, например «3 → 04, 7 → 13».',
                                'поправка человека')
    if st == 'conflicts':
        return 0, 'vopros', ask(r, 'В базе уже есть файлы с теми же именами, но другим содержимым:\n%s\n%s. Ответьте '
                                   'номером.' % ('\n'.join('- %s' % c['target'] for c in r['conflicts']),
                                                 options(CONFLICTS)))
    if st == 'parse':
        return 0, 'rabota', parse_work(rab, r)
    if st == 'empty':
        return 0, 'vopros', ask(r, empty_question(r), 'номера разделов или «никакие»')
    if st == 'dialog':
        k, i = r['dialog_queue'][0]
        pole, vopros, _ = base.DIALOG[k][i]
        n = len(base.DIALOG[k])
        return 0, 'vopros', ask(r, 'Раздел «%s»%s. %s «Не знаю» — тоже ответ: поле останется пустым; «стоп» — '
                                   'закончим, собранное сохранится.' % (
                                       nazv(k), ', вопрос %d из %d' % (i + 1, n) if n > 1 else '', vopros))
    if st == 'links':
        return 0, 'rabota', links_work(rab, r)
    if st == 'confirm':
        return 0, 'vopros', ask(r, confirm_question(rab, r), 'номер варианта или слова человека')
    return 0, 'gotovo', say(done_text(rab, r))


# ---------------------------------------------------------------- источник и раскладка

def start(rab, text):
    new = base.init(rab) and not base.load_store(rab)['files']  # прерванный первый сбор — уже обновление
    r = new_run(rab, 'collect' if new else 'update')
    if text and text.strip():
        r['answers'].append({'step': 'source', 'text': text.strip(), 'time': base.now()})
        res = take_source(rab, r, text)
        save(rab, r)
        return res or instruction(rab, r)
    save(rab, r)
    return instruction(rab, r)


def _papka(rab, t):
    s = t.strip().strip('"\'«»`').strip()
    if not s or '\n' in s:
        return None
    p = os.path.expanduser(s)
    return os.path.normpath(p if os.path.isabs(p) else os.path.join(rab, p))


def take_source(rab, r, t):
    if NO_MATERIALS.match(t):
        r['source_dir'] = None
        return scan(rab, r)
    p = _papka(rab, t)
    if not p or not os.path.exists(base.L(p)):
        return 10, 'vhod', ask(r, 'Не нашёл папку «%s». Назовите полный путь к папке с материалами — или ответьте '
                                  '«нет», соберём в диалоге.' % t.strip()[:200], 'путь к папке или «нет»')
    b = os.path.normpath(os.path.abspath(base.root(rab)))
    if os.path.normcase(p) == os.path.normcase(b) or os.path.normcase(p).startswith(os.path.normcase(b) + os.sep):
        return 10, 'vhod', ask(r, 'Это папка самой базы знаний. Назовите папку, где лежат новые материалы, — или '
                                  'ответьте «нет», и я проверю, что изменилось в базе.', 'путь к папке или «нет»')
    r['source_dir'] = p
    if os.path.isdir(base.L(p)) and base.is_base(p):
        r['step'] = 'copy_base'
        return None
    return take_materials(rab, r)


def base_shas(rab):
    out = {}
    for relp, p in base.base_files(rab).items():
        try:
            out.setdefault(base.sha(p), relp)
        except OSError:
            pass
    return out


def take_materials(rab, r):
    p = r['source_dir']
    fayly = [p] if os.path.isfile(base.L(p)) else base.material_files(p)
    if not fayly:
        r['source_dir'] = None
        r['step'] = 'source'
        return 0, 'vopros', ask(r, 'В папке «%s» нет файлов. Назовите другую папку — или ответьте «нет», соберём в '
                                   'диалоге.' % p, 'путь к папке или «нет»')
    os.makedirs(os.path.join(run_dir(rab, r), 'т'), exist_ok=True)
    kor = os.path.dirname(p) if os.path.isfile(base.L(p)) else p
    uzhe = base_shas(rab)
    r['materials'], r['in_base'], r['later'] = [], [], []
    n = 0
    for f in fayly:
        relm = base.nfc(os.path.relpath(f, kor).replace(os.sep, '/'))
        try:
            h = base.sha(f)
        except OSError as e:
            r['not_copied'].append({'file': relm, 'why': 'не открылся (%s)' % type(e).__name__})
            continue
        if h in uzhe:  # тот же файл уже в базе — не раскладывать заново (проверка Fable: копии «(2)», «(3)»)
            r['in_base'].append({'file': relm, 'where': uzhe[h]})
            continue
        if n >= MAX_FILES:
            r['later'].append(relm)
            continue
        n += 1
        tekst, pochemu, enc = base.text_of(f, with_enc=True)
        m = {'n': n, 'path': f, 'rel': relm, 'sha': h, 'readable': tekst is not None, 'why_not': pochemu,
             'read_as': None, 'lines': 0}
        if tekst is not None:
            if enc not in ('utf-8-sig',):  # таблицы, документы, cp1251, UTF-16 — модели текстом в UTF-8
                t = os.path.join(run_dir(rab, r), 'т', '%d.txt' % n)
                with open(t, 'w', encoding='utf-8') as g:
                    g.write(tekst)
                m['read_as'] = rel(rab, t)
            else:
                m['read_as'] = f.replace(os.sep, '/')
            m['lines'] = base.line_count(tekst)
            r['used'] += min(HEAD, m['lines'])  # начало файла для раскладки — тоже в окне модели
        r['materials'].append(m)
    if not r['materials']:
        r['source_dir'] = None
        return scan(rab, r)
    r['layout'], r['research'], r['popravka'], r['layout_shown'] = {}, [], '', None
    fresh(layout_file(rab, r))
    r['step'] = 'layout'
    return None


def layout_file(rab, r):
    return os.path.join(run_dir(rab, r), 'раскладка.md')


def layout_work(rab, r):
    s = ['ТВОЯ РАБОТА, человека не спрашивай. Предложи раскладку материалов по разделам базы знаний — по '
         'содержимому файла, а не по имени. Для каждого файла прочитай только начало: первые %d строк, у таблицы — '
         'заголовок и 5 строк. Файлы не копируй и не перекладывай: это сделает программа после «да» человека.' % HEAD,
         '', 'Разделы: ' + ' · '.join('%s %s' % (k, d.split('-', 1)[1]) for k, d in base.SECTIONS), '',
         'Файлы (номер — файл — что читать):']
    for m in r['materials']:
        s.append('%d. %s — %s' % (m['n'], m['rel'], m['read_as'] if m['readable'] else
                                   'не читается (%s): раздел — по имени или «?»' % m['why_not']))
    s += ['', 'Запиши своим инструментом записи файла таблицу в файл %s:' % rel(rab, layout_file(rab, r)), '',
          '| № | раздел | исследование | почему |', '|---|---|---|---|',
          '| <номер файла> | <раздел: 01–13 или ?> | <да или нет> | <несколько слов по содержимому> |', '',
          'Правила: каждый номер — одной строкой, ровно один раз. Раздел — двузначный номер из списка; файл подходит '
          'в несколько — по преобладающему содержимому, при равенстве — меньший номер; не понял — «?». '
          '«Исследование» — «да», если в файле есть метод, выборка и выводы о людях (интервью, опрос, отраслевой '
          'отчёт). Про кого оно, решит человек. Остальные — «нет». «Почему» — несколько слов по содержимому.']
    if r.get('popravka'):
        s += ['', 'Человек поправил прежнюю раскладку — внеси его поправки в таблицу; та же таблица не пройдёт:', '<<<',
              r['popravka'], '>>>']
    s += ['', 'Затем выполни: %s next id=%s' % (KOM, r['id'])]
    return '\n'.join(s) + '\n'


def otp(t):
    return hashlib.sha256(re.sub(r'\s+', ' ', t).encode('utf-8')).hexdigest()[:16]


def check_layout(rab, r):
    """→ список ошибок; без ошибок — r['layout'] заполнен."""
    p = layout_file(rab, r)
    if not os.path.isfile(p):
        return ['нет файла %s' % rel(rab, p)]
    t = read_model_file(p)
    stroki = t.split('\n')
    nomera = {m['n'] for m in r['materials']}
    out, osh = {}, []
    for s in stroki:
        kl = [x.strip() for x in s.strip().strip('|').split('|')]
        if len(kl) < 3 or not re.fullmatch(r'\d+', kl[0]):
            continue
        n = int(kl[0])
        if n not in nomera:
            osh.append('строка с номером %d — такого файла нет' % n)
            continue
        if n in out:
            osh.append('файл %d назван дважды' % n)
            continue
        razdel = kl[1].strip('` ')
        if razdel != '?':
            razdel = razdel.split('-')[0].zfill(2)
            if razdel not in base.FOLDERS:
                osh.append('файл %d: раздела «%s» нет в списке — двузначный номер 01–13 или «?»' % (n, kl[1]))
                continue
        issl = kl[2].lower().startswith('да')
        if not issl and not kl[2].lower().startswith('нет'):
            osh.append('файл %d: в колонке «исследование» — «да» или «нет»' % n)
            continue
        out[n] = {'section': razdel, 'proposed': razdel, 'research': issl, 'why': kl[3] if len(kl) > 3 else ''}
    for n in sorted(nomera - set(out)):
        osh.append('нет строки для файла %d' % n)
    if not osh and r.get('popravka') and r.get('layout_shown') == otp(t):
        osh.append('таблица та же, что до поправки человека — внеси его поправку')
    if not osh:
        r['layout'] = {str(n): v for n, v in out.items()}
        r['layout_shown'] = otp(t)
        r['popravka'] = ''
    return osh


def layout_question(r):
    s = ['Предлагаю разложить материалы по разделам базы так (файлы копируются, оригиналы остаются на месте):', '']
    for m in r['materials']:
        v = r['layout'][str(m['n'])]
        if v['section'] == '?':
            s.append('%d. %s → не определил, нужна подсказка (не копирую)' % (m['n'], m['rel']))
        else:
            s.append('%d. %s → %s%s' % (m['n'], m['rel'], nazv(v['section']),
                                        ' (по вашему ответу)' if v.get('about') else ''))
    if r['in_base']:
        s += ['', 'Уже лежат в базе, не копирую: ' + ', '.join(x['file'] for x in r['in_base']) + '.']
    if r['later']:
        s += ['', 'Ещё %d файлов разложим в следующий раз — скажите «обнови базу» с той же папкой.' % len(r['later'])]
    s += ['', options(LAYOUT_OK) + '. Ответьте номером или напишите, что куда переложить.']
    return '\n'.join(s)


def plan_copy(rab, r):
    """[(материал, цель, конфликт)] — куда копировать; конфликт — в разделе файл с тем же именем и другим содержимым."""
    b = base.root(rab)
    out, zanyato = [], {}  # цель → sha: два материала с одним именем в одном прогоне (проверка Кими, круг 6: второй
    for m in r['materials']:  # пропадал молча) — второй с другим содержимым ложится рядом с номером
        v = r['layout'][str(m['n'])]
        if v['section'] == '?':
            continue
        cel = os.path.join(b, nazv(v['section']), os.path.basename(m['path']))
        if base.nfc(cel) in zanyato:
            if zanyato[base.nfc(cel)] == m['sha']:
                continue  # тот же файл второй раз — копировать нечего
            st, ext = os.path.splitext(cel)
            k = 2
            while base.nfc('%s (%d)%s' % (st, k, ext)) in zanyato or os.path.exists(base.L('%s (%d)%s' % (st, k, ext))):
                k += 1
            cel = '%s (%d)%s' % (st, k, ext)
        zanyato[base.nfc(cel)] = m['sha']
        konf = False
        if os.path.isfile(base.L(cel)):
            try:
                konf = base.sha(cel) != m['sha']
            except OSError:
                konf = True
        out.append((m, cel, konf))
    return out


def copy_materials(rab, r, zamenit=False):
    b = base.root(rab)
    arhiv = os.path.join(b, '_Архив', datetime.date.today().isoformat())
    for m, cel, konf in plan_copy(rab, r):
        try:
            if os.path.isfile(base.L(cel)) and not konf:
                continue  # тот же файл уже лежит в разделе
            if konf and zamenit:
                kuda = os.path.join(arhiv, os.path.relpath(cel, b))
                os.makedirs(base.L(os.path.dirname(kuda)), exist_ok=True)
                shutil.move(base.L(cel), base.L(kuda))
            elif konf:
                st, ext = os.path.splitext(cel)
                k = 2
                while os.path.exists(base.L('%s (%d)%s' % (st, k, ext))):
                    k += 1
                cel = '%s (%d)%s' % (st, k, ext)
            os.makedirs(base.L(os.path.dirname(cel)), exist_ok=True)
            shutil.copy2(base.L(m['path']), base.L(cel))
            r['copied'].append(base.nfc(base.rel(b, cel)))
        except OSError as e:  # длинный путь, нет прав, файл занят — остальное копируется, человеку — список
            r['not_copied'].append({'file': m['rel'], 'why': '%s: %s' % (type(e).__name__, str(e)[:120])})


def copy_base(rab, r):
    """Готовая база из другой папки: всё копируется сюда; существующее другое — рядом с номером, не поверх."""
    src, b = r['source_dir'], base.root(rab)
    for kor, papki, fayly in base.walk(src):
        papki[:] = [x for x in papki if not x.startswith('.')]
        for f in fayly:
            if f.startswith(('.', '~$')):
                continue
            p = os.path.join(kor, f)
            relp = os.path.relpath(p, src)
            if relp.replace(os.sep, '/') == base.STORE:
                continue  # факты чужой базы не берём: их разбор не сверен здесь
            cel = os.path.join(b, relp)
            try:
                os.makedirs(base.L(os.path.dirname(cel)), exist_ok=True)
                if os.path.isfile(base.L(cel)):
                    if base.sha(cel) == base.sha(p):
                        continue
                    st, ext = os.path.splitext(cel)
                    k = 2
                    while os.path.exists(base.L('%s (%d)%s' % (st, k, ext))):
                        k += 1
                    cel = '%s (%d)%s' % (st, k, ext)
                shutil.copy2(base.L(p), base.L(cel))
                r['copied'].append(base.nfc(base.rel(b, cel)))
            except OSError as e:
                r['not_copied'].append({'file': relp, 'why': '%s: %s' % (type(e).__name__, str(e)[:120])})
    reports.drop_confirmation(rab)  # «подтверждена владельцем» чужой базы — не про эту


# ---------------------------------------------------------------- скан и разбор

def read_together(p):
    """Поля из составлено-вместе.md: «## поле», затем ответ до строки «(составлено вместе …)»."""
    try:
        t = read_model_file(p)
    except OSError:
        return {}
    out = {}
    for head, lines in re.findall(r'^## (.+)\n((?:(?!## ).*\n?)*)', t, re.M):
        val = []
        d = base.today()
        for s in lines.split('\n'):
            m = re.match(r'^\(составлено вместе с руководителем, (\S+)\)\s*$', s.strip())
            if m:
                d = m.group(1)
                break
            val.append(s)
        v = '\n'.join(val).strip()
        if v and v != 'данных нет':
            out[head.strip()] = {'text': v, 'date': d}
    return out


def together_entry(fields):
    return {'together': True, 'fields': fields, 'facts': [{'text': '%s: %s' % (p, v['text']), 'quote': v['text']}
                                                         for p, v in fields.items()],
            'date': base.today(), 'date_kind': 'составлено вместе', 'status': 'составлено вместе'}


def scan(rab, r):
    """Файлы разделов против фактов: новые и изменённые — в очередь разбора, удалённые — из фактов."""
    store = base.load_store(rab)
    fayly = base.base_files(rab)
    for relp in list(store['files']):
        if relp not in fayly:
            del store['files'][relp]
            r['removed'].append(relp)
    queue = []
    for relp, p in fayly.items():
        e = store['files'].get(relp)
        if os.path.basename(relp) == base.TOGETHER:
            if not e:  # слова человека без записи в фактах (база взята из другой папки, факты удалены) — вернуть
                polya = read_together(p)
                if polya:
                    store['files'][relp] = together_entry(polya)
            continue
        try:
            h = base.sha(p)
        except OSError as ex:
            store['files'][relp] = {'sha': None, 'date': base.today(), 'date_kind': 'дата файла',
                                    'status': 'не читается', 'why': 'не открылся (%s)' % type(ex).__name__,
                                    'lines': 0, 'read_to': 0, 'facts': []}
            continue
        if e and e.get('sha') == h and (e.get('status') in ('не читается', 'пропущен') or
                                        e.get('read_to', 0) >= e.get('lines', 0)):
            continue
        tekst, pochemu = base.text_of(p)
        d, vid = base.doc_date(p, tekst)
        if e and e.get('sha') != h:
            r['changed'].append(relp)
        if tekst is None:
            store['files'][relp] = {'sha': h, 'date': d, 'date_kind': vid, 'status': 'не читается', 'why': pochemu,
                                    'lines': 0, 'read_to': 0, 'facts': []}
            continue
        if not e or e.get('sha') != h:
            e = store['files'][relp] = {'sha': h, 'date': d, 'date_kind': vid, 'status': 'в разборе',
                                        'lines': base.line_count(tekst), 'read_to': 0, 'facts': []}
        if e['lines'] == 0 or not tekst.strip():
            e.update({'status': 'разобран', 'read_to': e['lines']})  # пустой файл: читать нечего
            continue
        queue.append(relp)
    base.save_store(rab, store)
    # меньше осталось — раньше: большой файл не съедает предел прогона, пока мелкие ждут (проверка Fable 04.12)
    ost = {x: store['files'][x]['lines'] - store['files'][x].get('read_to', 0) for x in queue}
    r['queue'] = sorted(queue, key=lambda x: (ost[x], base.section_of(x) or '99', x))
    r['batch'] = None
    return next_batch(rab, r)


def next_batch(rab, r):
    """Следующая порция разбора — один раздел, не больше BATCH строк; предел прогона LIMIT — остальное потом."""
    store = base.load_store(rab)
    r['batch'] = None
    while r['queue'] and store['files'].get(r['queue'][0], {}).get('read_to', 0) >= \
            store['files'].get(r['queue'][0], {}).get('lines', 0):
        r['queue'].pop(0)
    if not r['queue'] or r['used'] >= LIMIT:
        r['unparsed'] = list(r['queue'])
        r['queue'] = []
        return to_empty(rab, r)
    razdel = base.section_of(r['queue'][0])
    porciya, mesto = [], min(BATCH, LIMIT - r['used'])
    for relp in r['queue']:
        if mesto <= 0:
            break
        if base.section_of(relp) != razdel:
            continue
        e = store['files'][relp]
        ot = e.get('read_to', 0) + 1
        do = min(e['lines'], ot + mesto - 1)
        porciya.append({'file': relp, 'from': ot, 'to': do})
        mesto -= do - ot + 1
    r['batch_n'] += 1
    r['batch'] = porciya
    fresh(draft_file(rab, r))
    r['step'] = 'parse'
    return None


def draft_file(rab, r):
    return os.path.join(run_dir(rab, r), 'разбор-%d.md' % r['batch_n'])


def _read_path(rab, r, relp):
    """Что модели читать: файл базы как есть (UTF-8) или его текст, выписанный программой (таблицы, документы,
    другие кодировки)."""
    p = base.base_files(rab).get(relp) or os.path.join(base.root(rab), *relp.split('/'))
    tekst, _, enc = base.text_of(p, with_enc=True)
    if enc == 'utf-8-sig':
        return rel(rab, p)
    os.makedirs(os.path.join(run_dir(rab, r), 'т'), exist_ok=True)
    t = os.path.join(run_dir(rab, r), 'т', 'b%d-%d.txt' % (r['batch_n'], [x['file'] for x in r['batch']].index(relp)))
    with open(t, 'w', encoding='utf-8') as f:
        f.write(tekst or '')
    return rel(rab, t)


def parse_work(rab, r):
    razdel = base.section_of(r['batch'][0]['file'])
    s = ['ТВОЯ РАБОТА, человека не спрашивай. Разбери раздел «%s»: выпиши факты о продукте из этих файлов. Читай '
         'встроенным инструментом чтения файлов только названные строки, частями по 300 строк.' % nazv(razdel), '']
    for x in r['batch']:
        s.append('- %s — строки %d–%d, читать: %s' % (x['file'], x['from'], x['to'], _read_path(rab, r, x['file'])))
    s += ['', 'Запиши своим инструментом записи файла в %s — для каждого файла заголовок и факты:' %
          rel(rab, draft_file(rab, r)), '',
          '## <файл ровно как в списке выше>', '- <факт одной фразой>', '  > <цитата из файла слово в слово>', '',
          'Правила, их проверит программа:',
          '- у каждого факта — строка цитаты: слова подряд из файла, не меньше двух слов и восьми знаков, без '
          'пересказа; цитата не начинается и не кончается посреди слова или числа;',
          '- каждое число факта есть в его цитате — с теми же цифрами и знаком; периоды и единицы — как в файле;',
          '- строку таблицы цитируй словами ячеек подряд, разделители «|» можно не писать;',
          '- ничего не выдумывай и не обобщай сверх файла; дату факта не пиши — её ставит программа;',
          '- у исследования отдельным фактом — метод и выборка, если они названы («опрос, 400 респондентов, март '
          '2026»), с цитатой;',
          '- в файле нет фактов о продукте — под его заголовком строка «- фактов нет».', '',
          'Затем выполни: %s next id=%s' % (KOM, r['id']),
          'Файл никак не проходит проверку — покажи человеку, что не так; если он скажет пропустить, передай его '
          'слова: %s answer id=%s text="<слова человека>"' % (KOM, r['id'])]
    return '\n'.join(s) + '\n'


def check_draft(rab, r):
    """→ (ошибки, {файл: [факты]})."""
    p = draft_file(rab, r)
    if not os.path.isfile(p):
        return ['нет файла %s' % rel(rab, p)], {}
    stroki = read_model_file(p).split('\n')
    nuzhno = {x['file'] for x in r['batch']}
    po_imeni = {}
    for x in nuzhno:
        po_imeni.setdefault(base.nfc(os.path.basename(x)), []).append(x)
    osh, fakty, tek, pusto = [], {}, None, set()
    i = 0
    while i < len(stroki):
        s = stroki[i].rstrip()
        if s.startswith('## '):
            imya = re.sub(r'\s+', ' ', s[3:].strip().strip('`'))
            tek = imya if imya in nuzhno else (po_imeni.get(imya, [None])[0] if len(po_imeni.get(imya, [])) == 1
                                               else None)
            if not tek:
                osh.append('заголовок «%s» — такого файла в задании нет' % imya)
            else:
                fakty.setdefault(tek, [])
        elif s.lstrip().startswith('- ') and tek:
            fakt = s.lstrip()[2:].strip()
            if re.match(r'^фактов нет\.?$', fakt, re.I):
                pusto.add(tek)
            else:
                cit = stroki[i + 1].strip() if i + 1 < len(stroki) else ''
                if not cit.startswith('>'):
                    osh.append('%s: у факта «%s» нет строки цитаты «> …»' % (tek, fakt[:80]))
                else:
                    i += 1
                    fakty[tek].append({'text': fakt, 'quote': cit.lstrip('> ').strip()})
        i += 1
    teksty = {}
    vse = base.base_files(rab)
    for f, spisok in fakty.items():
        if f not in teksty:
            teksty[f] = base.text_of(vse.get(f) or os.path.join(base.root(rab), *f.split('/')))[0] or ''
        for x in spisok:
            if base.quote_short(x['quote']):
                osh.append('%s: цитата «%s» короче двух слов или восьми знаков — возьми фразу целиком' %
                           (f, x['quote'][:80]))
            elif not base.quote_ok(x['quote'], teksty[f]):
                osh.append('%s: цитаты «%s» в файле нет — копируй слова подряд, слово в слово, не обрезая слова и '
                           'числа' % (f, x['quote'][:80]))
            else:
                lishnie = base.numbers_ok(x['text'], x['quote'])
                if lishnie:
                    osh.append('%s: в факте «%s» числа %s, которых нет в цитате — возьми цитату с ними или убери их из '
                               'факта' % (f, x['text'][:80], ', '.join(lishnie)))
    for f in sorted(nuzhno - set(fakty)):
        osh.append('нет заголовка «## %s»' % f)
    for f in sorted(set(fakty) - pusto):
        if not fakty[f]:
            osh.append('%s: ни одного факта — выпиши факты или напиши «- фактов нет»' % f)
    return osh, fakty


def accept_draft(rab, r, fakty, propusk=''):
    store = base.load_store(rab)
    for x in r['batch']:
        e = store['files'][x['file']]
        if propusk:
            e.update({'status': 'пропущен', 'why': 'пропущен по слову человека: «%s»' % propusk[:200],
                      'read_to': e['lines']})
            r['skipped'].append(x['file'])
            continue
        uzhe = {(f['text'], f['quote']) for f in e['facts']}
        for f in fakty.get(x['file'], []):
            if (f['text'], f['quote']) not in uzhe:
                e['facts'].append(f)
                uzhe.add((f['text'], f['quote']))
        e['read_to'] = x['to']
        e['status'] = 'разобран' if x['to'] >= e['lines'] else 'частично'
        r['used'] += x['to'] - x['from'] + 1
    base.save_store(rab, store)
    return next_batch(rab, r)


# ---------------------------------------------------------------- пустые разделы и диалог

def section_states(rab):
    """Раздел → файлов, фактов (всего и из файлов), не читается, не разобрано до конца, поля диалога."""
    store = base.load_store(rab)
    out = {k: {'files': 0, 'facts': 0, 'file_facts': 0, 'unreadable': 0, 'partial': 0, 'skipped': 0, 'fields': {}}
           for k in base.FOLDERS}
    for relp, e in store['files'].items():
        k = base.section_of(relp)
        if not k:
            continue
        o = out[k]
        if e.get('together'):
            o['fields'] = e.get('fields', {})
            o['facts'] += len(e.get('facts', []))
            continue
        o['files'] += 1
        o['facts'] += len(e.get('facts', []))
        o['file_facts'] += len(e.get('facts', []))
        if e.get('status') == 'не читается':
            o['unreadable'] += 1
        elif e.get('status') == 'пропущен':
            o['skipped'] += 1
        elif e.get('read_to', 0) < e.get('lines', 0):
            o['partial'] += 1
    return out


def missing_fields(st, k, vse=False):
    """Поля диалога раздела: раздел без фактов из файлов — кандидат на диалог (пустой, недоговорённый или с
    нечитаемым файлом); vse — все поля (человек просит переписать раздел)."""
    if k not in base.DIALOG or st[k]['file_facts']:
        return []
    return [i for i, (p, _, _) in enumerate(base.DIALOG[k]) if vse or p not in st[k]['fields']]


def to_empty(rab, r):
    st = section_states(rab)
    r['empty'] = [k for k in base.FOLDERS if st[k]['facts'] == 0]
    r['missing'] = {k: missing_fields(st, k) for k in base.DIALOG if missing_fields(st, k)}
    r['rewrite'] = [k for k in base.DIALOG if st[k]['fields'] and not st[k]['file_facts']]
    if r['missing'] or r['rewrite']:
        r['step'] = 'empty'
        return None
    return to_links(rab, r)


def empty_question(r):
    dialog = sorted(r['missing'])
    drugie = [k for k in r['empty'] if k not in base.DIALOG]
    s = []
    if dialog:
        s.append('Разделы, которые можно составить сейчас в диалоге со мной: ' + ' · '.join(
            nazv(k) + ('' if k in r['empty'] else ' (не названо: %s)' % ', '.join(base.DIALOG[k][i][0]
                                                                                for i in r['missing'][k]))
            for k in dialog) + '.')
    if drugie:
        s += ['', 'В диалоге не составляются — нужна выгрузка или поиск:']
        s += ['- %s: %s.' % (nazv(k), base.FROM_FILES[k]) for k in drugie]
    if r.get('rewrite'):
        s += ['', 'Составленное вместе можно переписать заново: «переписать %s».' % r['rewrite'][0]]
    s += ['', 'Какие составим сейчас? Ответьте номерами через запятую (например «01, 04»), «все» или «никакие». К '
              'любому разделу можно вернуться позже словами «обнови базу».']
    return '\n'.join(s)


def take_empty(rab, r, t):
    dialog = sorted(r['missing'])
    low = t.lower()
    nomera = [x.zfill(2) for x in re.findall(r'(?<!\d)(\d{1,2})(?!\d)', t)]
    if re.search(r'переписа', low):
        chto = [x for x in nomera if x in r.get('rewrite', [])]
        if not chto:
            return 10, 'vhod', ask(r, 'Переписать можно только составленное вместе: %s. Назовите номер раздела.' %
                                   ', '.join(r.get('rewrite', [])) or '—', 'номер раздела')
        st = section_states(rab)
        r['dialog_queue'] = [[k, i] for k in sorted(set(chto)) for i in missing_fields(st, k, vse=True)]
        r['step'] = 'dialog'
        return None
    if re.search(r'кроме|не надо|без\s', low) and nomera:
        nomera = [k for k in dialog if k not in nomera]
    elif re.search(r'(?<![а-яё])вс[её](?![а-яё])', low):
        nomera = dialog
    if not nomera:
        if NONE.search(t):
            return to_links(rab, r)
        return 10, 'vhod', ask(r, 'Не понял, какие разделы. Ответьте номерами через запятую (например «01, 04»), «все» '
                                  'или «никакие».', 'номера разделов или «никакие»')
    chuzhie = [x for x in nomera if x not in dialog]
    if chuzhie:
        return 10, 'vhod', ask(r, 'Разделы %s в диалоге сейчас не составляются: раздел уже собран из файлов или для '
                                  'него нужна выгрузка. Ответьте номерами из списка: %s — или «никакие».' % (
                                      ', '.join(chuzhie), ', '.join(dialog)), 'номера разделов или «никакие»')
    r['dialog_queue'] = [[k, i] for k in sorted(set(nomera)) for i in r['missing'][k]]
    r['step'] = 'dialog'
    return None


def take_field(rab, r, t):
    if STOP.match(t):  # «стоп» — закончить диалог, собранное уже записано
        r['dialog_queue'] = []
        r['reask'] = 0
        return to_links(rab, r)
    k, i = r['dialog_queue'][0]
    pole, _, forma = base.DIALOG[k][i]
    if UNKNOWN.match(t):
        znachenie = None
    elif forma and not re.search(forma, base.norm(t), re.S) and r['reask'] == 0:
        r['reask'] = 1
        return 10, 'vhod', ask(r, 'Запишу точнее, если по формуле: %s Или ответьте «не знаю».' %
                               base.DIALOG[k][i][1].split('Формула: ', 1)[-1])
    else:
        znachenie = t
    r['reask'] = 0
    store = base.load_store(rab)
    relp = '%s/%s' % (nazv(k), base.TOGETHER)
    e = store['files'].setdefault(relp, together_entry({}))
    if znachenie:
        e['fields'][pole] = {'text': znachenie, 'date': base.today()}
    elif pole in e['fields'] and any(x == [k, i] for x in [[k, i]]):
        e['fields'].pop(pole, None)  # переписывая раздел, «не знаю» снимает прежний ответ
    e.update(together_entry(e['fields']))
    if e['fields']:
        reports.write_together(rab, k, e)  # после каждого ответа: оборванный диалог ничего не теряет
        if '%s/%s' % (base.ROOT, relp) not in r['written']:
            r['written'].append('%s/%s' % (base.ROOT, relp))
    else:
        del store['files'][relp]
        reports.remove_together(rab, k)
    base.save_store(rab, store)
    r['dialog_queue'].pop(0)
    if not r['dialog_queue']:
        return to_links(rab, r)
    return None


# ---------------------------------------------------------------- связность

def to_links(rab, r):
    reports.write_facts(rab)
    st = section_states(rab)
    est = {k for k, v in st.items() if v['facts']}
    r['links_required'] = [n for n, _, a, b in base.LINKS if est & set(a) and est & set(b)]
    if r['links_required']:
        fresh(links_file(rab, r))
        r['step'] = 'links'
        return None
    return finish(rab, r)


def links_file(rab, r):
    return os.path.join(run_dir(rab, r), 'связность.md')


def links_work(rab, r):
    s = ['ТВОЯ РАБОТА, человека не спрашивай. Сверь разделы базы между собой: прочитай %s и найди расхождения — '
         'где одно в одном разделе противоречит другому или не связано с ним.' % rel(rab, reports.facts_path(rab)), '',
         'Проверки (только эти номера):']
    for n, chto, a, b in base.LINKS:
        if n in r['links_required']:
            s.append('%d. %s — разделы %s и %s' % (n, chto, ', '.join(a), ', '.join(b)))
    s += ['', 'Запиши своим инструментом записи файла в %s по блоку на каждую проверку:' % rel(rab, links_file(rab, r)),
          '', '## <номер проверки>', 'расхождений нет', '', 'или', '',
          '## <номер проверки>', '- <расхождение одной фразой>', '  > <цитата одной стороны> — <файл от корня базы>',
          '  > <цитата другой стороны> — <файл от корня базы>', '',
          'Цитаты — слова подряд из самих файлов или из цитат в «ФАКТАХ» (в «ёлочках»), не из формулировок фактов; файл '
          '— как в заголовке фактов. Одна сторона — из разделов слева, другая — из разделов справа. Чего нет в файлах '
          '— не расхождение.', '', 'Затем выполни: %s next id=%s' % (KOM, r['id']),
          'Сверка никак не проходит — покажи человеку, что не так; скажет пропустить — передай его слова: %s answer '
          'id=%s text="<слова человека>"' % (KOM, r['id'])]
    return '\n'.join(s) + '\n'


class Uliki(object):
    """Сверка строк «> цитата — файл» со стороны базы: файл — из фактов (по пути или по уникальному имени), цитата —
    в тексте файла или в сверенных цитатах его фактов (не в формулировках модели)."""

    def __init__(self, rab):
        self.rab = rab
        self.store = base.load_store(rab)
        self.vse = base.base_files(rab)
        self.by_name = {}
        for x in self.store['files']:
            self.by_name.setdefault(base.nfc(os.path.basename(x)), []).append(x)
        self.texts = {}

    def resolve(self, f):
        f = base.nfc(f).strip().strip('`«»"')
        if f.startswith(base.ROOT + '/'):
            f = f[len(base.ROOT) + 1:]
        if f in self.store['files']:
            return f
        v = self.by_name.get(f, [])
        return v[0] if len(v) == 1 else None

    def split(self, stroka):
        """«> цитата — файл» → (цитата, файл или None, как назван файл): разделитель — тире, короткое тире или дефис
        в пробелах; файл ищется с правого края, так что в имени файла тире тоже может быть."""
        s = base.nfc(stroka).strip().lstrip('>').strip()
        for m in reversed(list(re.finditer(r'\s[—–-]\s', s))):
            f = self.resolve(s[m.end():])
            if f:
                return s[:m.start()].strip().strip('«»'), f, s[m.end():]
        m = re.search(r'\s[—–-]\s(?!.*\s[—–-]\s)', s)
        return (s[:m.start()].strip().strip('«»'), None, s[m.end():]) if m else (s, None, '')

    def text(self, f):
        if f not in self.texts:
            e = self.store['files'][f]
            self.texts[f] = '\n'.join([base.text_of(self.vse.get(f) or os.path.join(base.root(self.rab),
                                                                                       *f.split('/')))[0] or '']
                                      + [x['quote'] for x in e.get('facts', [])])
        return self.texts[f]

    def check(self, stroka, sections=None, where=''):
        """(файл, цитата, '') или (None, None, ошибка)."""
        q, f, kak = self.split(stroka)
        if not kak:
            return None, None, '%s: улика не в виде «> цитата — файл»: %s' % (where, stroka.strip()[:80])
        if not f:
            return None, None, '%s: файла «%s» нет в фактах базы — путь как в заголовке фактов' % (where, kak[:80])
        if base.quote_short(q) or not base.quote_ok(q, self.text(f)):
            return None, None, '%s: цитаты «%s» в «%s» нет — слова подряд, слово в слово' % (where, q[:60], f)
        if sections and self.razdel(f) not in sections:
            return None, None, '%s: улика из «%s», а нужна из разделов %s' % (where, f, ', '.join(sections))
        return f, q, ''

    def razdel(self, f):
        """Раздел базы, к которому относится файл улики."""
        return base.section_of(f)


def check_links(rab, r):
    p = links_file(rab, r)
    if not os.path.isfile(p):
        return ['нет файла %s' % rel(rab, p)], {}
    stroki = read_model_file(p).split('\n')
    ul = Uliki(rab)
    stor = {n: (a, b) for n, _, a, b in base.LINKS}
    osh, bloki, n, tek = [], {}, None, None
    for s in stroki:
        st = s.strip()
        m = re.match(r'^##\s*(\d{1,2})\b', st)
        if m:
            n = int(m.group(1))
            bloki[n] = {'none': False, 'items': []}
            tek = None
        elif n is None:
            continue
        elif re.match(r'^расхождений нет\.?$', st, re.I):
            bloki[n]['none'] = True
        elif st.startswith('- '):
            tek = {'text': st[2:].strip(), 'quotes': [], 'raw': []}
            bloki[n]['items'].append(tek)
        elif st.startswith('>') and tek is not None:
            tek['raw'].append(st)
    for n in r['links_required']:
        if n not in bloki:
            osh.append('нет блока «## %d»' % n)
            continue
        bl = bloki[n]
        if not bl['items'] and not bl['none']:
            osh.append('проверка %d: ни расхождения, ни строки «расхождений нет»' % n)
        for it in bl['items']:
            if len(it['raw']) < 2:
                osh.append('проверка %d, «%s»: нужны две цитаты — по одной с каждой стороны' % (n, it['text'][:60]))
                continue
            storony, vse = set(), True
            for s in it['raw']:
                f, q, err = ul.check(s, None, 'проверка %d' % n)
                if err:
                    osh.append(err)
                    vse = False
                    continue
                it['quotes'].append({'quote': q, 'file': f})
                k = base.section_of(f)
                if k in stor[n][0]:
                    storony.add('a')
                if k in stor[n][1]:
                    storony.add('b')
            if vse and len(storony) < 2:
                osh.append('проверка %d, «%s»: цитаты должны быть с обеих сторон — из разделов %s и из %s' %
                           (n, it['text'][:60], ', '.join(stor[n][0]), ', '.join(stor[n][1])))
    for bl in bloki.values():
        for it in bl['items']:
            it.pop('raw', None)
    return osh, {n: bloki[n] for n in r['links_required'] if n in bloki}


# ---------------------------------------------------------------- итог

def finish(rab, r):
    r['written'] += reports.write_all(rab, r)
    r['step'] = 'confirm'
    return None


def confirm_question(rab, r):
    return reports.summary(rab, r) + '\n\nЭто весь контекст по продукту — база собрана? %s.' % options(CONFIRM)


def done_text(rab, r):
    otm = r.get('confirmed')
    s = 'База знаний — папка %s, отчёты — %s/%s.' % (base.ROOT, base.ROOT, base.REPORTS)
    if otm:
        s += ' Подтверждена вами %s.' % otm
    if r.get('unparsed'):
        s += ' Не разобрано в этот раз файлов: %d — скажите «обнови базу», разбор продолжится.' % len(r['unparsed'])
    return s + (' Дальше — что происходит с продуктом: сигналы и гипотезы по этой базе («что происходит с '
                'продуктом»).')


def answer(rab, r, text):
    st, t = r['step'], (text or '').strip()
    if not t:
        return 10, 'vhod', error('ответ пуст', 'Передай слова человека в файле text.')
    if not re.search(r'\w', t):  # «.», «!», «)» — не ответ: не согласие и не поправка (проверка Кими, круг 6)
        return 10, 'vhod', error('в ответе нет ни слова, ни номера', 'Спроси человека снова и передай его слова в '
                                 'файле text.\n' + where_cmd(r))
    if st not in ('source', 'copy_base', 'research', 'layout_ok', 'layout_fix', 'conflicts', 'parse', 'empty',
                  'dialog', 'links', 'confirm'):
        return 10, 'vhod', error('сейчас шаг «%s» — ответа человека он не ждёт' % st, where_cmd(r))
    if st in ('parse', 'links') and not SKIP.match(t):
        return 10, 'vhod', error('сейчас твоя работа — %s; ответ человека здесь — только «пропустить»' % (
            'разбор файлов' if st == 'parse' else 'сверка разделов'), where_cmd(r))
    r['answers'].append({'step': st, 'text': t, 'time': base.now()})
    res = None
    if st == 'source':
        res = take_source(rab, r, t)
    elif st == 'copy_base':
        n = vybor(t, COPY_BASE)
        if n == 1:
            copy_base(rab, r)
            r['mode'] = 'update'
            res = scan(rab, r)
        elif n == 2:
            res = take_materials(rab, r)
        else:
            res = 10, 'vhod', ask(r, 'Ответьте номером: %s.' % options(COPY_BASE))
    elif st == 'research':
        v = r['layout'][str(r['research'][0])]
        n = vybor(t, research_labels(v))
        if n is None:
            res = 10, 'vhod', ask(r, 'Ответьте одним номером: %s.' % options(research_labels(v)))
        else:
            r['research'].pop(0)
            if n in (1, 2):
                v['section'] = '08' if n == 1 else '13'
            elif v['proposed'] in ('08', '13'):
                v['section'] = v['proposed']
            v['about'] = t
            r['step'] = 'research' if r['research'] else 'layout_ok'
    elif st == 'layout_ok':
        n = vybor(t, LAYOUT_OK)
        if n == 1 or (n is None and yes(t)):
            r['confirmations'].append({'gate': 'раскладка', 'words': t, 'time': base.now()})
            r['conflicts'] = [{'target': base.nfc(base.rel(base.root(rab), cel))} for m, cel, konf in plan_copy(rab, r)
                              if konf]
            if r['conflicts']:
                r['step'] = 'conflicts'
            else:
                copy_materials(rab, r)
                res = scan(rab, r)
        elif n == 3:
            res = scan(rab, r)
        elif n == 2:
            r['step'] = 'layout_fix'
        else:  # поправка человека словами: модель переделывает таблицу
            r['popravka'] = t
            r['step'] = 'layout'
            fresh(layout_file(rab, r))
    elif st == 'layout_fix':
        r['popravka'] = t
        r['step'] = 'layout'
        fresh(layout_file(rab, r))
    elif st == 'conflicts':
        n = vybor(t, CONFLICTS)
        if n is None:
            res = 10, 'vhod', ask(r, 'Ответьте номером: %s.' % options(CONFLICTS))
        else:
            r['confirmations'].append({'gate': 'файлы с теми же именами', 'words': t, 'time': base.now()})
            copy_materials(rab, r, zamenit=(n == 1))
            res = scan(rab, r)
    elif st == 'parse':
        res = accept_draft(rab, r, {}, propusk=t)
    elif st == 'links':
        r['links_skipped'] = t
        r['links'] = {}
        res = finish(rab, r)
    elif st == 'empty':
        res = take_empty(rab, r, t)
    elif st == 'dialog':
        res = take_field(rab, r, t)
    elif st == 'confirm':
        n = vybor(t, CONFIRM)
        if n == 1 or (n is None and yes(t)):
            r['confirmed'] = base.today()
            r['confirmations'].append({'gate': 'база собрана', 'words': t, 'time': base.now()})
            reports.confirm(rab, r, t)
            r['step'] = 'done'
        elif n == 2:
            r['mode'] = 'update'
            for k in ('materials', 'research', 'unparsed', 'removed', 'changed', 'links_required', 'in_base', 'later',
                      'conflicts'):
                r[k] = []
            r['layout'], r['links'], r['source_dir'], r['links_skipped'] = {}, {}, None, ''
            r['step'] = 'source'
        elif n == 3:
            r['step'] = 'done'
        else:
            res = 10, 'vhod', ask(r, 'Ответьте номером: %s.' % options(CONFIRM))
    save(rab, r)
    return res or instruction(rab, r)


def next_step(rab, r):
    st = r['step']
    if st == 'layout':
        osh = check_layout(rab, r)
        if osh:
            return 10, 'vhod', error('раскладка не прошла проверку:\n- ' + '\n- '.join(osh),
                                     'Исправь таблицу в %s и снова выполни: %s next id=%s' % (
                                         rel(rab, layout_file(rab, r)), KOM, r['id']))
        # про кого исследование — человек, по каждому файлу, который идёт в 08 или 13 или помечен исследованием
        r['research'] = [int(n) for n, v in sorted(r['layout'].items(), key=lambda x: int(x[0]))
                         if v['research'] or v['section'] in ('08', '13')]
        r['step'] = 'research' if r['research'] else 'layout_ok'
        return None
    if st == 'parse':
        osh, fakty = check_draft(rab, r)
        if osh:
            return 10, 'vhod', error('разбор не прошёл проверку:\n- ' + '\n- '.join(osh[:30]),
                                     'Исправь %s и снова выполни: %s next id=%s' % (
                                         rel(rab, draft_file(rab, r)), KOM, r['id']))
        return accept_draft(rab, r, fakty)
    if st == 'links':
        osh, bloki = check_links(rab, r)
        if osh:
            return 10, 'vhod', error('сверка не прошла проверку:\n- ' + '\n- '.join(osh[:30]),
                                     'Исправь %s и снова выполни: %s next id=%s' % (
                                         rel(rab, links_file(rab, r)), KOM, r['id']))
        r['links'] = {str(n): b for n, b in bloki.items()}
        return finish(rab, r)
    return 10, 'vhod', error('сейчас шаг «%s» — next не нужен' % st, where_cmd(r))
