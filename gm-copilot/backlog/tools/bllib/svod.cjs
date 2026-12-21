'use strict';
// Свод правил: ядро (что проверяем) + профиль (как это называется и где лежит в трекере). Правила — данными.
// Перенос bllib/svod.py на JavaScript (эталон — svod.py, сверка — js/sluchai/w1-09-bllib-a стендом js/stend/sverka.cjs).
//
// Контракт: zagruzit(profil) -> Svod. Версия — отпечаток ядра и профиля вместе. Профиль обязан назвать каждое
// состояние, поле и чек-лист ядра — иначе ошибка при загрузке, а не молчаливый пропуск.
// Носитель поля (nositeli): обычное поле; ссылка на страницу внутри описания (ssylka-v-opisanii) или отдельной
// ссылкой (ssylka); комментарий.
// Необязательное в профиле: statusy_eshche, oblast, pravila_eshche, takzhe, opisanie, kosvenno, varianty, id_poley —
// как в svod.py.
//
// Как у Python:
//   - PAPKA читается в момент вызова (module.exports.PAPKA): подмена svod.PAPKA = … действует, как в Python;
//   - JSON — json.loads sovm с дробными PyFloat: «90.0» остаётся дробным, версия (sha256 от json.dumps с sort_keys)
//     та же;
//   - sostoyanie_po_statusu — Map: .get(статус) как dict.get, порядок вставки как у dict;
//   - доступ к словарям — как у Python: нет ключа — KeyError ('ключ'), не тот тип — TypeError или AttributeError
//     с теми же словами (setuplib ловит их и показывает текст человеку). Помощники — в _py, их берут и kontrol, plan,
//     crud.
// Ошибки — PyError sovm (pyType) и OshibkaSvoda (pyType 'OshibkaSvoda').
const fs = require('fs');
const path = require('path');

function sovmPut() {  // как в launch.cjs: в пакете — tools/sovm, в исходниках — js/sovm репозитория
  const vPakete = path.join(__dirname, '..', 'sovm', 'sovm.cjs');
  if (fs.existsSync(vPakete) || fs.existsSync(path.join(__dirname, '..', '..', '..', 'python.txt'))) return vPakete;
  return path.join(__dirname, '..', '..', '..', '..', 'js', 'sovm', 'sovm.cjs');
}
const { re, json, str, ospath, PyError, isFloat, pyStr, pyRepr } = require(sovmPut());

// ---------------------------------------------------------------- поведение dict и list Python

const est = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
// Дробное — PyFloat любой копии sovm (установщик грузит свод своим sovm, пакет — своим): sovm узнаёт свои классы
// по метке сам, json.dumps sovm пишет и чужой PyFloat. В _py оба — для kontrol, tochki, dklib и записей.
const drobnoe = isFloat;
const dumps = json.dumps;
const slovar = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && !drobnoe(v) &&
  (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);

/** Имя типа Python для текста ошибки. */
function tip(v) {
  if (v === null || v === undefined) return 'NoneType';
  if (typeof v === 'boolean') return 'bool';
  if (typeof v === 'string') return 'str';
  if (drobnoe(v)) return 'float';
  if (typeof v === 'bigint') return 'int';
  if (typeof v === 'number') return Number.isInteger(v) ? 'int' : 'float';
  if (Array.isArray(v)) return 'list';
  if (v instanceof Map || slovar(v)) return 'dict';
  if (v instanceof Set) return 'set';
  return (v.constructor && v.constructor.name) || 'object';
}

/** str(x) Python: списки и словари — их repr. */
function pstr(v) {
  if (Array.isArray(v)) return '[' + v.map(prepr).join(', ') + ']';
  if (v instanceof Map) return '{' + [...v].map(([k, x]) => prepr(k) + ': ' + prepr(x)).join(', ') + '}';
  if (slovar(v)) return '{' + json.orderedKeys(v).map((k) => prepr(k) + ': ' + prepr(v[k])).join(', ') + '}';
  return pyStr(v);
}
function prepr(v) { return typeof v === 'string' ? pyRepr(v) : pstr(v); }

/** Истинность значения по Python. */
function pbool(v) {
  if (v === null || v === undefined || v === false || v === '') return false;
  if (typeof v === 'number') return v !== 0;
  if (typeof v === 'bigint') return v !== 0n;
  if (drobnoe(v)) return v.v !== 0;
  if (Array.isArray(v)) return v.length > 0;
  if (v instanceof Map || v instanceof Set) return v.size > 0;
  if (slovar(v)) return json.orderedKeys(v).length > 0;
  return true;
}

const chislo = (v) => (drobnoe(v) ? v.v : typeof v === 'boolean' ? Number(v) : typeof v === 'bigint' ? Number(v) : v);
const chislovoe = (v) => typeof v === 'number' || typeof v === 'boolean' || typeof v === 'bigint' || drobnoe(v);

/** a == b Python для значений JSON: 1 == 1.0 == True, списки и словари — поэлементно. */
function peq(a, b) {
  if (chislovoe(a) && chislovoe(b)) return chislo(a) === chislo(b);
  if (a === null || a === undefined || b === null || b === undefined) return (a === null || a === undefined) &&
    (b === null || b === undefined);
  if (typeof a === 'string' || typeof b === 'string') return a === b;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => peq(x, b[i]));
  }
  if (slovar(a) && slovar(b)) {
    const ka = Object.keys(a), kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k) => est(b, k) && peq(a[k], b[k]));
  }
  return a === b;
}

const keyError = (k) => new PyError('KeyError', prepr(k));

/** o[k] Python. */
function pg(o, k) {
  if (o instanceof Map) { if (o.has(k)) return o.get(k); throw keyError(k); }
  if (slovar(o)) {
    if (typeof k === 'string' && est(o, k)) return o[k];
    if (Array.isArray(k) || slovar(k)) throw new PyError('TypeError', "unhashable type: '" + tip(k) + "'");
    throw keyError(k);
  }
  if (Array.isArray(o)) {
    if (typeof k === 'number' && Number.isInteger(k)) {
      const i = k < 0 ? o.length + k : k;
      if (i < 0 || i >= o.length) throw new PyError('IndexError', 'list index out of range');
      return o[i];
    }
    throw new PyError('TypeError', 'list indices must be integers or slices, not ' + tip(k));
  }
  if (typeof o === 'string') throw new PyError('TypeError', "string indices must be integers, not '" + tip(k) + "'");
  throw new PyError('TypeError', "'" + tip(o) + "' object is not subscriptable");
}

const netAtributa = (o, imya) => new PyError('AttributeError', "'" + tip(o) + "' object has no attribute '" + imya + "'");

/** o.get(k, d) Python. */
function pget(o, k, d = null) {
  if (o instanceof Map) return o.has(k) ? o.get(k) : d;
  if (!slovar(o)) throw netAtributa(o, 'get');
  if (Array.isArray(k) || slovar(k)) throw new PyError('TypeError', "unhashable type: '" + tip(k) + "'");
  return typeof k === 'string' && est(o, k) ? o[k] : d;
}

/** o.items() Python — пары в порядке вставки. */
function pitems(o) {
  if (o instanceof Map) return [...o];
  if (!slovar(o)) throw netAtributa(o, 'items');
  return json.orderedKeys(o).map((k) => [k, o[k]]);
}

/** Обход контейнера, как for x in c: словарь — ключи, строка — символы. */
function pobhod(c) {
  if (Array.isArray(c)) return c;
  if (typeof c === 'string') return [...c];
  if (c instanceof Map) return [...c.keys()];
  if (c instanceof Set) return [...c];
  if (slovar(c)) return json.orderedKeys(c);
  throw new PyError('TypeError', "'" + tip(c) + "' object is not iterable");
}

/** x in c Python. */
function pin(x, c) {
  if (typeof c === 'string') {
    if (typeof x !== 'string') throw new PyError('TypeError', "'in <string>' requires string as left operand, not " + tip(x));
    return c.includes(x);
  }
  if (Array.isArray(c)) return c.some((y) => peq(x, y));
  if (c instanceof Map) return c.has(x);
  if (c instanceof Set) return c.has(x);
  if (slovar(c)) {
    if (Array.isArray(x) || slovar(x)) throw new PyError('TypeError', "unhashable type: '" + tip(x) + "'");
    return typeof x === 'string' && est(c, x);
  }
  throw new PyError('TypeError', "argument of type '" + tip(c) + "' is not iterable");
}

/** sep.join(xs) Python: только строки. */
function pjoin(sep, xs) {
  const a = pobhod(xs);
  a.forEach((x, i) => {
    if (typeof x !== 'string') throw new PyError('TypeError', 'sequence item ' + i + ': expected str instance, ' + tip(x) + ' found');
  });
  return a.join(sep);
}

/** a + b Python для строк и списков. */
function pplus(a, b) {
  if (typeof a === 'string') {
    if (typeof b !== 'string') throw new PyError('TypeError', 'can only concatenate str (not "' + tip(b) + '") to str');
    return a + b;
  }
  if (Array.isArray(a)) {
    if (!Array.isArray(b)) throw new PyError('TypeError', 'can only concatenate list (not "' + tip(b) + '") to list');
    return a.concat(b);
  }
  throw new PyError('TypeError', "unsupported operand type(s) for +: '" + tip(a) + "' and '" + tip(b) + "'");
}

/** Метод строки Python у значения: не строка — AttributeError. */
function pstroka(v, metod) {
  if (typeof v !== 'string') throw netAtributa(v, metod);
  return v;
}

/** s.startswith(p) Python: p — строка или набор строк. */
function pstartswith(s, p) {
  pstroka(s, 'startswith');
  if (typeof p === 'string') return s.startsWith(p);
  if (Array.isArray(p)) return p.some((x) => s.startsWith(x));
  throw new PyError('TypeError', 'startswith first arg must be str or a tuple of str, not ' + tip(p));
}

/** Словарь с порядком ключей как у dict: новый ключ — в конец, старый остаётся на месте. */
function postavit(o, k, v) {
  const por = json.orderedKeys(o);
  if (!est(o, k)) por.push(k);
  o[k] = v;
  return json.setOrder(o, por);
}
const novyy = () => json.setOrder({}, []);

/** o.setdefault(k, d) Python: нет ключа — d встаёт в конец и возвращается. */
function psetdefault(o, k, d) {
  if (o instanceof Map) { if (!o.has(k)) o.set(k, d); return o.get(k); }
  if (!slovar(o)) throw netAtributa(o, 'setdefault');
  if (Array.isArray(k) || slovar(k)) throw new PyError('TypeError', "unhashable type: '" + tip(k) + "'");
  if (est(o, k)) return o[k];
  postavit(o, k, d);
  return d;
}

/** spisok.append(x) Python. Не список — AttributeError. */
function pappend(spisok, x) {
  if (!Array.isArray(spisok)) throw netAtributa(spisok, 'append');
  spisok.push(x);
}

/** spisok.extend(xs) Python. */
function pextend(spisok, xs) {
  if (!Array.isArray(spisok)) throw netAtributa(spisok, 'extend');
  spisok.push(...pobhod(xs));
}

/** len(x) Python: строка — по кодовым точкам, словарь — число ключей; число и None — TypeError. */
function plen(x) {
  if (typeof x === 'string') return [...x].length;
  if (Array.isArray(x)) return x.length;
  if (x instanceof Map || x instanceof Set) return x.size;
  if (slovar(x)) return json.orderedKeys(x).length;
  throw new PyError('TypeError', "object of type '" + tip(x) + "' has no len()");
}

/** o.update(d) Python для словаря d: старые ключи на месте, новые — в конец. */
function pupdate(o, d) {
  if (!slovar(o)) throw netAtributa(o, 'update');
  for (const [k, v] of pitems(d)) postavit(o, k, v);
}

/** open(put, 'w' | 'a', encoding='utf-8', newline=…).write(tekst): newline=None (по умолчанию) — каждый «\n» пишется
 * концом строки системы (на Windows «\r\n»), newline='\n' — как есть. Папку не создаёт, как open. */
function pisat_tekst(put, tekst, rezhim = 'w', newline = null) {
  const b = newline === null && process.platform === 'win32' ? tekst.split('\n').join('\r\n') : tekst;
  try {
    if (rezhim === 'a') fs.appendFileSync(put, b, 'utf8');
    else fs.writeFileSync(put, b, 'utf8');
  } catch (e) {
    throw new PyError('OSError', String(e && e.message));
  }
}

const _py = { chitat_json: chitatJson, pisat_tekst, est, drobnoe, dumps, slovar, tip, pstr, prepr, pbool, chislo, peq, pg, pget, pitems, pobhod, pin, pjoin, pplus, pstroka,
  pstartswith, postavit, novyy, keyError, psetdefault, pappend, pextend, pupdate, plen };

// ---------------------------------------------------------------- свод

const NASHA_METKA = re.compile('^[a-z0-9-]+$');

class OshibkaSvoda extends Error {
  constructor(msg) { super(msg); this.name = 'OshibkaSvoda'; this.pyType = 'OshibkaSvoda'; }
}

/** open(…, encoding='utf-8') + json.load: OSError, UnicodeDecodeError, JSONDecodeError — как у Python (по pyType). */
function chitatJson(put) {
  let buf;
  try {
    buf = fs.readFileSync(put);
  } catch (e) {
    throw new PyError('OSError', String(e && e.message));
  }
  let t;
  try {
    t = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buf);
  } catch (e) {
    throw new PyError('UnicodeDecodeError', "'utf-8' codec can't decode bytes");
  }
  return json.loads(t, { floats: 'tag' });
}

function _chitat(imya) {
  const papka = module.exports.PAPKA;
  const put = ospath.join(papka, imya + '.json');
  if (!ospath.exists(put)) throw new OshibkaSvoda('нет профиля «' + pstr(imya) + '» в ' + pstr(papka));
  return chitatJson(put);
}

class Svod {
  constructor(yadro, profil) {
    this.yadro = yadro;
    this.profil = profil;
    // порядок чтения — как у генераторов Python: ключ профиля читается, только если в ядре есть что сверять
    let nehvataet = pobhod(pg(yadro, 'sostoyaniya')).filter((s) => !pin(s, pg(profil, 'statusy')));
    nehvataet = nehvataet.concat(pobhod(pg(yadro, 'polya')).filter((p) => !pin(p, pg(profil, 'polya'))));
    nehvataet = nehvataet.concat(pobhod(pg(yadro, 'cheklisty')).filter((c) => !pin(c, pg(profil, 'cheklisty'))));
    if (nehvataet.length) {
      throw new OshibkaSvoda('профиль «' + pstr(pg(profil, 'imya')) + '» не называет: ' + pjoin(', ', nehvataet));
    }
    const tekst = dumps([yadro, profil], { ensureAscii: false, sortKeys: true });
    this.versiya = require('crypto').createHash('sha256').update(tekst, 'utf8').digest('hex').slice(0, 10);
    this.sostoyanie_po_statusu = new Map();
    for (const [k, v] of pitems(pg(profil, 'statusy'))) {
      if (Array.isArray(v) || slovar(v)) throw new PyError('TypeError', "unhashable type: '" + tip(v) + "'");
      this.sostoyanie_po_statusu.set(v, k);
    }
    for (const [k, v] of pitems(pget(profil, 'statusy_eshche', {}))) this.sostoyanie_po_statusu.set(k, v);
  }

  pole(imya) {
    return pg(pg(this.profil, 'polya'), imya);
  }

  nositel(imya) {
    return pget(pget(this.profil, 'nositeli', {}), imya, 'pole');
  }

  /** Значение поля ядра в задаче трекера — с учётом носителя. */
  prochitat(z, imya) {
    const nos = this.nositel(imya);
    if (nos === 'kommentariy') return pjoin('\n', pget(z, 'kommentarii', []));
    const v = pget(pg(z, 'polya'), this.pole(imya));
    const tekst = pstr(pbool(v) ? v : '');
    if (nos === 'ssylka-v-opisanii' || nos === 'ssylka') {
      const ssylka = pg(this.profil, 'ssylka');
      if (typeof ssylka !== 'string') throw new PyError('TypeError', 'expected str, got ' + tip(ssylka));
      const m = re.search(re.escape(ssylka) + String.raw`([\w-]+)`, tekst);
      return m ? m.group(1) : '';
    }
    return tekst;
  }

  /** Что положить в поля задачи, чтобы prochitat вернул znachenie. */
  zapisat(imya, znachenie) {
    const o = novyy();
    if (this.nositel(imya) === 'ssylka-v-opisanii') {
      return postavit(o, this.pole(imya), 'Страница замысла: ' + pstr(pg(this.profil, 'ssylka')) + pstr(znachenie));
    }
    if (this.nositel(imya) === 'ssylka') return postavit(o, this.pole(imya), pplus(pg(this.profil, 'ssylka'), znachenie));
    return postavit(o, this.pole(imya), znachenie);
  }

  varianty(imya) {
    return pget(pget(this.profil, 'varianty', {}), imya, []);
  }

  status(sostoyanie) {
    return pg(pg(this.profil, 'statusy'), sostoyanie);
  }

  cheklist(imya) {
    return pg(pg(this.profil, 'cheklisty'), imya);
  }

  pravila() {
    return pplus(pg(this.yadro, 'pravila'), pget(this.profil, 'pravila_eshche', []));
  }

  kto_pishet(pole) {
    return pg(pg(pg(this.yadro, 'polya'), pole), 'kto_pishet');
  }

  /** Поля, которые живут и на странице, и в трекере — проверяемые пары. */
  pary() {
    return pitems(pg(this.yadro, 'polya')).filter(([, o]) => pbool(pget(o, 'na_stranice'))).map(([p]) => p);
  }

  /** Проверяем только свою группу — латиницу строчными. Чужие (#Техповестка и т.п.) не трогаем. */
  metka_narushaet(metka) {
    const m = pg(this.profil, 'metki');
    if (typeof metka !== 'string') throw new PyError('TypeError', "expected string or bytes-like object, got '" + tip(metka) + "'");
    if (!NASHA_METKA.match(metka)) return null;
    if (/[0-9]/.test(metka)) return 'с цифрами';
    if (!pin(metka, pg(m, 'slovar')) && !pstartswith(metka, pg(m, 'prefiks_sluzhebnyh'))) return 'не из словаря';
    return null;
  }

  /** Чьи замыслы проверяем: по метке области и/или по значениям полей. Нет области — все замыслы профиля. */
  v_oblasti(z) {
    if (!peq(pget(z, 'tip'), pg(this.profil, 'tip'))) return false;
    const ob = pget(this.profil, 'oblast');
    const o = pbool(ob) ? ob : {};
    const metki = pget(z, 'metki', []);
    if (pbool(pget(o, 'metka')) && !pin(pg(o, 'metka'), metki)) return false;
    if (pbool(pget(o, 'krome_metki')) && pin(pg(o, 'krome_metki'), metki)) return false;
    for (const [k, v] of pitems(pget(o, 'pole', {}))) {
      if (!peq(pget(pg(z, 'polya'), k), v)) return false;
    }
    return true;
  }

  konteyner(nazvanie) {
    const k = pg(this.yadro, 'konteyner');
    const n = str.strip(pstroka(pbool(nazvanie) ? nazvanie : '', 'strip')).toLowerCase();
    const slovo = pobhod(pg(k, 'nachalo')).find((s) => pstartswith(n, s));
    if (slovo !== undefined) return 'начинается с «' + slovo + '»';
    if (re.search(pg(k, 'period'), n)) return 'в названии период';
    return null;
  }
}

function zagruzit(profil = 'standalone') {
  return new Svod(_chitat('core'), _chitat(profil));
}

module.exports = {
  PAPKA: path.join(path.resolve(__dirname, '..', '..'), 'rules'),
  NASHA_METKA, OshibkaSvoda, Svod, _chitat, zagruzit, _py,
};
