'use strict';
// supply.py, строки 599–1147 на JS: запрос (заготовка и проверка), стопы (флаг «вина поставщика», ревизия, гриф), спрос
// и пропуски, кандидаты, проверка того, что уходит наружу. Эталон — supply.py; функции — в общем объекте M.
const path = require('path');
const o = require('./obshchee.cjs');

const { PyError, re, str, ospath } = o._sovm;
const { M, T, N, g, G, I, D, pset, pct, strPy, or, keys, values, ravno, vIn, sorted, sortedSet, unikalnye, dlina } = o;
const Z = M.RZ;
const Otkaz = M.Otkaz;

// ---------------------------------------------------------------- запрос

M.ZAGOTOVKA = D([
  ['contract_version', M.KONTRAKT], ['event_ref', ''], ['site', ''], ['procedure', 'свободная'],
  ['buyer', D([['company', ''], ['nds_k_vychetu', null], ['reply_to', ''], ['tech_contact', '']])],
  ['part', D([['number', ''], ['name', ''], ['operation', ''], ['catalog_item', false],
    ['revision_drawing', D([['value', ''], ['source', '']])],
    ['revision_erp_location', ''], ['revision_erp', D([['value', ''], ['source', ''], ['as_of', '']])],
    ['revision_orders', []]])],
  ['security_marking', D([['value', ''], ['source', '']])], ['security_clearance', null],
  ['documents', [D([['name', ''], ['type', 'чертёж'], ['sheets', 1]])]],
  ['breaks', [D([['qty', 0], ['uom', 'шт']])]],
  ['demand', D([['usage', D([['file', ''], ['window', ['', '']], ['as_of', ''], ['uom', 'шт']])],
    ['open_orders', D([['value', null], ['uom', 'шт'], ['due', ''], ['as_of', ''], ['source', '']])],
    ['forecast', D([['value', null], ['uom', 'шт'], ['period', ''], ['source', '']])]])],
  ['delivery', D([['first_article_by', ''], ['start_event', ''], ['start_date', ''], ['schedule', ''], ['source', '']])],
  ['quality', D([['revision', ''], ['program_chosen', ''], ['clauses', [D([['name', ''], ['text', ''], ['program', '']])]]])],
  ['terms', D([['payment', ''], ['freight', ''], ['packaging', ''], ['liability', ''], ['tooling_ownership', '']])],
  ['response_due', ''],
  ['candidates', [D([['inn', ''], ['name', ''], ['approval_status', 'not_confirmed_approved'], ['basis', ''], ['email', ''],
    ['requalification', ''], ['incumbent', false], ['invite', true]])]],
  ['incumbent', D([['inn', ''], ['name', ''], ['unit_price', null], ['total', null], ['po_number', ''], ['source', ''],
    ['history', []]])],
  ['triggered_by', D([['kind', 'direct']])],
]);

const RX_INN = re.compile(String.raw`^\d{10}(\d{2})?$`);
const sstrip = (x) => str.strip(strPy(or(x, '')));

function zagruzit_zapros(P, ref) {
  const p = ospath.join(P, M.ZAPROS);
  if (!ospath.isfile(p)) {
    throw new Otkaz(10, 'NOZAPROS', pct('ТВОЯ РАБОТА: в папке события нет %s. Выполни `new %s` и заполни его по словам '
      + 'закупщика.', [M.ZAPROS, ref]));
  }
  const Zp = M._json(p);
  const osh = [];
  if (sstrip(G(Zp, 'event_ref')) !== ref) osh.push(pct('event_ref — «%s», а папка события — «%s»', [G(Zp, 'event_ref'), ref]));
  if (!sstrip(G(Zp, 'site'))) osh.push('site — площадка покупателя');
  let proc = sstrip(G(Zp, 'procedure')) || 'свободная';
  proc = proc.split('-ФЗ').join('').split(' ФЗ').join('');
  if (!M.REZHIMY.includes(proc)) osh.push('procedure — «свободная», «223» или «44»');
  pset(Zp, 'procedure', proc);
  const part = or(G(Zp, 'part'), D([]));
  for (const k of T(G(part, 'catalog_item')) ? ['number'] : ['number', 'operation']) {  // у проката работы нет
    if (!sstrip(G(part, k))) osh.push(pct('part.%s', [k]));
  }
  const br = or(G(Zp, 'breaks'), []);
  if (!T(br)) osh.push('breaks — хотя бы одно количество');
  o.seq(br).forEach((b, i) => {
    const q = G(b, 'qty');
    if (!o.jeChislo(q) || N(q) <= 0 || !sstrip(G(b, 'uom'))) osh.push(pct('breaks[%d] — количество больше нуля и единица', [i]));
  });
  const sm = G(or(G(Zp, 'security_marking'), D([])), 'value');
  if (!['нет', 'ДСП', 'гостайна'].includes(sstrip(sm))) {
    osh.push('security_marking.value — «нет», «ДСП» или «гостайна» (что стоит на чертеже и в документах)');
  }
  const nds = G(or(G(Zp, 'buyer'), D([])), 'nds_k_vychetu');
  if (!(nds === true || nds === false || nds === null || (o.jeChislo(nds) && (N(nds) === 0 || N(nds) === 1)))) {
    osh.push('buyer.nds_k_vychetu — true, false или null');
  }
  const kand = o.seq(or(G(Zp, 'candidates'), []));
  const inns = kand.map((c) => sstrip(G(c, 'inn')));
  for (const c of kand) {
    if (!RX_INN.match(sstrip(G(c, 'inn')))) {
      osh.push(pct('candidates: ИНН «%s» у «%s» — 10 или 12 цифр', [G(c, 'inn'), G(c, 'name')]));
    }
    if (!o.dictIn(G(c, 'approval_status'), M.ODOBRENIE_TEKST)) {
      osh.push(pct('candidates: approval_status у «%s» — approved, approved_single_source или not_confirmed_approved', [
        G(c, 'name')]));
    }
    if (!sstrip(G(c, 'name'))) osh.push(pct('candidates: у ИНН %s нет имени', [G(c, 'inn')]));
  }
  if (new Set(inns).size !== inns.length) osh.push('candidates: ИНН повторяется');
  if (osh.length) {
    throw new Otkaz(10, 'BADINPUT', pct('ТВОЯ РАБОТА: %s не принят:\n- %s\n\nИсправь по словам закупщика; чего у него нет — '
      + 'спроси, не подставляй. Затем повтори команду.', [M._put(p), osh.join('\n- ')]));
  }
  return Zp;
}

const _kandidaty = (Zp) => o.seq(or(G(Zp, 'candidates'), [])).slice();

const _priglasheny = (Zp) => _kandidaty(Zp).filter((c) => G(c, 'invite', true) !== false);

const _kand = (Zp, inn) => _kandidaty(Zp).find((c) => ravno(G(c, 'inn'), inn)) || null;

function _imya(Zp, inn, zapas = '') {
  const c = _kand(Zp, inn);
  return c ? I(c, 'name') : (zapas || pct('ИНН %s', [inn]));
}

const _q = (b) => pct('%s %s', [M.den(I(b, 'qty')), I(b, 'uom')]);

Object.assign(M, { zagruzit_zapros, _kandidaty, _priglasheny, _kand, _imya, _q });

// ---------------------------------------------------------------- стопы

/** {…}.get(k, по умолчанию) Python для словаря-постоянной: список и словарь в ключе — TypeError unhashable. */
function dget(d, k, dflt = null) {
  if (Array.isArray(k) || o.isDict(k)) throw new PyError('TypeError', "unhashable type: '" + o.tipPy(k) + "'");
  return o.own(d, k) ? d[k] : dflt;
}
M._dget = dget;

/** d.items() Python: не словарь — AttributeError. */
function items(d) {
  if (!o.isDict(d)) throw new PyError('AttributeError', "'" + o.tipPy(d) + "' object has no attribute 'items'");
  return o.items(d);
}

/** Флаг «вина поставщика» по договору supplier-caused-flag (пишет модуль качества, `capa flag`). */
function prochitat_flag(Zp, P = null) {
  const t = or(G(Zp, 'triggered_by'), D([]));
  const f = D(items(t).filter(([k]) => !['kind', 'flag_file'].includes(k)));
  if (T(G(t, 'flag_file'))) {
    let p = strPy(I(t, 'flag_file'));
    if (!ospath.isabs(p) && !ospath.isfile(p) && T(P)) p = ospath.join(P, p);
    const d = M._json(p);
    if (o.isDict(d)) o.update(f, d);
    else {   // dict.update(список пар), как у Python
      o.seq(d).forEach((x, i) => {
        const para = o.seq(x);
        if (para.length !== 2) {
          throw new PyError('ValueError', pct('dictionary update sequence element #%d has length %d; 2 is required', [i, para.length]));
        }
        if (typeof para[0] !== 'string') throw new PyError('TypeError', 'ключ словаря не строка');
        pset(f, para[0], para[1]);
      });
    }
  }
  return f;
}

const _ref_flaga = (f) => or(or(G(f, 'ncr_ref'), G(f, 'ref')), '');

/** Точка цепочки: по флагу действуют, только если владелец подтвердил его и назвал себя (см. supply.py). */
function vorota_flaga(f) {
  const ref = _ref_flaga(f);
  if (!ravno(G(f, 'approval_state'), 'approved')) {
    return pct('Отметка «вина поставщика» %s не подтверждена (состояние: %s). Подтверждает владелец отметки в модуле '
      + 'качества — тот, кто ведёт акт %s, с именем. Пока он не подтвердит, запрос поставщикам не готовлю: '
      + 'это вывод с последствиями, решает владелец отметки.', [ref, or(G(f, 'approval_state'), 'не указано'),
      or(ref, 'о несоответствии')]);
  }
  const kto = sstrip(G(f, 'approved_by'));
  if (!M.imya_cheloveka(kto) || !sstrip(G(f, 'approved_at'))) {
    return pct('Отметка «вина поставщика» %s подтверждена без имени или без времени (кто: «%s»). Действовать по ней '
      + 'нельзя: подтверждение владельца — с именем. Пусть владелец подтвердит отметку заново в модуле качества '
      + 'и назовёт себя.', [ref, kto || 'не указано']);
  }
  if (!sstrip(G(f, 'part_revision'))) return 'В отметке «вина поставщика» нет ревизии детали — сверить ревизию нечем, пакет не собираю.';
  if (!RX_INN.match(sstrip(G(f, 'supplier_inn')))) {
    return pct('В отметке «вина поставщика» %s нет ИНН поставщика — неясно, от кого уходим; пакет не собираю.', [ref]);
  }
  if (!Array.isArray(G(f, 'evidence_against')) || !Array.isArray(G(f, 'competing_candidates'))) {
    return pct('В отметке «вина поставщика» %s нет поля доводов против или конкурирующих причин — разбор не соблюдал '
      + 'своё правило: поставщика не обвиняют по половине картины. Пусть модуль качества поставит отметку заново.', [ref]);
  }
  return null;
}

/** Крючок цепочки «брак поставщика → другой поставщик». → [текст стопа или None, пометка события, флаг или None]. */
function stop_flaga(Zp, P = null) {
  const t = or(G(Zp, 'triggered_by'), D([]));
  if (!ravno(G(t, 'kind'), 'supplier_caused_flag')) return [null, '', null];
  const f = prochitat_flag(Zp, P);
  const stop = vorota_flaga(f);
  if (stop) return [stop, '', f];
  const ref = _ref_flaga(f);
  if (T(G(f, 'site')) && !ravno(I(f, 'site'), G(Zp, 'site'))) {
    return [pct('Отметка %s — о площадке «%s», а запрос — о площадке «%s». Отметка действует только для своей площадки.', [
      ref, I(f, 'site'), G(Zp, 'site')]), '', f];
  }
  const part = or(G(Zp, 'part'), D([]));
  if (T(G(f, 'part_number')) && M._norm(I(f, 'part_number')) !== M._norm(G(part, 'number'))) {
    return [pct('Отметка %s — о детали %s, а запрос — о детали %s. Это разные детали, пакет не собираю.', [
      ref, I(f, 'part_number'), G(part, 'number')]), '', f];
  }
  const rev = G(or(G(part, 'revision_drawing'), D([])), 'value');
  if (sstrip(rev) && !T(G(part, 'catalog_item')) && _rev(rev) !== _rev(I(f, 'part_revision'))) {
    return [pct('Ревизия в отметке %s — «%s», а на чертеже запроса — «%s». Брак был на другой ревизии или чертёж не '
      + 'тот; решает владелец конструкторской документации.', [ref, I(f, 'part_revision'), rev]), '', f];
  }
  if (ravno(G(f, 'confidence'), 'low') || G(f, 'is_leading_candidate') === false) {
    return [null, 'пробный поиск другого поставщика, вина не установлена', f];
  }
  return [null, pct('по отметке «вина поставщика» %s', [ref]), f];
}

M.UVERENNOST = D([['high', 'высокая'], ['medium', 'средняя'], ['low', 'низкая']]);
M.POVTOR = D([['first_occurrence', 'впервые — поиск по прежним актам совпадений не дал'],
  ['recurrence_prior_capa_held', 'было раньше, прежняя мера удержалась'],
  ['recurrence_prior_capa_failed', 'повтор после 8D — прежняя мера не удержалась'],
  ['no_searchable_history', 'истории для поиска нет — это не «впервые»']]);

/** Время записи набора (флаг качества) — с поясом, по общему разбору; без пояса или не время — None. */
function _vremya(s) {
  let d;
  try {
    d = Z.vremya(s, null, false);
  } catch (e) {
    if (e instanceof Z.Otkaz) return null;
    throw e;
  }
  return d !== null && d.tzinfo ? d : null;
}

const vremya16 = (x) => o.srez(strPy(x), 0, 16).split('T').join(' ');

/** Что флаг передаёт закупщику — внутренние строки пакета. */
function flag_stroki(Zp, f) {
  const opr = dget(D([['supplier_caused', 'вина поставщика'], ['supplier_contributing', 'поставщик — одна из причин'],
    ['not_supplier_caused', 'не вина поставщика']]), G(f, 'determination'), or(G(f, 'determination'), '—'));
  let s = ['', '## Отметка «вина поставщика» (внутреннее)',
    pct('Акт %s%s: %s, уверенность %s%s; подтвердил %s, %s.', [
      _ref_flaga(f), T(G(f, 'capa_ref')) ? pct(', 8D %s', [I(f, 'capa_ref')]) : '', opr,
      dget(M.UVERENNOST, G(f, 'confidence'), or(G(f, 'confidence'), 'не указана')),
      G(f, 'is_leading_candidate') !== false ? '' : ', не первый кандидат', I(f, 'approved_by'),
      vremya16(I(f, 'approved_at'))]),
    pct('Поставщик из отметки: %s, ИНН %s%s.', [or(G(f, 'supplier_name'), '—'), I(f, 'supplier_inn'),
      T(G(f, 'purchase_doc')) ? pct(', %s', [I(f, 'purchase_doc')]) : ''])];
  if (T(G(f, 'lot_number'))) {
    s.push(pct('Партия: %s%s.', [I(f, 'lot_number'), G(f, 'qty_affected') !== null
      ? pct(', под подозрением %s %s', [M.den(I(f, 'qty_affected')), or(G(f, 'uom'), '')]) : '']));
  } else {
    s.push('Партии в отметке нет — круг шире: под подозрением вся деталь от этого поставщика.');
  }
  s = s.concat(['Доводы за:'], o.seq(or(G(f, 'evidence_for'), [])).map((x) => pct('- %s', [x])));
  const protiv = o.seq(I(f, 'evidence_against')).map((x) => pct('- %s', [x]));
  s = s.concat(['Доводы против:'], protiv.length ? protiv : ['- доводов против не найдено']);
  const konk = o.seq(I(f, 'competing_candidates')).map((x) => pct('- %s', [x]));
  s = s.concat(['Конкурирующие причины:'], konk.length ? konk : ['- других кандидатов нет']);
  if (T(G(f, 'recurrence'))) s.push(pct('Повтор: %s.', [dget(M.POVTOR, I(f, 'recurrence'), I(f, 'recurrence'))]));
  const vyh = _vremya(G(f, 'escape_detected_at'));
  const opr_t = _vremya(G(f, 'determination_made_at'));
  s.push(pct('Отметки: выход к заказчику — %s; определение — %s; запрос поставщикам — дата первой отправки письма.', [
    vyh ? vremya16(I(f, 'escape_detected_at')) : 'выхода не было или время не указано',
    opr_t ? vremya16(I(f, 'determination_made_at')) : 'не указано']));
  s.push('Время определения — средняя из трёх отметок (выход к заказчику → определение → запрос '
    + 'поставщикам), задним числом не восстанавливается.');
  if (M._kandidaty(Zp).some((c) => ravno(G(c, 'inn'), I(f, 'supplier_inn')) && G(c, 'invite', true) !== false)) {
    s.push('Поставщик из отметки приглашён в этот запрос — это не другой поставщик; решение закупщика.');
  }
  return s;
}

/** Два отрезка цепочки по трём отметкам: выход → определение, определение → запрос поставщикам. */
function otrezki_flaga(f, rfq) {
  const vyh = _vremya(G(f, 'escape_detected_at')), opr = _vremya(G(f, 'determination_made_at')), d = M._data(rfq);
  if (!opr || !T(d)) return '';
  let o1;
  if (vyh) {
    const ch = opr.sub(vyh).total_seconds() / 3600;
    o1 = pct('выход → определение: %s', [ch < 48 ? pct('%d ч', [o._sovm.pyRound(ch)]) : pct('%d дн.', [o._sovm.pyRound(ch / 24)])]);
  } else {
    o1 = 'выход → определение: выхода к заказчику не было';
  }
  return pct(' Отрезки цепочки: %s; определение → запрос: %d дн.', [o1, d.sub(opr.date()).days]);
}

function _rev(s) {
  s = M._norm(s);
  s = re.sub(String.raw`^(?:изм\.?|изменение|ред\.?|редакция|ревизия|rev\.?)\s*`, '', s);
  return str.strip(s, ' .');
}

Object.assign(M, { prochitat_flag, _ref_flaga, vorota_flaga, stop_flaga, _vremya, flag_stroki, otrezki_flaga, _rev });

function stop_revizii(Zp) {
  const part = I(Zp, 'part');
  if (T(G(part, 'catalog_item'))) return [null, 'чертежа нет — запрос по техническим условиям, ревизия не сверяется'];
  const rd = or(G(part, 'revision_drawing'), D([]));
  if (!sstrip(G(rd, 'value'))) return ['Ревизии чертежа нет: её читают в основной надписи чертежа. Без неё пакет не собираю.', ''];
  if (!re.search('надпис|штамп', strPy(or(G(rd, 'source'), '')), re.I)) {
    return [pct('Ревизия чертежа «%s» взята из «%s», а не из основной надписи. Имя файла — не ревизия: прочитайте '
      + 'основную надпись.', [G(rd, 'value'), or(G(rd, 'source'), 'неизвестно откуда')]), ''];
  }
  const re_ = or(G(part, 'revision_erp'), D([]));
  if (!sstrip(G(re_, 'value'))) {
    if (!sstrip(G(part, 'revision_erp_location'))) {
      return ['Где в 1С хранится ревизия детали, не задано — сверить чертёж с номенклатурой нечем. Пакет '
        + 'заблокирован, пока предприятие не назовёт это место (реквизит, характеристика или суффикс '
        + 'обозначения).', ''];
    }
    return [pct('В выгрузке номенклатуры 1С (%s) ревизии детали %s нет. Пакет заблокирован до сверки.', [
      G(part, 'revision_erp_location'), I(part, 'number')]), ''];
  }
  const vse = [['чертёж', G(rd, 'value'), G(rd, 'source'), '']];
  vse.push(['номенклатура 1С', G(re_, 'value'), G(re_, 'source'), M._na(G(re_, 'as_of'))]);
  for (const z of o.seq(or(G(part, 'revision_orders'), []))) {
    vse.push(['открытый заказ', G(z, 'value'), G(z, 'source'), M._na(G(z, 'as_of'))]);
  }
  if (new Set(vse.map((v) => _rev(v[1]))).size > 1) {
    const stroki = vse.map(([k, v, s, d]) => pct('- %s: изм. %s — %s%s', [k, v, or(s, 'источник не указан'),
      T(d) ? pct(', на %s', [d]) : '']));
    return [pct('Останавливаюсь до сборки пакета: ревизии расходятся.\n%s\nОдновременно верными они быть не могут. '
      + 'Обе ревизии поставщику не отправляю — какая действует, решает владелец конструкторской документации '
      + 'на предприятии.', [stroki.join('\n')]), ''];
  }
  return [null, pct('ревизия сверена: изм. %s — чертёж (%s), номенклатура 1С (%s%s)%s', [
    G(rd, 'value'), G(rd, 'source'), G(re_, 'source'),
    T(G(re_, 'as_of')) ? pct(', на %s', [M._na(I(re_, 'as_of'))]) : '',
    T(G(part, 'revision_orders')) ? ', открытые заказы' : ''])];
}

function stop_grifa(Zp) {
  const sm = or(G(Zp, 'security_marking'), D([]));
  const znachenie = G(sm, 'value');
  const nashli = [];
  if (!ravno(znachenie, 'нет')) nashli.push(pct('гриф «%s» — %s', [znachenie, or(G(sm, 'source'), 'источник не указан')]));
  for (const d of o.seq(or(G(Zp, 'documents'), []))) {
    for (const pole of ['name', 'marking', 'note']) {
      const m = M.GRIF_RX.search(strPy(or(G(d, pole), '')));
      if (m) nashli.push(pct('«%s» — документ «%s»', [m.group(0), G(d, 'name')]));
    }
  }
  for (const pole of ['name', 'operation', 'note']) {
    const m = M.GRIF_RX.search(strPy(or(G(I(Zp, 'part'), pole), '')));
    if (m) nashli.push(pct('«%s» — деталь, поле %s', [m.group(0), pole]));
  }
  if (!nashli.length) return [null, pct('грифа нет (%s)', [or(G(sm, 'source'), 'источник не указан')])];
  const razr = or(G(Zp, 'security_clearance'), D([]));
  if (ravno(znachenie, 'ДСП') && T(G(razr, 'allowed_by'))
      && !nashli.some((n) => str.lower(n).includes('гостайн') || str.lower(n).includes('секрет'))) {
    return [null, pct('гриф ДСП: работа разрешена профилем предприятия (аттестованный контур) — разрешил %s%s', [
      I(razr, 'allowed_by'), T(G(razr, 'at')) ? pct(', %s', [I(razr, 'at')]) : ''])];
  }
  return [pct('Останавливаюсь до сборки пакета: в документах закрытые сведения.\n%s\nЧто из этого можно передать '
    + 'поставщику и кому, решает ответственный за режим секретности на предприятии. Годность поставщика к '
    + 'таким сведениям я не оцениваю.', [nashli.map((n) => '- ' + n).join('\n')]), ''];
}

Object.assign(M, { stop_revizii, stop_grifa });

// ---------------------------------------------------------------- спрос и пропуски

/** Три числа спроса — посчитанные кодом или явно отсутствующие. → [строки, цифры, пропуски]. */
function spros(Zp, P) {
  const d = or(G(Zp, 'demand'), D([]));
  const stroki = [], cifry = [], propuski = [];
  const u = or(G(d, 'usage'), D([]));
  if (T(G(u, 'file'))) {
    const fayl = I(u, 'file');
    let p = ospath.isabs(fayl) ? fayl : ospath.join(P, fayl);
    if (!ospath.isfile(p) && ospath.isfile(fayl)) p = fayl;  // путь от рабочей папки, как во всех модулях
    const okno = or(G(u, 'window'), ['', '']);
    const ot = M._data(I(okno, 0)), do_ = M._data(o.seq(okno).length > 1 ? I(okno, 1) : '');
    if (!T(ot) || !T(do_)) throw new Otkaz(10, 'BADINPUT', 'ТВОЯ РАБОТА: demand.usage.window — две даты окна, «с» и «по».');
    if (!ospath.isfile(p)) throw new Otkaz(12, 'NOFILE', pct('ТВОЯ РАБОТА: файл %s не открывается.', [M._put(p)]));
    let tab;
    try {
      tab = Z.chitat_csv(p);
    } catch (e) {
      if (e instanceof Z.Otkaz) throw new Otkaz(10, 'ENCODING', pct('ТВОЯ РАБОТА: выгрузка %s не читается: %s.', [M._put(p), e.prichina]));
      throw e;
    }
    const shapka = tab.stroki.length ? tab.stroki[0].map((h) => str.strip(h)) : [];
    const stroki_csv = tab.stroki.slice(1).filter((r) => r.some((c) => str.strip(c)))
      .map((r) => D(shapka.slice(0, Math.min(shapka.length, r.length)).map((h, i) => [h, r[i]])));
    const iKol = shapka.indexOf('количество');
    const znak_kol = iKol >= 0 ? (Z.znaki_stolbcov(tab.stroki, tab.razdelitel).get(iKol) ?? null) : null;
    let summa = 0.0, n = 0, budushchie = 0;
    const edinicy = [];
    const na_u = M._na_vneshne(u, propuski, 'выгрузки потребления');
    for (const s of stroki_csv) {
      const den_ = M._data(G(s, 'дата'));
      if (!T(den_) || !(+ot <= +den_ && +den_ <= +do_)) continue;
      if (M._budushchaya(den_)) {
        budushchie += 1;  // расход, датированный будущим, не считаю
        continue;
      }
      let kol;
      try {
        kol = M.kolichestvo(G(s, 'количество'), znak_kol);
      } catch (e) {
        if (e instanceof Z.Otkaz) {
          throw new Otkaz(10, 'NUMBER', pct('СКАЖИ ЧЕЛОВЕКУ дословно:\n«В выгрузке потребления %s (строка от %s) '
            + 'количество не прочитать однозначно: %s.»', [ospath.basename(p), den_.isoformat(), e.prichina]));
        }
        throw e;
      }
      if (kol === null) continue;
      summa += N(kol);
      n += 1;
      const ed = str.strip(or(or(G(s, 'ед'), G(u, 'uom')), ''));
      if (!edinicy.includes(ed)) edinicy.push(ed);
    }
    if (edinicy.length > 1) {
      throw new Otkaz(10, 'UNITS', pct('СКАЖИ ЧЕЛОВЕКУ дословно:\n«В выгрузке потребления разные единицы: %s. Разные '
        + 'единицы я не складываю — нужен коэффициент пересчёта из справочника 1С.»', [sorted(edinicy).join(', ')]));
    }
    const ed = edinicy.length ? edinicy[0] : or(G(u, 'uom'), '');
    if (budushchie) {
      propuski.push([pct('строки потребления позже сегодняшнего дня (%d)', [budushchie]),
        'расход, датированный будущим, я не считаю — сумма за окно без них', 'выгрузка расхода из 1С']);
    }
    if (n) {
      stroki.push(pct('Потребление: %s %s за %s — %s (данные на %s).', [M.den(new o._sovm.PyFloat(summa)), ed, ot.isoformat(),
        do_.isoformat(), or(na_u, 'дата выгрузки не указана')]));
      cifry.push(pct('потребление = сумма %d строк %s с %s по %s = %s %s', [n, ospath.basename(p), ot.isoformat(),
        do_.isoformat(), M.den(new o._sovm.PyFloat(summa)), ed]));
    } else {
      stroki.push(pct('Потребление: за %s — %s расхода не было (данные на %s).', [ot.isoformat(), do_.isoformat(),
        or(na_u, 'дата выгрузки не указана')]));
      cifry.push(pct('потребление: в %s с %s по %s строк нет — поиском не найдено', [ospath.basename(p), ot.isoformat(),
        do_.isoformat()]));
    }
  } else if (G(u, 'value') !== null) {
    // откуда число — наши файлы и номера: поставщику не идёт, остаётся во внутренних числах
    stroki.push(pct('Потребление: %s %s за %s (данные на %s).', [M.den(I(u, 'value')), G(u, 'uom', ''),
      or(G(u, 'window'), 'окно не указано'), or(M._na_vneshne(u, propuski, 'выгрузки потребления'), 'дата не указана')]));
  } else if (T(G(u, 'absent'))) {
    stroki.push(pct('Потребление: истории нет — %s.', [I(u, 'absent')]));
  } else {
    propuski.push(['потребление за период', 'поставщик считает цену от объёма; без него цена будет с запасом',
      'выгрузка расхода и поступлений из 1С']);
  }
  const oz = or(G(d, 'open_orders'), D([]));
  if (G(oz, 'value') !== null) {
    stroki.push(pct('Открытые заказы: %s %s%s (данные на %s).', [M.den(I(oz, 'value')), G(oz, 'uom', ''),
      T(G(oz, 'due')) ? pct(', срок %s', [I(oz, 'due')]) : '',
      or(M._na_vneshne(oz, propuski, 'выгрузки открытых заказов'), 'дата не указана')]));
  } else if (T(G(oz, 'absent'))) {
    stroki.push(pct('Открытые заказы: %s.', [I(oz, 'absent')]));
  } else {
    propuski.push(['открытые заказы', 'показывают, сколько нужно сейчас', 'выгрузка заказов из 1С']);
  }
  const f = or(G(d, 'forecast'), D([]));
  if (G(f, 'value') !== null) {
    const istochnik = sstrip(G(f, 'source'));
    stroki.push(pct('Прогноз (это прогноз, не заказ): %s %s%s%s.', [M.den(I(f, 'value')), G(f, 'uom', ''),
      T(G(f, 'period')) ? ' в ' + strPy(I(f, 'period')) : '',
      istochnik && !re.search(String.raw`\.\w{2,4}\b`, istochnik) ? pct(' (%s)', [istochnik]) : '']));
  }
  return [stroki, cifry, propuski];
}

function propuski_paketa(Zp) {
  const out = [];
  const dl = or(G(Zp, 'delivery'), D([]));
  if (!T(G(dl, 'first_article_by'))) {
    out.push(['дата, к которой нужна первая партия', 'без неё срок поставщика не с чем сравнить',
      'план производства или слова закупщика']);
  }
  const q = or(G(Zp, 'quality'), D([]));
  if (!o.seq(or(G(q, 'clauses'), [])).some((c) => sstrip(G(c, 'name')))) {
    out.push(['требования к качеству', 'без них поставщик считает другую работу', 'стандартные требования предприятия']);
  } else if (!sstrip(G(q, 'revision'))) {
    out.push(['редакция требований к качеству', 'набор требований не проверен по действующей редакции',
      'стандартные требования предприятия']);
  }
  const t = or(G(Zp, 'terms'), D([]));
  for (const k of M.TOVAR_POLYA) {
    if (!sstrip(G(t, k))) {
      out.push([pct('условие «%s»', [M.TOVAR_IMENA[k]]), 'иначе каждый поставщик предположит своё',
        'стандартные условия предприятия']);
    }
  }
  if (!T(M._data(G(Zp, 'response_due')))) out.push(['срок ответа', 'без него письма задержаны', 'слова закупщика']);
  const b = or(G(Zp, 'buyer'), D([]));
  if (!sstrip(G(b, 'reply_to'))) out.push(['куда присылать ответ', 'без адреса ответ не придёт', 'слова закупщика']);
  if (!sstrip(G(b, 'tech_contact'))) {
    out.push(['контакт для технических вопросов', 'вопросы поставщиков некому задать', 'слова закупщика']);
  }
  if (G(b, 'nds_k_vychetu') === null) {
    out.push(['НДС к вычету у покупателя', 'без него цены плательщиков НДС и поставщиков на УСН не сравнить',
      'профиль предприятия: система налогообложения']);
  }
  if (!M._priglasheny(Zp).length) {
    out.push(['кандидаты', 'писать некому', 'таблица одобренных поставщиков предприятия и контрагенты 1С']);
  }
  for (const c of M._priglasheny(Zp)) {
    if (!sstrip(G(c, 'email'))) out.push([pct('адрес %s', [I(c, 'name')]), 'письмо будет задержано', 'контрагенты 1С']);
  }
  return out;
}

/** Таблица кандидатов и находка «единственный поставщик» — первой строкой. → [находка, строки, цифры]. */
function kandidaty_stroki(Zp, flag = null) {
  const K = M._kandidaty(Zp);
  const odobr = K.filter((c) => vIn(G(c, 'approval_status'), M.ODOBREN));
  let nahodka = '';
  const edinstv = (c) => ravno(G(c, 'approval_status'), 'approved_single_source');
  if (odobr.length === 1 || K.some(edinstv)) {
    const edin = odobr.length === 1 ? odobr[0] : K.find(edinstv);
    nahodka = pct('ЕДИНСТВЕННЫЙ ОДОБРЕННЫЙ ПОСТАВЩИК: %s (ИНН %s) — запасного нет.', [I(edin, 'name'), I(edin, 'inn')]);
    const t = or(G(Zp, 'triggered_by'), D([]));
    if (ravno(G(t, 'kind'), 'supplier_caused_flag') && (T(G(edin, 'incumbent')) || vIn(G(edin, 'inn'), [
      G(or(G(Zp, 'incumbent'), D([])), 'inn'), G(or(flag, D([])), 'supplier_inn')]))) {
      nahodka += ' И он же — поставщик, на котором брак: обойти его некем.';
    }
  } else if (!odobr.length) {
    nahodka = 'Одобренных поставщиков для этой работы нет: все кандидаты не подтверждены как одобренные.';
  }
  const s = ['| Поставщик | ИНН | Одобрение | Основание | Переаттестация | Письмо |', '|---|---|---|---|---|---|'];
  for (const c of K) {
    s.push(pct('| %s%s | %s | %s | %s | %s | %s |', [
      I(c, 'name'), T(G(c, 'incumbent')) ? ' (действующий)' : '', I(c, 'inn'),
      I(M.ODOBRENIE_TEKST, I(c, 'approval_status')), or(G(c, 'basis'), '—'),
      or(G(c, 'requalification'), vIn(I(c, 'approval_status'), M.ODOBREN) ? 'не нужна' : 'не названа'),
      G(c, 'invite', true) !== false ? 'да' : 'нет — решение закупщика']));
  }
  const cifry = [pct('кандидатов %d, одобрено %d, не подтверждено %d (по списку кандидатов запроса)', [
    K.length, odobr.length, K.length - odobr.length])];
  return [nahodka, s, cifry];
}

Object.assign(M, { spros, propuski_paketa, kandidaty_stroki });

// ---------------------------------------------------------------- проверка того, что уходит наружу

/** str.splitlines() Python */
function splitlines(t) {
  const out = t.split(/\r\n|[\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/);
  if (out.length && out[out.length - 1] === '') out.pop();
  return out;
}
M._splitlines = splitlines;

const RX_SHAPKA_BLOKA = re.compile(String.raw`^===\s*(.+?)\s*===\s*$`);

/** Блоки для отправки: (заголовок, тело, номер строки). */
function _bloki(tekst) {
  const out = [];
  let tek = null, zag = '', n0 = 0;
  splitlines(tekst).forEach((s, i) => {
    const n = i + 1;
    if (tek === null) {
      const m = RX_SHAPKA_BLOKA.match(str.strip(s));
      if (m && (m.group(1).includes(M.MOZHNO) || m.group(1).includes(M.ZADERZHANO))) {
        tek = []; zag = m.group(1); n0 = n;
      }
    } else if (str.strip(s) === M.KONEC) {
      out.push([zag, tek.join('\n'), n0]);
      tek = null;
    } else {
      tek.push(s);
    }
  });
  if (tek !== null) out.push([zag, tek.join('\n') + pct('\n[нет строки «%s»]', [M.KONEC]), n0]);
  return out;
}

function _ceny_dejstvuyushchego(Zp) {
  const inc = or(G(Zp, 'incumbent'), D([]));
  const zapisi = [inc].concat(o.seq(or(G(inc, 'history'), [])));
  const ceny = [], nomera = [];   // set у Python; номера — в порядке появления (у Python порядок множества)
  for (const z of zapisi) {
    for (const k of ['unit_price', 'total']) {
      const v = G(z, k);
      if (o.jeChislo(v) && !ceny.includes(N(v))) ceny.push(N(v));
    }
    const nom = sstrip(G(z, 'po_number'));
    if (nom && !nomera.includes(nom)) nomera.push(nom);
  }
  return [ceny, nomera];
}

// число в пакете или письме — не деньги, когда за ним единица, срок или штуки, а перед ним — номер изменения,
// редакции, листа или часть обозначения
M.NE_DENGI_POSLE_RX = re.compile(pct(String.raw`\s*(?:%s|%%|раб\w*|календ\w*|дн\w*|день|недел\w*|нед\.|мес\w*|год\w*|лет(?![а-я])|`
  + String.raw`час\w*|мин\w*|лист\w*|строк\w*|раз(?![а-я])|коробк\w*|упаковк\w*|экз\w*|сут\w*|`
  + String.raw`смен\w*|позици\w*|пункт\w*)`, [M.ED_RX]));
M.NE_DENGI_DO_RX = re.compile(String.raw`(?:(?<![а-яa-z])(?:изм|изменени\w*|ред|редакци\w*|ревизи\w*|№|лист\w*|п|пункт\w*|`
  + String.raw`раздел\w*|гост|ту|ост)\.?\s*:?\s*|[^\W\d_]-?|\d-|\+)$`);
const RX_RAZDEL = re.compile(String.raw`[.)]\s+[А-ЯЁA-Z]`);

/** Числа, которые могут быть ценой или суммой: без количеств, сроков, номеров изменений и обозначений. */
function chisla_kak_dengi(s) {
  const t = M._bez_dat(strPy(or(s, '')));
  const out = [];
  for (const [nach, kon, x, otk] of M._chisla_teksta(t)) {
    const do_ = str.lower(t.slice(Math.max(0, nach - 30), nach)).split('ё').join('е');
    const posle = str.lower(t.slice(kon, kon + 20)).split('ё').join('е');
    if (otk || M.NE_DENGI_DO_RX.search(do_) || M.NE_DENGI_POSLE_RX.match(posle)) continue;
    if ((!do_ || do_.endsWith('\n')) && RX_RAZDEL.match(t.slice(kon, kon + 3))) continue;  // номер раздела: «2. Количества»
    out.push(x);
  }
  return out;
}

const RX_INN_V_SHAPKE = re.compile(String.raw`(?<!\d)(\d{12}|\d{10})(?!\d)`);

/** Список нарушений по каждому блоку «МОЖНО ОТПРАВЛЯТЬ» / «ЗАДЕРЖАНО». → [блоки, нарушения]. */
function proverit_naruzhu(tekst, Zp) {
  const bloki = _bloki(tekst);
  const [ceny, nomera] = _ceny_dejstvuyushchego(Zp);
  const K = M._kandidaty(Zp);
  const inc = or(G(Zp, 'incumbent'), D([]));
  const vse_imena = K.concat(T(G(inc, 'name')) ? [D([['inn', G(inc, 'inn')], ['name', G(inc, 'name')]])] : []);
  const narusheniya = [];
  for (const [zag, telo, n0] of bloki) {
    const gde = pct('«%s» (строка %d)', [zag, n0]);
    const inns = RX_INN_V_SHAPKE.findall(zag);
    if (new Set(inns).size > 1) narusheniya.push(pct('%s: одно письмо нескольким поставщикам — каждому своё', [gde]));
    const adresat = inns.length ? inns[0] : null;
    for (const x of chisla_kak_dengi(telo)) {
      if (ceny.includes(x)) narusheniya.push(pct('%s: число %s — цена или сумма действующего поставщика', [gde, M.den(x)]));
    }
    for (const nom of nomera) {
      if (M._norm(telo).includes(M._norm(nom))) narusheniya.push(pct('%s: номер заказа действующего поставщика «%s»', [gde, nom]));
    }
    if (re.search(String.raw`целев\w*\s+цен`, telo, re.I)) narusheniya.push(pct('%s: целевая цена — её поставщикам не называют', [gde]));
    for (const c of vse_imena) {
      if (!T(G(c, 'name')) || (adresat && ravno(G(c, 'inn'), adresat))) continue;
      const sh = M._shablon_polnyy(I(c, 'name'));
      if ((T(G(c, 'inn')) && telo.includes(I(c, 'inn'))) || (sh && sh.search(M._norm(telo)))) {
        narusheniya.push(pct('%s: имя или ИНН другого поставщика — %s', [gde, I(c, 'name')]));
      }
    }
    if (zag.includes('ПИСЬМО') || zag.includes('НАПОМИНАНИЕ')) {
      const m = M.UTECHKA_PISMO_RX.search(telo);
      if (m) narusheniya.push(pct('%s: «%s» — о других участниках поставщику не пишут', [gde, m.group(0)]));
    }
  }
  return [bloki, unikalnye(narusheniya)];
}

Object.assign(M, { _bloki, _ceny_dejstvuyushchego, chisla_kak_dengi, proverit_naruzhu });
