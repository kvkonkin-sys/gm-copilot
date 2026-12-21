'use strict';
// Точки подтверждения на JS — перенос vorota.py (эталон — он, рядом): состояние держит программа, модель только
// передаёт слова человека; «да» покрывает ровно показанный пункт, пункты — по одному.
const path = require('path');
const o = require(path.join(__dirname, 'obshchee.cjs'));

const { str } = o._sovm;
const { D, T, g, I, pct, pset, setdefault } = o;

const IMENA = {
  gate1: 'точка 1 цепочки «акт → 8D», после шага 2',
  gate2: 'точка 2 цепочки «акт → 8D», после шага 7',
  flag: 'подтверждение отметки «вина поставщика», после шага 6',
  close: 'закрытие акта в реестре набора',
};
const OTKLONIT = ['отклоняю', 'отклонить', 'отклонено', 'не утверждаю', 'не подтверждаю'];
const SHAG = { gate1: 2, gate2: 7, flag: 6, close: null };

/** punkty — список [заголовок, текст]. Ставит точку и возвращает вопрос по первому пункту. */
function otkryt(akt, imya, punkty) {
  const ch = I(akt, 'chain');
  pset(ch, 'gate', D([['name', imya], ['items', punkty.map(([z, t]) => D([['title', z], ['text', t]]))], ['i', 0],
    ['confirmed', []], ['stage', 'items'], ['opened_at', o.iso(o.seychas())]]));
  pset(ch, 'paused_at_step', I(SHAG, imya));
  pset(ch, 'waiting_on', I(IMENA, imya));
  return vopros(akt);
}

function vopros(akt, pered = '') {
  const gt = g(I(akt, 'chain'), 'gate');
  if (!T(gt)) return null;
  if (I(gt, 'stage') === 'name') {
    return o.sprosi((pered ? pered + ' ' : '') + 'Все пункты подтверждены. Как записать, кто подтвердил? Назовите '
      + 'фамилию и имя (или фамилию с инициалами) и, через запятую, должность; если не хотите '
      + 'называть — ответьте «не скажу».', I(akt, 'ncr_ref'));
  }
  const p = I(I(gt, 'items'), I(gt, 'i'));
  const v = pct('%sСтоим: %s. Пункт %d из %d — %s:\n%s\n\nПодтверждаете этот пункт? Ответьте «да» или скажите, что не так.', [
    pered ? pered + '\n\n' : '', I(IMENA, I(gt, 'name')), I(gt, 'i') + 1, I(gt, 'items').length, I(p, 'title'), I(p, 'text')]);
  return o.sprosi(v, I(akt, 'ncr_ref'));
}

/** Слова человека на открытую точку → ['dalshe', вопрос] | ['gotovo', имя] | ['zamechanie', слова] | ['otkloneno', слова]. */
function otvet(akt, slova) {
  const gt = g(I(akt, 'chain'), 'gate');
  const s = str.strip(slova || '');
  if (I(gt, 'stage') === 'name') {
    if (!s) return ['dalshe', vopros(akt, 'Ответ пустой.')];
    if (o.NET_IMENI.match(s)) return ['gotovo', 'не назвал'];
    const kto = o.imya_cheloveka(s);
    if (!kto) {
      return ['dalshe', vopros(akt, pct('«%s» — это не имя. Нужны фамилия и имя (или фамилия с инициалами) того, '
        + 'кто подтвердил; должность — после запятой.', [s]))];
    }
    return ['gotovo', kto];
  }
  if (o.DA.match(s)) {
    I(gt, 'confirmed').push(D([['item', I(I(I(gt, 'items'), I(gt, 'i')), 'title')], ['words', s], ['at', o.iso(o.seychas())]]));
    gt.i = I(gt, 'i') + 1;
    if (gt.i >= I(gt, 'items').length) gt.stage = 'name';
    return ['dalshe', vopros(akt)];
  }
  if (!s || o.DALSHE.match(s) || o.NEYASNO.match(s)) {
    return ['dalshe', vopros(akt, pct('«%s» — это не подтверждение показанного пункта: подтверждается каждый пункт '
      + 'отдельно, словом «да». Не согласны — скажите, что не так.', [s || 'пустой ответ']))];
  }
  const zamech = D([['item', I(I(I(gt, 'items'), I(gt, 'i')), 'title')], ['words', s], ['at', o.iso(o.seychas())]]);
  setdefault(akt.chain, 'remarks', []).push(zamech);
  akt.chain.gate = null;
  if (OTKLONIT.some((w) => str.lower(s).includes(w))) return ['otkloneno', s];
  return ['zamechanie', s];
}

module.exports = { IMENA, OTKLONIT, otkryt, vopros, otvet };
