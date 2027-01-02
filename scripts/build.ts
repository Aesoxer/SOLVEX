/**
 * Production build: web app → dist/web (hashed assets, service worker with precache list, KaTeX), server → dist/server/index.js.
 * Run: node scripts/build.ts [--watch-web]
 */
import { SCREENS, splashMedia, splashName } from './splash-sizes.ts';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const web = join(dist, 'web');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string };

rmSync(dist, { recursive: true, force: true });
mkdirSync(join(web, 'assets', 'fonts'), { recursive: true });

// ── web bundle ──────────────────────────────────────────────────────────────
const res = await build({
  entryPoints: [join(root, 'src/web/main.tsx')],
  outdir: join(web, 'assets'),
  entryNames: '[name]-[hash]',
  chunkNames: 'chunk-[hash]',
  bundle: true,
  splitting: true,
  format: 'esm',
  minify: true,
  target: ['safari16', 'chrome110', 'firefox110'],
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
  loader: { '.mesh': 'file' },
  metafile: true,
  legalComments: 'none',
  // most of the app is Russian text: as \uXXXX escapes it would be three times bigger
  charset: 'utf8',
  tsconfig: join(root, 'tsconfig.json'),
  logLevel: 'warning',
});

const outputs = Object.entries(res.metafile.outputs);
const entry = outputs.find(([, o]) => o.entryPoint?.endsWith('main.tsx'));
if (!entry) throw new Error('entry bundle not found');
const jsFile = '/' + relative(web, join(root, entry[0])).replaceAll('\\', '/');
const cssOut = outputs.find(([f]) => f.endsWith('.css'));
const cssFile = cssOut ? '/' + relative(web, join(root, cssOut[0])).replaceAll('\\', '/') : null;

// ── KaTeX: stylesheet without the legacy font formats + woff2 files ─────────
const katexDist = join(root, 'node_modules', 'katex', 'dist');
let katexCss = readFileSync(join(katexDist, 'katex.min.css'), 'utf8');
katexCss = katexCss.replace(/,url\(fonts\/[^)]+\.woff\) format\("woff"\)/g, '').replace(/,url\(fonts\/[^)]+\.ttf\) format\("truetype"\)/g, '');
writeFileSync(join(web, 'assets', 'katex.css'), katexCss);
for (const f of readdirSync(join(katexDist, 'fonts'))) if (f.endsWith('.woff2')) cpSync(join(katexDist, 'fonts', f), join(web, 'assets', 'fonts', f));

// ── static files ────────────────────────────────────────────────────────────
for (const f of ['manifest.webmanifest', 'boot.js']) cpSync(join(root, 'public', f), join(web, f));
cpSync(join(root, 'public', 'icons'), join(web, 'icons'), { recursive: true });
cpSync(join(root, 'public', 'splash'), join(web, 'splash'), { recursive: true });
// the relief tiles of «Карты»: versioned folders, served as immutable assets
cpSync(join(root, 'public', 'map'), join(web, 'assets', 'map'), { recursive: true });

const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : [join(dir, n)]));
const hash = createHash('sha256');
for (const f of walk(join(web, 'assets')).sort()) hash.update(relative(web, f)).update(readFileSync(f));
hash.update(readFileSync(join(root, 'public', 'boot.js')));
const buildId = hash.digest('hex').slice(0, 10);

const html = `<!doctype html>
<html lang="ru" data-scheme="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>SOLVEX — ИИ-помощник по домашним заданиям</title>
<meta name="description" content="Каталог школьных учебников, поиск заданий, решение с объяснением и распознавание по фото.">
<meta name="theme-color" content="#000000">
<meta name="color-scheme" content="dark light">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="SOLVEX">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="format-detection" content="telephone=no">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="icon" type="image/png" sizes="32x32" href="/icons/icon-32.png">
<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">
${SCREENS.map((sc) => `<link rel="apple-touch-startup-image" media="${splashMedia(sc)}" href="/splash/${splashName(sc)}">`).join('\n')}
<script src="/boot.js"></script>
${cssFile ? `<link rel="stylesheet" href="${cssFile}">` : ''}
<script type="module" src="${jsFile}"></script>
</head>
<body>
<div id="root"></div>
<noscript>SOLVEX работает только с включённым JavaScript.</noscript>
</body>
</html>
`;
writeFileSync(join(web, 'index.html'), html);
writeFileSync(join(web, 'version.json'), JSON.stringify({ version: pkg.version, build: buildId, builtAt: new Date().toISOString() }));

// shell files the service worker keeps for offline start (the lazy KaTeX chunk and fonts are cached when first used)
const precache = ['/', '/index.html', '/manifest.webmanifest', '/boot.js', jsFile, ...(cssFile ? [cssFile] : []), '/icons/icon-192.png', '/icons/apple-touch-icon.png'];
const sw = readFileSync(join(root, 'public', 'sw.js'), 'utf8').replace('__BUILD__', buildId).replace('__PRECACHE__', JSON.stringify(precache));
writeFileSync(join(web, 'sw.js'), sw);

// ── server bundle ───────────────────────────────────────────────────────────
await build({
  entryPoints: [join(root, 'src/server/index.ts')],
  outfile: join(dist, 'server', 'index.js'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: false,
  minify: false,
  legalComments: 'none',
  tsconfig: join(root, 'tsconfig.json'),
  logLevel: 'warning',
});

const kb = (f: string): string => `${(statSync(f).size / 1024).toFixed(1)} KB`;
console.log(`build ${buildId} ok`);
console.log(`  web    ${jsFile} ${kb(join(web, jsFile))}${cssFile ? `, ${cssFile} ${kb(join(web, cssFile))}` : ''}`);
console.log(`  chunks ${outputs.filter(([f]) => f.includes('chunk-')).map(([f, o]) => `${f.split('/').pop()} ${(o.bytes / 1024).toFixed(0)} KB`).join(', ') || 'none'}`);
console.log(`  server dist/server/index.js ${kb(join(dist, 'server', 'index.js'))}`);
if (!existsSync(join(root, 'data', 'textbooks.json'))) console.warn('warning: data/textbooks.json is missing');
