# SOLVEX — progress log (keep updated; lets a new session continue without re-reading everything)

Stack (offline sandbox, no `npm install`): TypeScript run by Node 22 type-stripping, `node:sqlite` (FTS5), React 19 + esbuild from
/opt/npm-tools, zod, katex, Tesseract CLI (rus+eng). Decisions and their costs: `docs/decisions.md`.

## State: feature-complete for the brief, polished, documented (2026-12-14)

### Done
- [x] shared: types, subjects, normalisation, catalog search (typo + keyboard-layout fixing), zod schemas, local solver
- [x] data: 60 verified textbooks (`data/textbooks.json`, built by `scripts/build-catalog.ts`, checked by `scripts/check-catalog.ts`);
      cover addresses for 59 of them (`data/covers.json`, `docs/covers.md`); no exercise texts (copyright) + `scripts/import-exercises.ts`
- [x] server: http (router, cookies, CSRF, CSP, rate limits), SQLite repo layer, auth (scrypt, hashed session tokens), routes,
      AI engine + providers (groq `qwen/qwen3.8-27b`, gemini, anthropic, openai-compatible, local; retries on 429/5xx), OCR (tesseract TSV + vision), cover proxy
- [x] web: Apple-style dark UI (type ramp, inset lists, scroll-edge blur, Phosphor icons), motion system (springs, ghost screens,
      cascades, FLIP, sheets), Obsidian-style subject graph on Home, screens Home/Catalog/Textbook/Task/Result/History/Scan/Settings/Account,
      settings registry (75 settings, 10 categories, search, live preview, per-category reset, profiles, export/import)
- [x] PWA: manifest, service worker (offline shell + cached catalog), icons, 12 iPhone launch pictures (`npm run icons`)
- [x] AI: Groq (`qwen/qwen3.8-27b`) and Gemini providers behind one chat implementation, retries on 429/5xx, reasoning stripped; docs ask for these keys (not Anthropic)
- [x] theory section (SOLVEX 2.0 add-on): `data/theory/{geometry,algebra}-{7,8,9}.json` — 140 records, 105 proofs, own wording after the school
      programme (no textbook quotes), honest `proofNote` where a proof is beyond the course; `/api/theory*`, page `/theory` (search, deep links
      `?subject&grade&item`, animated proofs), entry points: Home block, Catalog (geometry/algebra filter), Book page, unified search;
      `scripts/check-theory.ts`, `tests/theory.test.ts`, `e2e/theory.mjs`
- [x] tests: 131 unit/integration (`npm test`); browser suites smoke (31 checks), motion, graph, theory (`npm run test:e2e`)
- [x] AI: Cloudflare Workers AI provider (`providers/cloudflare.ts`, default `@cf/google/gemma-4-26b-a4b-it`, account id from `CLOUDFLARE_ACCOUNT_ID`
      or found from the token), error kind `quota` (daily free allowance spent: no retry, clear message), token masked in logs; tests in
      `tests/providers.test.ts`; NOT tried against the real service. The token pasted in the chat was never written anywhere: it goes only into
      the host's environment variable and should be rotated
- [x] «Интерактив» (`/lab`): hub + lazy-loaded tools (`src/web/lab/registry.ts`); Snake (`src/shared/lab/snake.ts`, tests, `e2e/lab.mjs`)
- [x] «Фигуры» (`src/web/lab/Figures.tsx`, math in `src/shared/lab/geometry.ts`, `tests/geometry.test.ts`, checks in `e2e/lab.mjs`)
- [x] «Математика» (`src/web/lab/MathTool.tsx`, math in `src/shared/lab/math.ts`, `tests/math.test.ts`, checks in `e2e/lab.mjs`)
- [x] «Физика» (`src/web/lab/Physics.tsx`, `PhysicsModels.tsx`, math in `src/shared/lab/physics.ts`, `tests/physics.test.ts`; `tests/labStyles.test.ts` keeps the tools’ class names from repainting other screens)
- [x] «Английский» (`src/web/lab/English.tsx`, data in `src/shared/lab/english.ts`, `tests/english.test.ts`)
- [x] «Анатомия» (`src/web/lab/Anatomy.tsx`, texts in `src/shared/lab/anatomy.ts`, 3D body in `body3d.ts` + `body.mesh`, flat drawing of
      our own in `AnatomyFlat.tsx` as the fallback; `tests/anatomy.test.ts`)
- [x] «Карты» (`src/web/lab/Maps.tsx` + canvas renderer `mapView.ts`, places and geometry in `src/shared/lab/maps.ts`, contours
      `world.json` built by `scripts/build-maps.ts` from Natural Earth; `tests/maps.test.ts`, checks in `e2e/lab.mjs`;
      political view `Political.tsx` + `politicalPaint.ts`, `src/shared/lab/political.ts`, `political.json` built by
      `scripts/build-political.ts`, `tests/political.test.ts`)
- [x] README, `.env.example`, Dockerfile, docs
- [x] deploy from a phone: `render.yaml` (Render Blueprint, free plan), `docs/deploy-iphone.md` (GitHub → Render → Safari), "Deploy to Render"
      button in the README (URL format taken from Render's docs); code pushed to the public repository github.com/Aesoxer/SOLVEX
      (fast-forward on top of the owner's initial commit, remote head checked against the local one)
- [x] security fix: `TRUST_PROXY` is now a hop count and the client address is taken from the RIGHT of X-Forwarded-For (it used to
      be the left-most value, which a client can forge to walk around every per-IP limit); tests in `tests/clientIp.test.ts` and `tests/server.test.ts`

- [x] Master task (Dec 17), done so far: owner panel tied to one account, per-account data with sync between devices, data copy outside the
      server (restarts), streamed answers with «Стоп», school layout, model choice by task (`docs/decisions.md` §11–12, `e2e/stream.mjs`)
- [x] liquid tabs (press-and-hold drop on the bottom bar and segmented controls, arrow keys; `src/web/lib/liquid.ts`, `e2e/liquid.mjs`,
      `docs/decisions.md` §13)
- [x] one table component for the owner panel (`ui/DataTable.tsx`); the list of signed-in devices names them («iPhone · Safari»,
      `src/shared/device.ts`) instead of showing the raw browser line
- [ ] still to do from it: security review of the owner panel, storage and account separation

### Last full check (2026-12-24)
tsc (sandbox shim) clean · `npm test` 317/317 · `bash e2e/run.sh` all eleven suites pass (the stream suite uses a stand-in AI).

## Next (SOLVEX 2.0 brief, not started unless ticked above)
- exercise structure: textbook → paragraph → number → condition → solution (paragraph + solution columns, TOC/paragraph API, prev/next, search by
  number, show/hide solution, import of paragraphs); NEVER fabricate or mass-copy exercise texts (copyright; `docs/decisions.md` §3)
- catalog expansion beyond 60 books (research agents hit the usage limit twice: retry with small budgets or use the federal list)
- unified search over author / paragraph / keywords with filters; Home: popular books (server-side counters), last solved tasks
- AI Solver: multi-task photos, editable OCR before sending (check Scan page), client-side downscale + 413 message
- skeleton loading for books/exercises, mobile emulation pass (iPhone/Pixel), theory for grades 10–11 (stereometry, logarithms, derivatives)

## Not verified (say so in every report)
- theory texts were written by the assistant and have not been reviewed by a teacher: they may contain slips; they are not textbook quotes
- iOS Safari / WebKit (only Chromium available): backdrop-filter + mask edges, `linear()` springs, `@property` fades, launch pictures
- real AI providers (no keys), live cover downloads (no internet), `docker build` (no daemon), real `npm run typecheck` (sandbox uses a React type shim)
- the Render side: the "Deploy to Render" button, the Blueprint, the free-plan limits and the number of proxies in front of a service
  (Render does not document it, so `TRUST_PROXY=1` is kept on the safe side) were taken from documentation and never run

## Интерактив: переключения (2026-12-27)
- Вкладки, чипы и карточки в инструментах выезжают со стороны своего положения; фигуры и тела «влетают», кривая графика рисуется,
  формулы разворачиваются, таблица элементов перекрашивается волной, в змейке карточки и счёт «подпрыгивают».
- Всё подчиняется настройке скорости анимаций и «уменьшить движение» (тогда ничего не движется). Проверено в Chromium; на iPhone не проверялось.

## Каталог: части и номера (2026-12-28)
- 75 textbooks of the 2026-2027 school lists added (135 in all), volumes (`parts`) where a list states them; 7 records that
  described one volume now describe the book. New records are in `data/catalog/raw/z-fp-2026-27.json`.
- Textbook page: part switch, grid of numbers (chapter and hundred chips), «Вопросы» / «Контрольные», an action sheet per number
  (photo → the scan screen knows book and number; type it; look it up; site searches with part and number).
- `data/numbering.json` has verified ranges for only four books (Виленкин 5 and 6, Макарычев 7, Атанасян 7-9), read from
  third-party index pages (numbers only). Макарычев 8-9, Русский язык, Моро and the rest are still to be checked.
- Not done on purpose: no conditions and no answers are copied from textbooks or answer sites.

## Анатомия: объёмная модель (2026-12-29)
- The drawn scheme is replaced by a turnable 3D body: our own small WebGL2 renderer (`src/web/lab/body3d.ts`: drag, pinch,
  double-tap, tap picking through an id buffer, context loss), model `body.mesh` (2.3 MB, about 1.5 MB compressed, loaded
  only when the tool is opened) built by `scripts/build-anatomy.py` from BodyParts3D 4.0 (CC BY 4.0, credited in the app and
  the README). No 3D library.
- Reconstructed, and said so under the model: lungs (hull of the bronchial trees and vessels, with the lobe furrows), outer
  wall of the heart ventricles, thyroid. Changed: front of the diaphragm removed, lower vena cava shortened, groin smoothed.
- Without WebGL2, or if the file does not load, the old flat drawing is shown (tested in Chromium by switching WebGL2 off).
- Checked in headless Chromium with a software GPU only. Speed and gestures on a real iPhone are NOT checked.

## Карты (2026-12-31)
- Physical map of the world on a canvas (Natural Earth 4 projection): 264 places in 11 groups, drag / pinch / buttons, a
  list that turns the camera to a place, and «покажи на карте». No new library; `world.json` (420 KB, about a quarter of
  that compressed) is part of the lazy chunk of the tool.
- Contours are generalised. Straits, several peaks and capes, the East European Plain and the lower reaches of some
  rivers are drawn by hand; some source outlines are cut to the school atlas (Sahara, Hindustan, Central European Plain).
- Relief (2027-01-01): Natural Earth II warped into the projection, 185 WebP tiles (~2.7 MB, 3 levels) under `public/map/relief1`,
  drawn by `src/web/lab/relief.ts` under the vector layers, cached by the service worker between builds. Until a picture
  arrives (or offline without cache) the flat shapes are drawn as before.
- Political view (2027-01-02, asked by the owner: all countries, territories and cities, disputed lands «as they are
  now»): 245 countries and territories, 7311 cities, 23 areas of dispute with a line of text each, search, two games.
  Borders are Natural Earth's Russian point of view, plus the four regions built from admin-1: as on official Russian
  maps (the law there requires it of maps); the app says whose position that is. `political.json` is 1.2 MB (~450 KB
  compressed) in the lazy chunk, loaded only when the view is opened.
- Checked in headless Chromium only; gestures and speed on a real iPhone are NOT checked. The descriptions were written
  by the assistant and not reviewed by a teacher.

## Known limits (be honest in the final report)
- Catalog: 135 entries, ISBN unknown for 104, federal-list membership recorded for 75 (from school lists, not the order itself).
- Exercise database starts empty (user opt-in sharing or operator import).
- SQLite, single node. No background push (reminders only while the app is open).
- Cannot deploy from the sandbox: the owner must start the service on Render (or any host with https) to install it on iPhone.
- Vibration is unsupported on iOS Safari; the setting says so.
- Covers in e2e screenshots/video are generated test pictures, not publisher artwork.

## Scratch (not part of the product)
`.sandbox/` holds helper scripts used during development (screenshot walks, debug probes, a server wrapper). It is ignored by git
and excluded from the zip.
