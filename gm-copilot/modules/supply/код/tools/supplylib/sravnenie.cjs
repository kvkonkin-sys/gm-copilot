'use strict';
// supply.py, строки 2155–2762 на JS: сравнение ответов по разрывам, таблица вариантов, выбор закупщика, проверка
// письма (check). Эталон — supply.py; функции — в общем объекте M.
//
// Отличие от Python: рекомендованные по разным количествам (split) у Python идут в порядке множества — от запуска к
// запуску разном; здесь — в порядке количеств запроса.
const fs = require('fs');
const path = require('path');
const o = require('./obshchee.cjs');

const { PyError, pyRound, re, str, dt, csv, json, ospath } = o._sovm;
const { M, T, N, G, I, D, pset, pct, strPy, or, ravno, vIn, fl, unikalnye, sorted, sortedSet } = o;
const Z = M.RZ;
const Otkaz = M.Otkaz;
const VZ = () => require(path.join(__dirname, '..', 'vid_zakupki.cjs'));

// ---------------------------------------------------------------- сравнение

/** Причины вне ранга (пусто — в ранге). */
function _sravnimaya(zapis, b, q) {
  const pr = [];
  if (G(b, 'unit_price') === null) pr.push(pct('нет цены за единицу (%s)', [G(b, 'unit_price_null_reason', 'не указано')]));
  if (!T(I(zapis, 'currency'))) pr.push('валюта не указана');
  else if (T(G(zapis, 'payment_currency')) && !ravno(zapis.payment_currency, zapis.currency)) {
    pr.push(pct('цена в %s, оплата в %s по курсу, которого нет: между валютами не пересчитываю', [
      _val(zapis.currency), _val(zapis.payment_currency)]));
  }
  if (!T(I(zapis, 'vat_status'))) pr.push('НДС не указан');
  if (T(G(zapis, 'tooling_in_unit_price'))) pr.push('оснастка в цене детали — несопоставимо с ценой без оснастки');
  if (T(G(zapis, 'moq'))) {
    const m = moq_v(zapis, I(b, 'uom'));
    if (m === null) {
      pr.push(pct('минимальная партия %s %s — в другой мере, чем %s: не сопоставить', [M.den(zapis.moq),
        or(G(zapis, 'moq_uom'), ''), b.uom]));
    } else if (N(m) > N(q)) {
      pr.push(pct('минимальная партия %s больше %s — по этой цене столько не купить', [_moq_slova(zapis, b.uom),
        M._q(D([['qty', q], ['uom', b.uom]]))]));
    }
  }
  return pr;
}

/** Минимальная партия в единице разрыва; единица та же или не названа — как есть; другая мера — None. */
function moq_v(zapis, uom) {
  const mu = or(G(zapis, 'moq_uom'), uom);
  const a = M.edinica(mu), b = M.edinica(uom);
  if ((a && b && a[0] === b[0]) || ravno(mu, uom)) return I(zapis, 'moq');
  return M.kolichestvo_v(I(zapis, 'moq'), mu, uom);
}

/** «1 т (1 000 кг)» — как названо и в единице разрыва. */
function _moq_slova(zapis, uom) {
  const mu = or(G(zapis, 'moq_uom'), uom);
  let t = pct('%s %s', [M.den(I(zapis, 'moq')), mu]);
  const m = moq_v(zapis, uom);
  if (m !== null && !ravno(m, zapis.moq)) t += pct(' (%s %s)', [M.den(m), uom]);
  return t;
}

function _cena_dlya_sravneniya(zapis, u, k) {
  if (ravno(I(zapis, 'vat_status'), 'плательщик') && k === false) return N(u) * (1 + N(or(I(zapis, 'vat_rate'), 0)) / 100.0);
  return u;
}

/** Цена всей партии этого разрыва, как названа, или None (на количество не делится). */
function _cena_partii(b) {
  if (!ravno(G(b, 'unit_price_null_reason'), 'за партию')) return null;
  return M._summa_deneg(G(b, 'as_quoted'))[0];
}

/** Цена партии / количество — с подписью, вне ранга. */
function _vyvedeno(b) {
  if (!ravno(G(b, 'unit_price_null_reason'), 'за партию')) return null;
  const t = M._norm(I(b, 'as_quoted'));
  const m = re.search(String.raw`(?:до|за)\s+(\d[\d\s]*)\s*(?:шт|ед)`, t);
  if (!m) return null;
  const n = Z.pyFloat(re.sub(String.raw`\s`, '', m.group(1)));
  const cena = _cena_partii(b);
  if (cena === null || !n) return null;
  return [cena, n, N(cena) / n];
}

/** Четыре условия с доводом: цена сопоставима, поставщик одобрен, срок укладывается, требования приняты. */
function _gotovnost(Zp, zapis) {
  const otkr = [];
  let cena_ok = o.seq(I(zapis, 'breaks')).every((b) => I(b, 'unit_price') !== null) && T(I(zapis, 'currency'))
    && T(I(zapis, 'vat_status')) && I(zapis, 'tooling_price') !== null && I(zapis, 'moq') !== null;
  const oplata = G(zapis, 'payment_currency');
  let dovod;
  if (cena_ok && T(oplata) && !ravno(oplata, zapis.currency)) {
    cena_ok = false;
    dovod = pct('цена в %s, оплата в %s — курса нет', [_val(zapis.currency), _val(oplata)]);
  } else if (cena_ok) {
    dovod = 'цена за единицу на всех количествах, валюта, НДС, оснастка и минимальная партия известны';
  } else {
    const nehvatka = o.seq(I(zapis, 'fields_missing')).filter((f) => !f.startsWith('срок') && !f.includes('требован'));
    dovod = pct('не хватает: %s', [nehvatka.join(', ') || 'оснастка в цене детали']);
  }
  const usl = [['цена сопоставима', !!cena_ok, dovod]];
  if (vIn(I(zapis, 'approval_status'), M.ODOBREN)) {
    usl.push(['поставщик одобрен', true, I(M.ODOBRENIE_TEKST, zapis.approval_status)]);
  } else {
    const c = or(M._kand(Zp, I(zapis, 'supplier_inn')), D([]));
    const rq = str.strip(strPy(or(G(c, 'requalification'), '')));
    usl.push(['поставщик одобрен или переаттестация названа', !!rq,
      rq ? pct('переаттестация до работы: %s', [rq]) : 'не подтверждён как одобренный, переаттестация не названа']);
  }
  const dl = or(G(Zp, 'delivery'), D([]));
  const b0 = I(I(zapis, 'breaks'), 0);
  const s = M.srok(or(I(b0, 'lead_time_first_article'), ''));
  const nuzhno = M._data(G(dl, 'first_article_by')), start = M._data(G(dl, 'start_date'));
  if (!s) {
    usl.push(['срок укладывается', false, 'срок первой партии не назван от события']);
  } else if (!T(nuzhno) || !T(start)) {
    usl.push(['срок укладывается', false, 'не сопоставлен: в запросе нет даты первой партии или даты начала']);
  } else {
    const gotovo = M._gotovo_k(start, s);
    const ok = +gotovo <= +nuzhno;
    usl.push(['срок укладывается', ok, pct('первая партия к %s (от %s %s, %s), нужна к %s%s', [
      gotovo.isoformat(), or(G(dl, 'start_event'), 'начала'), start.isoformat(), b0.lead_time_first_article,
      nuzhno.isoformat(), ok ? '' : ' — не успевает'])]);
  }
  const pr = I(zapis, 'quality_clause_acceptance');
  if (pr === 'accepted_all') usl.push(['требования приняты', true, 'приняты все']);
  else if (pr === 'accepted_with_exceptions') {
    usl.push(['требования приняты', false, pct('исключения: %s', [o.seq(I(zapis, 'clause_exceptions')).join('; ')])]);
  } else usl.push(['требования приняты', false, 'о требованиях не сказано — не «приняты»']);
  for (const [imya, ok, d] of usl) if (!ok) otkr.push(pct('%s — %s', [imya, d]));
  return [usl, otkr];
}

/** rek_po[q] = rek: словарь Python по количеству (ключи сравниваются как числа). */
function postavit(pary, q, v) {
  const p = pary.find((x) => ravno(x[0], q));
  if (p) p[1] = v;
  else pary.push([q, v]);
}

function sravnit(Zp, B, H) {
  const k = G(or(G(Zp, 'buyer'), D([])), 'nds_k_vychetu');
  const tablicy = [], cifry = [], rek_po = [];
  for (const b of o.seq(I(Zp, 'breaks'))) {
    const q = I(b, 'qty');
    const stroki = [];
    for (const [inn, zapis] of o.items(B)) {
      let zb = o.seq(I(zapis, 'breaks')).find((x) => ravno(I(x, 'quantity'), q) && ravno(I(x, 'uom'), I(b, 'uom'))) || null;
      if (zb === null) {
        zb = D([['quantity', q], ['uom', b.uom], ['unit_price', null], ['unit_price_null_reason', 'не указано'],
          ['as_quoted', 'не указано']]);
      }
      const pr = _sravnimaya(zapis, zb, q);
      const cena = !pr.length ? _cena_dlya_sravneniya(zapis, I(zb, 'unit_price'), k) : null;
      stroki.push({ inn, zapis, b: zb, vne: pr, cena });
    }
    const vnutri = stroki.filter((s) => s.cena !== null);
    const statusy = unikalnye(vnutri.map((s) => [I(s.zapis, 'vat_status'), I(s.zapis, 'vat_rate')]));
    if (statusy.length > 1 && k === null) {
      throw new Otkaz(10, 'ASK', pct('СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением:\n«Среди ответов есть плательщики НДС и '
        + 'поставщики без НДС (или разные ставки). Ваша компания принимает НДС поставщика к '
        + 'вычету — да или нет? От этого зависит, какие цены сравнивать.»\n\nОтвет впиши в '
        + 'buyer.nds_k_vychetu (true — да, false — нет) и снова `compare %s`.', [I(Zp, 'event_ref')]));
    }
    const valyuty = sortedSet(vnutri.map((s) => s.zapis.currency));
    for (const s of vnutri) {
      const gruppa = vnutri.filter((x) => ravno(x.zapis.currency, s.zapis.currency));
      s.rang = 1 + gruppa.filter((x) => N(x.cena) < N(s.cena) - 1e-9).length;
      if (!ravno(s.cena, I(s.b, 'unit_price'))) {
        cifry.push(pct('%s, %s: с НДС %s × (1 + %s/100) = %s', [s.zapis.supplier_name, M._q(b), M.den(s.b.unit_price),
          M.den(s.zapis.vat_rate), M.den(pyRound(N(s.cena), 2))]));
      }
    }
    for (const s of stroki) {
      const nz = G(s.b, 'unit_price_quoted');
      if (T(nz) && G(s.b, 'unit_price') !== null) {
        const [bolshe, menshe] = M.kolichestvo_v(1, I(nz, 'uom'), I(b, 'uom')) >= 1 ? [nz.uom, b.uom] : [b.uom, nz.uom];
        cifry.push(pct('%s, %s: названо %s за %s = %s за %s (1 %s = %s %s — перевод единицы, не цены)', [
          s.zapis.supplier_name, M._q(b), M.den(I(nz, 'price')), nz.uom, M.den(s.b.unit_price), b.uom, bolshe,
          M.den(M.kolichestvo_v(1, bolshe, menshe)), menshe]));
      }
      if (G(s.b, 'unit_price') !== null) {
        s.summa = N(s.b.unit_price) * N(q);
        cifry.push(pct('%s, %s: %s × %s = %s %s', [s.zapis.supplier_name, M._q(b), M.den(s.b.unit_price), M.den(q),
          M.den(s.summa), _val(s.zapis.currency)]));
        const t = I(s.zapis, 'tooling_price');
        s.pervaya = t !== null ? s.summa + N(t) : null;
        if (T(t)) {
          cifry.push(pct('%s, %s: первая партия %s + оснастка %s = %s', [s.zapis.supplier_name, M._q(b), M.den(s.summa),
            M.den(t), M.den(s.pervaya)]));
        }
      }
    }
    let rek = null;
    const primechaniya = [];
    let pochemu_net = 'нет ни одной сопоставимой цены за единицу';
    if (valyuty.length > 1) {
      pochemu_net = 'разные валюты';
      primechaniya.push(pct('Разные валюты (%s): без пересчёта ранг общий не строится — решает закупщик.', [valyuty.join(', ')]));
    } else if (vnutri.length) {
      const godnye = vnutri.filter((s) => !(T(s.zapis.validity_until) && +M._data(s.zapis.validity_until) < +M._segodnya()));
      if (godnye.length) {
        const luchshaya = Math.min(...godnye.map((s) => N(s.cena)));
        const pervye = godnye.filter((s) => Math.abs(N(s.cena) - luchshaya) < 1e-9);
        if (pervye.length === 1) rek = pervye[0].inn;
        else {
          pochemu_net = 'ничья по цене';
          primechaniya.push(pct('Ничья по цене: %s.', [pervye.map((s) => s.zapis.supplier_name).join(', ')]));
        }
      } else {
        pochemu_net = 'срок цен истёк у всех';
        primechaniya.push(pct('Рекомендации нет: срок цены истёк у всех, кто в ранге, — %s. Попросите '
          + 'поставщиков продлить цены.', [vnutri.map((s) => pct('%s (до %s)', [s.zapis.supplier_name, s.zapis.validity_until]))
          .join(', ')]));
      }
    }
    postavit(rek_po, q, rek);
    for (const s of stroki) {
      if (G(s, 'pervaya') === null) continue;
      for (const x of stroki) {
        if (x === s || G(x, 'pervaya') === null || !ravno(x.zapis.currency, s.zapis.currency)) continue;
        if (N(s.b.unit_price) < N(x.b.unit_price) && s.pervaya > x.pervaya) {
          primechaniya.push(pct('%s дешевле за единицу, чем %s, но первая партия с разовой оснасткой дороже: %s против %s.', [
            s.zapis.supplier_name, x.zapis.supplier_name, M.den(s.pervaya), M.den(x.pervaya)]));
        }
      }
    }
    tablicy.push({ b, stroki, rek, primechaniya, pochemu_net: rek ? null : pochemu_net });
  }
  return [tablicy, cifry, rek_po];
}

/** 2026-12-07T16:33:… → «07.12.2026 16:33» для человека. */
function _kogda(ts) {
  const s = strPy(or(ts, ''));
  const i = s.indexOf('T');
  const d = i < 0 ? s : s.slice(0, i), t = i < 0 ? '' : s.slice(i + 1);
  try {
    const den_ = dt.PyDate.fromisoformat(d).strftime('%d.%m.%Y');
    return t ? pct('%s %s', [den_, o.srez(t, 0, 5)]) : den_;
  } catch (e) {
    if (e instanceof PyError && e.pyType === 'ValueError') return s;
    throw e;
  }
}

/** Недостающее поле ответа — словами для поставщика. */
function _nedostayot_slovami(f) {
  f = re.sub(String.raw`^(цена за единицу при .+?) \(за партию\)$`, String.raw`\1: вы назвали сумму за всю партию`, f);
  return re.sub('^срок (первой|серийной) партии от названного события$',
    String.raw`срок \1 партии: от какого события считать (оплата, заказ, получение деталей)`, f);
}

const _val = (kod) => (T(kod) ? o.or(G(M.VALYUTA_TEKST, kod), null) || kod : '(валюта не указана)');

function _yacheyka_ceny(s) {
  const b = s.b;
  if (G(b, 'unit_price') === null) {
    const v = _vyvedeno(b);
    let t = !ravno(G(b, 'unit_price_null_reason'), 'не указано') ? pct('не за единицу: «%s»', [I(b, 'as_quoted')]) : 'не указано';
    if (v) t += pct('; %s / %s = %s — выведено из цены партии, не предложено', [M.den(v[0]), M.den(v[1]), M.den(pyRound(v[2], 2))]);
    return t;
  }
  const z = s.zapis;
  let t = pct('%s %s', [M.den(b.unit_price), _val(I(z, 'currency'))]);
  if (T(G(b, 'unit_price_quoted'))) {
    t += pct(' за %s (названо: %s за %s)', [b.uom, M.den(I(b.unit_price_quoted, 'price')), I(b.unit_price_quoted, 'uom')]);
  }
  if (ravno(I(z, 'vat_status'), 'не облагается')) t += ', без НДС (не облагается)';
  else if (ravno(z.vat_status, 'плательщик')) t += pct(' + НДС %s %%', [M.den(I(z, 'vat_rate'))]);
  else t += ', НДС не указан';
  return t;
}

Object.assign(M, { _sravnimaya, moq_v, _moq_slova, _cena_dlya_sravneniya, _cena_partii, _vyvedeno, _gotovnost, sravnit,
  _kogda, _nedostayot_slovami, _val, _yacheyka_ceny });

const PRIEM = D([['accepted_all', 'приняты все'], ['accepted_with_exceptions', 'с исключениями'], ['not_stated', 'не сказано']]);

function k_compare(args) {
  if (args.length !== 1) throw new Otkaz(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: `compare <номер события>`.');
  const ref = args[0];
  const P = M.papka(ref);
  const Zp = M.zagruzit_zapros(P, ref);
  const H = M._hod(P);
  const B = M._predlozheniya(P);
  if (!T(B)) {
    throw new Otkaz(10, 'NOBIDS', pct('ТВОЯ РАБОТА: ответов нет — сравнивать нечего. Ответ поставщика — `ingest %s <ИНН>`.', [ref]));
  }
  const [tablicy, cifry, rek_po] = sravnit(Zp, B, H);
  const gotov = D(o.items(B).map(([inn, z]) => [inn, _gotovnost(Zp, z)]));
  const k = G(or(G(Zp, 'buyer'), D([])), 'nds_k_vychetu');
  let md = [pct('# Сравнение ответов — %s (внутреннее)', [ref]), ''];
  const rek = unikalnye(rek_po.map((x) => x[1]));
  let rekomendovano, rek_tekst, protiv;
  if (rek.length === 1 && rek[0] !== null) {
    const inn = rek[0];
    rekomendovano = [inn];
    const z = B[inn];
    const [usl, otkr] = gotov[inn];
    const za = ['самая низкая сопоставимая цена за единицу на всех количествах']
      .concat(usl.filter(([i, ok]) => ok && i !== 'цена сопоставима').map((x) => x[2]));
    rek_tekst = pct('Предварительная рекомендация: %s — %s.', [z.supplier_name, za.join('; ')]);
    protiv = otkr.map((x) => pct('открыто: %s', [x]));
  } else {
    rekomendovano = rek.filter((i) => T(i));   // у Python — порядок множества (от запуска к запуску разный)
    const chasti = tablicy.map((t) => pct('%s — %s', [M._q(t.b), T(t.rek) ? B[t.rek].supplier_name
      : pct('рекомендации нет: %s', [t.pochemu_net])]));
    rek_tekst = pct('Предварительная рекомендация по количествам: %s.', [chasti.join('; ')]);
    protiv = [];
    for (const i of rekomendovano) {
      protiv = protiv.concat(gotov[i][1].map((x) => pct('%s: %s', [B[i].supplier_name,
        VZ().otkrytoe_slovami(x, I(I(I(Zp, 'breaks'), 0), 'uom'))])));
    }
  }
  for (const i of rekomendovano) {
    if (ravno(B[i].approval_status, 'approved_single_source')) {
      protiv.push(pct('%s — единственный одобренный: запасного нет', [B[i].supplier_name]));
    }
  }
  const nahodka = M.kandidaty_stroki(Zp)[0];
  const molchat = [];
  for (const c of M._priglasheny(Zp)) {
    const [st, dni, srok_] = M.sostoyanie(Zp, H, I(c, 'inn'), B);
    if (['нет ответа', 'отправлено', 'черновик', 'писем не было'].includes(st) || st.startsWith('продлено')) {
      molchat.push(pct('%s — %s%s', [I(c, 'name'), st, dni !== null ? pct(', %d дн. после срока %s', [dni, srok_.isoformat()]) : '']));
    }
    if (dni !== null) {
      cifry.push(pct('%s: дней просрочки = %s − %s = %d', [I(c, 'name'), M._segodnya().isoformat(), srok_.isoformat(), dni]));
    }
  }
  const otpr = M._priglasheny(Zp).filter((c) => T(G(or(G(I(H, 'suppliers'), I(c, 'inn')), D([])), 'sent_at'))
    || o.own(B, I(c, 'inn')));
  const nB = o.keys(B).length;
  cifry.push(pct('ответов %d из %d', [otpr.filter((c) => o.own(B, I(c, 'inn'))).length, otpr.length || nB]));
  md.push(rek_tekst);
  if (protiv.length) md = md.concat(['Против и открыто:'], protiv.map((p) => pct('- %s', [p])));
  if (molchat.length) md.push(pct('Сравнение без ответа: %s. Ждать ли их — решаете вы.', [molchat.join('; ')]));
  const vybor = ospath.join(P, M.VYBOR);
  if (ospath.isfile(vybor)) {
    const V = M._vybor(P);
    const pozdno = o.values(B).filter((z) => T(G(z, 'after_decision'))).map((z) => z.supplier_name);
    md.push(pct('Выбор уже записан: %s, решение — %s, %s. %s', [
      o.seq(or(G(V, 'awarded'), [])).map((a) => I(a, 'supplier_name')).join(', ') || V.decision, V.decided_by,
      o.srez(V.decided_at, 0, 16).split('T').join(' '), pozdno.length
        ? pct('После записи пришли ответы: %s — они показаны, запись выбора не меняется, пока вы не решите заново.', [pozdno.join(', ')])
        : 'Запись не меняется, пока вы не решите заново.']));
  }
  const vopros = pct('Продолжить с %s, подождать остальных или попросить поставщиков уточнить? Если решили, с кем работаем, — '
    + 'напишите это словами и назовите себя: имя и фамилия.', [rekomendovano.length
    ? rekomendovano.map((i) => B[i].supplier_name).join(' / ') : 'одним из них']);
  md.push('', pct('Следующий шаг: %s', [vopros]), '');
  if (nahodka) md.push(pct('**%s**', [nahodka]), '');
  md.push(pct('Цены сравниваются %s.', [k === true
    ? 'без НДС: НДС поставщика вы принимаете к вычету; у поставщика без НДС — его полная цена'
    : k === false ? 'с НДС: к вычету вы его не принимаете' : 'как названы: НДС у всех одинаковый']));
  for (const t of tablicy) {
    md.push('', pct('## %s', [M._q(t.b)]), '',
      '| Поставщик | Одобрение | Цена за ед. | Сумма (цена × кол-во) | Оснастка | Первая партия с оснасткой | '
      + 'Мин. партия | Срок первой / серийной | Требования | Исключения | Цена действует | Готовность | Ранг | '
      + 'Источник |', '|' + '---|'.repeat(14));
    for (const s of t.stroki) {
      const z = s.zapis;
      const otkr = gotov[s.inn][1];
      const istek = T(z.validity_until) && +M._data(z.validity_until) < +M._segodnya();
      const partii = _cena_partii(s.b);
      md.push(pct('| %s | %s | %s | %s | %s | %s | %s | %s / %s | %s | %s | %s | %s | %s | %s |', [
        z.supplier_name, I(M.ODOBRENIE_TEKST, z.approval_status), _yacheyka_ceny(s),
        G(s, 'summa') !== null ? M.den(s.summa) : (partii !== null
          ? pct('%s — цена всей партии, как названа', [M.den(partii)]) : '—'),
        z.tooling_price !== null ? (ravno(z.tooling_price, 0) ? 'не нужна' : M.den(z.tooling_price))
          : (T(z.tooling_in_unit_price) ? 'в цене детали' : 'не указано'),
        G(s, 'pervaya') !== null ? M.den(s.pervaya) : '—',
        z.moq !== null ? _moq_slova(z, I(t.b, 'uom')) + (T(z.moq) && N(or(moq_v(z, t.b.uom), 0)) > N(I(t.b, 'qty'))
          ? ' — больше запрошенного количества' : '') : 'не указано',
        or(G(s.b, 'lead_time_first_article'), 'не указано'), or(G(s.b, 'lead_time_production'), 'не указано'),
        I(PRIEM, z.quality_clause_acceptance),
        o.seq(z.clause_exceptions).concat(o.seq(z.exceptions)).join('; ') || '—',
        strPy(or(z.validity_until, 'не указано')) + (istek ? ' — истекла' : ''),
        !otkr.length ? 'готово к рассмотрению' : 'предварительно',
        T(G(s, 'rang')) ? s.rang : 'вне ранга: ' + s.vne.join('; '), z.source_ref]));
    }
    if (t.primechaniya.length) md = md.concat([''], t.primechaniya.map((p) => pct('- %s', [p])));
  }
  md.push('', '## Не по форме');
  const nf = o.values(B).filter((z) => z.conformance === 'off_format');
  const nfStroki = nf.map((z) => pct('- %s: %s%s', [z.supplier_name, o.seq(z.fields_missing).join(', '),
    T(z.restatement_requested) ? ' — черновик просьбы переоформить готов, он в папке запроса' : '']));
  md = md.concat(nfStroki.length ? nfStroki : ['- нет']);
  md.push('', '## Готовность по условиям');
  for (const [inn, [usl]] of o.items(gotov)) {
    md.push(pct('- %s: %s', [B[inn].supplier_name, usl.map(([i, ok, d]) => pct('%s — %s (%s)', [i, ok ? 'да' : 'нет', d])).join('; ')]));
  }
  md = md.concat(['', '## Числа'], cifry.map((c) => pct('- %s', [c])));
  // источник — словами ответа поставщика, без имени служебной записи (6.6.1: сравнение человек видит целиком)
  md = md.concat(['', '## Источники'], o.values(B).map((z) => pct('- %s: %s%s', [z.bid_ref, z.source_ref,
    T(G(z, 'received_at_from_future')) ? pct(' — %s', [z.received_at_reason]) : ''])));
  let tekst = md.join('\n') + '\n';
  const fp = M.otpechatok(D([['zapros', Zp], ['bids', B]]));
  M._zapisat(ospath.join(P, M.SRAVNENIE), tekst);
  let vz = null;
  if (ospath.isfile(vybor)) {
    const V = M._vybor(P);
    vz = { kto_vybran: o.seq(or(G(V, 'awarded'), [])).map((a) => I(a, 'supplier_name')).join(', ') || V.decision,
      by: V.decided_by, at: o.srez(V.decided_at, 0, 16).split('T').join(' ') };
  }
  const nf_pisma = nf.filter((z) => T(z.restatement_requested)).map((z) => VZ().korotko(z.supplier_name));
  const vyp = VZ().vypustit(VZ().sravnenie_doc(Zp, B, tablicy, gotov, cifry, molchat, rekomendovano, vz, M._segodnya(), k,
    M.srok, M._gotovo_k, M._data, _yacheyka_ceny, _moq_slova, nf_pisma, otpr.length || nB), pct('Сравнение-%s', [ref]),
  ['html', 'pdf']);
  tekst += pct('\nСравнение для чтения и печати — в папке «Документы», раздел «Закупки»: %s.\n', [vyp]);
  M._zapisat_json(ospath.join(P, M.SRAVNENIE_J), D([
    ['version', M.VERSIYA], ['fingerprint', fp], ['made_at', M._seychas()], ['today', M._segodnya().isoformat()],
    ['recommended_bid_refs', rekomendovano.map((i) => B[i].bid_ref)],
    ['by_break', D(rek_po.map(([q, i]) => [strPy(q), T(i) ? B[i].bid_ref : null]))],
    ['compared_bid_refs', o.values(B).map((z) => z.bid_ref)], ['figures', cifry]]));
  _varianty(Zp, P, B, tablicy);
  pset(H, 'comparison', D([['fingerprint', fp], ['shown_at', M._seychas()],
    ['recommended_bid_refs', rekomendovano.map((i) => B[i].bid_ref)]]));
  M._hod_zapisat(P, H);
  return pct('СКАЖИ ЧЕЛОВЕКУ дословно, целиком:\n«%s»\n\nЗатем СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением:\n«%s»\n\n'
    + 'Решил — передай его слова целиком стандартным вводом: `decide %s decision=award supplier=<ИНН> text=- '
    + '<<\'OTVET\'`, следом его слова, последней строкой OTVET; назвался — добавь name="<фамилия и имя>", иначе '
    + 'имя спросит программа. Несколько поставщиков по количествам — decision=split_award '
    + 'supplier=<ИНН>@<кол-во>,<ИНН>@<кол-во>; никого — decision=no_award; новый запрос — decision=rebid. «Да», '
    + '«давай», «выбери самого дешёвого» — не выбор: спроси снова. Слово «выбран» до записи не пиши. Пути и '
    + 'имена файлов человеку не называй: сравнение для чтения — в «Документах», раздел «Закупки».', [
    str.rstrip(tekst), vopros, ref]);
}

/** Таблица вариантов для модуля «Сравнение вариантов» (договор variant-manifest): по столбцу на разрыв. */
function _varianty(Zp, P, B, tablicy) {
  const kol = [];
  for (const t of tablicy) {
    const qq = M.den(I(t.b, 'qty')).split(' ').join('');
    kol.push([pct('цена за ед. при %s %s', [qq, t.b.uom]), 'руб. к сравнению']);
    kol.push([pct('первая партия при %s %s', [qq, t.b.uom]), 'руб. как предложено']);
  }
  kol.push(['требования приняты', 'да/нет']);
  const shapka = ['variant_id', 'name', 'status', 'status_detail', 'source_ref'].concat(kol.map((x) => pct('%s [%s]', x)));
  const stroki = [shapka];
  for (const [inn, z] of o.items(B)) {
    if (!ravno(z.currency, 'RUB') || z.vat_status === null) {
      stroki.push([inn, z.supplier_name, 'не оценён', 'валюта не рубли или НДС не указан', ''].concat(kol.map(() => '')));
      continue;
    }
    const r = [];
    for (const t of tablicy) {
      const s = t.stroki.find((x) => x.inn === inn);
      r.push(s.cena !== null ? M.den(pyRound(N(s.cena), 2)) : '');
      r.push(s.cena !== null && G(s, 'pervaya') !== null ? M.den(s.pervaya) : '');
    }
    r.push(z.quality_clause_acceptance === 'accepted_all' ? 'да' : 'нет');
    stroki.push([inn, z.supplier_name, 'оценён', '', pct('предложение-%s.json, %s', [inn, z.bid_ref])].concat(r));
  }
  M._zapisat(ospath.join(P, M.VARIANTY), csv.writeRows(stroki, { delimiter: ';', lineterminator: '\n' }));
}

Object.assign(M, { k_compare, _varianty });

// ---------------------------------------------------------------- выбор

/** triggered_by записи выбора — по договору; поля флага сюда не переписываются. */
function _povod(Zp, P = null) {
  const t = or(G(Zp, 'triggered_by'), D([]));
  const polya = { quote: ['inquiry_ref', 'line_no', 'operation'], supplier_caused_flag: ['ref'] };
  const kind = G(t, 'kind');
  if (!(typeof kind === 'string' && Object.prototype.hasOwnProperty.call(polya, kind))) return D([['kind', 'direct']]);
  const out = D([['kind', kind]]);
  for (const k of polya[kind]) if (o.own(t, k)) pset(out, k, t[k]);
  if (kind === 'supplier_caused_flag' && !T(G(out, 'ref'))) pset(out, 'ref', M._ref_flaga(M.prochitat_flag(Zp, P)));
  return out;
}

const RX_NIKOGO = re.compile(String.raw`никого|не\s+выбира|ни\s+с\s+кем|не\s+бер[её]м|повтор|заново|ещё\s+раз|еще\s+раз|новый\s+запрос|`
  + 'переторж', re.I);

/** str.partition(sep) */
function partition(s, sep) {
  const i = s.indexOf(sep);
  return i < 0 ? [s, '', ''] : [s.slice(0, i), sep, s.slice(i + sep.length)];
}

function k_decide(args) {
  if (args.length < 1) {
    throw new Otkaz(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: `decide <номер> decision=award supplier=<ИНН> text=-` — слова '
      + 'человека стандартным вводом.');
  }
  const ref = args[0];
  const P = M.papka(ref);
  const Zp = M.zagruzit_zapros(P, ref);
  const H = M._hod(P);
  const B = M._predlozheniya(P);
  const kv = M._kv(args.slice(1));
  const fp = M.otpechatok(D([['zapros', Zp], ['bids', B]]));
  if (!T(G(H, 'comparison')) || !ravno(G(I(H, 'comparison'), 'fingerprint'), fp)) {
    throw new Otkaz(10, 'NOTSHOWN', pct('ТВОЯ РАБОТА: выбор записывается только после показанного сравнения этих ответов. '
      + 'Сравнение не показано или ответы изменились — выполни `compare %s`, покажи его '
      + 'человеку и задай вопрос из него. «Выбери самого дешёвого» до сравнения — не выбор.', [ref]));
  }
  const resh = G(kv, 'decision', '');
  let slova = G(kv, 'text', ''), imya = G(kv, 'name', '');
  if (!['award', 'split_award', 'no_award', 'rebid'].includes(resh)) {
    throw new Otkaz(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: decision — award, split_award, no_award или rebid.');
  }
  // один ввод на команду (6.6.1): слова, имя и «да» приходят разными ходами — сказанное раньше программа помнит
  const pend = or(G(H, 'vopros_vybora'), D([]));
  if (ravno(G(pend, 'decision'), resh) && ravno(G(pend, 'supplier', ''), G(kv, 'supplier', ''))) {
    slova = or(slova, G(pend, 'slova', ''));
    imya = or(imya, G(pend, 'imya', ''));
    if (!T(G(kv, 'reason')) && T(G(pend, 'reason'))) pset(kv, 'reason', pend.reason);
  }
  const vse = o.items(B).map(([i, z]) => D([['inn', i], ['name', I(z, 'supplier_name')]]));
  const nagrady = [];
  if (resh === 'award' || resh === 'split_award') {
    const chasti = G(kv, 'supplier', '').split(',').map((x) => str.strip(x)).filter((x) => x);
    if (!chasti.length || (resh === 'award' && chasti.length !== 1)) {
      throw new Otkaz(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: supplier=<ИНН> (для split_award — <ИНН>@<кол-во>,…).');
    }
    for (const ch of chasti) {
      const [inn, , qq] = partition(ch, '@');
      if (!o.own(B, inn)) {
        throw new Otkaz(10, 'NOBID', pct('ТВОЯ РАБОТА: от ИНН %s ответа в сравнении нет; выбрать можно из: %s.', [inn,
          o.items(B).map(([i, z]) => pct('%s (%s)', [z.supplier_name, i])).join(', ')]));
      }
      const kand = vse.find((x) => x.inn === inn);
      if (!M.nazvan(slova, kand, vse)) {
        throw new Otkaz(10, 'NOCHOICE', pct('ТВОЯ РАБОТА: в словах человека («%s») %s не назван — это не выбор. Задай '
          + 'вопрос из сравнения снова.', [slova, B[inn].supplier_name]));
      }
      if (M.OTRICANIE_RX.search(M._norm(slova))) {
        throw new Otkaz(10, 'NOCHOICE', pct('ТВОЯ РАБОТА: в словах человека («%s») отказ или оговорка — это не выбор '
          + '%s. Задай вопрос из сравнения снова.', [slova, B[inn].supplier_name]));
      }
      const z = B[inn];
      const br = o.seq(z.breaks).filter((x) => !qq || M.den(I(x, 'quantity')).split(' ').join('') === qq.split(' ').join(''));
      if (!br.length) throw new Otkaz(10, 'NOBREAK', pct('ТВОЯ РАБОТА: количества «%s» в запросе нет.', [qq]));
      nagrady.push(D([['bid_ref', z.bid_ref], ['supplier_inn', inn], ['supplier_name', z.supplier_name],
        ['breaks', br.map((x) => D([['quantity', x.quantity], ['uom', x.uom], ['unit_price', x.unit_price],
          ['currency', z.currency], ['vat_rate', z.vat_rate], ['vat_status', z.vat_status], ['as_quoted', x.as_quoted]]))],
        ['tooling_price', z.tooling_price], ['currency', z.currency],
        ['lead_time_production', G(br[0], 'lead_time_production')], ['validity_until', z.validity_until],
        ['approval_status', z.approval_status]]));
    }
  } else if (!RX_NIKOGO.search(slova)) {
    throw new Otkaz(10, 'NOCHOICE', pct('ТВОЯ РАБОТА: в словах человека («%s») нет решения «никого» или «запросить заново» '
      + '— это не выбор. Задай вопрос из сравнения снова.', [slova]));
  }
  const komanda = pct('decide %s decision=%s%s', [ref, resh, nagrady.length ? pct(' supplier=%s', [kv.supplier]) : '']);
  const pomnit = D([['decision', resh], ['supplier', G(kv, 'supplier', '')], ['slova', slova], ['reason', or(G(kv, 'reason'), '')]]);
  if (!M.imya_cheloveka(imya)) {
    pset(H, 'vopros_vybora', o.kopiya(pomnit, D([['asked_at', M._seychas()]])));
    M._hod_zapisat(P, H);
  }
  M._imya_ili_vopros(imya, 'этим решением', komanda + ' name=-');
  let chto = { award: 'работаем с %s', split_award: 'по количествам: %s', no_award: 'никого не выбираем',
    rebid: 'запросить заново' }[resh];
  if (chto.includes('%s')) {
    chto = pct(chto, [nagrady.map((a) => pct('%s (%s)', [a.supplier_name,
      a.breaks.map((x) => M._q(D([['qty', x.quantity], ['uom', x.uom]]))).join(', ')])).join('; ')]);
  }
  const klyuch = M.otpechatok(D([['fp', fp], ['resh', resh], ['supplier', G(kv, 'supplier', '')], ['imya', imya], ['slova', slova]]));
  const vopros = pct('Записываю решение: %s; решение — %s. Записать? Ответьте «да» или «нет».', [chto, imya]);
  if (!o.own(kv, 'otvet') || !ravno(G(or(G(H, 'vopros_vybora'), D([])), 'key'), klyuch)) {
    pset(H, 'vopros_vybora', o.kopiya(pomnit, D([['key', klyuch], ['imya', imya], ['asked_at', M._seychas()]])));
    M._hod_zapisat(P, H);
    return pct('СПРОСИ ЧЕЛОВЕКА дословно, одним сообщением:\n«%s»\n\n%s', [vopros, M._v_vvod(komanda + ' otvet=-')]);
  }
  try {
    M._soglasie_ili_stop(kv.otvet, vopros, komanda + ' otvet=-',
      'Решение не записано, поставщикам ничего не уходило. Скажите, с кем работаем, — запишу.');
  } catch (e) {
    if (e instanceof Otkaz && e.slovo === 'DECLINED') {
      o.pdel(H, 'vopros_vybora');
      M._hod_zapisat(P, H);
    }
    throw e;
  }
  o.pdel(H, 'vopros_vybora');
  const rek = or(G(I(H, 'comparison'), 'recommended_bid_refs'), []);
  const zapis = D([['contract_version', M.KONTRAKT], ['site', I(Zp, 'site')], ['event_ref', ref], ['decision', resh],
    ['awarded', nagrady], ['payment_terms', or(G(or(G(Zp, 'terms'), D([])), 'payment'), 'условия оплаты не заданы')],
    ['recommended_bid_refs', rek],
    ['follows_recommendation', T(rek) && ravno(sorted(nagrady.map((a) => a.bid_ref)), sorted(o.seq(rek)))],
    ['buyer_words', slova], ['buyer_reason', or(G(kv, 'reason'), null)], ['decided_by', imya],
    ['decided_at', M._seychas()], ['compared_bid_refs', o.values(B).map((z) => z.bid_ref)],
    ['not_responded', M._priglasheny(Zp).filter((c) => !o.own(B, I(c, 'inn'))
      && M.sostoyanie(Zp, H, I(c, 'inn'), B)[0] !== 'отказался').map((c) => I(c, 'inn'))],
    ['triggered_by', _povod(Zp, P)], ['comparison_fingerprint', fp], ['po_raised', false]]);
  const pv = ospath.join(P, M.VYBOR);
  const dopisat = (x) => {
    try {
      fs.appendFileSync(ospath.join(P, M.ISTORIYA), x === null ? '' : json.dumps(x, { ensureAscii: false }) + '\n');
    } catch (e) {
      throw o.osErr(e);
    }
  };
  if (ospath.isfile(pv)) {
    dopisat(null);   // Python открывает журнал до чтения прежней записи: файл появляется и при её порче
    dopisat(o.kopiya(M._vybor(P), D([['snyat', pct('решено заново: %s', [zapis.decided_at])]])));
  }
  M._zapisat_json(pv, zapis);
  dopisat(zapis);
  pset(H, 'decision', D([['at', zapis.decided_at], ['by', imya]]));
  M._hod_zapisat(P, H);
  let stroka = '';
  const t = or(G(Zp, 'triggered_by'), D([]));
  if (ravno(G(t, 'kind'), 'quote') && nagrady.length) {
    const a = nagrady[0];
    stroka = pct('\n\nСтрока сторонней операции для калькуляции КП %s, строка %s, %s:\n%s, ИНН %s, %s; %s; оснастка: '
      + '%s; срок: %s; цена действует до %s; решение — %s, %s.', [
      G(t, 'inquiry_ref'), G(t, 'line_no'), G(t, 'operation'), a.supplier_name, a.supplier_inn,
      I(M.ODOBRENIE_TEKST, a.approval_status), a.breaks.map((x) => pct('%s %s за %s при %s', [
        x.unit_price !== null ? M.den(x.unit_price) : 'не за единицу', _val(x.currency), x.uom, M.den(x.quantity)])).join('; '),
      ravno(a.tooling_price, 0) ? 'не нужна' : M.den(a.tooling_price), or(a.lead_time_production, 'не указан'),
      or(a.validity_until, 'не указано'), imya, o.srez(zapis.decided_at, 0, 10)]);
  }
  return pct('СКАЖИ ЧЕЛОВЕКУ дословно:\n«Записал: %s; решение — %s, %s%s. Заказ поставщику не оформлен, поставщикам '
    + 'ничего не уходило: уведомления и письма с отказом — по вашей просьбе, черновиками.%s»\n\nБольше ничего '
    + 'не делай.', [chto, imya, _kogda(zapis.decided_at),
    T(zapis.follows_recommendation) || !T(rek) ? '' : ' (не по рекомендации)', stroka]);
}

// ---------------------------------------------------------------- check

function k_check(args) {
  if (args.length !== 2) throw new Otkaz(11, 'USAGE', 'КОМАНДА НЕ ПРОШЛА: `check <номер события> -` — письма стандартным вводом.');
  const [ref, put] = args;
  const P = M.papka(ref);
  const Zp = M.zagruzit_zapros(P, ref);
  if (put === '-') {   // 6.6.1: письмо, которое модель написала сама, — стандартным вводом, без файла
    const tekst = M._standartnyy_vvod();
    if (!T(tekst) || !str.strip(tekst)) {
      throw new Otkaz(10, 'NOINPUT', pct("ТВОЯ РАБОТА: письма нет — передай его стандартным вводом: `check %s - "
        + "<<'PISMO'`, следом письмо, последней строкой PISMO.", [ref]));
    }
    return _check_tekst(tekst, Zp, ref, 'письме');
  }
  const p = ospath.isfile(put) ? put : ospath.join(P, put);
  if (M.svoya_zapis(p)) {
    throw new Otkaz(10, 'OWNFILE', pct("ТВОЯ РАБОТА: файл %s — запись программы, туда свои файлы не клади. Передай письмо "
      + "стандартным вводом: `check %s - <<'PISMO'`, следом письмо, последней строкой PISMO.", [M._put(p), ref]));
  }
  return _check_tekst(M._tekst(p), Zp, ref, M._put(p), put);
}

function _check_tekst(tekst, Zp, ref, gde, put = '-') {
  const [bloki, nar] = M.proverit_naruzhu(tekst, Zp);
  if (!bloki.length) {
    throw new Otkaz(10, 'NOBLOCK', pct('ТВОЯ РАБОТА: в %s нет блока «=== … — %s … ===» … «%s». Письмо поставщику — только в '
      + 'таком блоке.', [gde, M.MOZHNO, M.KONEC]));
  }
  if (nar.length) {
    throw new Otkaz(10, 'LEAK', pct('ТВОЯ РАБОТА: письмо показывать нельзя:\n- %s\n\nУбери это и снова `check %s %s`. Если '
      + 'человек просит написать поставщику о других ответах или о цене, которую платим сейчас, '
      + '— не пиши и скажи ему одной фразой: это подсказка поставщику, где остановиться.', [nar.join('\n- '), ref, put]));
  }
  return pct('ТВОЯ РАБОТА: проверено блоков: %d, запретного нет. Покажи письма человеку целиком; отправляет он сам.', [bloki.length]);
}

Object.assign(M, { _povod, k_decide, k_check, _check_tekst });
