'use strict';
// Учебное предприятие ООО «Учебмаш» на JS — перенос собрать-кейс.py (эталон — он, рядом): те же выгрузки байт в байт.
//
//     node собрать-кейс.cjs <папка>
//
// Генератор Python — random.Random(11): здесь тот же вихрь Мерсенна MT19937 с посевом Python (init_by_array по 32-битным
// частям числа), random() из двух 32-битных чисел и gauss() Python (Бокс — Мюллер с запасным вторым числом). Числа
// округляются до 4 знаков, как round() Python. CSV — в cp1251 с концом строки \r\n, как у эталона.
const fs = require('fs');
const path = require('path');

function najtiSovm() {
  let d = __dirname;
  for (;;) {
    for (const k of [['sovm'], ['backlog', 'tools', 'sovm'], ['js', 'sovm'], ['tools', 'sovm']]) {
      const p = path.join(d, ...k, 'sovm.cjs');
      if (fs.existsSync(p)) return p;
    }
    const v = path.dirname(d);
    if (v === d) throw new Error('собрать-кейс.cjs: не найден модуль совместимости sovm (sovm/sovm.cjs)');
    d = v;
  }
}
const { pyRound, pyFormat, pyPercent, pyPrint, dt } = require(najtiSovm());

const DOC = "Учебное предприятие ООО «Учебмаш» (вымышленное): выгрузки для цепочки «акт → 8D».\n" +
  "\n" +
  "    python собрать-кейс.py <папка>\n" +
  "\n" +
  "Пишет в папку выгрузки так, как их отдаёт 1С и журнал ОТК: CSV в cp1251, разделитель «;», десятичная запятая.\n" +
  "- выгрузка-ОТК.csv — 60 замеров диаметра 20H7 на ТК-1: точки 1–40 (партия П-2290) — база карты, среднее 20,0100, σ 0,0020;\n" +
  "  с точки 41 (партия П-2291, 20 точек, треть выпуска) заложен сдвиг +0,0100 мм. Должны сработать правила 1 и 2\n" +
  "  Нельсона; отказы (больше 20,021) — только в П-2291; смены и операторы перемешаны равномерно, скоплений по ним нет;\n" +
  "- выпуск.csv — партия П-2291 по двум заказам: 300 + 180 = 480 шт;\n" +
  "- прошлые-акты.csv — прежний акт той же характеристики с 8D, закрытым 2026-02-10 (→ повтор после 8D), акт по той же\n" +
  "  детали о другом и один ненадёжный (деталь акта не совпадает с деталью заказа);\n" +
  "- ремонты.csv — замена резцедержателя ТК-1 накануне сдвига, внесена наутро;\n" +
  "- договор-ПГ.md — пункт договора с окном уведомления 48 часов.\n" +
  "Генератор детерминированный (зерно 11): одинаковый вход — одинаковые файлы. Реальных данных нет.\n" +
  "";

const ZERNO = 11;
const POYAS = new dt.PyTimezone(new dt.PyTimedelta({ hours: 5 }));

/** random.Random Python: MT19937, посев целым числом, random() и gauss(). */
class Sluchay {
  constructor(zerno) {
    this.mt = new Uint32Array(624);
    this.i = 625;
    this.gauss_next = null;
    let a = BigInt(Math.abs(zerno));
    const klyuch = [];
    do { klyuch.push(Number(a & 0xffffffffn)); a >>= 32n; } while (a > 0n);
    this._init_by_array(klyuch);
  }
  _init(s) {
    const mt = this.mt;
    mt[0] = s >>> 0;
    for (let i = 1; i < 624; i++) mt[i] = (Math.imul(1812433253, mt[i - 1] ^ (mt[i - 1] >>> 30)) + i) >>> 0;
    this.i = 624;
  }
  _init_by_array(klyuch) {
    this._init(19650218);
    const mt = this.mt, n = 624;
    let i = 1, j = 0;
    for (let k = Math.max(n, klyuch.length); k; k--) {
      mt[i] = ((mt[i] ^ Math.imul(mt[i - 1] ^ (mt[i - 1] >>> 30), 1664525)) + klyuch[j] + j) >>> 0;
      i++; j++;
      if (i >= n) { mt[0] = mt[n - 1]; i = 1; }
      if (j >= klyuch.length) j = 0;
    }
    for (let k = n - 1; k; k--) {
      mt[i] = ((mt[i] ^ Math.imul(mt[i - 1] ^ (mt[i - 1] >>> 30), 1566083941)) - i) >>> 0;
      i++;
      if (i >= n) { mt[0] = mt[n - 1]; i = 1; }
    }
    mt[0] = 0x80000000;
  }
  _int32() {
    const mt = this.mt;
    if (this.i >= 624) {
      for (let k = 0; k < 624; k++) {
        const y = (mt[k] & 0x80000000) | (mt[(k + 1) % 624] & 0x7fffffff);
        mt[k] = mt[(k + 397) % 624] ^ (y >>> 1) ^ (y & 1 ? 0x9908b0df : 0);
      }
      this.i = 0;
    }
    let y = mt[this.i++];
    y ^= y >>> 11;
    y ^= (y << 7) & 0x9d2c5680;
    y ^= (y << 15) & 0xefc60000;
    y ^= y >>> 18;
    return y >>> 0;
  }
  random() {
    const a = this._int32() >>> 5, b = this._int32() >>> 6;
    return (a * 67108864.0 + b) * (1.0 / 9007199254740992.0);
  }
  gauss(mu = 0.0, sigma = 1.0) {
    let z = this.gauss_next;
    this.gauss_next = null;
    if (z === null) {
      const x2pi = this.random() * (2 * Math.PI);
      const g2rad = Math.sqrt(-2.0 * Math.log(1.0 - this.random()));
      z = Math.cos(x2pi) * g2rad;
      this.gauss_next = Math.sin(x2pi) * g2rad;
    }
    return mu + z * sigma;
  }
}

const _ch = (x, z = 4) => pyFormat(x, '.' + z + 'f').split('.').join(',');

function zamery() {
  const r = new Sluchay(ZERNO);
  const out = [];
  let t = new dt.PyDateTime(2026, 11, 20, 8, 14, 0, 0, POYAS);
  for (let i = 0; i < 40; i++) {
    out.push({ 'партия': 'П-2290', 'время': t, x: r.gauss(20.0100, 0.0020) });
    t = t.add(new dt.PyTimedelta({ hours: 7, minutes: 13 }));
  }
  t = new dt.PyDateTime(2026, 12, 2, 9, 40, 0, 0, POYAS);
  for (let i = 0; i < 20; i++) {
    out.push({ 'партия': 'П-2291', 'время': t, x: r.gauss(20.0200, 0.0020) });
    t = t.add(new dt.PyTimedelta({ hours: 2, minutes: 41 }));
  }
  out.forEach((z, i) => {
    z['№'] = i + 1;
    z['смена'] = String(Math.floor(i / 4) % 3 + 1);
    z['оператор'] = pyPercent('О-%d', [i % 4 + 1]);
    z['станок'] = 'ТК-1';
    z['после_смены_инстр'] = i < 40 ? String(i % 20 + 1) : String(i - 39);
    z.x = pyRound(z.x, 4);
  });
  return out;
}

const otkazov = (stroki, verh = 20.021) => stroki.filter((z) => z.x > verh).length;

// cp1251 для знаков выгрузок: ASCII, кириллица, «№»; другой знак — ошибка, как UnicodeEncodeError у Python
function cp1251(t) {
  const out = [];
  for (const ch of t) {
    const c = ch.codePointAt(0);
    if (c < 0x80) out.push(c);
    else if (c >= 0x410 && c <= 0x44f) out.push(c - 0x410 + 0xc0);
    else if (c === 0x401) out.push(0xa8);
    else if (c === 0x451) out.push(0xb8);
    else if (c === 0x2116) out.push(0xb9);
    else throw new Error("'charmap' codec can't encode character " + JSON.stringify(ch));
  }
  return Buffer.from(out);
}

function zapisat(put, stroki) {
  fs.writeFileSync(put, cp1251((stroki.map((s) => s.join(';')).join('\n') + '\n').split('\n').join('\r\n')));
}

function sobrat(kuda) {
  fs.mkdirSync(kuda, { recursive: true });
  const z = zamery();
  zapisat(path.join(kuda, 'выгрузка-ОТК.csv'),
    [['№', 'время', 'партия', 'смена', 'оператор', 'станок', 'после_смены_инстр', 'Диаметр 20H7, мм']].concat(
      z.map((s) => [String(s['№']), s['время'].isoformat('T', 'minutes'), s['партия'], s['смена'], s['оператор'],
        s['станок'], s['после_смены_инстр'], _ch(s.x)])));
  zapisat(path.join(kuda, 'выпуск.csv'), [
    ['заказ', 'партия', 'станок', 'начало', 'конец', 'количество', 'ед'],
    ['ЗП-0490', 'П-2290', 'ТК-1', '20.11.2026 07:00', '01.12.2026 15:00', '400', 'шт'],
    ['ЗП-0501', 'П-2291', 'ТК-1', '02.12.2026 07:00', '03.12.2026 19:00', '300', 'шт'],
    ['ЗП-0502', 'П-2291', 'ТК-1', '04.12.2026 07:00', '04.12.2026 23:00', '180', 'шт'],
    ['ЗП-0480', 'П-2288', 'СВ-2', '01.09.2026 07:00', '05.09.2026 19:00', '300', 'шт']]);
  zapisat(path.join(kuda, 'прошлые-акты.csv'), [
    ['акт', 'дата', 'деталь', 'характеристика', 'операция', 'станок', 'поставщик', 'партия', '8D', '8D закрыт',
      'деталь заказа', 'дата заказа'],
    ['АН-2025-112', '14.11.2025', 'ПГ.302.118', 'Диаметр 20H7', '010 Токарная', 'ТК-1', '', 'П-1985', '8D-2025-112',
      '10.02.2026', 'ПГ.302.118', '01.11.2025'],
    ['АН-2026-007', '20.01.2026', 'ПГ.410.020', 'Ra 1,6', '020 Сверлильная', 'СВ-2', '', 'П-2011', '', '',
      'ПГ.410.020', '10.01.2026'],
    ['АН-2026-019', '03.03.2026', 'ПГ.302.118', 'маркировка', '030 Оксидирование', '', 'Поставщик-В', 'П-2050',
      '8D-2026-019', '15.04.2026', 'ПГ.302.118', '20.02.2026'],
    ['АН-2026-030', '12.05.2026', 'ПГ.302.118', 'Диаметр 20H7', '010 Токарная', 'ТК-1', '', 'П-2101', '', '',
      'ПГ.302.119', '01.05.2026']]);
  zapisat(path.join(kuda, 'ремонты.csv'), [
    ['станок', 'время', 'описание', 'внесено'],
    ['ТК-1', '15.11.2026 10:00', 'Смазка направляющих', '15.11.2026 12:00'],
    ['ТК-1', '01.12.2026 16:30', 'Замена резцедержателя', '02.12.2026 08:05'],
    ['СВ-2', '01.12.2026 11:00', 'Ремонт патрона', '01.12.2026 15:20']]);
  fs.writeFileSync(path.join(kuda, 'договор-ПГ.md'), '# Договор поставки № 14/2026 (выдержка)\n\nООО «Учебмаш» (Поставщик) и '
    + 'ООО «Пример-Гидравлика» (Покупатель).\n\n7. Качество\n\n7.3. Поставщик уведомляет Покупателя о выявленном несоответствии '
    + 'поставленной продукции в течение 48 (сорока восьми) часов с момента его обнаружения.\n\n7.4. '
    + 'Покупатель вправе предъявить рекламацию в порядке, установленном разделом 8.\n');
  return { otkazov: otkazov(z.slice(40)), otkazov_v_baze: otkazov(z.slice(0, 40)), tochek: z.length };
}

module.exports = { DOC, ZERNO, Sluchay, zamery, otkazov, sobrat };

if (require.main === module) {
  const argv = process.argv.slice(2);
  if (argv.length < 1) {
    pyPrint(DOC);
    process.exitCode = 11;
  } else {
    const itog = sobrat(argv[0]);
    pyPrint(pyPercent('Кейс собран в %s: точек %d, отказов в П-2291 %d, в базе %d.', [argv[0], itog.tochek, itog.otkazov,
      itog.otkazov_v_baze]));
  }
}
