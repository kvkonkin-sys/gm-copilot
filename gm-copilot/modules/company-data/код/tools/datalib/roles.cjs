'use strict';
// Роли выгрузок на JS — перенос roles.py (эталон — он, рядом): что за файл — по шапке (обязательные и запрещённые
// колонки), а не по имени файла; словари единиц и часовых поясов. Таблицы — слово в слово из roles.py.
const o = require('./obshchee.cjs');

const { PyError, re, str, pyPercent } = o._sovm;
const { I, T, keys, pset, D, intPy } = o;

const E = module.exports;
o.M.roles = E;

// Поле → синонимы шапки (свёрнутые). Порядок важен: первый найденный синоним забирает колонку.
E.F = {
  code: ['код', 'код_номенклатуры', 'part_number', 'item_code'],
  article: ['артикул', 'article', 'sku'],
  name: ['наименование', 'description', 'name'],
  uom: ['ед_изм', 'единица_измерения', 'единица', 'ед', 'uom', 'unit'],
  cost: ['плановая_себестоимость', 'себестоимость', 'standard_cost'],
  number: ['номер', 'номер_документа', 'number'],
  date: ['дата', 'дата_документа', 'date'],
  part: ['номенклатура', 'код_номенклатуры', 'part', 'part_number', 'item', 'изделие'],
  qty: ['количество', 'кол_во', 'qty', 'quantity'],
  due: ['срок', 'срок_выполнения', 'due_date'],
  status: ['статус', 'состояние', 'status'],
  so: ['заказ_клиента', 'заказ_покупателя', 'sales_order'],
  customer: ['покупатель', 'заказчик', 'клиент', 'customer'],
  inn: ['инн', 'инн_покупателя', 'инн_контрагента', 'inn'],
  price: ['цена', 'price'],
  promised: ['срок_отгрузки', 'дата_отгрузки', 'promised_date'],
  wo: ['work_order', 'заказ_на_производство', 'номер_заказа', 'заказ', 'production_wo'],
  shift: ['shift', 'смена'],
  day: ['production_day', 'сутки', 'производственные_сутки', 'дата_смены'],
  good: ['good', 'годные', 'годных', 'qty_good', 'выпуск'],
  scrap: ['scrap', 'брак', 'qty_scrap'],
  lot: ['lot', 'партия', 'серия', 'lot_number'],
  asset: ['asset', 'инв_номер', 'инвентарный_номер', 'оборудование', 'asset_id'],
  start: ['start', 'начало', 'started_at'],
  end: ['end', 'окончание', 'конец', 'ended_at'],
  minutes: ['minutes', 'минуты', 'мин', 'минут'],
  reason: ['reason', 'причина', 'код_причины', 'reason_code'],
  comment: ['comment', 'комментарий'],
  area: ['участок', 'area', 'cell'],
  hours: ['плановых_часов', 'плановые_часы', 'planned_hours'],
  ticket: ['заявка', 'номер_заявки', 'maintenance_wo'],
  kind: ['вид', 'вид_ремонта'],
  opened: ['открыта', 'дата_открытия', 'opened_at'],
  closed: ['закрыта', 'дата_закрытия', 'closed_at'],
  done: ['что_сделано', 'выполненные_работы'],
  model: ['модель', 'model'],
  cp_name: ['наименование', 'контрагент', 'name'],
  kpp: ['кпп', 'kpp'],
  amount: ['сумма', 'amount'],
  purpose: ['назначение_платежа', 'назначение', 'purpose'],
  unit_from: ['единица', 'упаковка', 'ед_изм'],
  factor: ['коэффициент', 'factor'],
  base: ['базовая_единица', 'base_unit'],
  file: ['файл', 'file'],
  formed: ['сформирован', 'сформирована', 'дата_выгрузки', 'formed'],
  period_from: ['период_с', 'period_from'],
  period_to: ['период_по', 'period_to'],
};

// Роль: вкладка набора, вид (master — справочник, commitment — заказы, activity — режется окном, history — справочная
// история, manifest — опись выгрузок), поля, обязательные поля, запрещённые шапки, поле даты для окна и свежести,
// поля времени, которые проверяются на «будущее» (сроки и обещанные даты — не проверяются), что это словами.
const R = (kind, title, fields, required, forbidden, date, stamps) =>
  ({ kind, title, fields, required, forbidden, date, stamps });
E.ROLES = {
  parts: R('master', 'справочник номенклатуры', ['code', 'article', 'name', 'uom', 'cost'], ['code', 'name'],
    ['дата', 'количество', 'инн', 'коэффициент', 'номер'], null, []),
  production_work_orders: R('commitment', 'заказы на производство', ['number', 'date', 'part', 'qty', 'due', 'status', 'so'],
    ['number', 'date', 'part', 'qty'], ['покупатель', 'заказчик', 'клиент', 'инн', 'партия', 'lot', 'цена'], 'date', ['date']),
  sales_orders: R('commitment', 'заказы покупателей', ['number', 'date', 'customer', 'inn', 'part', 'qty', 'price', 'promised'],
    ['number', 'date', 'inn', 'part', 'qty'], ['партия', 'lot'], 'date', ['date']),
  production_output: R('activity', 'выпуск по сменам', ['wo', 'part', 'shift', 'day', 'good', 'scrap', 'uom', 'lot', 'asset'],
    ['wo', 'part', 'shift', 'day', 'good', 'uom'], [], 'day', ['day']),
  downtime_events: R('activity', 'простои', ['asset', 'start', 'end', 'minutes', 'reason', 'comment'], ['asset', 'start'],
    ['заявка', 'закрыта', 'открыта'], 'start', ['start', 'end']),
  plan: R('activity', 'план', ['date', 'part', 'qty', 'asset', 'area', 'hours'], ['date', 'part', 'qty'],
    ['номер', 'код', 'work_order', 'заказ'], 'date', []),
  maintenance_work_orders: R('history', 'заявки на ремонт', ['ticket', 'asset', 'kind', 'opened', 'closed', 'reason', 'done'],
    ['ticket', 'asset', 'opened'], [], 'opened', ['opened', 'closed']),
  assets: R('master', 'справочник оборудования', ['asset', 'name', 'area', 'model'], ['asset', 'name'],
    ['start', 'начало', 'дата', 'открыта', 'номенклатура', 'part'], null, []),
  ncrs: R('history', 'акты о несоответствии', ['number', 'date', 'wo', 'part', 'lot', 'customer', 'status'],
    ['number', 'date', 'wo', 'part'], [], 'date', ['date']),
  counterparties: R('master', 'справочник контрагентов', ['cp_name', 'inn', 'kpp'], ['cp_name', 'inn'],
    ['дата', 'сумма', 'номер', 'номенклатура'], null, []),
  bank_payments: R('history', 'выписка банка', ['date', 'amount', 'inn', 'purpose'], ['date', 'amount', 'inn'],
    ['номенклатура', 'количество'], 'date', ['date']),
  uom_conversions: R('master', 'коэффициенты единиц (упаковки)', ['part', 'unit_from', 'factor', 'base'],
    ['part', 'unit_from', 'factor'], ['дата'], null, []),
  manifest: R('manifest', 'опись выгрузок', ['file', 'formed', 'period_from', 'period_to'], ['file', 'formed'], [], null, []),
};

// Ключ какого типа в каком поле роли; master — роль-справочник, с которой сводится ключ.
E.REFS = {
  production_work_orders: [['part', 'part']],
  sales_orders: [['part', 'part'], ['inn', 'inn']],
  production_output: [['wo', 'wo'], ['part', 'part'], ['asset', 'asset'], ['lot', 'lot']],
  downtime_events: [['asset', 'asset']],
  plan: [['part', 'part'], ['asset', 'asset']],
  maintenance_work_orders: [['asset', 'asset']],
  ncrs: [['wo', 'wo'], ['part', 'part'], ['lot', 'lot']],
  bank_payments: [['inn', 'inn']],
  uom_conversions: [['part', 'part']],
};
E.KEY_TITLE = { part: 'номенклатура', wo: 'заказ на производство', so: 'заказ покупателя', lot: 'партия',
  asset: 'оборудование', inn: 'ИНН' };
E.TAB_ORDER = ['parts', 'production_work_orders', 'sales_orders', 'assets', 'counterparties', 'uom_conversions',
  'production_output', 'downtime_events', 'plan', 'maintenance_work_orders', 'ncrs', 'bank_payments'];
// Вкладки договора, которых модуль версии 0.1 не собирает: их отсутствие называется в отчёте.
E.NOT_BUILT = [['inventory', 'остатки по местам хранения'], ['purchase_orders', 'заказы поставщикам'],
  ['inspection_results', 'результаты контроля (замеры)'], ['lots', 'партии отдельной выгрузкой'],
  ['routings', 'техпроцесс'], ['operation_actuals', 'факт операций']];

/** Поле → номер колонки для роли; null, если обязательного нет или есть запрещённая шапка. */
function map_header(role, headers) {
  const spec = I(E.ROLES, role);
  if (headers.some((h) => spec.forbidden.includes(h))) return null;
  const used = new Set(), out = D([]);
  for (const field of spec.fields) {
    for (const syn of E.F[field]) {
      const i = headers.indexOf(syn);
      if (i >= 0) {
        if (!used.has(i)) {
          pset(out, field, i);
          used.add(i);
          break;
        }
      }
    }
  }
  if (!spec.required.every((r) => o.own(out, r))) return null;
  return out;
}

/** По первым строкам таблицы: [роль, номер строки шапки, поля] или [null, null, почему]. */
function detect(rows, norm) {
  let best = null;
  let tie = [];
  const rows10 = rows.slice(0, 10);
  for (let hi = 0; hi < rows10.length; hi++) {
    const headers = rows10[hi].map(norm);
    if (headers.filter((h) => T(h)).length < 2) continue;
    for (const role of keys(E.ROLES)) {
      const m = map_header(role, headers);
      if (m === null) continue;
      const score = [keys(m).length, -hi];
      const bol = best === null || score[0] > best[0][0] || (score[0] === best[0][0] && score[1] > best[0][1]);
      if (bol) {
        best = [score, role, hi, m];
        tie = [];
      } else if (score[0] === best[0][0] && score[1] === best[0][1] && role !== best[1]) tie.push(role);
    }
    if (best !== null) break;
  }
  if (best === null) return [null, null, 'шапка не похожа ни на одну известную выгрузку'];
  if (tie.length) {
    return [null, null, 'шапка подходит к двум видам выгрузок: ' + [best[1]].concat(tie).map((r) => E.ROLES[r].title).join(', ')];
  }
  return [best[1], best[2], best[3]];
}

// ---------------------------------------------------------------- единицы

E.UOM = {
  'шт': ['шт', 'штука', 'штук', 'штуки', '796', 'pcs', 'pc', 'ea', 'each'],
  'упак': ['упак', 'уп', 'упаковка', '778'],
  'кг': ['кг', 'килограмм', '166', 'kg'],
  'г': ['г', 'грамм', '163'],
  'т': ['т', 'тонна', '168'],
  'м': ['м', 'метр', '006', 'm'],
  'л': ['л', 'литр', '112'],
  'компл': ['компл', 'комплект', '839'],
};
E._UOM = new Map();
for (const k of keys(E.UOM)) for (const s of E.UOM[k]) E._UOM.set(s, k);

/** (s or '').strip() Python: не строка — AttributeError. */
function _tekst(s) {
  if (!T(s)) return '';
  if (typeof s !== 'string') throw new PyError('AttributeError', "'" + o.tipPy(s) + "' object has no attribute 'strip'");
  return s;
}

/** Единица выгрузки → наше написание (словарь синонимов и коды ОКЕИ; не пересчёт). Неизвестная — как есть. */
function norm_uom(s) {
  const t = str.rstrip(str.lower(str.strip(_tekst(s))).split('ё').join('е'), '.');
  if (!t) return null;
  return E._UOM.has(t) ? E._UOM.get(t) : t;
}

// ---------------------------------------------------------------- часовые пояса

// В России нет перехода на летнее время с 2014 года: пояс — постоянное смещение. Стандартная библиотека Windows не
// знает базу поясов, поэтому — своя таблица российских поясов и запись «UTC+5», «+05:00», «МСК+2».
E.ZONES = {
  'utc': 0, 'gmt': 0, 'europe/kaliningrad': 120, 'europe/moscow': 180, 'europe/samara': 240,
  'europe/volgograd': 180, 'europe/saratov': 240, 'europe/ulyanovsk': 240, 'europe/astrakhan': 240,
  'asia/yekaterinburg': 300, 'asia/omsk': 360, 'asia/novosibirsk': 420, 'asia/barnaul': 420,
  'asia/tomsk': 420, 'asia/novokuznetsk': 420, 'asia/krasnoyarsk': 420, 'asia/irkutsk': 480, 'asia/chita': 540,
  'asia/yakutsk': 540, 'asia/vladivostok': 600, 'asia/sakhalin': 660, 'asia/magadan': 660,
  'asia/srednekolymsk': 660, 'asia/kamchatka': 720, 'asia/anadyr': 720,
};
const RX_MSK = re.compile(String.raw`^(?:мск|msk)\s*(?:([+-])\s*(\d{1,2}))?$`);
const RX_UTC = re.compile(String.raw`^(?:utc|gmt)?\s*([+-])(\d{1,2})(?::?(\d{2}))?$`);

/** Запись пояса → смещение в минутах или null (не понято). */
function parse_zone(s) {
  const t = str.lower(str.strip(_tekst(s))).split('ё').join('е');
  if (o.own(E.ZONES, t)) return E.ZONES[t];
  let m = RX_MSK.match(t);
  if (m) return 180 + (m.group(1) ? intPy(m.group(2)) * 60 * (m.group(1) === '+' ? 1 : -1) : 0);
  m = RX_UTC.match(t);
  if (m) {
    const v = intPy(m.group(2)) * 60 + intPy(m.group(3) || '0');
    return m.group(1) === '+' ? v : -v;
  }
  return null;
}

function zone_label(offset_min) {
  if (offset_min === null || offset_min === undefined) return 'не задан';
  const n = o.N(offset_min);
  const sign = n >= 0 ? '+' : '-';
  const a = Math.abs(n);
  return pyPercent('UTC%s%d%s', [sign, Math.floor(a / 60), a % 60 ? pyPercent(':%02d', [a % 60]) : '']);
}

E.SYSTEMS = ['1c_export', 'odata_1c', 'mes_export', 'cmms_export', 'historian_export', 'qms_export',
  'planning_export', 'bank_export', 'manual'];

const RX_MES = re.compile('^[a-z0-9_]*$');

/** Система по виду файла — догадка, помечается «выведено из файла» до слов человека. */
function guess_system(role, table, headers) {
  if (role === 'bank_payments') return 'bank_export';
  if (table.kind === 'xlsx') return role === 'plan' ? 'planning_export' : 'manual';
  if (table.encoding === 'cp1251' || table.delimiter === ';') return '1c_export';
  if (headers.filter((h) => T(h)).every((h) => RX_MES.match(h))) return 'mes_export';
  return 'manual';
}

Object.assign(E, { map_header, detect, _tekst, norm_uom, parse_zone, zone_label, guess_system });
