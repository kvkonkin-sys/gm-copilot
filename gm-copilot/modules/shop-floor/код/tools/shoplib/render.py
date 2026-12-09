# -*- coding: utf-8 -*-
"""Страница утреннего отчёта из модели и таблицы чисел — в общем оформлении набора (shoplib/oformlenie.py, копия
gm-copilot/dizayn/oformlenie.py; образец — макет утра цеха). Арифметики здесь нет: каждое число берётся строкой из
числа.csv и несёт её номер (`data-fig`), каждая фраза кода с числами — тоже (`data-figtext`), чтобы проверка могла
это доказать. Геометрия графиков (ширина полос) берётся из тех же строк, но числом на странице не является.
Выводы словами («три четверти недобора») — из тех же строк таблицы чисел; нет строки — нет вывода.

Красного нет: синька — факт и OEE, охра ▲ — недобор и отклонение, умбра ■ — станок стоит, серый ○ — нет данных;
состояние всегда значком и словом.
"""
import html

from shoplib import oformlenie as OF
from shoplib.common import fmt_day, fmt_num, fmt_ts, kratko, po_vremeni
from shoplib.readers import ROLE_NAMES, ROLE_ROD

# возраст данных словами: «данные двухдневной давности»
DAVNOST = {2: 'двухдневной', 3: 'трёхдневной', 4: 'четырёхдневной', 5: 'пятидневной', 6: 'шестидневной',
           7: 'недельной'}

STATE = {'good': ('', ''), 'warn': ('och', '▲'), 'bad': ('umb', '■'), 'down': ('umb', '■'), 'na': ('gry', '○')}
VID_DOKUMENTA = 'Утренний отчёт цеха'


def esc(s):
    return html.escape('' if s is None else str(s), quote=True)


def code(s):
    return '<code>%s</code>' % esc(s)


def chip(kind, word):
    """Состояние: значок и слово своим цветом (форма + слово + цвет — читается и в ч/б)."""
    kl, mk = STATE[kind]
    if not mk:
        return '<span class="ink2">%s</span>' % esc(word)
    return '<span class="%s"><span class="mk">%s</span>%s</span>' % (kl, mk, esc(word))


class Page:
    def __init__(self, model, figs):
        self.m, self.figs = model, figs
        self.d = model['freshness']['production_day']

    # -- числа и фразы только из таблицы чисел
    def raw(self, fid):
        if fid not in self.figs:
            raise KeyError('на странице число без строки в таблице чисел: %s' % fid)
        return self.figs[fid]['value']

    def known(self, fid):
        return fid in self.figs and self.figs[fid]['value'] not in ('', 'не вычисляется')

    def val(self, fid):
        """Значение строки числом — для геометрии графика и выбора слов; не печатается."""
        if not self.known(fid):
            return None
        try:
            return float(self.raw(fid))
        except ValueError:
            return None

    def n(self, fid, scale=1, digits=None, na='не посчитано'):
        v = self.raw(fid)
        if v in ('', 'не вычисляется'):
            return '<span class="gry">%s</span>' % esc(na)
        x = float(v) * scale
        if digits is None and scale not in (1, -1):
            digits = 1
        if digits is None and float(v).is_integer():
            x = int(round(x))
        attr = ' data-scale="%s"' % scale if scale != 1 else ''
        return '<span class="n" data-fig="%s"%s>%s</span>' % (esc(fid), attr,
                                                              esc(fmt_num(x, digits).replace('-', OF.MINUS, 1)))

    def pct(self, fid, na='не посчитано'):
        return self.n(fid, scale=100, digits=1, na=na) + ('' if not self.known(fid) else '&nbsp;%')

    def ft(self, fid):
        return '<span class="ft" data-figtext="%s">%s</span>' % (esc(fid), esc(self.raw(fid)))

    def fts(self, prefix):
        out, i = [], 0
        while '%s.%d' % (prefix, i) in self.figs:
            out.append(self.ft('%s.%d' % (prefix, i)))
            i += 1
        return out

    # -- документ
    def doc(self):
        m = self.m
        meta = m['meta']
        d = self.d
        threat = bool(m['breakdowns'].get('blocked_safety_unknown') or m['breakdowns'].get('safety_flagged') or
                      m['breakdowns'].get('rejected'))
        telo = []
        if threat:
            telo.append(self.safety(top=True))
        telo += [self.fresh(), self.key(), self.decisions()]
        if not threat:
            telo.append(self.safety(top=False))
        telo += [self.oee(), self.downtime(), self.money(), self.wow(), self.exceptions(), self.stamp(),
                 self.sources()]
        kind = ' · '.join(x for x in (VID_DOKUMENTA, 'площадка «%s»' % meta['site'], meta.get('company') or '') if x)
        return {
            'tip': 'otchet', 'albom': True, 'shirina': 1080, 'kolontitul': '%s · %s · сутки %s' % (VID_DOKUMENTA, meta['site'], fmt_day(d)),
            'okno': 'Утро цеха %s, %s' % (self.dm(d), meta['site']), 'vid': OF.Html(esc(kind)),
            'zagolovok': OF.Html(self.headline()),
            'meta': OF.Html(esc(self.meta_line())),
            'bloki': [('html', OF.Html('\n'.join(telo)))],
            'css': '.flag p.fresh{margin:0}.oee-bar{width:34%}.oee-bar .t{height:12px;background:var(--line);margin-top:4px}'
                   '.oee-bar .t i{display:block;height:100%;background:var(--blue)}.oee-bar .t i.u{background:var(--umb)}'
                   '.tiho{font-size:13px;color:var(--ink3);margin-top:10px}.tiho ul{margin:0;padding:0;'
                   'list-style:none}section>h2:first-child{margin-top:40px}details.tiho summary{cursor:pointer;'
                   'color:var(--ink2)}details.tiho p{margin-top:6px}@media print{details.tiho{display:none}}',
        }

    def render(self):
        return OF.html(self.doc())

    def dm(self, day):
        """Сутки коротко: «04.12», если год тот же, что у суток отчёта."""
        return kratko(fmt_day(day), str(self.d)[:4])

    def kogda(self, ts):
        """«04.12.2026 18:40» → «04.12, 18:40» в году суток отчёта."""
        return kratko(ts, str(self.d)[:4])

    def meta_line(self):
        meta = self.m['meta']
        noch = {'start': 'ночная смена — к суткам, в которые началась',
                'end': 'ночная смена — к суткам, в которые закончилась'}.get(meta.get('night_shift'))
        nachalo = meta.get('day_start')
        if nachalo and noch:
            s = 'Сутки с %s %s, %s.' % (nachalo, po_vremeni(meta['time_zone']), noch)
        else:
            s = '%s, %s.' % (meta['day_boundary'][:1].upper() + meta['day_boundary'][1:], po_vremeni(meta['time_zone']))
        run = str(meta.get('run_time_local') or '')
        return s + ' Посчитано %s.' % (run.replace(' ', ' в ', 1) if ' ' in run else run)

    def headline(self):
        """Заголовок-вывод: годные из плана и где больше всего недобора — из строк таблицы чисел."""
        t = self.m.get('today')
        d = self.d
        day = self.dm(d)
        if not t:
            return 'Сутки %s: плана, выпуска и простоев в выгрузках нет' % fmt_day(d)
        units = t.get('comparable_units') or []
        if len(units) != 1:
            return 'Сутки %s: план и выпуск — в таблице ниже%s' % (
                day, ', позиции в разных единицах' if len(units) > 1 else '')
        u = units[0]
        s = 'Сутки %s: %s годных из %s' % (day, self.n('cmp.%s.good.%s' % (d, u)), self.n('cmp.%s.planned.%s' % (d, u)))
        total = self.val('cmp.%s.variance.%s' % (d, u))
        short = [(self.val('out.%s.%s.variance' % (d, p)), a['display']) for p, a in t['parts'].items()
                 if a['status'] == 'comparable' and (a['item_unit'] or 'ед.') == u]
        short = sorted([x for x in short if x[0] is not None and x[0] < 0])
        if total is not None and total < 0 and short:
            worst, imya = short[0]
            if len(short) == 1:
                s += ', весь недобор — на %s' % code(imya)
            else:
                dolya = OF.dolya_slovami(-worst, -total)
                s += ', %s недобора — на %s' % (dolya, code(imya)) if dolya else ', больше всего недобора — на %s' % code(imya)
        elif total is not None and total >= 0:
            s += ', план выполнен'
        return s

    # -- разделы
    def safety(self, top):
        b = self.m['breakdowns']
        rows = []
        for it in b['blocked_safety_unknown']:
            rows.append('<li>%s Заблокировано: безопасность неизвестна — запись %s, станок %s, начало %s. Вне '
                        'рейтингов, сумм и денег, пока не отмечено, есть ли угроза.</li>' % (
                            chip('bad', 'безопасность'), code(it['file']), code(it.get('asset')),
                            esc(it.get('start') or '—')))
        for f in self.fts('safety.flag'):
            rows.append('<li>%s Угроза безопасности: %s</li>' % (chip('bad', 'угроза'), f))
        if not b['records']:
            rows.append('<li>Безопасность: не оценивалась (записей поломок нет).</li>')
        elif not rows and not b['rejected']:
            k = self.val('safety.records') or 0
            rows.append('<li>Безопасность: в записях о поломках признаков угрозы нет (%s %s).</li>' % (
                self.n('safety.records'), OF.forma(k, 'запись', 'записи', 'записей')))
        rows += ['<li>%s</li>' % f for f in self.fts('breakdown.rejected')]
        rows += ['<li>%s.</li>' % f for f in self.fts('breakdown.matched')]
        if top:
            return ('<div class="flag umb"><section id="safety"><h2 style="margin:0 0 6px;font-size:16px">Безопасность'
                    '</h2><ul class="l">%s</ul></section></div>' % ''.join(rows))
        return '<div class="tiho"><section id="safety"><ul>%s</ul></section></div>' % ''.join(rows)

    def fresh(self):
        """Свежесть одной строкой, как в макете: насколько стары данные, когда сформированы выгрузки, какие сутки
        последние. Пояс площадки — словами («по Самаре»)."""
        fr = self.m['freshness']
        po = po_vremeni(self.m['meta']['time_zone'])
        bad, warn, stale, old = [], [], [], False
        for kind, ref in fr['headline']:
            if kind in ('missing', 'untrusted'):
                bad.append(self.ft(ref) + '.')
            elif kind == 'gap':
                warn.append(self.ft(ref) + '.')
            elif kind == 'stale':
                stale.append(next(x for x in fr['sources'] if x['role'] == ref))
            elif kind == 'old':
                old = True
        frazy, vremya_nazvano = [], False
        if stale:
            vozrast = {s['age_days'] for s in stale}
            sformir = {fmt_ts(s['formed']) for s in stale}
            kakie = self.spisok([ROLE_ROD.get(s['role'], '«%s»' % s['name']) for s in stale])
            if len(vozrast) == 1 and len(sformir) == 1:
                a = next(iter(vozrast))
                frazy.append(('Данные %s давности.' % DAVNOST[a]) if a in DAVNOST else
                             'Данным %s дн.' % self.n('fresh.age.%s' % stale[0]['role']))
                kogda = next(iter(sformir)).split(' ')
                frazy.append('%s %s %s %s%s %s.' % (
                    'Выгрузки' if len(stale) > 1 else 'Выгрузка', kakie,
                    'сформированы' if len(stale) > 1 else 'сформирована', kogda[0],
                    (' в %s' % kogda[1]) if len(kogda) > 1 else '', po))
            else:
                frazy.append('Выгрузки старые: %s.' % '; '.join(
                    '%s — %s, %s дн. назад' % (ROLE_NAMES.get(s['role'], s['name']), self.kogda(fmt_ts(s['formed'])),
                                               self.n('fresh.age.%s' % s['role'])) for s in stale))
                frazy[-1] = frazy[-1][:-1] + ' (время %s).' % po
            vremya_nazvano = True
        if old:
            dnei = 'всех трёх выгрузках' if fr['day_source'].startswith('последние') else 'выгрузках'
            if stale:
                frazy.append('Сутки %s — последние, что есть во %s.' % (self.dm(fr['newest_production_day']), dnei)
                             if fr['newest_production_day'] == str(self.d) else
                             'Новейшие сутки в выгрузках — %s.' % self.dm(fr['newest_production_day']))
            else:
                frazy.append('Данные отстают: новейшие сутки в выгрузках — %s, %s дн. до сегодняшнего дня.' % (
                    self.dm(fr['newest_production_day']), self.n('fresh.days_old')))
        if fr['day_source'] == 'заданы':
            frazy.append('Сутки отчёта заданы при запуске.')
        elif not fr['day_source'].startswith('последние'):
            frazy.append('Сутки %s — новейшие в выгрузках выпуска и простоев: не все три выгрузки пришли.' %
                         self.dm(self.d))
        if not (bad or warn or stale or old):
            frazy.insert(0, 'Выгрузки свежие: план, выпуск и простои покрывают сутки.')
        if not vremya_nazvano:
            frazy.append(('Данные на %s %s.' % (fmt_ts(fr['data_as_of']), po)) if fr['data_as_of'] else
                         'Когда сформированы выгрузки, не видно; время считаем %s.' % po)
        vid, mk = ('umb', '■') if bad else ('och', '▲') if (warn or stale or old) else ('gry', '')
        znak = '<span class="mk %s">%s</span>' % (vid, mk) if mk else ''
        return '<div class="flag %s"><p class="fresh">%s%s</p></div>' % (vid, znak, ' '.join(bad + warn + frazy))

    @staticmethod
    def spisok(slova):
        slova = [x for x in slova if x]
        return slova[0] if len(slova) == 1 else ', '.join(slova[:-1]) + ' и ' + slova[-1]

    def key(self):
        t = self.m.get('today')
        d = self.d
        if not t:
            return '<section id="key"><h2>Главное за сутки</h2><p>За %s в выгрузках нет ни плана, ни выпуска, ни ' \
                   'простоев — сутки не посчитаны.</p></section>' % fmt_day(d)
        figs = []
        units = t.get('comparable_units') or []
        prov = ' %s' % chip('warn', 'предварительно') if t['output_provisional'] else ''
        if len(units) == 1:
            u = units[0]
            figs.append(('', '%s %s' % (self.n('cmp.%s.good.%s' % (d, u)), esc(u)),
                         'годных при плане %s — %s%s' % (self.n('cmp.%s.planned.%s' % (d, u)),
                                                         self.pct('cmp.%s.share.%s' % (d, u)), prov)))
            var = self.val('cmp.%s.variance.%s' % (d, u))
            short = sorted([(self.val('out.%s.%s.variance' % (d, p)) or 0, p, a['display']) for p, a in t['parts'].items()
                            if a['status'] == 'comparable' and (a['item_unit'] or 'ед.') == u])
            if var is not None and var < 0:
                pod = 'недобор'
                if short and short[0][0] < 0 and len([x for x in short if x[0] < 0]) > 1:
                    pod += ', из них %s на %s' % (self.n('out.%s.%s.variance' % (d, short[0][1]), scale=-1, digits=0),
                                                  code(short[0][2]))
                figs.append(('w', '%s %s' % (self.n('cmp.%s.variance.%s' % (d, u)), esc(u)), pod))
        else:
            plan = ', '.join('%s %s' % (self.n('total.%s.planned.%s' % (d, u)), esc(u)) for u in t['planned_qty']) or \
                '<span class="gry">нет плана</span>'
            good = ', '.join('%s %s' % (self.n('total.%s.good.%s' % (d, u)), esc(u)) for u in t['actual_qty']) or \
                '<span class="gry">нет выпуска</span>'
            figs.append(('', good, 'годных; план: %s; единицы не складываются%s' % (plan, prov)))
        figs.append(('o', self.pct('oee.%s.oee' % d), 'OEE площадки'))
        if t['events'] is None:
            figs.append(('', '<span class="gry">○ нет</span>', 'простои не посчитаны: %s' % (
                'выгрузки простоев нет' if 'downtime' not in self.m['meta']['files_used'] else
                'выгрузка простоев не покрывает сутки')))
        else:
            dt = 'простой, %s %s' % (self.n('dt.%s.events' % d), OF.forma(self.val('dt.%s.events' % d) or 0,
                                                                         'событие', 'события', 'событий'))
            if self.known('dtrub.%s' % d):
                dt += '; это %s&nbsp;₽' % self.n('dtrub.%s' % d)
            figs.append(('', '%s мин' % self.n('dt.%s.minutes' % d), dt))
        if self.known('scraprub.%s.total' % d):
            figs.append(('', '%s&nbsp;₽' % self.n('scraprub.%s.total' % d), 'брак по плановой себестоимости'))
        cells = ''.join('<div%s><b>%s</b>%s</div>' % (' class="%s"' % k if k else '', v, p) for k, v, p in figs)
        return '<section id="key"><div class="figs" style="--k:%d">%s</div>%s</section>' % (
            len(figs), cells, self.planfact())

    def planfact(self):
        t = self.m.get('today')
        d = self.d
        if not t or not t['parts']:
            return '<p>Плана и выпуска за сутки нет.</p>'
        words = {'held out': ('na', 'план не учтён, факт отложен'), 'unit conflict': ('na', 'несопоставимо: разные единицы'),
                 'no plan': ('na', 'нет плана'), 'no output': ('warn', 'нет выпуска')}
        mx = max([max(self.val('out.%s.%s.planned' % (d, p)) or 0, self.val('out.%s.%s.good' % (d, p)) or 0)
                  for p in t['parts']] or [0])
        rows = []
        for part, a in t['parts'].items():
            k = 'out.%s.%s' % (d, part)
            pl, gd = self.val(k + '.planned'), self.val(k + '.good')
            if a['status'] == 'comparable' and mx:
                bars = '<div class="plan" style="width:%.1f%%"></div><div class="fact" style="width:%.1f%%"></div>' % (
                    pl / mx * 100, (gd or 0) / mx * 100)
                var = self.val(k + '.variance') or 0
                right = '<b%s>%s&nbsp;%s</b>%s&nbsp;%%' % ('' if var < 0 else ' class="ok"', self.n(k + '.variance'),
                                                         esc(a['item_unit'] or ''), self.n(k + '.variance_pct', digits=1))
            else:
                kind, word = words[a['status']]
                bars = '<div class="small" style="padding-top:6px">%s</div>' % chip(kind, word)
                right = ''
            prov = ''
            if a['provisional']:
                prov = '<br>%s %s' % (chip('warn', 'предварительно'), ' / '.join(code(s) for s in
                                                                                   a['plan_spellings'] + a['mes_spellings']))
            rows.append('<div class="pf-row"><div class="nm">%s<span>план %s, годных %s%s</span></div><div class="bars">%s'
                        '</div><div class="d">%s</div></div>' % (
                            code(a['display']), self.n(k + '.planned', na='—'), self.n(k + '.good', na='—'), prov, bars,
                            right))
        return ('<div class="pf" role="img" aria-label="План и годные по позициям">%s<div class="legend"><span><i class="f">'
                '</i>годные</span><span><i class="p"></i>недобор до плана</span><span>Штуки разных деталей сложены только '
                'для ориентира.</span></div></div>' % ''.join(rows))

    def decisions(self):
        dec = self.m['decisions']
        down = {x['ref']: x for x in self.m['exceptions']['items'] if x['kind'] == 'machine_down'}
        items = []
        for x in dec['shown']:
            k = x['kind']
            if k == 'export':
                what = []
                if x['missing']:
                    what.append('Не пришли выгрузки: %s.' % ', '.join(
                        esc(g.replace('не пришла выгрузка ', '')) for g in x['missing']))
                for role in x['untrusted']:
                    what.append('В выгрузке «%s» строки из будущего — в счёт не взяты.' % esc(self.role_name(role)))
                if x['stale']:
                    what.append('Старые выгрузки.')
                if not what:
                    what.append('Новейшие сутки в выгрузках старше вчерашних.')
                vid = 'umb' if x['missing'] or x['untrusted'] else 'och'
                items.append('<li data-kind="export"><span class="mk %s">%s</span><span><b>%s</b> Проверить задание '
                             'выгрузки в 1С и MES и пересобрать отчёт.</span></li>' % (
                                 vid, '■' if vid == 'umb' else '▲', ' '.join(what)))
            elif k == 'machine':
                a = x['asset']
                ex = down.get(a) or {}
                vliyanie = ex.get('commitment_impact') or ''
                zadet = ('задет %s' % esc(vliyanie)) if vliyanie.startswith('заказ клиента') else ''
                prichina = self.ft('cause.%s' % a) if x.get('has_cause') else ''
                chashche = ('; чаще всего записано: «%s»' % self.ft('decision.machine.text')) if x['has_text'] else ''
                mesyac = 'За месяц на %s пришлось %s мин простоя, %s всех%s%s.' % (
                    code(a), self.n(x['minutes_key']), self.pct('decision.machine.share'),
                    ' (приблизительно: часть минут не доверена)' if x['approximate'] else '', chashche)
                s = []
                if x['down_since']:
                    s.append('<b class="umb">%s стоит с %s%s.</b>' % (code(a), esc(self.kogda(x['down_since'])),
                                                                     (', ' + zadet) if zadet and not prichina else ''))
                    if prichina:
                        s.append('%s%s.' % (prichina, ('; ' + zadet) if zadet else ''))
                    mes_end = (ex.get('detail') or {}).get('mes_end')
                    if x.get('down_by_record') and mes_end:
                        konec = self.kogda(mes_end)
                        if konec.split(', ')[0] == self.kogda(x['down_since']).split(', ')[0] and ', ' in konec:
                            konec = 'в ' + konec.split(', ')[1]
                        s.append('В MES эта остановка закрыта %s — уточните у мастера, стоит ли станок сейчас.' %
                                 esc(konec))
                    s.append(mesyac)
                else:
                    s.append('<b>%s</b>' % mesyac)
                    if prichina:
                        s.append('%s.' % prichina)
                if x['safety']:
                    s.append('Угроза безопасности по записи поломки — см. раздел «Безопасность».')
                elif not x['assessed']:
                    s.append('Безопасность не оценивалась: записи поломки по станку нет.')
                if x['precaution']:
                    why = ('аварийных ремонтов за полгода: %s' % self.n('decision.machine.corrective')) if \
                        x['repeat_failure'] else 'в ремонтах записано заклинивание или задир'
                    s.append('Предосторожность, не вывод: до осмотра — работы на станке только по наряду-допуску, с '
                             'отключением и бирками (%s).' % why)
                vid = ('umb', '■') if x['down_since'] else ('och', '▲')
                items.append('<li data-kind="machine"><span class="mk %s">%s</span><span>%s</span></li>' % (
                    vid[0], vid[1], ' '.join(s)))
            elif k == 'quality_hold':
                items.append('<li data-kind="quality_hold"><span class="mk och">▲</span><span><b>Партия %s задержана по '
                             'акту %s.</b> Заказ %s, заказчик %s. Решить, что делать с партией.</span></li>' % (
                                 code(x['lot']), code(x['ncr']), code(x['work_order']), esc(x['customer'])))
            elif k == 'late_orders':
                items.append('<li data-kind="late_orders"><span class="mk och">▲</span><span><b>Опаздывают заказы: %s.</b> '
                             'Недостаёт %s ед.%s: %s.</span></li>' % (
                                 self.n('decision.late.count'), self.n('decision.late.units'),
                                 (', на %s ₽ по плановой себестоимости' % self.n('decision.late.rub'))
                                 if x['rub_known'] else ', в рублях не оценено',
                                 ', '.join(code(w) for w in x['work_orders'])))
        names = {'export': 'выгрузки', 'machine': 'станок', 'quality_hold': 'задержанная партия',
                 'late_orders': 'опаздывающие заказы'}
        rest = ('<p class="small">Ещё ждут решения: %s.</p>' % ', '.join(names[k] for k in dec['rest'])) if dec['rest'] else ''
        if not items:
            items.append('<li><span class="mk gry">·</span><span>Решать сегодня нечего: выгрузки на месте, '
                         'станки не стоят, задержанных партий и опозданий нет.</span></li>')
        return '<section id="decisions"><h2>Решить на планёрке</h2><ol class="decide">%s</ol>%s</section>' % (
            ''.join(items), rest)

    def oee(self):
        t = self.m.get('today')
        d = self.d
        if not t or not t['oee_by_asset']:
            return '<section id="oee"><h2>OEE по оборудованию</h2><p>В плане за сутки нет оборудования — OEE не ' \
                   'считается.</p></section>'
        down = {x['ref'] for x in self.m['exceptions']['items'] if x['kind'] == 'machine_down'}
        rows = []
        izv = [(self.val('oee.%s.%s.oee' % (d, r['asset'])), r['asset']) for r in t['oee_by_asset']]
        izv = sorted(x for x in izv if x[0] is not None)
        for r in t['oee_by_asset']:
            k = 'oee.%s.%s' % (d, r['asset'])
            why = '<br>'.join(self.fts(k + '.why'))
            mark = ('<br>' + chip('down', 'стоит')) if r['asset'] in down else ''
            cells = ''.join('<td class="n">%s</td>' % (self.pct('%s.%s' % (k, c)) if self.known('%s.%s' % (k, c))
                                                       else chip('na', 'нет данных'))
                            for c in ('availability', 'performance', 'quality', 'oee'))
            v = self.val(k + '.oee')
            bar = ('<div class="t"><i%s style="width:%.1f%%"></i></div>' % (
                ' class="u"' if r['asset'] in down else '', min(1.0, v) * 100)) if v is not None else ''
            rows.append('<tr><td><b>%s</b>%s</td>%s<td class="oee-bar">%s%s</td></tr>' % (
                code(r['asset']), mark, cells, bar, ('<span class="small">%s</span>' % why) if why else ''))
        pl = '<tr class="total"><td>Площадка</td>%s<td class="oee-bar">%s</td></tr>' % (
            ''.join('<td class="n">%s</td>' % self.pct('oee.%s.%s' % (d, c)) for c in
                    ('availability', 'performance', 'quality', 'oee')),
            ('<div class="t"><i style="width:%.1f%%"></i></div>' % (min(1.0, self.val('oee.%s.oee' % d)) * 100))
            if self.val('oee.%s.oee' % d) is not None else '')
        zag = 'OEE по оборудованию'
        if len(izv) > 1:
            zag = 'OEE: ниже всех — %s, %s' % (code(izv[0][1]), self.pct('oee.%s.%s.oee' % (d, izv[0][1])))
        over = [r['asset'] for r in t['oee_by_asset'] if (r['performance'] or 0) > 1]
        note = ('<p>Производительность выше нормы у %s — похоже, норма штучного времени устарела.</p>' %
                ', '.join(code(a) for a in over)) if over else ''
        excl = ''.join('<li>%s</li>' % f for f in self.fts('oee.%s.excluded' % d))
        return ('<section id="oee"><h2>%s</h2><div class="scroll"><table><thead><tr><th>Станок</th><th class="n">Доступность'
                '</th><th class="n">Производительность</th><th class="n">Качество</th><th class="n">OEE</th><th></th></tr>'
                '</thead><tbody>%s%s</tbody></table></div>%s<p class="small">Качество: %s. Производительность: %s. Плановые '
                'остановки (ППР, %s мин) вычтены из планового времени и в простой не входят. Если одной составляющей '
                'нет, OEE не считается.</p>%s</section>' % (
                    zag, ''.join(rows), pl, note, self.ft('oee.%s.convention' % d), self.ft('oee.%s.perf_convention' % d),
                    self.n('ppr.%s' % d, na='—'),
                    ('<h3>Не вошло в OEE площадки</h3><ul class="l">%s</ul>' % excl) if excl else ''))

    def bars(self, rk, kind, edinica='мин'):
        rows = rk['by_%s' % kind]
        p = 'dt.%s.%s' % (rk['label'], kind)
        if not rows:
            return '<p class="small">%s</p>' % ('Событий нет.' if kind == 'asset' else 'Событий с кодом причины нет.')
        mx = max([self.val('%s.%s.minutes' % (p, a['key'])) or 0 for a in rows] or [0])
        down = {x['ref'] for x in self.m['exceptions']['items'] if x['kind'] == 'machine_down'}
        out = ['<div class="hb head"><span>%s</span><span></span><span class="v">%s</span></div>' % (
            'Станок' if kind == 'asset' else 'Причина', edinica)]
        for a in rows:
            q = '%s.%s' % (p, a['key'])
            v = self.val(q + '.minutes') or 0
            kl = ' class="u"' if kind == 'asset' and a['key'] in down else ''
            out.append('<div class="hb"><span>%s</span><div class="t"><i%s style="width:%.1f%%"></i></div>'
                       '<span class="v">%s</span></div>' % (code(a['key']), kl, (v / mx * 100) if mx else 0,
                                                            self.n(q + '.minutes')))
        return ''.join(out)

    def downtime(self):
        rks = self.m.get('downtime') or {}
        if not rks:
            return ('<section id="downtime"><h2>Простои</h2><p>%s %s — простоев не видно, это не '
                    '«простоев не было».</p></section>' % (chip('na', 'нет данных:'), 'выгрузки простоев нет' if 'downtime'
                                                          not in self.m['meta']['files_used'] else
                                                          'выгрузка простоев не покрывает сутки отчёта'))
        cols = []
        for name, rk in (('Сутки %s' % self.dm(self.d), rks['day']), ('Месяц до %s' % self.dm(self.d), rks['month'])):
            if not name.startswith('Сутки') and rk is rks['day']:
                continue
            lab = rk['label']
            ev = self.val('dt.%s.events' % lab) or 0
            c = ['<h3>%s — %s мин, %s %s</h3>' % (name, self.n('dt.%s.minutes' % lab), self.n('dt.%s.events' % lab),
                                                  OF.forma(ev, 'событие', 'события', 'событий')),
                 '<div class="hbw">%s</div>' % self.bars(rk, 'asset'),
                 '<div class="hbw" style="margin-top:14px">%s</div>' % self.bars(rk, 'code')]
            first_ev = rk['by_asset_events'][0]['key'] if rk['by_asset_events'] else None
            first_min = rk['by_asset'][0]['key'] if rk['by_asset'] else None
            ue = self.val('dt.%s.uncoded_events' % lab) or 0
            hvost = []
            if self.val('dt.%s.ongoing' % lab):
                hvost.append('Ещё идут: %s — их минуты не оценены и в сумму не входят.' % self.n('dt.%s.ongoing' % lab))
            if self.val('dt.%s.held' % lab):
                hvost.append('Минуты не доверены у %s — они вне суммы.' % self.n('dt.%s.held' % lab))
            if first_ev and first_ev != first_min:
                hvost.append('По числу событий первым — %s.' % code(first_ev))
            c.append('<p class="small" style="margin-top:8px">Без причины или «прочее» — %s %s из %s, %s минут. Чем '
                     'больше эта доля, тем меньше веры рейтингу причин.%s</p>' % (
                         self.n('dt.%s.uncoded_events' % lab), OF.forma(ue, 'событие', 'события', 'событий'),
                         self.n('dt.%s.events' % lab), self.pct('dt.%s.uncoded_min_share' % lab,
                                                                 na='не посчитано (минут нет)'),
                         ''.join(' ' + x for x in hvost)))
            cols.append(''.join(c))
        day = rks['day']
        zag = 'Простои'
        if day['by_asset'] and len(day['by_asset']) > 1:
            top = day['by_asset'][0]['key']
            zag = 'Простои: за сутки %s из %s минут — %s' % (
                self.n('dt.%s.asset.%s.minutes' % (day['label'], top)), self.n('dt.%s.minutes' % day['label']), code(top))
        flags = self.fts('integrity.dt')
        return '<section id="downtime"><h2>%s</h2><div class="two">%s</div>%s</section>' % (
            zag, ''.join('<div>%s</div>' % c for c in cols),
            ('<h3>Минуты вне сумм</h3><ul class="l">%s</ul>' % ''.join('<li>%s</li>' % f for f in flags)) if flags else '')

    def money(self):
        t = self.m.get('today')
        d = self.d
        if not t:
            return '<section id="money"><h2>Потери в рублях</h2><p>Сутки не посчитаны.</p></section>'
        rows = []
        for sp in t['scrap']:
            rows.append('<tr><td>%s</td><td class="n">%s %s</td><td class="n">%s</td><td class="n">%s</td></tr>' % (
                code(sp['display']), self.n('scrap.%s.%s' % (d, sp['part']), na='не записан'), esc(sp['unit'] or ''),
                self.n('scraprub.%s.%s' % (d, sp['part']), na='не оценено'),
                self.pct('scrapshare.%s.%s' % (d, sp['part']), na='—')))
        if rows:
            rows.append('<tr class="total"><td>Брак</td><td></td><td class="n">%s</td><td></td></tr>' %
                        self.n('scraprub.%s.total' % d, na='не оценён'))
        src = {'confirmed': 'по подтверждённой ставке', 'placeholder': 'по временной ставке, она не '
                                                                       'подтверждена'}.get(t['rate_source'])
        if self.known('dtrub.%s' % d):
            rows.append('<tr class="total"><td>Простой, %s мин</td><td></td><td class="n">%s</td><td></td></tr>' % (
                self.n('dt.%s.minutes' % d), self.n('dtrub.%s' % d)))
            dt = 'Простой — %s.' % src if src else ''
        else:
            dt = '%s Простой в рублях не оценён.' % chip('na', '')
        if self.m['week_over_week']['skip']:
            dt += ' Сравнить с прошлой неделей нельзя: её нет в выгрузках.'
        raz = self.val('ratio.%s.downtime_vs_scrap' % d) if ('ratio.%s.downtime_vs_scrap' % d) in self.figs else None
        zag = 'Потери в рублях'
        if raz:
            zag = 'Потери в рублях: простой обошёлся в %s %s дороже брака' % (
                self.n('ratio.%s.downtime_vs_scrap' % d), OF.forma(raz, 'раз', 'раза', 'раз'))
        unp = ''.join('<li>%s</li>' % f for f in self.fts('unpriced.%s' % d))
        return ('<section id="money"><h2>%s</h2><div class="scroll"><table><thead><tr><th>Позиция</th><th class="n">Брак'
                '</th><th class="n">Оценка, ₽</th><th class="n">Доля оценённого</th></tr></thead><tbody>%s</tbody></table>'
                '</div><p class="small">Брак оценён по плановой себестоимости без НДС — это оценка, не списание. %s</p>%s</section>' % (
                    zag, ''.join(rows) or '<tr><td colspan="4">Выпуска нет.</td></tr>', dt,
                    ('<h3>Не оценено</h3><ul class="l">%s</ul>' % unp) if unp else ''))

    def wow(self):
        w = self.m['week_over_week']
        if w['skip']:
            return ''      # «прошлой недели нет» — одной фразой под потерями в рублях, как в макете
        rows = []
        for k, name, scale in (('output_vs_plan', 'Выпуск к плану', 100), ('availability', 'Доступность, среднее', 100),
                               ('quality', 'Качество, среднее', 100), ('downtime_minutes', 'Простой, мин', 1),
                               ('scrap_rub', 'Брак, руб.', 1)):
            cell = (lambda lab: self.pct('wow.%s.%s' % (lab, k), na='—')) if scale == 100 else \
                (lambda lab: self.n('wow.%s.%s' % (lab, k), na='—'))
            rows.append('<tr><td>%s</td><td class="n">%s</td><td class="n">%s</td></tr>' % (
                name, cell('this'), cell('prev')))
        return ('<section id="wow"><h2>Неделя к неделе</h2><p class="small">Эта неделя — суток: %s, прошлая — %s. %s.</p>'
                '<div class="scroll"><table><thead><tr><th></th><th class="n">Эта</th><th class="n">Прошлая</th></tr>'
                '</thead><tbody>%s</tbody></table></div></section>' % (
                    self.n('wow.this.days'), self.n('wow.prev.days'), esc(w['basis'].capitalize()), ''.join(rows)))

    def exceptions(self):
        """Расхождения и что не оценили — сюда же замечания к выгрузкам и короткое «без замечаний» (макет)."""
        ex = self.m['exceptions']
        v_resheniyah = {x.get('asset') for x in self.m['decisions']['shown'] if x['kind'] == 'machine'}
        partii = {x.get('ncr') for x in self.m['decisions']['shown'] if x['kind'] == 'quality_hold'}
        out = []
        for x in sorted(ex['items'], key=lambda x: {'machine_down': 0, 'quality_hold': 1, 'late_order': 2}[x['kind']]):
            if x['kind'] == 'machine_down':
                vliyanie = '' if x['ref'] in v_resheniyah else ' Затронут %s.' % esc(x['commitment_impact']) \
                    if x['commitment_impact'].startswith('заказ клиента') else ' Заказ клиента %s.' % esc(
                        x['commitment_impact'].replace('не прослеживается: ', 'не виден: '))
                if x['detail'].get('mes_end'):
                    out.append('<li>%s %s.%s</li>' % (
                        chip('down', '%s:' % x['ref']), self.ft('exc.conflict.%s' % x['ref']), vliyanie))
                    continue
                dg = x['detail'].get('diagnosis')
                cause = ''
                if x['ref'] not in v_resheniyah and dg and dg.get('leading_cause') and self.known('cause.%s' % x['ref']):
                    cause = ' %s.' % self.ft('cause.%s' % x['ref'])
                out.append('<li>%s стоит с %s, минуты простоя ещё не оценены.%s%s</li>' % (
                    chip('down', x['ref']), esc(self.kogda(x['detail']['down_since'])), cause, vliyanie))
            elif x['kind'] == 'quality_hold':
                if x['ref'] in partii:
                    continue
                out.append('<li>{}Акт {} держит детали заказчика {}.</li>'.format(
                    chip('warn', ''), code(x['ref']), esc(x['detail']['customer'])))
            else:
                w = x['ref']
                vl = x['commitment_impact']
                out.append('<li>%s заказ %s: годных %s из %s, срок %s.%s</li>' % (
                    chip('warn', 'Опаздывает'), code(w), self.n('exc.late.%s.good' % w),
                    self.n('exc.late.%s.ordered' % w), fmt_day(x['detail']['due']),
                    (' Затронут %s.' % esc(vl)) if vl.startswith('заказ клиента') else ''))
        out += ['<li>%s%s.</li>' % (chip('na', ''), f) for f in self.fts('exc.cannot')]
        out.append('<li>{}Перенос в графике не предлагаем: выгрузки графика нет.</li>'.format(chip('na', '')))
        for x in self.m['data_problems']['numbered']:
            out.append('<li>%s%s.</li>' % (chip('warn', ''), self.ft('problem.%d' % x['n'])))
        chisto = self.fts('checked')
        if chisto:
            out.append('<li>Без замечаний: %s, повторов нет.</li>' % ', '.join(chisto))
        return ('<section id="exceptions"><h2>Расхождения и что не оценили</h2><ul class="l mks">%s</ul></section>' %
                ''.join(out))

    def sources(self):
        """Откуда данные — внизу, свёрнуто: внутреннему отчёту источники нужны, но не по ходу текста."""
        meta = self.m['meta']
        used = '; '.join('%s — %s' % (esc(self.role_name(r)), code(f)) for r, f in meta['files_used'].items())
        notes = ' '.join('%s%s' % (self.ft(fid), '' if str(self.raw(fid)).endswith('.') else '.') for fid in
                         ['%s.%d' % (pre, i) for pre in ('assumption', 'skipped') for i in range(len(self.fts(pre)))])
        return ('<details class="tiho" id="sources"><summary>Откуда данные</summary><p class="small">%s: %s. %s Каждое '
                'число на странице — строка таблицы чисел %s (%s %s) с фильтром и источником. Отчёт только читает '
                'выгрузки: в 1С и MES ничего не записано.</p></details>' % (
                    self.ft('source.origin'), used, notes, code('числа.csv'), self.n('figures.rows'),
                    OF.forma(self.val('figures.rows') or 0, 'строка', 'строки', 'строк')))

    def stamp(self):
        fr = self.m['freshness']
        sost = 'данные свежие'
        for kind, _ in fr['headline']:
            sost = {'missing': '■ выгрузок нет', 'untrusted': '■ не доверено', 'stale': '▲ данные старые',
                    'old': '▲ данные старые', 'gap': '▲ неполно'}.get(kind, sost)
            break
        pary = [('Документ', VID_DOKUMENTA), ('Площадка', self.m['meta']['site']), ('Сутки', fmt_day(self.d)),
                ('Данные на', fmt_ts(fr['data_as_of']) if fr['data_as_of'] else '—'),
                ('Посчитано', self.m['meta']['run_time_local']), ('Состояние', sost)]
        return '<div class="stamp" style="--k:6">%s</div>' % ''.join(
            '<div><b>%s</b>%s</div>' % (esc(k), OF.stroka_html(v)) for k, v in pary)

    @staticmethod
    def role_name(role):
        return ROLE_NAMES.get(role, role)
