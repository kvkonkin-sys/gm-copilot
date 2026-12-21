'use strict';
// Проверка документа для заказчика перед отправкой на JS — перенос naruzhu.py (эталон — он, рядом): читается только
// текст между «=== … — МОЖНО ОТПРАВЛЯТЬ ===» и «=== КОНЕЦ ===»; отказ — деньги, чужие заказчики, люди по именам,
// поставщик, посторонние акты, круг без «не менее», пакет 8D без повтора.
const path = require('path');
const o = require(path.join(__dirname, 'obshchee.cjs'));

const { PyError, pyStr, re, str } = o._sovm;
const { g, pct } = o;

const NACHALO = re.compile(String.raw`^===\s*(.+?)\s*—\s*МОЖНО ОТПРАВЛЯТЬ\s*===\s*$`);
const KONEC = re.compile(String.raw`^===\s*КОНЕЦ\s*===\s*$`);
const DENGI = re.compile(String.raw`₽|\bруб(?:\.|л\w*)?(?![а-яё])|себестоимост\w*|стоимост\w*|марж\w*|наценк\w*|нормо-?час\w*|`
  + String.raw`ставк\w* (?:труда|часа|накладн\w*)|калькуляц\w*|прибыл\w*|закупочн\w* цен\w*|накладн\w* расход\w*`, re.I);

/** [[заголовок, текст блока, номер первой строки]]; незакрытый блок — ValueError. */
function bloki(tekst) {
  const out = [];
  let tek = null, zag = null, nach = 0;
  const stroki = tekst.split('\r\n').join('\n').split('\n');
  for (let i = 0; i < stroki.length; i++) {
    const n = i + 1, s = stroki[i];
    const m = NACHALO.match(str.strip(s));
    if (m && tek === null) {
      tek = []; zag = m.group(1); nach = n + 1;
      continue;
    }
    if (KONEC.match(str.strip(s)) && tek !== null) {
      out.push([zag, tek.join('\n'), nach]);
      tek = null;
      continue;
    }
    if (tek !== null) tek.push(s);
  }
  if (tek !== null) throw new PyError('ValueError', pct('блок «%s» не закрыт строкой «=== КОНЕЦ ===»', [zag]));
  return out;
}

function _nayti(slovo, tekst) {
  if (!slovo || str.strip(slovo).length < 3) return false;
  return re.search(String.raw`(?<![\w])` + re.escape(str.strip(slovo)) + String.raw`(?![\w])`, tekst, re.I) !== null;
}

const MESTO_PERED = re.compile(String.raw`^(?:участ\w*|цех\w*|лини\w*|отдел\w*|бригад\w*|служб\w*|склад\w*|площадк\w*|корпус\w*|`
  + String.raw`завод\w*|предприяти\w*|станк\w*|кладов\w*|лаборатори\w*|сектор\w*|групп\w*|смен\w*|`
  + String.raw`ООО|АО|ПАО|ЗАО|ИП)$`, re.I);
const DOLZHNOST = re.compile(String.raw`^(?:начальник\w*|мастер\w*|технолог\w*|инженер\w*|контрол[её]р\w*|оператор\w*|наладчик\w*|`
  + String.raw`директор\w*|главн\w*|заместител\w*|представител\w*|специалист\w*|руководител\w*|`
  + String.raw`кладовщик\w*|слесар\w*|токар\w*|фрезеровщик\w*|экономист\w*|бригадир\w*|ведущ\w*|`
  + String.raw`старш\w*|член\w*|участник\w*|сотрудник\w*)$`, re.I);
const RX_SLOVA = re.compile(String.raw`[\wЁё]+`);
const RX_FAMILIYA = re.compile(String.raw`[А-ЯЁA-Z][а-яёa-z]{2,}`);

/** Из «Иванова, начальник ОТК» — «Иванова»: первое слово с большой буквы от трёх букв, не должность и не место. */
function familii(imena) {
  const out = [];
  for (const s of imena) {
    const slova = RX_SLOVA.findall(s || '');
    for (let i = 0; i < slova.length; i++) {
      const slovo = slova[i];
      if (!RX_FAMILIYA.fullmatch(slovo) || DOLZHNOST.match(slovo)) continue;
      if (i && MESTO_PERED.match(slova[i - 1])) continue;
      if (i + 1 < slova.length && str.isdigit(slova[i + 1])) continue;
      out.push(slovo);
      break;
    }
  }
  return out;
}

const RX_POVTOR = re.compile('повтор', re.I);

/** kontekst: zakazchiki, lyudi, postavshchiki, chuzhie_akty, qty_min, povtor. → [блоки, находки]. */
function proverit(tekst, kontekst) {
  let bl;
  try {
    bl = bloki(tekst);
  } catch (e) {
    if (e instanceof PyError && e.pyType === 'ValueError') return [[], [e.message]];
    throw e;
  }
  if (!bl.length) return [[], ['нет блока «=== … — МОЖНО ОТПРАВЛЯТЬ ===» … «=== КОНЕЦ ===»: наружу уходит только он']];
  const nahodki = [];
  const sp = (k) => g(kontekst, k, []);
  for (const [zag, b, nach] of bl) {
    const adresat = sp('zakazchiki').filter((z) => _nayti(z, zag));
    b.split('\n').forEach((s, i) => {
      const m = DENGI.search(s);
      if (m) nahodki.push(pct('строка %d: деньги или внутренняя калькуляция («%s»)', [nach + i, m.group(0)]));
    });
    for (const z of sp('zakazchiki')) {
      if (!adresat.includes(z) && _nayti(z, b)) {
        nahodki.push(pct('другой заказчик в документе для «%s»: «%s»', [adresat.join(', ') || zag, z]));
      }
    }
    for (const c of sp('lyudi')) {
      if (_nayti(c, b)) nahodki.push(pct('человек по имени: «%s» — наружу уходят должности, не имена', [c]));
    }
    for (const p of sp('postavshchiki')) {
      if (_nayti(p, b)) nahodki.push(pct('поставщик назван: «%s» — его имя наружу решает владелец качества, по умолчанию нет', [p]));
    }
    for (const a of sp('chuzhie_akty')) {
      if (_nayti(a, b)) nahodki.push(pct('посторонний акт: «%s» — он не про это несоответствие', [a]));
    }
    const q = g(kontekst, 'qty_min');
    if (q !== null) {
      for (const m of re.finditer(String.raw`(?<![\d,.])` + re.escape(pyStr(q)) + String.raw`(?![\d,.])`, b)) {
        const pered = str.lower(b.slice(Math.max(0, m.start() - 12), m.start()));
        if (!pered.includes('не менее') && !pered.includes('не меньше')) {
          nahodki.push(pct('число под подозрением %s без «не менее»: круг — нижняя граница', [q]));
          break;
        }
      }
    }
    if (g(kontekst, 'povtor') && zag.includes('8D') && !RX_POVTOR.search(b)) {
      nahodki.push('в пакете 8D нет повтора: несоответствие было раньше, прежняя мера не удержалась — убрать это нельзя');
    }
  }
  return [bl, nahodki];
}

module.exports = { NACHALO, KONEC, DENGI, bloki, _nayti, MESTO_PERED, DOLZHNOST, familii, proverit };
