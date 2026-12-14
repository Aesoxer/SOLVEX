import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { cyrillicShare } from '../scripts/catalog-rules.ts';
import { CATEGORIES, SETTINGS, coerce, defaultValues } from '../src/web/store/registry.ts';
import type { SettingsCtx } from '../src/web/store/registry.ts';

const ROOT = new URL('..', import.meta.url).pathname;
const ctx: SettingsCtx = { platform: 'ios', config: null, values: defaultValues(), loggedIn: false, provider: null };

function sources(dir: string, out: Array<{ file: string; text: string }> = []): Array<{ file: string; text: string }> {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) sources(p, out);
    else if (/\.tsx?$/.test(f)) out.push({ file: p, text: readFileSync(p, 'utf8') });
  }
  return out;
}

test('registry: ids are unique and every setting belongs to a known category', () => {
  const ids = SETTINGS.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length);
  const cats = new Set(CATEGORIES.map((c) => c.id));
  for (const s of SETTINGS) assert.ok(cats.has(s.category), `${s.id}: unknown category ${s.category}`);
});

test('registry: every default is a valid value for its own control', () => {
  for (const s of SETTINGS) assert.deepEqual(coerce(s, s.default, ctx), s.default, `${s.id}: the default does not survive coerce()`);
});

test('registry: broken stored data falls back to the default instead of reaching the app', () => {
  for (const s of SETTINGS) {
    if (s.control.type === 'text' || s.control.type === 'theme') continue; // any short string is valid there
    for (const junk of [{ evil: true }, 'zzz-not-an-option', ['x'], NaN, null]) {
      const v = coerce(s, junk, ctx);
      // a slider clamps numbers instead of rejecting them, everything else must come back as the default
      if (s.control.type === 'slider' && typeof junk === 'number') continue;
      if ((s.control.type === 'segmented' || s.control.type === 'select') && (s.id === 'ai.provider' || s.id === 'ai.model')) continue; // lists that arrive from the server
      if (s.control.type === 'segmented' || s.control.type === 'select') {
        if (typeof junk === 'string' || typeof junk === 'object') assert.deepEqual(v, s.default, `${s.id}: ${JSON.stringify(junk)} was accepted`);
        continue;
      }
      assert.deepEqual(v, s.default, `${s.id}: ${JSON.stringify(junk)} was accepted`);
    }
  }
});

test('registry: a setting that works only on some platforms says why (it is shown disabled, not faked)', () => {
  for (const s of SETTINGS) if (s.platforms) assert.ok((s.unsupported ?? '').length > 10, `${s.id}: platform-limited but no reason is given`);
});

test('registry: labels and descriptions are filled in and written in Russian', () => {
  for (const s of SETTINGS) {
    assert.ok(s.label.trim().length > 1 && s.description.trim().length > 10, `${s.id}: label or description is missing`);
    assert.ok(cyrillicShare(`${s.label} ${s.description}`) > 0.6, `${s.id}: not Russian`);
  }
});

// A static check, not a proof that the setting does the right thing: it only guards against a setting being added to the
// registry and then never read by anything. What each setting does is covered by the browser suites.
test('registry: every setting id is read somewhere (the rest of the web code, or another setting that depends on it)', () => {
  const all = sources(join(ROOT, 'src/web'));
  const outside = all.filter((f) => !f.file.endsWith('store/registry.ts')).map((f) => f.text).join('\n');
  const inside = (all.find((f) => f.file.endsWith('store/registry.ts')) as { text: string }).text;
  const unread = SETTINGS.filter((s) => {
    const mentioned = [`'${s.id}'`, `"${s.id}"`, `\`${s.id}\``].some((q) => outside.includes(q));
    const dependedOn = inside.includes(`values['${s.id}']`);
    return !mentioned && !dependedOn;
  });
  assert.deepEqual(unread.map((s) => s.id), [], 'these settings are never read');
});
