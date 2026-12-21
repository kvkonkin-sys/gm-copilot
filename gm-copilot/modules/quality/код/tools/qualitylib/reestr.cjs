'use strict';
// Реестр качества на JS — перенос reestr.py (эталон — он, рядом): строка на акт (договор quality-register-record),
// реестр собирается заново из всех строк; каждая сторона пишет свои поля и переносит чужие.
const path = require('path');
const o = require(path.join(__dirname, 'obshchee.cjs'));
const { SLOVA } = require(path.join(__dirname, 'recurrence.cjs'));

const { re, str, ospath } = o._sovm;
const { D, T, g, I, own, pct, pset, setdefault, sorted, sortedSet, unikalnye, N } = o;

const POLYA_AKTA = ['record_key', 'ncr_ref', 'site', 'part_number', 'part_number_verbatim', 'lot_number',
  'lot_number_verbatim', 'found_at', 'qty_found', 'uom', 'requirement_cited', 'disposition_pending',
  'summary', 'customers', 'approval_state', 'containment_summary', 'escape_clock', 'escape_clock_unknown',
  'recurrence', 'prior_ncr_refs', 'previous_fix_held', 'closed_at', 'closed_by', 'first_recorded_at',
  'notified_at', 'notified_by'];
const POLYA_8D = ['eight_d_step', 'leading_cause', 'supplier_caused', 'effectiveness_check_due', 'effekt_ref'];
const OBSHCHIE = ['status', 'owner', 'due_date'];
const VERSIYA = 2;
const MESTA = D([['installed_at_customer', 'установлено у заказчика'], ['at_customer', 'у заказчика'],
  ['in_transit', 'в пути'], ['wip_at_machine', 'НЗП у станка'], ['finished_goods', 'склад готовой продукции']]);

const klyuch = (akt) => pct('%s_%s', [I(akt, 'site'), I(akt, 'ncr_ref')]);

const RX_ZNAKI = re.compile(String.raw`[^\w.-]+`);

/** Файл строки — ключ строки; пробел и знаки, которым не место в имени файла, — «_». */
function put_stroki(k) {
  const imya = str.strip(RX_ZNAKI.sub('_', k), '._');
  if (!imya || o.dlina(imya) > 150) {
    throw o.vhod(pct('ключ строки реестра «%s» не годится для имени файла: пустой или длиннее 150 знаков — '
      + 'сократи имя площадки в файле находки.', [k]));
  }
  return ospath.join(o.papka('реестр'), imya + '.json');
}

function prochitat(k) {
  const p = put_stroki(k);
  return ospath.isfile(p) ? o.chitat_json(p, 'строка реестра') : null;
}

function svodka_izolyacii(akt) {
  const mesta = g(akt, 'containment') || [];
  const est = new Set(mesta.map((m) => I(m, 'location')));
  const neprov = sortedSet(mesta.filter((m) => !T(g(m, 'checked'))).map((m) => I(MESTA, I(m, 'location'))));
  const t = pct('%d из 5 мест', [[...est].filter((x) => own(MESTA, x)).length]);
  return t + (neprov.length ? '; не проверено: ' + neprov.join(', ') : '; все проверены');
}

function status_akta(akt, prezhniy = null) {
  if (prezhniy === 'closed') return 'closed';
  if (T(g(akt, 'requirement_not_locatable')) || !T(g(akt, 'requirement_cited'))) return 'blocked';
  if (g(akt, 'approval_state') !== 'approved') return 'awaiting_approval';
  return 'open';
}

function zapisat_iz_akta(akt) {
  const k = klyuch(akt);
  const st = prochitat(k) || D([]);
  const rc = g(akt, 'requirement_cited');
  const mezhd = (g(akt, 'related_records') || []).map((r) => I(r, 'ref'));
  let fix = null;
  if (g(akt, 'recurrence') === 'recurrence_prior_capa_failed') fix = false;
  else if (g(akt, 'recurrence') === 'recurrence_prior_capa_held') fix = true;
  const zakazchiki = [];
  for (const m of g(akt, 'containment') || []) {
    if (T(g(m, 'customer')) && !zakazchiki.includes(m.customer) && ['at_customer', 'installed_at_customer'].includes(I(m, 'location'))
        && T(g(m, 'checked')) && N(g(m, 'qty') || 0) > 0) {
      zakazchiki.push(m.customer);
    }
  }
  const otpr = g(akt, 'notification_sent') || D([]);
  const nov = D([
    ['contract_version', VERSIYA], ['record_key', k], ['ncr_ref', I(akt, 'ncr_ref')], ['site', I(akt, 'site')],
    ['part_number', I(akt, 'part_number')], ['part_number_verbatim', g(akt, 'part_number_verbatim')],
    ['lot_number', g(akt, 'lot_number')], ['lot_number_verbatim', g(akt, 'lot_number_verbatim')],
    ['found_at', I(akt, 'found_at')], ['qty_found', g(akt, 'qty_found')], ['uom', I(akt, 'uom')],
    ['requirement_cited', T(rc) ? pct('%s, %s: %s %s', [I(rc, 'document'), I(rc, 'locator'), I(rc, 'characteristic'),
      I(rc, 'stated_value')]) : null],
    ['disposition_pending', own(akt, 'disposition_pending') ? akt.disposition_pending : true],
    ['summary', o.srez(I(akt, 'condition_found').split('\n')[0], 0, 200)], ['customers', zakazchiki],
    ['approval_state', own(akt, 'approval_state') ? akt.approval_state : 'draft'],
    ['containment_summary', svodka_izolyacii(akt)],
    ['escape_clock', g(akt, 'notification_deadline')],
    ['escape_clock_unknown', T(g(akt, 'escape_clock_unknown'))],
    ['notified_at', g(otpr, 'at')], ['notified_by', g(otpr, 'by')],
    ['recurrence', g(akt, 'recurrence')], ['prior_ncr_refs', mezhd], ['previous_fix_held', fix],
    ['closed_at', g(st, 'closed_at')], ['closed_by', g(st, 'closed_by')],
    ['first_recorded_at', g(st, 'first_recorded_at') || o.iso(o.seychas())],
  ]);
  for (const p of POLYA_8D) pset(nov, p, g(st, p));
  pset(nov, 'owner', g(st, 'owner'));
  pset(nov, 'status', status_akta(akt, g(st, 'status')));
  const srok_uv = o.srez(g(akt, 'notification_deadline') || '', 0, 10);
  if (T(g(otpr, 'at'))) {
    pset(nov, 'due_date', T(g(st, 'due_date')) && g(st, 'due_date') !== srok_uv ? g(st, 'due_date') : null);
  } else {
    pset(nov, 'due_date', srok_uv || g(st, 'due_date'));
  }
  pset(nov, 'last_written_by', 'ncr');
  pset(nov, 'last_written_at', o.iso(o.seychas()));
  o.pisat_json(put_stroki(k), nov);
  sobrat();
  return nov;
}

function zapisat_iz_8d(akt, polya) {
  const k = klyuch(akt);
  let st = prochitat(k);
  if (st === null) st = zapisat_iz_akta(akt);
  for (const p of o.keys(polya)) if (POLYA_8D.includes(p)) pset(st, p, polya[p]);
  pset(st, 'contract_version', VERSIYA);
  setdefault(st, 'notified_at', null);
  setdefault(st, 'notified_by', null);
  pset(st, 'last_written_by', 'capa');
  pset(st, 'last_written_at', o.iso(o.seychas()));
  o.pisat_json(put_stroki(k), st);
  sobrat();
  return st;
}

function zakryt(akt, kto) {
  const k = klyuch(akt);
  const st = prochitat(k);
  if (st === null) {
    throw o.vhod(pct('строки реестра по акту %s нет — сначала запиши акт (ncr write).', [I(akt, 'ncr_ref')]));
  }
  pset(st, 'status', 'closed');
  pset(st, 'closed_at', o.iso(o.seychas()));
  pset(st, 'closed_by', kto);
  pset(st, 'last_written_by', 'ncr');
  pset(st, 'last_written_at', o.iso(o.seychas()));
  o.pisat_json(put_stroki(k), st);
  sobrat();
  return st;
}

function _yacheyka_istorii(s) {
  if (g(s, 'previous_fix_held') === true) return 'прежняя мера удержалась';
  if (g(s, 'previous_fix_held') === false) return 'прежняя мера НЕ удержалась';
  if (g(s, 'recurrence') === 'no_searchable_history') return 'история не найдена';
  return 'прежней меры нет';
}

/** РЕЕСТР.md из всех строк: сначала сроки уведомлений (неизвестные — вверху), закрытые — отдельно. */
function sobrat() {
  const papka = o.papka('реестр');
  const stroki = [];
  for (const f of sorted(o.listdir(papka))) {
    if (f.endsWith('.json')) {
      try {
        stroki.push(o.chitat_json(ospath.join(papka, f), 'строка реестра'));
      } catch (e) {
        if (e instanceof o.Otkaz) continue;
        throw e;
      }
    }
  }
  if (!stroki.length) return null;
  const s_daty = o.srez(o.minKey(stroki.map((s) => g(s, 'first_recorded_at') || '9999')), 0, 10);
  let otkr = stroki.filter((s) => g(s, 'status') !== 'closed');
  const zakr = stroki.filter((s) => g(s, 'status') === 'closed');
  otkr = sorted(otkr, (s) => [T(g(s, 'notified_at')) ? 2 : T(g(s, 'escape_clock_unknown')) ? 0
    : (T(g(s, 'escape_clock')) ? 1 : 2), g(s, 'escape_clock') || '', g(s, 'ncr_ref')]);
  const zhdut = otkr.filter((s) => g(s, 'status') === 'awaiting_approval').length;
  const stoyat = otkr.filter((s) => g(s, 'status') === 'blocked').length;
  const t = ['# Реестр качества', '',
    pct('Здесь только акты, прошедшие через набор, с %s. Это не вся система качества предприятия. Реестр '
      + 'внутренний: в нём имена заказчиков и сроки уведомлений.', [s_daty]), '',
    pct('Открыто: %d (из них стоят без требования: %d). Ждут подтверждения: %d. Закрыто: %d.', [
      otkr.length - zhdut, stoyat, zhdut, zakr.length]), '',
    '| Акт | Состояние | Срок уведомления | Деталь, партия | Что нашли | Изоляция | Повтор | Прежняя мера | 8D | '
    + 'Ответственный | Срок |', '|---|---|---|---|---|---|---|---|---|---|---|'];
  const imena_st = { blocked: 'стоит: нет требования', awaiting_approval: 'ждёт подтверждения', open: 'открыт',
    closed: 'закрыт' };
  for (const s of otkr) {
    let srok = T(g(s, 'escape_clock_unknown')) ? 'окно неизвестно' : (T(g(s, 'escape_clock')) ? o.kratko(s.escape_clock) : '—');
    if (T(g(s, 'notified_at'))) srok = pct('уведомлено %s, %s', [o.kratko(s.notified_at), g(s, 'notified_by') || 'кто — не записано']);
    const st = g(s, 'status');
    const rec = g(s, 'recurrence');
    t.push(pct('| %s | %s | %s | %s, %s | %s | %s | %s | %s | %s | %s | %s |', [
      I(s, 'ncr_ref'), typeof st === 'string' && own(imena_st, st) ? imena_st[st] : st, srok, I(s, 'part_number'),
      g(s, 'lot_number') || 'партии нет', g(s, 'summary'), g(s, 'containment_summary'),
      (typeof rec === 'string' && own(SLOVA, rec) ? SLOVA[rec] : '—').split(':')[0], _yacheyka_istorii(s),
      g(s, 'eight_d_step') || 'не разбиралось', g(s, 'owner') || 'не назначен', g(s, 'due_date') || 'срока нет']));
  }
  if (zakr.length) {
    t.push('', '## Закрытые', '', '| Акт | Закрыт | Кто закрыл |', '|---|---|---|');
    for (const s of zakr) t.push(pct('| %s | %s | %s |', [I(s, 'ncr_ref'), o.kratko(g(s, 'closed_at')), g(s, 'closed_by')]));
  }
  const put = ospath.join(o.papka(), 'РЕЕСТР.md');
  o.pisat_tekst(put, t.join('\n'));
  return put;
}

module.exports = { POLYA_AKTA, POLYA_8D, OBSHCHIE, VERSIYA, MESTA, klyuch, put_stroki, prochitat, svodka_izolyacii,
  status_akta, zapisat_iz_akta, zapisat_iz_8d, zakryt, _yacheyka_istorii, sobrat };
void unikalnye;
