import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { keyFor } from '../src/web/lib/scope.ts';

const SCRIPT = readFileSync(new URL('../public/boot.js', import.meta.url), 'utf8');
const A = '3f2b8c1e-aaaa-4bbb-8ccc-111111111111';
const B = '9d7e6a5b-bbbb-4ccc-8ddd-222222222222';

/** Runs public/boot.js the way a browser does before the first paint, over a storage that holds `data`. */
function run(data: Record<string, string>): { attrs: Record<string, string>; vars: Record<string, string>; theme: string | null; reads: string[] } {
  const reads: string[] = [];
  const attrs: Record<string, string> = {};
  const vars: Record<string, string> = {};
  const meta = { content: null as string | null, setAttribute(_k: string, v: string) { this.content = v; } };
  const sandbox = {
    localStorage: { getItem: (k: string) => (reads.push(k), k in data ? data[k] : null) },
    document: {
      documentElement: { setAttribute: (k: string, v: string) => (attrs[k] = v), style: { colorScheme: '', setProperty: (k: string, v: string) => (vars[k] = v) } },
      querySelector: () => meta,
    },
  };
  vm.runInNewContext(SCRIPT, sandbox);
  return { attrs, vars, theme: meta.content, reads };
}
const boot = (scheme: string, bg: string) => JSON.stringify({ scheme, bg, vars: { '--accent': scheme === 'dark' ? '#0a84ff' : '#007aff' } });

test('boot script: the guest\'s colours are read from the key the app writes for the guest', () => {
  const r = run({ [keyFor('solvex.boot', 'g')]: boot('dark', '#000000') });
  assert.equal(r.attrs['data-scheme'], 'dark');
  assert.equal(r.vars['--accent'], '#0a84ff');
  assert.equal(r.theme, '#000000');
});

test('boot script: an account\'s colours come from that account\'s own key, and the guest\'s are not used for it', () => {
  const r = run({
    'solvex.scope': `u:${A}`,
    [keyFor('solvex.boot', 'g')]: boot('dark', '#000000'),
    [keyFor('solvex.boot', `u:${A}`)]: boot('light', '#ffffff'),
    [keyFor('solvex.boot', `u:${B}`)]: boot('dark', '#111111'),
  });
  assert.equal(r.attrs['data-scheme'], 'light');
  assert.equal(r.theme, '#ffffff');
  assert.ok(r.reads.includes(`solvex.u.${A}.boot`));
});

test('boot script: a broken pointer means the guest, and a missing key changes nothing', () => {
  assert.equal(run({ 'solvex.scope': 'u:../../x', 'solvex.boot': boot('dark', '#000') }).attrs['data-scheme'], 'dark');
  assert.deepEqual(run({ 'solvex.scope': `u:${A}`, 'solvex.boot': boot('dark', '#000') }).attrs, {}, 'the account has no colours yet: the stylesheet defaults apply, not the guest\'s');
  assert.deepEqual(run({}).attrs, {});
});

test('boot script: broken data never throws', () => {
  assert.doesNotThrow(() => run({ 'solvex.boot': '{not json' }));
});
