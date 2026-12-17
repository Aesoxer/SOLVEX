import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CATEGORIES, ELEMENTS, cellOf, configElectrons, configText, densityText, element, formatProp, massText, num, oxText, rangeOf, scaleOf, searchElements, shortValue, sig, stateAt, yearText } from '../src/shared/lab/elements.ts';
import type { Category } from '../src/shared/lab/elements.ts';

// typed here by hand, independently of the data file
const SYMBOLS = (
  'H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe ' +
  'Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po At Rn Fr Ra Ac Th Pa U Np Pu Am Cm Bk Cf Es Fm Md No Lr ' +
  'Rf Db Sg Bh Hs Mt Ds Rg Cn Nh Fl Mc Lv Ts Og'
).split(' ');

const sym = (s: string) => {
  const e = ELEMENTS.find((x) => x.sym === s);
  assert.ok(e, `no element ${s}`);
  return e;
};

test('118 elements, in order, with the right symbols and distinct Russian and English names', () => {
  assert.equal(ELEMENTS.length, 118);
  ELEMENTS.forEach((e, i) => {
    assert.equal(e.z, i + 1);
    assert.equal(e.sym, SYMBOLS[i], `symbol of ${i + 1}`);
  });
  assert.equal(new Set(ELEMENTS.map((e) => e.ru)).size, 118);
  assert.equal(new Set(ELEMENTS.map((e) => e.en)).size, 118);
  assert.equal(sym('Fe').ru, 'Железо');
  assert.equal(sym('Hg').ru, 'Ртуть');
  assert.equal(sym('Au').ru, 'Золото');
  assert.equal(sym('Og').ru, 'Оганесон');
  assert.equal(sym('Hg').read, 'гидраргирум');
  assert.equal(sym('H').read, 'аш');
  assert.equal(element(26)?.sym, 'Fe');
  assert.equal(element(0), undefined);
  assert.equal(element(119), undefined);
});

test('the grid: no two elements share a cell, the rows have the right number of elements, key positions', () => {
  const seen = new Set<string>();
  for (const e of ELEMENTS) {
    const key = `${e.row}:${e.col}`;
    assert.ok(!seen.has(key), `${e.sym} shares the cell ${key}`);
    seen.add(key);
    assert.ok(e.col >= 1 && e.col <= 18, `${e.sym} column`);
  }
  const perRow = (r: number) => ELEMENTS.filter((e) => e.row === r).length;
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(perRow), [2, 8, 8, 18, 18, 17, 17, 0, 15, 15]);
  const at = (s: string) => {
    const e = sym(s);
    return [e.row, e.col];
  };
  assert.deepEqual(at('H'), [1, 1]);
  assert.deepEqual(at('He'), [1, 18]);
  assert.deepEqual(at('Li'), [2, 1]);
  assert.deepEqual(at('B'), [2, 13]);
  assert.deepEqual(at('Ne'), [2, 18]);
  assert.deepEqual(at('Al'), [3, 13]);
  assert.deepEqual(at('Sc'), [4, 3]);
  assert.deepEqual(at('Zn'), [4, 12]);
  assert.deepEqual(at('Ga'), [4, 13]);
  assert.deepEqual(at('Kr'), [4, 18]);
  assert.deepEqual(at('Ba'), [6, 2]);
  assert.deepEqual(at('Hf'), [6, 4]);
  assert.deepEqual(at('Rn'), [6, 18]);
  assert.deepEqual(at('Ra'), [7, 2]);
  assert.deepEqual(at('Rf'), [7, 4]);
  assert.deepEqual(at('Og'), [7, 18]);
  assert.deepEqual(at('La'), [9, 3]);
  assert.deepEqual(at('Lu'), [9, 17]);
  assert.deepEqual(at('Ac'), [10, 3]);
  assert.deepEqual(at('Lr'), [10, 17]);
  assert.deepEqual(cellOf(26), { period: 4, group: 8, row: 4, col: 8 });
});

test('groups and blocks agree with the electron structure', () => {
  for (const e of ELEMENTS) {
    assert.equal(e.period, e.row <= 7 ? e.row : e.row === 9 ? 6 : 7, `${e.sym} period`);
    if (e.block === 's' && e.sym !== 'He') assert.ok(e.group === 1 || e.group === 2, `${e.sym} is s-block`);
    if (e.block === 'p') assert.ok(e.group >= 13 && e.group <= 18, `${e.sym} is p-block`);
    if (e.block === 'd') assert.ok(e.group >= 3 && e.group <= 12, `${e.sym} is d-block`);
    if (e.block === 'f') assert.equal(e.group, 3);
    // main groups: the electrons in the outer shell are the group number (1, 2) or the group number minus 10 (13-18)
    if ((e.block === 's' || e.block === 'p') && e.sym !== 'He') {
      const outer = e.shells[e.shells.length - 1];
      assert.equal(outer, e.group <= 2 ? e.group : e.group - 10, `${e.sym}: ${outer} outer electrons in group ${e.group}`);
    }
  }
});

test('electron data: shells and configuration both add up to the atomic number', () => {
  for (const e of ELEMENTS) {
    assert.equal(
      e.shells.reduce((a, b) => a + b, 0),
      e.z,
      `${e.sym} shells`,
    );
    assert.equal(configElectrons(e), e.z, `${e.sym} configuration`);
    // palladium is the one element whose outermost shell (5s) is empty: four shells in period 5
    assert.equal(e.shells.length, e.sym === 'Pd' ? 4 : e.period, `${e.sym} number of shells`);
    for (const [orbital, n] of e.config) assert.ok(n <= { s: 2, p: 6, d: 10, f: 14 }[orbital.slice(-1) as 's' | 'p' | 'd' | 'f'], `${e.sym} ${orbital}`);
  }
});

test('electron configurations of the textbook cases, including the exceptions', () => {
  assert.equal(configText(sym('H')), '1s¹');
  assert.equal(configText(sym('He')), '1s²');
  assert.equal(configText(sym('O')), '[He] 2s² 2p⁴');
  assert.equal(configText(sym('Ne')), '[He] 2s² 2p⁶');
  assert.equal(configText(sym('Fe')), '[Ar] 3d⁶ 4s²');
  assert.equal(configText(sym('Cr')), '[Ar] 3d⁵ 4s¹');
  assert.equal(configText(sym('Cu')), '[Ar] 3d¹⁰ 4s¹');
  assert.equal(configText(sym('Pd')), '[Kr] 4d¹⁰');
  assert.equal(configText(sym('Ag')), '[Kr] 4d¹⁰ 5s¹');
  assert.equal(configText(sym('Au')), '[Xe] 4f¹⁴ 5d¹⁰ 6s¹');
  assert.deepEqual(sym('Fe').shells, [2, 8, 14, 2]);
  assert.deepEqual(sym('Cl').shells, [2, 8, 7]);
  assert.deepEqual(sym('Cr').shells, [2, 8, 13, 1]);
});

test('categories: sizes, and every class sits where it should', () => {
  const count = (c: Category) => ELEMENTS.filter((e) => e.category === c).length;
  assert.deepEqual(
    Object.fromEntries(CATEGORIES.map((c) => [c.id, count(c.id)])),
    { alkali: 6, alkaline: 6, transition: 38, post: 12, metalloid: 6, nonmetal: 7, halogen: 6, noble: 7, lanthanide: 15, actinide: 15 },
  );
  assert.equal(CATEGORIES.reduce((n, c) => n + count(c.id), 0), 118);
  for (const e of ELEMENTS) {
    if (e.category === 'alkali') assert.ok(e.group === 1 && e.z !== 1, e.sym);
    if (e.category === 'alkaline') assert.equal(e.group, 2, e.sym);
    if (e.category === 'halogen') assert.equal(e.group, 17, e.sym);
    if (e.category === 'noble') assert.equal(e.group, 18, e.sym);
    if (e.category === 'transition') assert.ok(e.group >= 3 && e.group <= 12 && e.block === 'd', e.sym);
    if (e.category === 'lanthanide') assert.ok(e.z >= 57 && e.z <= 71, e.sym);
    if (e.category === 'actinide') assert.ok(e.z >= 89 && e.z <= 103, e.sym);
  }
  assert.equal(sym('H').category, 'nonmetal');
  assert.equal(sym('Si').category, 'metalloid');
  assert.equal(sym('Al').category, 'post');
  assert.equal(sym('Zn').category, 'transition');
  assert.equal(sym('Og').predicted, true);
  assert.equal(sym('Lr').predicted, false);
  assert.equal(ELEMENTS.filter((e) => e.predicted).length, 15);
});

test('atomic masses agree with the values every textbook gives; the known inversions are there', () => {
  const known: Record<string, number> = {
    H: 1.008, He: 4.0026, Li: 6.94, Be: 9.0122, B: 10.81, C: 12.011, N: 14.007, O: 15.999, F: 18.998, Ne: 20.18, Na: 22.99, Mg: 24.305, Al: 26.982,
    Si: 28.085, P: 30.974, S: 32.06, Cl: 35.45, Ar: 39.948, K: 39.098, Ca: 40.078, Cr: 51.996, Mn: 54.938, Fe: 55.845, Co: 58.933, Ni: 58.693,
    Cu: 63.546, Zn: 65.38, Br: 79.904, Ag: 107.87, I: 126.9, Au: 196.97, Hg: 200.59, Pb: 207.2, U: 238.03,
  };
  for (const [s, m] of Object.entries(known)) assert.ok(Math.abs(sym(s).mass - m) < 0.01, `${s}: ${sym(s).mass} vs ${m}`);
  assert.ok(sym('Ar').mass > sym('K').mass, 'argon is heavier than potassium although it stands before it');
  assert.ok(sym('Co').mass > sym('Ni').mass, 'cobalt is heavier than nickel');
  assert.ok(sym('Te').mass > sym('I').mass, 'tellurium is heavier than iodine');
  assert.equal(massText(sym('Tc')), '[98]');
  assert.equal(sym('Tc').massNumber, true);
  assert.equal(massText(sym('Fe')), '55,845');
  assert.equal(massText(sym('He')), '4,0026');
  // along the table the mass grows, except where the table follows the nuclear charge: Ar-K, Co-Ni, Te-I and Th-Pa
  // (beyond uranium the list gives the mass number of the longest-lived isotope, which does not grow steadily)
  const inversions = ELEMENTS.slice(1, 92).filter((e, i) => e.mass < (ELEMENTS[i] as (typeof ELEMENTS)[number]).mass).map((e) => e.sym);
  assert.deepEqual(inversions, ['K', 'Ni', 'I', 'Pa']);
});

test('radioactive elements: technetium, promethium and everything from polonium on, plus actinium, thorium, protactinium, uranium', () => {
  const rad = ELEMENTS.filter((e) => e.radioactive).map((e) => e.z);
  const expected = [43, 61, ...Array.from({ length: 35 }, (_, i) => 84 + i), 89, 90, 91, 92].sort((a, b) => a - b);
  assert.deepEqual(rad, [...new Set(expected)]);
});

test('state of matter at 20 °C follows from the melting and boiling points', () => {
  const states = (s: 'gas' | 'liquid' | 'solid' | 'unknown') => ELEMENTS.filter((e) => stateAt(e) === s).map((e) => e.z);
  assert.deepEqual(states('gas'), [1, 2, 7, 8, 9, 10, 17, 18, 36, 54, 86]);
  assert.deepEqual(states('liquid'), [35, 80]);
  assert.deepEqual(states('unknown'), [85, 87, ...Array.from({ length: 19 }, (_, i) => 100 + i)]);
  assert.equal(stateAt(sym('Ga')), 'solid');
  assert.equal(stateAt(sym('Ga'), 40), 'liquid');
  assert.equal(stateAt(sym('Cs')), 'solid');
  assert.equal(stateAt(sym('Hg'), -50), 'solid');
  assert.equal(stateAt(sym('Na'), 100), 'liquid');
  assert.equal(stateAt(sym('Fe'), 2000), 'liquid');
  assert.equal(stateAt(sym('Fe'), 3000), 'gas');
  assert.equal(stateAt(sym('As')), 'solid'); // arsenic sublimes: its "boiling point" is below its melting point
});

test('melting is below boiling, except for arsenic that sublimes', () => {
  for (const e of ELEMENTS) if (e.mp !== null && e.bp !== null && e.sym !== 'As') assert.ok(e.mp < e.bp, `${e.sym}: ${e.mp} / ${e.bp}`);
});

test('the physical constants that only exist as rough estimates are left out', () => {
  for (const s of ['At', 'Fr', 'Fm', 'Md', 'No', 'Lr', 'Og']) {
    const e = sym(s);
    assert.deepEqual([e.mp, e.bp, e.density], [null, null, null], s);
  }
  assert.notEqual(sym('Rn').mp, null);
});

test('oxidation states: the course for 1-36 (the ones every school student learns), the dataset after that', () => {
  assert.equal(oxText(sym('O').ox), '−2, −1, +2');
  assert.equal(oxText(sym('N').ox), '−3, −2, −1, +1, +2, +3, +4, +5');
  assert.equal(oxText(sym('Cl').ox), '−1, +1, +3, +5, +7');
  assert.equal(oxText(sym('Fe').ox), '+2, +3, +6');
  assert.equal(oxText(sym('Ne').ox), '0');
  assert.equal(sym('S').oxSource, 'course');
  assert.equal(sym('Ba').oxSource, 'dataset');
  assert.deepEqual(sym('Ba').ox, [2]);
  assert.equal(oxText([]), '');
  for (const e of ELEMENTS.filter((x) => x.z <= 36)) assert.equal(e.oxSource, 'course', e.sym);
  // an element never has a positive state above its group number (the group is the number of valence electrons) - checked for main groups
  for (const e of ELEMENTS.filter((x) => x.z <= 36 && (x.group <= 2 || x.group >= 13) && x.sym !== 'He')) {
    const valence = e.group <= 2 ? e.group : e.group - 10;
    for (const n of e.ox) assert.ok(n <= valence || e.group === 18 || e.sym === 'O' || e.sym === 'F' || e.sym === 'Cl' || e.sym === 'Br' || e.sym === 'H', `${e.sym}: ${n}`);
    for (const n of e.ox) assert.ok(n >= -(8 - valence) || e.group <= 2 || e.sym === 'H', `${e.sym}: ${n}`);
  }
});

test('first ionisation energy: calculated values are marked, and only for the heaviest elements', () => {
  const calc = ELEMENTS.filter((e) => e.ieCalc).map((e) => e.z);
  assert.deepEqual(calc, Array.from({ length: 15 }, (_, i) => 104 + i));
  assert.equal(sym('He').ie, 2372.3);
  assert.equal(sym('Cs').ie, 375.7);
  assert.ok(ELEMENTS.every((e) => e.ie === null || e.ie > 0));
});

test('numbers are written the Russian way', () => {
  assert.equal(num(1.008), '1,008');
  assert.equal(num(-259.16, 2), '−259,16');
  assert.equal(num(1538, 2), '1538');
  assert.equal(num(29.7646, 2), '29,76');
  assert.equal(densityText(sym('Hg')), '13,534 г/см³');
  assert.equal(densityText(sym('O')), '1,429 г/л (при 0 °C)');
  assert.equal(densityText(sym('Fr')), null);
  assert.equal(yearText(sym('Fe')), 'известен с глубокой древности');
  assert.equal(yearText(sym('O')), '1771 г.');
});

test('search finds an element by number, symbol, Russian or English name, and by how the symbol is read', () => {
  const first = (q: string) => searchElements(q)[0]?.sym;
  assert.equal(first('железо'), 'Fe');
  assert.equal(first('Железо'), 'Fe');
  assert.equal(first('fe'), 'Fe');
  assert.equal(first('26'), 'Fe');
  assert.equal(first('iron'), 'Fe');
  assert.equal(first('йод'), 'I');
  assert.equal(first('иод'), 'I');
  assert.equal(first('кисл'), 'O');
  assert.equal(first('ртуть'), 'Hg');
  assert.equal(first('аш'), 'H');
  assert.equal(first('феррум'), 'Fe');
  assert.equal(first('ag'), 'Ag');
  assert.equal(first('сера'), 'S');
  assert.equal(first('s'), 'S');
  assert.deepEqual(searchElements(''), []);
  assert.deepEqual(searchElements('   '), []);
  assert.deepEqual(searchElements('zzz'), []);
  assert.deepEqual(searchElements('ий'), []); // two letters are not matched inside names
  assert.ok(searchElements('ний').length > 10); // three letters are: -ний names
  assert.equal(searchElements('118').length, 1);
  assert.equal(searchElements('1')[0]?.sym, 'H');
  assert.equal(searchElements('99999').length, 0);
  // Ё is the same as Е
  assert.equal(first('щелочноземельный'), undefined);
  assert.equal(first('ферми'), 'Fm');
});

test('colouring by a property: the scale runs from the smallest to the largest value, empty where nothing is known', () => {
  assert.equal(scaleOf(sym('F'), 'eneg'), 1);
  assert.equal(scaleOf(sym('Fr'), 'eneg'), 0);
  assert.equal(scaleOf(sym('Ne'), 'eneg'), null);
  assert.equal(scaleOf(sym('He'), 'ie'), 1);
  assert.equal(scaleOf(sym('Cs'), 'ie'), 0);
  assert.equal(scaleOf(sym('Os'), 'density'), 1);
  assert.equal(scaleOf(sym('H'), 'density'), 0);
  assert.equal(scaleOf(sym('Og'), 'density'), null);
  assert.equal(scaleOf(sym('Fe'), 'year'), null); // known since antiquity: no year to speak of
  assert.equal(scaleOf(sym('Og'), 'mp'), null);
  assert.equal(scaleOf(sym('C'), 'mp'), 1);
  assert.equal(scaleOf(sym('He'), 'mp'), null);
  for (const e of ELEMENTS) for (const p of ['eneg', 'ie', 'density', 'mp', 'year'] as const) {
    const v = scaleOf(e, p);
    assert.ok(v === null || (v >= 0 && v <= 1), `${e.sym} ${p}`);
  }
  const d = rangeOf('density');
  assert.ok(Math.abs(d.hi - 22.59) < 0.01 && d.lo < 0.0001 && d.log);
  const en = rangeOf('eneg');
  assert.deepEqual([en.lo, en.hi], [0.7, 3.98]);
});

test('temperature slider: arsenic sublimes instead of melting, helium stays a gas down to its boiling point', () => {
  assert.equal(stateAt(sym('As'), 500), 'solid');
  assert.equal(stateAt(sym('As'), 614), 'gas'); // its "boiling point" is the sublimation point
  assert.equal(stateAt(sym('As'), 700), 'gas');
  assert.equal(stateAt(sym('He'), -268), 'gas');
  assert.equal(stateAt(sym('H'), -260), 'solid');
  assert.equal(stateAt(sym('W'), 6000), 'gas');
  // at the top of the slider (6000 degrees) every element with a known boiling point is a gas, at the bottom (-268) every one with a known melting point is solid
  assert.deepEqual(ELEMENTS.filter((e) => e.bp !== null && stateAt(e, 6000) !== 'gas').map((e) => e.sym), []);
  assert.deepEqual(ELEMENTS.filter((e) => e.mp !== null && e.sym !== 'He' && stateAt(e, -268) !== 'solid').map((e) => e.sym), []);
  // going up in temperature an element only moves forward: solid -> liquid -> gas
  const order = { solid: 0, liquid: 1, gas: 2, unknown: -1 } as const;
  for (const e of ELEMENTS) {
    let last = -1;
    for (let t = -268; t <= 6000; t += 25) {
      const k = order[stateAt(e, t)];
      if (k === -1) continue;
      assert.ok(k >= last, `${e.sym} goes backwards at ${t}`);
      last = k;
    }
  }
});

test('numbers on the cells and the legend: three significant digits, a decimal comma, a real minus', () => {
  assert.equal(sig(0.00008988), '0,0000899');
  assert.equal(sig(2.267), '2,27');
  assert.equal(sig(22.59), '22,6');
  assert.equal(sig(0.534), '0,534');
  assert.equal(sig(-1.5), '\u22121,5');
  assert.equal(formatProp('eneg', 3.98), '3,98');
  assert.equal(formatProp('ie', 2372.3), '2372');
  assert.equal(formatProp('mp', -259.16), '\u2212259');
  assert.equal(formatProp('year', 1766), '1766');
  assert.equal(shortValue(sym('Fe'), 'category'), '55,845');
  assert.equal(shortValue(sym('Tc'), 'state'), '[98]');
  assert.equal(shortValue(sym('Fe'), 'mp'), '1538');
  assert.equal(shortValue(sym('Fe'), 'density'), '7,86');
  assert.equal(shortValue(sym('H'), 'year'), '1766');
  assert.equal(shortValue(sym('Fe'), 'year'), '\u0434\u0440\u0435\u0432\u043d.');
  assert.equal(shortValue(sym('Ne'), 'eneg'), '\u2014');
  assert.equal(shortValue(sym('Og'), 'density'), '\u2014');
  for (const e of ELEMENTS) for (const p of ['category', 'eneg', 'ie', 'density', 'mp', 'year'] as const) {
    const v = shortValue(e, p);
    assert.ok(v.length > 0 && v.length <= 9, `${e.sym} ${p}: "${v}" must fit into a cell`);
  }
});
