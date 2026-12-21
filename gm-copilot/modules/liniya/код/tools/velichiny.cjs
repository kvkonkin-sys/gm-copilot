'use strict';
// Величины «Линии» на JS — перенос velichiny.py (эталон — он, рядом): число вместе со знаком и единицей — на всех
// языках линии. Node 18+, CommonJS, без пакетов. Правила и примеры — в шапке velichiny.py.
//
// Регулярные выражения — шаблоны Python, их переводит sovm.re (\w, \d — по Юникоду, как у Python). Позиции (начало,
// конец) — в единицах UTF-16 строки JS: у Python — кодовые точки. Срезы по ним внутри JS сходятся сами.
const fs = require('fs');
const path = require('path');

// sovm: в исходниках — co-cpo/backlog/js/sovm/, в пакете — backlog/tools/sovm/ (кладёт сборка) или рядом (sovm/).
function najtiSovm() {
  let d = __dirname;
  for (;;) {
    for (const k of [['sovm'], ['backlog', 'tools', 'sovm'], ['js', 'sovm'], ['tools', 'sovm']]) {
      const p = path.join(d, ...k, 'sovm.cjs');
      if (fs.existsSync(p)) return p;
    }
    const v = path.dirname(d);
    if (v === d) throw new Error('velichiny.cjs: не найден модуль совместимости sovm (sovm/sovm.cjs)');
    d = v;
  }
}
const sovm = require(najtiSovm());
const { re } = sovm;

// Канон единицы → написания на языках линии (ru, zh, uz, tg, ky, en, kk).
// «$» в конце — только слитно с числом («80C», «380V»): отдельно стоящие C, V, A, g, s, t — буквы, а не единицы.
// «*» в конце — основа слова с любым окончанием: «15 минутах», «15 мүнөттөн», «200 litrli».
const EDINICY = [
  ['об/мин', ['об/мин', 'об./мин', 'об/хв', 'rpm', 'RPM', 'r/min', 'rev/min', '转/分钟', '转/分', 'ayl/min',
    'aylanish/min', 'айл/мүн', 'айл/мин', 'гардиш/дақиқа', 'гардиш/дақ', 'айн/мин']],
  ['МПа', ['МПа', 'MPa', 'Mpa', 'mpa', 'MPA', '兆帕']],
  ['кПа', ['кПа', 'kPa', 'KPa', 'kpa', '千帕']],
  ['Па', ['Па', 'Pa', '帕']],
  ['бар', ['бар', 'bar', 'Bar', '巴']],
  ['°C', ['°C', '°С', 'ºC', '° C', '° С', '℃', 'градус*', 'daraja*', 'дараҷа*', '度', 'C$', 'С$']],
  ['°F', ['°F', '℉', 'F$']],
  ['кВт', ['кВт', 'kW', 'KW', 'kw', '千瓦']],
  ['Вт', ['Вт', 'W', '瓦']],
  ['В', ['В', 'V', '伏', 'вольт*', 'volt*']],
  ['Гц', ['Гц', 'Hz', 'HZ', 'hz', '赫兹', '赫', 'герц*']],
  ['А', ['A$', 'А$', '安']],
  ['мкм', ['мкм', 'µm', 'μm', '微米']],
  ['мм', ['мм', 'mm', '毫米']],
  ['см', ['см', 'cm', '厘米']],
  ['м', ['м', 'm', '米', 'метр*', 'metr*']],
  ['мл', ['мл', 'ml', 'mL', '毫升']],
  ['л', ['л', 'L', 'l', 'lt', '升', 'литр*', 'litr*', 'litre*', 'liter*']],
  ['кг', ['кг', 'kg', 'KG', 'Kg', '公斤', '千克', 'килограмм*', 'kilogramm*']],
  ['г', ['г', 'g$', 'гр', 'gr', '克', 'грамм*', 'gramm*']],
  ['т', ['т', 't$', '吨', 'тонн*', 'tonna*']],
  ['мин', ['мин', 'мин.', 'минут*', 'min', 'min.', 'minut*', '分钟', 'daqiqa*', 'дақиқа*', 'дақ', 'мүнөт*',
    'минӯт*']],
  ['с', ['с', 'сек', 'сек.', 'секунд*', 's$', 'sec', 'sek', 'soniya*', 'сония*', '秒']],
  ['ч', ['ч', 'ч.', 'час', 'часа', 'часов', 'h', 'hr', 'hour*', '小时', 'soat*', 'соат*', 'саат*']],
  ['год', ['год', 'года', 'лет', 'yil*', 'сол', 'солу', 'жыл*', '年']],
  ['%', ['%', '％', 'процент*', 'foiz*', 'фоиз*', 'пайыз*']],
];

const _CJK = '\u3000-\u9fff\uff00-\uffef';
// После единицы — не буква: «2 лопасти» — не литры, «3 людей» — не литры, «5 лет» — не литры
const _GRANICA = "(?![^\\W\\d_" + _CJK + "])(?!['’ʻ][^\\W\\d_])";
const _PROBEL = '[ \\t\u00a0\u202f]?';

function _sobrat() {
  const out = [];
  for (const [kanon, napisaniya] of EDINICY) {
    for (let n of napisaniya) {
      const slitno = n.endsWith('$'), osnova = n.endsWith('*');
      n = n.replace(/[$*]+$/, '');
      let p = (slitno ? '' : _PROBEL) + re.escape(n) + (osnova ? '[^\\W\\d_]*' : '');
      if (!re.search('[' + _CJK + '%℃℉]$', n)) p += _GRANICA;
      out.push([re.compile(p), kanon]);
    }
  }
  return out;
}

const _ED = _sobrat();
// Число: знак — только перед цифрой и не после буквы или цифры; «0-3000» и «0–3000» — диапазон, «RHJ-200» — модель.
// Минус — «−» или «-»; тире «–» и «—» минусом не бывают. Разряды через пробел: «4 500», «1 000 000».
const RX_CHISLO = re.compile(
  '(?<![0-9A-Za-zА-Яа-яЁё.,−])(?:(?<=\\d-)|(?<!-))(?P<zn>[−\\-](?=\\d))?'
  + '(?P<ch>\\d{1,3}(?:[ \u00a0\u202f]\\d{3})+(?![0-9])|\\d+(?:[.,]\\d+)?)(?![0-9]|[.,]\\d)');
const RX_DIAPAZON = re.compile('^\\s*(?:[–—\\-~…至到]|до|to|dan|аз|то)\\s*$', re.I);

/** Самое длинное написание единицы в начале хвоста → [длина, канон] или null. */
function edinica(hvost) {
  let luchshee = null;
  for (const [rx, kanon] of _ED) {
    const m = rx.match(hvost);
    if (m && (luchshee === null || m.end() > luchshee[0])) luchshee = [m.end(), kanon];
  }
  return luchshee;
}

function _norm(ch) {
  ch = re.sub('[ \u00a0\u202f]', '', ch).split(',').join('.');
  const i = ch.indexOf('.');
  const cel = i < 0 ? ch : ch.slice(0, i);
  const drob = (i < 0 ? '' : ch.slice(i + 1)).replace(/0+$/, '');
  return (cel.replace(/^0+/, '') || '0') + (drob ? '.' + drob : '');
}

/** [[начало, конец, знак, число, единица]] — единица каноном из EDINICY или ''. */
function najti(tekst) {
  const out = [];
  for (const m of RX_CHISLO.finditer(tekst)) {
    const hvost = tekst.slice(m.end());
    const e = edinica(hvost);
    if (!e && /^[A-Za-z]/.test(hvost)) continue;  // «3x», «5S» — не величина
    out.push([m.start(), m.end() + (e ? e[0] : 0), m.group('zn') ? '-' : '', _norm(m.group('ch')), e ? e[1] : '']);
  }
  // диапазон «0–3000 об/мин», «от 200 до 5000 л»: единица правого конца — и левому
  for (let i = out.length - 2; i >= 0; i--) {
    if (!out[i][4] && out[i + 1][4] && RX_DIAPAZON.match(tekst.slice(out[i][1], out[i + 1][0]))) out[i][4] = out[i + 1][4];
  }
  return out;
}

/** [[знак, число, единица]] текста по порядку. */
function velichiny(tekst) {
  return najti(tekst).map(([, , z, c, e]) => [z, c, e]);
}

function pokaz(v) {
  const [z, c, e] = v;
  return (z ? '−' : '') + c.split('.').join(',') + (e ? ' ' + e : '');
}

module.exports = { EDINICY, _CJK, _GRANICA, _PROBEL, _sobrat, _ED, RX_CHISLO, RX_DIAPAZON, edinica, _norm, najti,
  velichiny, pokaz };
