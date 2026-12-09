# -*- coding: utf-8 -*-
"""Счёт утреннего отчёта цеха: каждое число страницы считается здесь, в одном месте.

Перенос логики счёта утреннего отчёта открытого набора навыков для производства (Apache 2.0, файл
`pulse_compute.py`), с русской адаптацией: выгрузки 1С и MES, пояс площадки задаёт человек, правило ночной смены
— настройка профиля, плановые остановки (ППР) вычитаются из планового времени, деньги — рубли, ставка простоя — с
датой и сроком годности. Ссылки «pc:N» — строки того файла.

Пишет: модель отчёта (модель.json) и таблицу чисел (числа.csv). Записи дней строит здесь же, пишет `store`.
"""
import csv
import datetime
import json
import os
import re
from collections import Counter, OrderedDict, defaultdict

from shoplib.common import (Refusal, fmt_day, fmt_num, fmt_ts, get_tz, hm, intish, kratko, norm_hm, parse_date,
                            parse_num, parse_ts, po_vremeni, say, valid_hm, work)
from shoplib.profile import NIGHT_TEXT, resolve_rate
from shoplib.oformlenie import vo_skolko_raz
from shoplib.readers import ROLE_NAMES, ROLE_ROD, disputed_question, load_exports

ENGINE_VERSION = '0.1'
DAY_RECORD_VERSION = '1+ru.3'   # 1+ru.2: contract, loss_basis, unpriced пунктами; 1+ru.3: ставка «future»
DOWNTIME_RECORD_VERSION = '3+ru.2'
LOOKBACK_DAYS = 180
SEIZURE_WORDS = ('заклин', 'закусил', 'задир', 'заед', 'сорвал', 'разруш')
CORRECTIVE_KINDS = ('аварийный', 'аварийная', 'внеплановый', 'внеплановая', 'corrective')
CLOSED_WO = ('закрыт', 'закрыт.', 'выполнен', 'завершен', 'завершён', 'отменен', 'отменён', 'closed', 'complete',
             'completed', 'cancelled', 'canceled')
UNIT_ALIASES = {'шт.': 'шт', 'штук': 'шт', 'штука': 'шт', 'pcs': 'шт', 'ea': 'шт', 'each': 'шт', 'упак.': 'упак',
                'уп': 'упак', 'уп.': 'упак', 'упаковка': 'упак', 'кг.': 'кг'}
NEED = ('plan', 'output', 'downtime')
STALE_DAYS = {'plan': 1, 'output': 1, 'downtime': 1}
STALE_OTHER = 7
REASON_WORDS = {'duplicate key': 'дубль ключа', 'orphan': 'заказа нет в 1С', 'unreadable': 'количество не читается',
                'negative': 'количество меньше нуля'}
FLAG_WORDS = {'no_start': 'нет начала', 'ongoing': 'идёт', 'end_before_start': 'конец раньше начала',
              'duration_mismatch': 'минуты не сходятся с началом и концом', 'duplicate_conflict': 'дубль с разными '
              'минутами', 'future': 'время из будущего', 'negative': 'минуты меньше нуля'}
QTY_WORDS = (('good', 'годные'), ('scrap', 'брак'), ('rework', 'доработка'))
STEP_WORDS = {'pending': 'ждёт', 'skipped': 'пропущен', 'confirmed': 'подтверждён'}


def cause_words(dg):
    """Причина из записи поломки словами: подтверждённая — «подтвердил наладчик», иначе — догадка и что с ней
    у наладчика (договор downtime-record). «Наладчик проверил: …» в начале снимается — это скажет подпись."""
    c = str(dg.get('leading_cause') or '').strip().rstrip('. ')
    c = re.sub(r'^наладчик\s+(?:проверил|подтвердил|сказал|нашёл)\s*[:,—-]\s*', '', c, flags=re.I)
    c = c[:1].upper() + c[1:]
    if dg.get('diagnosis_state') == 'technician_confirmed':
        return '%s — подтвердил наладчик' % c
    return '%s — предположение, %s' % (c, {'pending': 'наладчик ещё не смотрел',
                                           'skipped': 'наладчик не проверял'}.get(dg.get('technician_step'),
                                                                                 'наладчик не подтвердил'))


RX_CYR = re.compile('[а-яё]', re.I)
RX_LAT = re.compile('[a-z]', re.I)


# ---------------------------------------------------------------- таблица чисел

class Figures:
    """Строка на каждое напечатанное число (pc:417). Страница печатает только отсюда."""

    FIELDS = ['id', 'figure', 'value', 'unit', 'period', 'source', 'filter']

    def __init__(self):
        self.rows = OrderedDict()

    def add(self, fid, label, value, source, filt, period='', unit=''):
        if fid in self.rows:
            raise ValueError('повтор числа %s' % fid)
        if isinstance(value, float):
            value = round(value, 4)
        self.rows[fid] = OrderedDict([('id', fid), ('figure', label), ('value', intish(value)), ('unit', unit),
                                      ('period', period), ('source', source), ('filter', filt)])
        return value

    def text(self, fid, label, text, source='этот прогон'):
        """Фраза кода с числами внутри — печатается дословно, сверяется дословно."""
        return self.add(fid, label, text, source, 'текст', unit='текст')

    def write(self, path):
        with open(path, 'w', encoding='utf-8-sig', newline='') as f:
            w = csv.DictWriter(f, fieldnames=self.FIELDS, delimiter=';')
            w.writeheader()
            for r in self.rows.values():
                v = r['value']
                if v is None:
                    v = 'не вычисляется'
                elif isinstance(v, float):
                    v = ('%.4f' % v).rstrip('0').rstrip('.')
                w.writerow(dict(r, value=v))


def read_figures(path):
    out = OrderedDict()
    with open(path, encoding='utf-8-sig', newline='') as f:
        for r in csv.DictReader(f, delimiter=';'):
            out[r['id']] = r
    return out


def comp_rank(items, key):
    """Ранг 1, 2, 2, 4 (pc:512)."""
    ranks, prev, r = [], object(), 0
    for i, it in enumerate(items):
        k = key(it)
        if k != prev:
            r, prev = i + 1, k
        ranks.append(r)
    return ranks


def norm_unit(u):
    u = (u or '').strip().lower()
    return UNIT_ALIASES.get(u, u)


def punct(s):
    return re.sub(r'[^0-9A-ZА-ЯЁ]', '', (s or '').upper())


# ---------------------------------------------------------------- лестница номенклатуры (pc:540, урезанная)

class Ladder:
    """Сведение номенклатуры к коду справочника. Класс: None — точно (код или артикул), 'approved' — одобрено
    человеком, 5 — пробелы и регистр, 2 — знаки, 3 — ведущие нули, 1 — не сведено. 2, 3, 5 — «предварительно»
    до «да» человека. Полная лестница — в слое данных компании."""

    def __init__(self, codes, articles, approved):
        self.codes = list(codes)
        self.exact = {c: c for c in self.codes}
        for code, art in articles.items():
            if art:
                self.exact.setdefault(art, code)
        self.approved = approved or {}
        self.cache = {}

    def match(self, raw):
        if raw not in self.cache:
            self.cache[raw] = self._match(raw)
        return self.cache[raw]

    def _match(self, raw):
        if not self.codes:
            return raw, None, None
        if raw in self.exact:
            return self.exact[raw], None, None
        a = self.approved.get(raw)
        if a:
            to = a.get('to') if isinstance(a, dict) else a
            if to in self.exact:
                return self.exact[to], 'approved', 'одобренное приведение'
        t = raw.strip()
        if RX_CYR.search(t) and RX_LAT.search(t):
            return None, 1, 'в написании смешаны кириллица и латиница'
        for k, c in self.exact.items():
            if t.lower() == k.lower():
                return c, 5, 'пробелы и регистр'
        key = punct(t)
        hits = sorted({c for k, c in self.exact.items() if punct(k) == key})
        if len(hits) == 1:
            return hits[0], 2, 'без знаков препинания'
        if len(hits) > 1:
            return None, 1, 'неоднозначно: ' + ', '.join(hits)
        if t.isdigit():
            pad = sorted({c for c in self.codes if re.sub(r'\D', '', c).lstrip('0') == t.lstrip('0') and
                          len(re.sub(r'\D', '', c)) > len(t)})
            if len(pad) == 1:
                return pad[0], 3, 'восстановлены ведущие нули'
        return None, 1, 'нет в справочнике номенклатуры'


# ---------------------------------------------------------------- счёт

class Engine:
    def __init__(self, exports, profile, site, day=None, run_time=None, breakdowns=None, tables=None, origin=None):
        """exports — папка выгрузок; tables — готовые таблицы (набор данных компании), origin — откуда они словами."""
        self.exports, self.profile, self.site = exports, profile, site
        self.origin = origin or 'выгрузки из папки %s' % str(exports).replace(os.sep, '/')
        s = (profile.get('sites') or {}).get(site) or {}
        self.s = s
        self.tzname = s['time_zone']
        self.tz = get_tz(self.tzname)
        self.day_start = s['day_start']
        self.night = s['night_shift']
        if self.night == 'end' and hm(self.day_start) < 12 * 60:
            raise Refusal(10, 'DAYRULE', say(
                'В настройках сутки начинаются в %s, а смена через полночь — «к суткам окончания». При начале суток '
                'утром ночная смена целиком внутри одних суток, и такое правило передвинет и дневную смену на '
                'завтра. Скажите, как правильно: сутки у вас начинаются вечером накануне (во сколько?) или ночная '
                'смена относится к суткам, в которые началась? Ничего не посчитано.' % self.day_start,
                'Ответ человека запиши своим инструментом записи файла: время начала суток — в .backlog/vvod/'
                'day_start.txt и выполни shop.py profile set day_start=@day_start; «к суткам начала» — '
                'shop.py profile set night_shift=начала. Потом повтори shop.py day.\n'))
        self.day_rule = 'сутки с %s; %s' % (self.day_start, NIGHT_TEXT[self.night])
        self.requested = day
        self.run_time = parse_ts(run_time, self.tz)[0].astimezone(self.tz) if run_time else \
            datetime.datetime.now(self.tz)
        self.run_pday = self.prod_day(self.run_time)    # сутки, идущие в момент прогона; позже — будущее
        self.breakdowns = breakdowns
        self.F = Figures()
        self.model = OrderedDict()
        self.checks = []
        self.assumptions = []
        self.T, self.skipped = (tables[0], list(tables[1])) if tables is not None else load_exports(exports)
        q = disputed_question(self.T)
        if q:
            raise Refusal(10, 'NUMBER', 'СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением, без своих добавлений:\n«%s»\n\n'
                                        'Когда человек ответит, исправь ячейку в выгрузке по его словам (или он исправит '
                                        'сам) и повтори shop.py day.\n' % q)

    # -- служебное
    def t(self, role):
        return self.T.get(role)

    def check(self, ok, what):
        self.checks.append({'check': what, 'ok': bool(ok)})

    def clock(self, role):
        """Пояс часов выгрузки: из профиля, иначе местное время площадки — и это сказано в допущениях."""
        z = (self.s.get('source_clocks') or {}).get(role)
        if z and z != 'local':
            return get_tz(z), z
        return self.tz, 'local'

    def prod_day(self, ts):
        """Производственные сутки времени площадки (pc:677) + наше правило «к суткам окончания»."""
        loc = ts.astimezone(self.tz)
        d = (loc - datetime.timedelta(minutes=hm(self.day_start))).date()
        return d + datetime.timedelta(days=1) if self.night == 'end' else d

    def shift_of(self, ts):
        if not self.shifts:
            return None
        loc = ts.astimezone(self.tz)
        m = loc.hour * 60 + loc.minute
        prior = [x for x in self.shifts if hm(x) <= m]
        return prior[-1] if prior else self.shifts[-1]

    # -- контекст
    def context(self):
        out = self.t('output')
        seen = sorted({norm_hm(r['shift']) for r in out.rows if valid_hm(r.get('shift'))}, key=hm) \
            if out and out.has('shift') else []
        self.shifts = list(self.s.get('shifts') or seen)
        if not self.s.get('shifts') and seen:
            self.assumptions.append('Смены взяты из выгрузки выпуска (%s): в профиле они не заданы.' %
                                    ', '.join(seen))
        for role, col in (('downtime', 'started_at'), ('maintenance', 'opened')):
            tb = self.t(role)
            if tb and tb.rows and all(re.search(r'(?:[+-]\d{2}:?\d{2}|Z)$', r.get(col) or '') for r in tb.rows):
                continue      # время в выгрузке с поясом (так пишет набор данных компании): допущения нет
            if self.t(role) and (self.s.get('source_clocks') or {}).get(role) in (None, 'local'):
                self.assumptions.append('Время в выгрузке «%s» без часового пояса прочитано как местное, %s%s.' % (
                    ROLE_NAMES[role], po_vremeni(self.tzname),
                    '' if (self.s.get('source_clocks') or {}).get(role) else ': часы выгрузки в профиле не заданы'))
        self.model['meta'] = OrderedDict([
            ('engine_version', ENGINE_VERSION), ('site', self.site), ('company', self.profile.get('company')),
            ('time_zone', self.tzname), ('day_start', self.day_start), ('night_shift', self.night),
            ('day_boundary', self.day_rule), ('shifts', self.shifts),
            ('run_time', self.run_time.isoformat()), ('run_time_local', fmt_ts(self.run_time)),
            ('exports', str(self.exports).replace(os.sep, '/')), ('origin', self.origin),
            ('assumptions', self.assumptions),
            ('files_used', OrderedDict((r, tb.name) for r, tb in self.T.items())),
            ('files_not_used', self.skipped)])

    # -- номенклатура
    def normalize(self):
        items = self.t('items')
        self.items = OrderedDict()
        articles = {}
        if items:
            for r in items.rows:
                self.items[r['code']] = r
                articles[r['code']] = r.get('article', '')
            self.master_source = '%s (справочник номенклатуры)' % items.name
        else:
            self.master_source = None
            for role in ('work_orders', 'plan'):
                tb = self.t(role)
                if tb:
                    for r in tb.rows:
                        self.items.setdefault(r['part_number'], {})
                    self.master_source = '%s (справочника номенклатуры нет)' % tb.name
                    break
        self.ladder = Ladder(self.items.keys(), articles, self.profile.get('approved'))
        self.norm_log = OrderedDict()
        self.unmatched = OrderedDict()
        for role in ('plan', 'output', 'work_orders', 'ncrs', 'routings'):
            tb = self.t(role)
            if not tb or not tb.has('part_number'):
                continue
            for r in tb.rows:
                raw = r['part_number']
                canon, cls, rule = self.ladder.match(raw)
                r['_part'] = canon if canon is not None else raw
                r['_class'] = cls
                r['_provisional'] = cls in (2, 3, 5)
                if cls in (2, 3, 5, 'approved'):
                    e = self.norm_log.setdefault((tb.name, raw), OrderedDict([
                        ('source', tb.name), ('verbatim', raw), ('canonical', canon), ('class', cls), ('rule', rule),
                        ('state', 'одобрено' if cls == 'approved' else 'предложено, ждёт «да»'), ('rows', 0)]))
                    e['rows'] += 1
                elif cls == 1 and role in ('plan', 'output'):
                    e = self.unmatched.setdefault((tb.name, raw), OrderedDict([
                        ('source', tb.name), ('verbatim', raw), ('why', rule), ('rows', 0)]))
                    e['rows'] += 1
        self.model['normalizations'] = list(self.norm_log.values())

    def display(self, part):
        """Как показывать позицию человеку: артикул, если он есть, иначе код."""
        r = self.items.get(part) or {}
        return r.get('article') or part

    # -- свежесть и покрытие (pc:707–855)
    def freshness(self):
        cov = OrderedDict()
        unread = defaultdict(list)
        self.future = []
        dclock, _ = self.clock('downtime')
        for role in self.T:
            tb = self.t(role)
            col = {'plan': 'plan_date', 'output': 'production_day', 'downtime': 'started_at'}.get(role)
            if not col or not tb.has(col):
                continue
            days = []
            for r in tb.rows:
                v = r.get(col, '')
                if role == 'downtime':
                    ts, _ = parse_ts(v, dclock)
                    if ts is None:
                        if v:
                            unread[role].append(v)
                        continue
                    if ts > self.run_time:
                        self.future.append({'source': tb.name, 'value': v, 'ref': tb.ref(r), 'role': role,
                                            'shown': fmt_ts(ts.astimezone(self.tz))})
                        continue
                    days.append(self.prod_day(ts))
                else:
                    d = parse_date(v)
                    if d is None:
                        if v:
                            unread[role].append(v)
                        continue
                    if role == 'output' and d > self.run_pday:   # выпуск суток, которые ещё не начались
                        self.future.append({'source': tb.name, 'value': v, 'ref': tb.ref(r), 'role': role,
                                            'shown': fmt_day(d)})
                        continue
                    days.append(d)
            if days:
                cov[role] = OrderedDict([('file', tb.name), ('first', str(min(days))), ('last', str(max(days))),
                                         ('rows', len(tb.rows))])
        # когда сформирована каждая выгрузка: манифест, иначе время файла
        formed = {}
        man = self.t('manifest')
        mtz = self.tz
        if man:
            for r in man.rows:
                ts, _ = parse_ts(r.get('formed', ''), mtz)
                if ts:
                    formed[r['file'].strip()] = (ts, 'манифест выгрузок')
        sources = []
        run_day = self.run_time.date()
        for role, tb in self.T.items():
            if role == 'manifest':
                continue
            fname = getattr(tb, 'file', None) or os.path.basename(tb.path)
            ts, basis = formed.get(fname, (None, None))
            if ts is None:
                ts = datetime.datetime.fromtimestamp(os.path.getmtime(tb.path), self.tz)
                basis = 'время файла'
            untrusted = any(f['role'] == role for f in self.future)
            future_ts = ts > self.run_time
            age = None if (untrusted or future_ts) else (run_day - ts.astimezone(self.tz).date()).days
            limit = STALE_DAYS.get(role, STALE_OTHER)
            sources.append(OrderedDict([
                ('role', role), ('name', ROLE_NAMES[role]), ('file', tb.name), ('formed', ts.isoformat()),
                ('formed_basis', basis), ('age_days', age), ('stale', age is not None and age > limit),
                ('stale_limit_days', limit), ('untrusted', untrusted or future_ts),
                ('coverage', cov.get(role)), ('encoding', tb.enc)]))
        # какие сутки (pc:797–810): заданы → берём; иначе последние, покрытые тремя выгрузками; никогда «сегодня»
        newest = [min(datetime.date.fromisoformat(cov[r]['last']), run_day) for r in ('output', 'downtime') if r in cov]
        newest_day = max(newest) if newest else (min(datetime.date.fromisoformat(cov['plan']['last']), run_day)
                                                 if 'plan' in cov else None)
        if self.requested:
            day = parse_date(self.requested)
            if not day:
                raise Refusal(11, 'USAGE', work('Сутки задаются датой ГГГГ-ММ-ДД: day=2026-12-03.'))
            if day > self.run_pday:
                raise Refusal(10, 'FUTUREDAY', say('Сутки %s ещё не наступили — отчёт за них не строю: всё, что в '
                                                   'выгрузках за эти сутки, — из будущего. Назовите прошедшие сутки.' %
                                                   fmt_day(day)))
            self.day_source = 'заданы'
        else:
            ends = [datetime.date.fromisoformat(cov[r]['last']) for r in NEED if r in cov]
            day = min(ends) if len(ends) == len(NEED) else newest_day
            self.day_source = 'последние сутки, покрытые выгрузками плана, выпуска и простоев' \
                if len(ends) == len(NEED) else 'новейшие сутки выпуска или простоев (не все три выгрузки есть)'
        if day is None:
            raise Refusal(10, 'NODATA', say('В папке выгрузок нет ни плана, ни выпуска, ни простоев с читаемыми '
                                            'датами — отчёт не из чего строить. Ничего не посчитано.'))
        self.day = day
        gaps = []
        for r in NEED:
            if r not in self.T:
                gaps.append('не пришла выгрузка «%s»' % ROLE_NAMES[r])
        for r in NEED:
            if r in cov and not (cov[r]['first'] <= str(day) <= cov[r]['last']):
                gaps.append('выгрузка «%s» не покрывает %s (в ней %s — %s)' % (
                    ROLE_NAMES[r], fmt_day(day), fmt_day(cov[r]['first']), fmt_day(cov[r]['last'])))
        for r in NEED:
            if unread.get(r):
                gaps.append('в выгрузке «%s» даты не читаются в %d строк (первая: «%s»)' % (
                    ROLE_NAMES[r], len(unread[r]), unread[r][0]))
            elif self.t(r) and self.t(r).rows and r not in cov:
                gaps.append('в выгрузке «%s» нет колонки даты — строки не отнести к суткам' % ROLE_NAMES[r])
        self.cov = cov
        landed = [datetime.datetime.fromisoformat(s['formed']) for s in sources
                  if s['role'] in NEED and not s['untrusted']]
        as_of = max(landed) if landed else None
        age = (run_day - newest_day).days if newest_day else None
        self.model['freshness'] = OrderedDict([
            ('production_day', str(day)), ('day_source', self.day_source),
            ('newest_production_day', str(newest_day) if newest_day else None), ('days_old', age),
            ('data_as_of', as_of.isoformat() if as_of else None), ('gaps', gaps), ('sources', sources),
            ('future_timestamps', self.future), ('data_complete', not gaps)])

    def headline(self):
        """Строка свежести — первым, что видит человек (только безопасность выше)."""
        fr = self.model['freshness']
        F = self.F
        parts = []   # [вид, номер строки таблицы чисел или выгрузка] — по порядку важности
        for i, g in enumerate([g for g in fr['gaps'] if g.startswith('не пришла')]):
            F.text('fresh.missing.%d' % i, 'Не пришла выгрузка', g[:1].upper() + g[1:])
            parts.append(['missing', 'fresh.missing.%d' % i])
        for s in fr['sources']:
            if s['untrusted']:
                mine = [f for f in self.future if f['role'] == s['role']]
                last = max(mine, key=lambda f: f['value'])['shown'] if mine else \
                    fmt_ts(parse_ts(s['formed'], self.tz)[0])
                fid = 'fresh.untrusted.%s' % s['role']
                F.text(fid, 'Источник не доверен: %s' % s['name'],
                       'В выгрузке «%s» %s из будущего (до %s): эти строки в счёт не вошли, возраст выгрузки '
                       'не называем' % (s['name'], 'сутки' if s['role'] == 'output' else 'время', last))
                parts.append(['untrusted', fid])
        for s in fr['sources']:
            if s['stale']:
                F.add('fresh.age.%s' % s['role'], 'Возраст выгрузки «%s», дней' % s['name'], s['age_days'],
                      s['file'], 'сегодня − дата формирования (%s)' % s['formed_basis'], unit='дн.')
                parts.append(['stale', s['role']])
        if fr['days_old'] is not None and fr['days_old'] > 1:
            parts.append(['old', None])
        for i, g in enumerate([g for g in fr['gaps'] if not g.startswith('не пришла')]):
            F.text('fresh.gap.%d' % i, 'Пробел данных', g[:1].upper() + g[1:])
            parts.append(['gap', 'fresh.gap.%d' % i])
        F.add('fresh.days_old', 'Дней от новейших суток в выгрузках до сегодня', fr['days_old'],
              'выгрузки выпуска и простоев', 'сегодня − новейшие сутки')
        F.add('fresh.future', 'Строк из будущего', len(self.future), 'выгрузки выпуска и простоев',
              'начало простоя позже текущего времени; сутки выпуска позже сегодняшних')
        self.model['freshness']['headline'] = parts

    # -- выпуск (pc:857–999)
    def output(self):
        out, wos = self.t('output'), self.t('work_orders')
        self.WO = OrderedDict((r['production_wo'], r) for r in wos.rows) if wos else OrderedDict()
        self.out_rows, self.problems, self.dups, self.unit_conflicts = [], [], [], OrderedDict()
        if not out:
            return
        grain = defaultdict(list)
        for r in out.rows:
            part = r.get('_part') or r.get('part_number')
            good = parse_num(r.get('qty_good'))
            scrap = parse_num(r['qty_scrap']) if out.has('qty_scrap') else None
            unit = norm_unit(r.get('uom')) if out.has('uom') else None
            iu = norm_unit((self.items.get(part) or {}).get('uom')) or None
            d = parse_date(r.get('production_day', ''))
            if d and d > self.run_pday:     # сутки ещё не начались: строка не доверена (названа в свежести)
                continue
            rec = OrderedDict([
                ('ref', out.ref(r)), ('work_order', r['production_wo']), ('part', part),
                ('part_verbatim', r.get('part_number')), ('class', r.get('_class')),
                ('provisional', r.get('_provisional', False)), ('good', good), ('scrap', scrap),
                ('scrap_recorded', scrap is not None),
                ('rework', parse_num(r.get('qty_rework')) if out.has('qty_rework') else None),
                ('unit', unit), ('item_unit', iu), ('unit_conflict', bool(unit and iu and unit != iu)),
                ('shift', norm_hm(r['shift']) if valid_hm(r.get('shift')) else r.get('shift')),
                ('day', str(d) if d else None), ('lot', r.get('lot_number') or None),
                ('asset', r.get('asset_id') or None), ('in_erp', r['production_wo'] in self.WO),
                ('held_out', None if good is not None else 'unreadable')])
            # количество меньше нуля — не данные выпуска, а, похоже, сторно: строка вне итогов, OEE и рублей, и
            # названа человеку; что значит минус, скажет предприятие (молча не вычитается)
            neg = ['%s %s' % (w, fmt_num(intish(rec[k]))) for k, w in QTY_WORDS if rec[k] is not None and rec[k] < 0]
            if neg:
                rec['held_out'] = rec['held_out'] or 'negative'
                self.problems.append(OrderedDict([
                    ('class', 'negative'), ('name', 'количество меньше нуля'), ('key', rec['work_order']),
                    ('what', '%s (%s, сутки %s, смена %s): %s — меньше нуля, похоже на сторно; строка не взята ни в '
                             'итоги, ни в OEE, ни в рубли, пока не скажут, что значит минус' % (
                                 rec['work_order'], rec['part_verbatim'], fmt_day(rec['day']), rec['shift'],
                                 ', '.join(neg)))]))
            self.out_rows.append(rec)
            grain[(rec['work_order'], rec['shift'], rec['day'])].append(rec)
        for (wo, sh, d), rs in grain.items():   # класс 8 на зерне «заказ, смена, сутки»
            if len(rs) > 1:
                for x in rs:
                    x['held_out'] = 'duplicate key'
                allrows = [x for x in self.out_rows if x['work_order'] == wo]
                n = len(self.dups)
                self.dups.append({'work_order': wo, 'shift': sh, 'day': d})
                vals = ' / '.join(fmt_num(x['good']) for x in rs)
                self.F.add('dup.%d.values' % n, 'Годные в спорных строках %s' % wo,
                           ' / '.join(str(intish(x['good'])) for x in rs), out.name,
                           'заказ, смена и сутки совпадают; ни одна не выбрана и не сложена')
                self.problems.append(OrderedDict([
                    ('class', 8), ('name', 'дубль ключа'), ('key', wo),
                    ('what', '%s: строк у заказа %d, на %s смене %s спорных %d (годные %s); ни одна не взята в '
                             'итоги, пока не скажут, какая верна' % (wo, len(allrows), fmt_day(d), sh, len(rs), vals))]))
        if wos:
            for x in self.out_rows:
                if not x['in_erp']:
                    x['held_out'] = x['held_out'] or 'orphan'
                    self.problems.append(OrderedDict([
                        ('class', 1), ('name', 'сирота'), ('key', x['work_order']),
                        ('what', '%s в выпуске MES (%s, сутки %s, смена %s) — заказа нет в выгрузке 1С' % (
                            x['work_order'], x['part_verbatim'], fmt_day(x['day']), x['shift']))]))
        units = defaultdict(set)
        for x in self.out_rows:
            if x['unit_conflict']:
                units[x['part']].add(x['unit'])
        for part, us in units.items():
            iu = next(x['item_unit'] for x in self.out_rows if x['part'] == part)
            self.unit_conflicts[part] = {'export_units': sorted(us), 'item_unit': iu}
            self.problems.append(OrderedDict([
                ('class', 'units'), ('name', 'разные единицы'), ('key', self.display(part)),
                ('what', '%s: в выпуске MES — %s, в справочнике 1С — %s; коэффициента пересчёта нет — ни '
                         'отклонения, ни рублей' % (self.display(part), '/'.join(sorted(us)), iu))]))

    def shift_coverage(self):
        """Сутки без обычной смены — неполные сутки (pc:2114)."""
        by_day = defaultdict(set)
        for x in self.out_rows:
            if x['day'] and valid_hm(x['shift']):
                by_day[x['day']].add(x['shift'])
        self.partial = {}
        if self.s.get('shifts'):
            usual = list(self.s['shifts'])
        elif len(by_day) >= 3:
            counts = Counter(sh for v in by_day.values() for sh in v)
            usual = sorted((sh for sh, c in counts.items() if c * 2 > len(by_day)), key=hm)
        else:
            usual = []
        for d, have in by_day.items():
            if have and any(sh not in have for sh in usual):
                self.partial[d] = 'в выгрузке выпуска за %s есть только смена %s; обычные смены — %s' % (
                    fmt_day(d), ', '.join(sorted(have, key=hm)), ', '.join(usual))
        g = self.partial.get(str(self.day))
        if g:
            self.model['freshness']['gaps'].append(g)
            self.model['freshness']['data_complete'] = False

    # -- простои (pc:1001–1031)
    def downtime(self):
        dt = self.t('downtime')
        self.events = []
        if not dt:
            return
        dclock, _ = self.clock('downtime')
        ppr = {c.upper() for c in self.profile.get('ppr_codes') or []}
        uncoded = {c.lower() for c in self.profile.get('uncoded_codes') or []}
        seen = OrderedDict()
        for r in dt.rows:
            s, _ = parse_ts(r.get('started_at', ''), dclock)
            e, _ = parse_ts(r.get('ended_at', ''), dclock) if dt.has('ended_at') else (None, False)
            s = s.astimezone(self.tz) if s else None
            e = e.astimezone(self.tz) if e else None
            stated = parse_num(r.get('minutes')) if dt.has('minutes') else None
            code = (r.get('reason_code') or '').strip()
            flags, minutes = [], None
            if s is None:
                flags.append('no_start')
            elif s > self.run_time:
                flags.append('future')
            elif stated is not None and stated < 0:    # минуты меньше нуля — не длительность: вне сумм и рублей
                flags.append('negative')
            elif e is None and not stated:
                flags.append('ongoing')
            elif e is None:
                minutes = stated
            else:
                span = (e - s).total_seconds() / 60.0
                if span < 0:
                    flags.append('end_before_start')
                elif stated is not None and abs(stated - span) > 1:
                    flags.append('duration_mismatch')
                else:
                    minutes = stated if stated is not None else span
            ev = OrderedDict([
                ('ref', dt.ref(r)), ('asset', r.get('asset_id', '')), ('start', s), ('end', e),
                ('start_local', fmt_ts(s) if s else None), ('end_local', fmt_ts(e) if e else None),
                ('day', str(self.prod_day(s)) if s and 'future' not in flags else None),
                ('shift', self.shift_of(s) if s else None), ('stated_minutes', stated), ('minutes', minutes),
                ('flags', flags), ('code', code or '(пусто)'), ('uncoded', code == '' or code.lower() in uncoded),
                ('planned_stop', code.upper() in ppr), ('text', r.get('comment', '')), ('excluded', None),
                ('source', 'mes_export'), ('diagnosis', None)])
            if 'future' in flags:
                ev['excluded'] = 'время из будущего'
            key = (ev['asset'], s.isoformat() if s else ev['ref'])
            same = seen.get(key)
            if same is not None and s is not None:
                ident = (same['end'], same['stated_minutes'], same['code']) == (e, stated, ev['code'])
                ev['excluded'] = 'повтор строки' if ident else 'дубль с разными минутами'
                if not ident and 'duplicate_conflict' not in same['flags']:
                    same['flags'].append('duplicate_conflict')
                    same['minutes'] = None
                self.problems.append(OrderedDict([
                    ('class', 'dup_downtime'), ('name', 'повтор строки простоя'), ('key', ev['asset']),
                    ('what', '%s, начало %s: строка простоя повторена (%s и %s)%s' % (
                        ev['asset'], ev['start_local'], same['ref'], ev['ref'],
                        '; одинаковые — учтена один раз' if ident else
                        '; минуты разные — минуты события не доверены, событие учтено один раз'))]))
            else:
                seen[key] = ev
            self.events.append(ev)

    def live(self, evs):
        """События, которые считаются: не исключённые, не плановые остановки."""
        return [e for e in evs if not e['excluded'] and not e['planned_stop']]

    # -- записи поломок (pc:1638–1688; договор downtime-record)
    def fold_breakdowns(self):
        blocked, flagged, matched, rejected, own, assessed = [], [], [], [], [], set()
        recs = []
        folder = self.breakdowns
        if folder and os.path.isdir(folder):
            for fn in sorted(os.listdir(folder)):
                if not fn.lower().endswith('.json'):
                    continue
                try:
                    with open(os.path.join(folder, fn), encoding='utf-8-sig') as f:
                        d = json.load(f)
                except (OSError, ValueError):
                    rejected.append({'file': fn, 'why': 'файл не читается как JSON'})
                    continue
                for i, rec in enumerate(d if isinstance(d, list) else [d]):
                    if isinstance(rec, dict):
                        recs.append(('%s#%d' % (fn, i + 1) if isinstance(d, list) else fn, rec))
        required = ('site', 'asset_id', 'asset_id_verbatim', 'source_system', 'source_ref', 'diagnosis_state',
                    'technician_step')
        superseded = []
        for fn, rec in recs:
            if rec.get('site') and rec.get('site') != self.site:
                continue
            if rec.get('diagnosis_state') == 'superseded':   # заменена новым разбором той же остановки — не учитывается
                superseded.append(OrderedDict([('file', fn), ('asset', rec.get('asset_id')),
                                               ('superseded_by', rec.get('superseded_by'))]))
                continue
            s, had_zone = parse_ts(rec.get('started_at') or '', self.tz)
            e, _ = parse_ts(rec.get('ended_at') or '', self.tz)
            pday = parse_date(rec.get('production_day') or '')
            sf = rec.get('safety_flagged')
            item = OrderedDict([
                ('file', fn), ('asset', rec.get('asset_id')), ('start', fmt_ts(s) if s else None),
                ('started_at', rec.get('started_at')),
                ('reason_code', rec.get('reason_code')), ('leading_cause', rec.get('leading_cause')),
                ('diagnosis_state', rec.get('diagnosis_state')), ('technician_step', rec.get('technician_step')),
                ('safety_flagged', sf if isinstance(sf, bool) else None), ('safety_reason', rec.get('safety_reason'))])
            if not isinstance(sf, bool):
                item['why'] = 'нет отметки о безопасности — безопасность неизвестна'
                blocked.append(item)
                continue
            miss = [k for k in required if not rec.get(k)]
            if s is None or not had_zone:
                miss.append('started_at с поясом')
            if pday is None:
                miss.append('production_day')
            if miss:
                item['why'] = 'не хватает: ' + ', '.join(miss)
                rejected.append(item)
                if sf:      # отметка прочитана до проверки полей: отклонённая запись с угрозой — всё равно угроза
                    flagged.append(item)
                continue
            assessed.add(str(rec.get('asset_id')))
            if sf:
                flagged.append(item)
            stated = parse_num(rec.get('duration_minutes'))
            span = (e - s).total_seconds() / 60 if e else None
            if e is None:
                rflags = ['ongoing']
            elif span < 0:
                rflags = ['end_before_start']
            elif stated is not None and stated < 0:
                rflags = ['negative']
            elif stated is None or abs(stated - span) > 1:
                rflags = ['duration_mismatch']
            else:
                rflags = []
            mins = stated if not rflags else None
            sh = self.shift_of(s)
            cand = [m for m in self.events if m['source'] == 'mes_export' and not m['excluded'] and m['start']
                    and m['asset'] == rec.get('asset_id') and m['day'] == str(pday) and m['shift'] == sh]
            if cand:   # та же остановка в выгрузке MES: тот же станок, та же смена тех же суток — учитывается один раз
                m = min(cand, key=lambda m: abs((m['start'] - s).total_seconds()))
                m['diagnosis'] = item
                item['matched_mes_row'] = m['start_local']
                item['mes_ref'] = m['ref']
                if e is None and m['end'] is not None:
                    # запись поломки: станок стоит; MES: остановка закончена — расхождение называется, а не
                    # выбирается молча. Минуты суток — по MES (запись их не знает), станок — «стоит по записи».
                    m['record_down'] = True
                    item['mes_end'] = m['end_local']
                matched.append(item)
                continue
            s_loc = s.astimezone(self.tz)
            self.events.append(OrderedDict([
                ('ref', 'поломки/%s' % fn), ('asset', rec.get('asset_id')), ('start', s_loc),
                ('end', e.astimezone(self.tz) if e else None), ('start_local', fmt_ts(s_loc)),
                ('end_local', fmt_ts(e.astimezone(self.tz)) if e else None), ('day', str(pday)), ('shift', sh),
                ('stated_minutes', stated), ('minutes', mins),
                ('flags', rflags),
                ('code', rec.get('reason_code') or '(пусто)'),
                ('uncoded', not rec.get('reason_code') or str(rec.get('reason_code')).lower() in
                 {c.lower() for c in self.profile.get('uncoded_codes') or []}),
                ('planned_stop', False), ('text', rec.get('reason_text') or ''), ('excluded', None),
                ('source', 'breakdown_diagnosis'), ('diagnosis', item)]))
            own.append(item)
        self.model['breakdowns'] = OrderedDict([
            ('folder', folder.replace(os.sep, '/') if folder else None), ('records', len(recs)),
            ('blocked_safety_unknown', blocked), ('safety_flagged', flagged), ('matched_to_mes_row', matched),
            ('own_rows', own), ('rejected', rejected), ('superseded', superseded),
            ('assets_with_record', sorted(assessed))])

    def record_causes(self):
        """Станок → последняя учтённая запись поломки с причиной (сопоставленная с MES или своей строкой)."""
        b = self.model['breakdowns']
        best = OrderedDict()
        for it in b['matched_to_mes_row'] + b['own_rows']:
            if not it.get('leading_cause'):
                continue
            s, _ = parse_ts(it.get('started_at') or '', self.tz)
            was = best.get(it['asset'])
            if was is None or (s and was[0] and s > was[0]):
                best[it['asset']] = (s, it)
        return OrderedDict((a, v[1]) for a, v in best.items())

    # -- рейтинги (pc:1055–1145)
    def rank_events(self, evs, label, period):
        pool = self.live(evs)
        trusted = [e for e in pool if e['minutes'] is not None]

        def agg(key, rows_in):
            g = OrderedDict()
            for e in rows_in:
                a = g.setdefault(key(e), OrderedDict([('key', key(e)), ('events', 0), ('minutes', 0.0),
                                                      ('ongoing', 0), ('held_out', 0)]))
                a['events'] += 1
                if 'ongoing' in e['flags']:
                    a['ongoing'] += 1
                elif e['minutes'] is None:
                    a['held_out'] += 1
                else:
                    a['minutes'] += e['minutes']
            rows = list(g.values())
            for a in rows:
                a['minutes'] = intish(round(a['minutes'], 2))
            by_min = sorted(rows, key=lambda a: (-a['minutes'], -a['events'], str(a['key'])))
            by_ev = sorted(rows, key=lambda a: (-a['events'], -a['minutes'], str(a['key'])))
            rm = dict(zip([a['key'] for a in by_min], comp_rank(by_min, lambda a: a['minutes'])))
            re_ = dict(zip([a['key'] for a in by_ev], comp_rank(by_ev, lambda a: a['events'])))
            for a in rows:
                a['rank_minutes'], a['rank_events'] = rm[a['key']], re_[a['key']]
            return by_min, by_ev

        assets_m, assets_e = agg(lambda e: e['asset'], pool)
        codes_m, codes_e = agg(lambda e: e['code'], [e for e in pool if not e['uncoded']])
        other = [e for e in pool if e['uncoded']]
        out = OrderedDict([
            ('label', label), ('events', len(pool)), ('minutes', intish(round(sum(e['minutes'] for e in trusted), 2))),
            ('ongoing', sum(1 for e in pool if 'ongoing' in e['flags'])),
            ('held_out', [OrderedDict([('asset', e['asset']), ('start', e['start_local']), ('flags', e['flags'])])
                          for e in pool if e['minutes'] is None and 'ongoing' not in e['flags']]),
            ('uncoded_events', len(other)),
            ('uncoded_minutes', intish(round(sum(e['minutes'] for e in other if e['minutes'] is not None), 2))),
            ('by_asset', assets_m), ('by_asset_events', assets_e), ('by_code', codes_m), ('by_code_events', codes_e)])
        f, p = self.F, 'dt.%s' % label
        f.add(p + '.events', 'События простоя [%s]' % period, out['events'], 'выгрузка простоев', period, label)
        f.add(p + '.minutes', 'Минуты простоя, только доверенные [%s]' % period, out['minutes'], 'выгрузка простоев',
              period + '; без идущих, «конец раньше начала», «минуты не сходятся» и ППР', label, 'мин')
        f.add(p + '.ongoing', 'Идущие простои, длина неизвестна [%s]' % period, out['ongoing'], 'выгрузка простоев',
              period, label)
        f.add(p + '.held', 'События с недоверенными минутами [%s]' % period, len(out['held_out']),
              'выгрузка простоев', period, label)
        f.add(p + '.uncoded_events', 'События с причиной «прочее» или пустой [%s]' % period, out['uncoded_events'],
              'выгрузка простоев', period, label)
        f.add(p + '.uncoded_minutes', 'Минуты с причиной «прочее» или пустой [%s]' % period, out['uncoded_minutes'],
              'выгрузка простоев', period, label, 'мин')
        f.add(p + '.uncoded_share', 'Доля событий «прочее» [%s]' % period,
              round(out['uncoded_events'] / out['events'], 4) if out['events'] else None, 'выгрузка простоев',
              'прочее / все события', label, 'доля')
        f.add(p + '.uncoded_min_share', 'Доля минут «прочее» [%s]' % period,
              round(out['uncoded_minutes'] / out['minutes'], 4) if out['minutes'] else None, 'выгрузка простоев',
              'прочее / доверенные минуты; не вычисляется без минут', label, 'доля')
        for kind, rows in (('asset', assets_m), ('code', codes_m)):
            for a in rows:
                for fld in ('events', 'minutes', 'ongoing', 'held_out', 'rank_minutes', 'rank_events'):
                    f.add('%s.%s.%s.%s' % (p, kind, a['key'], fld), '%s %s, %s [%s]' % (
                        'Станок' if kind == 'asset' else 'Причина', a['key'], fld, period), a[fld],
                        'выгрузка простоев', period, label)
        self.check(sum(a['events'] for a in assets_m) == out['events'], '%s: события станков = итог' % label)
        self.check(abs(sum(a['minutes'] for a in assets_m) - out['minutes']) < 1e-6,
                   '%s: минуты станков = итог' % label)
        self.check(sum(a['events'] for a in codes_m) + out['uncoded_events'] == out['events'],
                   '%s: с причиной + без причины = итог' % label)
        return out

    # -- сутки (pc:1146–1395)
    def days(self):
        plan, rout = self.t('plan'), self.t('routings')
        self.plan_rows = []
        if plan:
            for r in plan.rows:
                d = parse_date(r.get('plan_date', ''))
                self.plan_rows.append(OrderedDict([
                    ('part', r.get('_part') or r['part_number']), ('part_verbatim', r['part_number']),
                    ('provisional', r.get('_provisional', False)), ('qty', parse_num(r.get('qty'))),
                    ('day', str(d) if d else None), ('asset', r.get('asset_id') or None),
                    ('work_center', r.get('work_center') or None),
                    ('planned_hours', parse_num(r.get('planned_hours')) if plan.has('planned_hours') else None)]))
        self.ideal = {}
        if rout:
            col, factor = ('run_min', 1.0) if rout.has('run_min') else (('run_hours', 60.0) if rout.has('run_hours')
                                                                        else (None, None))
            if col:
                for r in rout.rows:
                    v = parse_num(r.get(col))
                    if v is not None:
                        k = (r.get('_part') or r['part_number'], r.get('work_center') or None)
                        self.ideal[k] = self.ideal.get(k, 0.0) + v * factor
        self.asset_wc = {}
        if self.t('assets'):
            for r in self.t('assets').rows:
                if r.get('work_center'):
                    self.asset_wc[r['asset_id']] = r['work_center']
        self.rate, self.rate_source, self.rate_note = resolve_rate(self.profile, self.run_time.date())
        all_days = sorted({x['day'] for x in self.out_rows if x['day']} | {x['day'] for x in self.plan_rows if x['day']}
                          | {e['day'] for e in self.events if e['day']})
        self.perday = OrderedDict((d, self.one_day(d)) for d in all_days)

    def standing(self, d):
        """Остановки, по которым станок стоит к концу суток d: не закончена (ongoing) или в MES закончена, а по записи
        поломки станок стоит (record_down — расхождение называется отдельно); с прежних суток — пока по станку не
        началась следующая остановка. Один источник и для «стоят к концу суток», и для исключений «станок стоит»
        (проверка Fable 07.12: страница писала «в записи суток он стоит» и тут же «стоящих станков нет»)."""
        live = [e for e in self.live(self.events) if e['day'] and e['start']]
        out = []
        for e in live:
            if e['day'] > d or not ('ongoing' in e['flags'] or e.get('record_down')):
                continue
            if e['day'] < d and any(x['asset'] == e['asset'] and x['start'] > e['start'] and x['day'] <= d
                                    for x in live):
                continue
            out.append(e)
        return out

    def carried_open(self, d):
        """Остановки, начатые раньше суток d и не закончившиеся: станок стоит и в сутки d, пока по нему не началась
        следующая остановка (её начало — знак, что станок между ними работал)."""
        live = [e for e in self.live(self.events) if e['day'] and e['start']]
        out = []
        for e in live:
            if 'ongoing' not in e['flags'] or e['day'] >= d:
                continue
            if not any(x['asset'] == e['asset'] and x['start'] > e['start'] and x['day'] <= d for x in live):
                out.append(e)
        return out

    def one_day(self, d):
        outs = [x for x in self.out_rows if x['day'] == d]
        plans = [x for x in self.plan_rows if x['day'] == d]
        evs_all = [e for e in self.events if e['day'] == d and not e['excluded']]
        evs = self.live(evs_all)
        has_dt = self.covers('downtime', d)      # выгрузки нет или она не покрывает сутки — простоев не видно, не 0
        has_out = self.covers('output', d)
        carried = self.carried_open(d)
        parts = OrderedDict()

        def new(part):
            return OrderedDict([('part', part), ('display', self.display(part)), ('planned', None), ('good', None),
                                ('rows_counted', 0), ('plan_spellings', set()), ('mes_spellings', set()),
                                ('units', set()), ('provisional', False), ('held_out_rows', []), ('status', None),
                                ('variance', None), ('variance_pct', None)])
        for x in plans:
            a = parts.setdefault(x['part'], new(x['part']))
            a['planned'] = (a['planned'] or 0) + (x['qty'] or 0)
            a['plan_spellings'].add(x['part_verbatim'])
            a['provisional'] = a['provisional'] or bool(x['provisional'])
        for part in {x['part'] for x in plans if x['qty'] is None}:   # нечитаемый план — не 0
            parts[part]['planned'] = None
        for x in outs:
            a = parts.setdefault(x['part'], new(x['part']))
            a['mes_spellings'].add(x['part_verbatim'])
            a['provisional'] = a['provisional'] or bool(x['provisional'])
            a['units'].add(x['unit'])
            if x['held_out']:
                a['held_out_rows'].append(OrderedDict([('work_order', x['work_order']), ('good', intish(x['good'])),
                                                       ('shift', x['shift']), ('why', x['held_out'])]))
                continue
            a['good'] = (a['good'] or 0) + (x['good'] or 0)
            a['rows_counted'] += 1
        for part, a in parts.items():
            iu = norm_unit((self.items.get(part) or {}).get('uom')) or None
            a['item_unit'] = iu
            a['unit_conflict'] = any(u and iu and u != iu for u in a['units'])
            # дубль или минус в сутках — сравнения плана нет: без отложенной строки сумма позиции не та
            dup_day = any(h['why'] in ('duplicate key', 'negative') for h in a['held_out_rows'])
            if a['planned'] is not None and a['held_out_rows'] and (a['rows_counted'] == 0 or dup_day):
                a['status'] = 'held out'
            elif a['unit_conflict']:
                a['status'] = 'unit conflict'
            elif a['planned'] is None:
                a['status'] = 'no plan'
            elif a['rows_counted'] == 0:
                a['status'] = 'no output'
            else:
                a['status'] = 'comparable'
                a['variance'] = intish(a['good'] - a['planned'])
                a['variance_pct'] = round(100.0 * (a['good'] - a['planned']) / a['planned'], 1) if a['planned'] else None
            for k in ('plan_spellings', 'mes_spellings', 'units'):
                a[k] = sorted(x for x in a[k] if x)
            a['planned'] = intish(a['planned']) if a['planned'] is not None else None
            a['good'] = intish(a['good']) if a['good'] is not None else None
        planned_qty, actual_qty = defaultdict(float), defaultdict(float)
        for part, a in parts.items():
            if a['planned'] is not None and a['status'] != 'held out':
                planned_qty[a['item_unit'] or 'ед.'] += a['planned']
            for x in outs:
                if x['part'] == part and not x['held_out']:
                    actual_qty[(x['unit'] if a['unit_conflict'] else a['item_unit']) or x['unit'] or 'ед.'] += x['good'] or 0
        # OEE по станкам (pc:1250–1318)
        assets = OrderedDict()
        for x in plans:
            if not x['asset']:
                continue
            a = assets.setdefault(x['asset'], {'planned_minutes': 0.0, 'work_center': x['work_center']})
            if x['planned_hours'] is None:
                a['planned_minutes'] = None
            elif a['planned_minutes'] is not None:
                a['planned_minutes'] += x['planned_hours'] * 60
        oee_rows = []
        for asset, a in assets.items():
            ev = [e for e in evs if e['asset'] == asset] + [e for e in carried if e['asset'] == asset]
            ppr = [e for e in evs_all if e['asset'] == asset and e['planned_stop']]
            ppr_open = any(e['minutes'] is None for e in ppr)     # ППР без окончания — плановое время неизвестно
            ppr_min = sum(e['minutes'] for e in ppr if e['minutes'] is not None)
            mine = [x for x in outs if x['asset'] == asset]
            held = [e for e in ev if e['minutes'] is None]
            down = sum(e['minutes'] for e in ev if e['minutes'] is not None)
            pm = a['planned_minutes'] - ppr_min if a['planned_minutes'] else None
            row = OrderedDict([('asset', asset), ('planned_minutes', intish(a['planned_minutes']) if a['planned_minutes'] else None),
                               ('planned_stop_minutes', None if ppr_open or not has_dt else intish(ppr_min)),
                               ('downtime_minutes', intish(down) if has_dt else None),
                               ('availability', None), ('performance', None), ('quality', None), ('oee', None),
                               ('why_not', [])])
            if not mine:
                row['why_not'].append('нет выпуска по станку за сутки')
            if not has_dt:
                row['why_not'].append('нет выгрузки простоев — доступность не считается' if self.t('downtime') is None
                                      else 'выгрузка простоев не покрывает сутки — доступность не считается')
            elif a['planned_minutes'] is None:
                row['why_not'].append('нет планового времени в плане')
            elif ppr_open:
                row['why_not'].append('плановая остановка (ППР) без окончания — плановое время неизвестно, '
                                      'доступность не считается')
            elif pm is None or pm <= 0:
                row['why_not'].append('плановые остановки (ППР) занимают всё плановое время')
            elif held:
                row['why_not'].append('минуты простоя не доверены или простой идёт (%s)' % ', '.join(
                    '%s: %s' % (e['start_local'], ', '.join(FLAG_WORDS.get(f, f) for f in e['flags'])) for e in held))
            elif down > pm:
                row['why_not'].append('простой за сутки (%s мин) больше планового времени (%s мин): остановка '
                                      'выходит за сутки' % (fmt_num(intish(down)), fmt_num(intish(pm))))
            else:
                row['availability'] = round((pm - down) / pm, 4)
            counted = [x for x in mine if not x['held_out']]
            if mine and len(counted) < len(mine):
                row['why_not'].append('строки выпуска отложены (повтор, нет заказа в 1С, количество не читается или меньше нуля)')
            if counted and all(x['scrap_recorded'] for x in counted) and len(counted) == len(mine):
                g = sum(x['good'] or 0 for x in counted)
                s = sum(x['scrap'] or 0 for x in counted)
                rw = sum(x['rework'] or 0 for x in counted)
                if g + s + rw:
                    row['quality'] = round(g / (g + s + rw), 4)
            elif counted and not all(x['scrap_recorded'] for x in counted):
                row['why_not'].append('брак не записан (пусто — не ноль): качество не считается')
            if row['availability'] is not None and counted and len(counted) == len(mine):
                wc = self.asset_wc.get(asset) or a['work_center']
                ideal, why = 0.0, None
                if not all(x['scrap_recorded'] for x in counted):
                    why = 'брак не записан — сколько изделий сделано, неизвестно (пусто — не ноль)'
                for x in counted:
                    k = (x['part'], wc)
                    if why:
                        break
                    if k not in self.ideal or x['unit_conflict']:
                        why = ('нет выгрузки техпроцесса — нет нормы штучного времени' if not self.ideal else
                               'нет нормы штучного времени для изделия на рабочем центре станка или разные единицы')
                        break
                    # тот же счёт, что у качества: годные + брак + доработка — всё, на что ушло время станка
                    ideal += self.ideal[k] * ((x['good'] or 0) + (x['scrap'] or 0) + (x['rework'] or 0))
                run = pm - down
                if not why and run > 0:
                    row['performance'] = round(ideal / run, 4)
                elif why:
                    row['why_not'].append('производительность не считается: ' + why)
            if None not in (row['availability'], row['performance'], row['quality']):
                row['oee'] = round(row['availability'] * row['performance'] * row['quality'], 4)
            row['_run'] = (pm - down) if row['availability'] is not None else None
            row['_pm'] = pm
            oee_rows.append(row)
        reported = {x['asset'] for x in outs}
        av = [r for r in oee_rows if r['availability'] is not None and r['asset'] in reported]
        site_av = round(sum(r['_run'] for r in av) / sum(r['_pm'] for r in av), 4) if av else None
        pf = [r for r in oee_rows if r['performance'] is not None]
        site_pf = round(sum(r['performance'] * r['_run'] for r in pf) / sum(r['_run'] for r in pf), 4) if pf else None
        q = [r for r in oee_rows if r['quality'] is not None]
        site_q = None
        if q:
            gs = ts = 0.0
            for r in q:
                for x in outs:
                    if x['asset'] == r['asset'] and not x['held_out']:
                        gs += x['good'] or 0
                        ts += (x['good'] or 0) + (x['scrap'] or 0) + (x['rework'] or 0)
            site_q = round(gs / ts, 4) if ts else None
        same = [r['asset'] for r in av] == [r['asset'] for r in pf] == [r['asset'] for r in q]
        site_oee = round(site_av * site_pf * site_q, 4) if same and None not in (site_av, site_pf, site_q) else None
        excluded = ['%s (%s)' % (r['asset'], '; '.join(r['why_not'])) for r in oee_rows if r['why_not']]
        if not same and None not in (site_av, site_pf, site_q):
            excluded.append('OEE площадки: составляющие посчитаны на разном оборудовании')
        for r in oee_rows:
            r.pop('_run')
            r.pop('_pm')
        # брак и деньги (pc:1339–1380)
        scrap_parts = OrderedDict()
        unpriced, items = [], []      # строки для человека и те же пункты по договору: {kind, item, why}

        def miss(kind, item, why, first=False):
            unpriced.insert(0, '%s: %s' % (item, why)) if first else unpriced.append('%s: %s' % (item, why))
            row = OrderedDict([('kind', kind), ('item', item), ('why', why)])
            items.insert(0, row) if first else items.append(row)
        for x in outs:
            if x['held_out']:
                continue
            sp = scrap_parts.setdefault(x['part'], OrderedDict([
                ('part', x['part']), ('display', self.display(x['part'])), ('scrap', 0.0), ('unit', x['unit']),
                ('recorded', True), ('unit_conflict', False), ('scrap_rub', None), ('share_of_priced', None)]))
            if not x['scrap_recorded']:
                sp['recorded'] = False
                continue
            sp['scrap'] += x['scrap'] or 0
            sp['unit_conflict'] = sp['unit_conflict'] or x['unit_conflict']
        priced = 0.0
        for part, sp in scrap_parts.items():
            cost = parse_num((self.items.get(part) or {}).get('std_cost'))
            sp['scrap'] = intish(sp['scrap']) if sp['recorded'] else None
            if not sp['recorded']:
                miss('scrap', 'брак %s' % sp['display'], 'не записан в выгрузке выпуска (пусто — не ноль)')
            elif sp['unit_conflict']:
                miss('scrap', 'брак %s' % sp['display'], 'разные единицы (MES %s, 1С %s)' % (
                    sp['unit'], norm_unit((self.items.get(part) or {}).get('uom'))))
            elif cost is None:
                miss('scrap', 'брак %s' % sp['display'], 'нет плановой себестоимости')
            else:
                sp['scrap_rub'] = round(sp['scrap'] * cost, 2)
                priced += sp['scrap_rub']
        any_priced = any(sp['scrap_rub'] is not None for sp in scrap_parts.values())
        for sp in scrap_parts.values():
            if sp['scrap_rub'] is not None and priced:
                sp['share_of_priced'] = round(sp['scrap_rub'] / priced, 4)
        held = sorted({x['work_order'] for x in outs if x['held_out']})
        if held:
            miss('scrap', 'отложенные строки выпуска (%s)' % ', '.join(held), 'ни одна не учтена')
        if self.t('output') is None:
            miss('scrap', 'весь брак', 'нет выгрузки выпуска')
        elif not has_out:
            miss('scrap', 'весь брак', 'выгрузка выпуска не покрывает сутки')
        elif not any_priced and not any(i['kind'] == 'scrap' for i in items):
            miss('scrap', 'весь брак', 'за сутки в выгрузке выпуска нет строк')
        trusted = [e for e in evs if e['minutes'] is not None]
        down_total = sum(e['minutes'] for e in trusted)
        down_rub = round(down_total / 60.0 * self.rate, 2) if self.rate is not None and has_dt else None
        if not has_dt:
            miss('downtime', 'весь простой', 'нет выгрузки простоев' if self.t('downtime') is None else
                 'выгрузка простоев не покрывает сутки', first=True)
        elif self.rate is not None and len(trusted) < len(evs):
            miss('downtime', 'простой без доверенных минут (событий: %d)' % (len(evs) - len(trusted)),
                 'минуты не доверены или остановка не закончилась — в рубли не вошли')
        if self.rate is not None and has_dt:
            for e in carried:
                miss('downtime', 'остановка станка %s с %s' % (e['asset'], e['start_local']),
                     'не закончилась — минуты неизвестны, в рубли не вошли')
        if self.rate is None:
            miss('downtime', 'весь простой', self.rate_note, first=True)
        rework_col = self.t('output') is not None and self.t('output').has('qty_rework')
        uncoded = [e for e in evs if e['uncoded']]
        return OrderedDict([
            ('day', d), ('output_rows', len(outs)), ('downtime_rows', len(evs_all)), ('parts', parts), ('planned_qty', {k: intish(v) for k, v in planned_qty.items()}),
            ('actual_qty', {k: intish(v) for k, v in actual_qty.items()}),
            ('output_provisional', any(a['provisional'] for a in parts.values())),
            ('oee_by_asset', oee_rows), ('availability', site_av), ('performance', site_pf), ('quality', site_q),
            ('oee', site_oee), ('oee_excluded', excluded),
            ('quality_convention', 'годные ÷ (годные + брак + доработка)' if rework_col else
             'годные ÷ (годные + брак); колонки доработки нет, выход с первого предъявления не применён'),
            ('performance_convention', 'норма штучного времени × (годные + брак%s) ÷ время работы — тот же счёт '
             'изделий, что у качества' % (' + доработка' if rework_col else '')),
            ('scrap', list(scrap_parts.values())), ('scrap_priced_rub', round(priced, 2) if any_priced else None),
            ('downtime_rub', down_rub), ('rate_source', self.rate_source), ('unpriced', unpriced),
            ('unpriced_items', items), ('downtime_minutes', intish(round(down_total, 2)) if has_dt else None),
            ('planned_stop_minutes', intish(sum(e['minutes'] for e in evs_all if e['planned_stop']))
             if has_dt and all(e['minutes'] is not None for e in evs_all if e['planned_stop']) else None),
            ('events', len(evs) if has_dt else None),
            ('open_outages', len(self.standing(d))),
            ('carried_open', [OrderedDict([('asset', e['asset']), ('since', e['start_local'])]) for e in carried]),
            ('uncoded_share', OrderedDict([
                ('events', len(uncoded)), ('minutes', intish(sum(e['minutes'] for e in uncoded if e['minutes'] is not None))),
                ('of_events', len(evs)), ('of_minutes', intish(round(down_total, 2)))]) if has_dt else None),
        ])

    # -- проблемы данных (pc:1508–1530)
    def classes(self):
        rod = {tb.name: ROLE_ROD.get(r, '«%s»' % ROLE_NAMES.get(r, r)) for r, tb in self.T.items()}
        for e in self.unmatched.values():
            self.problems.append(OrderedDict([
                ('class', 1), ('name', 'не сведено'), ('key', e['verbatim']),
                ('what', 'В выгрузке %s «%s» (строк: %d): %s' % (rod.get(e['source'], e['source']), e['verbatim'],
                                                                e['rows'], e['why']))]))
        for e in self.norm_log.values():
            if e['class'] != 'approved':
                self.problems.append(OrderedDict([
                    ('class', e['class']), ('name', 'приведение ждёт «да»'), ('key', e['verbatim']),
                    ('what', 'В выгрузке %s «%s» читаем как %s (%s; строк: %d) — предварительно, пока не скажете «да»' % (
                        rod.get(e['source'], e['source']), e['verbatim'], self.display(e['canonical']), e['rule'],
                        e['rows']))]))
        order = {1: 1, 2: 2, 3: 3, 5: 5, 8: 8, 'negative': 8.5, 'dup_downtime': 9, 'units': 10}
        numbered = sorted(self.problems, key=lambda x: (order.get(x['class'], 99), str(x['key'])))
        for n, x in enumerate(numbered, 1):
            x['n'] = n
            self.F.text('problem.%d' % n, 'Проблема с данными %d' % n, x['what'])
        self.F.add('problems.count', 'Проблем с данными в таблице', len(numbered), 'выгрузки', 'строки таблицы')
        dt_flags = [e for e in self.events if set(e['flags']) & {'end_before_start', 'duration_mismatch', 'negative'}]
        for i, e in enumerate(dt_flags):
            self.F.text('integrity.dt.%d' % i, 'Минуты простоя не доверены', '%s, начало %s: %s — минуты вне сумм, '
                        'событие в счёте' % (e['asset'], e['start_local'], ', '.join(FLAG_WORDS.get(f, f) for f in e['flags'])))
        checked = []
        for role, clean in (('output', not self.dups), ('downtime', not any(p['class'] == 'dup_downtime'
                                                                             for p in numbered))):
            tb = self.t(role)
            if tb and clean:
                n = len(tb.rows)
                checked.append('%s — %d %s' % (ROLE_NAMES[role], n, 'строка' if n % 10 == 1 and n % 100 != 11 else
                                                'строки' if 2 <= n % 10 <= 4 and not 12 <= n % 100 <= 14 else 'строк'))
        for i, c in enumerate(checked):
            self.F.text('checked.%d' % i, 'Проверено, всё в порядке', c)
        self.model['data_problems'] = OrderedDict([
            ('numbered', numbered), ('count', len(numbered)), ('downtime_flags', len(dt_flags)),
            ('checked_ok', checked), ('unit_conflicts', self.unit_conflicts)])

    # -- исключения (pc:1553–1636)
    def exceptions(self):
        wos, ncrs = self.t('work_orders'), self.t('ncrs')
        d = str(self.day)
        exc = []
        so_col = wos is not None and wos.has('sales_order')
        good_by_wo, unclear = defaultdict(float), set()
        for x in self.out_rows:
            if x['day'] and x['day'] > d:
                continue
            if x['held_out'] or x['unit_conflict']:
                unclear.add(x['work_order'])
                if x['held_out']:
                    continue
            good_by_wo[x['work_order']] += x['good'] or 0

        def impact(wo_list):
            if not so_col:
                return 'не прослеживается: в выгрузке заказов нет связи с заказом клиента'
            so = sorted({(self.WO.get(w) or {}).get('sales_order') for w in wo_list} - {None, ''})
            return ('заказ клиента ' + ', '.join(so)) if so else 'не прослеживается: у заказа нет заказа клиента'
        late, cannot = [], []
        out_from = (self.cov.get('output') or {}).get('first')
        for wo, r in self.WO.items():
            if (r.get('status') or '').strip().lower() in CLOSED_WO:
                continue
            due = parse_date(r.get('due_date', ''))
            if not due or str(due) > d:
                continue
            if wo in unclear:
                cannot.append((wo, 'строки выпуска отложены или единицы разные'))
                continue
            opened = parse_date(r.get('date', ''))
            if out_from is None:
                cannot.append((wo, 'выгрузки выпуска нет — сколько сделано, не видно'))
                continue
            if opened and str(opened) < out_from:   # выпуск до начала выгрузки не виден: годных не 0, а неизвестно
                g, q = good_by_wo.get(wo, 0.0), parse_num(r.get('qty_ordered'))
                if q is not None and g >= q:
                    continue                          # и без ранних суток сделано всё — не опаздывает
                cannot.append((wo, 'заказ открыт %s, а выгрузка выпуска начинается с %s, выпуска до неё не видно; в '
                                   'выгрузке годных %s из %s' % (fmt_day(opened), fmt_day(out_from), fmt_num(intish(g)),
                                                                fmt_num(intish(q)) if q is not None else '—')))
                continue
            g, q = good_by_wo.get(wo, 0.0), parse_num(r.get('qty_ordered'))
            if q is None:       # пустое — не ноль: сколько заказано, не видно — и опоздание не судится
                cannot.append((wo, 'срок %s, а количество заказа в выгрузке пусто или не читается — сколько '
                                   'заказано, не видно (годных %s)' % (fmt_day(due), fmt_num(intish(g)))))
                continue
            if g < q:
                late.append(OrderedDict([('work_order', wo), ('part', r.get('_part')), ('ordered', intish(q)),
                                         ('good', intish(g)), ('due', str(due))]))
        for x in late:
            self.F.add('exc.late.%s.good' % x['work_order'], 'Годных по заказу %s' % x['work_order'], x['good'],
                       'выпуск MES', 'все сутки до отчётных, без отложенных строк')
            self.F.add('exc.late.%s.ordered' % x['work_order'], 'Заказано по %s' % x['work_order'], x['ordered'],
                       'заказы на производство 1С', 'Количество')
            exc.append(OrderedDict([('kind', 'late_order'), ('ref', x['work_order']), ('detail', x),
                                    ('commitment_impact', impact([x['work_order']]))]))
        for i, (wo, why) in enumerate(cannot):
            self.F.text('exc.cannot.%d' % i, 'Заказ не оценён', '%s: срок наступил, но выполнение не оцениваем — %s' % (
                wo, why))
        cannot = [wo for wo, _ in cannot]
        for e in self.standing(d):
            wos_on = [x['work_order'] for x in self.out_rows if x['asset'] == e['asset']]
            exc.append(OrderedDict([('kind', 'machine_down'), ('ref', e['asset']),
                                    ('detail', OrderedDict([('down_since', e['start_local']), ('code', e['code']),
                                                            ('diagnosis', e['diagnosis']),
                                                            ('mes_end', e['end_local'] if e.get('record_down')
                                                             else None)])),
                                    ('commitment_impact', impact(wos_on[-1:]) if wos_on else
                                     'не прослеживается: по станку нет выпуска с номером заказа')]))
        if ncrs:
            for r in ncrs.rows:
                st = (r.get('status') or 'открыт').strip().lower()
                if st.startswith(('откр', 'open')) and r.get('customer'):
                    exc.append(OrderedDict([('kind', 'quality_hold'), ('ref', r['ncr_id']),
                                            ('detail', OrderedDict([('customer', r['customer']),
                                                                    ('work_order', r.get('production_wo')),
                                                                    ('part', r.get('_part')), ('lot', r.get('lot_number'))])),
                                            ('commitment_impact', 'заказчик %s' % r['customer'])]))
        conflicts = [x for x in exc if x['kind'] == 'machine_down' and x['detail'].get('mes_end')]
        self.F.add('dt.record_down', 'Станков стоит по записи поломки, а в MES остановка закончена', len(conflicts),
                   'записи поломок и выгрузка простоев', 'в записи конца нет, в строке MES той же остановки — есть')
        for x in conflicts:
            ot, do = kratko(x['detail']['down_since'], self.day.year), kratko(x['detail']['mes_end'], self.day.year)
            if ', ' in ot and ', ' in do and ot.split(', ')[0] == do.split(', ')[0]:
                do = 'в ' + do.split(', ')[1]
            self.F.text('exc.conflict.%s' % x['ref'], 'Расхождение записи поломки и MES',
                        'по записи о поломке станок стоит с %s, а в MES эта остановка закончена %s. Уточните у '
                        'мастера, стоит ли станок' % (ot, do))
        for asset, dg in self.record_causes().items():
            self.F.text('cause.%s' % asset, 'Причина по записи поломки', cause_words(dg), 'записи поломок')
        self.F.add('exc.count', 'Исключений', len(exc), 'этот прогон', ', '.join('%s %s' % (x['kind'], x['ref']) for x in exc))
        hist = OrderedDict()
        mt = self.t('maintenance')
        if mt:
            lo = self.day - datetime.timedelta(days=LOOKBACK_DAYS)
            for r in mt.rows:
                od = parse_date(r.get('opened', ''))
                if od and od < lo:
                    continue
                h = hist.setdefault(r['asset_id'], OrderedDict([('records', 0), ('corrective', 0), ('seizure', [])]))
                h['records'] += 1
                if (r.get('kind') or '').strip().lower() in CORRECTIVE_KINDS:
                    h['corrective'] += 1
                note = ' '.join([r.get('note') or '', r.get('cause') or '']).lower()
                if any(w in note for w in SEIZURE_WORDS):
                    h['seizure'].append(r['maintenance_wo'])
        self.model['exceptions'] = OrderedDict([('items', exc), ('late', late), ('late_undeterminable', cannot),
                                                ('sales_order_link', so_col), ('maintenance_history', hist)])

    # -- неделя к неделе (pc:1690–1717)
    def week_over_week(self):
        def window(a, b):
            ds = [str(self.day - datetime.timedelta(days=i)) for i in range(a, b)]
            recs = [self.perday[x] for x in ds if x in self.perday and x not in self.partial]
            cmp_plan = sum(p['planned'] for r in recs for p in r['parts'].values() if p['status'] == 'comparable')
            cmp_good = sum(p['good'] for r in recs for p in r['parts'].values() if p['status'] == 'comparable')
            av = [r['availability'] for r in recs if r['availability'] is not None]
            q = [r['quality'] for r in recs if r['quality'] is not None]
            return OrderedDict([
                ('from', ds[-1]), ('to', ds[0]), ('days', len(recs)),
                ('output_vs_plan', round(cmp_good / cmp_plan, 4) if cmp_plan else None),
                ('availability', round(sum(av) / len(av), 4) if av else None), ('availability_days', len(av)),
                ('quality', round(sum(q) / len(q), 4) if q else None), ('quality_days', len(q)),
                ('downtime_minutes', intish(sum(r['downtime_minutes'] for r in recs if r['downtime_minutes'] is not None))
                 if any(r['downtime_minutes'] is not None for r in recs) else None),
                ('scrap_rub', round(sum(r['scrap_priced_rub'] for r in recs if r['scrap_priced_rub'] is not None), 2)
                 if any(r['scrap_priced_rub'] is not None for r in recs) else None)])
        this, prev = window(0, 7), window(7, 14)
        self.model['week_over_week'] = OrderedDict([
            ('basis', 'посчитано по нынешним выгрузкам, не из истории записей; неполные сутки не входят'),
            ('this_week', this), ('last_week', prev), ('skip', prev['days'] == 0)])
        for lab, w in (('this', this), ('prev', prev)):
            for k in ('days', 'output_vs_plan', 'availability', 'availability_days', 'quality', 'quality_days',
                      'downtime_minutes', 'scrap_rub'):
                v = w[k]
                if k == 'scrap_rub' and v is not None:
                    v = round(v)
                self.F.add('wow.%s.%s' % (lab, k), 'Неделя к неделе, %s: %s' % (lab, k), v, 'суточные числа прогона',
                           '%s — %s' % (w['from'], w['to']))

    # -- решения сегодня (pc:1911–1988)
    def decisions(self):
        fr, ex = self.model['freshness'], self.model['exceptions']
        out = []
        missing = [g for g in fr['gaps'] if g.startswith('не пришла')]
        stale = [s for s in fr['sources'] if s['stale'] and s['role'] in NEED]
        untrusted = [s for s in fr['sources'] if s['untrusted']]
        if missing or stale or untrusted or (fr['days_old'] is not None and fr['days_old'] > 1):
            out.append(OrderedDict([('kind', 'export'), ('missing', missing), ('stale', [s['role'] for s in stale]),
                                    ('untrusted', [s['role'] for s in untrusted])]))
        rk = self.model['downtime'].get('month')
        if rk and rk['by_asset'] and rk['by_asset'][0]['minutes']:
            worst = rk['by_asset'][0]
            a = worst['key']
            evs = sorted([e for e in self.live(self.events) if e['asset'] == a and e['day'] and e['day'] <= str(self.day)],
                         key=lambda e: e['start'])
            open_ev = next((e for e in reversed(evs) if 'ongoing' in e['flags'] or e.get('record_down')), None)
            has_cause = a in self.record_causes()
            texts = Counter(e['text'] for e in evs if e['text'])
            hist = ex['maintenance_history'].get(a, {})
            assessed = a in self.model['breakdowns']['assets_with_record']
            repeat = hist.get('corrective', 0) >= 2
            seized = hist.get('seizure', [])
            precaution = (not assessed) and (repeat or bool(seized))
            share = round(worst['minutes'] / rk['minutes'], 4) if rk['minutes'] else None
            self.F.add('decision.machine.share', 'Доля минут простоя станка %s за месяц' % a, share,
                       'выгрузка простоев', 'минуты станка / все доверенные минуты, месяц до даты', rk['label'], 'доля')
            self.F.add('decision.machine.corrective', 'Аварийных ремонтов %s за %d дн.' % (a, LOOKBACK_DAYS),
                       hist.get('corrective', 0), 'ремонты (ТОиР)', 'вид «аварийный» или «внеплановый»')
            if texts:
                self.F.text('decision.machine.text', 'Чаще всего записано по станку', texts.most_common(1)[0][0],
                            'выгрузка простоев')
            out.append(OrderedDict([
                ('kind', 'machine'), ('asset', a), ('minutes_key', 'dt.%s.asset.%s.minutes' % (rk['label'], a)),
                ('approximate', worst['held_out'] > 0), ('has_text', bool(texts) and not has_cause),
                ('has_cause', has_cause), ('down_by_record', bool(open_ev and open_ev.get('record_down'))),
                ('down_since', open_ev['start_local'] if open_ev else None), ('assessed', assessed),
                ('safety', next((d['safety_reason'] for d in self.model['breakdowns']['safety_flagged']
                                 if d['asset'] == a), None)),
                ('precaution', precaution), ('repeat_failure', repeat), ('seizure', seized[-1] if seized else None),
                ('maintenance_known', self.t('maintenance') is not None)]))
        for h in [x for x in ex['items'] if x['kind'] == 'quality_hold']:
            out.append(OrderedDict([('kind', 'quality_hold'), ('ncr', h['ref']), ('customer', h['detail']['customer']),
                                    ('work_order', h['detail']['work_order']), ('lot', h['detail']['lot'])]))
        late = ex['late']
        if late:
            costs = [parse_num((self.items.get(x['part']) or {}).get('std_cost')) for x in late]
            short = sum(x['ordered'] - x['good'] for x in late)
            rub = round(sum((x['ordered'] - x['good']) * c for x, c in zip(late, costs))) if all(
                c is not None for c in costs) else None
            self.F.add('decision.late.count', 'Опаздывающих заказов на производство', len(late), '1С и MES',
                       'срок ≤ сутки отчёта; годных меньше заказанного')
            self.F.add('decision.late.units', 'Недостаёт единиц по опаздывающим заказам', intish(short), '1С и MES',
                       'Σ(заказано − годных)')
            self.F.add('decision.late.rub', 'Недостача по опаздывающим заказам, руб. по плановой себестоимости', rub,
                       '1С: номенклатура', 'Σ(заказано − годных) × себестоимость; округлено до рубля', unit='руб.')
            out.append(OrderedDict([('kind', 'late_orders'), ('work_orders', [x['work_order'] for x in late]),
                                    ('rub_known', rub is not None)]))
        self.model['decisions'] = OrderedDict([('shown', out[:3]), ('rest', [x['kind'] for x in out[3:]])])

    # -- числа суток отчёта и записи дней (pc:1990–2101)
    def emit(self):
        d = str(self.day)
        F = self.F
        rk = OrderedDict()
        if self.covers('downtime', d):     # выгрузка не покрывает сутки — рейтинга нет, а не «0 мин»
            rk['day'] =self.rank_events([e for e in self.events if e['day'] == d], d, 'сутки %s' % fmt_day(d))
            ms = self.day.replace(day=1)
            mlabel = '%s..%s' % (ms, d)
            rk['month'] = rk['day'] if ms == self.day else self.rank_events(
                [e for e in self.events if e['day'] and str(ms) <= e['day'] <= d], mlabel,
                'месяц до даты: %s — %s' % (fmt_day(ms), fmt_day(d)))
            month_days = [x for x in self.perday if str(ms) <= x <= d]
            self.check(rk['month']['minutes'] == intish(round(sum(self.perday[x]['downtime_minutes'] or 0
                                                                  for x in month_days), 2)),
                       'месяц = сумма суток (минуты простоя)')
        self.model['downtime'] = rk
        today = self.perday.get(d)
        if today:
            for part, a in today['parts'].items():
                k = 'out.%s.%s' % (d, part)
                F.add(k + '.planned', 'План, %s, %s' % (a['display'], d), a['planned'], 'план', 'Дата = %s' % d, d,
                      a['item_unit'] or '')
                F.add(k + '.good', 'Годные, %s, %s' % (a['display'], d), a['good'], 'выпуск MES',
                      'сутки = %s; без отложенных строк' % d, d, ', '.join(a['units']))
                F.add(k + '.variance', 'Отклонение, %s, %s' % (a['display'], d), a['variance'], 'план и выпуск',
                      'годные − план', d)
                F.add(k + '.variance_pct', 'Отклонение %%, %s, %s' % (a['display'], d), a['variance_pct'],
                      'план и выпуск', '(годные − план) / план × 100', d, '%')
            for unit, v in today['planned_qty'].items():
                F.add('total.%s.planned.%s' % (d, unit), 'План за сутки, %s' % unit, v, 'план', 'Σ по позициям', d, unit)
            for unit, v in today['actual_qty'].items():
                F.add('total.%s.good.%s' % (d, unit), 'Годные за сутки, %s' % unit, v, 'выпуск MES',
                      'Σ без отложенных строк', d, unit)
            # выводы заголовка — из сопоставимых позиций (план и выпуск в одной единице), а не из итогов
            cmp_units = OrderedDict()
            for a in today['parts'].values():
                if a['status'] == 'comparable':
                    u = a['item_unit'] or 'ед.'
                    c = cmp_units.setdefault(u, {'planned': 0, 'good': 0, 'variance': 0})
                    c['planned'] += a['planned']
                    c['good'] += a['good']
                    c['variance'] += a['variance']
            for unit, c in cmp_units.items():
                F.add('cmp.%s.planned.%s' % (d, unit), 'План сопоставимых позиций, %s' % unit, intish(c['planned']), 'план',
                      'Σ по позициям, где есть и план, и выпуск в одной единице', d, unit)
                F.add('cmp.%s.good.%s' % (d, unit), 'Годные сопоставимых позиций, %s' % unit, intish(c['good']),
                      'выпуск MES', 'Σ по тем же позициям', d, unit)
                F.add('cmp.%s.variance.%s' % (d, unit), 'Отклонение сопоставимых позиций, %s' % unit,
                      intish(c['variance']), 'план и выпуск', 'Σ (годные − план) по тем же позициям', d, unit)
                F.add('cmp.%s.share.%s' % (d, unit), 'Выполнение плана сопоставимых позиций, %s' % unit,
                      c['good'] / c['planned'] if c['planned'] else None, 'план и выпуск', 'годные ÷ план', d, 'доля')
            today['comparable_units'] = list(cmp_units)
            for comp in ('availability', 'performance', 'quality', 'oee'):
                F.add('oee.%s.%s' % (d, comp), 'Площадка: %s' % comp, today[comp], 'план, выпуск, простои, техпроцесс',
                      'доступность — по времени; производительность — норма ÷ время работы; качество — по годным', d, 'доля')
            for r in today['oee_by_asset']:
                for comp in ('availability', 'performance', 'quality', 'oee'):
                    F.add('oee.%s.%s.%s' % (d, r['asset'], comp), '%s: %s' % (r['asset'], comp), r[comp],
                          'план, выпуск, простои, техпроцесс', 'станок %s' % r['asset'], d, 'доля')
                for i, w in enumerate(r['why_not']):
                    F.text('oee.%s.%s.why.%d' % (d, r['asset'], i), 'Почему не посчитано, %s' % r['asset'], w)
            for i, x in enumerate(today['oee_excluded']):
                F.text('oee.%s.excluded.%d' % (d, i), 'Исключено из OEE площадки', x)
            F.text('oee.%s.convention' % d, 'Формула качества', today['quality_convention'])
            for sp in today['scrap']:
                F.add('scrap.%s.%s' % (d, sp['part']), 'Брак, %s' % sp['display'], sp['scrap'], 'выпуск MES',
                      'сутки = %s; без отложенных строк' % d, d, sp['unit'] or '')
                F.add('scraprub.%s.%s' % (d, sp['part']), 'Брак, руб., %s' % sp['display'],
                      round(sp['scrap_rub']) if sp['scrap_rub'] is not None else None, 'выпуск × себестоимость 1С',
                      'плановая себестоимость без НДС; округлено до рубля', d, 'руб.')
                F.add('scrapshare.%s.%s' % (d, sp['part']), 'Доля в оценённом браке, %s' % sp['display'],
                      sp['share_of_priced'], 'этот прогон', 'руб. позиции / Σ оценённого', d, 'доля')
            F.add('scraprub.%s.total' % d, 'Брак, руб., всего оценённого', round(today['scrap_priced_rub'])
                  if today['scrap_priced_rub'] is not None else None, 'выпуск × себестоимость 1С', 'Σ по позициям', d, 'руб.')
            F.add('dtrub.%s' % d, 'Простой, руб.', round(today['downtime_rub']) if today['downtime_rub'] is not None
                  else None, 'доверенные минуты × ставка', self.rate_source, d, 'руб.')
            F.add('ratio.%s.downtime_vs_scrap' % d, 'Во сколько раз простой дороже брака',
                  vo_skolko_raz(today['downtime_rub'], today['scrap_priced_rub']), 'этот прогон',
                  'простой, руб. ÷ брак, руб.; до целого; меньше полутора раз или нет рублей — не считается', d, 'раз')
            F.add('ppr.%s' % d, 'Плановые остановки (ППР), мин', today['planned_stop_minutes'], 'выгрузка простоев',
                  'код причины из списка ППР профиля', d, 'мин')
            F.add('dt.open.%s' % d, 'Остановок, не закончившихся к концу суток', today['open_outages'],
                  'выгрузка простоев и записи поломок', 'начаты в эти сутки или раньше, конца нет', d)
            F.text('oee.%s.perf_convention' % d, 'Формула производительности', today['performance_convention'])
            for i, u in enumerate(today['unpriced']):
                F.text('unpriced.%s.%d' % (d, i), 'Не оценено', u)
            self.check(abs(sum(sp['scrap_rub'] or 0 for sp in today['scrap']) - (today['scrap_priced_rub'] or 0)) <= 0.005,
                       'брак в рублях по позициям = итог')
        self.model['today'] = today
        records = []
        for day, r in self.perday.items():
            if not (self.covers('output', day) or self.covers('downtime', day)):
                continue      # сутки только из плана: ни выпуска, ни простоев — записи нет, а не запись из нулей
            complete = all(self.covers(role, day) for role in NEED)
            gaps = [] if complete else [
                ('не пришла выгрузка «%s»' % ROLE_NAMES[role]) if role not in self.T else
                ('выгрузка «%s» не покрывает %s' % (ROLE_NAMES[role], day)) for role in NEED if not self.covers(role, day)]
            if day in self.partial:
                complete = False
                gaps.append(self.partial[day])
            if day == d and self.future:
                complete = False
                for role in sorted({f['role'] for f in self.future}):
                    gaps.append('в выгрузке «%s» строки из будущего — не доверены и в счёт не вошли' % ROLE_NAMES[role])
            reasons = OrderedDict()
            for e in self.live([e for e in self.events if e['day'] == day]):
                if e['uncoded']:
                    continue
                a = reasons.setdefault(e['code'], {'reason_code': e['code'], 'minutes': 0, 'events': 0, 'held': 0})
                a['events'] += 1
                if e['minutes'] is None:
                    a['held'] += 1
                else:
                    a['minutes'] += e['minutes']
            by_reason = [OrderedDict([('reason_code', a['reason_code']),
                                      ('minutes', intish(round(a['minutes'], 2)) if not a['held'] else None),
                                      ('events', a['events'])])
                         for a in sorted(reasons.values(), key=lambda a: -a['minutes'])]
            has_dt = self.covers('downtime', day)
            records.append(OrderedDict([
                ('contract', 'pulse-day-record'), ('contract_version', DAY_RECORD_VERSION), ('record_key', '%s_%s' % (self.site, day)),
                ('site', self.site), ('production_day', day), ('day_boundary', self.day_rule),
                ('time_zone', self.tzname), ('run_timestamp', self.run_time.isoformat()),
                ('data_as_of', self.model['freshness']['data_as_of']), ('data_complete', complete), ('gaps', gaps),
                ('backfilled', day != d),
                ('planned_qty', r['planned_qty'] if self.covers('plan', day) else None),
                ('actual_qty', r['actual_qty'] if self.covers('output', day) else None),
                ('output_provisional', r['output_provisional']),
                ('oee', r['oee']), ('availability', r['availability']), ('performance', r['performance']),
                ('quality', r['quality']), ('quality_convention', r['quality_convention']),
                ('oee_basis', 'по станкам, взвешено временем; исключено: ' + ('; '.join(r['oee_excluded']) or 'ничего')),
                ('downtime_by_reason', by_reason if has_dt else None),
                ('downtime_minutes_total', r['downtime_minutes']),
                ('planned_stop_minutes', r['planned_stop_minutes']),
                ('open_outages', r['open_outages']), ('uncoded_share', r['uncoded_share']),
                ('blocked_safety_unknown', len(self.model['breakdowns']['blocked_safety_unknown'])),
                ('loss_rub', OrderedDict([('scrap', r['scrap_priced_rub']), ('downtime', r['downtime_rub']),
                                          ('currency', 'RUB')])),
                ('loss_basis', self.loss_basis()),
                ('rate_source', r['rate_source']), ('unpriced', r['unpriced_items']),
                ('exceptions', [OrderedDict([('ref', x['ref']), ('kind', x['kind']),
                                             ('commitment_impact', x['commitment_impact'])] +
                                            ([('mes_end', x['detail']['mes_end'])] if x['kind'] == 'machine_down' and
                                             x['detail'].get('mes_end') else []))
                                for x in self.model['exceptions']['items']] if day == d else []),
                ('data_problems_count', self.model['data_problems']['count'])]))
        for day, r in self.perday.items():   # самопроверки (pc:2088–2098)
            for part, a in r['parts'].items():
                if a['status'] == 'comparable':
                    self.check(a['variance'] == intish(a['good'] - a['planned']), '%s %s: отклонение = факт − план' % (
                        day, part))
        for rec in records:
            for k in ('availability', 'performance', 'quality', 'oee'):
                self.check(rec[k] is None or rec[k] >= 0, '%s: %s не отрицательна' % (rec['record_key'], k))
            for k in ('availability', 'quality'):      # доля времени и доля годных — не больше целого
                self.check(rec[k] is None or rec[k] <= 1, '%s: %s не больше 100 %%' % (rec['record_key'], k))
            for k in ('scrap', 'downtime'):
                v = rec['loss_rub'][k]
                self.check(v is None or v >= 0, '%s: рубли «%s» не отрицательны' % (rec['record_key'], k))
            self.check(rec['downtime_minutes_total'] is None or rec['downtime_minutes_total'] >= 0,
                       '%s: минуты простоя не отрицательны' % rec['record_key'])
            if rec['oee'] is not None:
                self.check(None not in (rec['availability'], rec['performance'], rec['quality']),
                           '%s: OEE только при трёх составляющих' % rec['record_key'])
        self.records = records

    def loss_basis(self):
        """Основа рублей по видам (договор, «Деньги»): брак — себестоимость из выгрузки учёта, простой — ставка
        профиля; значение ставки не пишется."""
        items = self.t('items')
        costed = items is not None and items.has('std_cost')
        r = self.profile.get('downtime_rate') or {}
        return OrderedDict([
            ('scrap', OrderedDict([('state', 'accounting' if costed else 'unset'),
                                   ('source', 'плановая себестоимость, %s' % self.master_source if costed else None)])),
            ('downtime', OrderedDict([('state', self.rate_source),
                                      ('source', (r.get('source') or 'источник не указан')
                                       if self.rate_source in ('confirmed', 'placeholder') else None)]))])

    def covers(self, role, day):
        c = self.cov.get(role)
        return bool(c and c['first'] <= day <= c['last']) and role in self.T

    def safety_figures(self):
        b = self.model['breakdowns']
        self.F.add('safety.blocked', 'Записей поломок без отметки о безопасности', len(b['blocked_safety_unknown']),
                   'записи поломок', 'нет отметки «да» или «нет»')
        self.F.add('safety.records', 'Записей поломок прочитано', b['records'], 'записи поломок', 'файлы *.json')
        for i, it in enumerate(b['safety_flagged']):
            self.F.text('safety.flag.%d' % i, 'Угроза безопасности', '%s: %s' % (
                it['asset'], it.get('safety_reason') or 'причина не записана'), 'записи поломок')
        for i, it in enumerate(b['rejected']):
            self.F.text('breakdown.rejected.%d' % i, 'Запись поломки не учтена', '%s: %s' % (
                it.get('file'), it.get('why')), 'записи поломок')
        for i, it in enumerate(b.get('superseded') or []):
            self.F.text('breakdown.superseded.%d' % i, 'Запись поломки заменена', '%s: заменена новым разбором той же '
                        'остановки (%s) — не учтена' % (it['file'], it.get('superseded_by') or 'ссылки нет'),
                        'записи поломок')
        for i, it in enumerate(b['matched_to_mes_row']):
            self.F.text('breakdown.matched.%d' % i, 'Запись разбора сопоставлена',
                        'Запись о поломке %s сведена со строкой MES по станку и времени начала и учтена один раз'
                        % it['asset'], 'записи поломок')
        self.F.text('source.origin', 'Откуда данные отчёта', self.origin[:1].upper() + self.origin[1:])
        for i, a in enumerate(self.assumptions):
            self.F.text('assumption.%d' % i, 'Допущение', a)
        for i, s in enumerate(self.skipped):
            self.F.text('skipped.%d' % i, 'Файл не взят', 'Файл %s не взят: %s' % (s['file'], s['why']))

    def run(self):
        self.context()
        self.normalize()
        self.freshness()
        self.output()
        self.shift_coverage()
        self.downtime()
        self.fold_breakdowns()
        self.days()
        self.classes()
        self.exceptions()
        self.week_over_week()
        self.emit()
        self.decisions()
        self.headline()
        self.safety_figures()
        self.model['checks'] = OrderedDict([('run', len(self.checks)),
                                            ('failed', [c['check'] for c in self.checks if not c['ok']])])
        self.model['records'] = [r['record_key'] for r in self.records]
        self.F.add('figures.rows', 'Строк в таблице чисел, эта включена', len(self.F.rows) + 1, 'этот файл', 'счёт строк')
        return self.model


def jsonable(o):
    if isinstance(o, (datetime.datetime, datetime.date)):
        return o.isoformat()
    if isinstance(o, set):
        return sorted(map(str, o))
    raise TypeError(type(o))


def save_model(model, path):
    tmp = path + '.tmp'
    with open(tmp, 'w', encoding='utf-8', newline='\n') as f:
        json.dump(model, f, ensure_ascii=False, indent=1, default=jsonable)
    os.replace(tmp, path)
