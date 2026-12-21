'use strict';
// Чтение выгрузок CSV и XLSX на JS — перенос tablica.py (эталон — он, рядом): по общему разбору набора (razbor.cjs):
// cp1251 или UTF-8, разделитель «;», «,» или табуляция, десятичная запятая или точка, xlsx с защитой от «бомб».
const path = require('path');
const o = require(path.join(__dirname, 'obshchee.cjs'));

const { pyStr, re, str, ospath } = o._sovm;
const { D, g, pset, pct, vhod } = o;
const Z = o.Z;

// логическое имя → как столбец называют в выгрузках (после приведения)
const SINONIMY = {
  nomer: ['№', 'n', 'номер', 'номер строки', 'п/п'],
  vremya: ['время', 'дата время', 'дата и время', 'момент', 'время замера', 'дата'],
  partiya: ['партия', 'номер партии', 'партия материала', 'лот'],
  smena: ['смена', 'номер смены'],
  operator: ['оператор', 'исполнитель', 'станочник', 'рабочий'],
  stanok: ['станок', 'оборудование', 'рабочий центр', 'раб центр', 'инв номер', 'инвентарный номер'],
  posle_smeny: ['после смены инстр', 'после смены инструмента', 'деталь после смены инструмента',
    'деталей после смены инструмента', 'счетчик после смены инструмента'],
  rezultat: ['результат', 'годен', 'заключение', 'годность'],
  zakaz: ['заказ', 'заказ на производство', 'производственный заказ', 'номер заказа'],
  kolichestvo: ['количество', 'кол во', 'кол-во', 'выпуск', 'выпущено'],
  ed: ['ед', 'ед.', 'ед изм', 'единица', 'единица измерения'],
  nachalo: ['начало', 'начало выпуска', 'с'],
  konec: ['конец', 'окончание', 'конец выпуска', 'по'],
  detal: ['деталь', 'обозначение', 'номенклатура', 'изделие'],
  akt: ['акт', 'номер акта', 'акт о несоответствии'],
  harakteristika: ['характеристика', 'код дефекта', 'дефект', 'параметр'],
  operaciya: ['операция', 'оп'],
  postavshchik: ['поставщик', 'контрагент поставщик'],
  vosmd: ['8d', 'номер 8d', '8д'],
  vosmd_zakryt: ['8d закрыт', '8d закрыт дата', 'дата закрытия 8d', '8д закрыт'],
  detal_zakaza: ['деталь заказа', 'деталь по заказу'],
  data_zakaza: ['дата заказа', 'заказ от'],
  opisanie: ['описание', 'что сделано', 'работы', 'содержание'],
  vneseno: ['внесено', 'дата внесения', 'время внесения', 'записано'],
};

const RX_PROBELY = re.compile(String.raw`\s+`);

function norm(s) {
  s = str.lower(str.strip(s || '')).split('ё').join('е').split('_').join(' ');
  s = RX_PROBELY.sub(' ', s);
  return str.strip(str.rstrip(s, ':'));
}

class Tablica {
  constructor(put, zagolovki, stroki, list_ = null, znaki = null) {
    this.put = put;
    this.zagolovki = zagolovki;
    this.stroki = stroki;   // список словарей {заголовок: значение-строка}
    this.list = list_;
    this.znaki = znaki || new Map();   // заголовок → знак дроби столбца: ',', '.' или None
  }

  /** Число ячейки по знаку дроби её столбца. Пусто → None. Не прочитать однозначно → отказ с файлом, строкой, столбцом. */
  chislo(s, kolonka, nomer) {
    const v = str.strip(g(s, kolonka) || '');
    if (!v) return null;
    try {
      return Z.chislo(v, this.znaki.has(kolonka) ? this.znaki.get(kolonka) : null);
    } catch (e) {
      if (e instanceof Z.Otkaz) {
        throw vhod(pct('«%s», строка %d, столбец «%s»: %s. Ни эту строку, ни другое число вместо неё не беру — спроси '
          + 'человека, какое это число, и исправь ячейку в выгрузке по его словам (или пусть исправит он).', [
          this.put, nomer, kolonka, e.prichina]));
      }
      throw e;
    }
  }

  /** Заголовок столбца по логическому имени или None. */
  kolonka(logicheskoe) {
    const varianty = new Set((SINONIMY[logicheskoe] || [logicheskoe]).map(norm));
    for (const z of this.zagolovki) if (varianty.has(norm(z))) return z;
    return null;
  }

  kolonka_po_imeni(imya) {
    for (const z of this.zagolovki) if (norm(z) === norm(imya)) return z;
    return null;
  }
}

/** Текст документа (договор для сверки цитаты): кодировка — по общему разбору; не узнана — UTF-8 с заменой. */
function _dekodirovat(b) {
  try {
    return Z.dekodirovat(b)[0];
  } catch (e) {
    if (e instanceof Z.Otkaz) return new TextDecoder('utf-8', { ignoreBOM: true }).decode(b);
    throw e;
  }
}

const S = (c) => str.strip(pyStr(c));

/** Строки (первая непустая — шапка) → Tablica. */
function _tablica(put, ryady, list_ = null, gde = 'файле', razdelitel = null) {
  ryady = ryady.filter((r) => r.some((c) => S(c)));
  if (!ryady.length) throw vhod(pct('в %s «%s» нет строк.', [gde, put]));
  const shirina = Math.max(...ryady.map((r) => r.length));
  const zag = [];
  for (let i = 0; i < shirina; i++) zag.push(i < ryady[0].length ? S(ryady[0][i]) : '');
  const stroki = ryady.slice(1).map((r) => D(zag.map((z, i) => [z, i < r.length ? S(r[i]) : ''])));
  const znaki = Z.znaki_stolbcov(ryady.slice(1).map((r) => r.map(S)), razdelitel);
  const zn = new Map();
  zag.forEach((z, i) => zn.set(z, znaki.has(i) ? znaki.get(i) : null));
  return new Tablica(put, zag, stroki, list_, zn);
}

function _csv(put) {
  let t;
  try {
    t = Z.chitat_csv(put);
  } catch (e) {
    if (e instanceof Z.Otkaz) throw vhod(pct('«%s»: %s.', [put, e.prichina]));
    throw e;
  }
  return _tablica(put, t.stroki, null, 'файле', t.razdelitel);
}

function _xlsx(put, list_ = null) {
  let t;
  try {
    t = Z.chitat_xlsx(put, list_ || null);
  } catch (e) {
    if (e instanceof Z.Otkaz) throw vhod(pct('«%s»: %s.', [put, e.prichina]));
    throw e;
  }
  if (!t.stroki.some((r) => r.some((c) => S(c)))) throw vhod(pct('лист «%s» книги «%s» пуст.', [t.list, put]));
  return _tablica(put, t.stroki, t.list, 'книге');
}

function chitat(put, list_ = null) {
  if (!put || !ospath.isfile(put)) throw vhod(pct('файла выгрузки «%s» нет. Путь — от рабочей папки.', [put]));
  const nizh = str.lower(put);
  if (nizh.endsWith('.xlsx') || nizh.endsWith('.xlsm')) return _xlsx(put, list_);
  if (nizh.endsWith('.xls')) throw vhod(pct('«%s» — старый формат .xls: сохрани как .xlsx или выгрузи в CSV.', [put]));
  return _csv(put);
}

/** Время из ячейки: ISO, «дд.мм.гггг чч:мм», число дней Excel. Без пояса в ячейке — пояс источника (poyas). */
function vremya_yacheyki(s, poyas = null) {
  s = str.strip(s || '');
  if (!s) return null;
  try {
    return Z.vremya(s, poyas);
  } catch (e) {
    if (e instanceof Z.Otkaz) throw vhod(pct('%s. Ждал 2026-12-02T09:40:00+05:00 или 02.12.2026 09:40.', [e.prichina]));
    throw e;
  }
}

/** «+05:00», «UTC», «UTC+5», «МСК», «МСК+2» → timezone. Пусто или непонятно — None. */
const poyas_iz_stroki = (s) => Z.poyas(s === undefined ? null : s);

module.exports = { SINONIMY, norm, Tablica, _dekodirovat, _tablica, _csv, _xlsx, chitat, vremya_yacheyki, poyas_iz_stroki };
void pset;
