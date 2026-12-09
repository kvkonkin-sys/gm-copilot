# -*- coding: utf-8 -*-
"""Проверка документа для заказчика кодом перед отправкой: уведомление заказчику и пакет 8D для заказчика.

Читается только текст между строкой «=== … — МОЖНО ОТПРАВЛЯТЬ ===» и строкой «=== КОНЕЦ ===». Отказ, если внутри:
деньги и внутренняя калькуляция (рубли, себестоимость, маржа, наценка, нормо-часы, ставки), другие заказчики, люди
по именам, поставщик (имя, ИНН), посторонние акты, число под подозрением без «не менее» при нижней границе; в пакете
8D при повторе после 8D — нет слова о повторе (убрать повтор — не редактура, а искажение).
"""
import re

NACHALO = re.compile(r'^===\s*(.+?)\s*—\s*МОЖНО ОТПРАВЛЯТЬ\s*===\s*$')
KONEC = re.compile(r'^===\s*КОНЕЦ\s*===\s*$')
DENGI = re.compile(r'₽|\bруб(?:\.|л\w*)?(?![а-яё])|себестоимост\w*|стоимост\w*|марж\w*|наценк\w*|нормо-?час\w*|'
                   r'ставк\w* (?:труда|часа|накладн\w*)|калькуляц\w*|прибыл\w*|закупочн\w* цен\w*|накладн\w* расход\w*',
                   re.I)


def bloki(tekst):
    """[(заголовок, текст блока, номер первой строки)]; незакрытый блок — ошибка."""
    out, tek, zag, nach = [], None, None, 0
    for n, s in enumerate(tekst.replace('\r\n', '\n').split('\n'), 1):
        m = NACHALO.match(s.strip())
        if m and tek is None:
            tek, zag, nach = [], m.group(1), n + 1
            continue
        if KONEC.match(s.strip()) and tek is not None:
            out.append((zag, '\n'.join(tek), nach))
            tek = None
            continue
        if tek is not None:
            tek.append(s)
    if tek is not None:
        raise ValueError('блок «%s» не закрыт строкой «=== КОНЕЦ ===»' % zag)
    return out


def _nayti(slovo, tekst):
    if not slovo or len(slovo.strip()) < 3:
        return False
    return re.search(r'(?<![\w])%s(?![\w])' % re.escape(slovo.strip()), tekst, re.I) is not None


# слово с большой буквы после этих слов — название места («участка Механообработка 1»), а не фамилия
MESTO_PERED = re.compile(r'^(?:участ\w*|цех\w*|лини\w*|отдел\w*|бригад\w*|служб\w*|склад\w*|площадк\w*|корпус\w*|'
                         r'завод\w*|предприяти\w*|станк\w*|кладов\w*|лаборатори\w*|сектор\w*|групп\w*|смен\w*|'
                         r'ООО|АО|ПАО|ЗАО|ИП)$', re.I)
# должность с большой буквы в начале строки — не фамилия («Начальник ОТК»)
DOLZHNOST = re.compile(r'^(?:начальник\w*|мастер\w*|технолог\w*|инженер\w*|контрол[её]р\w*|оператор\w*|наладчик\w*|'
                       r'директор\w*|главн\w*|заместител\w*|представител\w*|специалист\w*|руководител\w*|'
                       r'кладовщик\w*|слесар\w*|токар\w*|фрезеровщик\w*|экономист\w*|бригадир\w*|ведущ\w*|'
                       r'старш\w*|член\w*|участник\w*|сотрудник\w*)$', re.I)


def familii(imena):
    """Из «Иванова, начальник ОТК» — «Иванова»: первое слово с большой буквы длиной от трёх букв, которое не
    должность и не название места: в «мастер участка Механообработка 1» фамилии нет."""
    out = []
    for s in imena:
        slova = re.findall(r'[\wЁё]+', s or '')
        for i, slovo in enumerate(slova):
            if not re.fullmatch(r'[А-ЯЁA-Z][а-яёa-z]{2,}', slovo) or DOLZHNOST.match(slovo):
                continue
            if i and MESTO_PERED.match(slova[i - 1]):
                continue
            if i + 1 < len(slova) and slova[i + 1].isdigit():
                continue  # «Механообработка 1», «Корпус 2» — номерованное название, не человек
            out.append(slovo)
            break
    return out


def proverit(tekst, kontekst):
    """kontekst: zakazchiki (все известные), lyudi (имена), postavshchiki (имена и ИНН), chuzhie_akty (номера),
    qty_min (число, если нижняя граница), povtor (да, если повтор после 8D).
    Возвращает (блоки, находки)."""
    try:
        bl = bloki(tekst)
    except ValueError as e:
        return [], [str(e)]
    if not bl:
        return [], ['нет блока «=== … — МОЖНО ОТПРАВЛЯТЬ ===» … «=== КОНЕЦ ===»: наружу уходит только он']
    nahodki = []
    for zag, b, nach in bl:
        adresat = [z for z in kontekst.get('zakazchiki', []) if _nayti(z, zag)]
        for n, s in enumerate(b.split('\n'), nach):
            m = DENGI.search(s)
            if m:
                nahodki.append('строка %d: деньги или внутренняя калькуляция («%s»)' % (n, m.group(0)))
        for z in kontekst.get('zakazchiki', []):
            if z not in adresat and _nayti(z, b):
                nahodki.append('другой заказчик в документе для «%s»: «%s»' % (', '.join(adresat) or zag, z))
        for c in kontekst.get('lyudi', []):
            if _nayti(c, b):
                nahodki.append('человек по имени: «%s» — наружу уходят должности, не имена' % c)
        for p in kontekst.get('postavshchiki', []):
            if _nayti(p, b):
                nahodki.append('поставщик назван: «%s» — его имя наружу решает владелец качества, по умолчанию нет' % p)
        for a in kontekst.get('chuzhie_akty', []):
            if _nayti(a, b):
                nahodki.append('посторонний акт: «%s» — он не про это несоответствие' % a)
        q = kontekst.get('qty_min')
        if q is not None:
            for m in re.finditer(r'(?<![\d,.])%s(?![\d,.])' % re.escape(str(q)), b):
                pered = b[max(0, m.start() - 12):m.start()].lower()
                if 'не менее' not in pered and 'не меньше' not in pered:
                    nahodki.append('число под подозрением %s без «не менее»: круг — нижняя граница' % q)
                    break
        if kontekst.get('povtor') and '8D' in zag and not re.search(r'повтор', b, re.I):
            nahodki.append('в пакете 8D нет повтора: несоответствие было раньше, прежняя мера не удержалась — '
                           'убрать это нельзя')
    return bl, nahodki
