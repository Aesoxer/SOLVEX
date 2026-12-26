import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ASPECTS, TENSES, TIMES, VERBS, correct, group, search, spoken, tense } from '../src/shared/lab/english.ts';

const verb = (base: string) => VERBS.find((v) => v.base === base)!;

describe('irregular verbs', () => {
  it('has well-formed rows without repeats', () => {
    assert.ok(VERBS.length >= 150, String(VERBS.length));
    assert.equal(new Set(VERBS.map((v) => v.base)).size, VERBS.length);
    for (const v of VERBS) {
      for (const form of [v.base, v.past, v.participle]) assert.match(form, /^[a-z]+(\/[a-z]+)?$/, `${v.base}: ${form}`);
      assert.match(v.ru, /^[а-яё][а-яё ,]+$/, `${v.base}: ${v.ru}`);
    }
    assert.deepEqual([...VERBS].map((v) => v.base), [...VERBS].map((v) => v.base).sort(), 'alphabetical');
  });
  it('gives the forms schools ask for', () => {
    const forms = (b: string): string => `${verb(b).past} ${verb(b).participle}`;
    assert.equal(forms('go'), 'went gone');
    assert.equal(forms('write'), 'wrote written');
    assert.equal(forms('be'), 'was/were been');
    assert.equal(forms('lie'), 'lay lain');
    assert.equal(forms('lay'), 'laid laid');
    assert.equal(forms('teach'), 'taught taught');
  });
  it('sorts them by which forms coincide', () => {
    assert.equal(group(verb('cut')), 'same');
    assert.equal(group(verb('bring')), 'abb');
    assert.equal(group(verb('come')), 'aba');
    assert.equal(group(verb('take')), 'other');
    assert.equal(group(verb('beat')), 'other');
  });
  it('searches forms and translations, inside a group too', () => {
    assert.deepEqual(search('thought').map((v) => v.base), ['think']);
    assert.deepEqual(search('писать').map((v) => v.base).slice(0, 2), ['write', 'spell']); // the exact meaning first
    assert.equal(search('read')[0]!.base, 'read');
    assert.equal(search('were')[0]!.base, 'be');
    assert.deepEqual(search('прятать').map((v) => v.base), ['hide']);
    assert.ok(search('', 'same').every((v) => group(v) === 'same'));
    assert.equal(search('zzz').length, 0);
  });
  it('accepts any variant and rejects mistakes', () => {
    assert.ok(correct(' Went ', 'went'));
    assert.ok(correct('was', 'was/were'));
    assert.ok(correct('was / were', 'was/were'));
    assert.ok(correct('were, was', 'was/were'));
    assert.ok(correct('burned', 'burnt/burned'));
    assert.ok(!correct('goed', 'went'));
    assert.ok(!correct('', 'went'));
    assert.ok(!correct('was went', 'was/were'));
  });
  it('spells out what is said differently from how it is written', () => {
    assert.equal(spoken(verb('read')), 'reed, red, red');
    assert.equal(spoken(verb('be')), 'be, was or were, been');
  });
});

describe('the table of tenses', () => {
  it('has all twelve, each once', () => {
    assert.equal(TENSES.length, 12);
    for (const time of TIMES) for (const aspect of ASPECTS) assert.ok(tense(time, aspect), `${time} ${aspect}`);
  });
  it('builds each form the way its name says', () => {
    for (const x of TENSES) {
      const name = `${x.time} ${x.aspect}`;
      if (x.aspect.includes('Continuous')) assert.match(x.plus, /V-ing/, name);
      if (x.aspect === 'Perfect') assert.match(x.plus, /(have|has|had)( \/ has)? \+ V3/, name);
      if (x.aspect === 'Perfect Continuous') assert.match(x.plus, /(have|has|had) been/, name);
      if (x.time === 'Future') assert.match(x.plus, /^will/, name);
      assert.match(x.minus, /not/, name);
      assert.ok(x.question.endsWith('?'), name);
      assert.ok(x.example.length > 10 && /[а-я]/.test(x.translation), name);
    }
  });
});
