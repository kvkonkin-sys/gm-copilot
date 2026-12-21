# -*- coding: utf-8 -*-
"""Данные компании — сведение выгрузок (1С, MES, ТОиР, банк; CSV и XLSX) в один набор по шести ключам с отчётом
«что сведено и что нет». Только стандартная библиотека, в сеть не ходит, в учётные системы ничего не пишет.

    python data.py sources <папка или файлы>           узнать выгрузки: что за файл, кодировка, разделитель, свежесть
    python data.py set <файл|all|система> ключ=значение  пояс (zone), система (system), роль (role), площадка (site)
    python data.py consolidate                          свести; ответ — следующий вопрос человеку или «готово»
    python data.py confirm <что> <решение> [answer=<слова>] by=<кто>   решение человека: приведение, «да на всё»,
                                                        окно, часы; да/нет — только со словами человека (answer)
    python data.py report                               набор по договору (набор.json) и отчёт (отчёт.md)
    python data.py check <файл.md>                      документ готов к показу: свежесть первой, числа из расчёта

Запуск в GM Copilot: run.py company-data tools/data.py <команда> …
Ответ — строка `DT <код> <слово> <файл>`, подробности — в файле .company-data/otvet.md. Коды: 0 — готово или
вопрос человеку; 10 — вход не прошёл проверку, ничего не записано; 11 — неверный вызов; 12 — файл или папка
недоступны; 14 — сбой.

Слова человека (имя, название площадки) — файлом: значение «@имя» берётся из .backlog/vvod/<имя>.txt рабочей папки.
Логика сведения — по образцу открытого набора навыков для производства (Apache 2.0), переложенная в код:
правила, которые там — текст для модели, здесь — проверки."""
import datetime
import json
import os
import re
import sys

ZDES = os.path.dirname(os.path.abspath(__file__))
if ZDES not in sys.path:
    sys.path.insert(0, ZDES)

from datalib import consolidate as C  # noqa: E402
from datalib import reader as R  # noqa: E402
from datalib import report as RP  # noqa: E402
from datalib import roles as RL  # noqa: E402
from datalib.soglasie import imya, otkaz, soglasie  # noqa: E402

VERSION = '0.1'
MOD = 'company-data'
BASE = 'База-знаний-продукта'
FALLBACK = '.company-data'
NOW = None            # тесты ставят время сведения (datetime с поясом)
SHOWN_HOURS = 6       # ставка: показанное человеку покрывается «да на всё» шесть часов — дольше это другой разговор
EXT = ('.csv', '.xlsx', '.xlsm')
NUMERIC = {'qty', 'good', 'scrap', 'minutes', 'cost', 'price', 'amount', 'hours', 'factor'}
SYSTEM_TITLE = {'1c_export': '1С', 'odata_1c': '1С (OData)', 'mes_export': 'MES', 'cmms_export': 'ТОиР',
                'historian_export': 'история датчиков', 'qms_export': 'система качества',
                'planning_export': 'планирование', 'bank_export': 'банк', 'manual': 'ручная таблица'}
READ = []             # файлы ввода, прочитанные командой: снимаются, когда команда прошла
# общий профиль предприятия (договор enterprise-profile): площадка и пояс каждой системы; код системы выгрузки →
# категория системы в профиле
SYSTEM_CAT = {'1c_export': 'erp', 'odata_1c': 'erp', 'mes_export': 'mes', 'cmms_export': 'cmms',
              'historian_export': 'historian', 'qms_export': 'qms', 'planning_export': 'planning'}
# Что за данные в файле — то и система в профиле: профиль спрашивает пояс «системы учёта ремонтов», «системы выпуска
# и простоев» (так их делит и scan профиля), а не пояс той программы, которой файл выгружен. Ремонты, выгруженные
# из 1С, пишут время системы ремонтов — её пояс и берётся.
ROLE_CAT = {'maintenance_work_orders': 'cmms', 'production_output': 'mes', 'downtime_events': 'mes'}
LOCAL_WORDS = ('local', 'местное', 'местный', 'по местному', 'по местному времени', 'местное время',
               'местное время площадки', 'по местному времени площадки')
FROM_PROFILE = 'профиль предприятия: '


class Stop(Exception):
    def __init__(self, code, word, text):
        Exception.__init__(self, text)
        self.code, self.word, self.text = code, word, text


# ---------------------------------------------------------------- место и вывод

def now():
    return NOW or datetime.datetime.now().astimezone()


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


def path_in(name):
    d = data_dir()
    os.makedirs(d, exist_ok=True)
    return os.path.join(d, name)


def show(p):
    return p.replace(os.sep, '/')


def _python():
    """Начало следующей команды: Node-обёртка пакета, если программу запустила она (правило — launch.obertka_zapuska
    ядра, его загрузил run.py), иначе — Python, что её запустил."""
    f = getattr(sys.modules.get('launch'), 'obertka_zapuska', None)
    return (f and f()) or '"%s"' % sys.executable.replace('\\', '/')


def command():
    """Как модели звать программу дальше: через run.py установленного набора, иначе напрямую."""
    py = _python()
    mod_dir = os.path.dirname(os.path.dirname(ZDES))
    run = os.path.join(os.path.dirname(os.path.dirname(mod_dir)), 'backlog', 'tools', 'run.py')
    if os.path.isfile(run):
        return '%s "%s" %s tools/data.py' % (py, run.replace('\\', '/'), MOD)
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
    print('DT %d %s %s' % (code, word, show(p)))
    return code


def ask(question, then):
    return 'СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением, без своих добавлений:\n«%s»\n\n%s\n' % (question, then)


def say(text, then='Больше ничего не делай.'):
    return 'СКАЖИ ЧЕЛОВЕКУ дословно, одним сообщением:\n«%s»\n\n%s\n' % (text, then)


def vvod(value):
    """«@имя» → текст .backlog/vvod/<имя>.txt; иначе значение как есть."""
    m = re.match(r'^@([A-Za-z][A-Za-z0-9_-]{0,39})$', value or '')
    if not m:
        return value
    p = os.path.join('.backlog', 'vvod', m.group(1) + '.txt')
    try:
        with open(p, 'rb') as f:
            b = f.read()
    except OSError:
        raise Stop(10, 'INPUT', 'КОМАНДА НЕ ПРОШЛА: нет файла %s — запиши в него ответ человека своим инструментом '
                               'записи файла и повтори команду.' % show(p))
    try:
        t = b.decode('utf-8-sig')
    except UnicodeDecodeError:
        raise Stop(10, 'INPUT', 'КОМАНДА НЕ ПРОШЛА: файл %s не в UTF-8 — запиши его заново своим инструментом '
                               'записи файла.' % show(p))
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


# Файлы записей программы: что в них словами человека, что потерять при порче и чем записать заново.
STATE_FILES = {
    'источники.json': ('Список узнанных выгрузок', 'Выгрузки нужно узнать заново; пояса систем и площадку, возможно, '
                       'придётся назвать ещё раз.', 'sources <папка с выгрузками>'),
    'решения.json': ('Записанные решения о приведении ключей (с именами)', 'Если есть их копия — верните её; если нет — '
                     'решения нужно принять заново: я задам вопросы по одному.', 'consolidate'),
}


def state_broken(name, p):
    """Файл записей испорчен или поверх него записан чужой файл — понятный отказ вместо сбоя."""
    what, then, cmd = STATE_FILES.get(name, ('Записи данных компании', 'Их нужно собрать заново.', 'consolidate'))
    return Stop(12, 'STATE', say(
        '%s испорчен — его нельзя прочитать, похоже, поверх записан другой файл. Ничего не сведено. %s' % (what, then),
        'Потом перенеси испорченный файл в сторону — переименуй %s, добавив к имени «.испорчен» (он сохранится), — и '
        'выполни %s %s. Свои файлы в папку данных компании не клади: там записи программы.' % (show(p), CMD, cmd)))


def load_json(name, default):
    p = path_in(name)
    if not os.path.isfile(p):
        return default
    try:
        with open(p, encoding='utf-8') as f:
            d = json.load(f)
    except (OSError, ValueError):
        raise state_broken(name, p)
    if not isinstance(d, dict):
        raise state_broken(name, p)
    return d


def save_json(name, obj):
    with open(path_in(name), 'w', encoding='utf-8', newline='\n') as f:
        f.write(RP.dump(obj))


def sources_ok(reg):
    """Список выгрузок того вида, что пишет sources: у каждой — имя, известная роль и путь."""
    return isinstance(reg.get('sources'), list) and all(
        isinstance(s, dict) and s.get('name') and s.get('role') in RL.ROLES and s.get('path')
        for s in reg['sources'])


def registry():
    reg = load_json('источники.json', None)
    if reg and not sources_ok(reg):
        raise state_broken('источники.json', path_in('источники.json'))
    if not reg or not reg.get('sources'):
        raise Stop(10, 'NOSOURCES', 'КОМАНДА НЕ ПРОШЛА: выгрузки ещё не узнаны. Выполни %s sources <папка с '
                                    'выгрузками>.' % CMD)
    return reg


def decisions():
    d = load_json('решения.json', {})
    for k in ('normalizations', 'units', 'clock'):
        d.setdefault(k, [])
    d.setdefault('shown', {})
    if not (all(isinstance(d[k], list) and all(isinstance(x, dict) for x in d[k])
                for k in ('normalizations', 'units', 'clock')) and isinstance(d['shown'], dict)):
        raise state_broken('решения.json', path_in('решения.json'))
    return d


# ---------------------------------------------------------------- sources и set

def cmd_sources(args):
    if not args:
        raise Stop(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: нужно «sources <папка с выгрузками>» или список файлов.')
    paths = []
    for a in args:
        if os.path.isdir(a):
            paths += [os.path.join(a, n) for n in sorted(os.listdir(a)) if n.lower().endswith(EXT)
                      and not n.startswith(('~$', '.'))]
        elif os.path.isfile(a):
            paths.append(a)
        else:
            raise Stop(12, 'FILE', 'КОМАНДА НЕ ПРОШЛА: нет папки или файла %s.' % a)
    old = load_json('источники.json', {}) or {}
    if old and not sources_ok(old):
        raise state_broken('источники.json', path_in('источники.json'))
    prior = {s['name']: s for s in old.get('sources', [])}
    sources, unused = [], []
    for p in paths:
        name = os.path.basename(p)
        try:
            table = R.read_table(p)
        except (R.ReadError, OSError) as e:
            unused.append({'file': name, 'why': str(e) or 'не читается'})
            continue
        pr = prior.get(name, {})
        if pr.get('role_set'):
            hr, role = pr['header_row'], pr['role']
            fields = RL.map_header(role, [R.norm_header(c) for c in table.rows[hr]]) if hr < len(table.rows) else None
            if fields is None:
                role, hr, fields = RL.detect(table.rows, R.norm_header)
        else:
            role, hr, fields = RL.detect(table.rows, R.norm_header)
        if role is None:
            unused.append({'file': name, 'why': fields})
            continue
        headers = [R.norm_header(c) for c in table.rows[hr]]
        vals = [row[i] for row in table.rows[hr + 1:] for f, i in fields.items() if f in NUMERIC and i < len(row)]
        src = {'name': name, 'path': os.path.abspath(p), 'role': role, 'header_row': hr, 'fields': fields,
               'encoding': table.encoding, 'delimiter': table.delimiter, 'comma_decimal': R.has_comma_decimal(vals, table.delimiter),
               'system': RL.guess_system(role, table, headers), 'system_set': False, 'zone': None,
               'zone_text': None, 'role_set': bool(pr.get('role_set'))}
        if pr.get('system_set'):
            src['system'], src['system_set'] = pr['system'], True
        if pr.get('zone') is not None and not (pr.get('zone_text') or '').startswith(FROM_PROFILE):
            src['zone'], src['zone_text'] = pr['zone'], pr.get('zone_text')  # слово человека здесь — главнее профиля
        sources.append(src)
    names = [s['name'] for s in sources]
    dup = sorted({n for n in names if names.count(n) > 1})
    if dup:
        raise Stop(10, 'DUPLICATE', 'КОМАНДА НЕ ПРОШЛА: файлы с одинаковым именем из разных папок: %s — дай одну '
                                    'папку.' % ', '.join(dup))
    reg = {'site': old.get('site'), 'sources': sources, 'unused': unused}
    from_enterprise(reg)
    save_json('источники.json', reg)
    return answer(0, 'ASK' if needs_answers(reg) else 'OK', sources_text(reg))


def enterprise_path():
    return os.path.join(papka_moda(BASE, 'enterprise'), 'profile.json')


def read_enterprise():
    """Общий профиль предприятия или None; не читается — отказ."""
    p = enterprise_path()
    if not os.path.isfile(p):
        return None
    try:
        with open(p, encoding='utf-8') as f:
            return json.load(f)
    except (OSError, ValueError):
        raise Stop(10, 'PROFILE', 'КОМАНДА НЕ ПРОШЛА: профиль предприятия %s не читается — исправьте или удалите '
                                  'его.' % show(p))


def site_zone(ent, site):
    """Пояс площадки из профиля предприятия (имя пояса) или None."""
    sites = (ent or {}).get('sites') or {}
    site = site or (ent or {}).get('default_site') or (next(iter(sites)) if len(sites) == 1 else None)
    return (sites.get(site) or {}).get('time_zone')


def profile_zone(ent, src):
    """Пояс системы файла из профиля: сначала по тому, что за данные (ремонты, выпуск и простои), потом по системе."""
    systems = (ent or {}).get('systems') or {}
    for cat in (ROLE_CAT.get(src['role']), SYSTEM_CAT.get(src['system'])):
        z = (systems.get(cat) or {}).get('zone') if cat else None
        if z:
            return z
    return None


def from_enterprise(reg):
    """Пояса систем и площадка из общего профиля предприятия — туда, где их не назвали здесь. «local» — пояс
    площадки. Чего в профиле нет — спрашивается здесь, как раньше."""
    ent = read_enterprise()
    reg['enterprise'] = None
    if ent is None:
        return
    reg['enterprise'] = show(enterprise_path())
    sites = ent.get('sites') or {}
    site = ent.get('default_site') or (next(iter(sites)) if len(sites) == 1 else None)
    if not reg.get('site') and site:
        reg['site'], reg['site_from'] = site, 'enterprise'
    tz = (sites.get(site) or {}).get('time_zone')
    for s in reg['sources']:
        if s['zone'] is not None or s['role'] == 'manifest':
            continue
        z = profile_zone(ent, s)
        z = tz if z == 'local' else z
        off = RL.parse_zone(z) if z else None
        if off is not None:
            s['zone'], s['zone_text'] = off, FROM_PROFILE + z


def freshness_of(reg):
    manifest = C.read_manifest(reg['sources'])
    fresh, errors = [], []
    for s in reg['sources']:
        if s['role'] == 'manifest':
            continue
        try:
            fresh.append(C.load_source(dict(s), manifest, now())[1])
        except (R.ReadError, OSError, IndexError) as e:
            errors.append({'file': s['name'], 'why': str(e)})
    return fresh, errors


def needs_answers(reg):
    return (not reg.get('site')) or any(s['zone'] is None for s in reg['sources'] if s['role'] != 'manifest')


def sources_text(reg):
    fresh, errors = freshness_of(reg)
    lines = [RP.freshness_line({'freshness': fresh}), '', 'Узнал выгрузки:']
    if reg.get('enterprise'):
        took = [s['name'] for s in reg['sources'] if (s.get('zone_text') or '').startswith(FROM_PROFILE)]
        lines.insert(1, 'Из общего профиля предприятия (%s): %s.' % (reg['enterprise'], '; '.join(
            (['площадка «%s»' % reg['site']] if reg.get('site_from') == 'enterprise' else []) +
            (['пояс для %s' % ', '.join(took)] if took else [])) or 'ничего — пояса систем и площадка в нём не заданы'))
    for s in reg['sources']:
        if s['role'] == 'manifest':
            lines.append('- %s — опись выгрузок: когда сформирован каждый файл' % s['name'])
            continue
        lines.append('- %s — %s; система: %s%s; пояс: %s%s' % (
            s['name'], RL.ROLES[s['role']]['title'], SYSTEM_TITLE[s['system']],
            '' if s['system_set'] else ' (выведено из файла — подтвердите)', RL.zone_label(s['zone']),
            ' (из профиля предприятия)' if (s.get('zone_text') or '').startswith(FROM_PROFILE) else ''))
    for u in reg.get('unused', []) + errors:
        lines.append('- не использовал %s: %s' % (u['file'], u['why']))
    summary = '\n'.join(lines)
    if not needs_answers(reg):
        return say(summary, 'Дальше выполни %s consolidate' % CMD)
    q = [summary, '']
    nozone = [s for s in reg['sources'] if s['zone'] is None and s['role'] != 'manifest']
    if nozone:
        systems = []
        for s in nozone:
            t = SYSTEM_TITLE[s['system']]
            if t not in systems:
                systems.append(t)
        q.append('Чтобы сопоставлять события разных систем по времени, нужен часовой пояс каждой. В каком поясе '
                 'пишет время: %s? Если система у файла названа неверно — поправьте.' % ', '.join(systems))
    if not reg.get('site'):
        q.append('Как называется площадка (производство, цех), к которой относятся выгрузки?')
    then = ('Ответ человека передай командами, по одной на каждое его слово:\n'
            '- пояс системы: %s set <система> zone=<пояс>, где <система> — код из списка: %s; пояс пиши так: '
            'Europe/Moscow, Asia/Yekaterinburg, UTC или UTC+5; у одного файла — %s set <файл> zone=<пояс>;\n'
            '- система файла неверна: %s set <файл> system=<код>;\n'
            '- площадка: запиши её название, как сказал человек, в файл .backlog/vvod/site.txt своим инструментом '
            'записи файла и выполни %s set all site=@site.\n'
            'Пояса человек не знает — не придумывай: время без пояса годится для счёта, но не для сопоставления. '
            'Когда всё передано, выполни %s consolidate' % (
                CMD, ', '.join(sorted({s['system'] for s in nozone})) or '1c_export', CMD, CMD, CMD, CMD))
    return ask('\n'.join(q), then)


def cmd_set(args):
    opts, rest = kv(args)
    if len(rest) != 1 or not opts:
        raise Stop(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: нужно «set <файл|all|система> ключ=значение», ключи: zone, '
                                'system, role, site.')
    reg = registry()
    target = rest[0]
    if target == 'all':
        chosen = list(reg['sources'])
    elif target in RL.SYSTEMS:
        chosen = [s for s in reg['sources'] if s['system'] == target]
    else:
        chosen = [s for s in reg['sources'] if s['name'] == target or s['name'] == os.path.basename(target)]
    if not chosen and set(opts) - {'site'}:
        raise Stop(10, 'TARGET', 'КОМАНДА НЕ ПРОШЛА: нет выгрузки «%s». Есть: %s; или all, или код системы.' % (
            target, ', '.join(s['name'] for s in reg['sources'])))
    done = []
    for k, v in opts.items():
        if k == 'zone':
            z = RL.parse_zone(v)
            if z is None and (v or '').strip().lower().replace('ё', 'е') in LOCAL_WORDS:
                tz = site_zone(read_enterprise(), reg.get('site'))
                z = RL.parse_zone(tz) if tz else None
                if z is None:
                    raise Stop(10, 'ZONE', 'КОМАНДА НЕ ПРОШЛА: «%s» — это пояс площадки, а он не задан в профиле '
                                           'предприятия. Спроси человека, в каком поясе площадка (город или «МСК+1»), '
                                           'и повтори команду с этим поясом.' % v)
                v = '%s (местное: %s)' % (v, tz)
            if z is None:
                raise Stop(10, 'ZONE', 'КОМАНДА НЕ ПРОШЛА: пояс «%s» не понят. Пиши так: Europe/Moscow, '
                                       'Asia/Yekaterinburg, UTC, UTC+5, МСК+2.' % v)
            for s in chosen:
                s['zone'], s['zone_text'] = z, v
            done.append('пояс %s — %s' % (RL.zone_label(z), ', '.join(s['name'] for s in chosen)))
        elif k == 'system':
            if v not in RL.SYSTEMS:
                raise Stop(10, 'SYSTEM', 'КОМАНДА НЕ ПРОШЛА: система «%s» не из списка: %s.' % (
                    v, ', '.join(RL.SYSTEMS)))
            for s in chosen:
                s['system'], s['system_set'] = v, True
            done.append('система %s — %s' % (SYSTEM_TITLE[v], ', '.join(s['name'] for s in chosen)))
        elif k == 'role':
            if v not in RL.ROLES or len(chosen) != 1:
                raise Stop(10, 'ROLE', 'КОМАНДА НЕ ПРОШЛА: роль — одна из %s, и только для одного файла.' %
                           ', '.join(RL.ROLES))
            s = chosen[0]
            table = R.read_table(s['path'])
            fields = RL.map_header(v, [R.norm_header(c) for c in table.rows[s['header_row']]])
            if fields is None:
                raise Stop(10, 'ROLE', 'КОМАНДА НЕ ПРОШЛА: в шапке %s нет обязательных колонок для «%s» или есть '
                                       'запрещённые.' % (s['name'], RL.ROLES[v]['title']))
            s['role'], s['fields'], s['role_set'] = v, fields, True
            done.append('%s — %s' % (s['name'], RL.ROLES[v]['title']))
        elif k == 'site':
            if not v:
                raise Stop(10, 'SITE', 'КОМАНДА НЕ ПРОШЛА: название площадки пустое.')
            reg['site'] = v
            done.append('площадка «%s»' % v)
        else:
            raise Stop(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: ключ %s не знаю; ключи: zone, system, role, site.' % k)
    save_json('источники.json', reg)
    return answer(0, 'OK', say('Записано: %s.' % '; '.join(done),
                               'Если человек сказал ещё что-то из списка — передай остальными командами set; потом '
                               'выполни %s consolidate' % CMD))


# ---------------------------------------------------------------- сведение и вопросы

def compute(dec):
    reg = registry()
    try:
        return C.consolidate(reg, dec, now()), None
    except C.Refuse as e:
        return None, e


def shown_ok(dec, pid, pairs):
    s = dec['shown'].get(pid)
    if not s:
        return False
    at = datetime.datetime.fromisoformat(s['at'])
    if now() - at > datetime.timedelta(hours=SHOWN_HOURS):
        return False
    return all(p in s['pairs'] for p in pairs)


def refuse_text(e, prefix):
    w = e.data
    if e.kind == 'window_none':
        per = '; '.join('%s: %s — %s' % (s['file'], RP.dmy(s['first']), RP.dmy(s['last'])) for s in w['sources'])
        return answer(10, 'WINDOW', say(
            '%sПериоды выгрузок не пересекаются: %s. Сводить нельзя — вышел бы набор из мнимых расхождений. Нужна '
            'выгрузка за общий период.' % (prefix, per)))
    if e.kind == 'window_pending':
        per = '; '.join('%s: %s — %s' % (s['file'], RP.dmy(s['first']), RP.dmy(s['last'])) for s in w['sources'])
        lo, hi = RP.dmy(w['from']), RP.dmy(w['to'])
        return answer(0, 'ASK', ask(
            '%sПериоды выгрузок пересекаются не полностью: %s. Общее окно — %s — %s. Два пути: (1) сузить сведение '
            'до %s — %s: всё, что вне окна, пойдёт в отчёт отдельно, как «вне окна», а не как ошибки; (2) дождаться '
            'свежих выгрузок и свести заново. Что выбираете? Если первое — назовите себя, имя и фамилию: решение '
            'записывается с именем.' % (prefix, per, lo, hi, lo, hi),
            'Ответ «1» или «сузить»: запиши имя и фамилию, как их назвал человек, в файл .backlog/vvod/kto.txt своим '
            'инструментом записи файла и выполни %s confirm window narrow by=@kto. Ответ «2» или «подождём»: больше '
            'ничего не делай. «Продолжай», «давай», «ок» — не выбор: повтори вопрос.' % CMD))
    return answer(14, 'RECONCILE', say('%sСведение не сошлось само с собой (%s) — отчёт не выпускаю. Это сбой '
                                       'программы: перешлите этот текст разработчику.' % (prefix, e.text)))


def flow(prefix=''):
    dec = decisions()
    res, err = compute(dec)
    if err:
        return refuse_text(err, prefix)
    save_json('сведение.json', res)
    # 1. часы — до всякого сопоставления, один раз
    for c in res['clock_checks']:
        if c['state'] == 'skew' and 'clock' not in dec['shown']:
            dec['shown']['clock'] = {'pairs': [], 'at': now().isoformat(timespec='seconds')}
            save_json('решения.json', dec)
            zones = {f['file']: f['zone_label'] for f in res['freshness']}
            return answer(0, 'ASK', ask(
                '%sВремя в %s и %s расходится ровно на %d ч — по %d парам событий: простой станка и заявка на его '
                'ремонт. Похоже, пояс одной из систем указан неверно (сейчас: %s — %s, %s — %s). Пока это не решено, '
                'события двух систем по времени не сопоставляю. Какой пояс у каждой системы на самом деле? Или часы '
                'верны и сдвиг настоящий?' % (prefix, c['sources'][0], c['sources'][1], c['offset_hours'],
                                             c['pairs_count'], c['sources'][0], zones[c['sources'][0]],
                                             c['sources'][1], zones[c['sources'][1]]),
                'Пояс неверный: выполни %s set <файл> zone=<пояс>, затем %s consolidate. Часы верны: запиши имя и '
                'фамилию человека в файл .backlog/vvod/kto.txt своим инструментом записи файла и выполни %s confirm '
                'clock keep by=@kto. Человек не знает: выполни %s consolidate — вопрос останется в отчёте.' % (
                    CMD, CMD, CMD, CMD)))
    # 2. приведения — по одному
    pending = res['proposals']
    if pending:
        p = pending[0]
        dec['shown'][p['id']] = {'pairs': p['pairs'], 'at': now().isoformat(timespec='seconds')}
        save_json('решения.json', dec)
        shown_before = [x['id'] for x in pending[1:] if shown_ok(dec, x['id'], x['pairs'])]
        more = ''
        if len(pending) > 1:
            more = ('\n\nПосле этого решения ждут ещё %d. «Да на всё» покроет только то, что вы уже видели.' %
                    (len(pending) - 1))
        return answer(0, 'ASK', ask(
            '%sНУЖНО РЕШЕНИЕ: ПРИНЯТЬ ИЛИ ОТКЛОНИТЬ. %s\n\nПринять? Ответьте «да» или «нет» и назовите себя — имя и '
            'фамилию: решение записывается с именем.%s' % (prefix, RP.proposal_text(p), more),
            'Ответ человека передай так: его слова дословно — в файл .backlog/vvod/otvet.txt, его фамилию и имя, '
            'как он их назвал, — в .backlog/vvod/kto.txt, своим инструментом записи файла (не командой оболочки). '
            'Затем: «да» — %s confirm %s yes answer=@otvet by=@kto; «нет» — %s confirm %s no answer=@otvet by=@kto; '
            '«да на всё» — %s confirm all yes answer=@otvet by=@kto%s. Имени не назвал — спроси; из учётной записи '
            'и из памяти имя не бери. «Продолжай», «давай», «ок», «да, но…» — не ответ: повтори вопрос.' % (
                CMD, p['id'], CMD, p['id'], CMD,
                         (' (покроет и показанные раньше: %s)' % ', '.join(shown_before)) if shown_before else '')))
    fig = res['figures']
    rows = sum(f['rows'] for f in fig.values())
    joined = sum(f['joined'] for f in fig.values())
    q = res['questions']
    nq = len(q['duplicates']) + len(q['orphans']) + len(q['ambiguous']) + len(q['contradicted']) + len(
        q['units_no_factor'])
    res['summary'] = {'rows': rows, 'joined': joined, 'questions': nq}
    save_json('сведение.json', res)
    return answer(0, 'OK', say(
        '%s%s\nСведение готово: строк %d, сведено %d; вопросов без автоисправления %d — они в отчёте, на каждый '
        'отвечает человек.' % (prefix, RP.freshness_line(res), rows, joined, nq),
        'Дальше выполни %s report' % CMD))


def cmd_consolidate(args):
    if args:
        raise Stop(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: consolidate — без аргументов.')
    return flow()


def cmd_confirm(args):
    opts, rest = kv(args)
    if len(rest) != 2:
        raise Stop(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: нужно «confirm <что> <решение> by=@kto»: что — номер '
                                'предложения, all, window или clock; решение — yes, no, narrow или keep.')
    what, verdict = rest
    who = (opts.get('by') or '').strip()
    said = opts.get('answer')
    tail = ' answer=@otvet' if verdict in ('yes', 'no') else ''
    if verdict in ('yes', 'no'):
        # решение «да»/«нет» — по словам человека, а не по пересказу: одобряет только голое «да», отклоняет только
        # голое «нет»; остальное — переспросить (общая таблица случаев согласия набора)
        if said is None:
            raise Stop(10, 'ANSWER', 'КОМАНДА НЕ ПРОШЛА: нет слов человека. Его ответ дословно запиши своим '
                                     'инструментом записи файла в .backlog/vvod/otvet.txt и повтори: %s confirm %s '
                                     '%s answer=@otvet by=@kto' % (CMD, what, verdict))
        da = soglasie(said) or (what == 'all' and re.sub(r'[.!\s]+$', '', said.strip().lower().replace('ё', 'е'))
                                in ('да на все', 'да, на все'))
        if not (da if verdict == 'yes' else otkaz(said)):
            return answer(10, 'ASK', ask(
                'Ответьте, пожалуйста, одним словом: «да» или «нет». Решение записывается только так.',
                'Ответ человека дословно запиши в файл .backlog/vvod/otvet.txt своим инструментом записи файла. '
                '«да» — %s confirm %s yes answer=@otvet by=@kto; «нет» — %s confirm %s no answer=@otvet by=@kto. '
                'Ничего не записано.' % (CMD, what, CMD, what)))
    if not imya(who):
        return answer(10, 'NAME', ask(
            'Как вас записать — фамилия и имя? Решение записывается с именем%s.' % (
                (', а «%s» — не имя' % who) if who else ''),
            'Запиши фамилию и имя, как их назвал человек, в файл .backlog/vvod/kto.txt своим инструментом записи '
            'файла и повтори: %s confirm %s %s%s by=@kto. Должность, «да», «я» — не имя: спроси снова.' % (
                CMD, what, verdict, tail)))
    dec = decisions()
    at = now().isoformat(timespec='seconds')
    if what == 'window':
        if verdict != 'narrow':
            raise Stop(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: про окно решение одно — narrow.')
        res, err = compute(dec)
        if not err or err.kind != 'window_pending':
            raise Stop(10, 'NOTHING', say('Решать про окно нечего: периоды выгрузок совпадают или уже сужены.'))
        dec['window'] = {'from': err.data['from'], 'to': err.data['to'], 'by': who, 'at': at}
        save_json('решения.json', dec)
        return flow('Записано: окно сужено до %s — %s, решил %s.\n\n' % (
            RP.dmy(err.data['from']), RP.dmy(err.data['to']), who))
    res, err = compute(dec)
    if err:
        return refuse_text(err, '')
    if what == 'clock':
        if verdict != 'keep':
            raise Stop(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: про часы решение одно — keep (часы верны); неверный пояс '
                                    'поправляют командой set.')
        sk = [c for c in res['clock_checks'] if c['state'] == 'skew']
        if not sk:
            raise Stop(10, 'NOTHING', say('Расхождения часов нет — подтверждать нечего.'))
        for c in sk:
            dec['clock'].append({'sources': c['sources'], 'offset_hours': c['offset_hours'], 'by': who, 'at': at})
        save_json('решения.json', dec)
        return flow('Записано: часы %s подтверждены, сдвиг настоящий; подтвердил %s.\n\n' % (
            ' и '.join(sk[0]['sources']), who))
    if verdict not in ('yes', 'no'):
        raise Stop(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: решение по приведению — yes или no.')
    pending = {p['id']: p for p in res['proposals']}
    if what == 'all':
        chosen = [p for p in res['proposals'] if shown_ok(dec, p['id'], [])]
        if not chosen:
            raise Stop(10, 'NOTSHOWN', 'КОМАНДА НЕ ПРОШЛА: «да на всё» покрывает только показанное человеку, а '
                                       'показанных решений нет. Выполни %s consolidate — он покажет следующее.' % CMD)
    else:
        if what not in pending:
            raise Stop(10, 'UNKNOWN', 'КОМАНДА НЕ ПРОШЛА: предложения «%s» нет. Ждут решения: %s.' % (
                what, ', '.join(pending) or 'ничего'))
        chosen = [pending[what]]
        if not shown_ok(dec, what, []):
            dec['shown'][what] = {'pairs': pending[what]['pairs'], 'at': at}
            save_json('решения.json', dec)
            return answer(0, 'ASK', ask(
                'Это решение вам ещё не показывали — вот оно. НУЖНО РЕШЕНИЕ: ПРИНЯТЬ ИЛИ ОТКЛОНИТЬ. %s\n\nПринять?' %
                RP.proposal_text(pending[what]),
                '«да» — %s confirm %s yes answer=@otvet by=@kto; «нет» — %s confirm %s no answer=@otvet by=@kto '
                '(слова человека дословно — в файле .backlog/vvod/otvet.txt, имя — в .backlog/vvod/kto.txt).' % (
                    CMD, what, CMD, what)))
    word = 'принято' if verdict == 'yes' else 'отклонено'
    told = []
    for p in chosen:
        covered = [pr for pr in p['pairs'] if pr in dec['shown'][p['id']]['pairs']]
        if not covered:  # с показа пары сменились: показанное ушло, новое человек ещё не видел
            continue
        if p['kind'] == 'units':
            dec['units'].append({'id': p['id'], 'part': p['part'], 'from': p['from'], 'to': p['to'],
                                 'factor': p['factor'], 'factor_ref': p['factor_ref'], 'decision': verdict,
                                 'by': who, 'at': at})
            told.append('пересчёт %s → %s у позиции %s — %s (строк %d)' % (p['from'], p['to'], p['part'], word,
                                                                       p['rows']))
        else:
            dec['normalizations'].append({'id': p['id'], 'key_type': p['key_type'], 'rule': p['rule'],
                                          'cls': p['cls'], 'pairs': covered, 'decision': verdict, 'by': who,
                                          'at': at, 'revision': (p.get('revisions') or [None])[0]})
            told.append('%s, %s — %s (строк %d)' % (RL.KEY_TITLE[p['key_type']], C.K.RULE_TITLE[p['rule']], word,
                                                   p['rows']))
        dec['shown'].pop(p['id'], None)
    if not told:
        raise Stop(10, 'CHANGED', 'КОМАНДА НЕ ПРОШЛА: с тех пор как человеку показали предложение, выгрузки '
                                  'изменились — ничего не записано. Выполни %s consolidate: он покажет заново.' % CMD)
    save_json('решения.json', dec)
    tail = (' Написание источника сохранено рядом с приведённым — любое решение можно отменить.' if verdict == 'yes'
            else '')
    return flow('Записано: %s; решил %s.%s\n\n' % ('; '.join(told), who, tail))


def cmd_report(args):
    if args:
        raise Stop(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: report — без аргументов.')
    dec = decisions()
    res, err = compute(dec)
    if err:
        return refuse_text(err, '')
    fig = res['figures']
    q = res['questions']
    res['summary'] = {'rows': sum(f['rows'] for f in fig.values()), 'joined': sum(f['joined'] for f in fig.values()),
                      'questions': len(q['duplicates']) + len(q['orphans']) + len(q['ambiguous']) + len(
                          q['contradicted']) + len(q['units_no_factor']), 'pending': len(res['proposals'])}
    comp_p, set_p, rep_p = path_in('сведение.json'), path_in('набор.json'), path_in('отчёт.md')
    save_json('сведение.json', res)
    save_json('набор.json', RP.dataset(res))
    text = RP.render(res, show(comp_p), show(set_p))
    errs = RP.check_text(text, res)
    if errs:
        raise Stop(14, 'SELFCHECK', say('Отчёт не прошёл собственную проверку (%s) — не выпускаю. Это сбой программы: '
                                        'перешлите этот текст разработчику.' % '; '.join(errs[:3])))
    with open(rep_p, 'w', encoding='utf-8', newline='\n') as f:
        f.write(text)
    from datalib import vid as V
    dok = V.vypustit(res, text)
    s = res['summary']
    return answer(0, 'OK', say(
        '%s\nСвод готов: сведено %d из %d строк. %s%s\nПолный отчёт — файл «отчёт.md» в папке данных компании; набор '
        'для других навыков записан рядом. %s.' % (
            RP.freshness_line(res), s['joined'], s['rows'],
            ' '.join(x for x in ('Ждут вашего решения: %d.' % s['pending'] if s['pending'] else '',
                                 'Вопросов без автоисправления: %d.' % s['questions'] if s['questions'] else '') if x)
            or 'Решений и вопросов не ждёт ничего.', to_decide(text), dok),
        'Больше ничего не показывай и не пересказывай: подробности человек откроет в файле сам. Ждут решения — '
        'выполни %s consolidate: он задаст вопросы по одному.' % CMD))


def to_decide(report_text):
    """Из отчёта — только то, что решает человек (решения и вопросы без автоисправления), без служебных пометок;
    остальное остаётся в файле. Экран в несколько тысяч знаков слабая модель пересказывает, а человек не читает."""
    out = []
    for title in ('Нужно решение: принять или отклонить', 'Вопросы без автоисправления'):
        m = re.search(r'^## %s\n(.*?)(?=^## |\Z)' % re.escape(title), report_text, re.S | re.M)
        if not m:
            continue
        body = [ln for ln in m.group(1).strip().splitlines() if ln.startswith('- ')]
        if body:
            out.append('%s:\n%s' % (title, '\n'.join(body)))
    t = '\n\n'.join(out)
    t = re.sub(r'\s*\(класс \d\)', '', t.replace('`', ''))
    for tab, spec in RL.ROLES.items():      # имя вкладки набора — словами человека
        t = re.sub(r'(?<![\w.])%s(?![\w.])' % re.escape(tab), spec['title'], t)
    return ('\n\n' + t) if t else ''


def same_file(a, b):
    return os.path.normcase(os.path.realpath(a)) == os.path.normcase(os.path.realpath(b))


def in_data_dir(p):
    """Путь ведёт в папку данных компании (там записи программы)?"""
    r = os.path.normcase(os.path.realpath(p))
    for d in {data_dir(), FALLBACK}:
        k = os.path.normcase(os.path.realpath(d))
        if r == k or r.startswith(k + os.sep):
            return True
    return False


def cmd_check(args):
    if len(args) != 1:
        raise Stop(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: нужно «check <файл.md>».')
    # свой текст модели — не в папке записей программы (там её отчёт и расчёт); отчёт программы проверять можно
    if in_data_dir(args[0]) and not same_file(args[0], path_in('отчёт.md')):
        raise Stop(10, 'INPUT', 'КОМАНДА НЕ ПРОШЛА: файл %s лежит в папке данных компании — туда свои файлы не клади, '
                                'там записи программы. Запиши свой текст в файл вне этой папки (например, svodka.md '
                                'в рабочей папке) и повтори %s check с ним.' % (args[0], CMD))
    try:
        with open(args[0], encoding='utf-8') as f:
            text = f.read()
    except OSError:
        raise Stop(12, 'FILE', 'КОМАНДА НЕ ПРОШЛА: нет файла %s.' % args[0])
    except UnicodeDecodeError:
        raise Stop(10, 'ENCODING', 'КОМАНДА НЕ ПРОШЛА: файл %s не в UTF-8 — запиши его заново своим инструментом '
                                   'записи файла.' % args[0])
    # числа сверяются только с расчётом программы: ссылка документа на другой файл — не расчёт (его мог написать кто
    # угодно, и тогда проверка проверяла бы документ сам по себе)
    cp = path_in('сведение.json')
    m = re.search(r'Расчёт: `([^`]+)`', text)
    try:
        with open(cp, encoding='utf-8') as f:
            comp = json.load(f)
    except (OSError, ValueError):
        comp = None
    if not isinstance(comp, dict):
        comp = None
    errs = RP.check_text(text, comp)
    if m and not same_file(m.group(1), cp):
        errs.insert(0, 'документ называет расчётом «%s», а расчёт программы — «%s»: числа сверяются только с ним; '
                       'ссылку на расчёт оставь как в отчёте' % (m.group(1), show(cp)))
    out = path_in('проверка-%s.md' % re.sub(r'[^\w-]+', '-', os.path.basename(args[0]), flags=re.U))
    with open(out, 'w', encoding='utf-8', newline='\n') as f:
        f.write('# Проверка %s\n\nРасчёт: %s\n\n%s\n' % (args[0], show(cp), '\n'.join('- ' + e for e in errs)
                                                         if errs else 'Замечаний нет.'))
    if errs:
        return answer(10, 'DOC', 'ТВОЯ РАБОТА, человека не спрашивай. Документ %s не готов к показу:\n%s\n\nИсправь '
                                 'его: числа — только из расчёта, первой строкой — «Свежесть: …», у нуля — файл или '
                                 'вкладка, откуда он. Потом снова выполни %s check %s' % (
                                     args[0], '\n'.join('- ' + e for e in errs), CMD, args[0]))
    return answer(0, 'OK', 'Документ %s прошёл проверку: строка свежести первой, все числа есть в расчёте %s. Можно '
                           'показывать человеку.' % (args[0], show(cp)))


COMMANDS = {'sources': cmd_sources, 'set': cmd_set, 'consolidate': cmd_consolidate, 'confirm': cmd_confirm,
            'report': cmd_report, 'check': cmd_check}


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    del READ[:]
    if not argv or argv[0] not in COMMANDS:
        return answer(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: команды — %s. Пример: %s sources <папка с выгрузками>' % (
            ', '.join(COMMANDS), CMD))
    try:
        return COMMANDS[argv[0]](argv[1:])
    except Stop as e:
        return answer(e.code, e.word, e.text)
    except Exception as e:  # сбой — ответом, а не трассой
        return answer(14, 'FAILURE', say('Программа «Данные компании» остановилась на сбое (%s: %s). Перешлите этот '
                                         'текст разработчику.' % (type(e).__name__, e)))


if __name__ == '__main__':
    sys.exit(main())
