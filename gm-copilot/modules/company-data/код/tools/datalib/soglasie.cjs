'use strict';
// Согласие и имя человека на JS — перенос soglasie.py (эталон — он, рядом; та же копия правила — в цехе,
// shoplib/soglasie.py, её перенос — shoplib/soglasie.cjs, этот файл — его копия на общем объекте datalib). Правило — в шапке soglasie.py: согласие — только голое «да» или его прямой синоним; отказ —
// только голое «нет»; имя — фамилия и имя (или фамилия с инициалами), после запятой — должность.
const o = require('./obshchee.cjs');
const { re, str } = o._sovm;
const { T, strPy } = o;

const E = module.exports;
o.M.soglasie = E;

E.DA = ['да', 'согласен', 'согласна', 'подтверждаю', 'утверждаю'];
E.NET = ['нет', 'не согласен', 'не согласна', 'отклоняю', 'не подтверждаю', 'не утверждаю'];
E.NE_IMYA = new Set([
  'да', 'нет', 'ок', 'окей', 'продолжай', 'давай', 'дальше', 'го', 'не', 'знаю', 'скажу', 'я', 'мы', 'он', 'она',
  'они', 'вы', 'ты', 'кто', 'никто', 'аноним', 'неизвестно', 'менеджер', 'директор', 'начальник', 'главный',
  'инженер', 'технолог', 'мастер', 'руководитель', 'заместитель', 'зам', 'специалист', 'оператор', 'наладчик',
  'бухгалтер', 'экономист', 'контролер', 'кладовщик', 'механик', 'энергетик', 'диспетчер', 'генеральный',
  'коммерческий', 'финансовый', 'технический', 'исполнительный', 'старший', 'ведущий', 'сменный', 'слесарь',
  'токарь', 'фрезеровщик', 'закупщик', 'снабженец', 'логист', 'юрист', 'аналитик', 'администратор', 'владелец',
  'собственник', 'сотрудник', 'коллега', 'клиент', 'заказчик', 'поставщик', 'пользователь', 'человек', 'отдел',
  'цех', 'цеха', 'производства', 'качества', 'качеству', 'согласен', 'согласна', 'подтверждаю', 'утверждаю']);
E.SLOVO = re.compile('^[А-ЯЁA-Z][а-яёa-z]+(?:-[А-ЯЁA-Z][а-яёa-z]+)?$');
E.INICIAL = re.compile('^[А-ЯЁA-Z]\\.$');

// str(text or '') Python
const tekst = (text) => (T(text) ? strPy(text) : '');

function _golo(text) {
  let t = str.lower(str.strip(str.strip(str.strip(tekst(text)), '«»"\''))).split('ё').join('е');
  t = re.sub('[.!\\s]+$', '', t);
  return re.sub('\\s+', ' ', t);
}

/** Голое «да» или прямой синоним → true; «да, но…», «да нет», «наверное да», «продолжай» — нет. */
const soglasie = (text) => E.DA.includes(_golo(text));

/** Голое «нет» или прямой синоним → true; «нет, но…» — не отказ, а повод переспросить. */
const otkaz = (text) => E.NET.map((w) => w.split('ё').join('е')).includes(_golo(text));

/** Фамилия и имя (или фамилия с инициалами), после запятой — что угодно (должность). */
function imya(text) {
  const t = str.strip(str.strip(str.strip(tekst(text)), '«»"\''));
  let head = str.strip(re.split('[,;(]|\\s[—–-]\\s', t, 1)[0]);
  head = re.sub('([А-ЯЁA-Z]\\.)(?=[А-ЯЁA-Z]\\.)', '\\1 ', head);      // «О.П.» → «О. П.»
  const tok = str.split(head);
  if (!(tok.length >= 2 && tok.length <= 4)) return false;
  if (tok.some((w) => E.NE_IMYA.has(str.strip(str.lower(w).split('ё').join('е'), '.')))) return false;
  const slova = tok.filter((w) => E.SLOVO.match(w));
  const inic = tok.filter((w) => E.INICIAL.match(w));
  if (slova.length + inic.length !== tok.length || !slova.length) return false;
  return slova.length >= 2 || inic.length > 0;
}

Object.assign(E, { _golo, soglasie, otkaz, imya });
