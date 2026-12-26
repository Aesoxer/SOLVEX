import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The «Интерактив» styles are the last part of pages.css, so a class name shared with another screen silently repaints
 * that screen (it happened with «.answer» and «.fact»). No such name may be used outside the section.
 */
const web = fileURLToPath(new URL('../src/web/', import.meta.url));
const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
const names = (css: string): Set<string> => new Set([...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/\.([a-zA-Z][\w-]*)/g)].map((m) => m[1]!));

describe('class names of the interactive tools', () => {
  const pages = readFileSync(join(web, 'styles', 'pages.css'), 'utf8');
  const start = pages.indexOf('/* ── Интерактив: фигуры');
  const lab = names(pages.slice(start));

  it('finds the section', () => {
    assert.ok(start > 0 && lab.has('fig-stage'));
  });

  it('shares no name with the other style sheets', () => {
    const others = [pages.slice(0, start), ...walk(join(web, 'styles')).filter((f) => f.endsWith('.css') && !f.endsWith('pages.css')).map((f) => readFileSync(f, 'utf8'))];
    const taken = new Set(others.flatMap((css) => [...names(css)]));
    assert.deepEqual([...lab].filter((n) => taken.has(n)), []);
  });

  it('shares no name with the screens outside the section', () => {
    const used = new Set<string>();
    for (const file of walk(web).filter((f) => f.endsWith('.tsx') && !f.startsWith(join(web, 'lab')))) {
      for (const m of readFileSync(file, 'utf8').matchAll(/className=(?:"([^"]*)"|\{`([^`]*)`\}|\{cx\(([^)]*)\)\})/g)) for (const word of (m[1] ?? m[2] ?? m[3] ?? '').match(/[a-zA-Z][\w-]*/g) ?? []) used.add(word);
    }
    assert.deepEqual([...lab].filter((n) => used.has(n)), []);
  });
});
