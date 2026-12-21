'use strict';
// Чтение выгрузок 1С и MES на JS — перенос readers.py (эталон — он, рядом): CSV (UTF-8 или Windows-1251, разделитель
// «;», «,» или табуляция) и XLSX — каждый лист своей таблицей; какая выгрузка какая — по шапке. Правила — в шапке
// readers.py. Строка таблицы — Map (поля в порядке cols, затем _line), как dict у Python.
const fs = require('fs');
const C = require('./common.cjs');

const { PyError, re, str, ospath, floatRepr } = C._sovm;
const { Z, T, M, strVse, pct, cmpPy, os_ } = C;

const E = module.exports;

/** Шапка для сравнения: строчные, «ё» как «е», всё кроме букв и цифр — один пробел. */
function fold(name) {
  const t = str.lower(str.strip(strVse(name))).split('ё').join('е');
  return str.strip(re.sub('[^0-9a-zа-я]+', ' ', t));
}

/** CSV по общему разбору набора: кодировка и разделитель — по самому файлу. → [строки, кодировка, разделитель]. */
function read_csv(put) {
  const t = Z.chitat_csv(put);
  return [t.stroki, t.kodirovka === 'utf-8-sig' ? 'utf-8' : t.kodirovka, t.razdelitel];
}

/** Каждый лист XLSX — Map {имя листа: строки}, по общему разбору набора (с защитой от «бомб»). */
function read_xlsx(put) {
  return new Map(Z.chitat_knigu(put));
}

const A_ASSET = ['asset', 'asset id', 'оборудование', 'инв номер', 'инвентарный номер', 'станок'];
const A_PART = ['part', 'part number', 'номенклатура', 'изделие', 'артикул'];

// роль → [поля и их написания, обязательные поля]. Порядок важен: более узкие шапки — раньше.
E.ROLES = [
  ['manifest', M([
    ['file', ['файл', 'file', 'source file']],
    ['formed', ['сформирован', 'generated at', 'выгружен', 'дата выгрузки']],
    ['covers_from', ['период с', 'covers from']], ['covers_to', ['период по', 'covers to']]]),
  ['file', 'formed']],
  ['downtime', M([
    ['asset_id', A_ASSET], ['started_at', ['start', 'started at', 'начало', 'начало простоя']],
    ['ended_at', ['end', 'ended at', 'окончание', 'конец', 'конец простоя']],
    ['minutes', ['minutes', 'duration minutes', 'минут', 'длительность мин', 'длительность']],
    ['reason_code', ['reason', 'reason code', 'причина', 'код причины']],
    ['comment', ['comment', 'reason text', 'комментарий']]]),
  ['asset_id', 'started_at']],
  ['maintenance', M([
    ['maintenance_wo', ['заявка', 'maintenance wo', 'номер заявки']], ['asset_id', A_ASSET],
    ['kind', ['вид', 'вид ремонта', 'type']], ['opened', ['открыта', 'opened', 'opened date']],
    ['closed', ['закрыта', 'closed', 'closed date']], ['cause', ['причина']],
    ['note', ['что сделано', 'close out note', 'note']]]),
  ['maintenance_wo', 'asset_id']],
  ['output', M([
    ['production_wo', ['work order', 'заказ на производство', 'заказ']], ['part_number', A_PART],
    ['shift', ['shift', 'смена']], ['production_day', ['production day', 'производственные сутки', 'сутки']],
    ['qty_good', ['good', 'qty good', 'годные', 'годных']], ['qty_scrap', ['scrap', 'qty scrap', 'брак']],
    ['qty_rework', ['rework', 'qty rework', 'доработка']], ['uom', ['uom', 'ед изм', 'единица']],
    ['lot_number', ['lot', 'lot number', 'партия']], ['asset_id', A_ASSET]]),
  ['production_wo', 'qty_good']],
  ['ncrs', M([
    ['ncr_id', ['номер', 'номер акта', 'ncr', 'ncr id']], ['date', ['дата', 'found at']],
    ['production_wo', ['заказ', 'work order']], ['part_number', A_PART], ['lot_number', ['партия', 'lot']],
    ['customer', ['заказчик', 'customer']], ['status', ['статус', 'status']]]),
  ['ncr_id', 'customer']],
  ['sales_orders', M([
    ['customer', ['покупатель', 'контрагент', 'клиент', 'customer']], ['part_number', A_PART],
    ['qty', ['количество', 'qty']], ['date', ['дата']], ['price', ['цена', 'price']],
    ['promised', ['срок отгрузки', 'promised date']]]),
  ['customer', 'part_number', 'qty']],
  ['routings', M([
    ['part_number', A_PART], ['revision', ['ревизия']], ['operation', ['операция', 'op seq']],
    ['work_center', ['рабочий центр', 'work center']], ['setup_hours', ['подг закл ч', 'setup hours']],
    ['run_min', ['штучное мин', 'run min per unit']], ['run_hours', ['штучное ч', 'run hours per unit']]]),
  ['part_number', 'operation']],
  ['work_orders', M([
    ['production_wo', ['номер', 'work order']], ['date', ['дата']], ['part_number', A_PART],
    ['qty_ordered', ['количество', 'qty ordered']], ['due_date', ['срок', 'due date']],
    ['status', ['статус', 'status']], ['sales_order', ['заказ клиента', 'заказ покупателя', 'sales order']]]),
  ['production_wo', 'part_number', 'qty_ordered', 'status']],
  ['plan', M([
    ['plan_date', ['дата', 'plan date']], ['part_number', A_PART],
    ['qty', ['количество', 'planned qty', 'план']], ['asset_id', A_ASSET], ['area', ['участок', 'cell']],
    ['planned_hours', ['плановых часов', 'planned hours', 'плановое время ч']],
    ['work_center', ['рабочий центр', 'work center']]]),
  ['plan_date', 'part_number', 'qty']],
  ['assets', M([
    ['asset_id', A_ASSET], ['name', ['наименование', 'asset name']], ['area', ['участок', 'location']],
    ['model', ['модель', 'model']], ['work_center', ['рабочий центр', 'work center']]]),
  ['asset_id', 'name']],
  ['items', M([
    ['code', ['код', 'code', 'part number']], ['article', ['артикул', 'article']], ['name', ['наименование']],
    ['uom', ['ед изм', 'единица', 'uom']],
    ['std_cost', ['плановая себестоимость', 'себестоимость', 'std cost']]]),
  ['code', 'uom']],
];
// Узнаётся, чтобы не принять за план (те же «Дата + Номенклатура + Количество»), но отчёту не нужна.
E.NOT_FOR_REPORT = M([['sales_orders', 'заказы покупателей из учётной системы — это не план цеха, в отчёт не берутся']]);
E.ROLE_NAMES = M([['manifest', 'манифест выгрузок'], ['downtime', 'простои'], ['maintenance', 'ремонты (ТОиР)'],
  ['output', 'выпуск'], ['ncrs', 'акты о несоответствии'], ['routings', 'техпроцесс'],
  ['work_orders', 'заказы на производство'], ['plan', 'план'], ['assets', 'оборудование'],
  ['items', 'номенклатура'], ['sales_orders', 'заказы покупателей']]);
E.ROLE_ROD = M([['manifest', 'манифеста выгрузок'], ['downtime', 'простоев'], ['maintenance', 'ремонтов'],
  ['output', 'выпуска'], ['ncrs', 'актов о несоответствии'], ['routings', 'техпроцесса'],
  ['work_orders', 'заказов на производство'], ['plan', 'плана'], ['assets', 'оборудования'],
  ['items', 'номенклатуры'], ['sales_orders', 'заказов покупателей']]);

function resolve(header, spec) {
  const folded = new Map();
  header.forEach((h, i) => folded.set(fold(h), i));
  const cols = new Map();
  for (const [canon, spellings] of spec) {
    for (const s of spellings) {
      if (folded.has(s) && ![...cols.values()].includes(folded.get(s))) {
        cols.set(canon, folded.get(s));
        break;
      }
    }
  }
  return cols;
}

function recognise(header) {
  for (const [role, spec, must] of E.ROLES) {
    const cols = resolve(header, spec);
    if (must.every((m) => cols.has(m))) return [role, cols];
  }
  return [null, new Map()];
}

// поля-числа: спорная запись в них («1,100» — 1,1 или 1100?) читается по знаку дроби столбца или называется человеку
E.NUMBER_FIELDS = ['minutes', 'qty_good', 'qty_scrap', 'qty_rework', 'qty', 'price', 'setup_hours', 'run_min',
  'run_hours', 'qty_ordered', 'planned_hours', 'std_cost'];

class Table {
  constructor(name, put, role, header, rows, cols, enc, sep = null) {
    this.name = name; this.path = put; this.role = role; this.header = header; this.cols = cols; this.enc = enc;
    this.file = undefined;           // у таблицы набора данных компании — имя файла (getattr(tb, 'file', None))
    this.rows = [];
    // Знак дроби — по столбцу, а столбец без видимой дроби — по файлу; не решилась — в disputed (правило в readers.py).
    const signs = rows.length ? Z.znaki_stolbcov(rows.map((r) => r.map((v) => str.strip(strVse(v)))), sep) : new Map();
    this.disputed = [];
    rows.forEach((r, i) => {
      if (!r.some((v) => str.strip(strVse(v)))) return;
      const rec = new Map();
      for (const [c, j] of cols) rec.set(c, j < r.length ? str.strip(strVse(r[j])) : '');
      rec.set('_line', i + 2);         // строка файла, считая шапку
      for (const c of E.NUMBER_FIELDS) {
        if (cols.has(c) && Z.chteniya(rec.get(c)).length === 2) {
          const d = signs.get(cols.get(c));
          if (T(d)) rec.set(c, Z._excel_chislo(floatRepr(Z.chislo(rec.get(c), d))));
          else this.disputed.push([rec.get('_line'), cols.get(c) < header.length ? header[cols.get(c)] : c, rec.get(c)]);
        }
      }
      this.rows.push(rec);
    });
  }

  /** Таблица из готовых строк с полями отчёта (набор данных компании): шапка — сами поля. */
  static from_records(name, put, role, recs, fields, file = null) {
    const t = new Table(name, put, role, fields.slice(), [], new Map(fields.map((f, i) => [f, i])), 'набор');
    t.rows = recs.slice();
    t.file = file;
    return t;
  }

  has(canon) {
    return this.cols.has(canon);
  }

  ref(row) {
    return pct('%s:%d', [row.get('_file') || this.name, row.get('_line')]);
  }
}

/** Спорные числа выгрузок — вопрос человеку с файлом, строкой и столбцом; спорных нет — ''. */
function disputed_question(tables) {
  const out = [];
  for (const t of tables.values()) for (const [line, col, cell] of t.disputed || []) out.push([t.name, line, col, cell]);
  if (!out.length) return '';
  return pct('В выгрузках число не прочитать однозначно: %s%s. Запятой и точкой пишут и дробь, и разряды — например, '
    + '«1,100» — это одна целая одна десятая или тысяча сто? Скажите, как читать, или исправьте ячейку в '
    + 'файле. Пока не ясно, отчёт не считаю: без этой строки итоги были бы неверны.', [
    out.slice(0, 5).map((x) => pct('«%s», строка %d, столбец «%s» — «%s»', x)).join('; '),
    out.length > 5 ? pct(' и ещё %d', [out.length - 5]) : '']);
}

// type(e).__name__ ошибки чтения (один нечитаемый файл не роняет отчёт)
function imyaOshibki(e) {
  if (e instanceof Z.Otkaz) return 'Otkaz';
  if (e instanceof PyError) return e.pyType;
  if (C.oshibkaOs(e)) return C.imyaOshibki(e);
  return (e && e.name) || 'Error';
}

/** Все выгрузки папки → [Map {роль: таблица}, [не взятые файлы с причиной]]. */
function load_exports(folder) {
  const tables = new Map(), skipped = [];
  for (const fn of os_(() => fs.readdirSync(folder), folder).sort(cmpPy)) {
    const put = ospath.join(folder, fn);
    if (!ospath.isfile(put) || fn.startsWith('.')) continue;
    const low = str.lower(fn);
    let sep = null, sheets;
    try {
      if (low.endsWith('.csv') || low.endsWith('.txt')) {
        let rows, enc;
        [rows, enc, sep] = read_csv(put);
        sheets = new Map([[fn, [rows, enc]]]);
      } else if (low.endsWith('.xlsx')) {
        sheets = new Map([...read_xlsx(put)].map(([k, v]) => [pct('%s[%s]', [fn, k]), [v, 'xlsx']]));
      } else {
        skipped.push(M([['file', fn], ['why', 'не CSV и не XLSX']]));
        continue;
      }
    } catch (e) {
      // нечитаемый файл — причиной словами, отчёт идёт дальше
      if (e instanceof Z.Otkaz) skipped.push(M([['file', fn], ['why', pct('не читается: %s', [e.prichina])]]));
      else skipped.push(M([['file', fn], ['why', pct('не читается: %s', [imyaOshibki(e)])]]));
      continue;
    }
    for (const [name, [rows, enc]] of sheets) {
      if (!rows.length) {
        skipped.push(M([['file', name], ['why', 'пустой']]));
        continue;
      }
      const header = rows[0].map((h) => str.strip(strVse(h)));
      const [role, cols] = recognise(header);
      if (role === null) {
        skipped.push(M([['file', name], ['why', 'шапка не узнана: ' + header.join('; ')]]));
        continue;
      }
      if (E.NOT_FOR_REPORT.has(role)) {
        skipped.push(M([['file', name], ['why', E.NOT_FOR_REPORT.get(role)]]));
        continue;
      }
      if (tables.has(role)) {
        skipped.push(M([['file', name], ['why', pct('вторая выгрузка «%s»; взята %s', [E.ROLE_NAMES.get(role),
          tables.get(role).name])]]));
        continue;
      }
      tables.set(role, new Table(name, put, role, header, rows.slice(1), cols, enc, sep));
    }
  }
  return [tables, skipped];
}

Object.assign(E, { fold, read_csv, read_xlsx, A_ASSET, A_PART, resolve, recognise, Table, disputed_question,
  imyaOshibki, load_exports });
