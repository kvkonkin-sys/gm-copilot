'use strict';
// Источник замысла: рассказ человека или его документ — и проверка, что цитата модели взята из текста.
// Перенос bllib/istochnik.py на JavaScript (эталон — istochnik.py, сверка — js/sluchai/w1-09-bllib-a стендом
// js/stend/sverka.cjs).
//
// Контракт: sobrat(soobshchenie, papka) -> [текст, null] | [null, ошибка для человека];
// est_tsitata(tsitata, tekst) -> bool — слова цитаты подряд есть в тексте (без учёта регистра, вида кавычек,
// ё/е и пробелов). Так слабая модель раскладывает текст по полям, но не может дописать от себя.
// Документ: .docx, .pptx, .txt, .md — путь в сообщении человека, абсолютный или от рабочей папки.
// PUT — PyPattern sovm (PUT.search(t) -> PyMatch | null), prochitat(put) -> текст: их зовут и другие навыки.
//
// Как у Python:
//   - zip — свой разбор по правилам zipfile Python 3.13: конец каталога (и комментарий), сдвиг приклеенного начала,
//     заголовок записи, имя в каталоге и в заголовке, перекрытие записей, CRC-32. Ошибки — BadZipFile, KeyError
//     (нет части), UnicodeDecodeError (часть не UTF-8) — их ловит sobrat, как у Python;
//   - .txt и .md — open(…, encoding='utf-8', errors='replace'): битые байты — U+FFFD, \r\n и \r — \n;
//   - html.unescape — из sovm (html.cjs: таблица html.entities.html5 Python 3.13.5);
//   - длины (len) — в кодовых точках; регулярки и strip — sovm.
// Чем отличается от istochnik.py: сжатие bzip2 и lzma (zipfile их читает) и zip64 не поддержаны — ошибка без
// перехвата, как у Python на неподдержанном сжатии. Имена частей без флага UTF-8 читаются как latin-1, у Python —
// cp437 (имена из ASCII — одинаково).
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

function sovmPut() {  // как в launch.cjs: в пакете — tools/sovm, в исходниках — js/sovm репозитория
  const vPakete = path.join(__dirname, '..', 'sovm', 'sovm.cjs');
  if (fs.existsSync(vPakete) || fs.existsSync(path.join(__dirname, '..', '..', '..', 'python.txt'))) return vPakete;
  return path.join(__dirname, '..', '..', '..', '..', 'js', 'sovm', 'sovm.cjs');
}
const { re, str, ospath, PyError, html } = require(sovmPut());
const { unescape } = html;  // html.unescape Python 3.13 — в sovm
const { _py } = require('./svod.cjs');
const { pbool, pstroka, prepr } = _py;  // _py.tip — имя типа для TypeError

const PUT = re.compile(String.raw`([A-Za-z]:[\\/][^\n"«»]*?\.(?:docx|pptx|txt|md|pdf)|[^\s"«»]+\.(?:docx|pptx|txt|md|pdf))\b`,
  re.IGNORECASE);

const dlina = (s) => [...s].length;  // len(s)

// ---------------------------------------------------------------- zipfile Python (чтение)

const badZip = (msg) => new PyError('BadZipFile', msg);
const WIN = process.platform === 'win32';

let _CRC = null;
function crc32(buf) {
  if (_CRC === null) {
    _CRC = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      _CRC[n] = c;
    }
  }
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = _CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

const imyaIz = (b, flag) => (flag & 0x800 ? utf8Strogo(b) : b.toString('latin1'));

/** repr(bytes) Python: b'…' с \\x.. для непечатного и не-ASCII. */
function bytesRepr(b) {
  const kav = b.includes(0x27) && !b.includes(0x22) ? '"' : "'";
  let out = 'b' + kav;
  for (const c of b) {
    if (c === 0x5c) out += '\\\\';
    else if (c === 0x27 && kav === "'") out += "\\'";
    else if (c === 0x09) out += '\\t';
    else if (c === 0x0a) out += '\\n';
    else if (c === 0x0d) out += '\\r';
    else if (c < 0x20 || c >= 0x7f) out += '\\x' + c.toString(16).padStart(2, '0');
    else out += String.fromCharCode(c);
  }
  return out + kav;
}

/** _sanitize_filename: до первого нуля; на Windows «\\» — «/». */
function chistoeImya(imya) {
  const nol = imya.indexOf('\0');
  if (nol >= 0) imya = imya.slice(0, nol);
  return WIN ? imya.split('\\').join('/') : imya;
}

/** ZipInfo._decodeExtra: битое доп. поле — BadZipFile; 0x7075 — имя UTF-8; zip64 — не поддержан. */
function dopPolya(extra, z, crcImeni) {
  let e = extra;
  while (e.length >= 4) {
    const t = e.readUInt16LE(0), ln = e.readUInt16LE(2);
    if (ln + 4 > e.length) throw badZip('Corrupt extra field ' + t.toString(16).padStart(4, '0') + ' (size=' + ln + ')');
    const d = e.subarray(4, ln + 4);
    if (t === 0x0001 && (z.szhat === 0xffffffff || z.razmer === 0xffffffff || z.smeshch === 0xffffffff)) {
      throw new Error('zip64 не поддержан');
    }
    if (t === 0x7075) {
      if (d.length < 5) throw badZip('Corrupt unicode path extra field (0x7075)');
      if (d[0] === 1 && d.readUInt32LE(1) === crcImeni) {
        let u;
        try { u = utf8Strogo(d.subarray(5)); } catch (x) {
          throw badZip('Corrupt unicode path extra field (0x7075): invalid utf-8 bytes');
        }
        if (u) z.imya = chistoeImya(u);
      }
    }
    e = e.subarray(ln + 4);
  }
}

/** Конец центрального каталога, как _EndRecData: сперва без комментария, затем поиск в последних 64 КБ. */
function konecKataloga(buf) {
  if (buf.length < 22) return null;
  let e = buf.length - 22;
  if (buf.readUInt32LE(e) === 0x06054b50 && buf.readUInt16LE(e + 20) === 0) return e;
  const nachalo = Math.max(buf.length - 65536 - 22, 0);
  e = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]), buf.length - 1);
  if (e < nachalo || e < 0) return null;
  if (buf.length - e < 22) return null;
  return e;
}

/** Разбор архива: { imena: namelist(), zapisi: Map имя → запись (последняя с этим именем), buf }. */
function zipRazobrat(buf) {
  const e = konecKataloga(buf);
  if (e === null) throw badZip('File is not a zip file');
  if (e >= 20 && buf.readUInt32LE(e - 20) === 0x07064b50) throw new Error('zip64 не поддержан');
  const razmerKat = buf.readUInt32LE(e + 12), smeshchKat = buf.readUInt32LE(e + 16);
  const concat = e - razmerKat - smeshchKat;
  const startDir = smeshchKat + concat;
  if (startDir < 0) throw badZip('Bad offset for central directory');
  const kat = buf.subarray(startDir, startDir + razmerKat);
  const imena = [], spisok = [], zapisi = new Map();
  let p = 0;
  while (p < razmerKat) {
    if (kat.length - p < 46) throw badZip('Truncated central directory');
    if (kat.readUInt32LE(p) !== 0x02014b50) throw badZip('Bad magic number for central directory');
    const flag = kat.readUInt16LE(p + 8), metod = kat.readUInt16LE(p + 10), crc = kat.readUInt32LE(p + 16);
    const szhat = kat.readUInt32LE(p + 20), dlI = kat.readUInt16LE(p + 28), dlD = kat.readUInt16LE(p + 30);
    const dlK = kat.readUInt16LE(p + 32), smeshch = kat.readUInt32LE(p + 42), versiya = kat.readUInt8(p + 6);
    const razmer = kat.readUInt32LE(p + 24);
    const bImeni = kat.subarray(p + 46, p + 46 + dlI);
    const iskhodnoe = imyaIz(bImeni, flag);
    const z = { imya: chistoeImya(iskhodnoe), iskhodnoe, flag, metod, crc, szhat, razmer, smeshch, konec: null };
    if (versiya > 63) throw new Error('zip file version ' + (versiya / 10).toFixed(1));
    dopPolya(kat.subarray(p + 46 + dlI, p + 46 + dlI + dlD), z, crc32(bImeni));
    z.smeshch = smeshch + concat;
    imena.push(z.imya);
    spisok.push(z);
    zapisi.set(z.imya, z);
    p += 46 + dlI + dlD + dlK;
  }
  let konec = startDir;  // конец каждой записи — начало следующей (проверка перекрытия, Python 3.12+)
  for (const z of spisok.slice().sort((a, b) => a.smeshch - b.smeshch).reverse()) {
    z.konec = konec;
    konec = z.smeshch;
  }
  return { imena, zapisi, buf };
}

/** ZipFile.read(imya). */
function zipProchitat(arh, imya) {
  const z = arh.zapisi.get(imya);
  if (!z) throw new PyError('KeyError', prepr('There is no item named ' + prepr(imya) + ' in the archive'));
  const b = arh.buf;
  if (b.length - z.smeshch < 30 || z.smeshch < 0) throw badZip('Truncated file header');
  if (b.readUInt32LE(z.smeshch) !== 0x04034b50) throw badZip('Bad magic number for file header');
  const lflag = b.readUInt16LE(z.smeshch + 6), dlI = b.readUInt16LE(z.smeshch + 26), dlD = b.readUInt16LE(z.smeshch + 28);
  const bLimya = b.subarray(z.smeshch + 30, z.smeshch + 30 + dlI);
  if (z.flag & 0x20) throw new Error('compressed patched data (flag bit 5)');
  if (z.flag & 0x40) throw new Error('strong encryption (flag bit 6)');
  if (imyaIz(bLimya, lflag) !== z.iskhodnoe) {
    throw badZip('File name in directory ' + prepr(z.iskhodnoe) + ' and header ' + bytesRepr(bLimya) + ' differ.');
  }
  const nachalo = z.smeshch + 30 + dlI + dlD;
  if (z.konec !== null && nachalo + z.szhat > z.konec) {
    if (z.konec !== z.smeshch) throw badZip('Overlapped entries: ' + prepr(z.iskhodnoe) + ' (possible zip bomb)');
  }
  if (z.flag & 0x1) throw new Error('File ' + prepr(imya) + ' is encrypted, password required for extraction');
  if (z.metod !== 0 && z.metod !== 8) throw new Error('That compression method is not supported');
  if (nachalo + z.szhat > b.length) throw new Error('EOFError: обрезанная запись ' + z.imya);  // у Python — EOFError
  const dannye = b.subarray(nachalo, nachalo + z.szhat);
  // обрезанный поток deflate Python дочитывает, сколько есть, и падает на CRC — так же: без ошибки конца потока
  const out = z.metod === 0 ? Buffer.from(dannye)
    : zlib.inflateRawSync(dannye, { finishFlush: zlib.constants.Z_SYNC_FLUSH });
  if (crc32(out) !== z.crc) throw badZip('Bad CRC-32 for file ' + prepr(z.imya));
  return out;
}

function utf8Strogo(b) {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(b);
  } catch (e) {
    throw new PyError('UnicodeDecodeError', "'utf-8' codec can't decode bytes");
  }
}

// ---------------------------------------------------------------- источник

function _iz_xml(xml, abzac) {
  xml = xml.split(abzac).join('\n');
  return unescape(xml.replace(/<[^>]+>/g, ''));
}

/** os.path.splitext (ntpath / posixpath): точки в начале имени — не расширение. */
function splitext(p) {
  const sep = Math.max(p.lastIndexOf('/'), WIN ? p.lastIndexOf('\\') : -1);
  const tochka = p.lastIndexOf('.');
  if (tochka > sep) {
    for (let i = sep + 1; i < tochka; i++) if (p[i] !== '.') return [p.slice(0, tochka), p.slice(tochka)];
  }
  return [p, ''];
}

function chitatFayl(put) {
  try {
    return fs.readFileSync(put);
  } catch (e) {
    throw new PyError('OSError', String(e && e.message));
  }
}

const NOMER_SLAYDA = re.compile(String.raw`ppt/slides/slide\d+\.xml$`);

function prochitat(put) {
  const rassh = splitext(put)[1].toLowerCase();
  if (rassh === '.txt' || rassh === '.md') {
    const t = new TextDecoder('utf-8', { fatal: false, ignoreBOM: true }).decode(chitatFayl(put));
    return t.replace(/\r\n?/g, '\n');
  }
  const arh = zipRazobrat(chitatFayl(put));
  if (rassh === '.docx') return _iz_xml(utf8Strogo(zipProchitat(arh, 'word/document.xml')), '</w:p>');
  const slaydy = arh.imena.filter((n) => NOMER_SLAYDA.match(n))
    .map((n) => [n, Number(re.findall(String.raw`\d+`, n)[0])])
    .sort((a, b) => a[1] - b[1]).map(([n]) => n);
  return slaydy.map((n) => _iz_xml(utf8Strogo(zipProchitat(arh, n)), '</a:p>')).join('\n\n');
}

const LOVIM = new Set(['OSError', 'KeyError', 'BadZipFile', 'UnicodeDecodeError']);
const KRAYA = ' .,:;—-';

function sobrat(soobshchenie, papka) {
  const t = pbool(soobshchenie) ? soobshchenie : '';
  if (typeof t !== 'string') throw new PyError('TypeError', "expected string or bytes-like object, got '" + _py.tip(t) + "'");
  const m = PUT.search(t);
  if (!m) return [soobshchenie, null];
  const put = m.group(1);
  const polnyy = ospath.isabs(put) ? put : ospath.join(papka, put);
  const ostatok = str.strip(soobshchenie.slice(0, m.start()) + soobshchenie.slice(m.end()), KRAYA);
  if (dlina(ostatok) > 15 && !ospath.isfile(polnyy)) {
    return [soobshchenie, null];  // путь посреди рассказа, а файла нет — это рассказ, не ссылка (заметка Кими 04.12)
  }
  if (put.toLowerCase().endsWith('.pdf')) {
    return [null, 'PDF я не читаю. Пришлите файл .docx, .pptx, .txt или .md — или вставьте текст сообщением.'];
  }
  if (!ospath.isfile(polnyy)) {
    return [null, 'Не нашёл файл «' + put + '». Пришлите полный путь к нему или вставьте текст сообщением.'];
  }
  let tekst;
  try {
    tekst = prochitat(polnyy);
  } catch (e) {
    if (!e || !LOVIM.has(e.pyType)) throw e;
    return [null, 'Не смог прочитать файл «' + put + '». Вставьте текст сообщением.'];
  }
  return [dlina(ostatok) > 15 ? ostatok + '\n\n' + tekst : tekst, null];
}

function _norm(t) {
  t = pstroka(pbool(t) ? t : '', 'lower').toLowerCase().split('ё').join('е');
  t = t.replace(/[«»“”„"'`]/g, '');
  return str.strip(re.sub(String.raw`\s+`, ' ', t), ' .,;:!?—-');
}

function est_tsitata(tsitata, tekst) {
  const n = _norm(tsitata);
  return dlina(n) >= 2 && _norm(tekst).includes(n);
}

module.exports = { PUT, _iz_xml, prochitat, sobrat, _norm, est_tsitata };
// zip и html.unescape Python — их берёт и kblib/base.cjs (чтение docx, pptx, xlsx базы знаний): одно правило, не копия.
// unescape — html.unescape из sovm (html.cjs), своей таблицы здесь нет.
module.exports._zip = { zipRazobrat, zipProchitat, utf8Strogo, unescape };
