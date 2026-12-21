'use strict';
// Моды GM Copilot на JS — перенос modlib.py (эталон — он; устройство посылки и стоящего мода описано в его начале).
// Те же имена функций, те же тексты отказов, те же файлы. Словари Python здесь — Map (отпечатки, куски) или объект
// с порядком ключей sovm (MOD.json, settings.json, profil.json — как их читает json.loads). Отличия от Python —
// намеренные и записаны у функций: входы мода — программы .cjs (vhody), загрузчик свода — bllib/svod.cjs
// (proverit_svod), архив мода — те же файлы, но сжатые zlib Node (байты zip другие, части те же).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');

// sovm: в пакете — рядом (tools/sovm/, кладёт сборка), в исходниках — co-cpo/backlog/js/sovm/
const SOVM = [path.join(__dirname, 'sovm', 'sovm.cjs'), path.join(__dirname, '..', '..', '..', 'js', 'sovm', 'sovm.cjs')];
const sovm = require(SOVM.find((p) => fs.existsSync(p)) || SOVM[0]);
const { PyError, PyFloat, pyStr, pyRepr, json, re, str } = sovm;

const RX_IMYA = re.compile('^[a-z][a-z0-9-]{1,30}$');
const RX_STROKA = re.compile('^([0-9a-f]{64})  (\\S.*)$');
const RX_KUSOK = re.compile('<!-- profil:(\\w+) -->');
const RX_SPISOK = re.compile('^[a-z][a-z0-9_-]*$');
const RX_PROFIL = re.compile('^[a-z][a-z0-9_-]{0,30}$');
const RX_CIFRY = re.compile('\\d+');
const POSYLKA = 'gm-copilot-mod-';
const OPISANIE = 'MOD.sha256';
const MUSOR = ['.ds_store', 'thumbs.db', 'desktop.ini'];  // системные файлы, которые кладут Finder и Проводник
const SLUZHEBNYE = ['launch', 'integrity', 'modlib', 'permissions'];  // модули ядра — не входы
const ZAPRET = ['mods', 'skills', 'python.txt', 'checksums.sha256', 'version', 'backlog/settings.json'];  // не место мода
const VHOD = '.cjs';  // программа входа мода на JS (в modlib.py — .py)

/** Посылка или стоящий мод не в том виде: что сказать человеку. В Python — подкласс ValueError. */
class ModError extends PyError {
  constructor(msg) { super('ModError', msg); }
}

// ---------------------------------------------------------------- поведение Python, которого нет в sovm

const WIN = process.platform === 'win32';
const SEP = WIN ? '\\' : '/';

// os.path.join без нормализации (ntpath / posixpath): 'a/b' + 'c' → 'a/b\c' на Windows, как у Python
function splitroot(p) {
  if (!WIN) return ['', p.startsWith('/') ? '/' : '', p.startsWith('/') ? p.slice(1) : p];
  const s = p.replace(/\//g, '\\');
  if (s.startsWith('\\\\')) {
    const i = s.indexOf('\\', 2);
    const j = i < 0 ? -1 : s.indexOf('\\', i + 1);
    if (j < 0) return [p, '', ''];
    return [p.slice(0, j), p.slice(j, j + 1), p.slice(j + 1)];
  }
  if (s[0] === '\\') return ['', p.slice(0, 1), p.slice(1)];
  if (s[1] === ':') return s[2] === '\\' ? [p.slice(0, 2), p.slice(2, 3), p.slice(3)] : [p.slice(0, 2), '', p.slice(2)];
  return ['', '', p];
}
function pjoin(a, ...chasti) {
  if (!WIN) {
    let out = a;
    for (const b of chasti) {
      if (b.startsWith('/')) out = b;
      else if (!out || out.endsWith('/')) out += b;
      else out += '/' + b;
    }
    return out;
  }
  let [rd, rr, rp] = splitroot(a);
  for (const p of chasti) {
    const [pd, pr, pp] = splitroot(p);
    if (pr) {
      if (pd || !rd) rd = pd;
      rr = pr; rp = pp; continue;
    } else if (pd && pd !== rd) {
      if (pd.toLowerCase() !== rd.toLowerCase()) { rd = pd; rr = pr; rp = pp; continue; }
      rd = pd;
    }
    if (rp && !'\\/'.includes(rp[rp.length - 1])) rp += '\\';
    rp += pp;
  }
  if (rp && !rr && rd && !':\\/'.includes(rd[rd.length - 1])) return rd + '\\' + rp;
  return rd + rr + rp;
}
function pbasename(p) {
  if (WIN) p = splitroot(p)[0] && p[1] === ':' ? p.slice(2) : p;
  const i = Math.max(p.lastIndexOf('/'), WIN ? p.lastIndexOf('\\') : -1);
  return p.slice(i + 1);
}
function isdir(p) { try { return fs.statSync(p).isDirectory(); } catch (e) { return false; } }
function isfile(p) { try { return fs.statSync(p).isFile(); } catch (e) { return false; } }
function exists(p) { try { fs.statSync(p); return true; } catch (e) { return false; } }
// sorted(os.listdir(p)): порядок по кодовым точкам
function listdirSorted(p) { return fs.readdirSync(p).sort(json.cmpCodepoints); }
const sortCp = (arr) => arr.slice().sort(json.cmpCodepoints);
const prefixLower = (s) => s.toLowerCase();

// ошибка, которую Python поймал бы как OSError (ошибки fs Node: errno + code)
function isOSError(e) { return !!e && typeof e.code === 'string' && typeof e.errno === 'number'; }
// except ValueError: ModError, разбор json, неверный UTF-8, строка отпечатков
function isValueError(e) {
  return e instanceof ModError || (e instanceof PyError &&
    ['ValueError', 'JSONDecodeError', 'UnicodeDecodeError'].includes(e.pyType));
}
/** except (OSError, ValueError) — как в modlib.py и у тех, кто его зовёт */
function osIliZnachenie(e) { return isOSError(e) || isValueError(e); }

// bytes.decode('utf-8'): неверные байты — ошибка, BOM остаётся символом
const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
function chitatTekst(p) {
  const buf = fs.readFileSync(p);
  try { return UTF8.decode(buf); } catch (e) { throw new PyError('UnicodeDecodeError', "'utf-8' codec can't decode bytes"); }
}
// str.splitlines()
const RX_KONEC = /\r\n|[\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/;
function splitlines(t) {
  const out = t.split(RX_KONEC);
  if (out[out.length - 1] === '') out.pop();
  return out;
}
// str(x) для проверки описания: str() Python, списки и словари — их repr
function pyStrVse(v) {
  if (Array.isArray(v)) return '[' + v.map(pyReprVse).join(', ') + ']';
  if (v instanceof Map) return '{' + [...v].map(([k, x]) => pyReprVse(k) + ': ' + pyReprVse(x)).join(', ') + '}';
  if (v !== null && typeof v === 'object' && !(v instanceof PyFloat)) {
    return '{' + json.orderedKeys(v).map((k) => pyReprVse(k) + ': ' + pyReprVse(v[k])).join(', ') + '}';
  }
  return pyStr(v);
}
function pyReprVse(v) { return typeof v === 'string' ? pyRepr(v) : pyStrVse(v); }
// истинность значения по Python
function pyBool(v) {
  if (v === null || v === undefined || v === false || v === '') return false;
  if (typeof v === 'number') return v !== 0;
  if (typeof v === 'bigint') return v !== 0n;
  if (v instanceof PyFloat) return v.v !== 0;
  if (Array.isArray(v)) return v.length > 0;
  if (v instanceof Map || v instanceof Set) return v.size > 0;
  if (typeof v === 'object') return json.orderedKeys(v).length > 0;
  return true;
}
const isDict = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && !(v instanceof PyFloat) &&
  !(v instanceof Map) && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);
const own = (d, k) => Object.prototype.hasOwnProperty.call(d, k);
// dict.get(k, def)
function get(d, k, def) { return own(d, k) ? d[k] : def; }
// d[k] = v с порядком вставки, как у dict
function put(d, k, v) {
  const por = d[json.ORDER] ? d[json.ORDER] : json.orderedKeys(d);
  if (!own(d, k)) por.push(k);
  Object.defineProperty(d, k, { value: v, enumerable: true, writable: true, configurable: true });
  json.setOrder(d, por);
  return d;
}
function pop(d, k) {
  if (!own(d, k)) return;
  const por = json.orderedKeys(d).filter((x) => x !== k);
  delete d[k];
  json.setOrder(d, por);
}
// dict(d): копия с тем же порядком
function copyDict(d) {
  const out = json.setOrder({}, []);
  for (const k of json.orderedKeys(d)) put(out, k, d[k]);
  return out;
}
// int() десятичных цифр Юникода (\d Python берёт любые Nd): у каждой цифры свой ряд из десяти, от нуля
const RX_ND = /^\p{Nd}$/u;
function intCifr(s) {
  let n = 0n;
  for (const ch of s) {
    let cp = ch.codePointAt(0);
    let nachalo = cp;
    while (nachalo > 0 && RX_ND.test(String.fromCodePoint(nachalo - 1))) nachalo--;
    n = n * 10n + BigInt((cp - nachalo) % 10);
  }
  return n;
}
function cmpTuple(a, b) {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  return a.length === b.length ? 0 : (a.length < b.length ? -1 : 1);
}
// срез строки по кодовым точкам: s[:n]
const srez = (s, n) => [...s].slice(0, n).join('');
const fmt = (shablon, ...v) => { let i = 0; return shablon.replace(/%s/g, () => pyStrVse(v[i++])); };

// ---------------------------------------------------------------- стоящие моды

function musor(f) {
  return MUSOR.includes(f.toLowerCase()) || f.startsWith('._') || f.endsWith('.pyc');
}

function mods_dir(koren) {
  return pjoin(koren, 'mods');
}

function _json(p) {
  return json.loads(chitatTekst(p), { floats: 'tag' });
}

function proverit_opisanie(m, gde) {
  if (!isDict(m) || !RX_IMYA.match(pyStrVse(get(m, 'имя', '')))) {
    throw new ModError(fmt('%s: в MOD.json нет имени мода латиницей (a-z, цифры, дефис)', gde));
  }
  for (const k of ['входы', 'навыки']) {
    const v = get(m, k, []);
    if (!Array.isArray(v) || !v.every((x) => RX_SPISOK.match(pyStrVse(x)))) {
      throw new ModError(fmt('%s: «%s» в MOD.json — список имён латиницей', gde, k));
    }
  }
  const prof = get(m, 'профиль', null);
  if (prof !== null && !RX_PROFIL.match(pyStrVse(prof))) {
    throw new ModError(fmt('%s: «профиль» в MOD.json — имя латиницей или null', gde));
  }
  return m;
}

/** Стоящие моды: [MOD.json + 'papka'], по имени; krome — имя, которое не читать (его заменяет посылка).
 * Испорченный MOD.json — ModError. */
function mody(koren, krome = null) {
  const out = [];
  const d = mods_dir(koren);
  if (!isdir(d)) return out;
  for (const imya of listdirSorted(d)) {
    const p = pjoin(d, imya, 'MOD.json');
    if (imya === krome || !isdir(pjoin(d, imya)) || !fs.readdirSync(pjoin(d, imya)).length) continue;
    if (!isfile(p)) throw new ModError(fmt('мод %s: нет MOD.json', imya));
    let m;
    try {
      m = proverit_opisanie(_json(p), fmt('мод %s', imya));
    } catch (e) {
      if (!osIliZnachenie(e)) throw e;
      throw new ModError(e instanceof ModError ? e.message : fmt('мод %s: MOD.json не читается', imya));
    }
    if (m['имя'] !== imya) throw new ModError(fmt('мод %s: в MOD.json другое имя (%s)', imya, m['имя']));
    put(m, 'papka', pjoin(d, imya));
    out.push(m);
  }
  return out;
}

/** Map {путь: sha256} из файла отпечатков; строка не той формы — ValueError. */
function chitat_otpechatki(p) {
  const stroki = splitlines(chitatTekst(p));
  const out = new Map();
  for (const s of stroki) {
    if (str.strip(s)) {
      const m = RX_STROKA.match(s);
      if (!m) throw new PyError('ValueError', 'строка отпечатков не той формы');
      out.set(m.group(2), m.group(1));
    }
  }
  return out;
}

/** Отпечатки файлов мода в gm-copilot/; нет файла или он испорчен — ModError (мод без отпечатков — сломан). */
function otpechatki_moda(m) {
  try {
    return chitat_otpechatki(pjoin(m.papka, 'CHECKSUMS.sha256'));
  } catch (e) {
    if (!osIliZnachenie(e)) throw e;
    throw new ModError(fmt('мод %s: нет или испорчен CHECKSUMS.sha256', m['имя']));
  }
}

/** Отпечатки всех стоящих модов вместе: Map {путь от gm-copilot/: sha256}. */
function otpechatki(koren) {
  const out = new Map();
  for (const m of mody(koren)) for (const [k, v] of otpechatki_moda(m)) out.set(k, v);
  return out;
}

/** Программы, которые зовут навыки стоящих модов: только их собственные программы, не модули ядра.
 * Отличие от modlib.py: программа входа — backlog/tools/<вход>.cjs (там — .py): ядро на JS зовёт только JS. */
function vhody(koren) {
  try {
    const out = [];
    for (const m of mody(koren)) {
      const otp = otpechatki_moda(m);
      for (const v of get(m, 'входы', [])) {
        if (!SLUZHEBNYE.includes(v) && otp.has('backlog/tools/' + v + VHOD)) out.push(v);
      }
    }
    return out;
  } catch (e) {
    if (e instanceof ModError) return [];
    throw e;
  }
}

function sha_fayla(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

// sorted(otp.items()) — по пути
function poryadok(otp) {
  const pary = otp instanceof Map ? [...otp.entries()] : json.orderedKeys(otp).map((k) => [k, otp[k]]);
  return pary.sort((a, b) => json.cmpCodepoints(a[0], b[0]));
}

/** Расхождения файлов с отпечатками: [строка]. */
function _sverit(koren_otp, otp, chto) {
  const out = [];
  for (const [rel, h] of poryadok(otp)) {
    const p = pjoin(koren_otp, ...rel.split('/'));
    if (!isfile(p)) out.push(fmt('%s %s — нет файла', chto, rel));
    else if (sha_fayla(p) !== h) out.push(fmt('%s %s — изменён', chto, rel));
  }
  return out;
}

/** Свод профиля — загрузчиком ядра против правил ядра: '' или что не так. Загрузчика или правил ядра нет
 * (исходники, тесты) — ''. put — файл свода, если он ещё не на месте (в посылке).
 * Отличие от modlib.py: загрузчик — backlog/tools/bllib/svod.cjs с классом Svod (там — svod.py): new Svod(core,
 * profil) бросает, если свод не годится. Пока svod.cjs нет в пакете, свод не проверяется (как без svod.py). */
function proverit_svod(koren, profil, put_ = null) {
  const svod = pjoin(koren, 'backlog', 'tools', 'bllib', 'svod.cjs');
  const core = pjoin(koren, 'backlog', 'rules', 'core.json');
  if (!(isfile(svod) && isfile(core))) return '';
  try {
    const polnyy = path.resolve(svod);
    delete require.cache[polnyy];  // как spec_from_file_location: загрузчик читается заново
    const sv = require(polnyy);
    new sv.Svod(_json(core), _json(put_ || pjoin(koren, 'backlog', 'rules', profil + '.json')));
  } catch (e) {  // любой отказ загрузчика: свод не годится, сказать, а не упасть
    const tekst = srez(String(e && e.message !== undefined ? e.message : e), 120);
    return fmt('свод rules/%s.json не принимается ядром (%s)', profil,
      tekst || (e && (e.pyType || e.name || (e.constructor && e.constructor.name))) || 'Error');
  }
  return '';
}

/** Что не так со стоящими модами и активным профилем: [строка]; пусто — всё цело. */
function problemy(koren, profil = true) {
  let vse;
  try {
    vse = mody(koren);
  } catch (e) {
    if (e instanceof ModError) return [e.message];
    throw e;
  }
  let out = [];
  for (const m of vse) {
    let otp;
    try {
      otp = otpechatki_moda(m);
    } catch (e) {
      if (!(e instanceof ModError)) throw e;
      out.push(e.message);
      continue;
    }
    if (pyBool(get(m, 'профиль', null)) && !otp.has(fmt('backlog/rules/%s.json', m['профиль']))) {
      out.push(fmt('мод %s: свод rules/%s.json не в его отпечатках', m['имя'], m['профиль']));
    }
    out = out.concat(_sverit(koren, otp, fmt('мод %s: файл', m['имя'])));
    let opis;
    try {
      opis = chitat_otpechatki(pjoin(m.papka, OPISANIE));
    } catch (e) {
      if (!osIliZnachenie(e)) throw e;
      out.push(fmt('мод %s: нет или испорчен %s', m['имя'], OPISANIE));
      continue;
    }
    out = out.concat(_sverit(m.papka, opis, fmt('мод %s: файл', m['имя'])));
  }
  if (!profil) return out;
  const prof = aktivnyy(koren);
  if (isfile(settings_path(koren)) && _settings(koren) === null) {
    out.push('backlog/settings.json не читается');
  } else if (prof && prof !== 'standalone') {
    const m = mod_profilya(koren, prof);
    if (!m) {
      out.push(fmt('backlog/settings.json называет профиль «%s», а мода с ним нет', prof));
    } else if (!out.length) {
      const osh = proverit_svod(koren, prof);
      if (osh) out.push(fmt('мод %s: %s', m['имя'], osh));
    }
  }
  return out;
}

function settings_path(koren) {
  return pjoin(koren, 'backlog', 'settings.json');
}

function _settings(koren) {
  let d;
  try {
    d = _json(settings_path(koren));
  } catch (e) {
    if (osIliZnachenie(e)) return null;
    throw e;
  }
  return isDict(d) ? d : null;
}

/** Профиль из settings.json или null. */
function aktivnyy(koren) {
  const d = _settings(koren);
  const p = d && pyBool(d) ? get(d, 'profil', null) : null;
  return typeof p === 'string' ? p : null;
}

/** Активный профиль после установки: названный — если такой мод стоит; прежний — если его мод на месте;
 * иначе — первый мод со сводом; модов со сводом нет — профиля нет. Прочие ключи settings.json сохраняются.
 * → профиль или null. */
function vybrat_profil(koren, zhelaemyy = null) {
  const sProfilem = mody(koren).filter((m) => pyBool(get(m, 'профиль', null)));
  const est = new Set(sProfilem.map((m) => m['профиль']));
  const prof = est.has(zhelaemyy) ? zhelaemyy : est.has(aktivnyy(koren)) ? aktivnyy(koren) :
    (sProfilem.length ? sProfilem[0]['профиль'] : null);
  const p = settings_path(koren);
  const s = _settings(koren);
  const d = s && pyBool(s) ? copyDict(s) : json.setOrder({}, []);
  if (prof) put(d, 'profil', prof);
  else pop(d, 'profil');
  if (pyBool(d)) {
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, json.dumps(d, { ensureAscii: false }) + '\n', 'utf8');
  } else if (isfile(p)) {
    fs.unlinkSync(p);
  }
  return prof;
}

function mod_profilya(koren, profil) {
  try {
    return mody(koren).find((m) => pyBool(profil) && get(m, 'профиль', null) === profil) || null;
  } catch (e) {
    if (e instanceof ModError) return null;
    throw e;
  }
}

function _kuski_moda(m, navyk) {
  let d;
  try {
    d = _json(pjoin(m.papka, 'profil.json'));
  } catch (e) {
    if (osIliZnachenie(e)) return new Map();
    throw e;
  }
  const v = isDict(d) ? get(d, navyk, {}) : {};
  const out = new Map();
  if (isDict(v)) for (const k of json.orderedKeys(v)) if (typeof v[k] === 'string') out.set(k, v[k]);
  return out;
}

/** Куски для навыка ядра: Map {кусок: текст}. Модули без профиля («Кисть») дают свои куски всегда; мод активного
 * профиля — поверх. */
function kuski(koren, navyk, profil = null) {
  let bez;
  try {
    bez = mody(koren).filter((m) => !pyBool(get(m, 'профиль', null)));
  } catch (e) {
    if (!(e instanceof ModError)) throw e;
    bez = [];
  }
  const out = new Map();
  for (const m of bez) for (const [k, t] of _kuski_moda(m, navyk)) out.set(k, t);
  const m = mod_profilya(koren, profil !== null && profil !== undefined ? profil : aktivnyy(koren));
  if (m) for (const [k, t] of _kuski_moda(m, navyk)) out.set(k, t);
  return out;
}

/** Места <!-- profil:x --> → кусок мода или пусто. kuski_navyka — Map или объект. */
function otrisovat(tekst, kuski_navyka) {
  const vzyat = (k) => {
    if (kuski_navyka instanceof Map) return kuski_navyka.has(k) ? kuski_navyka.get(k) : '';
    return own(kuski_navyka, k) ? kuski_navyka[k] : '';
  };
  return RX_KUSOK.sub((mm) => vzyat(mm.group(1)), tekst);
}

// ---------------------------------------------------------------- посылка

/** → [[папки посылок], [что похоже на мод, но посылкой не стало]]. Посылка — gm-copilot-mod-<имя>/ с MOD.json рядом
 * с установщиком или на уровень глубже. */
function posylki(papka) {
  let imena;
  try {
    imena = listdirSorted(papka);
  } catch (e) {
    if (isOSError(e)) return [[], []];
    throw e;
  }
  const out = [];
  const ne = [];
  for (const x of imena) {
    const p = pjoin(papka, x);
    const xl = prefixLower(x);
    if (xl.startsWith(POSYLKA) && xl.endsWith('.zip') && isfile(p)) {
      if (!imena.some((y) => prefixLower(y).startsWith(POSYLKA) && y !== x && isdir(pjoin(papka, y)) &&
          xl.startsWith(prefixLower(y)))) {
        ne.push(x);  // архив положили, но не распаковали
      }
      continue;
    }
    if (!xl.startsWith(POSYLKA) || !isdir(p)) continue;
    if (isfile(pjoin(p, 'MOD.json'))) {
      out.push(p);
      continue;
    }
    const vnutri = listdirSorted(p).filter((y) => prefixLower(y).startsWith(POSYLKA) && isfile(pjoin(p, y, 'MOD.json')))
      .map((y) => pjoin(p, y));
    if (vnutri.length) out.push(...vnutri);
    else ne.push(x);
  }
  return [out, ne];
}

/** Путь из отпечатков: прямые слэши, без «..», «.», диска и обратных слэшей; korni — разрешённые начала. */
function _rel_ok(rel, korni = null) {
  const chasti = rel.split('/');
  if (rel.includes('\\') || rel.includes(':') || rel.startsWith('/') || chasti.some((c) => c === '' || c === '.' || c === '..')) {
    return false;
  }
  return korni === null || korni === undefined || korni.includes(chasti[0]);
}

function _zapreshchen(rel) {
  const r = str.casefold(rel);
  return ZAPRET.some((z) => r === z || r.startsWith(z + '/'));
}

/** → [MOD.json, Map {путь в gm-copilot: sha}, Map {путь в посылке: sha}] или ModError. */
function proverit_posylku(posylka) {
  const imyaP = pbasename(posylka);
  let m;
  try {
    m = proverit_opisanie(_json(pjoin(posylka, 'MOD.json')), imyaP);
  } catch (e) {
    if (e instanceof ModError) throw e;
    if (osIliZnachenie(e)) throw new ModError(fmt('%s: MOD.json не читается', imyaP));
    throw e;
  }
  let otp, opis;
  try {
    otp = chitat_otpechatki(pjoin(posylka, 'CHECKSUMS.sha256'));
    opis = chitat_otpechatki(pjoin(posylka, OPISANIE));
  } catch (e) {
    if (!osIliZnachenie(e)) throw e;
    throw new ModError(fmt('%s: нет или испорчены отпечатки (CHECKSUMS.sha256, %s)', imyaP, OPISANIE));
  }
  for (const rel of otp.keys()) {
    if (!_rel_ok(rel) || _zapreshchen(rel)) throw new ModError(fmt('%s: путь «%s» вне места мода', imyaP, rel));
  }
  const navyki = get(m, 'навыки', []);
  for (const rel of opis.keys()) {
    const ch = rel.split('/');
    if (!_rel_ok(rel) || !(rel === 'MOD.json' || rel === 'profil.json' || (
      ch.length >= 3 && ch[0] === 'skills' && navyki.includes(ch[1])))) {
      throw new ModError(fmt('%s: путь «%s» вне описания мода', imyaP, rel));
    }
  }
  if (!opis.has('MOD.json')) throw new ModError(fmt('%s: MOD.json не в отпечатках', imyaP));
  for (const imya of navyki) {
    if (!opis.has(fmt('skills/%s/SKILL.md', imya))) {
      throw new ModError(fmt('%s: навык %s объявлен, но его нет в посылке', imyaP, imya));
    }
  }
  const plohie = _sverit(pjoin(posylka, 'files'), otp, 'файл').concat(_sverit(posylka, opis, 'файл'));
  if (plohie.length) throw new ModError(fmt('%s: %s', imyaP, plohie.slice(0, 3).join('; ')));
  return [m, otp, opis];
}

// os.path.realpath без строгости: существующая часть пути — настоящая, остаток дописывается
function realpath(p) {
  let abs = path.resolve(p);
  const hvost = [];
  for (;;) {
    try {
      const r = fs.realpathSync.native(abs);
      return hvost.length ? path.join(r, ...hvost.reverse()) : r;
    } catch (e) {
      const vyshe = path.dirname(abs);
      if (vyshe === abs) return path.resolve(p);
      hvost.push(path.basename(abs));
      abs = vyshe;
    }
  }
}
const normcase = (p) => (WIN ? p.replace(/\//g, '\\').toLowerCase() : p);

function _vnutri(koren, cel) {
  const k = normcase(realpath(koren));
  const c = normcase(realpath(cel));
  return c.startsWith(k + SEP);
}

// shutil.copyfile: только содержимое (атрибуты и время не переносятся)
function copyfile(iz, v) {
  fs.writeFileSync(v, fs.readFileSync(iz));
}

/** Поставить мод из посылки в пакет gm-copilot/ (koren). → [MOD.json, [удалённые пути]]. */
function postavit_posylku(posylka, koren, yadro = null) {
  const [m, otp, opis] = proverit_posylku(posylka);
  if (pyBool(yadro) && pyBool(get(m, 'ядро', null)) && cmpTuple(_versiya(yadro), _versiya(m['ядро'])) < 0) {
    throw new ModError(fmt('мод %s нужен GM Copilot не ниже %s, а стоит %s — поставьте новое ядро', m['имя'], m['ядро'], yadro));
  }
  const prof = get(m, 'профиль', null);
  if (pyBool(prof)) {  // свод профиля — в посылке и принимается ядром
    const rel = fmt('backlog/rules/%s.json', prof);
    if (!otp.has(rel)) throw new ModError(fmt('мод %s: свода rules/%s.json нет в посылке', m['имя'], prof));
    const osh = proverit_svod(koren, prof, pjoin(posylka, 'files', 'backlog', 'rules', prof + '.json'));
    if (osh) throw new ModError(fmt('мод %s: %s', m['имя'], osh));
  }
  let yadra = new Set();
  try {
    yadra = new Set([...chitat_otpechatki(pjoin(koren, 'CHECKSUMS.sha256')).keys()]
      .filter((x) => x.startsWith('skills/')).map((x) => x.split('/')[1]));
  } catch (e) {
    if (!osIliZnachenie(e)) throw e;
  }
  const zanyaty = sortCp([...new Set(get(m, 'навыки', []))].filter((x) => yadra.has(x)));
  if (zanyaty.length) throw new ModError(fmt('мод %s: навыки %s называются как навыки ядра', m['имя'], zanyaty.join(', ')));
  const reg = pjoin(mods_dir(koren), m['имя']);
  let stoit;
  try {
    stoit = _json(pjoin(reg, 'MOD.json'));
  } catch (e) {
    if (!osIliZnachenie(e)) throw e;
    stoit = null;
  }
  const nastroyka = (d) => get(d, 'источник', null) === 'настройка';
  if (isDict(stoit) && nastroyka(stoit) !== nastroyka(m)) {
    throw new ModError(fmt('мод с именем %s уже стоит, но это другой мод (%s) — его не заменяю', m['имя'],
      nastroyka(stoit) ? 'собран настройкой' : 'готовый'));
  }
  const chuzhie = new Set();
  const yadroOtp = pjoin(koren, 'CHECKSUMS.sha256');
  if (isfile(yadroOtp)) for (const x of chitat_otpechatki(yadroOtp).keys()) chuzhie.add(x);
  for (const drugoy of mody(koren, m['имя'])) for (const x of otpechatki_moda(drugoy).keys()) chuzhie.add(x);
  const chuzhieCf = new Set([...chuzhie].map(str.casefold));
  const stolk = sortCp([...otp.keys()].filter((x) => chuzhieCf.has(str.casefold(x))));
  if (stolk.length) {
    throw new ModError(fmt('мод %s хочет заменить файлы ядра или другого мода: %s', m['имя'], stolk.slice(0, 5).join(', ')));
  }
  for (const rel of otp.keys()) {
    if (!_vnutri(koren, pjoin(koren, ...rel.split('/')))) {
      throw new ModError(fmt('мод %s: путь «%s» ведёт за пределы gm-copilot', m['имя'], rel));
    }
  }
  let staroe;
  try {
    staroe = chitat_otpechatki(pjoin(reg, 'CHECKSUMS.sha256'));
  } catch (e) {
    if (!osIliZnachenie(e)) throw e;
    staroe = new Map();
  }
  const udaleny = [];
  for (const rel of sortCp([...staroe.keys()].filter((x) => !otp.has(x)))) {
    if (chuzhieCf.has(str.casefold(rel)) || !_rel_ok(rel) || _zapreshchen(rel)) continue;
    const p = pjoin(koren, ...rel.split('/'));
    if (isfile(p) && _vnutri(koren, p)) {
      fs.unlinkSync(p);
      udaleny.push(rel);
    }
  }
  for (const rel of otp.keys()) {
    const cel = pjoin(koren, ...rel.split('/'));
    fs.mkdirSync(path.dirname(cel), { recursive: true });
    copyfile(pjoin(posylka, 'files', ...rel.split('/')), cel);
  }
  if (isdir(reg)) fs.rmSync(reg, { recursive: true });
  fs.mkdirSync(reg, { recursive: true });
  for (const f of ['CHECKSUMS.sha256', OPISANIE]) copyfile(pjoin(posylka, f), pjoin(reg, f));
  for (const rel of opis.keys()) {
    const cel = pjoin(reg, ...rel.split('/'));
    fs.mkdirSync(path.dirname(cel), { recursive: true });
    copyfile(pjoin(posylka, ...rel.split('/')), cel);
  }
  put(m, 'papka', reg);
  return [m, udaleny];
}

/** Номер версии как кортеж: до четырёх чисел из строки, иначе [0n]. */
function _versiya(v) {
  const out = RX_CIFRY.findall(pyStrVse(v)).slice(0, 4).map(intCifr);
  return out.length ? out : [0n];
}

/** Map {путь: sha} для MOD.sha256: MOD.json, profil.json и файлы skills/<навык>/ — без мусора. Порядок — как у
 * os.walk: файлы папки, затем её папки вглубь, в порядке файловой системы. */
function otpechatki_opisaniya(papka, navyki) {
  const out = new Map();
  for (const f of ['MOD.json', 'profil.json']) {
    if (isfile(pjoin(papka, f))) out.set(f, sha_fayla(pjoin(papka, f)));
  }
  const obojti = (k, rel) => {
    let zapisi;
    try { zapisi = fs.readdirSync(k, { withFileTypes: true }); } catch (e) { return; }
    const papki = [];
    for (const z of zapisi) {
      const p = pjoin(k, z.name);
      if (isdir(p)) { if (z.name !== '__pycache__') papki.push(z.name); } else if (!musor(z.name)) {
        out.set(rel + '/' + z.name, sha_fayla(p));
      }
    }
    for (const d of papki) obojti(pjoin(k, d), rel + '/' + d);
  };
  for (const imya of navyki) obojti(pjoin(papka, 'skills', imya), 'skills/' + imya);
  return out;
}

// ---------------------------------------------------------------- zip, как пишет zipfile Python (ZIP_DEFLATED)

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// Архив целиком: [[путь файла, имя в архиве]] → Buffer. Заголовки — как у zipfile: версия 20, система 0 на Windows
// и 3 на прочих, флаг 0x800 для имени не латиницей, время изменения файла по местному времени, атрибуты из st_mode.
function sobratZip(fayly) {
  const lok = [];
  const kat = [];
  let smeshchenie = 0;
  for (const [iz, imya0] of fayly) {
    const st = fs.statSync(iz);
    const dannye = fs.readFileSync(iz);
    const imya = imya0.split(/[\\/]/).filter((c) => c && c !== '.').join('/');
    const t = st.mtime;
    if (t.getFullYear() < 1980) throw new PyError('ValueError', 'ZIP does not support timestamps before 1980');
    const dosdate = ((t.getFullYear() - 1980) << 9) | ((t.getMonth() + 1) << 5) | t.getDate();
    const dostime = (t.getHours() << 11) | (t.getMinutes() << 5) | Math.floor(t.getSeconds() / 2);
    const szhato = zlib.deflateRawSync(dannye);
    if (dannye.length * 1.05 > 0x7fffffff || smeshchenie > 0x7fffffff) {
      throw new PyError('ValueError', 'архив мода больше 2 ГБ — zip64 не поддержан');
    }
    const ascii = /^[\x00-\x7f]*$/.test(imya);
    const bimya = Buffer.from(imya, 'utf8');
    const flag = ascii ? 0 : 0x800;
    const crc = crc32(dannye);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(flag, 6); h.writeUInt16LE(8, 8);
    h.writeUInt16LE(dostime, 10); h.writeUInt16LE(dosdate, 12); h.writeUInt32LE(crc, 14);
    h.writeUInt32LE(szhato.length, 18); h.writeUInt32LE(dannye.length, 22); h.writeUInt16LE(bimya.length, 26);
    h.writeUInt16LE(0, 28);
    lok.push(h, bimya, szhato);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt8(20, 4); c.writeUInt8(WIN ? 0 : 3, 5); c.writeUInt16LE(20, 6);
    c.writeUInt16LE(flag, 8); c.writeUInt16LE(8, 10); c.writeUInt16LE(dostime, 12); c.writeUInt16LE(dosdate, 14);
    c.writeUInt32LE(crc, 16); c.writeUInt32LE(szhato.length, 20); c.writeUInt32LE(dannye.length, 24);
    c.writeUInt16LE(bimya.length, 28); c.writeUInt16LE(0, 30); c.writeUInt16LE(0, 32); c.writeUInt16LE(0, 34);
    c.writeUInt16LE(0, 36); c.writeUInt32LE(((st.mode & 0xffff) << 16) >>> 0, 38); c.writeUInt32LE(smeshchenie, 42);
    kat.push(c, bimya);
    smeshchenie += h.length + bimya.length + szhato.length;
  }
  const katalog = Buffer.concat(kat);
  const e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(0, 4); e.writeUInt16LE(0, 6);
  e.writeUInt16LE(fayly.length, 8); e.writeUInt16LE(fayly.length, 10);
  e.writeUInt32LE(katalog.length, 12); e.writeUInt32LE(smeshchenie, 16); e.writeUInt16LE(0, 20);
  return Buffer.concat(lok.concat([katalog, e]));
}

/** Стоящий мод — обратно в посылку, архивом для коллег. Файл мода изменён после установки — ModError. Архив пишется
 * под временным именем и встаёт на место последним шагом. Отличие от modlib.py: байты сжатия другие (zlib Node),
 * состав, имена и содержимое файлов — те же. */
function upakovat(koren, imya, kuda_zip) {
  const m = mody(koren).find((x) => x['имя'] === imya);
  if (!m) throw new ModError(fmt('мода %s нет', imya));
  const otp = otpechatki_moda(m);
  let opis;
  try {
    opis = chitat_otpechatki(pjoin(m.papka, OPISANIE));
  } catch (e) {
    if (!osIliZnachenie(e)) throw e;
    throw new ModError(fmt('мод %s: нет или испорчен %s', imya, OPISANIE));
  }
  const plohie = _sverit(koren, otp, 'файл').concat(_sverit(m.papka, opis, 'файл'));
  if (plohie.length) throw new ModError(fmt('мод %s изменён после установки (%s) — переустановите мод', imya, plohie[0]));
  const kor = POSYLKA + imya;
  const vrem = kuda_zip + '.tmp';
  try {
    const fayly = [];
    for (const f of ['CHECKSUMS.sha256', OPISANIE]) fayly.push([pjoin(m.papka, f), kor + '/' + f]);
    for (const rel of sortCp([...opis.keys()])) fayly.push([pjoin(m.papka, ...rel.split('/')), kor + '/' + rel]);
    for (const rel of sortCp([...otp.keys()])) fayly.push([pjoin(koren, ...rel.split('/')), kor + '/files/' + rel]);
    fs.writeFileSync(vrem, sobratZip(fayly));
    fs.renameSync(vrem, kuda_zip);
  } finally {
    if (exists(vrem)) fs.unlinkSync(vrem);
  }
  return kuda_zip;
}

/** Записать файл отпечатков: «<sha256>  <путь>» по пути, по порядку путей. otp — Map или объект. */
function zapisat_otpechatki(p, otp) {
  const pary = otp instanceof Map ? [...otp.entries()] : json.orderedKeys(otp).map((k) => [k, otp[k]]);
  pary.sort((a, b) => json.cmpCodepoints(a[0], b[0]));
  fs.writeFileSync(p, pary.map(([rel, h]) => h + '  ' + rel + '\n').join(''), 'utf8');
}

module.exports = {
  RX_IMYA, RX_STROKA, RX_KUSOK, POSYLKA, OPISANIE, MUSOR, SLUZHEBNYE, ZAPRET, VHOD,
  ModError, osIliZnachenie,
  musor, mods_dir, _json, proverit_opisanie, mody, chitat_otpechatki, otpechatki_moda, otpechatki, vhody, sha_fayla,
  _sverit, proverit_svod, problemy, settings_path, _settings, aktivnyy, vybrat_profil, mod_profilya, _kuski_moda,
  kuski, otrisovat, posylki, _rel_ok, _zapreshchen, proverit_posylku, _vnutri, postavit_posylku, _versiya,
  otpechatki_opisaniya, upakovat, zapisat_otpechatki,
  pjoin,
};
