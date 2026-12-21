# -*- coding: utf-8 -*-
"""Продажи — цепочка «запрос заказчика → КП» для производственного предприятия. Ход держит программа: разбор
запроса, проверка возможностей, «браться/нет», оценка операций без САПР, лестница нормо-часов, калькуляция, КП и его
ревизии. Модель выписывает поля из документов и передаёт человеку вопросы программы. Только стандартная библиотека,
в сеть не ходит, писем не отправляет.

    python sales.py new <папка запроса> [ref=<номер>] [received=<время>] [supersedes=<номер>]
    python sales.py put <номер>                         форма из извлечения, возможности, «браться/нет», письмо
    python sales.py confirm <номер> answer=@otvet by=@kto [at=<время>]   ответ человека на заданный вопрос
    python sales.py reply <номер> <файл ответа заказчика>
    python sales.py proceed <номер> words=@slova by=@kto   считать, не дожидаясь ответов («с исключениями»)
    python sales.py inputs <папка выгрузок | нет>       техпроцесс, факт, нормы, цены, загрузка, контрагенты
    python sales.py estimate <номер> line=<N>           оценка операций (из техпроцесса или с чертежа вручную)
    python sales.py hand-hours <номер> line=<N> op=<оп> tpz=<ч> tsht=<мин> refine=@kto2 by=@kto
    python sales.py quote <номер>                       нормы времени, калькуляция, срок, КП и проверка перед отправкой
    python sales.py check <номер>                       проверка текущего КП перед отправкой, после правки
    python sales.py revise <номер> request=@zapros reason=@prichina [qty=…] [margin=…] [line=N] [declined=@otkaz]
    python sales.py order <номер> qty=<кол-во> words=@slova by=@kto [line=N] [at=<время>] [doc=@dok]
                                                        заказ получен: какой вариант, кто сказал, когда
    python sales.py refused <номер> words=@slova by=@kto [reason=@prichina] [at=<время>]
                                                        заказчик отказался от выпущенного КП: кто сказал, когда
    python sales.py status [<номер>]                    где стоит цепочка; без номера — открытые запросы
    python sales.py price material=@mat value=<₽ без НДС> unit=<ед.> date=<дата документа> source=@ist by=@kto
                                                        цена материала со слов человека, когда её нет в выгрузке
    python sales.py center class=<класс станка> center=<рабочий центр> by=@kto   центр для срока по загрузке

Запуск в GM Copilot: run.py sales tools/sales.py <команда> …
Ответ — строка `SL <код> <слово> <файл>`, что делать дальше — в файле .sales/otvet.md. Коды: 0 — готово или вопрос
человеку; 10 — вход не прошёл, ничего не записано; 11 — неверный вызов; 12 — нет файла или папки; 14 — сбой.
Слова человека — файлом: значение «@имя» берётся из .backlog/vvod/<имя>.txt рабочей папки.
Логика — по образцу открытого набора навыков для производства (Apache 2.0): правила, которые там — текст для
модели, здесь — проверки в коде."""
import datetime
import json
import os
import re
import shutil
import sys

ZDES = os.path.dirname(os.path.abspath(__file__))
if ZDES not in sys.path:
    sys.path.insert(0, ZDES)

from saleslib import common as C  # noqa: E402
from saleslib import costing as CO  # noqa: E402
from saleslib import documents as DOC  # noqa: E402
from saleslib import estimate as E  # noqa: E402
from saleslib import intake as I  # noqa: E402
from saleslib import ladder as L  # noqa: E402
from saleslib import razbor as RZ  # noqa: E402
from saleslib import outward as O  # noqa: E402
from saleslib import tables as TB  # noqa: E402
from saleslib import vybor as VY  # noqa: E402
from saleslib import vypusk as VP  # noqa: E402
from saleslib.common import Stop, refuse  # noqa: E402

VERSION = '0.1'
MOD = 'sales'
BASE = 'База-знаний-продукта'
FALLBACK = '.sales'
READ = []
GATE_STEP = {1: 4, 2: 5, 3: 8, 4: 11}
# Согласие — голое слово (общее правило набора, saleslib/common.py); здесь — прямые синонимы на вопросы продаж.
YES = ('верно', 'отправил', 'отправила', 'отправили', 'выпускаю', 'выпускаем', 'берёмся', 'беремся', 'браться')
NO = ('неверно', 'не берёмся', 'не беремся', 'не браться', 'не выпускаю', 'не выпускаем', 'не отправил',
      'не отправила', 'не отправили')
RX_REF = re.compile(r'^(?!.*\.\.)[^\W_][\w.-]{0,63}(?<!\.)$')
GENERIC = ('продолжай', 'продолжи', 'продолжаем', 'давай', 'дальше', 'ок', 'ok', 'окей', 'го', 'поехали', 'настрой',
           'делай', 'хорошо', 'ладно', 'как считаешь', 'используй что есть', 'на твоё усмотрение', 'угу')


# ---------------------------------------------------------------- место, ввод, ответ

def papka_moda(kb, imya):
    """Папка данных мода imya. Данные уже лежат в базе знаний — там; нет, а лежат в запасной «.<мод>» рабочей
    папки — там: база знаний появилась позже, и записанное раньше не пропадает (проверка Fable 07.12: цех отвечал
    «Выгрузок нет», когда «Старт» уже завёл папку базы); данных нет нигде — в базе знаний, если она есть, иначе
    запасная. Одно правило у всех модулей производства: каждый находит папку другого так же."""
    v_baze, zapas = os.path.join(kb, '_Моды', imya), '.' + imya
    if os.path.isdir(v_baze):
        return v_baze
    if os.path.isdir(zapas) and any(n != 'otvet.md' and not n.endswith('.tmp') for n in os.listdir(zapas)):
        return zapas
    return v_baze if os.path.isdir(kb) else zapas


def data_dir():
    return papka_moda(BASE, MOD)


def path_in(*parts):
    p = os.path.join(data_dir(), *parts)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    return p


def inq(ref, *parts):
    return path_in('запросы', ref, *parts)


def show(p):
    return p.replace(os.sep, '/')


def _python():
    """Начало следующей команды: Node-обёртка пакета, если программу запустила она (правило — launch.obertka_zapuska
    ядра, его загрузил run.py), иначе — Python, что её запустил."""
    f = getattr(sys.modules.get('launch'), 'obertka_zapuska', None)
    return (f and f()) or '"%s"' % sys.executable.replace('\\', '/')


def command():
    py = _python()
    mod_dir = os.path.dirname(os.path.dirname(ZDES))
    run = os.path.join(os.path.dirname(os.path.dirname(mod_dir)), 'backlog', 'tools', 'run.py')
    if os.path.isfile(run):
        return '%s "%s" %s tools/sales.py' % (py, run.replace('\\', '/'), MOD)
    return '%s "%s"' % (py, os.path.abspath(__file__).replace('\\', '/'))


CMD = command()


def answer(code, word, text):
    os.makedirs(FALLBACK, exist_ok=True)
    p = os.path.join(FALLBACK, 'otvet.md')
    with open(p, 'w', encoding='utf-8', newline='\n') as f:
        f.write(text.rstrip() + '\n')
    if code == 0:
        for r in READ:
            try:
                os.remove(r)
            except OSError:
                pass
    print('SL %d %s %s' % (code, word, show(p)))
    return code


def ask(question, then='Жди ответа человека.'):
    return 'СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением, без своих добавлений:\n«%s»\n\n%s\n' % (question, then)


def say(text, then='Больше ничего не делай.'):
    return 'СКАЖИ ЧЕЛОВЕКУ дословно, одним сообщением:\n«%s»\n\n%s\n' % (text, then)


def work(text):
    return 'ТВОЯ РАБОТА: %s\n' % text


def vvod(value):
    m = re.match(r'^@([A-Za-z][A-Za-z0-9_-]{0,39})$', value or '')
    if not m:
        return value
    p = os.path.join('.backlog', 'vvod', m.group(1) + '.txt')
    try:
        with open(p, 'rb') as f:
            b = f.read()
    except OSError:
        raise refuse('нет файла %s — запиши в него слова человека своим инструментом записи файла и повтори '
                     'команду.' % show(p))
    try:
        t = b.decode('utf-8-sig')
    except UnicodeDecodeError:
        raise refuse('файл %s не в UTF-8 — запиши его заново своим инструментом записи файла.' % show(p))
    READ.append(p)
    return t.strip()


def kv(args):
    out, rest = {}, []
    for a in args:
        m = re.match(r'^([a-z_]+)=(.*)$', a)
        if m:
            out[m.group(1)] = vvod(m.group(2))
        else:
            rest.append(a)
    return out, rest


def spoiled(p):
    """Испорченная запись или настройка — понятный отказ, а не сбой 14 (экзамен 05.12 в «Качестве»: модель записала
    свой файл поверх записи программы). Человеку — без путей; модели — какой файл убрать в сторону."""
    rec = os.path.normcase(os.path.abspath(p)).startswith(os.path.normcase(os.path.abspath(
        os.path.join(data_dir(), 'запросы'))) + os.sep)
    return Stop(12, 'STATE', say(
        '%s испорчена — прочитать её нельзя: похоже, поверх неё записан другой файл. Ничего не записано; продолжу, '
        'когда испорченную запись уберут в сторону.' % ('Запись хода работы по запросу' if rec else 'Запись настроек'),
        'Файл %s переименуй (допиши в конец имени «.испорчен», не удаляй) и выполни %s status — программа скажет, '
        'с какого шага продолжить. Свои файлы в папку %s не клади: там записи программы.' % (
            show(p), CMD, show(data_dir()))))


# Ключи, без которых запись — не запись программы (поверх неё записан чужой файл).
FORM_NEED = ('ref', 'line_items', 'source_documents')
KP_NEED = ('revisions',)
EST_NEED = ('approval', 'geometry_path')
REG_NEED = ('open', 'closed')


def load(p, default=None, need=None):
    """JSON-запись программы. need — ключи, без которых это не она (кортеж, пустой — «просто объект»); default —
    и форма записи. Не та форма — испорчена: отказ 12, а не KeyError и сбой 14."""
    if not os.path.isfile(p):
        return default
    try:
        with open(p, encoding='utf-8') as f:
            d = json.load(f)
    except (OSError, ValueError):
        raise spoiled(p)
    if default is not None and not isinstance(d, type(default)) or need is not None and (
            not isinstance(d, dict) or any(k not in d for k in need)):
        raise spoiled(p)
    return d


def not_records(p, what):
    """Вход модели (папка документов, ответ заказчика, папка выгрузок) — не из папки записей программы."""
    try:
        r = os.path.normcase(os.path.realpath(p))
        for d in {data_dir(), FALLBACK}:
            k = os.path.normcase(os.path.realpath(d))
            if r == k or r.startswith(k + os.sep):
                raise refuse('%s «%s» лежит в папке записей программы (%s) — туда свои файлы не клади и оттуда '
                             'вход не бери: там её записи. Положи файлы в отдельную папку рабочей папки и повтори '
                             'команду с ней.' % (what, p, show(d)))
    except (OSError, ValueError):
        return


def save(p, obj):
    with open(p, 'w', encoding='utf-8', newline='\n') as f:
        f.write(C.dump(obj))


def write_text(p, text):
    with open(p, 'w', encoding='utf-8', newline='\n') as f:
        f.write(text)


def read_file(p):
    with open(p, encoding='utf-8') as f:
        return f.read()


# ---------------------------------------------------------------- настройки: общий профиль предприятия и свои файлы
# Общее — название, площадка, пояс, ставки труда, накладных и НДС, правило прибыли — из общего профиля предприятия
# (договор enterprise-profile); поля там нет или профиля нет — из своих profile.json и rates.json, как раньше.
# Возможности цеха (процессы, габариты, материалы, сроки) — только свой profile.json.

RU_OFFSETS = {'UTC': 0, 'Europe/Kaliningrad': 2, 'Europe/Moscow': 3, 'Europe/Volgograd': 3, 'Europe/Kirov': 3,
              'Europe/Simferopol': 3, 'Europe/Samara': 4, 'Europe/Saratov': 4, 'Europe/Ulyanovsk': 4,
              'Europe/Astrakhan': 4, 'Asia/Yekaterinburg': 5, 'Asia/Omsk': 6, 'Asia/Novosibirsk': 7,
              'Asia/Barnaul': 7, 'Asia/Tomsk': 7, 'Asia/Novokuznetsk': 7, 'Asia/Krasnoyarsk': 7, 'Asia/Irkutsk': 8,
              'Asia/Chita': 9, 'Asia/Yakutsk': 9, 'Asia/Vladivostok': 10, 'Asia/Magadan': 11, 'Asia/Sakhalin': 11,
              'Asia/Srednekolymsk': 11, 'Asia/Kamchatka': 12, 'Asia/Anadyr': 12}
RATE_KINDS = ('labor', 'overhead', 'vat')


def enterprise_path():
    return os.path.join(papka_moda(BASE, 'enterprise'), 'profile.json')


def enterprise():
    return load(enterprise_path(), {})


def enterprise_command():
    """Команда записи в общий профиль предприятия, которая выполнится как есть: в установленном наборе — тем же python
    и тем же run.py, что у этой программы; в исходниках — прямо файлом модуля; нет ни того, ни другого — None (тогда
    команды в ответе нет). Как у цеха и разбора поломок (находка Кими 12: были заглушки {{python}})."""
    if 'run.py' in CMD:
        return CMD.replace(' %s tools/sales.py' % MOD, ' enterprise tools/profile.py')
    direct = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(ZDES))), 'enterprise', 'код', 'tools',
                          'profile.py')
    if os.path.isfile(direct):
        return '%s "%s"' % (_python(), direct.replace('\\', '/'))
    return None


NO_ENT_PROG = ('ответ пишется в общий профиль предприятия, а его программы рядом нет — скажи человеку, что ответ нужно '
               'записать в профиль предприятия, и остановись')


def _ent_site(ent):
    sites = ent.get('sites') or {}
    name = ent.get('default_site') or (next(iter(sites)) if len(sites) == 1 else None)
    return name, sites.get(name) or {}


def _offset(name):
    """Пояс IANA → «+05:00» (форма пояса профиля продаж)."""
    h = RU_OFFSETS.get(name)
    if h is None:
        try:
            from zoneinfo import ZoneInfo
            h = datetime.datetime(2026, 1, 15, 12, tzinfo=ZoneInfo(name)).utcoffset().total_seconds() / 3600.0
        except Exception:  # noqa: BLE001 — пояс неизвестен этой машине
            return None
    m = int(round(abs(h) * 60))
    return '%s%02d:%02d' % ('+' if h >= 0 else '-', m // 60, m % 60)


def profile():
    """Возможности цеха — свой profile.json; название, площадка и пояс — из общего профиля, где они заданы, даже
    когда своего файла нет. Нет ни того, ни другого — None. Свой файл есть — ключ «_own»."""
    own = load(path_in('profile.json'), need=())
    ent = enterprise()
    if own is None and not ent:
        return None
    pr = dict(own or {}, _own=own is not None)
    if not ent:
        return pr
    if ent.get('company'):
        pr['company'] = ent['company']
    site, s = _ent_site(ent)
    if site:
        pr['site'] = site
    if s.get('time_zone') and _offset(s['time_zone']):
        pr['zone'] = _offset(s['time_zone'])
    return pr


def capabilities(prof):
    """Возможности цеха (процессы, габарит, материалы, сроки) — только из своего файла; нет его — None."""
    return prof if prof and prof.get('_own') else None


def caps_missing():
    """Почему возможностей цеха нет — с местом поиска."""
    return ('искал в общем профиле предприятия (%s) и в настройках продаж (их нет) — виды обработки, наибольший '
            'габарит, материалы и сроки цеха не заданы' % ('там их не хранят' if enterprise() else 'его нет'))


def site_missing():
    return 'Площадка не названа ни в общем профиле предприятия, ни в настройках продаж — в форме пусто.'


def _rate_from_enterprise(r):
    out = dict(r)
    if r.get('state') == 'expired' and C.date(r.get('date')):  # снята человеком — то же, что истекла
        out['valid_until'] = (C.date(r['date']) - datetime.timedelta(days=1)).isoformat()
    return out


def rates():
    """Ставки и правило прибыли: из общего профиля, где они заданы; иначе — свой rates.json."""
    own = load(path_in('rates.json'), {})
    ent = enterprise()
    if not ent:
        return own
    out = dict(own)
    er = ent.get('rates') or {}
    for k in RATE_KINDS:
        if (er.get(k) or {}).get('value') is not None:
            out[k] = _rate_from_enterprise(er[k])
    m = ent.get('margin') or {}
    if m.get('kind') or m.get('value') is not None:
        out['margin'] = margin_rule(m, own.get('margin') or {})
    return out


KIND_WORDS = {'markup': 'наценка на себестоимость', 'share': 'доля в цене'}
ASK_MARGIN = ('Цену не считаю: вид и процент прибыли берутся из одной записи, иначе одно число даёт другую цену. '
              'Спросите: «Какой процент прибыли и как он считается — наценка на себестоимость или доля в цене?»')


def margin_rule(m, own_m):
    """Правило прибыли — вид и процент из одной записи (находка Кими 2: вид из общего профиля, процент из своего файла —
    молча неверная цена «подтверждена»). Общий профиль задал оба — его запись целиком; задал половину, а своя запись
    того же вида или процента — своя целиком; иначе — правило с причиной блока и вопросом (costing.rate)."""
    kind, value = m.get('kind'), m.get('value')

    def words(k, v):
        return '%s %s %%' % (KIND_WORDS.get(k, 'вид не назван'), C.fmt(v)) if v is not None else \
            (KIND_WORDS.get(k) or 'правила нет')

    extras = {k: own_m.get(k) or {} for k in ('by_customer', 'by_job_type')}
    if kind and value is not None:
        rule = _rate_from_enterprise({k: v for k, v in m.items() if k not in ('value', 'unit')})
        rule['default'] = value
        same = own_m.get('kind') == kind
        rule.update({k: (v if same else {}) for k, v in extras.items()})
        if any(extras.values()) and not same:
            rule['conflict'] = (
                'правило прибыли разное: в общем профиле предприятия — %s, а надбавки для отдельных заказчиков и видов '
                'работ в настройках продаж записаны под «%s». %s' % (
                    words(kind, value), KIND_WORDS.get(own_m.get('kind'), 'вид не назван'), ASK_MARGIN))
        return rule
    own_whole = own_m.get('kind') in KIND_WORDS and own_m.get('default') is not None and (
        own_m['kind'] == kind if kind else C.num(own_m['default']) == C.num(value))
    if own_whole:
        return dict(own_m)
    half = 'только вид (%s), без процента' % KIND_WORDS.get(kind, kind) if kind else \
        'только процент (%s %%), без вида' % C.fmt(value)
    return {'kind': None, 'conflict': 'правило прибыли записано не целиком: в общем профиле предприятия — %s; в '
                                      'настройках продаж — %s. %s' % (
                                          half, words(own_m.get('kind'), own_m.get('default')), ASK_MARGIN)}


def settings_note():
    """Откуда настройки продаж — словами."""
    ent = enterprise()
    if not ent:
        return 'Настройки продаж — из своих файлов (%s, %s): общего профиля предприятия нет.' % (
            show(path_in('profile.json')), show(path_in('rates.json')))
    er, m = ent.get('rates') or {}, ent.get('margin') or {}
    titles = {'labor': 'ставка труда', 'overhead': 'накладные', 'vat': 'НДС'}
    common_ = [titles[k] for k in RATE_KINDS if (er.get(k) or {}).get('value') is not None]
    if m.get('kind') or m.get('value') is not None:
        common_.append('правило прибыли')
    own = [titles[k] for k in RATE_KINDS if titles[k] not in common_] + (
        [] if 'правило прибыли' in common_ else ['правило прибыли'])
    return ('Настройки продаж: из общего профиля предприятия (%s) — %s; из своих файлов (%s) — %s и возможности '
            'цеха.' % (show(enterprise_path()), ', '.join(['название, площадка, пояс'] + common_),
                       show(path_in('rates.json')), ', '.join(own) or 'ничего из ставок'))


def zone():
    z = C.zone_of((profile() or {}).get('zone'))
    if not z:
        site, s = _ent_site(enterprise())
        z = C.zone_of(_offset(s['time_zone'])) if s.get('time_zone') else None
    return z or C.now().tzinfo


def segodnya():
    """Сегодняшняя дата площадки — по её поясу zone(), а не по дате машины: по ней «из будущего» (правило набора
    razbor.iz_budushchego), свежесть цен и ставок, сроки и даты документов. Машина по Москве (+03), площадка по Самаре
    (+04): в 23:30 по машине у площадки уже завтра, и счёт её сегодняшним числом — не из будущего."""
    return C.now().astimezone(zone()).date()


def ref_ok(ref):
    """Номер запроса — имя папки: буквы, цифры, точка, дефис, подчёркивание; без косых и «..»."""
    return bool(ref) and bool(RX_REF.match(ref))


def kto(o, what='кто ответил'):
    """Имя человека из by= — фамилия и имя (или инициалы); иначе отказ с вопросом человеку."""
    by = (o.get('by') or '').strip()
    if not by:
        raise refuse('нет имени (%s): by=@kto. %s' % (what, C.SPROSI_IMYA))
    if not C.imya(by):
        raise refuse('«%s» — не имя человека (%s): нужны фамилия и имя или фамилия с инициалами; должность, «да» '
                     'или «продолжай» — не имя. %s' % (by, what, C.SPROSI_IMYA))
    return by


def form_of(ref):
    if not ref_ok(ref):
        raise Stop(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: нужен номер запроса (как в «new»). Открытые: %s status' % CMD)
    f = load(inq(ref, 'форма.json'), need=FORM_NEED)
    if not f:
        raise Stop(12, 'NOREF', 'КОМАНДА НЕ ПРОШЛА: запроса «%s» нет. Открытые запросы: %s status' % (ref, CMD))
    if f['ref'] != ref:
        raise spoiled(inq(ref, 'форма.json'))
    return f


def save_form(form):
    save(inq(form['ref'], 'форма.json'), form)
    reg = load(path_in('открытые.json'), {'open': {}, 'closed': {}}, REG_NEED)
    item = {'customer': form.get('customer'), 'file': show(inq(form['ref'], 'форма.json')),
            'paused_at_step': form.get('paused_at_step'), 'waiting_on': form.get('waiting_on'),
            'bid_decision_state': form.get('bid_decision_state'), 'inquiry_state': form.get('inquiry_state')}
    if form.get('closed'):
        reg['open'].pop(form['ref'], None)
        reg['closed'][form['ref']] = dict(item, closed=form['closed'])
    else:
        reg['open'][form['ref']] = item
    save(path_in('открытые.json'), reg)


def inputs():
    meta = load(path_in('входы.json'), need=('folder',))
    if not meta or not meta.get('folder'):
        return {}, meta
    if not os.path.isdir(meta['folder']):
        raise Stop(12, 'INPUTS', 'КОМАНДА НЕ ПРОШЛА: папки выгрузок %s больше нет — %s inputs <папка>' % (
            meta['folder'], CMD))
    found, _ = TB.scan(meta['folder'])
    disputed_stop(found, meta['folder'])
    return found, meta


def disputed_stop(found, folder):
    """Спорное число в выгрузке («1,250» без подсказки столбца) — не «пусто» и не другая строка: вопрос человеку."""
    q = TB.check_disputed(found)
    if q:
        raise Stop(10, 'NUMBER', ask(q, 'Когда человек ответит, исправь ячейку в выгрузке по его словам (или он '
                                        'исправит сам) и выполни %s inputs %s заново.' % (CMD, show(folder))))


MANUAL_PRICES = 'цены-вручную.json'
CENTERS = 'рабочие-центры.json'


def calc_inputs():
    """Входы калькуляции: выгрузки + цены, записанные со слов человека, + рабочие центры, названные человеком."""
    found, meta = inputs()
    found = dict(found)
    found['centers'] = load(path_in(CENTERS), {})
    manual = load(path_in(MANUAL_PRICES), {'rows': []}, ('rows',))['rows']
    if manual:
        rows = [{'материал': r['material'], 'документ': r['source'], 'номер': None, 'дата': r['date'],
                 'поставщик': r.get('supplier'), 'цена_без_ндс': r['value'], 'ед': r['unit'], 'от_кол_во': None,
                 '_row': i + 1, '_file': MANUAL_PRICES, '_manual': {'by': r['by'], 'at': r['at']}}
                for i, r in enumerate(manual)]
        p = found.get('prices')
        found['prices'] = {'file': p['file'] if p else MANUAL_PRICES, 'header': p['header'] if p else [],
                           'rows': (p['rows'] if p else []) + rows}
    return found, meta


def table_dates(found):
    """Выгрузки калькуляции с датой изменения файла (прокси: дата файла, не дата выгрузки)."""
    meta = load(path_in('входы.json'), need=('folder',)) or {}
    out = []
    for k in ('routing', 'actuals', 'norms', 'load'):
        if found.get(k) and meta.get('folder'):
            p = os.path.join(meta['folder'], found[k]['file'])
            if os.path.isfile(p):
                d = datetime.datetime.fromtimestamp(os.path.getmtime(p)).date()
                out.append((TB.TITLES[k], found[k]['file'], d))
    return out


def history_where(found, meta):
    """Где искали историю закрытых заказов: → {'history': место} или {'history_none': почему не искали}."""
    if meta is None:
        return {'history_none': 'выгрузки ещё не переданы, факт закрытых заказов не читался'}
    if not meta.get('folder'):
        return {'history_none': 'выгрузок нет — так сказал человек'}
    a = found.get('actuals')
    if not a:
        return {'history_none': 'в переданных выгрузках нет таблицы факта закрытых заказов'}
    ds = sorted(d for d in (C.date(r.get('дата_закрытия')) for r in a['rows']) if d)
    return {'history': 'факте закрытых заказов %s (строк %d%s)' % (a['file'], len(a['rows']), ', закрыты %s–%s' % (
        ds[0].strftime('%d.%m.%Y'), ds[-1].strftime('%d.%m.%Y')) if ds else '')}


def history(found):
    out = []
    for r in (found.get('actuals') or {}).get('rows', []):
        d = C.date(r.get('дата_закрытия'))
        if d:
            months = (segodnya().year - d.year) * 12 + segodnya().month - d.month
            out.append({'order': r.get('заказ'), 'part': r.get('деталь'), 'closed': d.strftime('%d.%m.%Y'),
                        'age_months': months})
    return out


def now_iso():
    return C.now().astimezone(zone()).isoformat(timespec='minutes')


# ---------------------------------------------------------------- ход: что дальше

def questions(form):
    return sorted(form.get('missing_register', []) + form.get('ambiguous_register', []), key=lambda q: q['no'])


def quotable(ln):
    return ln['line_bid_decision'] == 'confirmed'


def set_wait(form, step, waiting):
    form['step'] = step
    form['paused_at_step'] = step if waiting else None
    form['waiting_on'] = waiting


def gate2_text(form, ln):
    v = [x for x in form['constraint_violations'] if x['line_no'] == ln['line_no']]
    t = ['Позиция %d — %s %s.' % (ln['line_no'], ln.get('description') or '', ln.get('part_number') or ''),
         'Рекомендация программы: %s%s.' % ('браться' if ln['line_recommendation'] == 'bid' else 'не браться',
                                           ' (предварительно, вопросы заказчику открыты)'
                                           if form['recommendation_provisional'] else '')]
    for x in v:
        t.append('%s: запрошено %s, у нас %s%s.' % (x['constraint'], x['requested'], x['capability'],
                                                   ' — стоп' if x['hard'] else ' — оговорка'))
    for r in form['recommendation_reasoning']:
        if r.startswith('Позиция %d: аналоги' % ln['line_no']) or not r.startswith('Позиция'):
            t.append(r)
    for w in form['would_change_recommendation']:
        if w['line'] in (ln['line_no'], 'все'):
            t.append('Что изменит (%s): %s.' % ('вопрос %s' % w['question'] if isinstance(w['question'], int)
                                                else w['question'], w['becomes']))
    if form.get('bid_decision_reset') and ln.get('reset'):
        t.append('Прежнее решение сброшено: %s.' % form['bid_decision_reset'])
    t.append('Берёмся за позицию %d? Ответьте «да» или «нет» и назовите себя — имя и фамилию.' % ln['line_no'])
    out = []
    for s in t:   # вопрос «для всех позиций» записан по разу на позицию — показывается один раз
        s = rec_words(s)
        if s not in out:
            out.append(s)
    return '\n'.join(out)


REC_WORDS = {'bid': 'браться', 'no_bid': 'не браться', 'partial': 'браться за часть позиций'}


def rec_words(text):
    """Коды рекомендации договора (bid, no_bid, partial) → слова человека."""
    return re.sub(r'\b(no_bid|bid|partial)\b', lambda m: REC_WORDS[m.group(1)], text)


def flow(form, prefix=''):
    """Следующий шаг цепочки. Записывает в форму, что спрошено (asked), и паузу; возвращает (код, слово, текст)."""
    ref = form['ref']
    form['asked'] = None
    head = prefix + ('\n' if prefix else '')
    if form.get('security_marking') not in (None, 'нет') and not form.get('restricted_allowed'):
        set_wait(form, form.get('step') or 1, 'человек: убрать закрытую часть документов')
        return 10, 'SECRET', head + say(
            'В документах запроса гриф «%s»%s. Дальше не работаю: уберите из папки закрытую часть (или получите '
            'разрешение работать в аттестованном контуре и запишите его в профиль) и заведите запрос заново.' % (
                form['security_marking'], (' (%s)' % form['marking_found']) if form.get('marking_found') else ''))
    if not form.get('put_at'):
        set_wait(form, 2, None)
        return 0, 'WORK', head + work(
            'прочитай документы запроса (%s) и заполни файл %s: строка «поле | значение | файл:место | основа». '
            'Не нашёл — оставь пустым. Потом выполни %s put %s' % (
                ', '.join(d['name'] for d in form['source_documents']), show(inq(ref, 'извлечение.md')), CMD, ref))
    qs = questions(form)
    open_qs = qs and not form.get('force_words')
    if qs and not form.get('questions_sent_at') and not form.get('hard_disqualifier_stopped'):
        set_wait(form, 4, 'человек: точка 1 — отправить вопросы заказчику')
        form['asked'] = {'what': 'gate1'}
        pis = VP.formaty_na_diske(VP.imya_pisma(ref))
        text = ('Письмо с вопросами заказчику — черновик, отправляете вы сами%s:\n\n%s\nОтправили? Ответьте '
                '«отправил» и назовите себя — имя и фамилию.' % (
                    ' (в папке «Документы», раздел «КП»: %s)' % pis if pis else '', form['open_questions']))
        form['asked']['hash'] = C.digest(text)
        return 0, 'GATE1', head + ask(text, 'Ответ человека запиши в .backlog/vvod/otvet.txt, имя — в '
                                            '.backlog/vvod/kto.txt и выполни %s confirm %s answer=@otvet by=@kto'
                                      % (CMD, ref))
    for ln in form['line_items']:
        if ln['line_bid_decision'] == 'draft':
            set_wait(form, 5, 'человек: точка 2 — браться или нет, позиция %d' % ln['line_no'])
            text = gate2_text(form, ln)
            form['asked'] = {'what': 'gate2', 'line': ln['line_no'], 'hash': C.digest(text)}
            return 0, 'GATE2', head + ask(text, 'Ответ запиши в .backlog/vvod/otvet.txt, имя — в .backlog/vvod/kto.txt '
                                                'и выполни %s confirm %s answer=@otvet by=@kto' % (CMD, ref))
    lines = [ln for ln in form['line_items'] if quotable(ln)]
    if not lines:
        form['closed'] = C.now().date().isoformat()
        set_wait(form, 5, None)
        return 0, 'DECLINED', head + say('По запросу %s решено не браться ни за одну позицию. Запрос закрыт.' % ref)
    if open_qs:
        nums = ', '.join(str(q['no']) for q in qs)
        set_wait(form, 6, 'заказчик: ответы на вопросы %s' % nums)
        return 0, 'PAUSE', head + say(
            'Ждём ответов заказчика на %s %s. Пришлёт ответ — покажите его мне. Считать КП, не дожидаясь '
            'ответов, буду только по вашему слову «считать с исключениями».' % (
                'вопрос' if len(qs) == 1 else 'вопросы', nums),
            'Ответ заказчика — %s reply %s <файл>. Человек сказал «считать с исключениями» — его слова в '
            '.backlog/vvod/slova.txt, имя в .backlog/vvod/kto.txt и %s proceed %s words=@slova by=@kto' % (
                CMD, ref, CMD, ref))
    found, meta = inputs()
    if meta is None:
        set_wait(form, 6, 'человек: где выгрузки техпроцесса, факта и цен')
        return 0, 'INPUTS', head + ask(
            'Для расчёта нужны выгрузки из учётной системы: техпроцесс (операции, Тпз и Тшт), факт закрытых заказов, '
            'нормы расхода, цены закупки материалов и услуг с номером и датой документа, загрузка цеха, контрагенты. '
            'В какой папке они лежат? Если выгрузок нет — так и скажите.',
            'Папку передай командой %s inputs <папка>; выгрузок нет — %s inputs нет' % (CMD, CMD))
    for ln in lines:
        est = load(inq(ref, 'оценка-%d.json' % ln['line_no']), need=EST_NEED)
        if not est or (est.get('drawing_revision_priced_to') != ln.get('revision') and est['geometry_path'] != 'A'):
            set_wait(form, 7, None)
            return 0, 'WORK', head + work('выполни %s estimate %s line=%d' % (CMD, ref, ln['line_no']))
        for s in ln['specs']:
            if s.get('confirmed') is None:
                set_wait(form, 8, 'человек: допуск %d, позиция %d' % (s['no'], ln['line_no']))
                text = ('Допуск %d (позиция %d), прочитан с документа %s: %s. Прочитан верно? Ответьте «да» или '
                        '«нет» и назовите себя.' % (s['no'], ln['line_no'], s['source_ref'], s['as_read']))
                form['asked'] = {'what': 'tol', 'line': ln['line_no'], 'no': s['no'], 'hash': C.digest(text)}
                return 0, 'TOLERANCE', head + ask(text, 'Ответ — в .backlog/vvod/otvet.txt, имя — в .backlog/vvod/'
                                                        'kto.txt, затем %s confirm %s answer=@otvet by=@kto'
                                                  % (CMD, ref))
            if s['confirmed'].get('rejected'):
                set_wait(form, 2, None)
                return 0, 'WORK', head + work(
                    'допуск %d отклонён человеком. Спроси его, как прочитать верно, исправь строку допуска в %s и '
                    'выполни %s put %s' % (s['no'], show(inq(ref, 'извлечение.md')), CMD, ref))
        if est['approval']['status'] == 'draft':
            set_wait(form, 8, 'человек: точка 3 — оценка операций, позиция %d' % ln['line_no'])
            text = E.show(est) + '\nОценка операций верна? «Да» не утверждает часы и не покрывает новое изменение ' \
                                 'чертежа. Ответьте «да» или «нет» и назовите себя.'
            form['asked'] = {'what': 'gate3', 'line': ln['line_no'], 'hash': C.digest(text)}
            return 0, 'GATE3', head + ask(text, 'Ответ — в .backlog/vvod/otvet.txt, имя — в .backlog/vvod/kto.txt, '
                                                'затем %s confirm %s answer=@otvet by=@kto' % (CMD, ref))
        if est['approval']['status'] == 'declined':
            set_wait(form, 7, None)
            return 0, 'WORK', head + work(
                'оценка позиции %d отклонена. Спроси человека, что исправить, исправь %s и выполни %s estimate %s '
                'line=%d' % (ln['line_no'], show(inq(ref, 'оценка-%d.md' % ln['line_no'])), CMD, ref, ln['line_no']))
    kp = load(inq(ref, 'кп.json'), need=KP_NEED)
    if not kp or not kp['revisions']:
        set_wait(form, 9, None)
        return 0, 'WORK', head + work('выполни %s quote %s' % (CMD, ref))
    rev = kp['revisions'][-1]
    rel = released_rev(kp)
    if rel and rel.get('refused') and not rel.get('ordered'):
        x = rel['refused']
        form['closed'] = form.get('closed') or C.now().date().isoformat()
        set_wait(form, 12, None)
        return 0, 'REFUSED', head + say(
            'Заказчик отказался от КП: редакция %d — записал %s, %s%s. Ожидаемой выручки по этому КП больше нет. '
            'Запрос закрыт.' % (rel['rev'], x['by'], x['at'][:10], ('; причина: %s' % x['reason'])
                                 if x.get('reason') else ''))
    if rel and rel.get('ordered'):
        x = rel['ordered']
        set_wait(form, 12, None)
        return 0, 'ORDER', head + say(
            'Заказ по КП получен: редакция %d, позиция %d, %s %s — записал %s, %s. Запрос до КП доведён.' % (
                rel['rev'], x['line'], C.fmt(x['qty']), x['uom'], x['by'], x['at'][:10]))
    if rev.get('need_hours'):
        return hours_question(form, rev, head)
    priced = [b for ln in rev['lines'] for b in ln.get('breaks') or [] if b['price_unit_rub'] is not None]
    if not priced:
        why = sorted({x for ln in rev['lines'] for b in ln.get('breaks') or [] for x in b['blocked']})
        set_wait(form, 10, 'человек: ставки или цены для расчёта')
        ent_cmd = enterprise_command() if enterprise() else None
        return 0, 'NOPRICE', head + say(
            'Цены нет ни по одной позиции: %s. КП не выпускается. Цену не придумываю.' % '; '.join(why),
            'Ставки — в %s (с датой, источником и сроком), цены — в выгрузке цен. Потом %s quote %s' % (
                ('общем профиле предприятия: %s set rate.<вид>=… (вид: labor, overhead, vat; правило прибыли — '
                 'margin.kind и margin.value вместе)' % ent_cmd if ent_cmd else
                 'общем профиле предприятия (%s)' % NO_ENT_PROG) if enterprise() else show(path_in('rates.json')),
                CMD, ref))
    kp_path = inq(ref, 'КП-ред%d.md' % rev['rev'])
    if not rev['check']['ok'] or rev['check']['hash'] != C.digest(read_file(kp_path)):
        set_wait(form, 11, None)
        return 0, 'WORK', head + work(
            'КП %s не прошло проверку перед отправкой или изменено после неё. Находки: %s. %s' % (
                show(kp_path), '; '.join(rev['check'].get('found') or ['изменено']), FIX_KP % (CMD, ref)))
    if not rev.get('released'):
        set_wait(form, 11, 'человек: точка 4 — выпуск КП, редакция %d' % rev['rev'])
        text = '%sКП, редакция %d, целиком:\n\n%s\nВнутренняя калькуляция заказчику не уходит.%s%s\nВыпускаете ' \
               'эту редакцию? Отправляете её вы сами. Ответьте «да» или «нет» и назовите себя.' % (
                   (rev['freshness'] + '\n') if rev.get('freshness') else '',
                   rev['rev'], read_file(kp_path).strip(), dokumenty_slovami(ref, rev['rev']),
                   ('\nВнимание: ' + '; '.join(rev['warnings']) + '.') if rev.get('warnings') else '')
        form['asked'] = {'what': 'gate4', 'rev': rev['rev'], 'hash': C.digest(text)}
        return 0, 'GATE4', head + ask(text, 'Ответ — в .backlog/vvod/otvet.txt, имя — в .backlog/vvod/kto.txt, затем '
                                            '%s confirm %s answer=@otvet by=@kto' % (CMD, ref))
    set_wait(form, 12, 'заказчик: ответ на КП, редакция %d' % rev['rev'])
    return 0, 'DONE', head + say(
        'КП, редакция %d, выпустил %s. Отправляете его вы сами.%s Попросит заказчик другую цену или количество — '
        'сделаю новую редакцию того же КП; придёт новое изменение чертежа — заново оценим операции.' % (
            rev['rev'], rev['released']['by'], dokumenty_slovami(ref, rev['rev'])),
        'Ответ заказчика на КП: его слова дословно — в .backlog/vvod/zapros.txt, причину изменения со слов человека — '
        'в .backlog/vvod/prichina.txt, затем %s revise %s request=@zapros reason=@prichina [qty=…] [margin=…]. '
        'Человек сказал, что заказ получен, — спроси, какое количество заказано, если не сказал; его слова — в '
        '.backlog/vvod/slova.txt, имя — в .backlog/vvod/kto.txt, затем %s order %s qty=<количество> words=@slova '
        'by=@kto [line=<N>] [at=<когда получен>]' % (CMD, ref, CMD, ref))


FIX_KP = ('Внутреннее убери из блока КП (калькуляцию не трогай). Цены и суммы в КП — только как в калькуляции: '
          'верни их; другая цена — не правка файла, а новая редакция по слову человека (revise). Потом выполни '
          '%s check %s')


def hours_question(form, rev, head):
    line, op = rev['need_hours'][0]
    set_wait(form, 9, 'человек: оценка часов, позиция %d, операция %s' % (line, op))
    rec = next((o for ln in rev['lines'] if ln['line_no'] == line for o in ln.get('ops') or [] if o['op'] == op), {})
    where = rec.get('searched') or []
    return 0, 'HOURS', head + ask(
        'Для операции %s (позиция %d) норм времени не нашёл%s. Нужна ваша оценка: '
        'наладка — часов на партию, штучное — минут на штуку. И кто её уточнит и когда (например, «технолог по первой '
        'партии»). Назовите себя.' % (op, line, (' — искал: ' + '; '.join(where)) if where else ''),
        'Ответы передай: %s hand-hours %s line=%d op=%s tpz=<часы> tsht=<минуты> refine=@utochnit by=@kto (кто '
        'уточнит — в .backlog/vvod/utochnit.txt), затем %s quote %s' % (CMD, form['ref'], line, op, CMD, form['ref']))


# ---------------------------------------------------------------- команды: запрос

def cmd_new(args):
    o, rest = kv(args)
    if not rest:
        raise Stop(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: нужно «new <папка с документами запроса>».')
    folder = rest[0]
    if not os.path.isdir(folder):
        raise Stop(12, 'FILE', 'КОМАНДА НЕ ПРОШЛА: нет папки %s.' % folder)
    not_records(folder, 'папка документов запроса')
    ref = o.get('ref') or re.sub(r'[^\w.-]+', '-', os.path.basename(os.path.abspath(folder))).strip('-.')
    if not ref_ok(ref):
        raise refuse('номер запроса «%s» не годится: он становится именем папки, поэтому в нём только буквы, цифры, '
                     'точка, дефис и подчёркивание — без косых черт, пробелов и «..», до 64 знаков. Например, '
                     '«118/2026» — пиши «118-2026»: ref=<номер>.' % ref)
    old = load(inq(ref, 'форма.json'), need=FORM_NEED)
    if old and old.get('security_marking') in (None, 'нет'):
        raise refuse('запрос «%s» уже заведён — продолжай его: %s status %s. Новый запрос взамен прежнего — '
                     'другой номер и supersedes=%s' % (ref, CMD, ref, ref))
    names = [n for n in sorted(os.listdir(folder)) if os.path.isfile(os.path.join(folder, n))
             and not n.startswith(('.', '~$'))]
    if not names:
        raise refuse('в папке %s нет документов.' % folder)
    docs = [{'name': n, 'type': os.path.splitext(n)[1].lstrip('.').lower() or 'файл',
             'lines': len((I.read_text(os.path.join(folder, n)) or '').splitlines()) or None,
             'path': os.path.abspath(os.path.join(folder, n))} for n in names]
    prof = profile()
    received, guessed = C.moment(o.get('received'), zone())
    form = {'contract': 'intake-form', 'contract_version': I.CONTRACT_VERSION, 'site': (prof or {}).get('site'),
            'ref': ref, 'received_at': received or now_iso(), 'source_documents': docs, 'answers_received': [],
            'supersedes_rfq': o.get('supersedes'), 'inquiry_state': 'open', 'bid_decision_state': 'draft',
            'bid_decision_by': None, 'bid_decision_at': None, 'bid_decision_basis': None, 'bid_decision_reset': None,
            'questions_sent_at': None, 'questions_sent_by': None, 'gates_passed': [], 'step': 1,
            'paused_at_step': None, 'waiting_on': None, 'line_items': [], 'missing_register': [],
            'ambiguous_register': [], 'security_marking': None}
    notes = []
    if not received:
        notes.append('Время поступления — время заведения запроса; другое — received=<время>.')
    elif guessed:
        notes.append('У времени поступления нет пояса — взят пояс площадки.')
    if not form['site']:
        notes.append(site_missing())
    hits = I.scan_marking(folder, names)
    if hits:
        form['security_marking'] = 'гостайна' if any('тайн' in h[1].lower() or 'екрет' in h[1].lower()
                                                     for h in hits) else 'ДСП'
        form['marking_found'] = ', '.join('%s — «%s»' % h for h in hits)
        if (prof or {}).get('restricted_allowed'):
            ra = prof['restricted_allowed']
            form['restricted_allowed'] = ra
            notes.append('Гриф найден (%s); работа разрешена профилем: %s, %s.' % (
                form['marking_found'], ra.get('by'), ra.get('at')))
    if o.get('supersedes'):
        prev = load(inq(o['supersedes'], 'форма.json'), need=FORM_NEED)
        if not prev:
            raise refuse('прежнего запроса «%s» нет.' % o['supersedes'])
        prev['inquiry_state'] = 'superseded'
        prev['closed'] = C.now().date().isoformat()
        save_form(prev)
        notes.append('Запрос %s заменён этим — его КП не считается.' % o['supersedes'])
    tpl = inq(ref, 'извлечение.md')
    if not os.path.isfile(tpl) or o.get('supersedes'):
        write_text(tpl, I.template(2))
    form['step'] = 2
    code, word, text = flow(form, ' '.join(notes))
    save_form(form)
    return answer(code, word, text)


def cmd_put(args):
    o, rest = kv(args)
    form = form_of(rest[0] if rest else None)
    if form.get('security_marking') not in (None, 'нет') and not form.get('restricted_allowed'):
        code, word, text = flow(form)
        return answer(code, word, text)
    p = inq(form['ref'], 'извлечение.md')
    if not os.path.isfile(p):
        raise Stop(12, 'FILE', 'КОМАНДА НЕ ПРОШЛА: нет файла %s — заполни его по заготовке.' % show(p))
    docs = {d['name']: d for d in form['source_documents']}
    answers = {a['file'] for a in form.get('answers_received', [])}
    folder = os.path.dirname(form['source_documents'][0]['path'])
    rows, errors = I.parse(read_file(p), docs, answers, folder)
    if errors:
        raise refuse('извлечение не принято:\n- ' + '\n- '.join(errors) + '\nИсправь %s и повтори %s put %s'
                     % (show(p), CMD, form['ref']))
    data = I.build(rows, form)
    errs = I.validate(data)
    if errs:
        raise refuse('форма не пишется:\n- ' + '\n- '.join(errs))
    prof = profile()
    keep = {k: form.get(k) for k in ('contract', 'contract_version', 'site', 'ref', 'received_at', 'source_documents',
                                     'answers_received', 'supersedes_rfq', 'inquiry_state', 'bid_decision_state',
                                     'bid_decision_by', 'bid_decision_at', 'bid_decision_basis', 'questions_sent_at',
                                     'questions_sent_by', 'gates_passed', 'force_words', 'restricted_allowed')}
    form = dict(data, **keep)
    form['bid_decision_reset'] = None
    form['term_clashes'] = I.term_clashes(form, capabilities(prof))
    found, meta = inputs()
    received = C.date(form['received_at'])
    where = dict(history_where(found, meta), caps=None if capabilities(prof) else caps_missing())
    I.score(form, capabilities(prof), received, history(found), where)
    reset_on_change(form)
    form['open_questions'] = I.letter(form)
    form['put_at'] = now_iso()
    if form['open_questions']:
        write_text(inq(form['ref'], 'письмо-вопросы.md'), 'ЧЕРНОВИК — отправляет человек сам.\n\n' +
                   form['open_questions'])
        VP.vypustit(VP.pismo_doc(form, prof, enterprise(), segodnya(), [q['question'] for q in questions(form)]),
                    VP.imya_pisma(form['ref']), ('html', 'pdf', 'docx'))
    msg = ['Запрос %s разобран.' % form['ref']]
    if form.get('procedure_note'):
        msg.append(form['procedure_note'] + '.')
    if form['procedure'] in ('223', '44'):
        msg.append('Закупка по %s-ФЗ ведётся вручную: заявку на площадке готовит и подаёт человек; %s.' % (
            form['procedure'], 'НМЦ — %s' % C.rub(form['nmc']['amount']) if form.get('nmc') else 'НМЦ не указана'))
    if form['hard_disqualifier_stopped']:
        msg.append('Ни одну позицию сделать нельзя: %s. Вопросы заказчику не готовлю.' % '; '.join(
            '%s — запрошено %s, у нас %s' % (v['constraint'], v['requested'], v['capability'])
            for v in form['constraint_violations'] if v['hard']))
    nm = len(form['missing_register'])
    na = len(form['ambiguous_register'])
    msg.append('В запросе не сказано: %d, сказано по-разному: %d. Рекомендация%s — %s.' % (
        nm, na, ' предварительная' if form['recommendation_provisional'] else '',
        REC_WORDS.get(form['recommendation'], form['recommendation'])))
    code, word, text = flow(form, say(' '.join(msg), 'Потом сделай следующее:'))
    save_form(form)
    return answer(code, word, text)


def reset_on_change(form):
    """«Да» покрывает показанное: рекомендация строки изменилась — её решение снова draft, точка 2 заново."""
    basis = (form.get('bid_decision_basis') or {}).get('lines') or {}
    changed = []
    for ln in form['line_items']:
        was = basis.get(str(ln['line_no']))
        ln.pop('reset', None)
        if ln['line_bid_decision'] == 'confirmed' and was and was != ln['line_recommendation']:
            ln['line_bid_decision'] = 'draft'
            ln['reset'] = True
            changed.append('позиция %d: было %s, стало %s' % (ln['line_no'], REC_WORDS.get(was, was),
                                                              REC_WORDS.get(ln['line_recommendation'])))
    if changed:
        form['bid_decision_reset'] = '%s — %s' % (now_iso(), '; '.join(changed))
        form['bid_decision_state'] = 'draft'
        form['gates_passed'] = [g for g in form['gates_passed'] if not (g['gate'] == 2 and any(
            ln.get('reset') and ln['line_no'] == g.get('line') for ln in form['line_items']))]


def cmd_reply(args):
    o, rest = kv(args)
    form = form_of(rest[0] if rest else None)
    if len(rest) < 2 or not os.path.isfile(rest[1]):
        raise Stop(12, 'FILE', 'КОМАНДА НЕ ПРОШЛА: нужно «reply %s <файл ответа заказчика>», файл должен быть.' %
                   form['ref'])
    not_records(rest[1], 'ответ заказчика')
    name = os.path.basename(rest[1])
    folder = os.path.dirname(form['source_documents'][0]['path'])
    dst = os.path.join(folder, name)
    if os.path.abspath(rest[1]) != os.path.abspath(dst):
        if os.path.exists(dst):
            raise refuse('в папке запроса уже есть файл %s — переименуй ответ.' % name)
        shutil.copyfile(rest[1], dst)
    form['source_documents'].append({'name': name, 'type': 'ответ', 'lines': None, 'path': os.path.abspath(dst)})
    form['answers_received'].append({'file': name, 'at': now_iso()})
    set_wait(form, 2, None)
    save_form(form)
    return answer(0, 'WORK', work(
        'прочитай ответ заказчика %s и допиши в %s строки с тем, что он ответил, источник — «%s:место». Прежние строки '
        'не удаляй: ответ главнее. Потом выполни %s put %s' % (name, show(inq(form['ref'], 'извлечение.md')), name,
                                                              CMD, form['ref'])))


def cmd_proceed(args):
    o, rest = kv(args)
    form = form_of(rest[0] if rest else None)
    words = o.get('words', '')
    t = C.bare(words)
    if 'с исключениями' not in t or re.search(r'\bне\s+(?:считать|считай|надо|нужно|стоит)\b|\bнет\b|\bно\b|'
                                               r'\bесли\b|\bтолько\b|\bпока\b|\?', t):
        raise refuse('«%s» — не слово «считать с исключениями»: считать без ответов заказчика можно только по прямым '
                     'словам человека, без «но», «если», «только» и отказа; «продолжай» и «давай» — не они. Спроси: '
                     '«Считать КП без ответов заказчика, с вопросами в исключениях?»' % words)
    by = kto(o, 'кто сказал считать с исключениями')
    form['force_words'] = {'words': words, 'by': by, 'at': now_iso()}
    code, word, text = flow(form)
    save_form(form)
    return answer(code, word, text)


def parse_answer(text):
    """'yes' — только голое слово согласия; 'no' — голое слово отказа; 'generic' — «продолжай» и подобное;
    всё остальное (хвост после «да», сомнение, вопрос, отказ с оговоркой) — None: спросить снова."""
    v = C.soglasie(text, YES, NO)
    if v:
        return v
    t = re.sub(r'[!.,]', ' ', C.bare(text))
    t = re.sub(r'\s+', ' ', t).strip()
    if t and (t in GENERIC or any(t.startswith(g + ' ') for g in GENERIC)):
        return 'generic'
    return None


SPROSI_DA_NET = 'Спроси человека снова: «Ответьте «да» или «нет»».'


def cmd_confirm(args):
    o, rest = kv(args)
    form = form_of(rest[0] if rest else None)
    asked = form.get('asked')
    if not asked:
        raise refuse('сейчас вопроса человеку нет. Выполни %s status %s и сделай, что в ответе.' % (CMD, form['ref']))
    if 'answer' not in o:
        raise refuse('нет ответа человека: answer=@otvet (его слова дословно в .backlog/vvod/otvet.txt).')
    verdict = parse_answer(o['answer'])
    if verdict == 'generic':
        raise refuse('«%s» — не согласие и не отказ: так двигают работу, но не отвечают на вопрос. Ничего не '
                     'записано. %s' % (o['answer'], SPROSI_DA_NET))
    if verdict is None:
        raise refuse('ответ «%s» — не «да» и не «нет»: согласие — только «да» без оговорок, а «да, но…», «наверное '
                     'да», «да нет» и отказ с причиной — не согласие. Ничего не записано. Если человек просит '
                     'изменить — это не ответ на вопрос: выполни его просьбу и задай вопрос заново. Иначе %s' % (
                         o['answer'], SPROSI_DA_NET[0].lower() + SPROSI_DA_NET[1:]))
    by = kto(o)
    current = dict(form)
    flow(current)
    if not current.get('asked') or current['asked'] != asked:
        raise refuse('показанное изменилось с тех пор, как вопрос задан. Выполни %s status %s и задай вопрос заново.'
                     % (CMD, form['ref']))
    at = now_iso()
    if o.get('at'):
        at = C.moment_ne_pozzhe(o['at'], zone()) or at
    what = asked['what']
    yes = verdict == 'yes'
    if what == 'gate1':
        if not yes:
            raise refuse('письмо не отправлено — точка 1 не пройдена. Спроси человека, что исправить в вопросах.')
        form['questions_sent_at'], form['questions_sent_by'] = at, by
        form['gates_passed'].append({'gate': 1, 'line': None, 'by': by, 'at': at})
    elif what == 'gate2':
        ln = next(x for x in form['line_items'] if x['line_no'] == asked['line'])
        ln['line_bid_decision'] = 'confirmed' if yes else 'declined'
        ln.pop('reset', None)
        form['gates_passed'].append({'gate': 2, 'line': ln['line_no'], 'by': by, 'at': at,
                                     'decision': ln['line_bid_decision']})
        if all(x['line_bid_decision'] != 'draft' for x in form['line_items']):
            form['bid_decision_state'] = 'confirmed' if any(x['line_bid_decision'] == 'confirmed'
                                                            for x in form['line_items']) else 'declined'
            form['bid_decision_by'], form['bid_decision_at'] = by, at
            form['bid_decision_basis'] = {'recommendation': form['recommendation'], 'lines': {
                str(x['line_no']): x['line_recommendation'] for x in form['line_items']}}
    elif what == 'tol':
        ln = next(x for x in form['line_items'] if x['line_no'] == asked['line'])
        s = next(x for x in ln['specs'] if x['no'] == asked['no'])
        s['confirmed'] = {'by': by, 'at': at} if yes else {'rejected': True, 'by': by, 'at': at}
    elif what == 'gate3':
        p = inq(form['ref'], 'оценка-%d.json' % asked['line'])
        est = load(p, need=EST_NEED)
        est['approval'] = {'status': 'confirmed' if yes else 'declined', 'by': by, 'at': at}
        save(p, est)
        if yes:
            form['gates_passed'].append({'gate': 3, 'line': asked['line'], 'by': by, 'at': at})
    elif what == 'gate4':
        kp = load(inq(form['ref'], 'кп.json'), need=KP_NEED)
        rev = kp['revisions'][-1]
        if not yes:
            rev['declined_by'] = {'by': by, 'at': at}
            save(inq(form['ref'], 'кп.json'), kp)
            raise Stop(0, 'NOTRELEASED', say('КП, редакция %d, не выпущено (%s). Скажите, что изменить.' % (
                rev['rev'], by), 'Правка цены по слову человека — revise; правка текста КП — исправь файл и check.'))
        rev['released'] = {'by': by, 'at': at}
        save(inq(form['ref'], 'кп.json'), kp)
        write_effect(form, kp)
        form['gates_passed'].append({'gate': 4, 'line': None, 'by': by, 'at': at, 'rev': rev['rev']})
    code, word, text = flow(form, 'Записано: %s, %s.' % ('да' if yes else 'нет', by))
    save_form(form)
    return answer(code, word, text)


# ---------------------------------------------------------------- команды: расчёт

def cmd_inputs(args):
    o, rest = kv(args)
    if not rest:
        raise Stop(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: нужно «inputs <папка с выгрузками>» или «inputs нет».')
    if C.norm_key(rest[0]) == 'нет':
        save(path_in('входы.json'), {'folder': None, 'at': now_iso()})
        return answer(0, 'OK', say('Выгрузок нет: нормы времени — только из оценки человека, цены материалов посчитать '
                                   'нельзя, срок по загрузке не проверяется.', 'Выполни %s status' % CMD))
    folder = os.path.abspath(rest[0])
    if not os.path.isdir(folder):
        raise Stop(12, 'FILE', 'КОМАНДА НЕ ПРОШЛА: нет папки %s.' % rest[0])
    not_records(folder, 'папка выгрузок')
    found, unknown = TB.scan(folder)
    disputed_stop(found, folder)
    save(path_in('входы.json'), {'folder': folder, 'at': now_iso(), 'files': {k: v['file'] for k, v in found.items()}})
    lines = ['Выгрузки узнаны: %s.' % ('; '.join('%s — %s' % (TB.TITLES[k], v['file']) for k, v in found.items())
                                       or 'ни одной')]
    missing = [TB.TITLES[k] for k, _ in TB.KINDS if k not in found]
    if missing:
        lines.append('Нет: %s.' % ', '.join(missing))
    if unknown:
        lines.append('Не учтены: %s.' % '; '.join(unknown))
    return answer(0, 'OK', say(' '.join(lines), 'Выполни %s status' % CMD))


def cmd_estimate(args):
    o, rest = kv(args)
    form = form_of(rest[0] if rest else None)
    n = int(C.num(o.get('line')) or 0)
    ln = next((x for x in form['line_items'] if x['line_no'] == n), None)
    if not ln:
        raise refuse('нет позиции line=%s в запросе.' % o.get('line'))
    if not quotable(ln):
        raise refuse('по позиции %d нет решения «браться» (точка 2) — оценку операций не строю.' % n)
    if ln['geometry_path'] == 'none' or E.path_for(ln['geometry_path'])[0] == 'none':
        raise refuse('у позиции %d нет чертежа и текста (путь %s): цена — по техпроцессу и факту или вопрос '
                     'заказчику. Оценки операций нет.' % (n, ln['geometry_path']))
    found, _ = inputs()
    md = inq(form['ref'], 'оценка-%d.md' % n)
    cur = E.current_routing(ln, found.get('routing'))['current']
    if cur and not os.path.isfile(md):
        est = E.from_routing(ln, form, form.get('site'), found['routing'], found.get('norms'))
    else:
        if not os.path.isfile(md):
            write_text(md, E.template(ln, form))
            return answer(0, 'WORK', work(
                'техпроцесса изменения %s нет — оценка операций вручную с чертежа. Заполни %s: элементы уже '
                'выписаны из формы, допиши заготовку, норму расхода, базы и операции. Часов не пиши. Потом выполни '
                '%s estimate %s line=%d' % (ln.get('revision') or '—', show(md), CMD, form['ref'], n)))
        est = E.parse(read_file(md), ln, form, form.get('site'))
    old = load(inq(form['ref'], 'оценка-%d.json' % n), need=EST_NEED)
    text = E.show(est)
    est['shown_hash'] = C.digest(text)
    if old and old.get('shown_hash') == est['shown_hash'] and old['approval']['status'] != 'draft':
        est['approval'] = old['approval']
    est['shown_at'] = now_iso()
    save(inq(form['ref'], 'оценка-%d.json' % n), est)
    code, word, text = flow(form, 'Оценка операций записана: %s.' % show(inq(form['ref'], 'оценка-%d.json' % n)))
    save_form(form)
    return answer(code, word, text)


def cmd_hand_hours(args):
    o, rest = kv(args)
    form = form_of(rest[0] if rest else None)
    n, op = int(C.num(o.get('line')) or 0), (o.get('op') or '').strip()
    tpz, tsht = C.num(o.get('tpz')), C.num(o.get('tsht'))
    if not op or tpz is None or tsht is None:
        raise refuse('нужно line=<N> op=<номер операции> tpz=<наладка, ч> tsht=<штучное, мин>.')
    if not (o.get('refine') or '').strip():
        raise refuse('оценка человека без того, кто её уточнит, не принимается: refine=@utochnit.')
    by = kto(o, 'кто оценил')
    p = inq(form['ref'], 'часы-%d.json' % n)
    hand = load(p, {})
    hand[op] = {'tpz_h': tpz, 'tsht_min': tsht, 'by': by, 'refine': o['refine'], 'at': now_iso()}
    save(p, hand)
    return answer(0, 'OK', work('выполни %s quote %s' % (CMD, form['ref'])))


def others_names(form, found, prof):
    names = set()
    for r in (found.get('parties') or {}).get('rows', []):
        names.add(r.get('наименование'))
    for r in (found.get('prices') or {}).get('rows', []):
        names.add(r.get('поставщик'))
    names.update(VY.imena(VY.sobytiya(form['ref'])))
    for n in (prof or {}).get('customers') or []:
        names.add(n)
    base = os.path.join(data_dir(), 'запросы')
    if os.path.isdir(base):
        for d in os.listdir(base):
            f = load(os.path.join(base, d, 'форма.json'), need=FORM_NEED)
            if f and f.get('customer'):
                names.add(f['customer'])
    return sorted(n for n in names if n)


def build_rev(form, kp, lines_ops, prof, rts, found, today, margin_override=None):
    rev = {'rev': len(kp['revisions']) + 1, 'at': now_iso(), 'lines': [], 'warnings': []}
    found = dict(found, awards=VY.sobytiya(form['ref']))   # выбор закупщика по сторонним операциям (supplier-bid)
    for ln in form['line_items']:
        item = {'line_no': ln['line_no'], 'description': ln.get('description'), 'part_number': ln.get('part_number'),
                'revision': ln.get('revision'), 'material': ln.get('material'), 'path': ln['geometry_path'],
                'basis_docs': sorted({g['name'] for g in ln.get('geometry_inputs') or []}),
                'specs': [s for s in ln['specs'] if s.get('confirmed') and not s['confirmed'].get('rejected')]}
        if ln['line_bid_decision'] == 'declined':
            item['not_quoted'] = 'по решению предприятия'
            rev['lines'].append(item)
            continue
        if ln['line_no'] not in lines_ops:
            continue
        if not ln.get('quantities') or not ln.get('material'):
            item['not_quoted'] = 'нет %s' % ('количества' if not ln.get('quantities') else 'материала')
            rev['lines'].append(item)
            continue
        est, ops = lines_ops[ln['line_no']]
        item['ops'] = ops
        item['estimate_state'] = '%s, подтверждена %s' % (est['origin'], est['approval'].get('by'))
        item['breaks'] = CO.calc_line(ln, est, ops, found, rts, prof, form['customer'], today, margin_override)
        item['exclusions'] = []
        for v in form.get('constraint_violations', []):
            if v['line_no'] == ln['line_no']:
                item['exclusions'].append('Не выполним: %s — запрошено %s, у нас %s' % (
                    v['constraint'], v['requested'], v['capability']))
        for q in questions(form):
            if q['line_no'] in (None, ln['line_no']):
                item['exclusions'].append('Без ответа заказчика (вопрос %d): %s' % (q['no'], q['question']))
        item['open_for_customer'] = ['Без ответа на вопрос %d нашего письма: %s.' % (
            q['no'], q.get('question_kp') or q['question'].rstrip('?.')) for q in questions(form)
            if q['line_no'] in (None, ln['line_no'])] if form.get('force_words') else []
        req = []
        if ln.get('required_delivery'):
            req = [C.date(ln['required_delivery'])]
        else:
            for a in form['ambiguous_register']:
                if a['line_no'] == ln['line_no'] and a['field'] == 'required_delivery':
                    req = [C.date(v['value']) for v in a['values_found'] if C.date(v['value'])]
        for b in item['breaks']:
            if b['price_unit_rub'] is None:
                continue
            fin, txt = CO.finish_date(ops, b['qty'], found, prof or {}, today, b['outside'])
            b['finish_date'] = fin.isoformat() if fin else None
            b['date_text'] = txt
            b['verdict'] = CO.verdict(fin, req)
            if b['verdict'] and b['verdict'].startswith('не выдерживаем'):
                rev['warnings'].append('%s шт: срок %s' % (C.fmt(b['qty']), b['verdict']))
            if fin is None and req and any(o.get('work_center_missing') for o in ops):
                w = 'позиция %d: срока в КП нет — %s' % (ln['line_no'], txt)
                if w not in rev['warnings']:
                    rev['warnings'].append(w)
            nmc = form.get('nmc')
            if form.get('procedure') in ('223', '44') and nmc and nmc.get('amount'):
                cmp = b['total_with_vat_rub'] if nmc.get('vat') != 'без НДС' else b['price_total_rub']
                if cmp > nmc['amount']:
                    rev['warnings'].append('%s шт: цена выше НМЦ — по %s-ФЗ такое КП не подаётся' % (
                        C.fmt(b['qty']), form['procedure']))
            for lbl in b.get('labels', []):
                if lbl not in rev['warnings']:
                    rev['warnings'].append(lbl)
        rev['lines'].append(item)
    return rev


def emit(form, kp, rev, prof, rts, found, threshold):
    ref = form['ref']
    today = segodnya()
    fresh = DOC.freshness(rev, table_dates(found), rts, today,
                          (prof or {}).get('material_price_max_age_days') or CO.DEFAULT_PRICE_AGE)
    rev['freshness'] = fresh
    kp_text = DOC.kp(form, rev, prof, today)
    labels = sorted({x for ln in rev['lines'] for b in ln.get('breaks') or [] for x in b.get('labels', [])})
    states = {'confirmed': 'подтверждена', 'placeholder': 'условное значение, не подтверждено'}
    rates_note = '; '.join('%s — %s' % (CO.TITLES[k], states.get((rts.get(k) or {}).get('state'), 'не задана'))
                           for k in ('labor', 'overhead', 'margin', 'vat')) + ('; ' + '; '.join(labels) if labels
                                                                                else '')
    write_text(inq(ref, 'КП-ред%d.md' % rev['rev']), kp_text)
    calc_text = DOC.internal(form, rev, rates_note, threshold, fresh)
    write_text(inq(ref, 'калькуляция-ред%d.md' % rev['rev']), calc_text)
    run_check(form, rev, kp_text, rts, found, prof)
    return vypusk_kp(form, rev, prof), VP.vypustit(VP.kalk_doc(form, rev, calc_text), VP.imya_kalk(ref, rev['rev']),
                                                   ('html', 'pdf'))


def vypusk_kp(form, rev, prof):
    """КП для людей — в «Документы/КП»: HTML, PDF, DOCX. Вид собирается из записи редакции, не из текста файла."""
    return VP.vypustit(VP.kp_doc(form, rev, prof, enterprise(), segodnya()), VP.imya_kp(form['ref'], rev['rev']),
                       ('html', 'pdf', 'docx'))


def dokumenty_slovami(ref, rev_no):
    kp = VP.formaty_na_diske(VP.imya_kp(ref, rev_no))
    kalk = VP.formaty_na_diske(VP.imya_kalk(ref, rev_no))
    if not kp:
        return ''
    return ' КП — в папке «Документы», раздел «КП»: %s.%s' % (kp, ' Калькуляция — там же: %s.' % kalk if kalk else '')


def run_check(form, rev, kp_text, rts, found, prof):
    path_a = any(ln['path'] == 'A' for ln in rev['lines'] if ln.get('breaks'))
    res = O.check(kp_text, rev, rts, form['customer'], others_names(form, found, prof), path_a,
                  (prof or {}).get('company'))
    rev['check'] = {'ok': not res, 'hash': C.digest(kp_text), 'at': now_iso(), 'found': res}
    return res


def gather_ops(form, found, prof):
    out, need = {}, []
    threshold = L.DEFAULT_THRESHOLD
    for ln in form['line_items']:
        if not quotable(ln):
            continue
        est = load(inq(form['ref'], 'оценка-%d.json' % ln['line_no']), need=EST_NEED)
        if not est or est['approval']['status'] != 'confirmed':
            raise refuse('позиция %d: оценка операций не подтверждена на точке 3 — КП не считаю. %s status %s'
                         % (ln['line_no'], CMD, form['ref']))
        if est['geometry_path'] != 'A' and est.get('drawing_revision_priced_to') != ln.get('revision'):
            raise refuse('позиция %d: оценка по изменению %s, а в запросе изменение %s — назад к оценке операций и '
                         'точке 3: %s estimate %s line=%d' % (ln['line_no'], est.get('drawing_revision_priced_to'),
                                                             ln.get('revision'), CMD, form['ref'], ln['line_no']))
        hand = load(inq(form['ref'], 'часы-%d.json' % ln['line_no']), {})
        ops, threshold = L.ladder(ln, est, found, prof, hand)
        for o in ops:
            if o.get('blocked'):
                need.append((ln['line_no'], o['op']))
        out[ln['line_no']] = (est, ops)
    return out, need, threshold


def cmd_quote(args):
    o, rest = kv(args)
    form = form_of(rest[0] if rest else None)
    if form.get('security_marking') not in (None, 'нет') and not form.get('restricted_allowed'):
        return answer(*flow(form))
    if any(ln['line_bid_decision'] == 'draft' for ln in form['line_items']):
        raise refuse('не по всем позициям решено «браться или нет» (точка 2). %s status %s' % (CMD, form['ref']))
    if questions(form) and not form.get('force_words'):
        raise refuse('вопросы заказчику открыты — КП в том же проходе, что вопросы, не считаю. Считать с '
                     'исключениями — только по слову человека: %s proceed %s words=@slova by=@kto' % (CMD, form['ref']))
    rts = rates()
    CO.check_rules(rts)
    kp = load(inq(form['ref'], 'кп.json'), need=KP_NEED) or {'contract': 'quote', 'ref': form['ref'],
                                                             'customer': form['customer'], 'revisions': []}
    kp.update(contract_version=DOC.CONTRACT_VERSION, currency='RUB')
    if kp['revisions'] and kp['revisions'][-1].get('released'):
        raise refuse('КП, редакция %d, уже выпущено. Ответ заказчика — новая редакция: %s revise %s request=@zapros '
                     'reason=@prichina' % (kp['revisions'][-1]['rev'], CMD, form['ref']))
    if kp['revisions'] and kp['revisions'][-1]['rev'] > 1:
        raise refuse('редакция %d ещё не выпущена — её меняют командой revise, а не quote.' % kp['revisions'][-1]['rev'])
    kp['revisions'] = []
    found, _ = calc_inputs()
    prof = profile() or {}
    lines_ops, need, threshold = gather_ops(form, found, prof)
    rev = build_rev(form, kp, lines_ops, prof, rts, found, segodnya())
    if form.get('force_words'):
        fw = form['force_words']
        at = re.sub(r'^(\d{4})-(\d\d)-(\d\d)T(\d\d:\d\d).*$', r'\3.\2.\1 \4', fw['at'] or '')
        rev['unconfirmed'] = '%s, %s: «%s»' % (fw['by'], at, fw['words'])
    rev['threshold'] = threshold
    if need:
        rev['need_hours'] = need
        rev['check'] = {'ok': False, 'hash': None, 'found': ['нет часов по операциям']}
        kp['revisions'].append(rev)
        save(inq(form['ref'], 'кп.json'), kp)
        code, word, text = flow(form)
        save_form(form)
        return answer(code, word, text)
    vyp_kp, vyp_kalk = emit(form, kp, rev, prof, rts, found, threshold)
    kp['revisions'].append(rev)
    save(inq(form['ref'], 'кп.json'), kp)
    blocked = ['позиция %d, %s шт: %s' % (ln['line_no'], C.fmt(b['qty']), '; '.join(b['blocked']))
               for ln in rev['lines'] for b in ln.get('breaks') or [] if b['blocked']]
    msg = ('КП и калькуляция, редакция %d, — в папке «Документы», раздел «КП». КП: %s. Калькуляция: %s.'
           % (rev['rev'], vyp_kp, vyp_kalk))
    if blocked:
        msg += ' Нет цены: %s. Цену не придумываю.' % ' | '.join(blocked)
    hint = []
    if any('нет в документах закупки' in x for ln in rev['lines'] for b in ln.get('breaks') or []
           for x in b['blocked']):
        hint.append('Цены материала нет — спроси человека: «Какая цена у этого материала без НДС, за какую единицу, '
                    'от какой даты и по какому документу (счёт, УПД, письмо поставщика)? Назовите себя.» Ответ запиши: '
                    'название материала — в .backlog/vvod/mat.txt (как в строке «НЕТ ЦЕНЫ»), документ — в '
                    '.backlog/vvod/ist.txt, имя — в .backlog/vvod/kto.txt, затем %s price material=@mat '
                    'value=<цена> unit=<ед.> date=<дата документа> source=@ist by=@kto и снова %s quote %s'
                    % (CMD, CMD, form['ref']))
    if any(x == CO.ASK_CONTRIB for ln in rev['lines'] for b in ln.get('breaks') or [] for x in b['blocked']):
        hint.append('Процент взносов не назван — спроси человека: «Ставка труда у вас без взносов. Какой процент '
                    'страховых взносов начисляете на зарплату?» Ответ — в .backlog/vvod/vznosy.txt, затем %s и '
                    'снова %s quote %s' % (
                        ('%s set rate.labor.contributions=@vznosy' % enterprise_command() if enterprise_command()
                         else NO_ENT_PROG) if enterprise() else
                        'запиши число в %s: «labor» → «contributions_pct»' % show(path_in('rates.json')),
                        CMD, form['ref']))
    if any(o.get('work_center_missing') for ln in rev['lines'] for o in ln.get('ops') or []):
        hint.append('Рабочий центр не назван (срок не посчитан) — спроси человека: «На каком рабочем центре '
                    'делается операция класса <класс>?» Ответ: имя — в .backlog/vvod/kto.txt, затем %s center '
                    'class=<класс> center=<центр как в загрузке цеха> by=@kto и снова %s quote %s'
                    % (CMD, CMD, form['ref']))
    if hint:
        msg_then = 'Потом: ' + ' '.join(hint) + '\nЕсли человек не знает — продолжай:'
    else:
        msg_then = 'Потом:'
    code, word, text = flow(form, say(msg, msg_then))
    save_form(form)
    return answer(code, word, text)


def cmd_check(args):
    o, rest = kv(args)
    form = form_of(rest[0] if rest else None)
    kp = load(inq(form['ref'], 'кп.json'), need=KP_NEED)
    if not kp or not kp['revisions']:
        raise refuse('КП ещё нет: %s quote %s' % (CMD, form['ref']))
    rev = kp['revisions'][-1]
    p = inq(form['ref'], 'КП-ред%d.md' % rev['rev'])
    found, _ = calc_inputs()
    res = run_check(form, rev, read_file(p), rates(), found, profile())
    save(inq(form['ref'], 'кп.json'), kp)
    vypusk_kp(form, rev, profile())   # полоса «Отправителю» говорит, прошла ли проверка
    if res:
        return answer(10, 'OUTBOUND', 'КОМАНДА НЕ ПРОШЛА: КП %s не прошло проверку перед отправкой:\n- %s\n%s' % (
            show(p), '\n- '.join(res), FIX_KP % (CMD, form['ref'])))
    code, word, text = flow(form, 'Наружная проверка КП пройдена.')
    save_form(form)
    return answer(code, word, text)


def cmd_revise(args):
    o, rest = kv(args)
    form = form_of(rest[0] if rest else None)
    kp = load(inq(form['ref'], 'кп.json'), need=KP_NEED)
    if not kp or not kp['revisions'] or kp['revisions'][-1].get('need_hours'):
        raise refuse('КП ещё нет — сначала %s quote %s' % (CMD, form['ref']))
    if (released_rev(kp) or {}).get('ordered'):
        raise refuse('заказ по КП уже получен — новая редакция не делается. Новая просьба заказчика — новый запрос.')
    if (released_rev(kp) or {}).get('refused'):
        raise refuse('заказчик от КП отказался — новая редакция не делается. Новая просьба заказчика — новый запрос.')
    kp.update(contract_version=DOC.CONTRACT_VERSION, currency='RUB')
    request, reason = (o.get('request') or '').strip(), (o.get('reason') or '').strip()
    if not request:
        raise refuse('нет слов заказчика: request=@zapros — его просьба дословно.')
    if not reason:
        raise refuse('новая редакция без причины не делается: reason=@prichina — почему меняется цена (количество выросло, '
                     'цена материала пересмотрена, уступка по прибыли). Спроси человека.')
    prev = kp['revisions'][-1]
    quoted = [ln for ln in prev['lines'] if ln.get('breaks')]
    if o.get('revision'):
        bad = [ln for ln in quoted if C.norm_key(o['revision']) != C.norm_key(ln.get('revision'))]
        if bad:
            raise refuse('новое изменение чертежа (%s) — это не ответ на цену: назад к оценке операций и точке 3. '
                         'Ответ заказчика с новым чертежом — %s reply %s <файл>, потом %s put %s'
                         % (o['revision'], CMD, form['ref'], CMD, form['ref']))
    target = int(C.num(o.get('line')) or 0) or (quoted[0]['line_no'] if len(quoted) == 1 else 0)
    if o.get('qty') and not target:
        raise refuse('в КП несколько позиций — назови, какую меняешь: line=<N>.')
    margin = C.num(o.get('margin')) if o.get('margin') else None
    rts = rates()
    CO.check_rules(rts)
    found, _ = calc_inputs()
    prof = profile() or {}
    lines_ops = {}
    view = json.loads(json.dumps(form))
    for ln in view['line_items']:
        item = next((x for x in quoted if x['line_no'] == ln['line_no']), None)
        if not item:
            continue
        est = load(inq(form['ref'], 'оценка-%d.json' % ln['line_no']), need=EST_NEED)
        lines_ops[ln['line_no']] = (est, item['ops'])
        if o.get('qty') and ln['line_no'] == target:
            ln['quantities'] = [{'qty': C.num(x), 'uom': ln['quantities'][0]['uom'] if ln['quantities'] else 'шт'}
                                for x in re.split(r'[;,\s]+', o['qty']) if C.num(x)]
    rev = build_rev(view, {'revisions': kp['revisions']}, lines_ops, prof, rts, found, segodnya(), margin)
    rev.update({'request': request, 'reason': reason, 'declined': o.get('declined') or None, 'changes': [],
                'changes_for_customer': [], 'threshold': prev.get('threshold')})
    scope_same = True
    for ln in rev['lines']:
        old = next((x for x in prev['lines'] if x['line_no'] == ln['line_no']), {})
        ob = {b['qty']: b for b in old.get('breaks') or []}
        nb = {b['qty']: b for b in ln.get('breaks') or []}
        if set(ob) != set(nb):
            scope_same = False
        for q in sorted(set(ob) | set(nb)):
            a, b = ob.get(q), nb.get(q)
            was = C.rub(a['price_unit_rub']) if a else 'не было'
            now = C.rub(b['price_unit_rub']) if b else 'снят'
            if was != now:
                rev['changes'].append({'line': ln['line_no'], 'qty': q, 'uom': (a or b).get('uom'),
                                       'field': 'цена за единицу без НДС', 'was': was, 'now': now})
                rev['changes_for_customer'].append('позиция %d, %s шт: цена за единицу без НДС — было %s, стало %s'
                                                   % (ln['line_no'], C.fmt(q), was, now))
            if a and b and a.get('margin_rub') is not None and b.get('margin_rub') is not None and \
                    b['price_unit_rub'] < a['price_unit_rub'] and scope_same:
                rev['margin_moved'] = 'Прибыль сдвинулась: позиция %d, %s шт — было %s ₽, стало %s ₽ (объём не менялся)' \
                    % (ln['line_no'], C.fmt(q), C.rub(a['margin_rub']), C.rub(b['margin_rub']))
    if not rev['changes']:
        raise refuse('пересчёт не изменил ни одной цены — новая редакция не нужна. Если человек соглашается на '
                     'уступку, нужен margin=<процент> с его слов.')
    emit(form, kp, rev, prof, rts, found, prev.get('threshold') or L.DEFAULT_THRESHOLD)
    kp['revisions'].append(rev)
    save(inq(form['ref'], 'кп.json'), kp)
    write_effect(form, kp)
    code, word, text = flow(form, say('Редакция %d того же КП: %s.' % (rev['rev'], '; '.join(
        rev['changes_for_customer'])), 'Потом:'))
    save_form(form)
    return answer(code, word, text)


def released_rev(kp):
    return next((r for r in reversed((kp or {}).get('revisions') or []) if r.get('released')), None)


def write_effect(form, kp):
    """Эффект для Co-CFO — одна запись на КП, по последней выпущенной редакции; новая редакция в работе — draft_rev.
    Выпущенной нет — записи нет. Заказчик отказался — записи нет: прежняя убирается, ожидаемой выручки больше нет."""
    rel = released_rev(kp)
    if rel and rel.get('refused') and not rel.get('ordered'):
        p = inq(form['ref'], 'эффект.json')
        if os.path.isfile(p):
            os.remove(p)
        return
    if not rel:
        return
    last = kp['revisions'][-1]
    draft = last['rev'] if last['rev'] > rel['rev'] and not rel.get('ordered') else None
    save(inq(form['ref'], 'эффект.json'), DOC.effect(form, rel, now_iso(), draft))


def cmd_order(args):
    """Заказ получен — со слов человека: какой вариант (позиция и количество выпущенной редакции), кто, когда."""
    o, rest = kv(args)
    form = form_of(rest[0] if rest else None)
    kp = load(inq(form['ref'], 'кп.json'), need=KP_NEED)
    rel = released_rev(kp)
    if not rel:
        raise refuse('выпущенного КП нет — заказ записывается только на выпущенную редакцию (точка 4). %s status %s'
                     % (CMD, form['ref']))
    if rel.get('ordered'):
        x = rel['ordered']
        raise refuse('заказ по КП уже записан: позиция %d, %s %s, %s, %s. Другой заказ — другой запрос.' % (
            x['line'], C.fmt(x['qty']), x['uom'], x['by'], x['at']))
    if rel.get('refused'):
        raise refuse('по КП записан отказ заказчика (%s, %s). Заказчик передумал — это новый запрос.' % (
            rel['refused']['by'], rel['refused']['at'][:10]))
    words, by = (o.get('words') or '').strip(), (o.get('by') or '').strip()
    errs = []
    verdict = parse_answer(words)
    if not words:
        errs.append('нет слов человека: words=@slova — что он сказал о заказе, дословно')
    elif verdict in ('generic', 'no'):
        errs.append('«%s» — не слова о полученном заказе: так двигают работу или отказываются. Спроси человека: '
                    '«Заказ по КП получен? Какое количество заказано? Назовите себя.»' % words)
    if not by:
        errs.append('нет имени: by=@kto — кто сказал, что заказ получен; имя из учётной записи или памяти не бери')
    elif not C.imya(by):
        errs.append('«%s» — не имя человека: нужны фамилия и имя (или инициалы). %s' % (by, C.SPROSI_IMYA))
    qty = C.num(o.get('qty'))
    if qty is None:
        errs.append('нет количества: qty=<сколько заказано> — одно из количеств выпущенной редакции')
    if errs:
        raise refuse('заказ не записан:\n- ' + '\n- '.join(errs))
    lines = [ln for ln in rel['lines'] if any(b['price_total_rub'] is not None for b in ln.get('breaks') or [])]
    line = int(C.num(o.get('line')) or 0) or (lines[0]['line_no'] if len(lines) == 1 else 0)
    if not line:
        raise refuse('в КП несколько позиций — назови, какую заказали: line=<N>.')
    ln = next((x for x in rel['lines'] if x['line_no'] == line), None)
    b = next((x for x in (ln or {}).get('breaks') or [] if x['qty'] == qty), None)
    if not b or b['price_total_rub'] is None:
        have = ', '.join('%s %s' % (C.fmt(x['qty']), x['uom']) for x in (ln or {}).get('breaks') or []
                         if x['price_total_rub'] is not None) or 'вариантов с ценой нет'
        raise refuse('в выпущенной редакции %d по позиции %d нет варианта %s с ценой (есть: %s). Заказ на другое '
                     'количество — ответ заказчика: новая редакция (revise), её выпуск, потом заказ.' % (
                         rel['rev'], line, C.fmt(qty), have))
    at = now_iso()
    if o.get('at'):
        at = C.moment_ne_pozzhe(o['at'], zone(), 'время заказа') or at
    rel['ordered'] = {'line': line, 'qty': b['qty'], 'uom': b['uom'], 'rev': rel['rev'], 'by': by, 'at': at,
                      'words': words, 'doc': (o.get('doc') or '').strip() or None}
    save(inq(form['ref'], 'кп.json'), kp)
    write_effect(form, kp)
    code, word, text = flow(form)
    save_form(form)
    return answer(code, word, text)


def cmd_refused(args):
    """Заказчик отказался от выпущенного КП — со слов человека: кто сказал, когда, его слова и причина, если названа.
    Шаг «КП ушло — заказ получен?» закрывается; ожидаемой выручки по КП больше нет (запись эффекта убирается)."""
    o, rest = kv(args)
    form = form_of(rest[0] if rest else None)
    kp = load(inq(form['ref'], 'кп.json'), need=KP_NEED)
    rel = released_rev(kp)
    if not rel:
        raise refuse('выпущенного КП нет — отказ записывается только на выпущенную редакцию (точка 4). %s status %s'
                     % (CMD, form['ref']))
    if rel.get('ordered'):
        raise refuse('по КП уже записан заказ (%s, %s) — отказ к нему не пишется. Заказчик отменил заказ — это не '
                     'отказ от КП: запишите его в учётной системе.' % (rel['ordered']['by'], rel['ordered']['at'][:10]))
    if rel.get('refused'):
        x = rel['refused']
        raise refuse('отказ заказчика по КП уже записан: %s, %s.' % (x['by'], x['at'][:10]))
    words, by = (o.get('words') or '').strip(), (o.get('by') or '').strip()
    errs = []
    verdict = parse_answer(words)
    if not words:
        errs.append('нет слов человека: words=@slova — что он сказал об отказе заказчика, дословно')
    elif verdict in ('generic', 'no'):
        errs.append('«%s» — не слова об отказе заказчика. Спроси человека: «Заказчик отказался от КП? Что он '
                    'сказал? Назовите себя.»' % words)
    if not by:
        errs.append('нет имени: by=@kto — кто сказал, что заказчик отказался; имя из учётной записи или памяти не бери')
    elif not C.imya(by):
        errs.append('«%s» — не имя человека: нужны фамилия и имя (или инициалы). %s' % (by, C.SPROSI_IMYA))
    if errs:
        raise refuse('отказ не записан:\n- ' + '\n- '.join(errs))
    at = now_iso()
    if o.get('at'):
        at = C.moment_ne_pozzhe(o['at'], zone(), 'время отказа') or at
    rel['refused'] = {'rev': rel['rev'], 'by': by, 'at': at, 'words': words,
                      'reason': (o.get('reason') or '').strip() or None}
    kp['contract_version'] = DOC.CONTRACT_VERSION
    save(inq(form['ref'], 'кп.json'), kp)
    write_effect(form, kp)
    code, word, text = flow(form)
    save_form(form)
    return answer(code, word, text)


def cmd_status(args):
    o, rest = kv(args)
    if rest:
        form = form_of(rest[0])
        stale_mark(form)
        code, word, text = flow(form, 'Запрос %s: шаг %s, %s.' % (form['ref'], form.get('step'), form.get(
            'waiting_on') or 'ждёт работы'))
        save_form(form)
        return answer(code, word, text)
    reg = load(path_in('открытые.json'), {'open': {}, 'closed': {}}, REG_NEED)
    if not reg['open']:
        return answer(0, 'OK', say('Открытых запросов нет.\n' + settings_note()))
    lines = []
    for ref in sorted(reg['open']):
        f = load(inq(ref, 'форма.json'), need=FORM_NEED)
        if not f:
            continue
        stale_mark(f)
        save_form(f)
        lines.append('%s — %s: шаг %s, ждёт: %s%s' % (ref, f.get('customer') or '?', f.get('paused_at_step') or
                                                     f.get('step'), f.get('waiting_on') or 'работы',
                                                     ' (залежался с %s)' % f['stale_since'][:10]
                                                     if f.get('inquiry_state') == 'stale' else ''))
    return answer(0, 'OK', say('Открытые запросы:\n' + '\n'.join(lines) + '\n' + settings_note(),
                               'Продолжить запрос — %s status <номер>' % CMD))


def stale_mark(form):
    """Залежался: ответов нет дольше порога профиля (иначе 5 рабочих дней). Решения не трогает."""
    if form.get('bid_decision_state') == 'declined' or form.get('inquiry_state') == 'superseded':
        return
    sent = form.get('questions_sent_at') or form.get('received_at')
    prof = profile() or {}
    days = prof.get('stale_workdays') or 5
    d = C.date(sent)
    waiting = (form.get('waiting_on') or '').startswith('заказчик')
    if d and waiting and C.workdays_between(d, segodnya(), set(prof.get('holidays') or [])) > days:
        if form.get('inquiry_state') != 'stale':
            form['inquiry_state'] = 'stale'
            form['stale_since'] = now_iso()
    elif form.get('inquiry_state') == 'stale':
        form['inquiry_state'], form['stale_since'] = 'open', None


def cmd_price(args):
    """Цена материала со слов человека — по правилам ставок: число, единица, дата документа (сказанная, не сегодня),
    источник и кто сказал. Не перезаписывает выгрузку: строка добавляется, в расчёт идёт самая свежая по дате."""
    o, _ = kv(args)
    mat, src, by = (o.get('material') or '').strip(), (o.get('source') or '').strip(), (o.get('by') or '').strip()
    value, unit, d = C.num(o.get('value')), (o.get('unit') or '').strip(), C.date(o.get('date'))
    errs = []
    if not mat:
        errs.append('нет материала: material=@mat — название, как в строке «НЕТ ЦЕНЫ» калькуляции')
    if value is None or value <= 0:
        errs.append('нет цены: value=<цена без НДС за единицу>, число больше нуля')
    if not unit:
        errs.append('нет единицы: unit=<кг, м, шт…> — та, за которую названа цена')
    if not d:
        errs.append('нет даты: date=<дата документа, ДД.ММ.ГГГГ> — сказанная человеком, а не сегодняшняя')
    elif RZ.iz_budushchego(d, zone(), C.now()):
        errs.append('дата %s — в будущем: нужна дата документа, по которому цена' % d.strftime('%d.%m.%Y'))
    if not src:
        errs.append('нет источника: source=@ist — документ (счёт, УПД, письмо поставщика с номером) или «со слов …»')
    if not by:
        errs.append('нет имени: by=@kto — кто назвал цену; имя из учётной записи или памяти не бери')
    elif not C.imya(by):
        errs.append('«%s» — не имя человека: нужны фамилия и имя (или инициалы). %s' % (by, C.SPROSI_IMYA))
    if errs:
        raise refuse('цена не записана:\n- ' + '\n- '.join(errs))
    p = path_in(MANUAL_PRICES)
    rec = load(p, {'rows': []}, ('rows',))
    row = {'material': mat, 'value': value, 'unit': unit, 'date': d.isoformat(), 'source': src, 'by': by,
           'at': now_iso()}
    if o.get('supplier'):
        row['supplier'] = o['supplier'].strip()
    rec['rows'].append(row)
    save(p, rec)
    return answer(0, 'OK', say('Цена записана: «%s» — %s ₽ за %s без НДС, по документу «%s» от %s, назвал %s.' % (
        mat, C.rub(value), unit, src, d.strftime('%d.%m.%Y'), by), 'Пересчитай КП: %s quote <номер>' % CMD))


def cmd_center(args):
    """Рабочий центр для класса станка со слов человека — для срока по загрузке цеха."""
    o, _ = kv(args)
    cls, center, by = (o.get('class') or '').strip(), (o.get('center') or '').strip(), (o.get('by') or '').strip()
    if not cls or not center or not by:
        raise refuse('нужно class=<класс станка, как в оценке операций> center=<рабочий центр, как в загрузке цеха> '
                     'by=@kto.')
    by = kto(o, 'кто назвал центр')
    found, _ = inputs()
    load_t = found.get('load')
    if load_t and not any(C.norm_key(r.get('рц')) == C.norm_key(center) for r in load_t['rows']):
        names = sorted({r.get('рц') for r in load_t['rows'] if r.get('рц')})
        raise refuse('центра «%s» нет в загрузке цеха %s (там: %s) — спроси человека снова.' % (
            center, load_t['file'], ', '.join(names)))
    p = path_in(CENTERS)
    rec = load(p, {})
    rec[C.norm_key(cls)] = {'class': cls, 'center': center, 'by': by, 'at': now_iso()}
    save(p, rec)
    return answer(0, 'OK', say('Записано: операции класса «%s» — на рабочем центре %s (%s).' % (cls, center, by),
                               'Пересчитай КП: %s quote <номер>' % CMD))


COMMANDS = {'new': cmd_new, 'put': cmd_put, 'confirm': cmd_confirm, 'reply': cmd_reply, 'proceed': cmd_proceed,
            'inputs': cmd_inputs, 'estimate': cmd_estimate, 'hand-hours': cmd_hand_hours, 'quote': cmd_quote,
            'check': cmd_check, 'revise': cmd_revise, 'status': cmd_status, 'price': cmd_price, 'center': cmd_center,
            'order': cmd_order, 'refused': cmd_refused}


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    del READ[:]
    if not argv or argv[0] not in COMMANDS:
        return answer(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: команды — %s. Начало: %s new <папка запроса>; где остановились — '
                                   '%s status' % (', '.join(COMMANDS), CMD, CMD))
    try:
        return COMMANDS[argv[0]](argv[1:])
    except Stop as e:
        return answer(e.code, e.word, e.text)
    except Exception as e:  # сбой — ответом, а не трассой
        return answer(14, 'FAILURE', say('Программа «Продажи» остановилась на сбое (%s: %s). Ход сохранён на прошлом '
                                         'шаге. Перешлите этот текст разработчику.' % (type(e).__name__, e)))


if __name__ == '__main__':
    sys.exit(main())
