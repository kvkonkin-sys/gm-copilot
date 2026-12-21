'use strict';
// Лестница приведения ключей на JS — перенос keys.py (эталон — он, рядом; ступени, классы и правило — в его шапке).
// Справочник Matcher и итог Outcome — классы с теми же полями и методами. Кортеж-канон заказа (номер, год) — массив;
// решения человека — Map по kluch([тип ключа, написание]) вместо словаря с ключом-кортежем.
const o = require('./obshchee.cjs');

const { PyError, re, str } = o._sovm;
const { I, T, kluch, ravno, vIn, sorted, dlina, pct } = o;

const E = module.exports;
o.M.keys = E;

E.LADDERS = {
  part: ['trim', 'case', 'lookalike', 'punct', 'prefix', 'zeros', 'revision'],
  wo: ['trim', 'case', 'lookalike', 'punct', 'zeros'],
  so: ['trim', 'case', 'lookalike', 'punct', 'zeros'],
  asset: ['trim', 'case', 'lookalike', 'punct', 'zeros'],
  lot: ['trim', 'case', 'lookalike', 'punct'],
  inn: ['trim'],
};
E.RULE_CLASS = { trim: 5, case: 5, lookalike: 2, punct: 2, prefix: 2, zeros: 3, revision: 4 };
E.RULE_TITLE = {
  trim: 'лишние пробелы по краям',
  case: 'другой регистр букв или «ё»',
  lookalike: 'латинские буквы вместо одинаковых русских',
  punct: 'другие знаки и пробелы внутри',
  prefix: 'потерян буквенный префикс',
  zeros: 'потеряны ведущие нули',
  revision: 'суффикс ревизии',
};
const LAT = 'ABEKMHOPCTX', KIR = 'АВЕКМНОРСТХ';   // заглавные латинские → такие же на вид русские
E._LOOK = new Map([...LAT].map((ch, i) => [ch, KIR[i]]));
E._WS = ' \t\u00a0\u202f\u2009\r\n';
E.RX_REVISION = re.compile(String.raw`[\s_,\-]*(?:rev|изм|ред|версия|вер)\.?\s*([0-9A-Za-zА-Яа-яЁё]{1,4})\s*$`, re.I);
E.RX_ESKD = re.compile(String.raw`(?:-\d{2}|исп\.?\s*\d+)\s*$`, re.I);

/** s.strip() с набором знаков; не строка — AttributeError, как у Python. */
function _strip(s, chars) {
  if (typeof s !== 'string') throw new PyError('AttributeError', "'" + o.tipPy(s) + "' object has no attribute 'strip'");
  return str.strip(s, chars);
}

const f_trim = (s) => _strip(s, E._WS);
const f_case = (s) => str.upper(f_trim(s)).split('Ё').join('Е');
const f_look = (s) => [...f_case(s)].map((ch) => E._LOOK.get(ch) || ch).join('');
const RX_NE_KLYUCH = re.compile('[^0-9A-ZА-Я]');
const f_punct = (s) => RX_NE_KLYUCH.sub('', f_look(s));

E.FORMS = { trim: f_trim, case: f_case, lookalike: f_look, punct: f_punct };

/** 'ФЛ-0310 изм.3' → ['ФЛ-0310', '3']; исполнение ЕСКД и прочее — [s, null]. */
function strip_revision(s) {
  const m = E.RX_REVISION.search(T(s) ? s : '');
  if (!m || !T(str.strip(s.slice(0, m.start())))) return [s, null];
  return [s.slice(0, m.start()), m.group(1)];
}

const looks_like_eskd = (s) => !!E.RX_ESKD.search(T(s) ? s : '');

/** Итог сведения одного ключа. status: exact | approved | proposed | rejected | unmatched | ambiguous | empty | no_master. */
class Outcome {
  constructor(status, cls = null, rule = null, target = null, canon = null,
    { candidates = null, note = null, revision = null, by = null, at = null } = {}) {
    this.status = status; this.cls = cls; this.rule = rule; this.target = target; this.canon = canon;
    this.candidates = T(candidates) ? candidates : []; this.note = note; this.revision = revision; this.by = by; this.at = at;
  }
}

/** key in dict Python для словаря JS (Map по строке): список и словарь — TypeError unhashable. */
function vSlovare(m, k) {
  if (Array.isArray(k) || o.isDict(k)) throw new PyError('TypeError', "unhashable type: '" + o.tipPy(k) + "'");
  return typeof k === 'string' && m.has(k);
}

/** Справочник одного типа ключа: написание на стороне правды → канон (код позиции, [номер, год] заказа …).
 *  pick(канон-список, строка) — выбор среди нескольких канонов одного написания (год заказа); вернуть список.
 *  decisions — Map: kluch([тип ключа, написание]) → решение человека с полем target. */
class Matcher {
  constructor(key_type, entries, decisions = null, pick = null) {
    this.key_type = key_type;
    this.ladder = I(E.LADDERS, key_type);
    this.by_spelling = new Map();
    for (const [spelling, canon] of entries) {
      if (T(spelling)) {
        if (!this.by_spelling.has(spelling)) this.by_spelling.set(spelling, []);
        const lst = this.by_spelling.get(spelling);
        if (!vIn(canon, lst)) lst.push(canon);
      }
    }
    this.decisions = decisions || new Map();
    this.pick = pick;
    this.forms = {};
    for (const rule of ['trim', 'case', 'lookalike', 'punct']) {
      const d = new Map();
      for (const sp of this.by_spelling.keys()) {
        const f = E.FORMS[rule](sp);
        if (!d.has(f)) d.set(f, new Set());
        d.get(f).add(sp);
      }
      this.forms[rule] = d;
    }
    this.noprefix = new Map();
    this.nozeros = new Map();
    const dobavit = (m, k, v) => {
      if (!m.has(k)) m.set(k, new Set());
      m.get(k).add(v);
    };
    for (const sp of this.by_spelling.keys()) {
      const p = f_punct(sp);
      const m = re.match(String.raw`^[A-ZА-Я]+(?=\d)`, p);
      if (m) dobavit(this.noprefix, p.slice(m.end()), sp);
      dobavit(this.nozeros, str.lstrip(p, '0'), sp);
    }
  }

  _canons(spellings, ctx) {
    let out = [];
    for (const sp of sorted([...spellings])) {
      for (const c of this.by_spelling.get(sp) || []) if (!vIn(c, out)) out.push(c);
    }
    if (this.pick && out.length > 1) out = this.pick(out, ctx);
    return out;
  }

  /** Ровно одна позиция → [написание, канон]; несколько → [null, [каноны]]; ничего → [null, []]. */
  _one(spellings, ctx) {
    const canons = this._canons(spellings, ctx);
    if (canons.length === 1) {
      const sp = sorted([...spellings]).find((s) => vIn(canons[0], this.by_spelling.get(s)));
      if (sp === undefined) throw new PyError('StopIteration', '');
      return [sp, canons[0]];
    }
    return [null, canons];
  }

  resolve(value, ctx = null) {
    const v = value !== null && value !== undefined ? value : '';
    if (!T(f_trim(v))) return new Outcome('empty');
    if (!this.by_spelling.size) return new Outcome('no_master');
    const dec = this.decisions.has(kluch([this.key_type, v])) ? this.decisions.get(kluch([this.key_type, v])) : null;
    if (dec !== null && ravno(I(dec, 'decision'), 'yes') && vSlovare(this.by_spelling, I(dec, 'target'))) {
      const [sp, canon] = this._one(new Set([dec.target]), ctx);
      if (sp !== null) {
        return new Outcome('approved', I(dec, 'cls'), I(dec, 'rule'), sp, canon,
          { revision: o.G(dec, 'revision'), by: I(dec, 'by'), at: I(dec, 'at') });
      }
    }
    if (this.by_spelling.has(v)) {
      const [sp, canon] = this._one(new Set([v]), ctx);
      if (sp !== null) return new Outcome('exact', null, null, sp, canon);
      return this._ambiguous(v, canon);
    }
    for (const rule of this.ladder) {
      const [sps, revision] = this._rung(rule, v);
      if (!sps.size) continue;
      const [sp, canon] = this._one(sps, ctx);
      if (sp === null) return this._ambiguous(v, canon, rule);
      if (dec !== null && ravno(I(dec, 'decision'), 'no') && ravno(I(dec, 'target'), sp)) {
        return new Outcome('rejected', E.RULE_CLASS[rule], rule, sp, null,
          { by: I(dec, 'by'), at: I(dec, 'at'), note: pct('приведение «%s → %s» отклонено', [v, sp]) });
      }
      return new Outcome('proposed', E.RULE_CLASS[rule], rule, sp, canon, { revision });
    }
    let note = null;
    if (this.key_type === 'part' && looks_like_eskd(v)) {
      note = 'похоже на исполнение по ЕСКД — это другое изделие, его суффикс не снимается';
    }
    if (this.key_type === 'inn') {
      const digits = re.sub(String.raw`\D`, '', v);
      if (dlina(digits) !== 10 && dlina(digits) !== 12) {
        note = pct('ИНН из %d цифр: ведущий ноль не дописывается, сверьте с источником', [dlina(digits)]);
      }
    }
    return new Outcome('unmatched', 1, null, null, null, { note });
  }

  _ambiguous(v, canons, rule = null) {
    return new Outcome('ambiguous', 1, rule, null, null,
      { candidates: canons, note: 'неоднозначно: подходит больше одной записи' });
  }

  /** Написания на стороне правды, совпавшие на ступени; и ревизия, если ступень её сняла. */
  _rung(rule, v) {
    if (o.own(E.FORMS, rule)) return [this.forms[rule].get(E.FORMS[rule](v)) || new Set(), null];
    const p = f_punct(v);
    if (rule === 'prefix') return [this.noprefix.get(p) || new Set(), null];
    if (rule === 'zeros') {
      if (!p || !str.isdigit(p[0])) return [new Set(), null];
      const hits = new Set([...(this.nozeros.get(str.lstrip(p, '0')) || [])].filter((sp) => dlina(f_punct(sp)) > dlina(p)));
      return [hits, null];
    }
    if (rule === 'revision') {
      const [base, rev] = strip_revision(v);
      if (rev === null) return [new Set(), null];
      const b = f_punct(base);
      let hits = new Set(this.forms.punct.get(b) || []);
      if (!hits.size) hits = b && str.isdigit(b[0]) ? new Set(this.nozeros.get(str.lstrip(b, '0')) || []) : new Set();
      return [hits, rev];
    }
    return [new Set(), null];
  }
}

Object.assign(E, { _strip, f_trim, f_case, f_look, f_punct, strip_revision, looks_like_eskd, Outcome, vSlovare, Matcher });
