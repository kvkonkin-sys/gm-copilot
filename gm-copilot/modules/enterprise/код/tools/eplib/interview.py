# -*- coding: utf-8 -*-
"""Следующий шаг заполнения профиля — один вопрос за раз: сначала значения из файлов, ждущие «да», потом вопросы
по пустым полям в постоянном порядке. «Не знаю» человека записывается, и вопрос не повторяется."""
from eplib.common import imya
from eplib.model import ASK_NAME, NIGHT_TEXT, SITE_QUESTION, SYSTEMS, site_name

OTHER = ('Подтверждает тот, кто заполняет профиль; ответил другой человек — запиши его имя в .backlog/vvod/kto.txt '
         'и добавь к команде by=@kto.')
SYS_QUESTIONS = [
    ('erp', 'Как называется учётная система предприятия — где номенклатура, заказы и склад — и какая у неё '
            'редакция? Назовите, как у вас принято. Если такой нет — скажите «нет».'),
    ('mes', 'Есть ли у вас система, где цех отмечает выпуск и простои? Если есть — как она называется; если выпуск и '
            'простои ведут в таблицах — так и скажите; если нет — «нет».'),
    ('cmms', 'Есть ли у вас система учёта ремонтов оборудования? Как она называется? Если нет — «нет».'),
]


def _missing(pr, path):
    cur = pr
    for k in path.split('.'):
        cur = cur.get(k) if isinstance(cur, dict) else None
    known = pr.get('not_known') or {}
    return cur in (None, '', [], {}) and path not in known and path.rsplit('.', 1)[0] not in known


def questions(pr):
    """[(ключ команды set, файл ответа, вопрос)] — по порядку; первый — следующий вопрос."""
    out = []
    if not imya(pr.get('filled_by')):     # «менеджер» в старом профиле — не имя: спросить заново
        out.append(('filled_by', 'kto', ASK_NAME))
    if _missing(pr, 'company'):
        out.append(('company', 'company', 'Как называется предприятие — так, как писать в отчётах и КП?'))
    site = site_name(pr)
    known = pr.get('not_known') or {}
    if not site and 'default_site' not in known:
        out.append(('site', 'site', SITE_QUESTION))
        return out
    p = 'sites.%s.' % site    # площадку человек не знает — вопросы о ней пропускаются (site пусто)
    if site and _missing(pr, p + 'time_zone'):
        out.append(('tz', 'tz', 'В каком часовом поясе работает площадка «%s»? Можно городом («Екатеринбург»), '
                                'смещением от Москвы («МСК+2») или именем пояса.' % site))
    if site and _missing(pr, p + 'day_start'):
        out.append(('day_start', 'day_start', 'Во сколько начинаются производственные сутки на площадке «%s» '
                                              '(например, 08:00)?' % site))
    if site and _missing(pr, p + 'night_shift'):
        out.append(('night_shift', 'night_shift', 'Смена, которая переходит через полночь, относится к суткам, в '
                                                  'которые она началась, или к суткам, в которые закончилась? '
                                                  'Ответьте одним словом: «начала» или «окончания».'))
    if site and _missing(pr, p + 'shifts'):
        out.append(('shifts', 'shifts', 'Во сколько начинаются смены на площадке «%s»? Перечислите через запятую, '
                                        'например: 08:00, 20:00.' % site))
    for cat, q in SYS_QUESTIONS:
        if _missing(pr, 'systems.%s.name' % cat) and 'systems.%s' % cat not in (pr.get('not_known') or {}):
            out.append(('system.%s' % cat, 'system_%s' % cat, q))
    for cat, sy in (pr.get('systems') or {}).items():
        if cat in SYSTEMS and sy.get('name') and _missing(pr, 'systems.%s.zone' % cat):
            out.append(('system.%s.zone' % cat, 'zone_%s' % cat,
                        'В каком часовом поясе пишет время «%s»: по местному времени площадки или по другому, '
                        'например по Москве?' % sy['name']))
    rates = pr.get('rates') or {}
    if _missing(pr, 'rates.downtime.value'):
        out.append(('rate.downtime', 'rate_downtime', 'Сколько стоит час простоя цеха в рублях и откуда это число '
                                                      '(расчёт, приказ)? Если такой оценки нет — скажите «нет»: '
                                                      'отчёт цеха будет без денег простоя.'))
    if _missing(pr, 'rates.labor.value'):
        out.append(('rate.labor', 'rate_labor', 'Какая ставка труда в рублях за час для калькуляции и откуда она '
                                                '(приказ о тарифах, расчёт)?'))
    elif not isinstance((rates.get('labor') or {}).get('with_contributions'), bool) and rates.get('labor') and \
            'rates.labor.with_contributions' not in known:
        out.append(('rate.labor.with_contributions', 'labor_contrib', 'Ставка труда — с взносами или без?'))
    elif (rates.get('labor') or {}).get('with_contributions') is False and \
            rates['labor'].get('contributions_pct') is None and 'rates.labor.contributions' not in known:
        out.append(('rate.labor.contributions', 'labor_contrib_pct', 'Ставка труда у вас без взносов. Какой процент '
                                                                     'страховых взносов начисляете на зарплату?'))
    if _missing(pr, 'rates.overhead.value') and 'rates.overhead.base' not in known:
        if (rates.get('overhead') or {}).get('base') not in ('machine_hour', 'labor_percent'):
            out.append(('rate.overhead.base', 'overhead_base', 'Накладные в калькуляции вы считаете за машино-час '
                                                               '(рублей в час) или процентом от зарплаты?'))
        else:
            per = 'рублей за машино-час' if rates['overhead']['base'] == 'machine_hour' else 'процентов от зарплаты'
            out.append(('rate.overhead', 'rate_overhead', 'Сколько накладных — %s — и откуда это число?' % per))
    if _missing(pr, 'rates.vat.value'):
        out.append(('rate.vat', 'rate_vat', 'Какая у вас ставка НДС в процентах? Если вы на упрощённой системе без '
                                            'НДС — скажите «УСН».'))
    if _missing(pr, 'margin.kind'):
        out.append(('margin.kind', 'margin_kind', 'Как у вас закладывают прибыль в цену: наценкой на себестоимость '
                                                  '(цена = себестоимость × (1 + m)) или долей в цене (цена = '
                                                  'себестоимость / (1 − m))? Ответьте: «наценка» или «доля в цене».'))
    if _missing(pr, 'margin.value'):
        out.append(('margin.value', 'margin_value', 'Сколько процентов прибыли закладываете в цену по умолчанию?'))
    if _missing(pr, 'revision_in_1c'):
        out.append(('revision_in_1c', 'revision', 'Где в учётной системе хранится ревизия (изменение) чертежа '
                                                  'детали — в каком справочнике или документе и в каком поле?'))
    if _missing(pr, 'complaint_window'):
        out.append(('complaint', 'complaint', 'В какой срок по вашему типовому договору нужно уведомить заказчика '
                                              'о браке, найденном после отгрузки? Сколько дней и каких — '
                                              'календарных или рабочих? Если договор считает в часах — сколько '
                                              'часов.'))
    if _missing(pr, 'scrap_valuation'):
        out.append(('scrap', 'scrap', 'По какой цене оценивать брак в рублях: по плановой себестоимости, по '
                                      'фактической себестоимости, по цене продажи или по стоимости материала?'))
    return out


def proposal_question(pr, p):
    """Показ одного предложения: вопрос человеку и что делать с ответом."""
    if p.get('ask'):
        q = ('Выведено из файла: %s. Как называется система, из которой это выгружено, и какая у неё редакция? '
             'Назовите, как у вас принято. Если такой системы нет и файл ведут руками — так и скажите.' % p['why'])
        then = ('Ответ человека запиши как есть в .backlog/vvod/value.txt своим инструментом записи файла и '
                'выполни profile.py confirm %d value=@value\n'
                'Человек сказал, что системы нет, — profile.py reject %d\n%s\nПотом: profile.py next\n'
                % (p['id'], p['id'], OTHER))
        return q, then
    shown = p['why']
    if p['key'] == 'night_shift':
        shown = shown.replace(p['value'], NIGHT_TEXT.get(p['value'], p['value']))
    q = 'Выведено из файла — подтвердите: %s. Так?' % shown
    then = ('Ответ человека как есть — в .backlog/vvod/otvet.txt и profile.py confirm %d answer=@otvet (программа '
            'сама разберёт: «да» — запишет, «нет» — отклонит, другое — попросит ответить «да» или «нет»)\n'
            'Человек поправил — его слова как есть в .backlog/vvod/value.txt и profile.py confirm %d value=@value\n'
            '%s\nПотом: profile.py next\n' % (p['id'], p['id'], OTHER))
    return q, then
