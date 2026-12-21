# -*- coding: utf-8 -*-
"""Моды GM Copilot: настройка подразделения поверх ядра — готовый мод или свой, собранный навыком настройки.

Посылка мода — папка gm-copilot-mod-<имя>/ (так она лежит в архиве мода и рядом с install.cjs; распакованная в папку
с именем архива — тоже находится):
    MOD.json         — {"имя", "название", "версия", "ядро" (с какой версии ядра), "профиль" (свод rules/<профиль>.json
                       или null), "входы" (программы tools/, которые зовут навыки мода), "навыки", "источник"
                       («настройка» — мод собран навыком настройки)}
    profil.json      — куски для мест <!-- profil:<кусок> --> во входе «старт» и онбординге ядра: {"<навык>":
                       {"<кусок>": "текст"}}; куска нет — место пустое, текст ядра читается и без него
    skills/<навык>/  — навыки мода, как в пакете: с {{python}}, {{tools}} …, их подставит установщик
    files/…          — файлы, которые ложатся в gm-copilot/ (files/backlog/tools/flow.py → gm-copilot/backlog/tools/flow.py)
    CHECKSUMS.sha256 — «<sha256>  <путь от gm-copilot/>» по каждому файлу files/
    MOD.sha256       — «<sha256>  <путь от посылки>» по MOD.json, profil.json и файлам skills/
Ставится только перечисленное в отпечатках: лишний файл в посылке (остался от прежней версии, .DS_Store) не мешает
и не ставится.
Стоящий мод — gm-copilot/mods/<имя>/: MOD.json, profil.json, оба файла отпечатков и skills/ (для перерисовки при
переустановке ядра и для упаковки в архив коллегам); его файлы — на своих местах в gm-copilot/.
Активный профиль — gm-copilot/backlog/settings.json ({"profil": "<профиль>"}); модов нет — профиля нет, ядро работает
в своём режиме «без профиля» (rules/standalone.json).
Ядро про конкретные моды ничего не знает: входы, отпечатки и куски берутся из стоящих модов.
"""
import hashlib
import json
import os
import re
import shutil
import zipfile

RX_IMYA = re.compile(r'^[a-z][a-z0-9-]{1,30}$')
RX_STROKA = re.compile(r'^([0-9a-f]{64})  (\S.*)$')
RX_KUSOK = re.compile(r'<!-- profil:(\w+) -->')
POSYLKA = 'gm-copilot-mod-'
OPISANIE = 'MOD.sha256'
MUSOR = ('.ds_store', 'thumbs.db', 'desktop.ini')  # системные файлы, которые кладут Finder и Проводник
SLUZHEBNYE = ('launch', 'integrity', 'modlib', 'permissions')  # модули ядра — не входы
ZAPRET = ('mods', 'skills', 'python.txt', 'checksums.sha256', 'version', 'backlog/settings.json')  # не место мода


class ModError(ValueError):
    """Посылка или стоящий мод не в том виде: что сказать человеку."""


def musor(f):
    return f.lower() in MUSOR or f.startswith('._') or f.endswith('.pyc')


def mods_dir(koren):
    return os.path.join(koren, 'mods')


def _json(p):
    with open(p, encoding='utf-8') as f:
        return json.load(f)


def proverit_opisanie(m, gde):
    if not isinstance(m, dict) or not RX_IMYA.match(str(m.get('имя', ''))):
        raise ModError('%s: в MOD.json нет имени мода латиницей (a-z, цифры, дефис)' % gde)
    for k in ('входы', 'навыки'):
        if not isinstance(m.get(k, []), list) or not all(re.match(r'^[a-z][a-z0-9_-]*$', str(x)) for x in m.get(k, [])):
            raise ModError('%s: «%s» в MOD.json — список имён латиницей' % (gde, k))
    prof = m.get('профиль')
    if prof is not None and not re.match(r'^[a-z][a-z0-9_-]{0,30}$', str(prof)):
        raise ModError('%s: «профиль» в MOD.json — имя латиницей или null' % gde)
    return m


def mody(koren, krome=None):
    """Стоящие моды: [MOD.json + 'papka'], по имени; krome — имя, которое не читать (его заменяет посылка).
    Испорченный MOD.json — ModError."""
    out = []
    d = mods_dir(koren)
    if not os.path.isdir(d):
        return out
    for imya in sorted(os.listdir(d)):
        p = os.path.join(d, imya, 'MOD.json')
        if imya == krome or not os.path.isdir(os.path.join(d, imya)) or not os.listdir(os.path.join(d, imya)):
            continue
        if not os.path.isfile(p):
            raise ModError('мод %s: нет MOD.json' % imya)
        try:
            m = proverit_opisanie(_json(p), 'мод %s' % imya)
        except (OSError, ValueError) as e:
            raise ModError(str(e) if isinstance(e, ModError) else 'мод %s: MOD.json не читается' % imya)
        if m['имя'] != imya:
            raise ModError('мод %s: в MOD.json другое имя (%s)' % (imya, m['имя']))
        m['papka'] = os.path.join(d, imya)
        out.append(m)
    return out


def chitat_otpechatki(p):
    """{путь: sha256} из файла отпечатков; строка не той формы — ValueError."""
    with open(p, 'rb') as f:
        stroki = f.read().decode('utf-8').splitlines()
    out = {}
    for s in stroki:
        if s.strip():
            m = RX_STROKA.match(s)
            if not m:
                raise ValueError('строка отпечатков не той формы')
            out[m.group(2)] = m.group(1)
    return out


def otpechatki_moda(m):
    """Отпечатки файлов мода в gm-copilot/; нет файла или он испорчен — ModError (мод без отпечатков — сломан)."""
    try:
        return chitat_otpechatki(os.path.join(m['papka'], 'CHECKSUMS.sha256'))
    except (OSError, ValueError):
        raise ModError('мод %s: нет или испорчен CHECKSUMS.sha256' % m['имя'])


def otpechatki(koren):
    """Отпечатки всех стоящих модов вместе: {путь от gm-copilot/: sha256}."""
    out = {}
    for m in mody(koren):
        out.update(otpechatki_moda(m))
    return out


def vhody(koren):
    """Программы, которые зовут навыки стоящих модов: только их собственные программы, не модули ядра."""
    try:
        out = []
        for m in mody(koren):
            otp = otpechatki_moda(m)
            out += [v for v in m.get('входы', []) if v not in SLUZHEBNYE and 'backlog/tools/%s.py' % v in otp]
        return out
    except ModError:
        return []


def sha_fayla(p):
    with open(p, 'rb') as f:
        return hashlib.sha256(f.read()).hexdigest()


def _sverit(koren_otp, otp, chto):
    """Расхождения файлов с отпечатками: [строка]."""
    out = []
    for rel, h in sorted(otp.items()):
        p = os.path.join(koren_otp, *rel.split('/'))
        if not os.path.isfile(p):
            out.append('%s %s — нет файла' % (chto, rel))
        elif sha_fayla(p) != h:
            out.append('%s %s — изменён' % (chto, rel))
    return out


def proverit_svod(koren, profil, put=None):
    """Свод профиля — загрузчиком ядра (backlog/tools/bllib/svod.py) против правил ядра: '' или что не так. Загрузчика
    или правил ядра нет (исходники, тесты) — ''. put — файл свода, если он ещё не на месте (в посылке)."""
    svod_py = os.path.join(koren, 'backlog', 'tools', 'bllib', 'svod.py')
    core = os.path.join(koren, 'backlog', 'rules', 'core.json')
    if not (os.path.isfile(svod_py) and os.path.isfile(core)):
        return ''
    import importlib.util
    spec = importlib.util.spec_from_file_location('co_cpo_svod_proverka', svod_py)
    sv = importlib.util.module_from_spec(spec)
    try:
        spec.loader.exec_module(sv)
        sv.Svod(_json(core), _json(put or os.path.join(koren, 'backlog', 'rules', profil + '.json')))
    except Exception as e:  # noqa: BLE001 — любой отказ загрузчика: свод не годится, сказать, а не упасть
        return 'свод rules/%s.json не принимается ядром (%s)' % (profil, str(e)[:120] or type(e).__name__)
    return ''


def problemy(koren, profil=True):
    """Что не так со стоящими модами и активным профилем: [строка]; пусто — всё цело. Сверяются файлы мода в gm-copilot/,
    его описание и навыки в gm-copilot/mods/<имя>/, свод профиля мода — в его отпечатках; при profil — ещё и то, что
    settings.json называет профиль стоящего мода и ядро принимает его свод."""
    try:
        vse = mody(koren)
    except ModError as e:
        return [str(e)]
    out = []
    for m in vse:
        try:
            otp = otpechatki_moda(m)
        except ModError as e:
            out.append(str(e))
            continue
        if m.get('профиль') and 'backlog/rules/%s.json' % m['профиль'] not in otp:
            out.append('мод %s: свод rules/%s.json не в его отпечатках' % (m['имя'], m['профиль']))
        out += _sverit(koren, otp, 'мод %s: файл' % m['имя'])
        try:
            opis = chitat_otpechatki(os.path.join(m['papka'], OPISANIE))
        except (OSError, ValueError):
            out.append('мод %s: нет или испорчен %s' % (m['имя'], OPISANIE))
            continue
        out += _sverit(m['papka'], opis, 'мод %s: файл' % m['имя'])
    if not profil:
        return out
    prof = aktivnyy(koren)
    if os.path.isfile(settings_path(koren)) and _settings(koren) is None:
        out.append('backlog/settings.json не читается')
    elif prof and prof != 'standalone':
        m = mod_profilya(koren, prof)
        if not m:
            out.append('backlog/settings.json называет профиль «%s», а мода с ним нет' % prof)
        elif not out:
            osh = proverit_svod(koren, prof)
            if osh:
                out.append('мод %s: %s' % (m['имя'], osh))
    return out


def settings_path(koren):
    return os.path.join(koren, 'backlog', 'settings.json')


def _settings(koren):
    try:
        d = _json(settings_path(koren))
    except (OSError, ValueError):
        return None
    return d if isinstance(d, dict) else None


def aktivnyy(koren):
    """Профиль из settings.json или None."""
    d = _settings(koren)
    p = d.get('profil') if d else None
    return p if isinstance(p, str) else None


def vybrat_profil(koren, zhelaemyy=None):
    """Активный профиль после установки: названный — если такой мод стоит; прежний — если его мод на месте;
    иначе — первый мод со сводом; модов со сводом нет — профиля нет. Прочие ключи settings.json (treker, rol)
    сохраняются. → профиль или None."""
    s_profilem = [m for m in mody(koren) if m.get('профиль')]
    est = {m['профиль'] for m in s_profilem}
    prof = zhelaemyy if zhelaemyy in est else aktivnyy(koren) if aktivnyy(koren) in est else \
        (s_profilem[0]['профиль'] if s_profilem else None)
    p = settings_path(koren)
    d = dict(_settings(koren) or {})
    if prof:
        d['profil'] = prof
    else:
        d.pop('profil', None)
    if d:
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, 'w', encoding='utf-8', newline='\n') as f:
            json.dump(d, f, ensure_ascii=False)
            f.write('\n')
    elif os.path.isfile(p):
        os.remove(p)
    return prof


def mod_profilya(koren, profil):
    try:
        return next((m for m in mody(koren) if profil and m.get('профиль') == profil), None)
    except ModError:
        return None


def _kuski_moda(m, navyk):
    try:
        d = _json(os.path.join(m['papka'], 'profil.json'))
    except (OSError, ValueError):
        return {}
    v = d.get(navyk, {}) if isinstance(d, dict) else {}
    return {k: t for k, t in v.items() if isinstance(t, str)} if isinstance(v, dict) else {}


def kuski(koren, navyk, profil=None):
    """Куски для навыка ядра: {кусок: текст}. Модули без профиля («Кисть») дают свои куски всегда — дверь называет их,
    когда они стоят; мод активного профиля — поверх (места профиля у них разные)."""
    try:
        bez = [m for m in mody(koren) if not m.get('профиль')]
    except ModError:
        bez = []
    out = {}
    for m in bez:
        out.update(_kuski_moda(m, navyk))
    m = mod_profilya(koren, profil if profil is not None else aktivnyy(koren))
    if m:
        out.update(_kuski_moda(m, navyk))
    return out


def otrisovat(tekst, kuski_navyka):
    """Места <!-- profil:x --> → кусок мода или пусто."""
    return RX_KUSOK.sub(lambda mm: kuski_navyka.get(mm.group(1), ''), tekst)


# ---------------------------------------------------------------- посылка

def posylki(papka):
    """→ ([папки посылок], [что похоже на мод, но посылкой не стало]). Посылка — gm-copilot-mod-<имя>/ с MOD.json рядом
    с установщиком или на уровень глубже: «Извлечь всё» в Проводнике и Finder распаковывают в папку с именем архива."""
    try:
        imena = sorted(os.listdir(papka))
    except OSError:
        return [], []
    out, ne = [], []
    for x in imena:
        p = os.path.join(papka, x)
        if x.lower().startswith(POSYLKA) and x.lower().endswith('.zip') and os.path.isfile(p):
            if not any(os.path.isdir(os.path.join(papka, y)) and x.lower().startswith(y.lower())
                       for y in imena if y.lower().startswith(POSYLKA) and y != x):
                ne.append(x)  # архив положили, но не распаковали (проверка Кими, круг 7)
            continue
        if not x.lower().startswith(POSYLKA) or not os.path.isdir(p):
            continue
        if os.path.isfile(os.path.join(p, 'MOD.json')):
            out.append(p)
            continue
        vnutri = [os.path.join(p, y) for y in sorted(os.listdir(p)) if y.lower().startswith(POSYLKA)
                  and os.path.isfile(os.path.join(p, y, 'MOD.json'))]
        if vnutri:
            out += vnutri
        else:
            ne.append(x)
    return out, ne


def _rel_ok(rel, korni=None):
    """Путь из отпечатков: прямые слэши, без «..», «.», диска и обратных слэшей; korni — разрешённые начала."""
    chasti = rel.split('/')
    if '\\' in rel or ':' in rel or rel.startswith('/') or any(c in ('', '.', '..') for c in chasti):
        return False
    return korni is None or chasti[0] in korni


def _zapreshchen(rel):
    r = rel.casefold()
    return any(r == z or r.startswith(z + '/') for z in ZAPRET)


def proverit_posylku(posylka):
    """→ (MOD.json, {путь в gm-copilot: sha}, {путь в посылке: sha}) или ModError: описание в порядке, каждый файл из
    отпечатков на месте и не изменён, пути — только внутрь своего места."""
    imya_p = os.path.basename(posylka)
    try:
        m = proverit_opisanie(_json(os.path.join(posylka, 'MOD.json')), imya_p)
    except ModError:
        raise
    except (OSError, ValueError):
        raise ModError('%s: MOD.json не читается' % imya_p)
    try:
        otp = chitat_otpechatki(os.path.join(posylka, 'CHECKSUMS.sha256'))
        opis = chitat_otpechatki(os.path.join(posylka, OPISANIE))
    except (OSError, ValueError):
        raise ModError('%s: нет или испорчены отпечатки (CHECKSUMS.sha256, %s)' % (imya_p, OPISANIE))
    for rel in otp:
        if not _rel_ok(rel) or _zapreshchen(rel):
            raise ModError('%s: путь «%s» вне места мода' % (imya_p, rel))
    for rel in opis:
        ch = rel.split('/')
        if not _rel_ok(rel) or not (rel in ('MOD.json', 'profil.json') or (
                len(ch) >= 3 and ch[0] == 'skills' and ch[1] in m.get('навыки', []))):
            raise ModError('%s: путь «%s» вне описания мода' % (imya_p, rel))
    if 'MOD.json' not in opis:
        raise ModError('%s: MOD.json не в отпечатках' % imya_p)
    for imya in m.get('навыки', []):
        if 'skills/%s/SKILL.md' % imya not in opis:
            raise ModError('%s: навык %s объявлен, но его нет в посылке' % (imya_p, imya))
    plohie = _sverit(os.path.join(posylka, 'files'), otp, 'файл') + _sverit(posylka, opis, 'файл')
    if plohie:
        raise ModError('%s: %s' % (imya_p, '; '.join(plohie[:3])))
    return m, otp, opis


def _vnutri(koren, cel):
    k = os.path.normcase(os.path.realpath(koren))
    c = os.path.normcase(os.path.realpath(cel))
    return c.startswith(k + os.sep)


def postavit_posylku(posylka, koren, yadro=None):
    """Поставить мод из посылки в пакет gm-copilot/ (koren). Файлы прежней версии этого мода, которых нет в новой, —
    удаляются; чужие файлы (ядра, других модов) мод не перезаписывает. Стоящий мод того же имени, даже испорченный,
    заменяется; мод настройки и готовый мод с одним именем друг друга не заменяют. → (MOD.json, [удалённые пути])."""
    m, otp, opis = proverit_posylku(posylka)
    if yadro and m.get('ядро') and _versiya(yadro) < _versiya(m['ядро']):
        raise ModError('мод %s нужен GM Copilot не ниже %s, а стоит %s — поставьте новое ядро' % (
            m['имя'], m['ядро'], yadro))
    prof = m.get('профиль')
    if prof:  # свод профиля — в посылке и принимается ядром (проверка Кими, круг 7: свод без статусов ставился и
        rel = 'backlog/rules/%s.json' % prof  # включался, а программы падали трассировкой)
        if rel not in otp:
            raise ModError('мод %s: свода rules/%s.json нет в посылке' % (m['имя'], prof))
        osh = proverit_svod(koren, prof, os.path.join(posylka, 'files', 'backlog', 'rules', prof + '.json'))
        if osh:
            raise ModError('мод %s: %s' % (m['имя'], osh))
    yadra = set()
    try:
        yadra = {x.split('/')[1] for x in chitat_otpechatki(os.path.join(koren, 'CHECKSUMS.sha256'))
                 if x.startswith('skills/')}
    except (OSError, ValueError):
        pass
    zanyaty = sorted(set(m.get('навыки', [])) & yadra)
    if zanyaty:
        raise ModError('мод %s: навыки %s называются как навыки ядра' % (m['имя'], ', '.join(zanyaty)))
    reg = os.path.join(mods_dir(koren), m['имя'])
    try:
        stoit = _json(os.path.join(reg, 'MOD.json'))
    except (OSError, ValueError):
        stoit = None
    if isinstance(stoit, dict) and (stoit.get('источник') == 'настройка') != (m.get('источник') == 'настройка'):
        raise ModError('мод с именем %s уже стоит, но это другой мод (%s) — его не заменяю' % (
            m['имя'], 'собран настройкой' if stoit.get('источник') == 'настройка' else 'готовый'))
    chuzhie = set()
    yadro_otp = os.path.join(koren, 'CHECKSUMS.sha256')
    if os.path.isfile(yadro_otp):
        chuzhie |= set(chitat_otpechatki(yadro_otp))
    for drugoy in mody(koren, krome=m['имя']):
        chuzhie |= set(otpechatki_moda(drugoy))
    chuzhie_cf = {x.casefold() for x in chuzhie}
    stolk = sorted(x for x in otp if x.casefold() in chuzhie_cf)
    if stolk:
        raise ModError('мод %s хочет заменить файлы ядра или другого мода: %s' % (m['имя'], ', '.join(stolk[:5])))
    for rel in otp:
        if not _vnutri(koren, os.path.join(koren, *rel.split('/'))):
            raise ModError('мод %s: путь «%s» ведёт за пределы gm-copilot' % (m['имя'], rel))
    try:
        staroe = chitat_otpechatki(os.path.join(reg, 'CHECKSUMS.sha256'))
    except (OSError, ValueError):
        staroe = {}
    udaleny = []
    for rel in sorted(set(staroe) - set(otp)):
        if rel.casefold() in chuzhie_cf or not _rel_ok(rel) or _zapreshchen(rel):
            continue
        p = os.path.join(koren, *rel.split('/'))
        if os.path.isfile(p) and _vnutri(koren, p):
            os.remove(p)
            udaleny.append(rel)
    for rel in otp:
        cel = os.path.join(koren, *rel.split('/'))
        os.makedirs(os.path.dirname(cel), exist_ok=True)
        shutil.copyfile(os.path.join(posylka, 'files', *rel.split('/')), cel)
    if os.path.isdir(reg):
        shutil.rmtree(reg)
    os.makedirs(reg)
    for f in ('CHECKSUMS.sha256', OPISANIE):
        shutil.copyfile(os.path.join(posylka, f), os.path.join(reg, f))
    for rel in opis:
        cel = os.path.join(reg, *rel.split('/'))
        os.makedirs(os.path.dirname(cel), exist_ok=True)
        shutil.copyfile(os.path.join(posylka, *rel.split('/')), cel)
    m['papka'] = reg
    return m, udaleny


def _versiya(v):
    return tuple(int(x) for x in re.findall(r'\d+', str(v))[:4]) or (0,)


def otpechatki_opisaniya(papka, navyki):
    """{путь: sha} для MOD.sha256: MOD.json, profil.json и файлы skills/<навык>/ — без мусора."""
    out = {}
    for f in ('MOD.json', 'profil.json'):
        if os.path.isfile(os.path.join(papka, f)):
            out[f] = sha_fayla(os.path.join(papka, f))
    for imya in navyki:
        for k, dd, ff in os.walk(os.path.join(papka, 'skills', imya)):
            dd[:] = [d for d in dd if d != '__pycache__']
            for f in ff:
                if not musor(f):
                    p = os.path.join(k, f)
                    out[os.path.relpath(p, papka).replace(os.sep, '/')] = sha_fayla(p)
    return out


def upakovat(koren, imya, kuda_zip):
    """Стоящий мод — обратно в посылку, архивом для коллег: gm-copilot-mod-<имя>/ с MOD.json, profil.json, skills/,
    files/ и отпечатками. Файл мода изменён после установки — ModError: отдавать нечего сверенного. Архив пишется
    под временным именем и встаёт на место последним шагом."""
    m = next((x for x in mody(koren) if x['имя'] == imya), None)
    if not m:
        raise ModError('мода %s нет' % imya)
    otp = otpechatki_moda(m)
    try:
        opis = chitat_otpechatki(os.path.join(m['papka'], OPISANIE))
    except (OSError, ValueError):
        raise ModError('мод %s: нет или испорчен %s' % (imya, OPISANIE))
    plohie = _sverit(koren, otp, 'файл') + _sverit(m['papka'], opis, 'файл')
    if plohie:
        raise ModError('мод %s изменён после установки (%s) — переустановите мод' % (imya, plohie[0]))
    kor = POSYLKA + imya
    vrem = kuda_zip + '.tmp'
    try:
        with zipfile.ZipFile(vrem, 'w', zipfile.ZIP_DEFLATED) as z:
            for f in ('CHECKSUMS.sha256', OPISANIE):
                z.write(os.path.join(m['papka'], f), '%s/%s' % (kor, f))
            for rel in sorted(opis):
                z.write(os.path.join(m['papka'], *rel.split('/')), '%s/%s' % (kor, rel))
            for rel in sorted(otp):
                z.write(os.path.join(koren, *rel.split('/')), '%s/files/%s' % (kor, rel))
        os.replace(vrem, kuda_zip)
    finally:
        if os.path.exists(vrem):
            os.remove(vrem)
    return kuda_zip


def zapisat_otpechatki(p, otp):
    with open(p, 'w', encoding='utf-8', newline='\n') as f:
        f.write(''.join('%s  %s\n' % (h, rel) for rel, h in sorted(otp.items())))
