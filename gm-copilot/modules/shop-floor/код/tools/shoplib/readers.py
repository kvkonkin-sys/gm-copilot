# -*- coding: utf-8 -*-
"""Чтение выгрузок 1С и MES: CSV (UTF-8 или Windows-1251, разделитель «;», «,» или табуляция) и XLSX — каждый лист
своей таблицей. Какая выгрузка какая — по шапке, а не по имени файла. Имена полей внутри — как в договоре набора
данных компании (`consolidated-dataset.md`): когда слой данных компании будет готов, его вкладки лягут в те же поля.
"""
import os
import re
from collections import OrderedDict

from shoplib import razbor as Z


def fold(name):
    """Шапка для сравнения: строчные, «ё» как «е», всё кроме букв и цифр — один пробел."""
    t = str(name).strip().lower().replace('ё', 'е')
    return re.sub(r'[^0-9a-zа-я]+', ' ', t).strip()


def read_csv(path):
    """CSV по общему разбору набора (razbor.py): кодировка и разделитель — по самому файлу."""
    t = Z.chitat_csv(path)
    return t.stroki, ('utf-8' if t.kodirovka == 'utf-8-sig' else t.kodirovka), t.razdelitel


def read_xlsx(path):
    """Каждый лист XLSX — {имя листа: строки}, по общему разбору набора (с защитой от «бомб»)."""
    return OrderedDict(Z.chitat_knigu(path))


A_ASSET = ['asset', 'asset id', 'оборудование', 'инв номер', 'инвентарный номер', 'станок']
A_PART = ['part', 'part number', 'номенклатура', 'изделие', 'артикул']

# роль → (поля и их написания, обязательные поля). Порядок важен: более узкие шапки — раньше.
ROLES = [
    ('manifest', OrderedDict([
        ('file', ['файл', 'file', 'source file']),
        ('formed', ['сформирован', 'generated at', 'выгружен', 'дата выгрузки']),
        ('covers_from', ['период с', 'covers from']), ('covers_to', ['период по', 'covers to'])]),
     ['file', 'formed']),
    ('downtime', OrderedDict([
        ('asset_id', A_ASSET), ('started_at', ['start', 'started at', 'начало', 'начало простоя']),
        ('ended_at', ['end', 'ended at', 'окончание', 'конец', 'конец простоя']),
        ('minutes', ['minutes', 'duration minutes', 'минут', 'длительность мин', 'длительность']),
        ('reason_code', ['reason', 'reason code', 'причина', 'код причины']),
        ('comment', ['comment', 'reason text', 'комментарий'])]),
     ['asset_id', 'started_at']),
    ('maintenance', OrderedDict([
        ('maintenance_wo', ['заявка', 'maintenance wo', 'номер заявки']), ('asset_id', A_ASSET),
        ('kind', ['вид', 'вид ремонта', 'type']), ('opened', ['открыта', 'opened', 'opened date']),
        ('closed', ['закрыта', 'closed', 'closed date']), ('cause', ['причина']),
        ('note', ['что сделано', 'close out note', 'note'])]),
     ['maintenance_wo', 'asset_id']),
    ('output', OrderedDict([
        ('production_wo', ['work order', 'заказ на производство', 'заказ']), ('part_number', A_PART),
        ('shift', ['shift', 'смена']), ('production_day', ['production day', 'производственные сутки', 'сутки']),
        ('qty_good', ['good', 'qty good', 'годные', 'годных']), ('qty_scrap', ['scrap', 'qty scrap', 'брак']),
        ('qty_rework', ['rework', 'qty rework', 'доработка']), ('uom', ['uom', 'ед изм', 'единица']),
        ('lot_number', ['lot', 'lot number', 'партия']), ('asset_id', A_ASSET)]),
     ['production_wo', 'qty_good']),
    ('ncrs', OrderedDict([
        ('ncr_id', ['номер', 'номер акта', 'ncr', 'ncr id']), ('date', ['дата', 'found at']),
        ('production_wo', ['заказ', 'work order']), ('part_number', A_PART), ('lot_number', ['партия', 'lot']),
        ('customer', ['заказчик', 'customer']), ('status', ['статус', 'status'])]),
     ['ncr_id', 'customer']),
    ('sales_orders', OrderedDict([
        ('customer', ['покупатель', 'контрагент', 'клиент', 'customer']), ('part_number', A_PART),
        ('qty', ['количество', 'qty']), ('date', ['дата']), ('price', ['цена', 'price']),
        ('promised', ['срок отгрузки', 'promised date'])]),
     ['customer', 'part_number', 'qty']),
    ('routings', OrderedDict([
        ('part_number', A_PART), ('revision', ['ревизия']), ('operation', ['операция', 'op seq']),
        ('work_center', ['рабочий центр', 'work center']), ('setup_hours', ['подг закл ч', 'setup hours']),
        ('run_min', ['штучное мин', 'run min per unit']), ('run_hours', ['штучное ч', 'run hours per unit'])]),
     ['part_number', 'operation']),
    ('work_orders', OrderedDict([
        ('production_wo', ['номер', 'work order']), ('date', ['дата']), ('part_number', A_PART),
        ('qty_ordered', ['количество', 'qty ordered']), ('due_date', ['срок', 'due date']),
        ('status', ['статус', 'status']), ('sales_order', ['заказ клиента', 'заказ покупателя', 'sales order'])]),
     ['production_wo', 'part_number', 'qty_ordered', 'status']),
    ('plan', OrderedDict([
        ('plan_date', ['дата', 'plan date']), ('part_number', A_PART),
        ('qty', ['количество', 'planned qty', 'план']), ('asset_id', A_ASSET), ('area', ['участок', 'cell']),
        ('planned_hours', ['плановых часов', 'planned hours', 'плановое время ч']),
        ('work_center', ['рабочий центр', 'work center'])]),
     ['plan_date', 'part_number', 'qty']),
    ('assets', OrderedDict([
        ('asset_id', A_ASSET), ('name', ['наименование', 'asset name']), ('area', ['участок', 'location']),
        ('model', ['модель', 'model']), ('work_center', ['рабочий центр', 'work center'])]),
     ['asset_id', 'name']),
    ('items', OrderedDict([
        ('code', ['код', 'code', 'part number']), ('article', ['артикул', 'article']), ('name', ['наименование']),
        ('uom', ['ед изм', 'единица', 'uom']),
        ('std_cost', ['плановая себестоимость', 'себестоимость', 'std cost'])]),
     ['code', 'uom']),
]
# Узнаётся, чтобы не принять за план (те же «Дата + Номенклатура + Количество»), но отчёту не нужна.
NOT_FOR_REPORT = {'sales_orders': 'заказы покупателей из учётной системы — это не план цеха, в отчёт не берутся'}
ROLE_NAMES = {'manifest': 'манифест выгрузок', 'downtime': 'простои', 'maintenance': 'ремонты (ТОиР)',
              'output': 'выпуск', 'ncrs': 'акты о несоответствии', 'routings': 'техпроцесс',
              'work_orders': 'заказы на производство', 'plan': 'план', 'assets': 'оборудование',
              'items': 'номенклатура', 'sales_orders': 'заказы покупателей'}
ROLE_ROD = {'manifest': 'манифеста выгрузок', 'downtime': 'простоев', 'maintenance': 'ремонтов',
            'output': 'выпуска', 'ncrs': 'актов о несоответствии', 'routings': 'техпроцесса',
            'work_orders': 'заказов на производство', 'plan': 'плана', 'assets': 'оборудования',
            'items': 'номенклатуры', 'sales_orders': 'заказов покупателей'}


def resolve(header, spec):
    folded = OrderedDict((fold(h), i) for i, h in enumerate(header))
    cols = {}
    for canon, spellings in spec.items():
        for s in spellings:
            if s in folded and folded[s] not in cols.values():
                cols[canon] = folded[s]
                break
    return cols


def recognise(header):
    for role, spec, must in ROLES:
        cols = resolve(header, spec)
        if all(m in cols for m in must):
            return role, cols
    return None, {}


# поля-числа: спорная запись в них («1,100» — 1,1 или 1100?) читается по знаку дроби столбца или называется человеку
NUMBER_FIELDS = ('minutes', 'qty_good', 'qty_scrap', 'qty_rework', 'qty', 'price', 'setup_hours', 'run_min',
                 'run_hours', 'qty_ordered', 'planned_hours', 'std_cost')


class Table:
    def __init__(self, name, path, role, header, rows, cols, enc, sep=None):
        self.name, self.path, self.role, self.header, self.cols, self.enc = name, path, role, header, cols, enc
        self.rows = []
        # Проверка Fable 07.12: «1,100» мин в техпроцессе из 1С без подсказки было «нет числа» — OEE пропадал молча.
        # Знак дроби — по столбцу, а столбец без видимой дроби — по файлу (CSV с «;» — запятая); прочитанная так ячейка
        # переписывается однозначно, не решилась — в disputed: отчёт не строится, человеку — вопрос с местом.
        signs = Z.znaki_stolbcov([[str(v).strip() for v in r] for r in rows], sep) if rows else {}
        self.disputed = []
        for i, r in enumerate(rows):
            if not any(str(v).strip() for v in r):
                continue
            rec = {c: (str(r[j]).strip() if j < len(r) else '') for c, j in cols.items()}
            rec['_line'] = i + 2          # строка файла, считая шапку
            for c in NUMBER_FIELDS:
                if c in cols and len(Z.chteniya(rec[c])) == 2:
                    d = signs.get(cols[c])
                    if d:
                        rec[c] = Z._excel_chislo(repr(Z.chislo(rec[c], d)))
                    else:
                        self.disputed.append((rec['_line'], header[cols[c]] if cols[c] < len(header) else c, rec[c]))
            self.rows.append(rec)

    @classmethod
    def from_records(cls, name, path, role, recs, fields, file=None):
        """Таблица из готовых строк с полями отчёта (набор данных компании): шапка — сами поля."""
        t = cls(name, path, role, list(fields), [], OrderedDict((f, i) for i, f in enumerate(fields)), 'набор')
        t.rows = list(recs)
        t.file = file
        return t

    def has(self, canon):
        return canon in self.cols

    def ref(self, row):
        return '%s:%d' % (row.get('_file') or self.name, row['_line'])


def disputed_question(tables):
    """Спорные числа выгрузок — вопрос человеку с файлом, строкой и столбцом; спорных нет — ''."""
    out = [(t.name, line, col, cell) for t in tables.values() for line, col, cell in getattr(t, 'disputed', [])]
    if not out:
        return ''
    return ('В выгрузках число не прочитать однозначно: %s%s. Запятой и точкой пишут и дробь, и разряды — например, '
            '«1,100» — это одна целая одна десятая или тысяча сто? Скажите, как читать, или исправьте ячейку в '
            'файле. Пока не ясно, отчёт не считаю: без этой строки итоги были бы неверны.' % (
                '; '.join('«%s», строка %d, столбец «%s» — «%s»' % x for x in out[:5]),
                ' и ещё %d' % (len(out) - 5) if len(out) > 5 else ''))


def load_exports(folder):
    """Все выгрузки папки → ({роль: таблица}, [не взятые файлы с причиной])."""
    tables, skipped = {}, []
    for fn in sorted(os.listdir(folder)):
        path = os.path.join(folder, fn)
        if not os.path.isfile(path) or fn.startswith('.'):
            continue
        low = fn.lower()
        sep = None
        try:
            if low.endswith(('.csv', '.txt')):
                rows, enc, sep = read_csv(path)
                sheets = {fn: (rows, enc)}
            elif low.endswith('.xlsx'):
                sheets = OrderedDict(('%s[%s]' % (fn, k), (v, 'xlsx')) for k, v in read_xlsx(path).items())
            else:
                skipped.append({'file': fn, 'why': 'не CSV и не XLSX'})
                continue
        except Z.Otkaz as e:  # нечитаемый файл — причиной словами, отчёт идёт дальше
            skipped.append({'file': fn, 'why': 'не читается: %s' % e.prichina})
            continue          # без этого в отчёт шли листы прежнего файла под видом этого
        except Exception as e:  # noqa: BLE001 — один нечитаемый файл не роняет отчёт
            skipped.append({'file': fn, 'why': 'не читается: %s' % type(e).__name__})
            continue
        for name, (rows, enc) in sheets.items():
            if not rows:
                skipped.append({'file': name, 'why': 'пустой'})
                continue
            header = [str(h).strip() for h in rows[0]]
            role, cols = recognise(header)
            if role is None:
                skipped.append({'file': name, 'why': 'шапка не узнана: ' + '; '.join(header)})
                continue
            if role in NOT_FOR_REPORT:
                skipped.append({'file': name, 'why': NOT_FOR_REPORT[role]})
                continue
            if role in tables:
                skipped.append({'file': name, 'why': 'вторая выгрузка «%s»; взята %s' % (
                    ROLE_NAMES[role], tables[role].name)})
                continue
            tables[role] = Table(name, path, role, header, rows[1:], cols, enc, sep)
    return tables, skipped
