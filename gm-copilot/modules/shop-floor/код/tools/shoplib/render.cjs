'use strict';
// Страница утреннего отчёта из модели и таблицы чисел на JS — перенос render.py (эталон — он, рядом; правила — в его
// шапке): арифметики нет, каждое число — строка числа.csv со своим data-fig, фраза кода — со своим data-figtext.
// Модель — Map из модель.json (read_json), таблица чисел — Map из числа.csv (compute.read_figures).
const C = require('./common.cjs');
const OF = require('./oformlenie.cjs');
const R = require('./readers.cjs');

const { PyError, PyFloat, pyPercent, pyRepr, str } = C._sovm;
const { T, g, G, I, N, pct, strVse, cmpPy, srez, Z, fmt_day, fmt_num, fmt_ts, kratko, po_vremeni } = C;
const { ROLE_NAMES, ROLE_ROD } = R;

const E = module.exports;

// возраст данных словами: «данные двухдневной давности»
E.DAVNOST = new Map([[2, 'двухдневной'], [3, 'трёхдневной'], [4, 'четырёхдневной'], [5, 'пятидневной'], [6, 'шестидневной'],
  [7, 'недельной']]);
E.STATE = new Map([['good', ['', '']], ['warn', ['och', '▲']], ['bad', ['umb', '■']], ['down', ['umb', '■']], ['na', ['gry', '○']]]);
E.VID_DOKUMENTA = 'Утренний отчёт цеха';

const ili = (x, d) => (T(x) ? x : d);

/** html.escape(str(s), quote=True) Python; None — пусто. */
function esc(s) {
  const t = s === null || s === undefined ? '' : strVse(s);
  return t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;');
}

const code = (s) => '<code>' + esc(s) + '</code>';

/** Состояние: значок и слово своим цветом (форма + слово + цвет — читается и в ч/б). */
function chip(kind, word) {
  const [kl, mk] = E.STATE.get(kind);
  if (!mk) return '<span class="ink2">' + esc(word) + '</span>';
  return pct('<span class="%s"><span class="mk">%s</span>%s</span>', [kl, mk, esc(word)]);
}

const capitalize = (s) => str.upper(srez(s, 0, 1)) + str.lower(srez(s, 1));
// float(x) Python
const pf = (x) => Z.pyFloat(strVse(x));
// sorted() кортежей Python: числа и строки по порядку полей
function sravnit(a, b) {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const x = a[i], y = b[i];
    if (x === y) continue;
    if (typeof x === 'string') { const c = cmpPy(x, y); if (c) return c; continue; }
    if (x < y) return -1;
    if (x > y) return 1;
  }
  return a.length - b.length;
}

class Page {
  constructor(model, figs) {
    this.m = model; this.figs = figs;
    this.d = I(I(model, 'freshness'), 'production_day');
  }

  // -- числа и фразы только из таблицы чисел
  raw(fid) {
    if (!this.figs.has(fid)) throw new PyError('KeyError', pyRepr('на странице число без строки в таблице чисел: ' + fid));
    return I(this.figs.get(fid), 'value');
  }

  known(fid) {
    return this.figs.has(fid) && !['', 'не вычисляется'].includes(I(this.figs.get(fid), 'value'));
  }

  /** Значение строки числом — для геометрии графика и выбора слов; не печатается. */
  val(fid) {
    if (!this.known(fid)) return null;
    try {
      return pf(this.raw(fid));
    } catch (e) {
      if (e instanceof PyError && e.pyType === 'ValueError') return null;
      throw e;
    }
  }

  n(fid, scale = 1, digits = null, na = 'не посчитано') {
    const v = this.raw(fid);
    if (['', 'не вычисляется'].includes(v)) return '<span class="gry">' + esc(na) + '</span>';
    let x = pf(v) * scale;
    if (digits === null && scale !== 1 && scale !== -1) digits = 1;
    if (digits === null && Number.isInteger(pf(v))) x = Math.round(x);
    const attr = scale !== 1 ? pct(' data-scale="%s"', [scale]) : '';
    return pct('<span class="n" data-fig="%s"%s>%s</span>', [esc(fid), attr, esc(fmt_num(x, digits).replace('-', OF.MINUS))]);
  }

  pct(fid, na = 'не посчитано') {
    return this.n(fid, 100, 1, na) + (!this.known(fid) ? '' : '&nbsp;%');
  }

  ft(fid) {
    return pct('<span class="ft" data-figtext="%s">%s</span>', [esc(fid), esc(this.raw(fid))]);
  }

  fts(prefix) {
    const out = [];
    for (let i = 0; this.figs.has(pct('%s.%d', [prefix, i])); i++) out.push(this.ft(pct('%s.%d', [prefix, i])));
    return out;
  }

  // -- документ
  doc() {
    const m = this.m;
    const meta = m.get('meta');
    const d = this.d;
    const b = m.get('breakdowns');
    const threat = T(G(b, 'blocked_safety_unknown')) || T(G(b, 'safety_flagged')) || T(G(b, 'rejected'));
    let telo = [];
    if (threat) telo.push(this.safety(true));
    telo.push(this.fresh(), this.key(), this.decisions());
    if (!threat) telo.push(this.safety(false));
    telo = telo.concat([this.oee(), this.downtime(), this.money(), this.wow(), this.exceptions(), this.stamp(), this.sources()]);
    const kind = [E.VID_DOKUMENTA, pct('площадка «%s»', [meta.get('site')]), ili(G(meta, 'company'), '')].filter((x) => T(x)).join(' · ');
    return {
      tip: 'otchet', albom: true, shirina: 1080, kolontitul: pct('%s · %s · сутки %s', [E.VID_DOKUMENTA, meta.get('site'), fmt_day(d)]),
      okno: pct('Утро цеха %s, %s', [this.dm(d), meta.get('site')]), vid: OF.Html(esc(kind)),
      zagolovok: OF.Html(this.headline()),
      meta: OF.Html(esc(this.meta_line())),
      bloki: [['html', OF.Html(telo.join('\n'))]],
      css: '.flag p.fresh{margin:0}.oee-bar{width:34%}.oee-bar .t{height:12px;background:var(--line);margin-top:4px}'
        + '.oee-bar .t i{display:block;height:100%;background:var(--blue)}.oee-bar .t i.u{background:var(--umb)}'
        + '.tiho{font-size:13px;color:var(--ink3);margin-top:10px}.tiho ul{margin:0;padding:0;'
        + 'list-style:none}section>h2:first-child{margin-top:40px}details.tiho summary{cursor:pointer;'
        + 'color:var(--ink2)}details.tiho p{margin-top:6px}@media print{details.tiho{display:none}}',
    };
  }

  render() {
    return OF.html(this.doc());
  }

  /** Сутки коротко: «04.12», если год тот же, что у суток отчёта. */
  dm(day) {
    return kratko(fmt_day(day), srez(strVse(this.d), 0, 4));
  }

  /** «04.12.2026 18:40» → «04.12, 18:40» в году суток отчёта. */
  kogda(ts) {
    return kratko(ts, srez(strVse(this.d), 0, 4));
  }

  meta_line() {
    const meta = this.m.get('meta');
    const noch = g(new Map([['start', 'ночная смена — к суткам, в которые началась'],
      ['end', 'ночная смена — к суткам, в которые закончилась']]), G(meta, 'night_shift'));
    const nachalo = G(meta, 'day_start');
    let s;
    if (T(nachalo) && T(noch)) s = pct('Сутки с %s %s, %s.', [nachalo, po_vremeni(meta.get('time_zone')), noch]);
    else {
      const db = meta.get('day_boundary');
      s = pct('%s, %s.', [str.upper(srez(db, 0, 1)) + srez(db, 1), po_vremeni(meta.get('time_zone'))]);
    }
    const run = strVse(ili(G(meta, 'run_time_local'), ''));
    return s + pct(' Посчитано %s.', [run.includes(' ') ? run.replace(' ', ' в ') : run]);
  }

  /** Заголовок-вывод: годные из плана и где больше всего недобора — из строк таблицы чисел. */
  headline() {
    const t = G(this.m, 'today');
    const d = this.d;
    const day = this.dm(d);
    if (!T(t)) return pct('Сутки %s: плана, выпуска и простоев в выгрузках нет', [fmt_day(d)]);
    const units = ili(G(t, 'comparable_units'), []);
    if (units.length !== 1) {
      return pct('Сутки %s: план и выпуск — в таблице ниже%s', [day, units.length > 1 ? ', позиции в разных единицах' : '']);
    }
    const u = units[0];
    let s = pct('Сутки %s: %s годных из %s', [day, this.n(pct('cmp.%s.good.%s', [d, u])), this.n(pct('cmp.%s.planned.%s', [d, u]))]);
    const total = this.val(pct('cmp.%s.variance.%s', [d, u]));
    let short = [...t.get('parts')].filter(([, a]) => a.get('status') === 'comparable' && ili(a.get('item_unit'), 'ед.') === u)
      .map(([p, a]) => [this.val(pct('out.%s.%s.variance', [d, p])), a.get('display')]);
    short = short.filter((x) => x[0] !== null && x[0] < 0).sort(sravnit);
    if (total !== null && total < 0 && short.length) {
      const [worst, imya] = short[0];
      if (short.length === 1) s += ', весь недобор — на ' + code(imya);
      else {
        const dolya = OF.dolya_slovami(-worst, -total);
        s += T(dolya) ? pct(', %s недобора — на %s', [dolya, code(imya)]) : ', больше всего недобора — на ' + code(imya);
      }
    } else if (total !== null && total >= 0) s += ', план выполнен';
    return s;
  }

  // -- разделы
  safety(top) {
    const b = this.m.get('breakdowns');
    const rows = [];
    for (const it of b.get('blocked_safety_unknown')) {
      rows.push(pct('<li>%s Заблокировано: безопасность неизвестна — запись %s, станок %s, начало %s. Вне '
        + 'рейтингов, сумм и денег, пока не отмечено, есть ли угроза.</li>', [chip('bad', 'безопасность'),
        code(it.get('file')), code(G(it, 'asset')), esc(ili(G(it, 'start'), '—'))]));
    }
    for (const f of this.fts('safety.flag')) rows.push(pct('<li>%s Угроза безопасности: %s</li>', [chip('bad', 'угроза'), f]));
    if (!T(b.get('records'))) rows.push('<li>Безопасность: не оценивалась (записей поломок нет).</li>');
    else if (!rows.length && !T(b.get('rejected'))) {
      const k = ili(this.val('safety.records'), 0);
      rows.push(pct('<li>Безопасность: в записях о поломках признаков угрозы нет (%s %s).</li>', [
        this.n('safety.records'), OF.forma(k, 'запись', 'записи', 'записей')]));
    }
    for (const f of this.fts('breakdown.rejected')) rows.push('<li>' + f + '</li>');
    for (const f of this.fts('breakdown.matched')) rows.push('<li>' + f + '.</li>');
    if (top) {
      return '<div class="flag umb"><section id="safety"><h2 style="margin:0 0 6px;font-size:16px">Безопасность'
        + '</h2><ul class="l">' + rows.join('') + '</ul></section></div>';
    }
    return '<div class="tiho"><section id="safety"><ul>' + rows.join('') + '</ul></section></div>';
  }

  /** Свежесть одной строкой: насколько стары данные, когда сформированы выгрузки, какие сутки последние. */
  fresh() {
    const fr = this.m.get('freshness');
    const po = po_vremeni(this.m.get('meta').get('time_zone'));
    const bad = [], warn = [], stale = [];
    let old = false;
    for (const [kind, ref] of fr.get('headline')) {
      if (kind === 'missing' || kind === 'untrusted') bad.push(this.ft(ref) + '.');
      else if (kind === 'gap') warn.push(this.ft(ref) + '.');
      else if (kind === 'stale') stale.push(fr.get('sources').find((x) => x.get('role') === ref));
      else if (kind === 'old') old = true;
    }
    const frazy = [];
    let vremya_nazvano = false;
    if (stale.length) {
      const vozrast = new Set(stale.map((s) => N(s.get('age_days'))));
      const sformir = new Set(stale.map((s) => fmt_ts(s.get('formed'))));
      const kakie = Page.spisok(stale.map((s) => g(ROLE_ROD, s.get('role')) || pct('«%s»', [s.get('name')])));
      if (vozrast.size === 1 && sformir.size === 1) {
        const a = [...vozrast][0];
        frazy.push(E.DAVNOST.has(a) ? pct('Данные %s давности.', [E.DAVNOST.get(a)])
          : pct('Данным %s дн.', [this.n('fresh.age.' + stale[0].get('role'))]));
        const kogda = [...sformir][0].split(' ');
        frazy.push(pct('%s %s %s %s%s %s.', [stale.length > 1 ? 'Выгрузки' : 'Выгрузка', kakie,
          stale.length > 1 ? 'сформированы' : 'сформирована', kogda[0], kogda.length > 1 ? ' в ' + kogda[1] : '', po]));
      } else {
        frazy.push(pct('Выгрузки старые: %s.', [stale.map((s) => pct('%s — %s, %s дн. назад', [g(ROLE_NAMES, s.get('role'),
          s.get('name')), this.kogda(fmt_ts(s.get('formed'))), this.n('fresh.age.' + s.get('role'))])).join('; ')]));
        const z = frazy[frazy.length - 1];
        frazy[frazy.length - 1] = srez(z, 0, -1) + pct(' (время %s).', [po]);
      }
      vremya_nazvano = true;
    }
    if (old) {
      const dnei = fr.get('day_source').startsWith('последние') ? 'всех трёх выгрузках' : 'выгрузках';
      if (stale.length) {
        frazy.push(fr.get('newest_production_day') === strVse(this.d)
          ? pct('Сутки %s — последние, что есть во %s.', [this.dm(fr.get('newest_production_day')), dnei])
          : pct('Новейшие сутки в выгрузках — %s.', [this.dm(fr.get('newest_production_day'))]));
      } else {
        frazy.push(pct('Данные отстают: новейшие сутки в выгрузках — %s, %s дн. до сегодняшнего дня.', [
          this.dm(fr.get('newest_production_day')), this.n('fresh.days_old')]));
      }
    }
    if (fr.get('day_source') === 'заданы') frazy.push('Сутки отчёта заданы при запуске.');
    else if (!fr.get('day_source').startsWith('последние')) {
      frazy.push(pct('Сутки %s — новейшие в выгрузках выпуска и простоев: не все три выгрузки пришли.', [this.dm(this.d)]));
    }
    if (!(bad.length || warn.length || stale.length || old)) frazy.unshift('Выгрузки свежие: план, выпуск и простои покрывают сутки.');
    if (!vremya_nazvano) {
      frazy.push(T(fr.get('data_as_of')) ? pct('Данные на %s %s.', [fmt_ts(fr.get('data_as_of')), po])
        : pct('Когда сформированы выгрузки, не видно; время считаем %s.', [po]));
    }
    const [vid, mk] = bad.length ? ['umb', '■'] : (warn.length || stale.length || old ? ['och', '▲'] : ['gry', '']);
    const znak = mk ? pct('<span class="mk %s">%s</span>', [vid, mk]) : '';
    return pct('<div class="flag %s"><p class="fresh">%s%s</p></div>', [vid, znak, [...bad, ...warn, ...frazy].join(' ')]);
  }

  static spisok(slova) {
    slova = slova.filter((x) => T(x));
    return slova.length === 1 ? slova[0] : slova.slice(0, -1).join(', ') + ' и ' + slova[slova.length - 1];
  }

  key() {
    const t = G(this.m, 'today');
    const d = this.d;
    if (!T(t)) {
      return pct('<section id="key"><h2>Главное за сутки</h2><p>За %s в выгрузках нет ни плана, ни выпуска, ни '
        + 'простоев — сутки не посчитаны.</p></section>', [fmt_day(d)]);
    }
    const figs = [];
    const units = ili(G(t, 'comparable_units'), []);
    const prov = T(t.get('output_provisional')) ? ' ' + chip('warn', 'предварительно') : '';
    if (units.length === 1) {
      const u = units[0];
      figs.push(['', pct('%s %s', [this.n(pct('cmp.%s.good.%s', [d, u])), esc(u)]),
        pct('годных при плане %s — %s%s', [this.n(pct('cmp.%s.planned.%s', [d, u])), this.pct(pct('cmp.%s.share.%s', [d, u])), prov])]);
      const v = this.val(pct('cmp.%s.variance.%s', [d, u]));
      const short = [...t.get('parts')].filter(([, a]) => a.get('status') === 'comparable' && ili(a.get('item_unit'), 'ед.') === u)
        .map(([p, a]) => [ili(this.val(pct('out.%s.%s.variance', [d, p])), 0), p, a.get('display')]).sort(sravnit);
      if (v !== null && v < 0) {
        let pod = 'недобор';
        if (short.length && short[0][0] < 0 && short.filter((x) => x[0] < 0).length > 1) {
          pod += pct(', из них %s на %s', [this.n(pct('out.%s.%s.variance', [d, short[0][1]]), -1, 0), code(short[0][2])]);
        }
        figs.push(['w', pct('%s %s', [this.n(pct('cmp.%s.variance.%s', [d, u])), esc(u)]), pod]);
      }
    } else {
      const plan = [...t.get('planned_qty').keys()].map((u) => pct('%s %s', [this.n(pct('total.%s.planned.%s', [d, u])), esc(u)]))
        .join(', ') || '<span class="gry">нет плана</span>';
      const good = [...t.get('actual_qty').keys()].map((u) => pct('%s %s', [this.n(pct('total.%s.good.%s', [d, u])), esc(u)]))
        .join(', ') || '<span class="gry">нет выпуска</span>';
      figs.push(['', good, pct('годных; план: %s; единицы не складываются%s', [plan, prov])]);
    }
    figs.push(['o', this.pct(pct('oee.%s.oee', [d])), 'OEE площадки']);
    if (t.get('events') === null) {
      figs.push(['', '<span class="gry">○ нет</span>', 'простои не посчитаны: ' + (!this.m.get('meta').get('files_used').has('downtime')
        ? 'выгрузки простоев нет' : 'выгрузка простоев не покрывает сутки')]);
    } else {
      let dtt = pct('простой, %s %s', [this.n(pct('dt.%s.events', [d])), OF.forma(ili(this.val(pct('dt.%s.events', [d])), 0),
        'событие', 'события', 'событий')]);
      if (this.known(pct('dtrub.%s', [d]))) dtt += pct('; это %s&nbsp;₽', [this.n(pct('dtrub.%s', [d]))]);
      figs.push(['', pct('%s мин', [this.n(pct('dt.%s.minutes', [d]))]), dtt]);
    }
    if (this.known(pct('scraprub.%s.total', [d]))) {
      figs.push(['', pct('%s&nbsp;₽', [this.n(pct('scraprub.%s.total', [d]))]), 'брак по плановой себестоимости']);
    }
    const cells = figs.map(([k, v, p]) => pct('<div%s><b>%s</b>%s</div>', [k ? pct(' class="%s"', [k]) : '', v, p])).join('');
    return pct('<section id="key"><div class="figs" style="--k:%d">%s</div>%s</section>', [figs.length, cells, this.planfact()]);
  }

  planfact() {
    const t = G(this.m, 'today');
    const d = this.d;
    if (!T(t) || !T(t.get('parts'))) return '<p>Плана и выпуска за сутки нет.</p>';
    const words = new Map([['held out', ['na', 'план не учтён, факт отложен']], ['unit conflict', ['na', 'несопоставимо: разные единицы']],
      ['no plan', ['na', 'нет плана']], ['no output', ['warn', 'нет выпуска']]]);
    const mxs = [...t.get('parts').keys()].map((p) => Math.max(ili(this.val(pct('out.%s.%s.planned', [d, p])), 0),
      ili(this.val(pct('out.%s.%s.good', [d, p])), 0)));
    const mx = Math.max(...(mxs.length ? mxs : [0]));
    const rows = [];
    for (const [part, a] of t.get('parts')) {
      const k = pct('out.%s.%s', [d, part]);
      const pl = this.val(k + '.planned'), gd = this.val(k + '.good');
      let bars, right;
      if (a.get('status') === 'comparable' && mx) {
        bars = pyPercent('<div class="plan" style="width:%.1f%%"></div><div class="fact" style="width:%.1f%%"></div>', [
          pl / mx * 100, ili(gd, 0) / mx * 100]);
        const v = ili(this.val(k + '.variance'), 0);
        right = pct('<b%s>%s&nbsp;%s</b>%s&nbsp;%%', [v < 0 ? '' : ' class="ok"', this.n(k + '.variance'),
          esc(ili(a.get('item_unit'), '')), this.n(k + '.variance_pct', 1, 1)]);
      } else {
        const [kind, word] = I(words, a.get('status'));
        bars = pct('<div class="small" style="padding-top:6px">%s</div>', [chip(kind, word)]);
        right = '';
      }
      let prov = '';
      if (T(a.get('provisional'))) {
        prov = pct('<br>%s %s', [chip('warn', 'предварительно'), [...a.get('plan_spellings'), ...a.get('mes_spellings')]
          .map((s) => code(s)).join(' / ')]);
      }
      rows.push(pct('<div class="pf-row"><div class="nm">%s<span>план %s, годных %s%s</span></div><div class="bars">%s'
        + '</div><div class="d">%s</div></div>', [code(a.get('display')), this.n(k + '.planned', 1, null, '—'),
        this.n(k + '.good', 1, null, '—'), prov, bars, right]));
    }
    return pct('<div class="pf" role="img" aria-label="План и годные по позициям">%s<div class="legend"><span><i class="f">'
      + '</i>годные</span><span><i class="p"></i>недобор до плана</span><span>Штуки разных деталей сложены только '
      + 'для ориентира.</span></div></div>', [rows.join('')]);
  }

  decisions() {
    const dec = this.m.get('decisions');
    const down = new Map(this.m.get('exceptions').get('items').filter((x) => x.get('kind') === 'machine_down').map((x) => [x.get('ref'), x]));
    const items = [];
    for (const x of dec.get('shown')) {
      const k = x.get('kind');
      if (k === 'export') {
        const what = [];
        if (T(x.get('missing'))) {
          what.push(pct('Не пришли выгрузки: %s.', [x.get('missing').map((gg) => esc(gg.replace('не пришла выгрузка ', ''))).join(', ')]));
        }
        for (const role of x.get('untrusted')) {
          what.push(pct('В выгрузке «%s» строки из будущего — в счёт не взяты.', [esc(Page.role_name(role))]));
        }
        if (T(x.get('stale'))) what.push('Старые выгрузки.');
        if (!what.length) what.push('Новейшие сутки в выгрузках старше вчерашних.');
        const vid = T(x.get('missing')) || T(x.get('untrusted')) ? 'umb' : 'och';
        items.push(pct('<li data-kind="export"><span class="mk %s">%s</span><span><b>%s</b> Проверить задание '
          + 'выгрузки в 1С и MES и пересобрать отчёт.</span></li>', [vid, vid === 'umb' ? '■' : '▲', what.join(' ')]));
      } else if (k === 'machine') {
        const a = x.get('asset');
        const ex = g(down, a) || new Map();
        const vliyanie = ili(G(ex, 'commitment_impact'), '');
        const zadet = vliyanie.startsWith('заказ клиента') ? 'задет ' + esc(vliyanie) : '';
        const prichina = T(G(x, 'has_cause')) ? this.ft(pct('cause.%s', [a])) : '';
        const chashche = T(x.get('has_text')) ? pct('; чаще всего записано: «%s»', [this.ft('decision.machine.text')]) : '';
        const mesyac = pct('За месяц на %s пришлось %s мин простоя, %s всех%s%s.', [
          code(a), this.n(x.get('minutes_key')), this.pct('decision.machine.share'),
          T(x.get('approximate')) ? ' (приблизительно: часть минут не доверена)' : '', chashche]);
        const s = [];
        if (T(x.get('down_since'))) {
          s.push(pct('<b class="umb">%s стоит с %s%s.</b>', [code(a), esc(this.kogda(x.get('down_since'))),
            zadet && !prichina ? ', ' + zadet : '']));
          if (prichina) s.push(pct('%s%s.', [prichina, zadet ? '; ' + zadet : '']));
          const mes_end = G(ili(G(ex, 'detail'), new Map()), 'mes_end');
          if (T(G(x, 'down_by_record')) && T(mes_end)) {
            let konec = this.kogda(mes_end);
            if (konec.split(', ')[0] === this.kogda(x.get('down_since')).split(', ')[0] && konec.includes(', ')) {
              konec = 'в ' + konec.split(', ')[1];
            }
            s.push(pct('В MES эта остановка закрыта %s — уточните у мастера, стоит ли станок сейчас.', [esc(konec)]));
          }
          s.push(mesyac);
        } else {
          s.push('<b>' + mesyac + '</b>');
          if (prichina) s.push(prichina + '.');
        }
        if (T(x.get('safety'))) s.push('Угроза безопасности по записи поломки — см. раздел «Безопасность».');
        else if (!T(x.get('assessed'))) s.push('Безопасность не оценивалась: записи поломки по станку нет.');
        if (T(x.get('precaution'))) {
          const why = T(x.get('repeat_failure')) ? 'аварийных ремонтов за полгода: ' + this.n('decision.machine.corrective')
            : 'в ремонтах записано заклинивание или задир';
          s.push(pct('Предосторожность, не вывод: до осмотра — работы на станке только по наряду-допуску, с '
            + 'отключением и бирками (%s).', [why]));
        }
        const vid = T(x.get('down_since')) ? ['umb', '■'] : ['och', '▲'];
        items.push(pct('<li data-kind="machine"><span class="mk %s">%s</span><span>%s</span></li>', [vid[0], vid[1], s.join(' ')]));
      } else if (k === 'quality_hold') {
        items.push(pct('<li data-kind="quality_hold"><span class="mk och">▲</span><span><b>Партия %s задержана по '
          + 'акту %s.</b> Заказ %s, заказчик %s. Решить, что делать с партией.</span></li>', [
          code(x.get('lot')), code(x.get('ncr')), code(x.get('work_order')), esc(x.get('customer'))]));
      } else if (k === 'late_orders') {
        items.push(pct('<li data-kind="late_orders"><span class="mk och">▲</span><span><b>Опаздывают заказы: %s.</b> '
          + 'Недостаёт %s ед.%s: %s.</span></li>', [this.n('decision.late.count'), this.n('decision.late.units'),
          T(x.get('rub_known')) ? pct(', на %s ₽ по плановой себестоимости', [this.n('decision.late.rub')]) : ', в рублях не оценено',
          x.get('work_orders').map((w) => code(w)).join(', ')]));
      }
    }
    const names = new Map([['export', 'выгрузки'], ['machine', 'станок'], ['quality_hold', 'задержанная партия'],
      ['late_orders', 'опаздывающие заказы']]);
    const rest = T(dec.get('rest')) ? pct('<p class="small">Ещё ждут решения: %s.</p>', [dec.get('rest').map((k) => I(names, k)).join(', ')]) : '';
    if (!items.length) {
      items.push('<li><span class="mk gry">·</span><span>Решать сегодня нечего: выгрузки на месте, '
        + 'станки не стоят, задержанных партий и опозданий нет.</span></li>');
    }
    return pct('<section id="decisions"><h2>Решить на планёрке</h2><ol class="decide">%s</ol>%s</section>', [items.join(''), rest]);
  }

  oee() {
    const t = G(this.m, 'today');
    const d = this.d;
    if (!T(t) || !T(t.get('oee_by_asset'))) {
      return '<section id="oee"><h2>OEE по оборудованию</h2><p>В плане за сутки нет оборудования — OEE не '
        + 'считается.</p></section>';
    }
    const down = new Set(this.m.get('exceptions').get('items').filter((x) => x.get('kind') === 'machine_down').map((x) => x.get('ref')));
    const rows = [];
    const izv = t.get('oee_by_asset').map((r) => [this.val(pct('oee.%s.%s.oee', [d, r.get('asset')])), r.get('asset')])
      .filter((x) => x[0] !== null).sort(sravnit);
    for (const r of t.get('oee_by_asset')) {
      const k = pct('oee.%s.%s', [d, r.get('asset')]);
      const why = this.fts(k + '.why').join('<br>');
      const mark = down.has(r.get('asset')) ? '<br>' + chip('down', 'стоит') : '';
      const cells = ['availability', 'performance', 'quality', 'oee'].map((c) => pct('<td class="n">%s</td>', [
        this.known(pct('%s.%s', [k, c])) ? this.pct(pct('%s.%s', [k, c])) : chip('na', 'нет данных')])).join('');
      const v = this.val(k + '.oee');
      const bar = v !== null ? pyPercent('<div class="t"><i%s style="width:%.1f%%"></i></div>', [
        down.has(r.get('asset')) ? ' class="u"' : '', Math.min(1.0, v) * 100]) : '';
      rows.push(pct('<tr><td><b>%s</b>%s</td>%s<td class="oee-bar">%s%s</td></tr>', [
        code(r.get('asset')), mark, cells, bar, why ? pct('<span class="small">%s</span>', [why]) : '']));
    }
    const vs = this.val(pct('oee.%s.oee', [d]));
    const pl = pct('<tr class="total"><td>Площадка</td>%s<td class="oee-bar">%s</td></tr>', [
      ['availability', 'performance', 'quality', 'oee'].map((c) => pct('<td class="n">%s</td>', [this.pct(pct('oee.%s.%s', [d, c]))])).join(''),
      vs !== null ? pyPercent('<div class="t"><i style="width:%.1f%%"></i></div>', [Math.min(1.0, vs) * 100]) : '']);
    let zag = 'OEE по оборудованию';
    if (izv.length > 1) zag = pct('OEE: ниже всех — %s, %s', [code(izv[0][1]), this.pct(pct('oee.%s.%s.oee', [d, izv[0][1]]))]);
    const over = t.get('oee_by_asset').filter((r) => ili(N(r.get('performance')), 0) > 1).map((r) => r.get('asset'));
    const note = over.length ? pct('<p>Производительность выше нормы у %s — похоже, норма штучного времени устарела.</p>', [
      over.map((a) => code(a)).join(', ')]) : '';
    const excl = this.fts(pct('oee.%s.excluded', [d])).map((f) => '<li>' + f + '</li>').join('');
    return pct('<section id="oee"><h2>%s</h2><div class="scroll"><table><thead><tr><th>Станок</th><th class="n">Доступность'
      + '</th><th class="n">Производительность</th><th class="n">Качество</th><th class="n">OEE</th><th></th></tr>'
      + '</thead><tbody>%s%s</tbody></table></div>%s<p class="small">Качество: %s. Производительность: %s. Плановые '
      + 'остановки (ППР, %s мин) вычтены из планового времени и в простой не входят. Если одной составляющей '
      + 'нет, OEE не считается.</p>%s</section>', [
      zag, rows.join(''), pl, note, this.ft(pct('oee.%s.convention', [d])), this.ft(pct('oee.%s.perf_convention', [d])),
      this.n(pct('ppr.%s', [d]), 1, null, '—'), excl ? pct('<h3>Не вошло в OEE площадки</h3><ul class="l">%s</ul>', [excl]) : '']);
  }

  bars(rk, kind, edinica = 'мин') {
    const rows = rk.get('by_' + kind);
    const p = pct('dt.%s.%s', [rk.get('label'), kind]);
    if (!rows.length) return pct('<p class="small">%s</p>', [kind === 'asset' ? 'Событий нет.' : 'Событий с кодом причины нет.']);
    const mx = Math.max(...rows.map((a) => ili(this.val(pct('%s.%s.minutes', [p, a.get('key')])), 0)));
    const down = new Set(this.m.get('exceptions').get('items').filter((x) => x.get('kind') === 'machine_down').map((x) => x.get('ref')));
    const out = [pct('<div class="hb head"><span>%s</span><span></span><span class="v">%s</span></div>', [
      kind === 'asset' ? 'Станок' : 'Причина', edinica])];
    for (const a of rows) {
      const q = pct('%s.%s', [p, a.get('key')]);
      const v = ili(this.val(q + '.minutes'), 0);
      const kl = kind === 'asset' && down.has(a.get('key')) ? ' class="u"' : '';
      out.push(pyPercent('<div class="hb"><span>%s</span><div class="t"><i%s style="width:%.1f%%"></i></div>'
        + '<span class="v">%s</span></div>', [code(a.get('key')), kl, mx ? v / mx * 100 : 0, this.n(q + '.minutes')]));
    }
    return out.join('');
  }

  downtime() {
    const rks = ili(G(this.m, 'downtime'), new Map());
    if (!T(rks)) {
      return pct('<section id="downtime"><h2>Простои</h2><p>%s %s — простоев не видно, это не '
        + '«простоев не было».</p></section>', [chip('na', 'нет данных:'), !this.m.get('meta').get('files_used').has('downtime')
        ? 'выгрузки простоев нет' : 'выгрузка простоев не покрывает сутки отчёта']);
    }
    const cols = [];
    for (const [name, rk] of [['Сутки ' + this.dm(this.d), rks.get('day')], ['Месяц до ' + this.dm(this.d), rks.get('month')]]) {
      if (!name.startsWith('Сутки') && rk === rks.get('day')) continue;
      const lab = rk.get('label');
      const ev = ili(this.val(pct('dt.%s.events', [lab])), 0);
      const c = [pct('<h3>%s — %s мин, %s %s</h3>', [name, this.n(pct('dt.%s.minutes', [lab])), this.n(pct('dt.%s.events', [lab])),
        OF.forma(ev, 'событие', 'события', 'событий')]),
      pct('<div class="hbw">%s</div>', [this.bars(rk, 'asset')]),
      pct('<div class="hbw" style="margin-top:14px">%s</div>', [this.bars(rk, 'code')])];
      const first_ev = rk.get('by_asset_events').length ? rk.get('by_asset_events')[0].get('key') : null;
      const first_min = rk.get('by_asset').length ? rk.get('by_asset')[0].get('key') : null;
      const ue = ili(this.val(pct('dt.%s.uncoded_events', [lab])), 0);
      const hvost = [];
      if (T(this.val(pct('dt.%s.ongoing', [lab])))) {
        hvost.push(pct('Ещё идут: %s — их минуты не оценены и в сумму не входят.', [this.n(pct('dt.%s.ongoing', [lab]))]));
      }
      if (T(this.val(pct('dt.%s.held', [lab])))) hvost.push(pct('Минуты не доверены у %s — они вне суммы.', [this.n(pct('dt.%s.held', [lab]))]));
      if (T(first_ev) && !C.ravno(first_ev, first_min)) hvost.push(pct('По числу событий первым — %s.', [code(first_ev)]));
      c.push(pct('<p class="small" style="margin-top:8px">Без причины или «прочее» — %s %s из %s, %s минут. Чем '
        + 'больше эта доля, тем меньше веры рейтингу причин.%s</p>', [this.n(pct('dt.%s.uncoded_events', [lab])),
        OF.forma(ue, 'событие', 'события', 'событий'), this.n(pct('dt.%s.events', [lab])),
        this.pct(pct('dt.%s.uncoded_min_share', [lab]), 'не посчитано (минут нет)'), hvost.map((x) => ' ' + x).join('')]));
      cols.push(c.join(''));
    }
    const day = rks.get('day');
    let zag = 'Простои';
    if (day.get('by_asset').length > 1) {
      const top = day.get('by_asset')[0].get('key');
      zag = pct('Простои: за сутки %s из %s минут — %s', [this.n(pct('dt.%s.asset.%s.minutes', [day.get('label'), top])),
        this.n(pct('dt.%s.minutes', [day.get('label')])), code(top)]);
    }
    const flags = this.fts('integrity.dt');
    return pct('<section id="downtime"><h2>%s</h2><div class="two">%s</div>%s</section>', [zag,
      cols.map((c) => '<div>' + c + '</div>').join(''),
      flags.length ? pct('<h3>Минуты вне сумм</h3><ul class="l">%s</ul>', [flags.map((f) => '<li>' + f + '</li>').join('')]) : '']);
  }

  money() {
    const t = G(this.m, 'today');
    const d = this.d;
    if (!T(t)) return '<section id="money"><h2>Потери в рублях</h2><p>Сутки не посчитаны.</p></section>';
    const rows = [];
    for (const sp of t.get('scrap')) {
      rows.push(pct('<tr><td>%s</td><td class="n">%s %s</td><td class="n">%s</td><td class="n">%s</td></tr>', [
        code(sp.get('display')), this.n(pct('scrap.%s.%s', [d, sp.get('part')]), 1, null, 'не записан'), esc(ili(sp.get('unit'), '')),
        this.n(pct('scraprub.%s.%s', [d, sp.get('part')]), 1, null, 'не оценено'),
        this.pct(pct('scrapshare.%s.%s', [d, sp.get('part')]), '—')]));
    }
    if (rows.length) {
      rows.push(pct('<tr class="total"><td>Брак</td><td></td><td class="n">%s</td><td></td></tr>', [
        this.n(pct('scraprub.%s.total', [d]), 1, null, 'не оценён')]));
    }
    const src = g(new Map([['confirmed', 'по подтверждённой ставке'], ['placeholder', 'по временной ставке, она не подтверждена']]),
      t.get('rate_source'));
    let dtt;
    if (this.known(pct('dtrub.%s', [d]))) {
      rows.push(pct('<tr class="total"><td>Простой, %s мин</td><td></td><td class="n">%s</td><td></td></tr>', [
        this.n(pct('dt.%s.minutes', [d])), this.n(pct('dtrub.%s', [d]))]));
      dtt = src ? pct('Простой — %s.', [src]) : '';
    } else {
      dtt = pct('%s Простой в рублях не оценён.', [chip('na', '')]);
    }
    if (T(this.m.get('week_over_week').get('skip'))) dtt += ' Сравнить с прошлой неделей нельзя: её нет в выгрузках.';
    const rid = pct('ratio.%s.downtime_vs_scrap', [d]);
    const raz = this.figs.has(rid) ? this.val(rid) : null;
    let zag = 'Потери в рублях';
    if (T(raz)) zag = pct('Потери в рублях: простой обошёлся в %s %s дороже брака', [this.n(rid), OF.forma(raz, 'раз', 'раза', 'раз')]);
    const unp = this.fts(pct('unpriced.%s', [d])).map((f) => '<li>' + f + '</li>').join('');
    return pct('<section id="money"><h2>%s</h2><div class="scroll"><table><thead><tr><th>Позиция</th><th class="n">Брак'
      + '</th><th class="n">Оценка, ₽</th><th class="n">Доля оценённого</th></tr></thead><tbody>%s</tbody></table>'
      + '</div><p class="small">Брак оценён по плановой себестоимости без НДС — это оценка, не списание. %s</p>%s</section>', [
      zag, rows.join('') || '<tr><td colspan="4">Выпуска нет.</td></tr>', dtt,
      unp ? pct('<h3>Не оценено</h3><ul class="l">%s</ul>', [unp]) : '']);
  }

  wow() {
    const w = this.m.get('week_over_week');
    if (T(w.get('skip'))) return '';      // «прошлой недели нет» — одной фразой под потерями в рублях, как в макете
    const rows = [];
    for (const [k, name, scale] of [['output_vs_plan', 'Выпуск к плану', 100], ['availability', 'Доступность, среднее', 100],
      ['quality', 'Качество, среднее', 100], ['downtime_minutes', 'Простой, мин', 1], ['scrap_rub', 'Брак, руб.', 1]]) {
      const cell = scale === 100 ? (lab) => this.pct(pct('wow.%s.%s', [lab, k]), '—') : (lab) => this.n(pct('wow.%s.%s', [lab, k]), 1, null, '—');
      rows.push(pct('<tr><td>%s</td><td class="n">%s</td><td class="n">%s</td></tr>', [name, cell('this'), cell('prev')]));
    }
    return pct('<section id="wow"><h2>Неделя к неделе</h2><p class="small">Эта неделя — суток: %s, прошлая — %s. %s.</p>'
      + '<div class="scroll"><table><thead><tr><th></th><th class="n">Эта</th><th class="n">Прошлая</th></tr>'
      + '</thead><tbody>%s</tbody></table></div></section>', [
      this.n('wow.this.days'), this.n('wow.prev.days'), esc(capitalize(w.get('basis'))), rows.join('')]);
  }

  /** Расхождения и что не оценили — сюда же замечания к выгрузкам и короткое «без замечаний» (макет). */
  exceptions() {
    const ex = this.m.get('exceptions');
    const shown = this.m.get('decisions').get('shown');
    const v_resheniyah = new Set(shown.filter((x) => x.get('kind') === 'machine').map((x) => G(x, 'asset')));
    const partii = new Set(shown.filter((x) => x.get('kind') === 'quality_hold').map((x) => G(x, 'ncr')));
    const out = [];
    const por = new Map([['machine_down', 0], ['quality_hold', 1], ['late_order', 2]]);
    const items = ex.get('items').map((x, i) => [x, i]).sort((a, b) => I(por, a[0].get('kind')) - I(por, b[0].get('kind')) || a[1] - b[1]);
    for (const [x] of items) {
      if (x.get('kind') === 'machine_down') {
        const ci = x.get('commitment_impact');
        const vliyanie = v_resheniyah.has(x.get('ref')) ? '' : (ci.startsWith('заказ клиента') ? pct(' Затронут %s.', [esc(ci)])
          : pct(' Заказ клиента %s.', [esc(ci.replace('не прослеживается: ', 'не виден: '))]));
        if (T(x.get('detail').get('mes_end'))) {
          out.push(pct('<li>%s %s.%s</li>', [chip('down', x.get('ref') + ':'), this.ft(pct('exc.conflict.%s', [x.get('ref')])), vliyanie]));
          continue;
        }
        const dg = G(x.get('detail'), 'diagnosis');
        let cause = '';
        if (!v_resheniyah.has(x.get('ref')) && T(dg) && T(G(dg, 'leading_cause')) && this.known(pct('cause.%s', [x.get('ref')]))) {
          cause = pct(' %s.', [this.ft(pct('cause.%s', [x.get('ref')]))]);
        }
        out.push(pct('<li>%s стоит с %s, минуты простоя ещё не оценены.%s%s</li>', [
          chip('down', x.get('ref')), esc(this.kogda(x.get('detail').get('down_since'))), cause, vliyanie]));
      } else if (x.get('kind') === 'quality_hold') {
        if (partii.has(x.get('ref'))) continue;
        out.push('<li>' + chip('warn', '') + 'Акт ' + code(x.get('ref')) + ' держит детали заказчика '
          + esc(x.get('detail').get('customer')) + '.</li>');
      } else {
        const w = x.get('ref');
        const vl = x.get('commitment_impact');
        out.push(pct('<li>%s заказ %s: годных %s из %s, срок %s.%s</li>', [
          chip('warn', 'Опаздывает'), code(w), this.n(pct('exc.late.%s.good', [w])),
          this.n(pct('exc.late.%s.ordered', [w])), fmt_day(x.get('detail').get('due')),
          vl.startsWith('заказ клиента') ? pct(' Затронут %s.', [esc(vl)]) : '']));
      }
    }
    for (const f of this.fts('exc.cannot')) out.push(pct('<li>%s%s.</li>', [chip('na', ''), f]));
    out.push('<li>' + chip('na', '') + 'Перенос в графике не предлагаем: выгрузки графика нет.</li>');
    for (const x of this.m.get('data_problems').get('numbered')) {
      out.push(pct('<li>%s%s.</li>', [chip('warn', ''), this.ft(pct('problem.%d', [x.get('n')]))]));
    }
    const chisto = this.fts('checked');
    if (chisto.length) out.push(pct('<li>Без замечаний: %s, повторов нет.</li>', [chisto.join(', ')]));
    return pct('<section id="exceptions"><h2>Расхождения и что не оценили</h2><ul class="l mks">%s</ul></section>', [out.join('')]);
  }

  /** Откуда данные — внизу, свёрнуто. */
  sources() {
    const meta = this.m.get('meta');
    const used = [...meta.get('files_used')].map(([r, f]) => pct('%s — %s', [esc(Page.role_name(r)), code(f)])).join('; ');
    const fids = [];
    for (const pre of ['assumption', 'skipped']) for (let i = 0; i < this.fts(pre).length; i++) fids.push(pct('%s.%d', [pre, i]));
    const notes = fids.map((fid) => this.ft(fid) + (strVse(this.raw(fid)).endsWith('.') ? '' : '.')).join(' ');
    return pct('<details class="tiho" id="sources"><summary>Откуда данные</summary><p class="small">%s: %s. %s Каждое '
      + 'число на странице — строка таблицы чисел %s (%s %s) с фильтром и источником. Отчёт только читает '
      + 'выгрузки: в 1С и MES ничего не записано.</p></details>', [
      this.ft('source.origin'), used, notes, code('числа.csv'), this.n('figures.rows'),
      OF.forma(ili(this.val('figures.rows'), 0), 'строка', 'строки', 'строк')]);
  }

  stamp() {
    const fr = this.m.get('freshness');
    let sost = 'данные свежие';
    const sl = new Map([['missing', '■ выгрузок нет'], ['untrusted', '■ не доверено'], ['stale', '▲ данные старые'],
      ['old', '▲ данные старые'], ['gap', '▲ неполно']]);
    for (const [kind] of fr.get('headline')) {
      sost = g(sl, kind, sost);
      break;
    }
    const pary = [['Документ', E.VID_DOKUMENTA], ['Площадка', this.m.get('meta').get('site')], ['Сутки', fmt_day(this.d)],
      ['Данные на', T(fr.get('data_as_of')) ? fmt_ts(fr.get('data_as_of')) : '—'],
      ['Посчитано', this.m.get('meta').get('run_time_local')], ['Состояние', sost]];
    return '<div class="stamp" style="--k:6">' + pary.map(([k, v]) => pct('<div><b>%s</b>%s</div>', [esc(k), OF.stroka_html(v)])).join('') + '</div>';
  }

  static role_name(role) {
    return g(ROLE_NAMES, role, role);
  }
}

Object.assign(E, { esc, code, chip, capitalize, Page });
void PyFloat;
