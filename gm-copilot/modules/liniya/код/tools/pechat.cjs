'use strict';
// Печать «Линии» на JS — перенос pechat.py (эталон — он, рядом): проверенные карточки → инструкция HTML (все языки и
// по странице на язык) и PDF через браузер. Node 18+, CommonJS, без пакетов. Что и как рисуется — в шапке pechat.py.
//
// Как JS держит поведение Python: шаблоны регулярных выражений — Python-шаблоны через sovm.re; формат чисел «%.2f» —
// sovm.pyPercent; «%g» — fmtG ниже (в sovm его нет); длины и срезы подписей — по кодовым точкам, как len() и [:] у
// Python; PDF — oformlenie.cjs (копия gm-copilot/dizayn, байт в байт).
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
    if (v === d) throw new Error('pechat.cjs: не найден модуль совместимости sovm (sovm/sovm.cjs)');
    d = v;
  }
}
const sovm = require(najtiSovm());
const { re, str: S, dt, ospath, json, pyPercent } = sovm;
const OF = require(path.join(__dirname, 'oformlenie.cjs'));
const velichiny = require(path.join(__dirname, 'velichiny.cjs'));

const E = module.exports;

// ---------- как у Python: '%g', html.escape, кодовые точки ----------

/** '%g' % x (точность 6): точное десятичное значение float, округление к чётному, как у Python. */
function fmtG(x, p = 6) {
  x = Number(x);
  if (Number.isNaN(x)) return 'nan';
  if (!Number.isFinite(x)) return x < 0 ? '-inf' : 'inf';
  if (p === 0) p = 1;
  const minus = x < 0 || Object.is(x, -0) ? '-' : '';
  if (x === 0) return minus + '0';
  const dv = new DataView(new ArrayBuffer(8));
  dv.setFloat64(0, Math.abs(x));
  const hi = dv.getUint32(0), lo = dv.getUint32(4);
  const ex = (hi >>> 20) & 0x7ff;
  let mant = (BigInt(hi & 0xfffff) << 32n) | BigInt(lo);
  let e;
  if (ex === 0) e = -1074; else { mant |= 1n << 52n; e = ex - 1075; }
  let s, exp10;
  if (e >= 0) { s = (mant << BigInt(e)).toString(); exp10 = s.length - 1; }
  else { s = (mant * 5n ** BigInt(-e)).toString(); exp10 = s.length - 1 + e; }
  let golova = s.length <= p ? s.padEnd(p, '0') : s.slice(0, p);
  if (s.length > p) {
    const ost = s.slice(p);
    const vverh = ost[0] > '5' || (ost[0] === '5' && (/[1-9]/.test(ost.slice(1)) || Number(golova[p - 1]) % 2 === 1));
    if (vverh) {
      golova = (BigInt(golova) + 1n).toString();
      if (golova.length > p) { golova = golova.slice(0, p); exp10 += 1; }
    }
  }
  const ubrat = (t) => (t.includes('.') ? t.replace(/0+$/, '').replace(/\.$/, '') : t);
  if (exp10 >= -4 && exp10 < p) {
    let t;
    if (exp10 >= 0) t = golova.slice(0, exp10 + 1) + '.' + golova.slice(exp10 + 1);
    else t = '0.' + '0'.repeat(-exp10 - 1) + golova;
    return minus + ubrat(t);
  }
  const t = ubrat(golova[0] + '.' + golova.slice(1));
  return minus + t + 'e' + (exp10 < 0 ? '-' : '+') + String(Math.abs(exp10)).padStart(2, '0');
}

/** html.escape(s, quote=True) */
const _e = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#x27;');
const cps = (s) => Array.from(s);
const dlina = (s) => cps(s).length;
const radians = (x) => x * (Math.PI / 180);
/** s.replace(old, new, 1) — без особых знаков «$» JS */
const zamenit1 = (s, a, b) => s.replace(a, () => b);
const zamenitVse = (s, a, b) => s.split(a).join(b);

// ---------- знаки и флаги ----------

const RAZDEL_ZNAK = {
  liniya: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>',
  pusk: '<circle cx="12" cy="12" r="9"/><path d="M10 8.5l6 3.5-6 3.5z" fill="currentColor"/>',
  ostanovka: '<circle cx="12" cy="12" r="9"/><rect x="8.5" y="8.5" width="7" height="7" fill="currentColor"/>',
  neispravnosti: '<path d="M14.5 5.5a4 4 0 0 0-5 5L4 16l4 4 5.5-5.5a4 4 0 0 0 5-5l-2.5 2.5-2.5-.5-.5-2.5z"/>',
  bezopasnost: '<path d="M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
  uhod: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V2.5h6V4M8.5 10l1.5 1.5L13 8.5M8.5 16l1.5 '
    + '1.5L13 14.5M15 10h1M15 16h1"/>',
};
const ZNAK = {
  '!': ['ost', '<path d="M12 2.5L22.5 21h-21z" fill="#FFD100" stroke="#111" stroke-width="1.6" '
    + 'stroke-linejoin="round"/><path d="M12 9v6" stroke="#111" stroke-width="2.4" stroke-linecap="round"/>'
    + '<circle cx="12" cy="18.3" r="1.3" fill="#111"/>'],
  x: ['zap', '<circle cx="12" cy="12" r="9.5" fill="#fff" stroke="#C8102E" stroke-width="3"/>'
    + '<path d="M5.5 5.5l13 13" stroke="#C8102E" stroke-width="3"/>'],
  o: ['obz', '<circle cx="12" cy="12" r="10.5" fill="#005EB8"/><path d="M12 6.5v7" stroke="#fff" stroke-width="2.6" '
    + 'stroke-linecap="round"/><circle cx="12" cy="17.2" r="1.5" fill="#fff"/>'],
};
// Пометка черновика — на языке листа и по-русски: оператор читает свой язык, мастер — русский
const CHERNOVIK = {
  ru: 'Черновик перевода — не проверен носителем языка. Операторам не выдавать.',
  zh: '翻译草稿——未经母语人士核对。请勿发给操作员。',
  uz: "Tarjima qoralamasi — ona tili egasi tekshirmagan. Operatorlarga bermang.",
  tg: 'Тарҷумаи хомакӣ — забондони модарзод санҷида нашудааст. Ба операторон надиҳед.',
  ky: 'Котормонун долбоору — эне тилинде сүйлөгөн адам текшере элек. Операторлорго бербеңиз.',
  kk: 'Аударманың жобасы — ана тілінде сөйлейтін адам тексерген жоқ. Операторларға бермеңіз.',
  en: 'Draft translation — not checked by a native speaker. Do not issue to operators.',
};
// самоназвание языка — в шапке листа и на переключателе: оператор видит свой язык по-своему
const SAMONAZVANIE = { ru: 'Русский', zh: '中文', uz: "O'zbekcha", tg: 'Тоҷикӣ', ky: 'Кыргызча', en: 'English',
  kk: 'Қазақша' };

/** Пятиконечная звезда — для флагов. */
function _zvezda(cx, cy, r, cvet, povorot = 0) {
  const t = [];
  for (let i = 0; i < 10; i++) {
    const a = radians(povorot - 90 + i * 36);
    const rr = i % 2 === 0 ? r : r * 0.38;
    t.push(pyPercent('%.2f,%.2f', [cx + rr * Math.cos(a), cy + rr * Math.sin(a)]));
  }
  return pyPercent('<polygon points="%s" fill="%s"/>', [t.join(' '), cvet]);
}

function _flag_uz() {
  const zv = [[9.5, 2.6], [11.6, 2.6], [13.7, 2.6], [11.6, 4.6], [13.7, 4.6]].map(([x, y]) => _zvezda(x, y, 0.75, '#fff'))
    .join('');
  return '<rect width="30" height="20" fill="#fff"/><rect width="30" height="6.4" fill="#0099B5"/>'
    + '<rect y="13.6" width="30" height="6.4" fill="#1EB53A"/><rect y="6.4" width="30" height=".5" fill="#CE1126"/>'
    + '<rect y="13.1" width="30" height=".5" fill="#CE1126"/><circle cx="5" cy="3.4" r="2.3" fill="#fff"/>'
    + '<circle cx="5.9" cy="3.4" r="2" fill="#0099B5"/>' + zv;
}

function _flag_tg() {
  const zv = [165, 135, 112, 90, 68, 45, 15].map((a) => _zvezda(15 + 4.2 * Math.cos(radians(a)),
    9.4 - 3.4 * Math.sin(radians(a)), 0.55, '#F8C300')).join('');
  return '<rect width="30" height="20" fill="#fff"/><rect width="30" height="5.7" fill="#CC0000"/>'
    + '<rect y="14.3" width="30" height="5.7" fill="#006600"/>'
    + '<path d="M13.4 11.4h3.2l.5-1.8-1 .6-.8-1.2-.8 1.2-1-.6z" fill="#F8C300"/>' + zv;
}

function _flag_ky() {
  let luchi = '';
  for (let a = 0; a < 360; a += 9) {
    luchi += pyPercent('<path d="M15 10L%.2f %.2f" stroke="#FFEF00" stroke-width=".7"/>',
      [15 + 6.3 * Math.cos(radians(a)), 10 + 6.3 * Math.sin(radians(a))]);
  }
  return '<rect width="30" height="20" fill="#E8112D"/>' + luchi + '<circle cx="15" cy="10" r="3.9" fill="#FFEF00"/>'
    + '<circle cx="15" cy="10" r="3" fill="#E8112D"/><path d="M12.2 9.2q2.8-1.6 5.6 0M12.2 10.8q2.8 1.6 5.6 0'
    + 'M13.6 7.4v5.2M16.4 7.4v5.2" stroke="#FFEF00" stroke-width=".5" fill="none"/>';
}

// Флаги — упрощённые, рисуются кодом: эмодзи-флаги Windows не показывает (выходят буквы «UZ»)
const FLAGI = {
  ru: () => '<rect width="30" height="20" fill="#fff"/><rect y="6.67" width="30" height="6.67" fill="#0039A6"/>'
    + '<rect y="13.33" width="30" height="6.67" fill="#D52B1E"/>',
  zh: () => '<rect width="30" height="20" fill="#EE1C25"/>' + _zvezda(5, 5, 3, '#FFFF00')
    + [[10, 2, 23], [12, 4, 45], [12, 7, 70], [10, 9, 20]].map(([x, y, p]) => _zvezda(x, y, 1, '#FFFF00', p)).join(''),
  uz: _flag_uz,
  tg: _flag_tg,
  ky: _flag_ky,
  kk: () => '<rect width="30" height="20" fill="#00AFCA"/><circle cx="15" cy="9" r="3.2" fill="#FEC50C"/>',
};

function flag(y, klass = 'flag') {
  const risunok = Object.prototype.hasOwnProperty.call(FLAGI, y) ? FLAGI[y] : null;
  if (!risunok) return '';
  return pyPercent('<svg class="%s" viewBox="0 0 30 20" width="30" height="20" aria-hidden="true"><g>%s</g>'
    + '<rect width="30" height="20" fill="none" stroke="rgba(0,0,0,.25)" stroke-width=".6"/></svg>', [klass, risunok()]);
}

const SHRIFTY = '"Segoe UI", "Inter", system-ui, -apple-system, "Helvetica Neue", Arial, "PingFang SC", '
  + '"Microsoft YaHei", "Noto Sans CJK SC", "Noto Sans", sans-serif';

/** Строка карточки → HTML: экранирование, **жирное**, величины выделены — те же, что сверяет проверка. */
function _stroka(s) {
  s = S.strip(s);
  const out = [];
  let poz = 0;
  for (const [nach, kon] of velichiny.najti(s)) {
    out.push(_e(s.slice(poz, nach)));
    out.push('<span class="v">' + _e(s.slice(nach, kon)) + '</span>');
    poz = kon;
  }
  out.push(_e(s.slice(poz)));
  return re.sub('\\*\\*(.+?)\\*\\*', '<strong>\\1</strong>', out.join(''));
}

function _svg(telo, klass = '', razmer = 24) {
  return pyPercent('<svg class="%s" viewBox="0 0 24 24" width="%d" height="%d" aria-hidden="true">%s</svg>',
    [klass, razmer, razmer, telo]);
}

// ---------- карточка → части ----------

/** Карточка → [заголовок, строка носителя, разделы {код: [заголовок, [строки тела]]}]. */
function razobrat(tekst, razdely) {
  tekst = S.lstrip(tekst, '\ufeff');
  const mz = re.search('(?m)^#\\s+(.+)$', tekst);
  const zag = S.strip(mz ? mz.group(1) : '');
  const m = re.search('(?im)^Проверил носитель языка:[ \\t]*(.*)$', tekst);
  const nositel = m ? S.strip(m.group(1)) : '';
  const kuski = re.split('<!--\\s*razdel:\\s*([a-z]+)\\s*-->', tekst);
  const zagRazdelov = new Map(razdely);
  const chasti = new Map();
  for (let i = 1; i < kuski.length - 1; i += 2) {
    const telo = S.strip(re.sub('<!--.*?-->', '', kuski[i + 1], 0, re.S), '\n').split('\n');
    const s0 = telo.find((s) => s.startsWith('## '));
    const h = s0 !== undefined ? S.strip(s0.slice(3)) : (zagRazdelov.has(kuski[i]) ? zagRazdelov.get(kuski[i]) : kuski[i]);
    chasti.set(kuski[i], [h, telo.filter((s) => !s.startsWith('## '))]);
  }
  return [zag, nositel, chasti];
}

function _telo(kod, stroki) {
  const out = [], abzac = [];
  let tabl = [];
  const sbros = () => {
    if (abzac.length) {
      out.push('<p>' + _stroka(abzac.join(' ')) + '</p>');
      abzac.length = 0;
    }
  };
  for (const s of stroki.concat([''])) {
    const st = S.strip(s);
    if (st.startsWith('|')) {
      sbros();
      if (!re.match('^\\|\\s*-', st)) tabl.push(S.strip(st, '|').split('|').map((k) => S.strip(k)));
      continue;
    }
    if (tabl.length) {
      out.push(_tablica(tabl));
      tabl = [];
    }
    const m = re.match('^(\\d+)[.)]\\s+(.+)$', st);
    const p = re.match('^[-*]\\s+(?:\\[([!xo])\\]\\s*)?(.+)$', st);
    if (m) {
      sbros();
      out.push('<li class="shag"><span class="n">' + m.group(1) + '</span><span class="t">' + _stroka(m.group(2))
        + '</span></li>');
    } else if (p) {
      sbros();
      const zn = p.group(1) || '';
      const [klass, risunok] = Object.prototype.hasOwnProperty.call(ZNAK, zn) ? ZNAK[zn]
        : ['obych', '<circle cx="12" cy="12" r="4" fill="#9aa0a6"/>'];
      out.push('<li class="punkt ' + klass + '">' + _svg(risunok, 'znak', 30) + '<span class="t">' + _stroka(p.group(2))
        + '</span></li>');
    } else if (st) {
      abzac.push(st);
    } else {
      sbros();
    }
  }
  let html_ = out.join('\n');
  html_ = re.sub('((?:<li class="shag">.*?</li>\\n?)+)', '<ol class="shagi">\\1</ol>', html_, 0, re.S);
  return re.sub('((?:<li class="punkt.*?</li>\\n?)+)', '<ul class="punkty">\\1</ul>', html_, 0, re.S);
}

function _tablica(stroki) {
  const shapka = stroki[0], telo = stroki.slice(1);
  if (shapka.length === 4) {  // неисправности: что видно → почему → что сделать → кого звать
    const kartochki = telo.map((r0) => {
      const r = r0.concat(['', '', '', '']).slice(0, 4);
      return '<div class="neispr"><div class="vidno">' + _stroka(r[0]) + '</div><div class="pochemu"><span class="m">'
        + _e(shapka[1]) + '</span> ' + _stroka(r[1]) + '</div><div class="sdelat"><span class="m">' + _e(shapka[2])
        + '</span> ' + _stroka(r[2]) + '</div><div class="kto">' + _stroka(r[3]) + '</div></div>';
    });
    return '<div class="neispr-spisok">' + kartochki.join('') + '</div>';
  }
  const ryad = (r, t) => '<tr>' + r.map((k) => '<' + t + '>' + _stroka(k) + '</' + t + '>').join('') + '</tr>';
  return '<table><thead>' + ryad(shapka, 'th') + '</thead><tbody>' + telo.map((r) => ryad(r, 'td')).join('')
    + '</tbody></table>';
}

// ---------- схема ----------

/** Текст файла как open(p, encoding='utf-8-sig').read() Python: BOM снят, концы строк — \n; не UTF-8 — ошибка как у Python. */
function chitat(put) {
  let b = fs.readFileSync(put);
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) b = b.subarray(3);
  return utf8Strogo(b).replace(/\r\n?/g, '\n');
}

/** bytes.decode('utf-8') строго: ошибка — UnicodeDecodeError с фразой Python (правило — как datalib/obshchee.cjs). */
function utf8Strogo(b) {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(b);
  } catch (e) { /* ниже — место и причина, как у Python */ }
  const cont = (x) => x !== undefined && x >= 0x80 && x <= 0xbf;
  let i = 0;
  for (;;) {
    const c = b[i];
    if (c < 0x80) { i++; continue; }
    let n = 0, lo = 0x80, hi = 0xbf;
    if (c >= 0xc2 && c < 0xe0) n = 1;
    else if (c >= 0xe0 && c < 0xf0) { n = 2; if (c === 0xe0) lo = 0xa0; if (c === 0xed) hi = 0x9f; }
    else if (c >= 0xf0 && c < 0xf5) { n = 3; if (c === 0xf0) lo = 0x90; if (c === 0xf4) hi = 0x8f; }
    let dl = 1, prichina = 'invalid start byte';
    if (n) {
      let ok = 0;
      for (let j = 1; j <= n; j++) {
        const x = b[i + j];
        if (x === undefined) { prichina = 'unexpected end of data'; break; }
        if (!(j === 1 ? x >= lo && x <= hi : cont(x))) { prichina = 'invalid continuation byte'; break; }
        ok++;
      }
      if (ok === n) { i += n + 1; continue; }
      dl = ok + 1;
    }
    const t = dl === 1
      ? pyPercent("'utf-8' codec can't decode byte 0x%s in position %d: %s", [c.toString(16).padStart(2, '0'), i, prichina])
      : pyPercent("'utf-8' codec can't decode bytes in position %d-%d: %s", [i, i + dl - 1, prichina]);
    throw new sovm.PyError('UnicodeDecodeError', t);
  }
}

function uzly_shemy(papka) {
  const p = ospath.join(papka, 'schema.md');
  if (!ospath.isfile(p)) return [];
  return [...re.finditer('(?m)^\\s*[-*\\d.)]+\\s+(.+)$', chitat(p))].map((m) => S.strip(m.group(1)));
}

function _perenos(tekst, shirina) {
  const slova = S.split(tekst), stroki = [];
  let tek = '';
  const znaki = cps(tekst);
  if (slova.length <= 1 && znaki.length > shirina) {  // без пробелов (китайский) — по знакам
    const out = [];
    for (let i = 0; i < znaki.length; i += shirina) out.push(znaki.slice(i, i + shirina).join(''));
    return out;
  }
  for (const s of slova) {
    if (tek && dlina(tek) + 1 + dlina(s) > shirina) {
      stroki.push(tek);
      tek = s;
    } else {
      tek = S.strip(tek + ' ' + s);
    }
  }
  return stroki.concat([tek]);
}

const _shirina = (podpis) => (re.search('[\\u3000-\\u9fff]', podpis) ? 8 : 15);

/** Подпись узла схемы — не больше трёх строк и без слова длиннее строки: проверка не пускает обрезанную. */
function podpis_vlezaet(podpis) {
  const linii = _perenos(podpis, _shirina(podpis));
  return linii.length <= 3 && linii.every((l) => dlina(l) <= _shirina(podpis) + 3);
}

/** Узлы по порядку → SVG: прямоугольники со стрелками, по четыре в ряд, ряд змейкой. */
function shema(podpisi) {
  if (!podpisi.length) return '';
  const W = 168, H = 76, G = 44, V = 4, V_RYAD = 112;
  const ryady = [];
  for (let i = 0; i < podpisi.length; i += V) ryady.push(podpisi.slice(i, i + V));
  const shir = Math.min(podpisi.length, V) * W + (Math.min(podpisi.length, V) - 1) * G + 8;
  const vys = ryady.length * V_RYAD;
  const el = [];
  let nomer = 0;
  ryady.forEach((ryad, ri) => {
    ryad.forEach((podpis, ci) => {
      const col = ri % 2 === 0 ? ci : (ryad.length - 1 - ci) + (V - ryad.length);
      const x = 4 + col * (W + G), y = 8 + ri * V_RYAD;
      nomer += 1;
      let linii = _perenos(podpis, _shirina(podpis));
      if (linii.length > 3) linii = linii.slice(0, 2).concat([cps(linii[2]).slice(0, -1).join('') + '…']);
      const y0 = y + H / 2 - (linii.length - 1) * 9 + 5;
      const tspans = linii.map((l, k) => '<tspan x="' + fmtG(x + W / 2) + '" y="' + fmtG(y0 + k * 18) + '">' + _e(l)
        + '</tspan>').join('');
      el.push('<g><rect x="' + fmtG(x) + '" y="' + fmtG(y) + '" width="' + W + '" height="' + H + '" rx="10" class="uzel"/>'
        + '<circle cx="' + fmtG(x + 14) + '" cy="' + fmtG(y + 14) + '" r="11" class="nomer"/><text x="' + fmtG(x + 14)
        + '" y="' + fmtG(y + 18) + '" class="nomer-t">' + nomer + '</text>'
        + '<text class="podpis" text-anchor="middle">' + tspans + '</text></g>');
      const posledniy_v_ryadu = ci === ryad.length - 1;
      if (!posledniy_v_ryadu) {
        let x1, x2;
        if (ri % 2 === 0) { x1 = x + W + 4; x2 = x + W + G - 6; } else { x1 = x - 4; x2 = x - G + 6; }
        el.push('<path d="M' + fmtG(x1) + ' ' + fmtG(y + H / 2) + 'H' + fmtG(x2) + '" class="strelka" marker-end="url(#s)"/>');
      } else if (ri < ryady.length - 1) {
        el.push('<path d="M' + fmtG(x + W / 2) + ' ' + fmtG(y + H + 4) + 'V' + fmtG(y + V_RYAD - 6)
          + '" class="strelka" marker-end="url(#s)"/>');
      }
    });
  });
  return '<svg class="shema" viewBox="0 0 ' + shir + ' ' + vys + '" role="img"><defs><marker id="s" viewBox="0 0 10 10" '
    + 'refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" fill="#111"/></marker>'
    + '</defs>' + el.join('') + '</svg>';
}

// ---------- страница ----------

const CSS = zamenitVse(`
:root{--tush:#111418;--bumaga:#fbfaf7;--seryy:#5f6670;--liniya:#d9d6cf;--zh:#FFD100;--kr:#C8102E;--umb:#4e3420;--sin:#005EB8;--zel:#1f7a4d}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;background:#ecebe6;color:var(--tush);font:17px/1.5 SHRIFTY;font-feature-settings:"tnum" 1}
.yazyki{position:sticky;top:0;z-index:5;display:flex;gap:6px;flex-wrap:wrap;padding:10px 16px;background:var(--tush)}
.yazyki label{color:#cfd3d8;padding:6px 14px;border-radius:999px;cursor:pointer;font-weight:600;font-size:15px}
.yazyki input{display:none}
.list{display:none;max-width:860px;margin:18px auto;background:var(--bumaga);box-shadow:0 1px 0 var(--liniya),0 10px 30px rgba(0,0,0,.08)}
.shapka{display:flex;align-items:stretch;border-bottom:3px solid var(--tush)}
.shapka .polosa{width:22px;background:repeating-linear-gradient(-45deg,var(--zh) 0 10px,var(--tush) 10px 20px)}
.shapka .zag{padding:22px 26px 18px}
.shapka h1{margin:0;font-size:30px;line-height:1.15;letter-spacing:-.01em;text-wrap:balance}
.shapka .yaz{display:flex;align-items:center;gap:8px;margin-top:8px;color:var(--seryy);font-size:14px;letter-spacing:.06em;text-transform:uppercase}.shapka .flag{border-radius:2px}
section{padding:22px 26px 8px;border-bottom:1px solid var(--liniya)}
section h2{display:flex;align-items:center;gap:10px;margin:0 0 14px;font-size:21px;break-after:avoid}
section h2 svg{flex:none;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
p{margin:0 0 12px;text-wrap:pretty}
.v{font-weight:700;white-space:nowrap;background:linear-gradient(transparent 60%,rgba(255,209,0,.55) 60%);padding:0 2px}
ol.shagi{list-style:none;margin:0 0 12px;padding:0;display:grid;gap:10px}
.shag{display:grid;grid-template-columns:44px 1fr;gap:14px;align-items:start;padding:12px 14px;border:1px solid var(--liniya);border-radius:10px;background:#fff;break-inside:avoid}
.shag .n{display:grid;place-items:center;width:44px;height:44px;border-radius:50%;background:var(--tush);color:#fff;font-weight:800;font-size:20px}
.shag .t{padding-top:9px}
ul.punkty{list-style:none;margin:0 0 12px;padding:0;display:grid;gap:8px}
.punkt{display:grid;grid-template-columns:34px 1fr;gap:12px;align-items:center;padding:10px 14px;border-radius:10px;background:#fff;border:1px solid var(--liniya);break-inside:avoid}
.punkt.ost{border-left:6px solid var(--zh)}.punkt.zap{border-left:6px solid var(--kr)}.punkt.obz{border-left:6px solid var(--sin)}
.neispr-spisok{display:grid;gap:10px;margin-bottom:12px}
.neispr{display:grid;grid-template-columns:1fr auto;gap:4px 14px;padding:12px 14px;border:1px solid var(--liniya);border-left:6px solid var(--umb);border-radius:10px;background:#fff;break-inside:avoid}
.neispr .vidno{font-weight:700;font-size:18px}.neispr .kto{grid-row:1;grid-column:2;align-self:start;font-size:14px;font-weight:600;padding:3px 10px;border-radius:999px;background:#eef1f4;white-space:nowrap}
.neispr .pochemu{color:var(--seryy)}.neispr .sdelat{grid-column:1/-1}.neispr .m{font-size:12px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:var(--seryy);margin-right:4px}
.shema{display:block;width:100%;height:auto;margin:6px 0 16px}
.shema .uzel{fill:#fff;stroke:var(--tush);stroke-width:2}.shema .nomer{fill:var(--zh);stroke:var(--tush);stroke-width:1.5}
.shema .nomer-t{font:700 12px SHRIFTY;text-anchor:middle}.shema .podpis{font:600 14px SHRIFTY;fill:var(--tush)}
.shema .strelka{stroke:var(--tush);stroke-width:2;fill:none}
.foto{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:10px;margin:0 0 14px}
.foto img{width:100%;border-radius:8px;border:1px solid var(--liniya)}
table{border-collapse:collapse;width:100%;margin-bottom:12px;font-size:15px}th,td{border:1px solid var(--liniya);padding:6px 8px;text-align:left}
.podval{padding:14px 26px 18px;color:var(--seryy);font-size:13px;display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap}
.chernovik{color:#8a5a00;font-weight:700}
.plashka{margin:0;padding:12px 26px;background:repeating-linear-gradient(-45deg,#fff3c4 0 14px,#ffe9a0 14px 28px);border-bottom:2px solid #8a5a00;color:#5a3a00;font-weight:800;font-size:17px;line-height:1.35}
.plashka div+div{font-weight:600;font-size:14px;margin-top:2px}
.vodyanoy{display:none}
.pechat{position:fixed;right:18px;bottom:18px;padding:10px 18px;border:0;border-radius:999px;background:var(--tush);color:#fff;font:600 15px SHRIFTY;cursor:pointer}
@media (max-width:640px){body{font-size:16px}.shapka h1{font-size:24px}section{padding:18px 16px 6px}}
@media print{.vodyanoy{display:block;position:fixed;top:45%;left:0;right:0;text-align:center;transform:rotate(-30deg);font:800 60px SHRIFTY;color:rgba(138,90,0,.13);pointer-events:none;z-index:9}
.plashka{-webkit-print-color-adjust:exact;print-color-adjust:exact}
@page{size:A4;margin:12mm}body{background:#fff}.yazyki,.pechat{display:none}.list{box-shadow:none;margin:0;max-width:none;background:#fff}.shema{break-inside:avoid}
section{padding:12px 0 4px}.shapka .zag{padding:6px 14px 10px}.podval{padding:10px 0}}
`, 'SHRIFTY', SHRIFTY);

function list_yazyka(y, imya_yaz, zag, nositel, chasti, razdely, svg_shemy, foto, podpisan = false) {
  const sek = [];
  for (const [kod] of razdely) {
    if (!chasti.has(kod)) continue;
    const [h, stroki] = chasti.get(kod);
    const dop = kod === 'liniya' ? svg_shemy + foto : '';
    sek.push('<section class="r-' + kod + '"><h2>' + _svg(RAZDEL_ZNAK[kod], '', 26) + _e(h) + '</h2>' + _telo(kod, stroki)
      + dop + '</section>');
  }
  const chernovik = y !== 'ru' && !podpisan;
  let status;
  if (y === 'ru') status = 'Основа перевода';
  else if (podpisan) status = 'Проверил носитель языка: ' + _e(nositel);
  else status = '<span class="chernovik">' + _e(CHERNOVIK.ru) + '</span>';
  let plashka = '';
  if (chernovik) {
    const svoy = Object.prototype.hasOwnProperty.call(CHERNOVIK, y) ? CHERNOVIK[y] : CHERNOVIK.en;
    plashka = '<div class="plashka"><div>' + _e(svoy) + '</div><div>' + _e(CHERNOVIK.ru) + '</div></div><div class="vodyanoy">'
      + _e(S.strip(re.split('——|—', svoy)[0])) + '</div>';
  }
  return '<article class="list" lang="' + y + '"><header class="shapka"><div class="polosa"></div><div class="zag"><h1>'
    + _e(zag) + '</h1><div class="yaz">' + flag(y) + _e(imya_yaz) + '</div></div></header>' + plashka + sek.join('')
    + '<footer class="podval"><span>' + status + '</span><span>Числа с единицами сверены программой с фактами и между '
    + 'языками; смысл перевода — за носителем языка · ' + dt.PyDate.today().strftime('%d.%m.%Y')
    + '</span></footer></article>';
}

function stranica(zagolovok, listy, s_vyborom) {
  let telo, css_dop;
  if (s_vyborom) {
    const knopki = listy.map(([y, im], i) => '<input type="radio" name="y" id="y-' + y + '"' + (i === 0 ? ' checked' : '')
      + '><label for="y-' + y + '" title="' + _e(im) + '">' + (flag(y, 'flag knopka') || _e(im)) + '</label>').join('');
    const pravila = listy.map(([y]) => '#y-' + y + ':checked~.lst-' + y + '{display:block}#y-' + y
      + ':checked+label{border-color:#111;box-shadow:0 0 0 3px #FFD100}').join('');
    // выбор языка: радиокнопки — соседи листов, поэтому всё в одном контейнере, без скриптов
    const listy_html = listy.map(([y, , l]) => zamenit1(l, '<article class="list"', '<article class="list lst-' + y + '"'))
      .join('');
    telo = '<div class="obertka">' + knopki + listy_html + '</div>';
    css_dop = '.obertka>input{display:none}.obertka>label{display:inline-flex;align-items:center;margin:12px 0 0 10px;'
      + 'color:#111;padding:6px;border-radius:8px;cursor:pointer;font-weight:600;background:#fff;border:2px solid #d9d6cf;'
      + 'line-height:0}.obertka>label .flag{width:42px;height:28px;border-radius:3px}' + pravila
      + '@media print{.obertka>label{display:none}}';
  } else {
    telo = zamenit1(listy[0][2], '<article class="list"', '<article class="list" style="display:block"');
    css_dop = '';
  }
  return '<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,'
    + 'initial-scale=1"><title>' + _e(zagolovok) + '</title><style>' + CSS + css_dop + '</style></head><body>' + telo
    + '<button class="pechat" onclick="window.print()">PDF / печать</button></body></html>';
}

// ---------- PDF ----------

const PODSKAZKA_PDF = ' — откройте HTML и нажмите «PDF / печать»';

/** PDF печатью браузера: '' — готово, иначе причина словами (общее с документами набора: oformlenie). */
function v_pdf(put_html, put_pdf) {
  const beda = OF.pdf(put_html, put_pdf, PODSKAZKA_PDF);
  if (beda === OF.NET_BRAUZERA) return 'браузера Edge или Chrome нет' + PODSKAZKA_PDF;
  return beda;
}

/** os.path.splitext(p)[1] */
function _rasshirenie(p) {
  const imya = ospath.basename(p);
  const i = imya.lastIndexOf('.');
  if (i <= 0 || /^\.+$/.test(imya.slice(0, i + 1))) return '';
  return imya.slice(i);
}

/** glob.glob(os.path.join(papka, 'foto', '*')), sorted: имена с точкой впереди «*» не берёт. */
function _foto_fayly(papka) {
  const d = ospath.join(papka, 'foto');
  if (!ospath.isdir(d)) return [];
  return fs.readdirSync(d).filter((n) => !n.startsWith('.')).map((n) => ospath.join(d, n)).sort(json.cmpCodepoints);
}

function foto_html(papka) {
  const tip = { '.jpg': 'jpeg', '.jpeg': 'jpeg', '.png': 'png', '.webp': 'webp' };
  const out = [];
  for (const p of _foto_fayly(papka)) {
    const r = S.lower(_rasshirenie(p));
    const t = Object.prototype.hasOwnProperty.call(tip, r) ? tip[r] : null;
    if (t && fs.statSync(p).size < 3 * 1024 * 1024) {
      out.push('<img alt="" src="data:image/' + t + ';base64,' + fs.readFileSync(p).toString('base64') + '">');
    }
  }
  return out.length ? '<div class="foto">' + out.join('') + '</div>' : '';
}

/** Карточки уже прошли проверку. Пишет print/ в папке линии; возвращает [путь общей страницы, отчёт строками]. */
function napechatat(papka, yazyki, kartochki, terminy, razdely, imena_yaz, pdf = true, podpisany = new Set()) {
  const uzly = uzly_shemy(papka);
  const foto = foto_html(papka);
  const kuda = ospath.join(papka, 'print');
  fs.mkdirSync(kuda, { recursive: true });
  const listy = [], otchet = [];
  const imya = (y) => (Object.prototype.hasOwnProperty.call(imena_yaz, y) ? imena_yaz[y] : y);
  for (const y of yazyki) {
    const [zag, nositel, chasti] = razobrat(kartochki.get(y), razdely);
    const perevod = new Map(terminy.map((z) => [S.lower(z.has('ru') ? z.get('ru') : ''), z.has(y) ? z.get(y) : '']));
    let podpisi = y !== 'ru' ? uzly.map((u) => perevod.get(S.lower(u)) || u) : uzly;
    podpisi = podpisi.map((p) => { const a = cps(p); return S.upper(a.slice(0, 1).join('')) + a.slice(1).join(''); });
    const svoe = Object.prototype.hasOwnProperty.call(SAMONAZVANIE, y) ? SAMONAZVANIE[y] : imya(y);
    const l = list_yazyka(y, svoe, zag, nositel, chasti, razdely, shema(podpisi), foto, podpisany.has(y));
    listy.push([y, svoe, l]);
    const odna = ospath.join(kuda, 'instrukciya-' + y + '.html');
    fs.writeFileSync(odna, stranica(zag, [[y, svoe, l]], false), 'utf8');
    let stroka = '- ' + imya(y) + ': ' + zamenitVse(odna, ospath.SEP, '/');
    if (pdf) {
      const pdf_put = ospath.join(kuda, 'instrukciya-' + y + '.pdf');
      const beda = v_pdf(odna, pdf_put);
      stroka += !beda ? ' · PDF: ' + zamenitVse(pdf_put, ospath.SEP, '/') : ' · PDF не сделан: ' + beda;
    }
    otchet.push(stroka);
  }
  const vse = ospath.join(kuda, 'instrukciya.html');
  fs.writeFileSync(vse, stranica(razobrat(kartochki.get('ru'), razdely)[0], listy, true), 'utf8');
  return [vse, otchet];
}

Object.assign(E, { fmtG, _e, RAZDEL_ZNAK, ZNAK, CHERNOVIK, SAMONAZVANIE, _zvezda, _flag_uz, _flag_tg, _flag_ky, FLAGI, flag,
  SHRIFTY, _stroka, _svg, razobrat, _telo, _tablica, chitat, utf8Strogo, uzly_shemy, _perenos, _shirina, podpis_vlezaet,
  shema, CSS, list_yazyka, stranica, PODSKAZKA_PDF, v_pdf, _rasshirenie, foto_html, napechatat });
