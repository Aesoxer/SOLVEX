#!/usr/bin/env python3
"""
Builds src/shared/lab/elements.data.ts (the facts for the periodic table) from open data that is installed with TeX Live:

  pgf-periodictable   pgfPT.data.tex / pgfPT.names.tex   (LaTeX Project Public License; the facts are the only thing taken)
  lua-physical        physical-isotope.lua               (table of 3436 nuclides: used here only to CHECK the numbers, nothing is copied)
  nucleardata         elementlist.csv                    (a second list of symbols and names, used only to check)

Russian names, the way a symbol is read aloud in a Russian school, and the oxidation states of elements 1-36 are written
below by hand (the school course); everything else is parsed from the data. The generated file is committed, so this
script only has to be run again when the data should be refreshed:

    python3 scripts/gen-elements.py            # writes the file, prints the report of the cross-checks
    python3 scripts/gen-elements.py --check    # only the cross-checks

The cross-checks stop the run (exit code 1) when a number does not agree with an independent table.
"""
import csv
import json
import math
import re
import sys
from pathlib import Path

TEX = Path('/usr/share/texlive/texmf-dist/tex/latex')
DATA = TEX / 'pgf-periodictable' / 'pgfPT.data.tex'
NAMES = TEX / 'pgf-periodictable' / 'pgfPT.names.tex'
ISOTOPES = Path('/usr/share/texlive/texmf-dist/scripts/lua-physical/physical-isotope.lua')
LIST = TEX / 'nucleardata' / 'elementlist.csv'
OUT = Path(__file__).resolve().parent.parent / 'src' / 'shared' / 'lab' / 'elements.data.ts'

# ── written by hand ────────────────────────────────────────────────────────────────────────────────────────────
RU = ('Водород Гелий Литий Бериллий Бор Углерод Азот Кислород Фтор Неон Натрий Магний Алюминий Кремний Фосфор Сера Хлор Аргон '
      'Калий Кальций Скандий Титан Ванадий Хром Марганец Железо Кобальт Никель Медь Цинк Галлий Германий Мышьяк Селен Бром Криптон '
      'Рубидий Стронций Иттрий Цирконий Ниобий Молибден Технеций Рутений Родий Палладий Серебро Кадмий Индий Олово Сурьма Теллур Йод Ксенон '
      'Цезий Барий Лантан Церий Празеодим Неодим Прометий Самарий Европий Гадолиний Тербий Диспрозий Гольмий Эрбий Тулий Иттербий Лютеций '
      'Гафний Тантал Вольфрам Рений Осмий Иридий Платина Золото Ртуть Таллий Свинец Висмут Полоний Астат Радон '
      'Франций Радий Актиний Торий Протактиний Уран Нептуний Плутоний Америций Кюрий Берклий Калифорний Эйнштейний Фермий Менделевий Нобелий Лоуренсий '
      'Резерфордий Дубний Сиборгий Борий Хассий Мейтнерий Дармштадтий Рентгений Коперниций Нихоний Флеровий Московий Ливерморий Теннессин Оганесон').split()

# how a symbol is read aloud in a Russian school (only the ones every textbook agrees on)
READ = {'H': 'аш', 'C': 'цэ', 'N': 'эн', 'O': 'о', 'P': 'пэ', 'S': 'эс', 'Si': 'силициум', 'Fe': 'феррум', 'Cu': 'купрум', 'Ag': 'аргентум',
        'Au': 'аурум', 'Hg': 'гидраргирум', 'Pb': 'плюмбум', 'Sn': 'станнум'}

# characteristic oxidation states of elements 1-36 as in the school course (the dataset's lists are shorter than a textbook's)
OX_COURSE = {
    1: [-1, 1], 2: [0], 3: [1], 4: [2], 5: [3], 6: [-4, 2, 4], 7: [-3, -2, -1, 1, 2, 3, 4, 5], 8: [-2, -1, 2], 9: [-1], 10: [0],
    11: [1], 12: [2], 13: [3], 14: [-4, 2, 4], 15: [-3, 1, 3, 5], 16: [-2, 4, 6], 17: [-1, 1, 3, 5, 7], 18: [0],
    19: [1], 20: [2], 21: [3], 22: [2, 3, 4], 23: [2, 3, 4, 5], 24: [2, 3, 6], 25: [2, 3, 4, 6, 7], 26: [2, 3, 6], 27: [2, 3], 28: [2, 3],
    29: [1, 2], 30: [2], 31: [3], 32: [-4, 2, 4], 33: [-3, 3, 5], 34: [-2, 4, 6], 35: [-1, 1, 3, 5, 7], 36: [0],
}

# the symbols, typed independently of the data file: a different table must agree with it
SYMBOLS = ('H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe '
           'Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po At Rn Fr Ra Ac Th Pa U Np Pu Am Cm Bk Cf Es Fm Md No Lr '
           'Rf Db Sg Bh Hs Mt Ds Rg Cn Nh Fl Mc Lv Ts Og').split()
assert len(SYMBOLS) == 118 and len(RU) == 118, (len(SYMBOLS), len(RU))


def roman(s):
    v = {'i': 1, 'v': 5, 'x': 10, 'l': 50, 'c': 100}
    tot = 0
    for i, ch in enumerate(s):
        x = v[ch]
        tot += -x if i + 1 < len(s) and v[s[i + 1]] > x else x
    return tot


def fields(raw):
    out = {}
    for part in raw.split(','):
        val, _, key = part.rpartition('/')
        out[key] = val
    return out


def num(v):
    v = v.strip()
    if v in ('', '---', '--'):
        return None
    return float(v)


def read_dataset():
    t = DATA.read_text(encoding='latin-1')
    rows = {roman(m.group(1)): fields(m.group(2)) for m in re.finditer(r'\\def\\pgfPT@data@([ivxlc]+)\{(.*?)\}%', t)}
    assert sorted(rows) == list(range(1, 119)), 'the data file does not hold exactly elements 1..118'
    names = {}
    for m in re.finditer(r'\\def\\pgfPT@nomes@([ivxlc]+)\{(.*?)\}%', NAMES.read_text(encoding='latin-1')):
        for part in m.group(2).split(','):
            val, _, lang = part.rpartition('/')
            if lang == 'en':
                names[roman(m.group(1))] = val
    assert sorted(names) == list(range(1, 119))
    return rows, names


def parse_ox(v):
    v = v.replace('\\noexpand\\pgfPT@virgula', ',').replace('\\noexpand\\pgfPT@pm', '±')
    if v.strip() in ('', '---', '--'):
        return []
    out = []
    for tok in v.split(','):
        tok = tok.strip().replace('--', '-')
        if not tok:
            continue
        if tok.startswith('±'):
            n = int(tok[1:])
            out += [-n, n]
        else:
            out.append(int(tok))
    return sorted(set(out))


def parse_config(v):
    v = v.replace('\\noexpand\\pgfPT@virgula', ',')
    core, _, rest = v.partition('::')
    core = core.strip('[]') or None
    parts = []
    for tok in rest.split(','):
        tok = tok.strip()
        if tok:
            orb, _, n = tok.partition('+')
            parts.append((orb, int(n)))
    return core, parts


def build():
    rows, names = read_dataset()
    els = []
    for z in range(1, 119):
        f = rows[z]
        sym = f['CS']
        ar = f['Ar'].strip()
        mass_number = ar.startswith('[')
        mass = float(ar.strip('[]'))
        ie = num(f['Ei'])
        core, parts = parse_config(f['eConfign'])
        shells = [int(x) for x in f['eDist'].split('\\noexpand\\pgfPTeDistsep')]
        year_raw = f['DiscY']
        year = int(re.match(r'\d+', year_raw).group(0)) if re.match(r'\d+', year_raw) else None
        dens = num(f['d'])
        ox = OX_COURSE.get(z)
        ox_src = 'course'
        if ox is None:
            ox, ox_src = parse_ox(f['O']), 'dataset'
        mp, bp = num(f['TmeltC']), num(f['TboilC'])
        # astatine, francium and the elements from fermium on exist in amounts of a few atoms: only rough estimates exist, sources differ
        # (the data gives francium 8 / 620 degrees, other tables 27 / 677), so no melting point, boiling point or density is shown
        if z in (85, 87) or z >= 100:
            mp, bp, dens = None, None, None
        els.append(dict(
            z=z, sym=sym, ru=RU[z - 1], en=names[z][:1].upper() + names[z][1:], read=READ.get(sym),
            mass=mass, massNumber=mass_number, radioactive=f['radio'].strip() == '1',
            eneg=num(f['eneg']), mp=mp, bp=bp, density=dens,
            ie=abs(ie) if ie is not None else None, ieCalc=ie is not None and ie < 0,
            ox=ox, oxSource=ox_src, shells=shells, core=core, config=parts,
            year=year, ancient='BClabel' in year_raw,
        ))
    return els


# ── cross-checks against independent tables ───────────────────────────────────────────────────────────────────
def check(els):
    errs, notes = [], []
    # 1. symbols and names against the lists that were typed independently / come from a different package
    for e in els:
        if e['sym'] != SYMBOLS[e['z'] - 1]:
            errs.append(f"Z={e['z']}: symbol {e['sym']} in the data, {SYMBOLS[e['z'] - 1]} typed by hand")
    other = {int(r['Z']): r for r in csv.DictReader(open(LIST, encoding='utf-8', errors='replace'))}
    variants = {('aluminum', 'aluminium'), ('cesium', 'caesium'), ('sulphur', 'sulfur')}
    for e in els:
        o = other.get(e['z'])
        if not o:
            continue
        if o['SYM'] != e['sym']:
            errs.append(f"Z={e['z']}: symbol {e['sym']} vs {o['SYM']} in the second table")
        a, b = e['en'].lower(), o['NAME'].lower()
        if a != b and (b, a) not in variants and (a, b) not in variants and e['z'] <= 103:
            notes.append(f"Z={e['z']}: English name {e['en']} vs {o['NAME']} in the second table")
    # 2. masses and radioactivity against the table of nuclides (A, Z, mass in u, stable flag, half-life in seconds)
    nuc = {}
    body = ISOTOPES.read_text(encoding='utf-8', errors='replace').split('Isotopes.data = {', 1)[1]
    for line in body.split('\n'):
        line = line.strip().lstrip(',').rstrip(',')
        if not line.startswith('{'):
            continue
        try:
            r = json.loads(line.replace('{', '[').replace('}', ']'))
        except ValueError:
            continue
        a_, z_, mass_, stable_, t_ = r[0], r[1], r[8], r[10], r[11]
        if z_ == 0 or not isinstance(mass_, (int, float)):
            continue
        nuc.setdefault(z_, {})[a_] = (float(mass_), math.inf if stable_ == 1 else (float(t_) if isinstance(t_, (int, float)) else None))
    assert len(nuc) >= 118, 'the table of nuclides was not read'
    for e in els:
        z = e['z']
        isos = nuc.get(z, {})
        # found in nature: stable, or living at least 5e8 years (K-40, Lu-176, Th-232, U-235, U-238 ...)
        natural = {a: m for a, (m, t) in isos.items() if t is not None and t >= 1.6e16}
        stable = [a for a, (m, t) in isos.items() if t == math.inf]
        if e['massNumber']:
            a = round(e['mass'])
            if a not in isos or abs(isos[a][0] - a) > 1:
                errs.append(f"Z={z}: mass number [{a}] is not a known nuclide of the element")
                continue
            known = {k: t for k, (m, t) in isos.items() if t is not None}
            # (technetium: [98] and [97] live almost equally long, so 5 % is allowed; the half-lives of Z >= 102 are poorly known)
            if z <= 101 and known and isos[a][1] is not None and isos[a][1] < max(known.values()) * 0.95:
                errs.append(f"Z={z}: [{a}] is not the longest-lived isotope in the nuclide table")
        elif natural:
            lo, hi = min(natural.values()), max(natural.values())
            if not (lo - 0.01 <= e['mass'] <= hi + 0.01):
                errs.append(f"Z={z}: atomic mass {e['mass']} is outside the isotopes found in nature [{lo:.3f}, {hi:.3f}]")
            if len(natural) == 1:
                (only,) = natural.values()
                if abs(only - e['mass']) > 0.005:
                    errs.append(f"Z={z}: the only natural nuclide has mass {only:.4f}, the data says {e['mass']}")
        else:
            a = round(e['mass'])
            if a not in isos or abs(isos[a][0] - e['mass']) > 0.05:
                errs.append(f"Z={z}: atomic mass {e['mass']} does not match nuclide A={a}")
        if stable and e['radioactive']:
            errs.append(f"Z={z}: marked radioactive although it has a stable isotope")
        if not stable and not e['radioactive'] and z != 83:  # bismuth-209 lives 2e19 years: the data calls it not radioactive
            errs.append(f"Z={z}: not marked radioactive although it has no stable isotope")
    # 3. the electron data must agree with itself
    for e in els:
        z = e['z']
        if sum(e['shells']) != z:
            errs.append(f"Z={z}: the shells add up to {sum(e['shells'])}")
        core = SYMBOLS.index(e['core']) + 1 if e['core'] else 0
        if core + sum(n for _, n in e['config']) != z:
            errs.append(f"Z={z}: the configuration holds {core + sum(n for _, n in e['config'])} electrons")
        period = 1 if z <= 2 else 2 if z <= 10 else 3 if z <= 18 else 4 if z <= 36 else 5 if z <= 54 else 6 if z <= 86 else 7
        if len(e['shells']) != (4 if z == 46 else period):  # palladium: [Kr] 4d10, the 5s shell is empty
            errs.append(f"Z={z}: {len(e['shells'])} shells for period {period}")
        for orb, n in e['config']:
            cap = {'s': 2, 'p': 6, 'd': 10, 'f': 14}[orb[-1]]
            if n > cap:
                errs.append(f"Z={z}: {orb}{n} is over the capacity {cap}")
    return errs, notes


def ts(e):
    def s(x):
        return 'null' if x is None else "'" + x.replace("'", "\\'") + "'"

    def n(x):
        return 'null' if x is None else (str(int(x)) if float(x).is_integer() else repr(float(x)))

    cfg = ', '.join(f"['{o}', {k}]" for o, k in e['config'])
    return (f"  {{ z: {e['z']}, sym: '{e['sym']}', ru: {s(e['ru'])}, en: {s(e['en'])}, read: {s(e['read'])}, mass: {n(e['mass'])}, massNumber: {str(e['massNumber']).lower()}, "
            f"radioactive: {str(e['radioactive']).lower()}, eneg: {n(e['eneg'])}, mp: {n(e['mp'])}, bp: {n(e['bp'])}, density: {n(e['density'])}, "
            f"ie: {n(e['ie'])}, ieCalc: {str(e['ieCalc']).lower()}, ox: [{', '.join(str(x) for x in e['ox'])}], oxSource: '{e['oxSource']}', "
            f"shells: [{', '.join(str(x) for x in e['shells'])}], core: {s(e['core'])}, config: [{cfg}], year: {n(e['year'])}, ancient: {str(e['ancient']).lower()} }},")


HEADER = """// GENERATED by scripts/gen-elements.py - do not edit by hand (run the script again instead).
//
// Facts about the 118 elements. Source: the open data of the LaTeX package pgf-PeriodicTable (LaTeX Project Public License;
// only facts are taken), checked by the generator against an independent table of nuclides (masses, radioactivity) and a second
// list of symbols and names. The Russian names, how a symbol is read aloud at school and the oxidation states of elements 1-36
// are written by hand. Not reviewed by a teacher.
//
// Units: mass - atomic mass (u), or the mass number of the longest-lived isotope when massNumber is true; mp / bp - degrees Celsius;
// density - kg/m3 (= g/dm3; for gases at 0 degrees Celsius and 101.325 kPa; empty for At, Fr and Z >= 100 - only estimates exist); ie - first ionisation energy, kJ/mol (ieCalc: a calculated value);
// year - year of discovery (ancient: known since antiquity, the year is only a rough date BC).

export interface RawElement {
  z: number;
  sym: string;
  ru: string;
  en: string;
  read: string | null;
  mass: number;
  massNumber: boolean;
  radioactive: boolean;
  eneg: number | null;
  mp: number | null;
  bp: number | null;
  density: number | null;
  ie: number | null;
  ieCalc: boolean;
  ox: number[];
  oxSource: 'course' | 'dataset';
  shells: number[];
  core: string | null;
  config: [string, number][];
  year: number | null;
  ancient: boolean;
}

export const RAW: RawElement[] = [
"""


def main():
    els = build()
    errs, notes = check(els)
    for n_ in notes:
        print('note:', n_)
    if errs:
        print(f'\n{len(errs)} problem(s):')
        for e in errs:
            print('  -', e)
        sys.exit(1)
    print(f'ok: {len(els)} elements, cross-checks passed ({len(notes)} notes)')
    if '--check' in sys.argv:
        return
    OUT.write_text(HEADER + '\n'.join(ts(e) for e in els) + '\n];\n', encoding='utf-8')
    print('written', OUT, OUT.stat().st_size, 'bytes')


main()
